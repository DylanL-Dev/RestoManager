-- RM384 ACCESS CANDIDATE. DO NOT apply to hosted DEV before every allocation
-- and confirmation route has been reconciled, tested and authorized together.
-- Only new objects are granted to pre-existing scoped writers. Employee
-- gateway identities remain unprivileged; their existing postgres-owned
-- functions derive and verify the tenant/rank before calling the shared guard.
begin;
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
commit;
