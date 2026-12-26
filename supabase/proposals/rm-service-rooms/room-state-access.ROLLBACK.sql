-- Remove only new API and scopes; preserve configured room states.
-- Run when all dependent route changes have already been rolled back.
begin;
set local lock_timeout='3s';
drop function public.rm384_set_room_state_v1(date,text,uuid,text,text);
drop function public.rm384_room_states_v1(date,text);
revoke execute on function private.rm384_assert_selection_v1(uuid[]),private.rm384_assert_new_booking_tables_v1(uuid,timestamptz,timestamptz,uuid[]),
 private.rm384_assert_existing_tables_v1(uuid,uuid,uuid[]),private.rm384_assert_edit_tables_v1(uuid,uuid,integer,timestamptz,timestamptz,uuid[]),
 private.rm384_closure_conflicts_v1(uuid,date,text,uuid,timestamptz),private.rm384_set_room_state_v1(date,text,uuid,text,text)
 from resto_service_writer;
revoke execute on function private.rm384_shift_window_v1(uuid,date,text),private.rm384_arrival_window_v1(uuid,timestamptz),
 private.rm384_open_tables_v1(uuid,date,text),private.rm384_open_capacity_v1(uuid,date,text),
 private.rm384_ranked_new_booking_sets_v1(uuid,uuid,uuid[],integer,timestamptz,timestamptz)
 from resto_service_writer,rm015_public_writer;
revoke insert,update on private.rm384_room_states from resto_service_writer;
revoke select on private.rm384_room_states from resto_service_writer,rm015_public_writer;
drop policy rm384_manager_update on private.rm384_room_states;
drop policy rm384_manager_insert on private.rm384_room_states;
drop policy rm384_writer_read on private.rm384_room_states;
commit;
