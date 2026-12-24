-- RM-384: isolated server contract. INCOMPLETE RELEASE: DO NOT APPLY TO HOSTED DEV.
-- No exposed RPC, no grants and no changes to any booking function. Activation
-- requires the atomic manager write + every allocation/confirmation path first.
begin;
set local lock_timeout='3s';

create table private.rm384_room_states (
 restaurant_id uuid not null,
 service_day date not null,
 service_key text not null check (service_key in ('lunch','dinner')),
 room_id uuid not null,
 state text not null check (state in ('open','closed','reserve')),
 primary key (restaurant_id,service_day,service_key,room_id),
 foreign key (restaurant_id,room_id) references public.restaurant_rooms(restaurant_id,id)
);
alter table private.rm384_room_states enable row level security;
revoke all on private.rm384_room_states from public,anon,authenticated,service_role;

-- Service key uses the Paris date at opening, not the current civil date.
-- The booking engine chooses the later occurrence of a repeated local hour.
-- PostgreSQL's Europe/Paris conversion uses that same standard-time offset;
-- a nonexistent civil endpoint is rejected by the round-trip check below.
create function private.rm384_shift_window_v1(p_restaurant uuid,p_day date,p_key text)
returns table(service_day date,service_key text,starts_at timestamptz,last_arrival timestamptz,duration integer)
language plpgsql stable security invoker set search_path='' as $window$
declare
 h public.restaurant_hours%rowtype;
 weekday integer;
 part jsonb;
 enabled boolean;
 opens time;
 closes time;
 local_start timestamp;
 local_end timestamp;
 actual_start timestamptz;
 actual_end timestamptz;
begin
 if p_restaurant is null or p_day is null or p_key is null or p_key not in ('lunch','dinner') then return;end if;
 select * into h from public.restaurant_hours where restaurant_id=p_restaurant;
 if not found or h.duration is null or h.duration<=0 then return;end if;
 if exists(select 1 from public.service_closures c where c.restaurant_id=p_restaurant and c.service_date=p_day) then return;end if;
 weekday:=extract(isodow from p_day)::integer;
 if h.weekly_schedule is not null then
  part:=h.weekly_schedule->(array['monday','tuesday','wednesday','thursday','friday','saturday','sunday'])[weekday]->p_key;
  if jsonb_typeof(part) is distinct from 'object' or part->'enabled' is distinct from 'true'::jsonb then return;end if;
  if coalesce(part->>'start','') !~ '^(0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$'
     or coalesce(part->>'end','') !~ '^(0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$' then return;end if;
  opens:=(part->>'start')::time;
  closes:=(part->>'end')::time;
 else
  if p_key='lunch' then
   enabled:=h.lunch_enabled and not ((weekday=6 and coalesce(h.saturday_lunch_closed,false)) or (weekday=7 and coalesce(h.sunday_lunch_closed,false)));
   opens:=h.lunch_start; closes:=h.lunch_end;
  else
   enabled:=h.dinner_enabled; opens:=h.dinner_start; closes:=h.dinner_end;
  end if;
  if enabled is distinct from true then return;end if;
 end if;
 if opens is null or closes is null or opens=closes then return;end if;
 local_start:=p_day+opens;
 local_end:=p_day+closes+case when closes<opens then interval '1 day' else interval '0 day' end;
 actual_start:=local_start at time zone 'Europe/Paris';
 actual_end:=local_end at time zone 'Europe/Paris';
 if (actual_start at time zone 'Europe/Paris') is distinct from local_start
  or (actual_end at time zone 'Europe/Paris') is distinct from local_end
  or actual_end<actual_start then return;end if;
 return query select p_day,p_key,actual_start,actual_end,h.duration;
end $window$;

-- Only an existing arrival window is returned. The already-installed customers
-- may still belong to their original service even after its last arrival.
create function private.rm384_arrival_window_v1(p_restaurant uuid,p_at timestamptz)
returns table(service_day date,service_key text,starts_at timestamptz,last_arrival timestamptz,duration integer)
language sql stable security invoker set search_path='' as $arrival$
 select w.* from unnest(array[(p_at at time zone 'Europe/Paris')::date-1,(p_at at time zone 'Europe/Paris')::date]) d(day)
 cross join unnest(array['lunch','dinner']) k(key)
 cross join lateral private.rm384_shift_window_v1(p_restaurant,d.day,k.key) w
 where date_trunc('minute',p_at) between w.starts_at and w.last_arrival
 order by w.starts_at,w.service_day,w.service_key limit 1
$arrival$;

