-- Disarm and drain explicit tenant/service grants before restoring the prior catalogue.
-- Receipt rows and their business reservations are intentionally retained.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
lock table employee_isolation_private.lf366_walkin_permissions in access exclusive mode;
lock table employee_isolation_private.lf366_walkin_attempts in access exclusive mode;
do $restore$
declare entry record;
begin
 if current_user<>'postgres' or exists(select from employee_isolation_private.lf366_walkin_permissions)
  or exists(select from employee_isolation_private.lf366_walkin_attempts where acknowledged_at is null)
  or (select count(*) from employee_isolation_private.lf366_walkin_original b join pg_proc p on p.oid=b.signature)<>2 then
  raise exception 'LF366 Passage: désarmement et catalogue original requis';
 end if;
 for entry in select b.*,p.proowner,p.proacl,p.proconfig
  from employee_isolation_private.lf366_walkin_original b join pg_proc p on p.oid=b.signature
 loop
  if pg_get_functiondef(entry.signature) is distinct from entry.installed
   or (entry.proowner,entry.proacl,entry.proconfig) is distinct from (entry.owner_oid,entry.acl,entry.config) then
   raise exception 'LF366 Passage: dérive du catalogue (%)',entry.signature;
  end if;
  execute entry.original;
  if pg_get_functiondef(entry.signature) is distinct from entry.original then
   raise exception 'LF366 Passage: restauration non vérifiée (%)',entry.signature;
  end if;
 end loop;
end $restore$;
drop function employee_isolation_private.lf366_walkin_exterior(bytea,bytea,text,uuid,uuid);
drop function employee_isolation_private.lf366_walkin_hint(bytea,bytea,timestamptz);
drop function employee_isolation_private.lf366_walkin_manager_resolve(uuid,uuid,uuid,text);
drop function employee_isolation_private.lf366_walkin_allowed(uuid,uuid,date,text,timestamptz);
drop table employee_isolation_private.lf366_walkin_permissions,employee_isolation_private.lf366_walkin_original;
commit;
