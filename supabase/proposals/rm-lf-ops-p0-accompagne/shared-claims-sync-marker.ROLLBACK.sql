-- Restore the exact wrapper before the original #405 rollback. Deactivate after drainage first.
begin;
set local lock_timeout='3s';
set local statement_timeout='60s';
lock table employee_isolation_private.lf405_lab in share row exclusive mode;
do $restore$
declare saved employee_isolation_private.lf405_sync_original; p pg_proc;
begin
 if current_user<>'postgres' or exists(select from employee_isolation_private.lf405_lab where enabled) then
  raise exception 'LF405 sync marker: disable lab after drainage first';
 end if;
 select * into strict saved from employee_isolation_private.lf405_sync_original;
 select * into strict p from pg_proc where oid='public.service_sync_state_v1()'::regprocedure;
 if p.oid<>saved.oid_at_install or p.proowner<>saved.owner_oid or p.proacl is distinct from saved.acl
  or p.proconfig is distinct from saved.config or p.prosecdef is distinct from saved.security_definer
  or pg_get_functiondef(p.oid) is distinct from saved.installed_definition then
   raise exception 'LF405 sync marker: refusing to overwrite drift';
 end if;
 execute saved.original_definition;
 if md5(pg_get_functiondef(p.oid)) is distinct from '1845bad62b1ddb3ef781f68144184221' then
  raise exception 'LF405 sync marker: exact restoration failed';
 end if;
end $restore$;
drop function private.lf405_claim_capability_v1();
drop table employee_isolation_private.lf405_sync_original;
commit;