-- One private table projection for the engine and capacity calculation. This
-- selects physical candidates only; existing placement, fusion, holds and
-- bookings still constrain the actual offer. Explicit service identity is
-- required, so an employee installation can use the booked service rather
-- than guessing based on its clock or the start of its physical interval.
create function private.rm384_open_tables_v1(p_restaurant uuid,p_day date,p_key text)
returns table(table_id uuid,room_id uuid,seats integer)
language sql stable security invoker set search_path='' as $tables$
 select t.id,t.room_id,t.seats
 from private.rm384_shift_window_v1(p_restaurant,p_day,p_key) w
 join public.restaurant_rooms r on r.restaurant_id=p_restaurant and r.active
 join public.restaurant_tables t on t.restaurant_id=r.restaurant_id and t.room_id=r.id and t.active
 left join private.rm384_room_states s on s.restaurant_id=r.restaurant_id and s.service_day=w.service_day
  and s.service_key=w.service_key and s.room_id=r.id
 where coalesce(s.state,'open')='open'
$tables$;
revoke all on function private.rm384_open_tables_v1(uuid,date,text) from public,anon,authenticated,service_role;

-- Raccord for NEW bookings/edits, not for physical seating intervals: the
-- service is derived from the requested reservation's start. Preserve the
-- original engine's ranked order and its holds/fusion/conflict checks. A
-- forbidden table invalidates the entire group, never only one member.
create function private.rm384_ranked_new_booking_sets_v1(p_restaurant uuid,p_reservation uuid,p_previous uuid[],p_guests integer,p_start timestamptz,p_end timestamptz)
returns table(ids uuid[]) language sql stable security invoker set search_path='' as $ranking$
 with open_tables as materialized (
  select t.table_id from private.rm384_arrival_window_v1(p_restaurant,p_start) w
  cross join lateral private.rm384_open_tables_v1(p_restaurant,w.service_day,w.service_key) t
  where p_guests>0 and p_end>p_start
 )
 select c.ids from private.ranked_booking_sets(p_reservation,p_previous,p_guests,p_start,p_end)
  with ordinality as c(ids,ord)
 where cardinality(c.ids)>0 and not exists(select 1 from unnest(c.ids) i(id)
  where not exists(select 1 from open_tables t where t.table_id=i.id))
 order by c.ord
$ranking$;
revoke all on function private.rm384_ranked_new_booking_sets_v1(uuid,uuid,uuid[],integer,timestamptz,timestamptz) from public,anon,authenticated,service_role;

-- Final room-state guards complement (never replace) existing holds, fusion,
-- capacity and conflict checks. Callers must acquire the common tenant lock
-- BEFORE calling these guards and before any table-level advisory lock.
create function private.rm384_assert_selection_v1(p_tables uuid[]) returns void
language plpgsql immutable security invoker set search_path='' as $selection$
begin
 if p_tables is null or cardinality(p_tables) not between 1 and 20 or array_position(p_tables,null) is not null
    or cardinality(p_tables)<>(select count(distinct t) from unnest(p_tables) t) then
  raise exception 'Sélection de tables invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
end $selection$;
revoke all on function private.rm384_assert_selection_v1(uuid[]) from public,anon,authenticated,service_role;

create function private.rm384_assert_new_booking_tables_v1(p_restaurant uuid,p_start timestamptz,p_end timestamptz,p_tables uuid[])
returns void language plpgsql stable security invoker set search_path='' as $new$
begin
 perform private.rm384_assert_selection_v1(p_tables);
 if p_restaurant is null or p_start is null or p_end is null or p_end<=p_start then
  raise exception 'Créneau invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 if exists(select 1 from unnest(p_tables) i(id) where not exists(
   select 1 from private.rm384_arrival_window_v1(p_restaurant,p_start) w
   cross join lateral private.rm384_open_tables_v1(p_restaurant,w.service_day,w.service_key) t where t.table_id=i.id
 )) then raise exception 'Table ou salle indisponible pour ce service.' using errcode='23P01',detail='ROOM_UNAVAILABLE';end if;
end $new$;
revoke all on function private.rm384_assert_new_booking_tables_v1(uuid,timestamptz,timestamptz,uuid[]) from public,anon,authenticated,service_role;

-- Physical installation and moves use the dossier's booked service (not the
-- clock or the physical seating interval), including after midnight. An exact
-- prior assignment is not lost solely because its room is no longer open;
-- indicative, not-yet-seated assignments are not explicit promises.
create function private.rm384_assert_existing_tables_v1(p_restaurant uuid,p_reservation uuid,p_tables uuid[])
returns void language plpgsql stable security invoker set search_path='' as $existing$
declare
 booking public.reservations%rowtype;
 added uuid[];
 revisable boolean;
