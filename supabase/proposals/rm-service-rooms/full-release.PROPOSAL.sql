-- RM384 COMPLETE CANDIDATE — DEV only, authorized after recipe, DO NOT apply partial tranches.
-- One atomic transaction: any metadata drift, privilege error or restrictive/nonempty state aborts all changes.
begin;
set local lock_timeout='3s';
-- Tranche room-state-contract.PROPOSAL.sql
-- RM-384: isolated server contract. INCOMPLETE RELEASE: DO NOT APPLY TO HOSTED DEV.
-- No exposed RPC, no grants and no changes to any booking function. Activation
-- requires the atomic manager write + every allocation/confirmation path first.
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

-- Tranche room-state-access.PROPOSAL.sql
-- RM384 ACCESS CANDIDATE. DO NOT apply to hosted DEV before every allocation
-- and confirmation route has been reconciled, tested and authorized together.
-- Only new objects are granted to pre-existing scoped writers. Employee
-- gateway identities remain unprivileged; their existing postgres-owned
-- functions derive and verify the tenant/rank before calling the shared guard.
set local lock_timeout='3s';
create policy rm384_writer_read on private.rm384_room_states for select to resto_service_writer,rm015_public_writer
 using (restaurant_id=(select private.staff_restaurant()));
create policy rm384_manager_insert on private.rm384_room_states for insert to resto_service_writer
 with check (restaurant_id=(select private.staff_restaurant()) and (select private.current_staff_role())='fb_admin');
create policy rm384_manager_update on private.rm384_room_states for update to resto_service_writer
 using (restaurant_id=(select private.staff_restaurant()) and (select private.current_staff_role())='fb_admin')
 with check (restaurant_id=(select private.staff_restaurant()) and (select private.current_staff_role())='fb_admin');
grant select on private.rm384_room_states to resto_service_writer,rm015_public_writer;
grant insert,update on private.rm384_room_states to resto_service_writer;
grant execute on function private.rm384_shift_window_v1(uuid,date,text),private.rm384_arrival_window_v1(uuid,timestamptz),
 private.rm384_open_tables_v1(uuid,date,text),private.rm384_open_capacity_v1(uuid,date,text),
 private.rm384_ranked_new_booking_sets_v1(uuid,uuid,uuid[],integer,timestamptz,timestamptz)
 to resto_service_writer,rm015_public_writer;
grant execute on function private.rm384_assert_selection_v1(uuid[]),private.rm384_assert_new_booking_tables_v1(uuid,timestamptz,timestamptz,uuid[]),
 private.rm384_assert_existing_tables_v1(uuid,uuid,uuid[]),private.rm384_assert_edit_tables_v1(uuid,uuid,integer,timestamptz,timestamptz,uuid[]),
 private.rm384_closure_conflicts_v1(uuid,date,text,uuid,timestamptz),private.rm384_set_room_state_v1(date,text,uuid,text,text)
 to resto_service_writer;

-- Raw room detail is deliberately restricted to the Restaurant manager.
-- Reception obtains only existing availability/alternative APIs, no room IDs.
create function public.rm384_room_states_v1(p_day date,p_key text)
returns jsonb language plpgsql volatile security definer set search_path='' as $read$
declare venue uuid;capacity jsonb;rooms jsonb;
begin
 if auth.uid() is null or private.current_staff_role() is distinct from 'fb_admin' then
  raise exception 'Action réservée au responsable Restaurant.' using errcode='42501',detail='FORBIDDEN';
 end if;
 venue:=private.lock_restaurant_mutation_v1();
 if venue is null or venue is distinct from private.staff_restaurant() then
  raise exception 'Compte non autorisé.' using errcode='42501',detail='FORBIDDEN';
 end if;
 select to_jsonb(c) into capacity from private.rm384_open_capacity_v1(venue,p_day,p_key) c;
 if capacity is null then raise exception 'Service indisponible.' using errcode='22023',detail='OUTSIDE_SERVICE';end if;
 select coalesce(jsonb_agg(jsonb_build_object('room_id',r.id,'state',case when not r.active then 'closed' else coalesce(s.state,'open') end,'active',r.active) order by r.id),'[]'::jsonb) into rooms
 from public.restaurant_rooms r left join private.rm384_room_states s on s.restaurant_id=r.restaurant_id and s.room_id=r.id and s.service_day=p_day and s.service_key=p_key
 where r.restaurant_id=venue;
 return jsonb_build_object('rooms',rooms,'capacity',capacity,'revision',private.rm012_sync_api()->>'revision');
end $read$;
create function public.rm384_set_room_state_v1(p_day date,p_key text,p_room uuid,p_state text,p_expected_revision text)
returns jsonb language sql volatile security definer set search_path='' as $write$
 select private.rm384_set_room_state_v1(p_day,p_key,p_room,p_state,p_expected_revision)
$write$;
revoke all on function public.rm384_room_states_v1(date,text),public.rm384_set_room_state_v1(date,text,uuid,text,text)
 from public,anon,authenticated,service_role;
-- Existing owner, only CREATE needed to transfer the new function ownership;
-- preserve any historical privilege and remove temporary CREATE before commit.
do $owners$
declare had_create boolean:=has_schema_privilege('resto_service_writer','public','CREATE');
begin
 if not had_create then grant create on schema public to resto_service_writer;end if;
 alter function public.rm384_room_states_v1(date,text) owner to resto_service_writer;
 alter function public.rm384_set_room_state_v1(date,text,uuid,text,text) owner to resto_service_writer;
 if not had_create then revoke create on schema public from resto_service_writer;end if;
end $owners$;
grant execute on function public.rm384_room_states_v1(date,text),public.rm384_set_room_state_v1(date,text,uuid,text,text) to authenticated;

-- Tranche room-state-routing.PROPOSAL.sql
-- RM384 forward exact routing candidate; only within authorized full bundle.
set local lock_timeout='3s';
lock table private.rm384_room_states in share row exclusive mode;
-- Installing or removing the routing guard cannot silently reinterpret any closed/reserve service.
do $rm384_state$ begin
 if exists(select 1 from private.rm384_room_states where state <> 'open') then
  raise exception 'RM384 activation refused: restrictive service state exists' using errcode='55000';
 end if;
end $rm384_state$;
create temp table rm384_route_preflight on commit drop as
 select v.sig,v.schema_name,v.owner_name,v.before_hash,v.after_hash,p.oid,p.proowner,p.proacl,p.prosecdef,p.proconfig, n.nspacl
 from (values
 ('private.acquire_table_hold(uuid,timestamp with time zone,timestamp with time zone)','private','resto_service_writer','863c4f6d61edbf21bd092b68a6856219','1167ac09f0e5e2f3df161033fd91dcc0'),
 ('private.acquire_table_hold_v2(uuid,timestamp with time zone,timestamp with time zone,uuid)','private','resto_service_writer','6067850714ad34ecfbc839a4e1ddc853','57850825fc15621c8de236ea7e17c803'),
 ('private.confirm_reservation(text,text,integer,timestamp with time zone,timestamp with time zone,uuid[],text)','private','resto_service_writer','b578d10e07bcb49988c32192e37d5d46','69d714123eb04b4e76a0a4a9a00e3620'),
 ('public.booking_draft_v3(uuid,text,timestamp with time zone,timestamp with time zone,integer,uuid[],text,text,text)','public','resto_service_writer','7393944162badd500a6c003daf9e5537','62fb7441e79b3c5dba85fd63800cb5bd'),
 ('private.update_reservation_v4(uuid,uuid,text,text,integer,timestamp with time zone,timestamp with time zone,uuid[],text)','private','resto_service_writer','5950239496f4e8a4af87e60041d75c7a','b14d58f95630a030c77d12c11bd9d6d3'),
 ('private.express_check_tables_v2(uuid,uuid[],integer,tstzrange,timestamp with time zone,uuid)','private','resto_service_writer','72b695022d58938c2fcb84b11c4d15c7','737bbabc2d8ca17ee171749c6e19daec'),
 ('public.apply_smart_placement_v3(uuid,jsonb)','public','postgres','af6199a51def29c079abd87d53f96d11','d7d8d97f7ab8adce3ad3201098fec799'),
 ('public.apply_smart_placement_v4(uuid,jsonb,boolean,boolean)','public','resto_service_writer','6caa5e9cfd57047e6ace67eb2bae79dc','8108b15073320e85b2108f142d4c9e57'),
 ('public.move_seated_party_v1(uuid,uuid,uuid)','public','resto_service_writer','3c3c872dc1f00353a5e1aaf33ef2cb6e','af1b1dad43f051a878ace81e7def901f'),
 ('public.seat_reservation_v1(uuid,text,uuid)','public','resto_service_writer','e6b51a404a6108c2fc78f06a806de1da','e5bb91ddf7062037abd18075fe9ae5af'),
 ('public.rm_release05_install_v1(text,uuid,uuid,uuid[])','public','resto_service_writer','d9e036f5c7add2537e2abc3ae2363034','5f1fa04d0ab93248de67a3623d598efc'),
 ('private.rm015_slot(uuid,date,text,time without time zone,integer,uuid)','private','rm015_public_writer','695145da7420c7ecae901cad04f9c88d','16176ccfe975180a5297a966e76cd888')
 ) as v(sig,schema_name,owner_name,before_hash,after_hash)
 left join pg_catalog.pg_proc p on p.oid=pg_catalog.to_regprocedure(v.sig)
 left join pg_catalog.pg_namespace n on n.oid=p.pronamespace;
