-- Only removes additive projection after the existing snapshot raccord is rolled back.
begin;
set local lock_timeout='3s';
drop function private.rm384_employee_room_projection_v1(bytea,bytea,timestamptz);
commit;
