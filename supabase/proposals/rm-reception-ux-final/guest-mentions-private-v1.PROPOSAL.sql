-- RM-RECEPTION-UX-FINAL (#360) — mentions client dans un stockage PRIVÉ (PROPOSITION, NON APPLIQUÉE).
--
-- Remplace, pour la Réception, la proposition historique publique
-- supabase/proposals/rm-livefloor-ux-final/guest-mentions-v1 (colonne public.reservations.guest_mentions),
-- qui n'est PAS activée et ne doit pas être appliquée telle quelle (décision Dylan, #360, 22/12).
-- Application DEV uniquement sur autorisation écrite précise ; jamais sur PROD.
--
-- Principes
-- * Additif : une table privée + trois fonctions. Aucune colonne ni ligne de public.reservations
--   n'est modifiée ; aucune donnée existante n'est réécrite. Repli : ...ROLLBACK.sql.
-- * Isolé : schéma private (non exposé par PostgREST), RLS active sans politique, aucun droit
--   direct. Hors publication Realtime : une mention n'apparaît jamais dans le flux général.
-- * Autorisation serveur à chaque appel : profil actif, établissement du compte ; la Réception
--   n'accède qu'aux réservations hôtel et n'écrit qu'avant l'installation ; le Restaurant (fb_admin)
--   accède à toutes les réservations de son établissement.
-- * Révision optimiste : toute écriture fournit la révision lue (0 = aucune mention) ; un écart
--   renvoie RM001/STALE_VERSION et rien n'est écrit. Effacer toutes les mentions supprime la ligne.
-- * Même contrat de forme que ui/live-floor/lf-guest-mentions.mjs (toStorage/fromStorage, v=1) ;
--   aucune date de naissance ; précision d'« Autre occasion » ≤ 80 caractères.

begin;
set local lock_timeout = '3s';

create table private.rm_guest_mentions_v1(
 reservation_id uuid primary key references public.reservations(id) on delete cascade,
 restaurant_id uuid not null,
 mentions jsonb not null,
 revision integer not null check (revision >= 1),
 updated_at timestamptz not null default clock_timestamp(),
 updated_by uuid,
 constraint rm_guest_mentions_v1_shape check (
  jsonb_typeof(mentions) = 'object'
  and mentions ?& array['v','vip','regular','occasion']
  and mentions -> 'v' = '1'::jsonb
  and jsonb_typeof(mentions -> 'vip') = 'boolean'
  and jsonb_typeof(mentions -> 'regular') = 'boolean'
  and (mentions -> 'occasion' = 'null'::jsonb or mentions ->> 'occasion' in ('birthday','wedding','other'))
  and (not mentions ? 'occasion_note' or (
   mentions -> 'occasion' = '"other"'::jsonb
   and jsonb_typeof(mentions -> 'occasion_note') = 'string'
   and char_length(btrim(mentions ->> 'occasion_note')) between 1 and 80))
  and (mentions - array['v','vip','regular','occasion','occasion_note']) = '{}'::jsonb
  -- Jamais d'enregistrement vide : sans mention, la ligne est supprimée.
  and (mentions -> 'vip' = 'true'::jsonb or mentions -> 'regular' = 'true'::jsonb or mentions -> 'occasion' <> 'null'::jsonb)
 )
);
create index rm_guest_mentions_v1_restaurant_idx on private.rm_guest_mentions_v1(restaurant_id);
alter table private.rm_guest_mentions_v1 enable row level security;
revoke all on table private.rm_guest_mentions_v1 from public, anon, authenticated;

-- Acteur : établissement et rôle du profil actif (refus 42501/FORBIDDEN sinon).
create function private.rm_guest_mentions_actor_v1(out restaurant_id uuid, out role text)
language plpgsql stable security definer set search_path = '' as $$
begin
 select p.restaurant_id, p.role into restaurant_id, role from public.staff_profiles p
  where p.user_id = (select auth.uid()) and p.active and p.role in ('reception','fb_admin') limit 1;
 if restaurant_id is null then
  raise exception 'Accès refusé.' using errcode = '42501', detail = 'FORBIDDEN';
 end if;
end $$;
revoke all on function private.rm_guest_mentions_actor_v1() from public, anon, authenticated;

-- Lecture groupée (≤ 200 réservations) : seules les réservations visibles par l'acteur sont renvoyées.
-- Réponse : [{ id, revision, mentions }] ; une réservation sans mention renvoie revision 0, mentions null.
create function public.guest_mentions_read_v1(p_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare a record;
begin
 select * into a from private.rm_guest_mentions_actor_v1();
 if p_ids is null or cardinality(p_ids) > 200 then
  raise exception 'Sélection invalide.' using errcode = '22023', detail = 'INVALID_INPUT';
 end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'revision', coalesce(m.revision, 0), 'mentions', m.mentions) order by r.id)
  from public.reservations r
  left join private.rm_guest_mentions_v1 m on m.reservation_id = r.id and m.restaurant_id = r.restaurant_id
  where r.id = any(p_ids) and r.restaurant_id = a.restaurant_id
    and (a.role = 'fb_admin' or nullif(btrim(r.hotel_room), '') is not null
         or position('[RESTOMANAGER:HOTEL]' in coalesce(r.notes, '')) > 0)), '[]'::jsonb);
