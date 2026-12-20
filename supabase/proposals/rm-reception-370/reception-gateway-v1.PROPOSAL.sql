-- RM-RECEPTION-370-SERVER — passerelle serveur de l'espace Réception (PROPOSITION, NON APPLIQUÉE).
--
-- Additive uniquement : 1 table privée, 1 trigger, 7 fonctions nouvelles. Aucune fonction,
-- politique, table ou donnée existante n'est modifiée. Ne jamais appliquer sur Supabase PROD.
-- Application DEV seulement après décision explicite d'Alfred/Dylan, après #367.
--
-- Principes
-- * Aucun calcul dupliqué : disponibilité ET confirmation passent par le chemin de réservation
--   existant public.booking_draft_v3 (moteur ranked_booking_sets, horaires du service, maintiens,
--   seuils, conflits de chambre, clôtures via trigger guard_closed_service_reservations). La
--   vérification d'un créneau rejoue ce chemin dans une sous-transaction annulée : le verdict est
--   exactement celui que la confirmation obtiendrait à cet instant, sans écriture durable.
-- * Aucune élévation : les deux RPC d'écriture/vérification sont SECURITY INVOKER ; elles
--   s'exécutent avec les droits du compte appelant, déjà autorisé à appeler booking_draft_v3.
-- * Réception uniquement, établissement du compte uniquement (private.staff_restaurant()).
-- * Aucune table, aucun rang, aucune fusion dans les réponses : identifiants de tables retirés.
-- * Notifications : flux interne (table privée lue par RPC). Aucun envoi e-mail/SMS/push.

-- 1. Acteur Réception -----------------------------------------------------------------------------
create function private.rm_reception_actor_v1()
returns uuid language plpgsql stable security definer set search_path='' as $$
declare v_restaurant uuid;
begin
 select p.restaurant_id into v_restaurant from public.staff_profiles p
  where p.user_id=(select auth.uid()) and p.active and p.role='reception' limit 1;
 if v_restaurant is null then
  raise exception 'Accès réservé à la Réception de cet établissement.' using errcode='42501',detail='FORBIDDEN';
 end if;
 return v_restaurant;
end $$;
revoke all on function private.rm_reception_actor_v1() from public,anon,authenticated;
grant execute on function private.rm_reception_actor_v1() to authenticated;

-- 2. Traduction des refus du chemin existant en verdicts Réception (fonction pure) ---------------
create function private.rm_reception_state_v1(p_code text,p_message text,p_detail text)
returns text language sql immutable set search_path='' as $$
 select case
  when p_code='42501' or p_detail='FORBIDDEN' then 'forbidden'
  when p_detail='ROOM_CONFLICT' or (p_code='23P01' and p_message ilike '%chambre%') then 'room_conflict'
  when p_detail='OUTSIDE_SERVICE' or p_message ilike '%service ouvert%' or p_message ilike '%clôturé%' then 'out_of_service'
  when p_detail in ('NO_COMPATIBLE_TABLE','TABLE_CONFLICT','HOLD_EXPIRED','TABLE_IN_USE')
    or p_message ilike 'Aucune table%' or p_message ilike '%indisponible%' or p_code in ('23P01','40001') then 'fully_booked'
  when p_detail in ('INVALID_INPUT','ROOM_REQUIRED') or p_code='22023' then 'invalid'
  else 'error' end
$$;
revoke all on function private.rm_reception_state_v1(text,text,text) from public,anon,authenticated;
grant execute on function private.rm_reception_state_v1(text,text,text) to authenticated;

-- Consignes : seules les notes saisies, marqueur Hôtel imposé (la Réception ne crée que des clients hôtel).
create function private.rm_reception_notes_v1(p_notes text)
returns text language sql immutable set search_path='' as $$
 select concat_ws(E'\n',nullif(btrim(regexp_replace(left(coalesce(p_notes,''),500),'\[RESTOMANAGER:[A-Z_]+\]','','g')),''),'[RESTOMANAGER:HOTEL]')
$$;
revoke all on function private.rm_reception_notes_v1(text) from public,anon,authenticated;
grant execute on function private.rm_reception_notes_v1(text) to authenticated;

