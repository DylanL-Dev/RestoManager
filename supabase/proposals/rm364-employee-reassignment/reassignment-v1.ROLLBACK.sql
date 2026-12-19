-- Roll back station and gateway first. Keep past actions and reservations intact.
begin;
drop function if exists employee_isolation_private.reassignment(bytea,bytea,uuid,uuid,uuid);
commit;
