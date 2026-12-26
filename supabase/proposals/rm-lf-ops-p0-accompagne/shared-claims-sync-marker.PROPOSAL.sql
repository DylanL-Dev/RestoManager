-- Complement #405: announces ONLY the exact armed lab, in the existing revision snapshot.
-- Apply after shared-claims-v2.PROPOSAL.sql and before arming. DEV lab only, inactive by default.
begin;
set local lock_timeout='3s';
set local statement_timeout='60s';
lock table employee_isolation_private.lf405_lab in share row exclusive mode;
do $preflight$
declare p pg_proc;
begin
  if current_user<>'postgres' or exists(select from employee_isolation_private.lf405_lab where enabled)
   or to_regprocedure('private.lf405_claim_capability_v1()') is not null then
    raise exception 'LF405 sync marker: inactive exact catalogue required';
  end if;
  select * into strict p from pg_proc where oid='public.service_sync_state_v1()'::regprocedure;
  if md5(pg_get_functiondef(p.oid)) is distinct from '1845bad62b1ddb3ef781f68144184221'
   or p.proowner<>'resto_service_writer'::regrole or p.prosecdef
   or p.proconfig is distinct from array['search_path=""']
   or not has_function_privilege('authenticated',p.oid,'EXECUTE')
   or has_function_privilege('anon',p.oid,'EXECUTE') then
    raise exception 'LF405 sync marker: preflight drift';
  end if;
end $preflight$;

create table employee_isolation_private.lf405_sync_original(
 singleton boolean primary key default true check(singleton), oid_at_install oid not null,
 owner_oid oid not null, acl aclitem[], config text[], security_definer boolean not null,
 original_definition text not null, installed_definition text
);
alter table employee_isolation_private.lf405_sync_original enable row level security;
revoke all on employee_isolation_private.lf405_sync_original from public,anon,authenticated,service_role,
 resto_service_writer,rm_employee_gateway_login,rm_employee_isolation_service;
insert into employee_isolation_private.lf405_sync_original(oid_at_install,owner_oid,acl,config,security_definer,original_definition)
 select oid,proowner,proacl,proconfig,prosecdef,pg_get_functiondef(oid)
 from pg_proc where oid='public.service_sync_state_v1()'::regprocedure;

-- A narrow, non-exposed server predicate. No employee schema grant to staff/writer.
-- Do not hide an armed lab when a manager's Auth session is revoked: the claims
-- read must then fail, not fall back to the OFF path. Actor and tenant are server-derived.
create function private.lf405_claim_capability_v1()
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(auth.uid() is not null and private.current_staff_role()='fb_admin'
  and employee_isolation_private.lf405_enabled(private.staff_restaurant()),false)
$$;
revoke all on function private.lf405_claim_capability_v1() from public,anon,authenticated,service_role,
 resto_service_writer,rm_employee_gateway_login,rm_employee_isolation_service;
grant execute on function private.lf405_claim_capability_v1() to authenticated,resto_service_writer;

-- Preserve the exact old value when OFF, including key absence and all other contracts.
CREATE OR REPLACE FUNCTION public.service_sync_state_v1()
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$
 select case when private.lf405_claim_capability_v1() then jsonb_set(state,'{capabilities,escort_hold}','1'::jsonb) else state end
 from (select jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(state,'{capabilities,quick_release}','1'::jsonb),
  '{capabilities,express_service}','1'::jsonb),'{capabilities,express_service_v2}','1'::jsonb),
  '{capabilities,express_installed}','1'::jsonb),'{capabilities,express_operations}','1'::jsonb),
  '{capabilities,express_first_seat}','1'::jsonb) as state
 from (select private.rm012_sync_api() as state) snapshot) original;
$function$;
do $check$
declare saved employee_isolation_private.lf405_sync_original; p pg_proc;
begin
 select * into strict saved from employee_isolation_private.lf405_sync_original;
 select * into strict p from pg_proc where oid='public.service_sync_state_v1()'::regprocedure;
 if p.oid<>saved.oid_at_install or p.proowner<>saved.owner_oid or p.proacl is distinct from saved.acl
  or p.proconfig is distinct from saved.config or p.prosecdef is distinct from saved.security_definer then
   raise exception 'LF405 sync marker: ACL or metadata drift';
 end if;
 update employee_isolation_private.lf405_sync_original set installed_definition=pg_get_functiondef(p.oid);
end $check$;
commit;