-- 3. Disponibilités réelles (créneau demandé + alternatives candidates), sans écriture durable -----
-- p_starts : au plus 8 instants (le créneau demandé puis les écarts du moteur côté client).
-- Réponse : [{ "start": ..., "state": available|fully_booked|room_conflict|out_of_service|invalid|error }]
create function public.reception_availability_v1(p_guests integer,p_room text,p_starts timestamptz[],p_duration_minutes integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_start timestamptz; v_key uuid; v_out jsonb:='[]'::jsonb; v_state text; v_code text; v_msg text; v_detail text;
begin
 perform private.rm_reception_actor_v1();
 if p_starts is null or cardinality(p_starts) not between 1 and 8 or array_position(p_starts,null) is not null
  or p_duration_minutes is null or p_duration_minutes not between 15 and 360 then
  raise exception 'Demande de disponibilité invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 foreach v_start in array p_starts loop
  begin
   v_key:=gen_random_uuid();
   perform public.booking_draft_v3(v_key,'hold',v_start,v_start+make_interval(mins=>p_duration_minutes),p_guests);
   -- On rejoue aussi la confirmation pour obtenir les refus postérieurs au maintien (chambre déjà
   -- réservée, service clôturé, seuils), puis l'exception sentinelle annule toute la sous-transaction.
   perform public.booking_draft_v3(v_key,'confirm',p_name=>'Vérification Réception',p_room=>nullif(btrim(p_room),''),
     p_notes=>private.rm_reception_notes_v1(null));
   raise exception 'RM_RECEPTION_PROBE_OK';
  exception when others then
   get stacked diagnostics v_code=returned_sqlstate,v_msg=message_text,v_detail=pg_exception_detail;
   v_state:=case when v_msg='RM_RECEPTION_PROBE_OK' then 'available' else private.rm_reception_state_v1(v_code,v_msg,v_detail) end;
  end;
  if v_state='forbidden' then raise exception 'Accès réservé à la Réception de cet établissement.' using errcode='42501',detail='FORBIDDEN'; end if;
  v_out:=v_out||jsonb_build_object('start',v_start,'state',v_state);
 end loop;
 return v_out;
end $$;
revoke all on function public.reception_availability_v1(integer,text,timestamptz[],integer) from public,anon;
grant execute on function public.reception_availability_v1(integer,text,timestamptz[],integer) to authenticated;

-- 4. Confirmation avec revalidation serveur, idempotente par clé de saisie -------------------------
-- Réponse : { ok:true, reservation:{id,date,time,status} } | { ok:false, state }
create function public.reception_confirm_booking_v1(p_key uuid,p_name text,p_room text,p_guests integer,
 p_start timestamptz,p_duration_minutes integer,p_notes text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_previous jsonb; v_result jsonb; v_code text; v_msg text; v_detail text; v_state text; v_id uuid;
begin
 perform private.rm_reception_actor_v1();
 if p_key is null or p_duration_minutes is null or p_duration_minutes not between 15 and 360
  or nullif(btrim(p_room),'') is null then
  raise exception 'Réservation Réception invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 -- Réessai après coupure : la clé déjà engagée renvoie la même réservation, jamais un doublon.
 v_previous:=public.booking_draft_v3(p_key,'release');
 if v_previous->>'state'='committed' then
  v_id:=(v_previous->>'reservation_id')::uuid;
 else
  begin
   perform public.booking_draft_v3(p_key,'hold',p_start,p_start+make_interval(mins=>p_duration_minutes),p_guests);
   v_result:=public.booking_draft_v3(p_key,'confirm',p_name=>nullif(btrim(left(p_name,80)),''),
    p_room=>btrim(left(p_room,12)),p_notes=>private.rm_reception_notes_v1(p_notes));
   v_id:=(v_result->>'booking')::uuid;
  exception when others then
   get stacked diagnostics v_code=returned_sqlstate,v_msg=message_text,v_detail=pg_exception_detail;
   v_state:=private.rm_reception_state_v1(v_code,v_msg,v_detail);
   if v_state='forbidden' then raise exception 'Accès réservé à la Réception de cet établissement.' using errcode='42501',detail='FORBIDDEN'; end if;
   return jsonb_build_object('ok',false,'state',v_state);
  end;
 end if;
 return jsonb_build_object('ok',true,'reservation',(select x from public.reception_reservations_v1((p_start at time zone 'Europe/Paris')::date,1) x where x->>'id'=v_id::text));
end $$;
revoke all on function public.reception_confirm_booking_v1(uuid,text,text,integer,timestamptz,integer,text) from public,anon;
grant execute on function public.reception_confirm_booking_v1(uuid,text,text,integer,timestamptz,integer,text) to authenticated;

-- 5. Journal Réception (restaurant → Réception) -----------------------------------------------------
create table private.rm_reception_events_v1(
 id uuid primary key default gen_random_uuid(),
 restaurant_id uuid not null,
 reservation_id uuid not null,
 kind text not null check (kind in ('created','cancelled','time_changed','arrived','reception_changed')),
 actor_role text,
 previous_starts_at timestamptz,
 created_at timestamptz not null default now(),
 read_at timestamptz
);
create index rm_reception_events_v1_restaurant_idx on private.rm_reception_events_v1(restaurant_id,created_at desc);
create index rm_reception_events_v1_reservation_idx on private.rm_reception_events_v1(reservation_id,created_at desc);
alter table private.rm_reception_events_v1 enable row level security;
revoke all on table private.rm_reception_events_v1 from public,anon,authenticated;

create function private.rm_reception_journal_v1()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_role text; v_kind text;
begin
 if nullif(btrim(new.hotel_room),'') is null then return new; end if;
 select p.role into v_role from public.staff_profiles p where p.user_id=(select auth.uid()) and p.active limit 1;
 if tg_op='INSERT' then
  v_kind:='created';
 elsif old.status is distinct from 'cancelled' and new.status='cancelled' then
  v_kind:='cancelled';
 elsif old.status in ('reserved','confirmed','late') and new.status in ('arrived','seated') then
  v_kind:='arrived';
 elsif old.starts_at is distinct from new.starts_at and v_role is distinct from 'reception'
  and new.status in ('reserved','confirmed','late') then
  v_kind:='time_changed';
 elsif old.starts_at is distinct from new.starts_at and new.status in ('reserved','confirmed','late') then
  v_kind:='reception_changed'; -- interne : efface « Heure modifiée par le restaurant », jamais notifié
 else
  return new;
 end if;
 insert into private.rm_reception_events_v1(restaurant_id,reservation_id,kind,actor_role,previous_starts_at)
 values(new.restaurant_id,new.id,v_kind,v_role,case when v_kind='time_changed' then old.starts_at end);
 return new;
end $$;
revoke all on function private.rm_reception_journal_v1() from public,anon,authenticated;
create trigger rm_reception_journal_v1 after insert or update on public.reservations
 for each row execute function private.rm_reception_journal_v1();

-- 6. Suivi des réservations hôtel (projection sans tables) ---------------------------------------
create function public.reception_reservations_v1(p_from date,p_days integer)
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
declare v_restaurant uuid:=private.rm_reception_actor_v1();
 v_from date:=coalesce(p_from,(now() at time zone 'Europe/Paris')::date-1);
 v_days integer:=least(greatest(coalesce(p_days,62),1),62);
begin
 return query
 select jsonb_build_object(
   'id',r.id,'type','hotel','client',r.guest_name,'hotelRoom',r.hotel_room,'guests',r.party_size,
   'date',to_char(r.starts_at at time zone 'Europe/Paris','YYYY-MM-DD'),
   'time',to_char(r.starts_at at time zone 'Europe/Paris','HH24:MI'),
   'status',r.status,
   'timeChangedByRestaurant',coalesce(last_change.kind='time_changed',false))
 from public.reservations r
 left join lateral (select e.kind from private.rm_reception_events_v1 e
   where e.reservation_id=r.id and e.restaurant_id=v_restaurant
     and e.kind in ('created','time_changed','reception_changed')
   order by e.created_at desc limit 1) last_change on true
 where r.restaurant_id=v_restaurant and nullif(btrim(r.hotel_room),'') is not null
   and r.starts_at>=(v_from::timestamp at time zone 'Europe/Paris')
   and r.starts_at<((v_from+v_days)::timestamp at time zone 'Europe/Paris')
 order by r.starts_at,r.id;
end $$;
revoke all on function public.reception_reservations_v1(date,integer) from public,anon;
grant execute on function public.reception_reservations_v1(date,integer) to authenticated;

-- 7. Notifications essentielles (7 jours, 100 au plus) et accusé de lecture -----------------------
create function public.reception_notifications_v1()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_restaurant uuid:=private.rm_reception_actor_v1();
begin
 return coalesce((select jsonb_agg(x order by x->>'createdAt' desc) from (
  select jsonb_build_object('id',e.id,'kind',e.kind,'createdAt',e.created_at,'readAt',e.read_at,'reservationId',e.reservation_id,
   'reservation',jsonb_build_object('client',r.guest_name,'hotelRoom',r.hotel_room,'guests',r.party_size,
     'date',to_char(r.starts_at at time zone 'Europe/Paris','YYYY-MM-DD'),
     'time',to_char(r.starts_at at time zone 'Europe/Paris','HH24:MI'),
     'previousTime',to_char(e.previous_starts_at at time zone 'Europe/Paris','HH24:MI'))) x
  from private.rm_reception_events_v1 e join public.reservations r on r.id=e.reservation_id and r.restaurant_id=e.restaurant_id
  where e.restaurant_id=v_restaurant and e.kind<>'reception_changed' and e.created_at>now()-interval '7 days'
  order by e.created_at desc limit 100) s),'[]'::jsonb);
end $$;
revoke all on function public.reception_notifications_v1() from public,anon;
grant execute on function public.reception_notifications_v1() to authenticated;

create function public.reception_mark_notifications_read_v1(p_ids uuid[])
returns integer language plpgsql security definer set search_path='' as $$
declare v_restaurant uuid:=private.rm_reception_actor_v1(); v_count integer;
begin
 if p_ids is null or cardinality(p_ids)>100 then raise exception 'Sélection invalide.' using errcode='22023',detail='INVALID_INPUT'; end if;
 update private.rm_reception_events_v1 set read_at=now()
  where id=any(p_ids) and restaurant_id=v_restaurant and read_at is null;
 get diagnostics v_count=row_count;
 return v_count;
end $$;
revoke all on function public.reception_mark_notifications_read_v1(uuid[]) from public,anon;
grant execute on function public.reception_mark_notifications_read_v1(uuid[]) to authenticated;
