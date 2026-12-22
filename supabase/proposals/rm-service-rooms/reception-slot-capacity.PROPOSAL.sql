-- CANDIDAT #384/#360. Ne pas appliquer avant raccord complet, recette et autorisation DEV.
-- Aggregate physical capacity only; never promise a booking, expose a room/table id,
-- or infer available covers from a binary compatibility verdict. The existing
-- reception_availability_v1 remains authoritative for group/room compatibility.
begin;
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
commit;
