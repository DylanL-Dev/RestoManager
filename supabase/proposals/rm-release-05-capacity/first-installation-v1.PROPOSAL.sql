-- Requires channels-v1 and the RM-OPS v4 shared interval and event journal.
begin;
set local lock_timeout = '3s';

-- Configured hours describe arrivals. An accepted seating interval may carry
-- past the last arrival, capped by the configured meal duration and next service.
create function private.rm_release05_same_service_v1(
  p_restaurant uuid, p_start timestamptz, p_end timestamptz, p_now timestamptz
) returns boolean language sql stable security invoker set search_path = ''
as $service$
 with dates as (
   select distinct day from unnest(array[
     (p_start at time zone 'Europe/Paris')::date-1, (p_start at time zone 'Europe/Paris')::date,
     (p_now at time zone 'Europe/Paris')::date-1, (p_now at time zone 'Europe/Paris')::date
   ]) day
 ), hours as (
   select day, part.key, h.duration, (part.value->>'start')::time as opens, (part.value->>'end')::time as closes
   from dates join public.restaurant_hours h on h.restaurant_id=p_restaurant
   cross join lateral jsonb_each(h.weekly_schedule->
     (array['monday','tuesday','wednesday','thursday','friday','saturday','sunday'])[extract(isodow from day)::int]) part
   where part.key in ('lunch','dinner') and (part.value->>'enabled')::boolean
     and not exists(select 1 from public.service_closures c
                    where c.restaurant_id=p_restaurant and c.service_date=day)
 ), services as (
   select day, key, duration,
     (day+opens) at time zone 'Europe/Paris' as starts,
     (day+closes+case when closes<opens then interval '1 day' else interval '0' end)
       at time zone 'Europe/Paris' as ends
   from hours
 )
 select exists (
   select 1 from services s
   where p_start between s.starts and s.ends
     and p_now between s.starts and greatest(s.ends,least(p_end,s.ends+make_interval(mins=>s.duration)))
     and not exists(select 1 from services next
                    where next.starts>s.starts and next.starts<=p_now)
 )
$service$;

revoke all on function private.rm_release05_same_service_v1(uuid,timestamptz,timestamptz,timestamptz)
  from public,anon,authenticated,service_role;
grant execute on function private.rm_release05_same_service_v1(uuid,timestamptz,timestamptz,timestamptz) to resto_service_writer;

create function public.rm_release05_install_v1(
  p_revision text, p_reservation_id uuid, p_version uuid, p_tables uuid[]
) returns jsonb
language plpgsql security definer set search_path = ''
as $install$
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
$install$;

-- A classic edit can replace the same assignment through DELETE + INSERT.
-- Check the final assignment at transaction end, while the existing venue lock is held.
create function private.rm_release05_keep_promise_v1() returns trigger
language plpgsql security definer set search_path = ''
as $promise$
begin
  if exists (
    select 1 from public.reservations r
    join private.rm_release05_capacity_commitments c on c.reservation_id=r.id and c.kind='promised'
    where r.restaurant_id=(select private.staff_restaurant())
      and r.status in ('reserved','confirmed','late','arrived')
      and r.id in (case when tg_op<>'INSERT' then old.reservation_id end,
                   case when tg_op<>'DELETE' then new.reservation_id end)
      and c.promised_tables is distinct from array(
        select a.table_id from public.reservation_tables a
        where a.restaurant_id=r.restaurant_id and a.reservation_id=r.id order by a.table_id
      )
  ) then
    raise exception 'Cette réservation conserve sa table promise.' using errcode='23P01',detail='PROMISED_TABLE';
  end if;
  return null;
end
$promise$;

create constraint trigger rm_release05_keep_promise
after insert or delete or update on public.reservation_tables
deferrable initially deferred for each row
execute function private.rm_release05_keep_promise_v1();

-- The existing journal write authorizes the transition inside this transaction.
-- Legacy status and placement RPCs cannot install a revisable witness directly.
create function private.rm_release05_guard_install_v1() returns trigger
language plpgsql security definer set search_path = ''
as $guard$
declare
  commitment private.rm_release05_capacity_commitments%rowtype;