begin
 perform private.rm384_assert_selection_v1(p_tables);
 select * into booking from public.reservations r where r.restaurant_id=p_restaurant and r.id=p_reservation;
 if not found or booking.status not in ('reserved','confirmed','late','arrived','seated') then
  raise exception 'Dossier indisponible.' using errcode='42501',detail='FORBIDDEN';
 end if;
 revisable:=booking.status<>'seated' and exists(select 1 from private.rm_release05_capacity_commitments c where c.reservation_id=p_reservation and c.kind='revisable');
 select array_agg(x.id) into added from unnest(p_tables) x(id)
 where revisable or not exists(select 1 from public.reservation_tables a where a.restaurant_id=p_restaurant and a.reservation_id=p_reservation and a.table_id=x.id);
 if added is not null then perform private.rm384_assert_new_booking_tables_v1(p_restaurant,booking.starts_at,booking.ends_at,added);end if;
end $existing$;
revoke all on function private.rm384_assert_existing_tables_v1(uuid,uuid,uuid[]) from public,anon,authenticated,service_role;

-- Preserve harmless metadata edits to existing dossiers. A change to date,
-- duration, covers or table set is a new allocation and must recheck all tables.
create function private.rm384_assert_edit_tables_v1(p_restaurant uuid,p_reservation uuid,p_guests integer,p_start timestamptz,p_end timestamptz,p_tables uuid[])
returns void language plpgsql stable security invoker set search_path='' as $edit$
declare
 booking public.reservations%rowtype;
 assigned uuid[];
begin
 perform private.rm384_assert_selection_v1(p_tables);
 select * into booking from public.reservations r where r.restaurant_id=p_restaurant and r.id=p_reservation;
 if not found or booking.status not in ('reserved','confirmed','late','arrived') then
  raise exception 'Dossier indisponible.' using errcode='42501',detail='FORBIDDEN';
 end if;
 select array_agg(a.table_id order by a.table_id) into assigned from public.reservation_tables a where a.restaurant_id=p_restaurant and a.reservation_id=p_reservation;
 if p_guests is not distinct from booking.party_size and p_start is not distinct from booking.starts_at
    and p_end is not distinct from booking.ends_at and assigned is not null
    and cardinality(assigned)=cardinality(p_tables) and assigned @> p_tables then return;end if;
 perform private.rm384_assert_new_booking_tables_v1(p_restaurant,p_start,p_end,p_tables);
end $edit$;
revoke all on function private.rm384_assert_edit_tables_v1(uuid,uuid,integer,timestamptz,timestamptz,uuid[]) from public,anon,authenticated,service_role;

-- No selection or confirmation is permitted by this calculation alone.
-- Always retain the existing blocking assignments, holds and arrival count.
create function private.rm384_open_capacity_v1(p_restaurant uuid,p_day date,p_key text)
returns table(physical_seats integer,open_seats integer)
language sql stable security invoker set search_path='' as $capacity$
 select coalesce((select sum(t.seats) from public.restaurant_rooms r join public.restaurant_tables t
   on t.restaurant_id=r.restaurant_id and t.room_id=r.id and t.active
   where r.restaurant_id=p_restaurant and r.active),0)::integer,
  coalesce((select sum(t.seats) from private.rm384_open_tables_v1(p_restaurant,p_day,p_key) t),0)::integer
 from private.rm384_shift_window_v1(p_restaurant,p_day,p_key)
$capacity$;

-- Internal, read-only closure guard. The future manager mutation must run this
-- after acquiring the common restaurant mutation lock, before writing the state.
-- An unresolved/revisable assignment never manufactures spare capacity.
create function private.rm384_closure_conflicts_v1(p_restaurant uuid,p_day date,p_key text,p_room uuid,p_now timestamptz)
returns table(commitments boolean,held boolean)
language sql stable security invoker set search_path='' as $conflicts$
 with room as (
  select r.id from public.restaurant_rooms r where r.restaurant_id=p_restaurant and r.id=p_room and r.active
 ), bounds as (
  select w.starts_at,w.last_arrival+make_interval(mins=>w.duration) as ends_at
  from private.rm384_shift_window_v1(p_restaurant,p_day,p_key) w cross join room
 ), room_tables as (
  select t.id from public.restaurant_tables t join room r on r.id=t.room_id where t.restaurant_id=p_restaurant
 )
 select exists (
  select 1 from public.reservations r where r.restaurant_id=p_restaurant and exists(select 1 from room_tables)
   and r.status in ('reserved','confirmed','late','arrived','seated')
   and (r.status='seated' or r.starts_at<b.ends_at and r.ends_at>b.starts_at)
   and (exists(select 1 from private.rm_release05_capacity_commitments c where c.reservation_id=r.id and c.kind='revisable')
     or not exists(select 1 from public.reservation_tables a where a.restaurant_id=p_restaurant and a.reservation_id=r.id)
     or exists(select 1 from public.reservation_tables a join room_tables t on t.id=a.table_id
        where a.restaurant_id=p_restaurant and a.reservation_id=r.id))
 ), exists (
  select 1 from public.table_holds h join room_tables t on t.id=h.table_id
   where h.restaurant_id=p_restaurant and h.expires_at>p_now
     and h.starts_at<b.ends_at and h.ends_at>greatest(b.starts_at,p_now)
 ) from bounds b where p_now is not null
