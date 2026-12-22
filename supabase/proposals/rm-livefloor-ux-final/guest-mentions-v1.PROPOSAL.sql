-- RM-LIVEFLOOR-UX-FINAL (RM-RELEASE-05B) — PROPOSITION DEV.
-- Aucune migration hébergée (DEV ou PROD) n'est créée par cette mission. À relire, tester sur
-- conteneur PostgreSQL isolé puis appliquer uniquement sur autorisation écrite du propriétaire.
--
-- Constat (DEV 6d9ba4d) : public.reservations ne possède aucun champ VIP / habitué / occasion.
-- Besoin minimal : un seul champ jsonb nullable, additif, sans valeur par défaut ni réécriture
-- de lignes ; aucune date de naissance. Contrat client : ui/live-floor/lf-guest-mentions.mjs
-- (toStorage / fromStorage / mentionsPatch). Lecture : ajouter guest_mentions à la sélection de
-- l'instantané partagé (service-snapshot.js → guestMentions) lors du raccord séquentiel.
begin;
set local lock_timeout = '3s';

alter table public.reservations add column if not exists guest_mentions jsonb;

alter table public.reservations drop constraint if exists reservations_guest_mentions_shape;
alter table public.reservations add constraint reservations_guest_mentions_shape check (
  guest_mentions is null or (
    jsonb_typeof(guest_mentions) = 'object'
    and guest_mentions ?& array['v','vip','regular','occasion']
    and guest_mentions -> 'v' = '1'::jsonb
    and jsonb_typeof(guest_mentions -> 'vip') = 'boolean'
    and jsonb_typeof(guest_mentions -> 'regular') = 'boolean'
    and (guest_mentions -> 'occasion' = 'null'::jsonb or guest_mentions ->> 'occasion' in ('birthday', 'wedding', 'other'))
    and (not guest_mentions ? 'occasion_note' or (
      guest_mentions -> 'occasion' = '"other"'::jsonb
      and jsonb_typeof(guest_mentions -> 'occasion_note') = 'string'
      and char_length(btrim(guest_mentions ->> 'occasion_note')) between 1 and 80))
    and (guest_mentions - array['v', 'vip', 'regular', 'occasion', 'occasion_note']) = '{}'::jsonb
  )
) not valid;  -- colonne neuve : VALIDATE CONSTRAINT possible immédiatement après, hors heure de service.

-- Écriture bornée : même établissement que la session (verrou du service existant), version
-- d'édition vérifiée pour éviter d'écraser une modification concurrente, aucune autre colonne
-- touchée. Le verrou existant requiert le rôle Restaurant. Les sessions employé #367 et les
-- droits de changement de table #365 n'accordent aucun droit supplémentaire sur cette RPC.
create or replace function private.set_guest_mentions_v1(
  p_revision text, p_id uuid, p_version uuid, p_mentions jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  venue uuid := private.lock_express_service_v1(p_revision);
  target public.reservations%rowtype;
  updated_version uuid;
  current_day date := ((statement_timestamp() at time zone 'Europe/Paris') - interval '5 hours')::date;
  booking_day date;
  mentions jsonb := nullif(p_mentions, 'null'::jsonb);
begin
  select * into target from public.reservations where restaurant_id = venue and id = p_id for update;
  if not found then
    raise exception 'Réservation introuvable.' using errcode = 'P0002', detail = 'NOT_FOUND';
  end if;
  if p_version is null or target.edit_version is distinct from p_version then
    raise exception 'La fiche a changé.' using errcode = '40001', detail = 'STALE';
  end if;
  booking_day := ((target.starts_at at time zone 'Europe/Paris') - interval '5 hours')::date;
  if booking_day is distinct from current_day or target.status not in ('reserved','confirmed','late','arrived','seated')
    or (target.status <> 'seated' and not private.restaurant_service_open_at_v1(venue,target.starts_at)) then
    raise exception 'Le dossier ne relève pas du service en cours.' using errcode = '22023', detail = 'OUTSIDE_SERVICE';
  end if;
  if target.guest_mentions is not distinct from mentions then
    return jsonb_build_object('id',p_id,'version',target.edit_version,'guest_mentions',mentions);
  end if;
  update public.reservations
     set guest_mentions = mentions
   where restaurant_id = venue and id = p_id
   returning edit_version into updated_version;
  return jsonb_build_object('id',p_id,'version',updated_version,'guest_mentions',mentions);
end
$$;

do $owner$
declare had_create boolean:=has_schema_privilege('resto_service_writer','private','CREATE');
begin
 if not had_create then grant create on schema private to resto_service_writer; end if;
 alter function private.set_guest_mentions_v1(text,uuid,uuid,jsonb) owner to resto_service_writer;
 if not had_create then revoke create on schema private from resto_service_writer; end if;
end
$owner$;

create or replace function public.set_guest_mentions_v1(
  p_revision text, p_id uuid, p_version uuid, p_mentions jsonb
) returns jsonb language sql security invoker set search_path = '' as $$
  select private.set_guest_mentions_v1($1, $2, $3, $4);
$$;

revoke all on function public.set_guest_mentions_v1(text, uuid, uuid, jsonb),
  private.set_guest_mentions_v1(text, uuid, uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.set_guest_mentions_v1(text, uuid, uuid, jsonb),
  private.set_guest_mentions_v1(text, uuid, uuid, jsonb) to authenticated;

commit;
