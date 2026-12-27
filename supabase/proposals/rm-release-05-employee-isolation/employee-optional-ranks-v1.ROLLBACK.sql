-- LF366 rollback local draft. Do not remove any live configuration or audit.
begin;
set local lock_timeout='3s';
set local statement_timeout='60s';
lock table employee_isolation_private.lf366_work_policy,employee_isolation_private.lf366_work_permissions,
 employee_isolation_private.lf366_work_audit in share row exclusive mode;
do $restore$
declare f employee_isolation_private.lf366_scope_original; p pg_proc;
begin
 if current_user<>'postgres' or exists(select from employee_isolation_private.lf366_work_policy) or
 exists(select from employee_isolation_private.lf366_work_permissions) or exists(select from employee_isolation_private.lf366_work_audit) then
  raise exception 'LF366: settings must be drained and audit preserved before rollback';
 end if;
 if (select count(*) from employee_isolation_private.lf366_scope_original)<>2 then raise exception 'LF366: missing original functions'; end if;
 for f in select * from employee_isolation_private.lf366_scope_original loop
  select * into strict p from pg_proc where oid=f.function_oid;
  if p.proowner<>f.owner_oid or p.proacl is distinct from f.acl or p.proconfig is distinct from f.config or p.prosecdef<>f.security_definer or
    pg_get_functiondef(p.oid) is distinct from f.installed_definition then
   raise exception 'LF366: refusing to overwrite drift (%)',f.signature;
  end if;
  execute f.original_definition;
  if pg_get_functiondef(p.oid) is distinct from f.original_definition then raise exception 'LF366: original definition differs'; end if;
 end loop;
end $restore$;
drop trigger lf366_rank_clears_reinforcement on employee_isolation_private.employee_rank_assignments;
drop trigger lf366_profile_clears_permissions on employee_isolation_private.employee_profiles;
drop function employee_isolation_private.lf366_clear_reinforcement_v1();
drop function employee_isolation_private.lf366_manage_work_v1(uuid,uuid,text,uuid,jsonb);
drop function employee_isolation_private.lf366_section_v1(uuid,uuid,text,date,text,timestamptz);
drop table employee_isolation_private.lf366_work_permissions,employee_isolation_private.lf366_work_policy,
 employee_isolation_private.lf366_work_audit,employee_isolation_private.lf366_scope_original;
commit;