$conflicts$;
-- Use the existing revision signal; do not create another Realtime feed.
create trigger rm384_signal_change after insert or update or delete on private.rm384_room_states
 for each row execute function private.signal_restaurant_change();

-- PRIVATE ONLY. Every allocation/confirmation path must consume the same
-- room-state contract and tenant lock before this can become an exposed RPC.
-- No direct execution rights are granted. A manager derives their establishment
-- from the existing authenticated server identity, never from supplied JSON.
create function private.rm384_set_room_state_v1(p_day date,p_key text,p_room uuid,p_state text,p_expected_revision text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $change$
declare
 venue uuid;
 previous text;
 current_revision text;
 conflicts record;
 stamp timestamptz;
begin
 if auth.uid() is null or private.current_staff_role() is distinct from 'fb_admin' then
  raise exception 'Action réservée au responsable Restaurant.' using errcode='42501',detail='FORBIDDEN';
 end if;
 venue:=private.lock_restaurant_mutation_v1();
 if venue is null or venue is distinct from private.staff_restaurant() then
  raise exception 'Compte non autorisé.' using errcode='42501',detail='FORBIDDEN';
 end if;
 if p_state is null or p_state not in ('open','closed','reserve') or p_key is null or p_key not in ('lunch','dinner') or p_day is null or p_room is null then
  raise exception 'État ou service invalide.' using errcode='22023',detail='INVALID_CHANGE';
 end if;
 -- Acquire the shared tenant lock first. Catalogue and hours are read under
 -- row locks so an update to either cannot race with a room-state mutation.
 perform 1 from public.restaurant_hours h where h.restaurant_id=venue for share;
 perform 1 from public.restaurant_rooms r where r.restaurant_id=venue and r.id=p_room and r.active for share;
 if not found then raise exception 'Salle indisponible.' using errcode='42501',detail='FORBIDDEN';end if;
 if not exists(select 1 from private.rm384_shift_window_v1(venue,p_day,p_key)) then
  raise exception 'Service indisponible.' using errcode='22023',detail='OUTSIDE_SERVICE';
 end if;
 current_revision:=private.rm012_sync_api()->>'revision';
 if current_revision is null or p_expected_revision is distinct from current_revision then
  raise exception 'Le service a changé. Actualisez.' using errcode='40001',detail='STALE_VERSION';
 end if;
 select s.state into previous from private.rm384_room_states s where s.restaurant_id=venue and s.service_day=p_day and s.service_key=p_key and s.room_id=p_room;
 previous:=coalesce(previous,'open');
 if previous=p_state then return jsonb_build_object('state',previous,'revision',current_revision,'changed',false);end if;
 if previous='open' and p_state<>'open' then
  stamp:=private.rm012_now();
  select * into conflicts from private.rm384_closure_conflicts_v1(venue,p_day,p_key,p_room,stamp);
  if not found or conflicts.commitments is distinct from false or conflicts.held is distinct from false then
   raise exception 'Des engagements protègent cette salle.' using errcode='23P01',detail='ROOM_COMMITMENTS';
  end if;
 end if;
 insert into private.rm384_room_states(restaurant_id,service_day,service_key,room_id,state)
 values(venue,p_day,p_key,p_room,p_state)
 on conflict(restaurant_id,service_day,service_key,room_id) do update set state=excluded.state;
 return jsonb_build_object('state',p_state,'revision',private.rm012_sync_api()->>'revision','changed',true);
end $change$;
revoke all on function private.rm384_set_room_state_v1(date,text,uuid,text,text) from public,anon,authenticated,service_role;

revoke all on function private.rm384_closure_conflicts_v1(uuid,date,text,uuid,timestamptz) from public,anon,authenticated,service_role;

revoke all on function private.rm384_shift_window_v1(uuid,date,text) from public,anon,authenticated,service_role;
revoke all on function private.rm384_arrival_window_v1(uuid,timestamptz) from public,anon,authenticated,service_role;
revoke all on function private.rm384_open_capacity_v1(uuid,date,text) from public,anon,authenticated,service_role;
commit;