do $rm384_preflight$ begin
 if exists(select 1 from pg_temp.rm384_route_preflight q where q.oid is null or pg_catalog.pg_get_userbyid(q.proowner) is distinct from q.owner_name or pg_catalog.md5(pg_catalog.pg_get_functiondef(q.oid)) is distinct from q.before_hash) then
  raise exception 'RM384 route owner, signature or definition drift' using errcode='55000';
 end if;
 if exists(select 1 from pg_temp.rm384_route_preflight q where not pg_catalog.has_schema_privilege(current_user,q.schema_name,'CREATE') or not pg_catalog.pg_has_role(current_user,q.proowner,'USAGE')) then
  raise exception 'RM384 migration executor lacks existing rights' using errcode='42501';
 end if;
end $rm384_preflight$;

CREATE OR REPLACE FUNCTION private.acquire_table_hold(p_table_id uuid, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_user uuid := auth.uid(); v_hold uuid; v_conflict boolean;
begin
 if v_user is null or (select private.current_staff_role()) not in ('reception','fb_admin') then
  raise exception 'Accès non autorisé' using errcode='42501',detail='FORBIDDEN';
 end if;
 if p_table_id is null or p_starts_at is null or p_ends_at is null
 or p_ends_at<=p_starts_at or p_ends_at-p_starts_at>interval '6 hours'
 or p_starts_at<now()-interval '5 minutes' then
  raise exception 'Créneau invalide' using errcode='22023',detail='INVALID_INPUT';
 end if;
 perform private.lock_restaurant_mutation_v1();
 perform private.rm384_assert_new_booking_tables_v1(private.staff_restaurant(),p_starts_at,p_ends_at,array[p_table_id]);
 perform pg_advisory_xact_lock(hashtextextended(p_table_id::text,0));
 if not exists(select 1 from public.restaurant_tables t where t.id=p_table_id and t.active
   and exists(select 1 from public.restaurant_rooms m where m.id=t.room_id and m.active)) then
  raise exception 'Table indisponible' using errcode='22023',detail='INVALID_INPUT';
 end if;
 select exists(
  select 1 from public.reservation_tables rt
  join public.reservations r on r.id=rt.reservation_id
  where rt.table_id=p_table_id and r.status in ('reserved','confirmed','late','arrived','seated')
  and r.starts_at<p_ends_at and r.ends_at>p_starts_at
 ) into v_conflict;
 if v_conflict then raise exception 'Table déjà réservée' using errcode='23P01',detail='TABLE_CONFLICT'; end if;
 select h.id into v_hold from public.table_holds h
 where h.table_id=p_table_id and h.expires_at>clock_timestamp()
 and h.starts_at<p_ends_at and h.ends_at>p_starts_at
 and h.held_by=v_user
 order by h.created_at desc limit 1;
 if exists(select 1 from public.table_holds h
 where h.table_id=p_table_id and h.expires_at>clock_timestamp()
 and h.starts_at<p_ends_at and h.ends_at>p_starts_at
 and h.held_by IS DISTINCT FROM v_user) then
  raise exception 'Table temporairement bloquée par un collègue' using errcode='23P01',detail='HOLD_CONFLICT';
 end if;
 if v_hold is not null then
  update public.table_holds set starts_at=p_starts_at,ends_at=p_ends_at,
  expires_at=clock_timestamp()+interval '3 minutes' where id=v_hold;
 else
  insert into public.table_holds(table_id,held_by,starts_at,ends_at,expires_at)
  values(p_table_id,v_user,p_starts_at,p_ends_at,clock_timestamp()+interval '3 minutes')
  returning id into v_hold;
 end if;
 return v_hold;
end $function$;

CREATE OR REPLACE FUNCTION private.acquire_table_hold_v2(p_table_id uuid, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone, p_owner_token uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid;
begin
 if auth.uid() is null or private.current_staff_role() not in ('reception','fb_admin') then raise exception 'Accès refusé' using errcode='42501'; end if;
 if p_owner_token is null then raise exception 'Jeton de session requis' using errcode='22023'; end if;
 perform private.lock_restaurant_mutation_v1();
 perform pg_advisory_xact_lock(hashtextextended(p_table_id::text,0));
 if exists(select 1 from public.table_holds where table_id=p_table_id and expires_at>clock_timestamp()
 and starts_at<p_ends_at and ends_at>p_starts_at and (held_by is distinct from auth.uid() or owner_token is distinct from p_owner_token))
 then raise exception 'Table déjà bloquée par une autre session' using errcode='23P01'; end if;
 v_id:=private.acquire_table_hold(p_table_id,p_starts_at,p_ends_at);
 update public.table_holds set owner_token=p_owner_token where id=v_id and held_by=auth.uid();
 return v_id;
end $function$;

CREATE OR REPLACE FUNCTION private.confirm_reservation(p_guest_name text, p_hotel_room text, p_party_size integer, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone, p_table_ids uuid[], p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_user uuid := auth.uid();
 v_role text;
 v_table uuid;
 v_id uuid;
 v_count integer;
 v_seats integer;
 v_room text := nullif(btrim(p_hotel_room),'');
begin
 perform private.validate_booking_identity_v1(p_hotel_room,p_notes);
 v_role := private.current_staff_role();
 if v_user is null or v_role is null or v_role not in ('reception','fb_admin') then
  raise exception 'Accès non autorisé' using errcode='42501',detail='FORBIDDEN';
 end if;
 if p_guest_name is null or length(btrim(p_guest_name)) not between 1 and 160
 or p_party_size is null or p_party_size not between 1 and 50
 or p_starts_at is null or p_ends_at is null
 or p_ends_at <= p_starts_at or p_ends_at-p_starts_at > interval '6 hours'
 or p_starts_at < now()-interval '5 minutes'
 or p_table_ids is null or cardinality(p_table_ids) not between 1 and 4
 or array_position(p_table_ids,null) is not null then
  raise exception 'Réservation invalide' using errcode='22023',detail='INVALID_INPUT';
 end if;
 if v_room is not null and length(v_room)>40 then
  raise exception 'Numéro de chambre invalide' using errcode='22023',detail='INVALID_INPUT';
 end if;
 select count(*) into v_count from (select distinct x from unnest(p_table_ids) x) q;
 if v_count <> cardinality(p_table_ids) then
  raise exception 'Tables en double' using errcode='22023',detail='INVALID_INPUT';
 end if;
 perform private.lock_restaurant_mutation_v1();
 perform private.rm384_assert_new_booking_tables_v1(private.staff_restaurant(),p_starts_at,p_ends_at,p_table_ids);
 -- Lock all table IDs in stable order: acquisition uses the same advisory lock.
 for v_table in select distinct x from unnest(p_table_ids) x order by x loop
  perform pg_advisory_xact_lock(hashtextextended(v_table::text,0));
 end loop;
 -- Lock hotel-room identity to serialize duplicate-room checks.
 if v_room is not null then
  perform pg_advisory_xact_lock(hashtextextended('hotel-room:'||private.staff_restaurant()::text||':'||lower(v_room),0));
 end if;
 select count(*),coalesce(sum(seats),0) into v_count,v_seats
 from public.restaurant_tables t where t.id=any(p_table_ids) and t.active
  and exists(select 1 from public.restaurant_rooms m where m.id=t.room_id and m.active);
 if v_count <> cardinality(p_table_ids) or v_seats < p_party_size then
  raise exception 'Tables inexistantes, désactivées ou capacité insuffisante' using errcode='22023',detail='INVALID_INPUT';
 end if;
 -- Every selected table must have an unexpired hold owned by this user
 -- for exactly this booking interval.
 if exists (
  select 1 from unnest(p_table_ids) x
  where not exists(
   select 1 from public.table_holds h
   where h.table_id=x and h.held_by=v_user and h.expires_at>clock_timestamp()
   and h.starts_at=p_starts_at and h.ends_at=p_ends_at
  )
 ) then
  raise exception 'Verrouillage expiré ou absent : sélectionnez à nouveau les tables' using errcode='23P01',detail='HOLD_EXPIRED';
 end if;
 if exists (
  select 1 from public.reservation_tables rt
  join public.reservations r on r.id=rt.reservation_id
  where rt.table_id=any(p_table_ids)
  and r.status in ('reserved','confirmed','late','arrived','seated')
  and r.starts_at<p_ends_at and r.ends_at>p_starts_at
 ) or exists (
  select 1 from public.table_holds h
  where h.table_id=any(p_table_ids) and h.held_by IS DISTINCT FROM v_user
  and h.expires_at>clock_timestamp()
  and h.starts_at<p_ends_at and h.ends_at>p_starts_at
 ) then
  raise exception 'Conflit de disponibilité des tables' using errcode='23P01',detail='TABLE_CONFLICT';
 end if;
 if v_room is not null and not coalesce(v_role='fb_admin' and p_notes='[RM:WALKIN_SEPARATE_OCCUPANT_V1]' and current_setting('restomanager.second_occupant_confirmed',true)='yes',false) and exists (
  select 1 from public.reservations r
  where r.restaurant_id=private.staff_restaurant() and lower(btrim(r.hotel_room))=lower(v_room)
  and r.status in ('reserved','confirmed','late','arrived','seated')
  and r.starts_at<p_ends_at and r.ends_at>p_starts_at
 ) then
  raise exception 'Cette chambre possède déjà une réservation sur ce créneau' using errcode='23P01',detail='ROOM_CONFLICT';
 end if;
 insert into public.reservations(guest_name,hotel_room,party_size,starts_at,ends_at,notes,created_by)
 values(btrim(p_guest_name),v_room,p_party_size,p_starts_at,p_ends_at,p_notes,v_user)
 returning id into v_id;
 insert into public.reservation_tables(reservation_id,table_id)
 select v_id,x from unnest(p_table_ids) x;
 delete from public.table_holds
 where held_by=v_user and table_id=any(p_table_ids)
 and starts_at=p_starts_at and ends_at=p_ends_at;
 return v_id;
end $function$;

CREATE OR REPLACE FUNCTION public.booking_draft_v3(p_key uuid, p_action text, p_start timestamp with time zone DEFAULT NULL::timestamp with time zone, p_end timestamp with time zone DEFAULT NULL::timestamp with time zone, p_guests integer DEFAULT NULL::integer, p_tables uuid[] DEFAULT NULL::uuid[], p_name text DEFAULT NULL::text, p_room text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare staff_role text;d private.booking_drafts_v3;candidate record;t uuid;held uuid[];deadline timestamptz;
begin
 perform private.lock_restaurant_mutation_v1();
 staff_role:=private.current_staff_role();
 if p_key is null then raise exception 'Référence de saisie invalide.' using errcode='22023',detail='INVALID_INPUT';end if;
 perform pg_advisory_xact_lock(hashtextextended('draft:'||p_key::text,0));
 select * into d from private.booking_drafts_v3 where key=p_key;
 if found and d.staff<>auth.uid() then raise exception 'Compte non autorisé.' using errcode='42501',detail='FORBIDDEN';end if;
 if p_action='release' then
  -- Never remove committed operation keys: retries must not create a second booking.
  if d.booking is null then
   delete from public.table_holds where held_by=auth.uid() and owner_token=d.lock_token;
   delete from private.booking_drafts_v3 where key=p_key and staff=auth.uid();
   return jsonb_build_object('state','released','reservation_id',null);
  end if;
  -- A confirmation may have committed since the client's previous status read.
  return jsonb_build_object('state','committed','reservation_id',d.booking,'booking',d.booking,'tables',d.ids);
 elsif p_action in ('confirm','confirm_promised') then
  /* RM_RELEASE05_PROMISE_BEGIN */
  if p_action='confirm_promised' then
   if staff_role is distinct from 'fb_admin' then
    raise exception 'Promesse réservée au Restaurant.' using errcode='42501',detail='FORBIDDEN';
   end if;
   if not private.rm_release05_qa_enabled_v1(private.staff_restaurant()) then
    raise exception 'Promesse de table indisponible.' using errcode='55000',detail='CAPACITY_DISABLED';
   end if;
   if p_tables is null or d.ids is null or cardinality(p_tables)<>cardinality(d.ids)
     or not (p_tables @> d.ids)
     or (d.booking is not null and not exists (
       select 1 from private.rm_release05_capacity_commitments c where c.reservation_id=d.booking and c.kind='promised'
     )) then
    raise exception 'Les tables maintenues ont changé.' using errcode='40001',detail='CAPACITY_STALE';
   end if;
  end if;
  /* RM_RELEASE05_PROMISE_END */
  if d.key is null then raise exception 'Maintien expiré. Revérifiez la disponibilité.' using errcode='23P01',detail='HOLD_EXPIRED';end if;
  if d.booking is null then
   if d.expires<=clock_timestamp() then raise exception 'Maintien expiré. Revérifiez la disponibilité.' using errcode='23P01',detail='HOLD_EXPIRED';end if;
   perform private.rm384_assert_new_booking_tables_v1(private.staff_restaurant(),d.starts,d.ends,d.ids);
 d.booking:=private.confirm_reservation_v3(p_name,p_room,d.guests,d.starts,d.ends,d.ids,d.lock_token,p_notes);
   /* RM_RELEASE05_CHANNELS_BEGIN */
   if private.rm_release05_qa_enabled_v1(private.staff_restaurant()) then
    perform private.rm_release05_confirm_qa_v1(private.staff_restaurant(),d.booking,d.ids,
     case when p_action='confirm_promised' then 'promised' else 'revisable' end);
   end if;
   /* RM_RELEASE05_CHANNELS_END */
   update private.booking_drafts_v3 set booking=d.booking where key=p_key and staff=auth.uid();
  end if;
  return jsonb_build_object('booking',d.booking,'tables',d.ids);
 elsif p_action='extend' then
  if d.key is null or d.booking is not null or d.expires<=clock_timestamp() then
   raise exception 'Maintien expiré. Revérifiez la disponibilité.' using errcode='23P01',detail='HOLD_EXPIRED';end if;
  perform private.rm384_assert_new_booking_tables_v1(private.staff_restaurant(),d.starts,d.ends,d.ids);
 deadline:=clock_timestamp()+interval '3 minutes';
  update public.table_holds set expires_at=deadline where held_by=auth.uid() and owner_token=d.lock_token
   and table_id=any(d.ids) and starts_at=d.starts and ends_at=d.ends and expires_at>clock_timestamp();
  if (select count(*) from public.table_holds where held_by=auth.uid() and owner_token=d.lock_token
       and table_id=any(d.ids) and expires_at=deadline)<>cardinality(d.ids) then
   raise exception 'Maintien expiré. Revérifiez la disponibilité.' using errcode='23P01',detail='HOLD_EXPIRED';end if;
  update private.booking_drafts_v3 set expires=deadline where key=p_key;
 elsif p_action='hold' then
  if d.key is not null then
   if d.starts is distinct from p_start or d.ends is distinct from p_end or d.guests is distinct from p_guests
    or (p_tables is not null and not (d.ids @> p_tables and p_tables @> d.ids)) then
    raise exception 'Cette saisie correspond à une autre demande.' using errcode='22023',detail='INVALID_INPUT';end if;
   if d.booking is not null then return jsonb_build_object('booking',d.booking,'tables',d.ids);end if;
   if d.expires<=clock_timestamp() or (select count(*) from public.table_holds where held_by=auth.uid()
     and owner_token=d.lock_token and table_id=any(d.ids) and starts_at=d.starts and ends_at=d.ends
     and expires_at>clock_timestamp())<>cardinality(d.ids) then
    raise exception 'Maintien expiré. Revérifiez la disponibilité.' using errcode='23P01',detail='HOLD_EXPIRED';end if;
   deadline:=d.expires;
  else
   if p_guests is null or p_guests not between 1 and 50 or p_start is null or p_end is null or p_end<=p_start
    or p_start<now()-interval '5 minutes' or p_end-p_start>interval '6 hours'
    or (p_tables is not null and (cardinality(p_tables) not between 1 and 3 or array_position(p_tables,null) is not null
      or cardinality(p_tables)<>(select count(distinct x) from unnest(p_tables) x))) then
    raise exception 'Créneau ou couverts invalides.' using errcode='22023',detail='INVALID_INPUT';end if;
   if not private.restaurant_service_open_at_v1(private.staff_restaurant(),p_start) then
    raise exception 'Choisissez un créneau pendant un service ouvert.' using errcode='22023',detail='OUTSIDE_SERVICE';end if;
   if staff_role='reception' and p_tables is not null then
    raise exception 'La table est attribuée automatiquement.' using errcode='42501',detail='FORBIDDEN';end if;
   delete from private.booking_drafts_v3 where staff=auth.uid() and booking is null and expires<clock_timestamp()-interval '1 day';
   d.lock_token:=gen_random_uuid();
   for candidate in select * from private.rm384_ranked_new_booking_sets_v1(private.staff_restaurant(),null,null,p_guests,p_start,p_end) c
    where cardinality(c.ids)<=3 and (p_tables is null or (cardinality(c.ids)=cardinality(p_tables) and c.ids @> p_tables)) loop
    begin
     held:='{}';
     foreach t in array candidate.ids loop held:=array_append(held,private.acquire_table_hold_v2(t,p_start,p_end,d.lock_token));end loop;
     d.ids:=candidate.ids;exit;
    exception when exclusion_violation then null;
    end;
   end loop;
   if d.ids is null then
    if exists(select 1 from public.table_holds h where h.expires_at>clock_timestamp() and h.starts_at<p_end
      and h.ends_at>p_start and (p_tables is null or h.table_id=any(p_tables))) then
     raise exception 'Une table est temporairement maintenue. Revérifiez la disponibilité.' using errcode='23P01',detail='HOLD_CONFLICT';
    end if;
    raise exception 'Aucune table compatible disponible pour ce créneau.' using errcode='23P01',detail='NO_COMPATIBLE_TABLE';
   end if;
   update public.table_holds set draft_role=staff_role where id=any(held);
   select min(expires_at) into deadline from public.table_holds where id=any(held);
   insert into private.booking_drafts_v3(key,staff,lock_token,ids,guests,starts,ends,expires)
    values(p_key,auth.uid(),d.lock_token,d.ids,p_guests,p_start,p_end,deadline);
  end if;
 else raise exception 'Action inconnue.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 select array_agg(id order by id) into held from public.table_holds where held_by=auth.uid() and owner_token=d.lock_token;
 return jsonb_build_object('tables',d.ids,'holds',held,'seconds',greatest(0,extract(epoch from deadline-clock_timestamp())));
end $function$;

CREATE OR REPLACE FUNCTION private.update_reservation_v4(p_reservation_id uuid, p_expected_version uuid, p_guest_name text, p_hotel_room text, p_party_size integer, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone, p_table_ids uuid[], p_notes text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_status text;v_version uuid;v_old_room text;v_room text:=nullif(btrim(p_hotel_room),'');
 v_table uuid;v_lock_room text;v_count integer;v_seats integer;
begin
 perform private.lock_restaurant_mutation_v1();
 if auth.uid() is null or coalesce(private.current_staff_role(),'') not in ('reception','fb_admin') then
  raise exception 'Accès refusé' using errcode='42501',detail='FORBIDDEN';
 end if;
 if p_expected_version is null then
  raise exception 'Actualisez la fiche avant de la modifier.' using errcode='RM002',detail='MISSING_VERSION';
 end if;
 if p_guest_name is null or length(btrim(p_guest_name)) not between 1 and 160
    or p_party_size is null or p_party_size not between 1 and 50
    or p_starts_at is null or p_ends_at is null or p_ends_at<=p_starts_at
    or p_ends_at-p_starts_at>interval '6 hours' or (v_room is not null and length(v_room)>40)
    or p_table_ids is null or cardinality(p_table_ids) not between 1 and 20
    or array_position(p_table_ids,null) is not null
    or (select count(distinct x) from unnest(p_table_ids) x)<>cardinality(p_table_ids) then
  raise exception 'Données invalides' using errcode='22023',detail='INVALID_INPUT';
 end if;
 -- RLS applies to this non-owner, non-BYPASSRLS function owner.
 select status,hotel_room,edit_version into v_status,v_old_room,v_version
  from public.reservations where id=p_reservation_id for update;
 if not found then raise exception 'Réservation introuvable' using errcode='P0002';end if;
 if v_version is distinct from p_expected_version then
  raise exception 'Cette réservation a été modifiée. Votre saisie n’a pas été enregistrée.' using errcode='RM001',detail='STALE_VERSION';
 end if;
 if v_status not in ('reserved','confirmed','late','arrived') then
  raise exception 'Statut non modifiable' using errcode='22023',detail='INVALID_INPUT';
 end if;
 perform private.validate_booking_identity_v1(p_hotel_room,p_notes,v_old_room,true);
 perform private.rm384_assert_edit_tables_v1(private.staff_restaurant(),p_reservation_id,p_party_size,p_starts_at,p_ends_at,p_table_ids);
 -- Serialize all mutations before rows, then lock the complete table set.
 for v_table in select distinct x from (
   select table_id x from public.reservation_tables where reservation_id=p_reservation_id
   union select unnest(p_table_ids)) z order by x loop
  perform pg_advisory_xact_lock(hashtextextended(v_table::text,0));
 end loop;
 if not private.check_fusion_selection(p_table_ids) then
  raise exception 'Tables non fusionnables' using errcode='22023',detail='INVALID_INPUT';
 end if;
 -- Same room lock namespace as creation. Lock both old/new identities in order.
 for v_lock_room in select distinct lower(btrim(x)) from unnest(array[v_old_room,v_room]) x
                    where nullif(btrim(x),'') is not null order by 1 loop
  perform pg_advisory_xact_lock(hashtextextended('hotel-room:'||private.staff_restaurant()::text||':'||v_lock_room,0));
 end loop;
 select count(*),coalesce(sum(seats),0) into v_count,v_seats
  from public.restaurant_tables t where t.id=any(p_table_ids) and t.active
   and exists(select 1 from public.restaurant_rooms m where m.id=t.room_id and m.active);
 if v_count<>cardinality(p_table_ids) or v_seats<p_party_size then
  raise exception 'Capacité ou table invalide' using errcode='22023',detail='INVALID_INPUT';
 end if;
 if exists(select 1 from public.reservation_tables rt join public.reservations r on r.id=rt.reservation_id
   where rt.table_id=any(p_table_ids) and r.id<>p_reservation_id
   and r.status in ('reserved','confirmed','late','arrived','seated')
   and r.starts_at<p_ends_at and r.ends_at>p_starts_at)
 or exists(select 1 from public.table_holds h where h.table_id=any(p_table_ids)
   and (h.draft_role is not null or h.held_by IS DISTINCT FROM auth.uid()) and h.expires_at>clock_timestamp()
   and h.starts_at<p_ends_at and h.ends_at>p_starts_at) then
  raise exception 'Table occupée sur ce créneau' using errcode='23P01',detail='TABLE_CONFLICT';
 end if;
 if v_room is not null and exists(select 1 from public.reservations r where r.id<>p_reservation_id
   and lower(btrim(r.hotel_room))=lower(v_room) and r.status in ('reserved','confirmed','late','arrived','seated')
   and r.starts_at<p_ends_at and r.ends_at>p_starts_at) then
  raise exception 'Chambre déjà réservée sur ce créneau' using errcode='23P01',detail='ROOM_CONFLICT';
 end if;
 update public.reservations set guest_name=btrim(p_guest_name),hotel_room=v_room,party_size=p_party_size,
  starts_at=p_starts_at,ends_at=p_ends_at,notes=p_notes,updated_at=clock_timestamp() where id=p_reservation_id;
 delete from public.reservation_tables where reservation_id=p_reservation_id;
 insert into public.reservation_tables(reservation_id,table_id) select p_reservation_id,x from unnest(p_table_ids) x;
 select edit_version into v_version from public.reservations where id=p_reservation_id;
 return v_version;
end $function$;

CREATE OR REPLACE FUNCTION private.express_check_tables_v2(p_venue uuid, p_tables uuid[], p_guests integer, p_span tstzrange, p_now timestamp with time zone, p_exclude uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 table_id uuid;
 found_tables integer;
 seats integer;
begin
 if p_tables is null or cardinality(p_tables) not between 1 and 4 or array_position(p_tables,null) is not null
 or (select count(distinct t) from unnest(p_tables) t)<>cardinality(p_tables)
 or p_guests is null or p_guests<1 then
  raise exception 'Sélection de tables invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('restaurant-mutation-v1:'||p_venue::text,0));
 if p_exclude is null then
  perform private.rm384_assert_new_booking_tables_v1(p_venue,lower(p_span),upper(p_span),p_tables);
 else
  perform private.rm384_assert_existing_tables_v1(p_venue,p_exclude,p_tables);
 end if;
 for table_id in select t from unnest(p_tables) t order by t loop
  perform pg_advisory_xact_lock(hashtextextended(table_id::text,0));
 end loop;
 select count(*),sum(t.seats) into found_tables,seats from public.restaurant_tables t
 join public.restaurant_rooms m on m.id=t.room_id and m.restaurant_id=p_venue and m.active
 where t.id=any(p_tables) and t.restaurant_id=p_venue and t.active;
 if found_tables<>cardinality(p_tables) then
  raise exception 'Une table ou sa salle est indisponible.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 if seats<p_guests or private.check_fusion_selection(p_tables) is distinct from true then
  raise exception 'Fusion non autorisée ou capacité insuffisante.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 if exists(select 1 from public.table_holds h where h.restaurant_id=p_venue
  and h.table_id=any(p_tables) and h.expires_at>p_now and tstzrange(h.starts_at,h.ends_at,'[)')&&p_span) then
  raise exception 'Une table est maintenue.' using errcode='23P01',detail='HOLD_CONFLICT';
 end if;
 if exists(select 1 from public.reservation_tables a join public.reservations r
  on r.id=a.reservation_id and r.restaurant_id=p_venue where a.restaurant_id=p_venue
  and a.table_id=any(p_tables) and r.id is distinct from p_exclude
  and (r.status='seated' or (r.status in ('reserved','confirmed','late','arrived') and tstzrange(r.starts_at,r.ends_at,'[)')&&p_span))) then
  raise exception 'Une table est occupée ou prévue sur ce créneau.' using errcode='23P01',detail='TABLE_CONFLICT';
 end if;
end $function$;

CREATE OR REPLACE FUNCTION public.apply_smart_placement_v3(p_target_reservation_id uuid, p_changes jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_restaurant uuid := private.staff_restaurant();
 v_entry record;
 v_res public.reservations%rowtype;
 v_current_table uuid;
 v_table uuid;
 v_seats integer;
 v_count integer := 0;
 v_time timestamptz := clock_timestamp();
begin
 perform private.lock_restaurant_mutation_v1();
 if (select auth.uid()) is null or private.current_staff_role() is distinct from 'fb_admin' or v_restaurant is null then
  raise exception 'Placement réservé à l’équipe du restaurant.' using errcode='42501',detail='FORBIDDEN';
 end if;
 if p_target_reservation_id is null or jsonb_typeof(p_changes) is distinct from 'array'
   or jsonb_array_length(p_changes) not between 1 and 8 then
  raise exception 'Réorganisation invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 if (select count(distinct (e->>'id')) from jsonb_array_elements(p_changes) e) <> jsonb_array_length(p_changes)
   or (select count(*) from jsonb_array_elements(p_changes) e where e->>'id'=p_target_reservation_id::text) <> 1 then
  raise exception 'Réservations incohérentes.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 -- Serialize this operation with other smart placement actions in the same restaurant.
 perform private.lock_restaurant_mutation_v1();
 perform pg_advisory_xact_lock(hashtextextended('smart-placement:'||v_restaurant::text,0));
 -- Existing creation and status RPCs also lock individual tables. Use the same lock key.
 -- Lock reservations first, matching the existing RPC lock order.
 perform 1 from public.reservations r
  where r.restaurant_id=v_restaurant and r.id in (select (e->>'id')::uuid from jsonb_array_elements(p_changes) e)
  order by r.id for update;
 for v_table in
  select distinct tbl from (
   select (e->>'from_table')::uuid tbl from jsonb_array_elements(p_changes) e
   union all
   select (e->>'to_table')::uuid tbl from jsonb_array_elements(p_changes) e
  ) q order by tbl
 loop
  if v_table is null then raise exception 'Table manquante.' using errcode='22023',detail='INVALID_INPUT'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_table::text,0));
 end loop;
 for v_entry in
  select x.* from jsonb_to_recordset(p_changes)
   as x(id uuid,from_table uuid,to_table uuid,expected_status text) order by id
 loop
  v_count := v_count + 1;
  if v_entry.id is null or v_entry.from_table is null or v_entry.to_table is null
    or v_entry.expected_status is null or v_entry.from_table=v_entry.to_table then
   raise exception 'Modification de table invalide.' using errcode='22023',detail='INVALID_INPUT';
  end if;
  select * into v_res from public.reservations
    where id=v_entry.id and restaurant_id=v_restaurant;
  if not found then raise exception 'Réservation introuvable dans cet établissement.' using errcode='42501',detail='FORBIDDEN'; end if;
  if v_res.status is distinct from v_entry.expected_status or
     v_res.status not in ('reserved','confirmed','late','arrived') or
     (v_entry.id<>p_target_reservation_id and v_res.status='arrived') or
     v_res.walkin_type is not null then
   raise exception 'Une réservation a changé. Actualisez avant de confirmer.' using errcode='40001';
  end if;
  select count(*),(array_agg(table_id))[1] into v_seats,v_current_table
    from public.reservation_tables where reservation_id=v_entry.id and restaurant_id=v_restaurant;
  if v_seats<>1 or v_current_table is distinct from v_entry.from_table then
   raise exception 'L’attribution a changé ou contient une fusion. Actualisez.' using errcode='40001';
  end if;
  perform private.rm384_assert_existing_tables_v1(v_restaurant,v_entry.id,array[v_entry.to_table]);
 select t.seats into v_seats from public.restaurant_tables t
   where t.id=v_entry.to_table and t.restaurant_id=v_restaurant and t.active
    and exists(select 1 from public.restaurant_rooms m where m.id=t.room_id and m.restaurant_id=v_restaurant and m.active);
  if not found or v_seats<v_res.party_size then
   raise exception 'Table désactivée ou capacité insuffisante.' using errcode='22023',detail='INVALID_INPUT';
  end if;
  if exists(select 1 from public.table_holds h
   where h.table_id=v_entry.to_table and h.expires_at>v_time
     and h.starts_at<v_res.ends_at and h.ends_at>v_res.starts_at) then
   raise exception 'Une table est maintenue pendant une réservation en cours.' using errcode='23P01';
  end if;
  -- Compare the FINAL allocation: other moved reservations use their destination.
  if exists(
   select 1 from public.reservations other
    join public.reservation_tables other_rt on other_rt.reservation_id=other.id
    left join lateral (
      select (e->>'to_table')::uuid new_table from jsonb_array_elements(p_changes) e
      where e->>'id'=other.id::text
    ) moved on true
    where other.restaurant_id=v_restaurant and other.id<>v_res.id
      and other.status in ('reserved','confirmed','late','arrived','seated')
      and coalesce(moved.new_table,other_rt.table_id)=v_entry.to_table
      and (other.status='seated' or (other.starts_at<v_res.ends_at and other.ends_at>v_res.starts_at))
  ) then
   raise exception 'Conflit de table détecté. Aucune modification enregistrée.' using errcode='23P01';
  end if;
 end loop;
 if v_count<>jsonb_array_length(p_changes) then
  raise exception 'Réorganisation incomplète.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 -- All changes occur within the RPC transaction. Any failure rolls everything back.
 for v_entry in select x.* from jsonb_to_recordset(p_changes)
    as x(id uuid,from_table uuid,to_table uuid,expected_status text)
 loop
  update public.reservation_tables set table_id=v_entry.to_table
    where restaurant_id=v_restaurant and reservation_id=v_entry.id and table_id=v_entry.from_table;
  if not found then raise exception 'Attribution modifiée entre-temps.' using errcode='40001'; end if;
 end loop;
 update public.reservations set status='seated', seated_at=v_time, updated_at=v_time
   where id=p_target_reservation_id and restaurant_id=v_restaurant
     and status in ('reserved','confirmed','late','arrived');
 if not found then raise exception 'Installation impossible, statut modifié.' using errcode='40001'; end if;
 return v_count;
end
$function$;

CREATE OR REPLACE FUNCTION public.apply_smart_placement_v4(p_target_reservation_id uuid, p_changes jsonb, p_seat boolean DEFAULT true, p_allow_room_change boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_restaurant uuid := private.staff_restaurant();
 v_entry record;
 v_res public.reservations%rowtype;
 v_target public.reservations%rowtype;
 v_current_table uuid;
 v_table uuid;
 v_seats integer;
 v_count integer := 0;
 v_time timestamptz := clock_timestamp();
 v_span tstzrange;
 v_from_room uuid;
 v_to_room uuid;
begin
 perform private.lock_restaurant_mutation_v1();
 if (select auth.uid()) is null or private.current_staff_role() is distinct from 'fb_admin' or v_restaurant is null then
  raise exception 'Placement réservé à l’équipe du restaurant.' using errcode='42501',detail='FORBIDDEN';
 end if;
 if p_target_reservation_id is null or p_seat is null or p_allow_room_change is null or jsonb_typeof(p_changes) is distinct from 'array'
   or jsonb_array_length(p_changes) not between 1 and 8 then
  raise exception 'Réorganisation invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 if (select count(distinct (e->>'id')) from jsonb_array_elements(p_changes) e) <> jsonb_array_length(p_changes)
   or (select count(*) from jsonb_array_elements(p_changes) e where e->>'id'=p_target_reservation_id::text) <> 1 then
  raise exception 'Réservations incohérentes.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('smart-placement:'||v_restaurant::text,0));
 perform 1 from public.reservations r
  where r.restaurant_id=v_restaurant and r.id in (select (e->>'id')::uuid from jsonb_array_elements(p_changes) e)
  order by r.id for update;
 for v_table in
  select distinct tbl from (
   select (e->>'from_table')::uuid tbl from jsonb_array_elements(p_changes) e
   union all select (e->>'to_table')::uuid tbl from jsonb_array_elements(p_changes) e) q order by tbl
 loop
  if v_table is null then raise exception 'Table manquante.' using errcode='22023',detail='INVALID_INPUT'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_table::text,0));
 end loop;
 select * into v_target from public.reservations where id=p_target_reservation_id and restaurant_id=v_restaurant;
 if not found then raise exception 'Réservation introuvable dans cet établissement.' using errcode='42501',detail='FORBIDDEN'; end if;
 -- Occupation réelle de la cible : à partir de maintenant si on l'installe maintenant.
 v_span := case when p_seat then private.rm_ops_seat_span(v_target.starts_at,v_target.ends_at,v_time)
                else tstzrange(v_target.starts_at,v_target.ends_at,'[)') end;
 for v_entry in
  select x.* from jsonb_to_recordset(p_changes) as x(id uuid,from_table uuid,to_table uuid,expected_status text) order by id
 loop
  v_count := v_count + 1;
  if v_entry.id is null or v_entry.from_table is null or v_entry.to_table is null
    or v_entry.expected_status is null or v_entry.from_table=v_entry.to_table then
   raise exception 'Modification de table invalide.' using errcode='22023',detail='INVALID_INPUT';
  end if;
  select * into v_res from public.reservations where id=v_entry.id and restaurant_id=v_restaurant;
  if not found then raise exception 'Réservation introuvable dans cet établissement.' using errcode='42501',detail='FORBIDDEN'; end if;
  if v_res.status is distinct from v_entry.expected_status
     or v_res.status not in ('reserved','confirmed','late','arrived')
     or (v_entry.id<>p_target_reservation_id and v_res.status='arrived')
     or (not p_seat and v_res.status='arrived')
     or v_res.walkin_type is not null then
   raise exception 'Une réservation a changé. Actualisez avant de confirmer.' using errcode='40001',detail='STALE_VERSION';
  end if;
  select count(*),(array_agg(table_id))[1] into v_seats,v_current_table
   from public.reservation_tables where reservation_id=v_entry.id and restaurant_id=v_restaurant;
  if v_seats<>1 or v_current_table is distinct from v_entry.from_table then
   raise exception 'L’attribution a changé ou contient une fusion. Actualisez.' using errcode='40001',detail='STALE_VERSION';
  end if;
  perform private.rm384_assert_existing_tables_v1(v_restaurant,v_entry.id,array[v_entry.to_table]);
 select t.seats,t.room_id into v_seats,v_to_room from public.restaurant_tables t
   where t.id=v_entry.to_table and t.restaurant_id=v_restaurant and t.active
    and exists(select 1 from public.restaurant_rooms m where m.id=t.room_id and m.restaurant_id=v_restaurant and m.active);
  if not found or v_seats<v_res.party_size then
   raise exception 'Table désactivée ou capacité insuffisante.' using errcode='22023',detail='INVALID_INPUT';
  end if;
  -- Même salle par défaut pour les réservations déplacées par le moteur (la cible choisit librement).
  select t.room_id into v_from_room from public.restaurant_tables t where t.id=v_entry.from_table and t.restaurant_id=v_restaurant;
  if v_entry.id<>p_target_reservation_id and not p_allow_room_change and v_from_room is distinct from v_to_room then
   raise exception 'Ce déplacement change un client de salle.' using errcode='22023',detail='ROOM_CHANGE_REQUIRED';
  end if;
  if exists(select 1 from public.table_holds h
   where h.table_id=v_entry.to_table and h.expires_at>v_time
     and tstzrange(h.starts_at,h.ends_at,'[)') && case when v_entry.id=p_target_reservation_id then v_span else tstzrange(v_res.starts_at,v_res.ends_at,'[)') end) then
   raise exception 'Une table est maintenue pendant une réservation en cours.' using errcode='23P01',detail='HOLD_CONFLICT';
  end if;
  if exists(
   select 1 from public.reservations other
    join public.reservation_tables other_rt on other_rt.reservation_id=other.id
    left join lateral (select (e->>'to_table')::uuid new_table from jsonb_array_elements(p_changes) e where e->>'id'=other.id::text) moved on true
   where other.restaurant_id=v_restaurant and other.id<>v_res.id and other.status='seated'
     and coalesce(moved.new_table,other_rt.table_id)=v_entry.to_table) then
   raise exception 'Table occupée par un client installé.' using errcode='23P01',detail='TARGET_OCCUPIED';
  end if;
  if exists(
   select 1 from public.reservations other
    join public.reservation_tables other_rt on other_rt.reservation_id=other.id
    left join lateral (select (e->>'to_table')::uuid new_table from jsonb_array_elements(p_changes) e where e->>'id'=other.id::text) moved on true
   where other.restaurant_id=v_restaurant and other.id<>v_res.id
     and other.status in ('reserved','confirmed','late','arrived')
     and coalesce(moved.new_table,other_rt.table_id)=v_entry.to_table
     and tstzrange(other.starts_at,other.ends_at,'[)') &&
         case when other.id=p_target_reservation_id then v_span
              when v_entry.id=p_target_reservation_id then v_span
              else tstzrange(v_res.starts_at,v_res.ends_at,'[)') end) then
   raise exception 'Conflit de table détecté. Aucune modification enregistrée.' using errcode='23P01',detail='TABLE_CONFLICT';
  end if;
 end loop;
 if v_count<>jsonb_array_length(p_changes) then
  raise exception 'Réorganisation incomplète.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 for v_entry in select x.* from jsonb_to_recordset(p_changes) as x(id uuid,from_table uuid,to_table uuid,expected_status text)
 loop
  update public.reservation_tables set table_id=v_entry.to_table
   where restaurant_id=v_restaurant and reservation_id=v_entry.id and table_id=v_entry.from_table;
  if not found then raise exception 'Attribution modifiée entre-temps.' using errcode='40001',detail='STALE_VERSION'; end if;
  insert into public.placement_events(restaurant_id,reservation_id,actor_id,action,from_tables,to_tables,details)
  values(v_restaurant,v_entry.id,auth.uid(),
   case when v_entry.id<>p_target_reservation_id then 'reassign' when p_seat then 'swap_seat' else 'reassign' end,
   array[v_entry.from_table],array[v_entry.to_table],
   jsonb_build_object('target',p_target_reservation_id,'operation_size',v_count,'seat',p_seat));
 end loop;
 if p_seat then
  update public.reservations set status='seated',seated_at=v_time,updated_at=v_time
   where id=p_target_reservation_id and restaurant_id=v_restaurant and status in ('reserved','confirmed','late','arrived');
  if not found then raise exception 'Installation impossible, statut modifié.' using errcode='40001',detail='STALE_VERSION'; end if;
 end if;
 return jsonb_build_object('changed',v_count,'seated',p_seat,'seated_at',case when p_seat then v_time end);
end
$function$;

CREATE OR REPLACE FUNCTION public.move_seated_party_v1(p_reservation_id uuid, p_from_table uuid, p_to_table uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_restaurant uuid := private.staff_restaurant();
 v_time timestamptz := clock_timestamp();
 v_res public.reservations%rowtype;
 v_count integer;
 v_current uuid;
 v_seats integer;
 v_span tstzrange;
begin
 perform private.lock_restaurant_mutation_v1();
 if (select auth.uid()) is null or private.current_staff_role() is distinct from 'fb_admin' or v_restaurant is null then
  raise exception 'Action réservée à l’équipe du restaurant.' using errcode='42501',detail='FORBIDDEN';
 end if;
 if p_reservation_id is null or p_from_table is null or p_to_table is null or p_from_table=p_to_table then
  raise exception 'Demande invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('smart-placement:'||v_restaurant::text,0));
 perform pg_advisory_xact_lock(hashtextextended(least(p_from_table,p_to_table)::text,0));
 perform pg_advisory_xact_lock(hashtextextended(greatest(p_from_table,p_to_table)::text,0));
 select * into v_res from public.reservations where id=p_reservation_id and restaurant_id=v_restaurant for update;
 if not found then raise exception 'Réservation introuvable dans cet établissement.' using errcode='42501',detail='FORBIDDEN'; end if;
 if v_res.status<>'seated' then raise exception 'Le client n’est plus installé.' using errcode='40001',detail='STALE_VERSION'; end if;
 select count(*),(array_agg(table_id))[1] into v_count,v_current from public.reservation_tables where reservation_id=p_reservation_id;
 if v_count<>1 or v_current<>p_from_table then raise exception 'L’attribution a changé ou contient une fusion.' using errcode='40001',detail='STALE_VERSION'; end if;
 perform private.rm384_assert_existing_tables_v1(v_restaurant,p_reservation_id,array[p_to_table]);
 select t.seats into v_seats from public.restaurant_tables t where t.id=p_to_table and t.restaurant_id=v_restaurant and t.active
  and exists(select 1 from public.restaurant_rooms m where m.id=t.room_id and m.restaurant_id=v_restaurant and m.active);
 if not found or v_seats<v_res.party_size then raise exception 'Table désactivée ou capacité insuffisante.' using errcode='22023',detail='INVALID_INPUT'; end if;
 if exists(select 1 from public.reservations o join public.reservation_tables t on t.reservation_id=o.id
   where t.table_id=p_to_table and o.restaurant_id=v_restaurant and o.status='seated') then
  raise exception 'Table occupée par un client installé.' using errcode='23P01',detail='TARGET_OCCUPIED';
 end if;
 -- Occupation restante : de maintenant jusqu'à la fin estimée (au moins 30 min).
 v_span := tstzrange(v_time,greatest(coalesce(v_res.seated_at,v_res.starts_at)+(v_res.ends_at-v_res.starts_at),v_time+interval '30 minutes'),'[)');
 if exists(select 1 from public.table_holds h where h.table_id=p_to_table and h.expires_at>v_time and tstzrange(h.starts_at,h.ends_at,'[)') && v_span) then
  raise exception 'Une table est maintenue.' using errcode='23P01',detail='HOLD_CONFLICT';
 end if;
 if exists(select 1 from public.reservations o join public.reservation_tables t on t.reservation_id=o.id
   where t.table_id=p_to_table and o.restaurant_id=v_restaurant and o.status in ('reserved','confirmed','late','arrived')
     and tstzrange(o.starts_at,o.ends_at,'[)') && v_span) then
  raise exception 'Table prévue pour un autre client.' using errcode='23P01',detail='TABLE_CONFLICT';
 end if;
 update public.reservation_tables set table_id=p_to_table where reservation_id=p_reservation_id and table_id=p_from_table;
 insert into public.placement_events(restaurant_id,reservation_id,actor_id,action,from_tables,to_tables)
 values(v_restaurant,p_reservation_id,auth.uid(),'move_seated',array[p_from_table],array[p_to_table]);
 return jsonb_build_object('moved_at',v_time);
end
$function$;

CREATE OR REPLACE FUNCTION public.seat_reservation_v1(p_reservation_id uuid, p_expected_status text, p_table uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_restaurant uuid := private.staff_restaurant();
 v_time timestamptz := clock_timestamp();
 v_res public.reservations%rowtype;
 v_count integer;
 v_current uuid;
begin
 perform private.lock_restaurant_mutation_v1();
 if (select auth.uid()) is null or private.current_staff_role() is distinct from 'fb_admin' or v_restaurant is null then
  raise exception 'Action réservée à l’équipe du restaurant.' using errcode='42501',detail='FORBIDDEN';
 end if;
 if p_reservation_id is null or p_expected_status is null or p_table is null then
  raise exception 'Demande invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('smart-placement:'||v_restaurant::text,0));
 perform pg_advisory_xact_lock(hashtextextended(p_table::text,0));
 select * into v_res from public.reservations where id=p_reservation_id and restaurant_id=v_restaurant for update;
 if not found then raise exception 'Réservation introuvable dans cet établissement.' using errcode='42501',detail='FORBIDDEN'; end if;
 if v_res.status is distinct from p_expected_status or v_res.status not in ('reserved','confirmed','late','arrived') then
  raise exception 'La réservation a changé. Actualisez.' using errcode='40001',detail='STALE_VERSION';
 end if;
 select count(*),(array_agg(table_id))[1] into v_count,v_current from public.reservation_tables
  where reservation_id=p_reservation_id and restaurant_id=v_restaurant;
 if v_count<>1 or v_current is distinct from p_table then
  raise exception 'L’attribution a changé. Actualisez.' using errcode='40001',detail='STALE_VERSION';
 end if;
 perform private.rm384_assert_existing_tables_v1(v_restaurant,p_reservation_id,array[p_table]);
 if not exists(select 1 from public.restaurant_tables t where t.id=p_table and t.restaurant_id=v_restaurant and t.active
   and exists(select 1 from public.restaurant_rooms m where m.id=t.room_id and m.restaurant_id=v_restaurant and m.active)) then
  raise exception 'Table désactivée.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 if exists(select 1 from public.reservations o join public.reservation_tables t on t.reservation_id=o.id
   where t.table_id=p_table and o.id<>p_reservation_id and o.restaurant_id=v_restaurant and o.status='seated') then
  raise exception 'Table occupée par un client installé.' using errcode='23P01',detail='TARGET_OCCUPIED';
 end if;
 if exists(select 1 from public.reservations o join public.reservation_tables t on t.reservation_id=o.id
   where t.table_id=p_table and o.id<>p_reservation_id and o.restaurant_id=v_restaurant
     and o.status in ('reserved','confirmed','late','arrived')
     and tstzrange(o.starts_at,o.ends_at,'[)') && private.rm_ops_seat_span(v_res.starts_at,v_res.ends_at,v_time)) then
  raise exception 'Table encore prévue pour un autre client.' using errcode='23P01',detail='TABLE_CONFLICT';
 end if;
 update public.reservations set status='seated',seated_at=v_time,updated_at=v_time where id=p_reservation_id;
 insert into public.placement_events(restaurant_id,reservation_id,actor_id,action,to_tables)
 values(v_restaurant,p_reservation_id,auth.uid(),'seat',array[p_table]);
 return jsonb_build_object('seated_at',v_time);
end
$function$;

CREATE OR REPLACE FUNCTION public.rm_release05_install_v1(p_revision text, p_reservation_id uuid, p_version uuid, p_tables uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  venue uuid;
  target public.reservations%rowtype;
  commitment private.rm_release05_capacity_commitments%rowtype;
  stamp timestamptz;
  span tstzrange;
  selected uuid[];
  previous uuid[];
begin
  if auth.uid() is null or private.current_staff_role() is distinct from 'fb_admin' then
    raise exception 'Action réservée au Restaurant.' using errcode='42501',detail='FORBIDDEN';
  end if;
  venue := private.lock_restaurant_mutation_v1();
  select * into target from public.reservations where restaurant_id=venue and id=p_reservation_id for update;
  if not found then
    raise exception 'Dossier indisponible.' using errcode='42501',detail='FORBIDDEN';
  end if;
  if not private.rm_release05_qa_enabled_v1(venue) then
    raise exception 'Première installation indisponible.' using errcode='55000',detail='CAPACITY_DISABLED';
  end if;
  select * into commitment from private.rm_release05_capacity_commitments where reservation_id=target.id;
  if p_revision is distinct from (private.rm012_sync_api()->>'revision')
    or target.edit_version is distinct from p_version or target.status not in ('confirmed','late','arrived')
    or target.walkin_type is not null or target.seated_at is not null
    or commitment.reservation_id is null then
    raise exception 'La proposition a changé. Actualisez le service.' using errcode='40001',detail='STALE_VERSION';
  end if;
  stamp := private.rm012_now();
  if not private.rm_release05_same_service_v1(venue,target.starts_at,target.ends_at,stamp) then
    raise exception 'Dossier hors du service.' using errcode='22023',detail='OUTSIDE_SERVICE';
  end if;
  if p_tables is null or cardinality(p_tables) not between 1 and 3
    or cardinality(p_tables)<>(select count(distinct t) from unnest(p_tables) t)
    or private.check_fusion_selection(p_tables) is distinct from true then
    raise exception 'Table ou fusion incompatible.' using errcode='22023',detail='INVALID_INPUT';
  end if;
  select array_agg(t order by t) into selected from unnest(p_tables) t;
  if commitment.kind='promised' and commitment.promised_tables is distinct from selected then
    raise exception 'Cette réservation conserve sa table promise.' using errcode='23P01',detail='PROMISED_TABLE';
  end if;
  select array_agg(a.table_id order by a.table_id) into previous
    from public.reservation_tables a where a.restaurant_id=venue and a.reservation_id=target.id;
  perform private.rm384_assert_existing_tables_v1(venue,target.id,selected);
 span := private.rm_ops_seat_span(target.starts_at,target.ends_at,stamp);

  -- Check both the booking window and the physical installation window. No
  -- other dossier is moved, including any commitment whose intent is unknown.
  if previous is null or not exists(
    select 1 from private.ranked_booking_sets(target.id,null,target.party_size,lower(span),upper(span)) c
      where c.ids=selected
  ) or exists(
    select 1 from public.reservations r where r.restaurant_id=venue and r.id<>target.id
      and r.status in ('reserved','confirmed','late','arrived','seated')
      and (r.status='seated' or lower(span)<r.ends_at and r.starts_at<upper(span))
      and (not exists(select 1 from public.reservation_tables a
                       where a.restaurant_id=venue and a.reservation_id=r.id)
        or (r.status='seated' and exists(select 1 from public.reservation_tables a
                       where a.restaurant_id=venue and a.reservation_id=r.id and a.table_id=any(selected))))
  ) then
    raise exception 'Ce placement a changé. Choisissez une autre proposition.' using errcode='40001',detail='STALE_VERSION';
  end if;

  if previous<>selected then
    delete from public.reservation_tables a where a.restaurant_id=venue and a.reservation_id=target.id;
    insert into public.reservation_tables(restaurant_id,reservation_id,table_id)
      select venue,target.id,t from unnest(selected) t;
  end if;
  insert into public.placement_events(restaurant_id,reservation_id,actor_id,action,from_tables,to_tables,details,created_at)
    values(venue,target.id,auth.uid(),'seat',previous,selected,jsonb_build_object('capacity_commitment_install',true),stamp);
  update public.reservations set status='seated',seated_at=stamp,updated_at=stamp
    where restaurant_id=venue and id=target.id;
  return jsonb_build_object('seated_at',stamp);
end
$function$;

CREATE OR REPLACE FUNCTION private.rm015_slot(p_restaurant uuid, p_date date, p_service text, p_time time without time zone, p_party integer, p_ignore uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare c private.rm015_settings;h public.restaurant_hours;part jsonb;day_key text;start_at timestamptz;finish timestamptz;lo time;hi time;win_start timestamptz;win_end timestamptz;capacity integer;arrivals integer;lim integer;first_ids uuid[];ids uuid[];n integer:=0;lead_min integer;
begin
 select * into strict c from private.rm015_settings where restaurant_id=p_restaurant;select * into strict h from public.restaurant_hours where restaurant_id=p_restaurant;
 if (not c.enabled and not exists(select 1 from private.rm015_requests where id=p_ignore and (reservation_id is not null or state in ('pending','pending_change')))) or p_party is null or p_party not between 1 and c.max_party or p_service not in ('lunch','dinner') or p_date is null or p_time is null or p_date<(private.rm015_now() at time zone 'Europe/Paris')::date or p_date>(private.rm015_now() at time zone 'Europe/Paris')::date+c.horizon_days then return jsonb_build_object('available',false,'reason','invalid');end if;
 day_key:=(array['monday','tuesday','wednesday','thursday','friday','saturday','sunday'])[extract(isodow from p_date)::integer];part:=h.weekly_schedule->day_key->p_service;
 if part is null or not coalesce((part->>'enabled')::boolean,false) then return jsonb_build_object('available',false,'reason','closed');end if;
 lo:=(part->>'start')::time;hi:=(part->>'end')::time;start_at:=(p_date+p_time) at time zone 'Europe/Paris';finish:=start_at+make_interval(mins=>h.duration);
 lead_min:=c.lead_minutes;
 if exists(select 1 from private.rm015_requests where id=p_ignore and starts_at=start_at and state in ('draft','pending','pending_change') and expires_at>private.rm015_now()) then lead_min:=0;end if;
 if p_time<lo or p_time>hi or extract(second from p_time)<>0 or extract(minute from p_time)::integer%15<>0
 or (start_at at time zone 'Europe/Paris') is distinct from p_date+p_time
 or ((start_at-interval '1 hour') at time zone 'Europe/Paris')=p_date+p_time or ((start_at+interval '1 hour') at time zone 'Europe/Paris')=p_date+p_time
 or start_at<private.rm015_now()+make_interval(mins=>lead_min)
 or exists(select 1 from public.service_closures where restaurant_id=p_restaurant and service_date=p_date) then return jsonb_build_object('available',false,'reason','closed');end if;
 select cap.open_seats into capacity from private.rm384_open_capacity_v1(p_restaurant,p_date,p_service) cap;if capacity is null then return jsonb_build_object('available',false,'reason','closed');end if;
 if h.arrival_limit_percent is null or h.arrival_limit_percent not between 40 and 90 then return jsonb_build_object('available',false,'reason','configuration');end if;
 lim:=ceil(capacity*h.arrival_limit_percent/100.0)::integer;win_start:=greatest((p_date+lo) at time zone 'Europe/Paris',date_trunc('hour',start_at at time zone 'Europe/Paris') at time zone 'Europe/Paris');win_end:=least(win_start+interval '1 hour',((p_date+hi) at time zone 'Europe/Paris')+interval '1 minute');
 select coalesce(sum(party_size),0) into arrivals from public.reservations where restaurant_id=p_restaurant and id is distinct from p_ignore and status in ('reserved','confirmed','late','arrived','seated') and walkin_type is null and starts_at>=win_start and starts_at<win_end;
 select arrivals+coalesce(sum((q.draft->>'party')::integer),0) into arrivals from private.rm015_requests q where q.restaurant_id=p_restaurant and q.id is distinct from p_ignore and q.state in ('draft','pending','pending_change') and q.expires_at>private.rm015_now() and q.starts_at>=win_start and q.starts_at<win_end;
 select arrivals+coalesce(sum(d.guests),0) into arrivals from private.booking_drafts_v3 d where d.restaurant_id=p_restaurant and d.booking is null and d.expires>private.rm015_now() and d.starts>=win_start and d.starts<win_end and exists(select 1 from public.table_holds lease where lease.owner_token=d.lock_token and lease.held_by=d.staff and lease.expires_at>private.rm015_now());
 if arrivals+p_party>lim then return jsonb_build_object('available',false,'reason','arrivals');end if;
 for ids in select s.ids from private.rm384_ranked_new_booking_sets_v1(p_restaurant,p_ignore,null,p_party,start_at,finish) s where not exists(select 1 from public.reservation_tables a join public.reservations r on r.id=a.reservation_id and r.restaurant_id=a.restaurant_id where r.restaurant_id=p_restaurant and a.table_id=any(s.ids) and r.status='seated' and r.id is distinct from p_ignore) loop n:=n+1;if n=1 then first_ids:=ids;end if;exit when n>=2;end loop;
 if n=0 then return jsonb_build_object('available',false,'reason','full');end if;
 return jsonb_build_object('available',true,'level',case when n=1 or arrivals+p_party>=lim then 'limited' else 'available' end,'ids',to_jsonb(first_ids),'starts_at',start_at,'ends_at',finish,'manual',p_party>=4);
end $function$;

do $rm384_postflight$ begin
 if exists(select 1 from pg_temp.rm384_route_preflight q left join pg_catalog.pg_proc p on p.oid=pg_catalog.to_regprocedure(q.sig) left join pg_catalog.pg_namespace n on n.oid=p.pronamespace
  where p.oid is distinct from q.oid or p.proowner is distinct from q.proowner or p.proacl is distinct from q.proacl or p.prosecdef is distinct from q.prosecdef or p.proconfig is distinct from q.proconfig or n.nspacl is distinct from q.nspacl or pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) is distinct from q.after_hash) then
  raise exception 'RM384 postflight failed: definition or historic rights differ' using errcode='55000';
 end if;
end $rm384_postflight$;

-- Tranche reception-slot-capacity.PROPOSAL.sql
-- CANDIDAT #384/#360. Ne pas appliquer avant raccord complet, recette et autorisation DEV.
-- Aggregate physical capacity only; never promise a booking, expose a room/table id,
-- or infer available covers from a binary compatibility verdict. The existing
-- reception_availability_v1 remains authoritative for group/room compatibility.
set local lock_timeout='3s';
create function public.rm384_reception_slot_capacity_v1(p_starts timestamptz[])
returns jsonb language plpgsql volatile security definer set search_path='' as $capacity$
declare venue uuid; slot timestamptz; service record; total integer; free_count integer; through timestamptz; result jsonb:='[]'::jsonb; observed timestamptz;
begin
 if auth.uid() is null or coalesce(private.current_staff_role(),'') not in ('reception','fb_admin') then
  raise exception 'Accès refusé.' using errcode='42501',detail='FORBIDDEN'; end if;
 if p_starts is null or cardinality(p_starts) not between 1 and 8 or array_position(p_starts,null) is not null then
  raise exception 'Sélection invalide.' using errcode='22023',detail='INVALID_INPUT';end if;
 venue:=private.lock_restaurant_mutation_v1();
 if venue is null or venue is distinct from private.staff_restaurant() then
  raise exception 'Accès refusé.' using errcode='42501',detail='FORBIDDEN';end if;
 observed:=private.rm012_now();
 foreach slot in array p_starts loop
  select * into service from private.rm384_arrival_window_v1(venue,slot);
  if not found or slot<observed or service.duration not between 15 and 360 then
   result:=result||jsonb_build_array(jsonb_build_object('start',slot,'status','unavailable','openSeats',null,'freeSeats',null,'observedAt',observed));continue;
  end if;
  through:=slot+make_interval(mins=>service.duration);
  select c.open_seats into total from private.rm384_open_capacity_v1(venue,service.service_day,service.service_key) c;
  if total is null or total<0 or exists(
   select 1 from public.reservations r where r.restaurant_id=venue and r.status in ('reserved','confirmed','late','arrived','seated')
   and (r.status='seated' or (r.starts_at<through and r.ends_at>slot))
   and not exists(select 1 from public.reservation_tables a where a.restaurant_id=venue and a.reservation_id=r.id)
  ) then
   result:=result||jsonb_build_array(jsonb_build_object('start',slot,'status','unknown','openSeats',total,'freeSeats',null,'observedAt',observed));continue;
  end if;
  -- Singletons from the SAME server ranking as booking_draft_v3. Each seat is
  -- counted once, future holds are respected; active seated clients never create
  -- free places until released (the public booking path uses the same extra guard).
  with singles as (
   select distinct c.ids[1] as table_id from private.rm384_ranked_new_booking_sets_v1(venue,null,null,1,slot,through) c where cardinality(c.ids)=1
  ) select coalesce(sum(t.seats),0)::integer into free_count
    from private.rm384_open_tables_v1(venue,service.service_day,service.service_key) t join singles s on s.table_id=t.table_id
    where not exists(select 1 from public.reservation_tables a join public.reservations r on r.id=a.reservation_id and r.restaurant_id=a.restaurant_id
     where r.restaurant_id=venue and a.table_id=t.table_id and r.status='seated');
  if free_count<0 or free_count>total then free_count:=null;end if;
  result:=result||jsonb_build_array(jsonb_build_object('start',slot,'status',case when free_count is null then 'unknown' else 'known' end,'openSeats',total,'freeSeats',free_count,'observedAt',observed));
 end loop;
 return result;
end $capacity$;
revoke all on function public.rm384_reception_slot_capacity_v1(timestamptz[]) from public,anon,authenticated,service_role;
do $owners$
declare had_create boolean:=has_schema_privilege('resto_service_writer','public','CREATE');
begin
 if not had_create then grant create on schema public to resto_service_writer;end if;
 alter function public.rm384_reception_slot_capacity_v1(timestamptz[]) owner to resto_service_writer;
 if not had_create then revoke create on schema public from resto_service_writer;end if;
end $owners$;
grant execute on function public.rm384_reception_slot_capacity_v1(timestamptz[]) to authenticated;

-- Tranche room-state-employee-projection.PROPOSAL.sql
-- CANDIDAT #384 : extension privée destinée au snapshot employé existant.
-- Aucun nouvel endpoint public, rôle, accès ou projection générale.
-- Le futur raccord doit appeler sous le propriétaire du snapshot déjà authentifié.
set local lock_timeout='3s';
create function private.rm384_employee_room_projection_v1(p_post bytea,p_token bytea,p_at timestamptz)
returns jsonb language sql stable security invoker set search_path='' as $scope$
 with scope as materialized (
  select * from employee_isolation_private.work_scope(p_post,p_token,p_at)
  where p_at is not null
 ), visible_rooms as materialized (
  select distinct s.restaurant_id,s.service_day,s.service_key,t.room_id
  from scope s cross join lateral employee_isolation_private.scoped_tables(s.restaurant_id,s.section) t
 )
 select jsonb_build_object('day',s.service_day,'key',s.service_key,'observedAt',p_at,
  'rooms',coalesce((select jsonb_agg(jsonb_build_object('room_id',r.id,'state',
   case when not r.active then 'closed' else coalesce(rs.state,'open') end,'active',r.active) order by r.id)
   from visible_rooms v join public.restaurant_rooms r on r.id=v.room_id and r.restaurant_id=v.restaurant_id
   left join private.rm384_room_states rs on rs.restaurant_id=v.restaurant_id and rs.room_id=v.room_id
    and rs.service_day=v.service_day and rs.service_key=v.service_key
   where v.restaurant_id=s.restaurant_id and v.service_day=s.service_day and v.service_key=s.service_key),'[]'::jsonb))
 from scope s
$scope$;
revoke all on function private.rm384_employee_room_projection_v1(bytea,bytea,timestamptz)
 from public,anon,authenticated,service_role,rm_employee_gateway_login,rm_employee_isolation_service;

commit;