begin
  select * into commitment from private.rm_release05_capacity_commitments where reservation_id=old.id;
  if commitment.kind='revisable' and private.rm_release05_qa_enabled_v1(old.restaurant_id) and not exists(
    select 1 from public.placement_events e
    where e.restaurant_id=old.restaurant_id and e.reservation_id=old.id
      and e.actor_id=auth.uid() and e.action='seat' and e.created_at=new.seated_at
      and e.details @> '{"capacity_commitment_install":true}'::jsonb
  ) then
    raise exception 'Choisissez une proposition dans les Arrivées du service.'
      using errcode='55000',detail='CAPACITY_INSTALL_REQUIRED';
  end if;
  if commitment.kind='promised' and commitment.promised_tables is distinct from array(
    select a.table_id from public.reservation_tables a
    where a.restaurant_id=old.restaurant_id and a.reservation_id=old.id order by a.table_id
  ) then
    raise exception 'Cette réservation conserve sa table promise.' using errcode='23P01',detail='PROMISED_TABLE';
  end if;
  if commitment.kind='promised' and private.rm_release05_qa_enabled_v1(old.restaurant_id)
    and not private.rm_release05_same_service_v1(old.restaurant_id,old.starts_at,old.ends_at,private.rm012_now()) then
    raise exception 'Dossier hors du service.' using errcode='22023',detail='OUTSIDE_SERVICE';
  end if;
  return new;
end
$guard$;

create trigger rm_release05_guard_install before update of status on public.reservations
for each row when (old.status in ('reserved','confirmed','late','arrived') and new.status='seated')
execute function private.rm_release05_guard_install_v1();

do $owner$
declare
  could_create_public boolean := has_schema_privilege('resto_service_writer','public','CREATE');
  could_create_private boolean := has_schema_privilege('resto_service_writer','private','CREATE');
begin
  if not could_create_public then grant create on schema public to resto_service_writer; end if;
  if not could_create_private then grant create on schema private to resto_service_writer; end if;
  alter function public.rm_release05_install_v1(text,uuid,uuid,uuid[]) owner to resto_service_writer;
  alter function private.rm_release05_guard_install_v1() owner to resto_service_writer;
  alter function private.rm_release05_keep_promise_v1() owner to resto_service_writer;
  if not could_create_public then revoke create on schema public from resto_service_writer; end if;
  if not could_create_private then revoke create on schema private from resto_service_writer; end if;
end
$owner$;

revoke all on function private.rm_release05_guard_install_v1(),private.rm_release05_keep_promise_v1() from public,anon,authenticated,service_role;
revoke all on function public.rm_release05_install_v1(text,uuid,uuid,uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.rm_release05_install_v1(text,uuid,uuid,uuid[]) to authenticated;

do $sync$
declare
  definition text := pg_get_functiondef('private.rm012_sync_api()'::regprocedure);
  anchor constant text := 'return jsonb_build_object(''revision'',';
  hook constant text := $hook$/* RM_RELEASE05_SYNC_BEGIN */
 'rm_release05_first_install', private.rm_release05_qa_enabled_v1(rid),
 'revisable_reservations', coalesce((
   select jsonb_agg(r.id order by r.id) from public.reservations r
   join private.rm_release05_capacity_commitments c on c.reservation_id=r.id
   where private.rm_release05_qa_enabled_v1(rid) and r.restaurant_id=rid and r.status in ('confirmed','late','arrived')
      and r.seated_at is null and c.kind='revisable'
 ), '[]'::jsonb),
 'promised_reservations', coalesce((
   select jsonb_agg(r.id order by r.id) from public.reservations r
   join private.rm_release05_capacity_commitments c on c.reservation_id=r.id
   where r.restaurant_id=rid and r.status in ('confirmed','late','arrived') and r.seated_at is null and c.kind='promised'
 ), '[]'::jsonb),
 /* RM_RELEASE05_SYNC_END */ $hook$;
begin
  if cardinality(string_to_array(definition,anchor)) <> 2 then
    raise exception 'RM-RELEASE-05: contrat de synchronisation inattendu.';
  end if;
  execute replace(definition,anchor,'return jsonb_build_object('||hook||'''revision'',');
end
$sync$;
notify pgrst,'reload schema';
commit;
