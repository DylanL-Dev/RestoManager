-- Only the isolated proposal objects are removed. A rollback must not undo a booking.
begin;
drop function private.rm_release05_confirm_capacity_v1(uuid, uuid, uuid[], text);
drop table private.rm_release05_capacity_commitments;
commit;