end $$;
revoke all on function public.guest_mentions_read_v1(uuid[]) from public, anon;
grant execute on function public.guest_mentions_read_v1(uuid[]) to authenticated;

-- Écriture versionnée. p_mentions null (ou sans aucune mention active) = suppression.
-- Réponse : { id, revision, mentions }.
create function public.guest_mentions_write_v1(p_id uuid, p_revision integer, p_mentions jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a record; r public.reservations%rowtype; current_revision integer; v_mentions jsonb := nullif(p_mentions, 'null'::jsonb);
begin
 select * into a from private.rm_guest_mentions_actor_v1();
 if p_id is null or p_revision is null or p_revision < 0 then
  raise exception 'Demande invalide.' using errcode = '22023', detail = 'INVALID_INPUT';
 end if;
 select * into r from public.reservations where id = p_id and restaurant_id = a.restaurant_id
  and (a.role = 'fb_admin' or nullif(btrim(hotel_room), '') is not null
       or position('[RESTOMANAGER:HOTEL]' in coalesce(notes, '')) > 0)
  for update;
 if not found then raise exception 'Réservation introuvable.' using errcode = 'P0002', detail = 'NOT_FOUND'; end if;
 -- Réception : avant installation (comme la modification) ; Restaurant : jusqu'à l'installation comprise.
 if not (r.status = any(case when a.role = 'reception' then array['reserved','confirmed','late']
   else array['reserved','confirmed','late','arrived','seated'] end)) then
  raise exception 'La réservation ne peut plus être modifiée.' using errcode = '22023', detail = 'STATUS';
 end if;
 select m.revision into current_revision from private.rm_guest_mentions_v1 m where m.reservation_id = p_id for update;
 if coalesce(current_revision, 0) <> p_revision then
  raise exception 'Les informations client ont changé.' using errcode = 'RM001', detail = 'STALE_VERSION';
 end if;
 -- Forme valide mais sans mention active (v=1, deux booléens faux, occasion nulle, aucune autre clé) = suppression.
 if v_mentions = '{"v":1,"vip":false,"regular":false,"occasion":null}'::jsonb then
  v_mentions := null;
 end if;
 if v_mentions is null then
  delete from private.rm_guest_mentions_v1 where reservation_id = p_id;
  return jsonb_build_object('id', p_id, 'revision', 0, 'mentions', null);
 end if;
 begin
  insert into private.rm_guest_mentions_v1(reservation_id, restaurant_id, mentions, revision, updated_by)
  values (p_id, a.restaurant_id, v_mentions, coalesce(current_revision, 0) + 1, (select auth.uid()))
  on conflict (reservation_id) do update set mentions = excluded.mentions, revision = excluded.revision,
   updated_at = clock_timestamp(), updated_by = excluded.updated_by;
 exception when check_violation then
  raise exception 'Informations client invalides.' using errcode = '22023', detail = 'INVALID_INPUT';
 end;
 return jsonb_build_object('id', p_id, 'revision', coalesce(current_revision, 0) + 1, 'mentions', v_mentions);
end $$;
revoke all on function public.guest_mentions_write_v1(uuid, integer, jsonb) from public, anon;
grant execute on function public.guest_mentions_write_v1(uuid, integer, jsonb) to authenticated;

commit;
