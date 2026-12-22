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

-- No selection or confirmation is permitted by this calculation alone.
-- Always retain the existing blocking assignments, holds and arrival count.
create function private.rm384_open_capacity_v1(p_restaurant uuid,p_day date,p_key text)
returns table(physical_seats integer,open_seats integer)
language sql stable security invoker set search_path='' as $capacity$
 select coalesce(sum(t.seats),0)::integer,
        coalesce(sum(t.seats) filter (where coalesce(s.state,'open')='open'),0)::integer
 from private.rm384_shift_window_v1(p_restaurant,p_day,p_key) w
 left join public.restaurant_rooms r on r.restaurant_id=p_restaurant and r.active
 left join public.restaurant_tables t on t.restaurant_id=r.restaurant_id and t.room_id=r.id and t.active
 left join private.rm384_room_states s on s.restaurant_id=r.restaurant_id and s.service_day=w.service_day
  and s.service_key=w.service_key and s.room_id=r.id
 group by w.service_day,w.service_key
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
revoke all on function private.rm384_closure_conflicts_v1(uuid,date,text,uuid,timestamptz) from public,anon,authenticated,service_role;

revoke all on function private.rm384_shift_window_v1(uuid,date,text) from public,anon,authenticated,service_role;
revoke all on function private.rm384_arrival_window_v1(uuid,timestamptz) from public,anon,authenticated,service_role;
revoke all on function private.rm384_open_capacity_v1(uuid,date,text) from public,anon,authenticated,service_role;
commit;
