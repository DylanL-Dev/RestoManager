-- Only for the empty, isolated contract. Preserve any configured service states.
begin;
set local lock_timeout='3s';
do $guard$
begin
 if exists (select 1 from private.rm384_room_states) then
  raise exception 'RM384 rollback refused: room service states exist; preserve them before removing the contract.';
 end if;
end $guard$;
drop function private.rm384_set_room_state_v1(date,text,uuid,text,text);
drop function private.rm384_closure_conflicts_v1(uuid,date,text,uuid,timestamptz);
drop function private.rm384_open_capacity_v1(uuid,date,text);
drop function private.rm384_assert_edit_tables_v1(uuid,uuid,integer,timestamptz,timestamptz,uuid[]);
drop function private.rm384_assert_existing_tables_v1(uuid,uuid,uuid[]);
drop function private.rm384_assert_new_booking_tables_v1(uuid,timestamptz,timestamptz,uuid[]);
drop function private.rm384_assert_selection_v1(uuid[]);
drop function private.rm384_ranked_new_booking_sets_v1(uuid,uuid,uuid[],integer,timestamptz,timestamptz);
drop function private.rm384_open_tables_v1(uuid,date,text);
drop function private.rm384_arrival_window_v1(uuid,timestamptz);
drop function private.rm384_shift_window_v1(uuid,date,text);
drop table private.rm384_room_states;
commit;
