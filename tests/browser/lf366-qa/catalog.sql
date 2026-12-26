-- Lecture seule, dans une session psql explicitement attestée DEV par Alfred.
-- Sortie technique uniquement. Aucun identifiant de session ni contenu métier.
\set ON_ERROR_STOP on
begin read only;
set local statement_timeout = '10s';

with expected(signature, baseline_md5, changes) as (values
 ('employee_isolation_private.work_scope(bytea,bytea,timestamptz)','ee2da4cbb144045b886a44019dd98f7a',true),
 ('employee_isolation_private.snapshot_at(bytea,bytea,timestamptz)','cd671ec70f4ef47f47f0fcc13c979f72',true),
 ('employee_isolation_private.act(bytea,bytea,text,uuid,uuid)','9d2b9129bbeddea208ee0a483ad2b61a',false),
 ('employee_isolation_private.reassignment(bytea,bytea,uuid,uuid,uuid)','e779ec05cf188aecfb21fc53f120f5cb',false),
 ('employee_isolation_private.can_accompany_at(bytea,bytea,uuid,timestamptz)','b67b622c2462fc817fbc2293ab2332a8',false),
 ('employee_isolation_private.scoped_reservations(uuid,timestamptz,timestamptz,jsonb)','036dcd8c7653ccdd0a5a4cd9d2b548f1',false),
 ('employee_isolation_private.open_session(bytea,uuid,bytea)',null,false),
 ('employee_isolation_private.session_context(bytea,bytea,timestamptz)',null,false),
 ('employee_isolation_private.redeem_post(bytea)',null,false),
 ('employee_isolation_private.lf405_live_claim(uuid,timestamptz)',null,false),
 ('private.rm384_shift_window_v1(uuid,date,text)',null,false),
 ('public.service_sync_state_v1()',null,false),
 ('public.express_claims_v2(text)',null,false),
 ('employee_isolation_private.lf366_section_v1(uuid,uuid,text,date,text,timestamptz)',null,true),
 ('employee_isolation_private.lf366_clear_reinforcement_v1()',null,true),
 ('employee_isolation_private.lf366_manage_work_v1(uuid,uuid,text,uuid,jsonb)',null,true)
)
select e.signature, e.baseline_md5, md5(pg_get_functiondef(p.oid)) as observed_md5,
 e.changes, p.oid, pg_get_userbyid(p.proowner) as owner, p.proconfig, p.prosecdef, p.proacl
from expected e left join pg_proc p on p.oid = to_regprocedure(e.signature)
order by e.signature;

select n.nspname, c.relname, c.relkind, c.oid, pg_get_userbyid(c.relowner) as owner,
 c.relrowsecurity, c.relforcerowsecurity, c.relacl
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where (n.nspname='employee_isolation_private' and c.relname in (
 'employee_profiles','employee_rank_assignments','employee_sessions','employee_post_identities',
 'employee_claims','employee_actions','lf405_lab','lf405_context','lf366_work_policy','lf366_work_permissions',
 'lf366_work_audit','lf366_work_audit_id_seq','lf366_scope_original'))
 or (n.nspname='public' and c.relname in ('reservations','reservation_tables'))
order by n.nspname,c.relname;

select t.tgname, t.tgenabled, t.tgfoid::regprocedure as handler, md5(pg_get_triggerdef(t.oid)) as definition_md5
from pg_trigger t where not t.tgisinternal and t.tgname ~ '^lf(366|405)_'
order by t.tgname;

with entry as (
 select to_regprocedure('employee_isolation_private.lf366_manage_work_v1(uuid,uuid,text,uuid,jsonb)') as fn
)
select has_schema_privilege('authenticated','employee_isolation_private','USAGE') as authenticated_schema,
 has_schema_privilege('anon','employee_isolation_private','USAGE') as anon_schema,
 has_function_privilege('authenticated',fn::oid,'EXECUTE') as authenticated_entry,
 has_function_privilege('anon',fn::oid,'EXECUTE') as anon_entry,
 has_function_privilege('service_role',fn::oid,'EXECUTE') as service_role_entry,
 has_function_privilege('rm_employee_gateway_login',fn::oid,'EXECUTE') as gateway_login_entry,
 has_function_privilege('rm_employee_isolation_service',fn::oid,'EXECUTE') as employee_service_entry
from entry;
rollback;
