-- Read-only effective ACL assertion, run as fixture installer on disposable PG17 only.
DO $$
DECLARE n name; r record; p record; s record; a text; op regprocedure[]; wk regprocedure[]; allowlist regprocedure[]; x regprocedure; installed boolean := to_regnamespace('lf_mail_qa_operator') is not null;
BEGIN
 IF current_database() <> 'rm012' OR current_setting('server_version_num')::int NOT BETWEEN 170000 AND 179999 OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN RAISE EXCEPTION 'Not disposable local PG17'; END IF;
 op := ARRAY[
 to_regprocedure('lf_mail_qa_operator.arm_confirmation(uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,integer,timestamptz,text,timestamptz)'),
 to_regprocedure('lf_mail_qa_operator.rotate_reminder(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,integer,timestamptz,timestamptz,text,timestamptz)'),
 to_regprocedure('lf_mail_qa_operator.cleanup(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,integer,timestamptz,text,text,text)'),
 to_regprocedure('lf_mail_qa_operator.seal(uuid,uuid,uuid,uuid,integer,timestamptz,text,text)')];
 wk := ARRAY[to_regprocedure('public.rm015_mail_qa_v1(text,jsonb)')];
 IF installed AND (array_position(op,NULL) IS NOT NULL OR array_position(wk,NULL) IS NOT NULL) THEN RAISE EXCEPTION 'Candidate entry point absent'; END IF;
 SELECT * INTO STRICT r FROM pg_roles WHERE rolname='rm015_public_writer';
 IF r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolinherit OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication THEN RAISE EXCEPTION 'Unsafe owner attributes'; END IF;
 IF EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid) THEN RAISE EXCEPTION 'Owner unexpected membership'; END IF;
 FOREACH n IN ARRAY ARRAY['lfqa_operator'::name,'lfqa_worker'::name] LOOP
  SELECT * INTO STRICT r FROM pg_roles WHERE rolname=n;
  IF NOT r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolinherit OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication THEN RAISE EXCEPTION 'Unsafe login attributes: %',n; END IF;
  IF EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid) THEN RAISE EXCEPTION 'Unexpected role membership: %',n; END IF;
  FOREACH a IN ARRAY ARRAY['postgres','service_role','authenticated','authenticator','anon','rm015_public_writer','resto_service_writer','lfqa_operator','lfqa_worker'] LOOP
   IF a<>n::text AND EXISTS(SELECT 1 FROM pg_roles WHERE rolname=a) AND (pg_has_role(n,a,'MEMBER') OR pg_has_role(n,a,'USAGE') OR pg_has_role(n,a,'SET')) THEN RAISE EXCEPTION 'Forbidden effective role: % -> %', n,a; END IF;
  END LOOP;
  IF NOT has_database_privilege(n,current_database(),'CONNECT') OR has_database_privilege(n,current_database(),'TEMP') OR has_database_privilege(n,current_database(),'CREATE') THEN RAISE EXCEPTION 'Unexpected database ACL: %',n; END IF;
  allowlist := CASE WHEN NOT installed THEN ARRAY[]::regprocedure[] WHEN n='lfqa_operator' THEN op ELSE wk END;
  -- Audit actual user-created namespaces including PUBLIC rights/defaults; only the named RPC schema is needed.
  FOR s IN SELECT oid,nspname FROM pg_namespace WHERE nspname NOT LIKE 'pg_%' AND nspname<>'information_schema' LOOP
   IF has_schema_privilege(n,s.oid,'CREATE') THEN RAISE EXCEPTION 'Unexpected schema CREATE: % %',n,s.nspname; END IF;
   -- public USAGE is often a baseline implicit right: no public functions/tables can be usable except worker RPC.
   IF has_schema_privilege(n,s.oid,'USAGE') AND s.nspname NOT IN ('public',CASE WHEN n='lfqa_operator' THEN 'lf_mail_qa_operator' ELSE 'public' END) THEN RAISE EXCEPTION 'Unexpected schema USAGE: % %',n,s.nspname; END IF;
  END LOOP;
  FOREACH x IN ARRAY allowlist LOOP
   SELECT pp.oid,pp.prosecdef,pp.proowner,nn.oid schema_oid,pp.proconfig INTO STRICT p FROM pg_proc pp JOIN pg_namespace nn ON nn.oid=pp.pronamespace WHERE pp.oid=x;
   IF NOT has_schema_privilege(n,p.schema_oid,'USAGE') OR NOT has_function_privilege(n,p.oid,'EXECUTE') OR has_function_privilege(n,p.oid,'EXECUTE WITH GRANT OPTION') OR NOT p.prosecdef OR p.proowner<>'rm015_public_writer'::regrole OR NOT ('search_path=""'=ANY(coalesce(p.proconfig,ARRAY[]::text[])) OR 'search_path='=ANY(coalesce(p.proconfig,ARRAY[]::text[]))) THEN RAISE EXCEPTION 'RPC missing, grantable or unsafe owner/search_path: %',x; END IF;
  END LOOP;
  FOR p IN SELECT pp.oid,nn.oid schema_oid,nn.nspname,pp.proname FROM pg_proc pp JOIN pg_namespace nn ON nn.oid=pp.pronamespace WHERE nn.nspname NOT LIKE 'pg_%' AND nn.nspname<>'information_schema' LOOP
   IF has_schema_privilege(n,p.schema_oid,'USAGE') AND has_function_privilege(n,p.oid,'EXECUTE') AND NOT (p.oid=ANY(allowlist::oid[])) THEN RAISE EXCEPTION 'Unexpected callable user function: % %.%',n,p.nspname,p.proname; END IF;
  END LOOP;
  FOR p IN SELECT c.oid,c.relkind,nn.oid schema_oid,nn.nspname,c.relname FROM pg_class c JOIN pg_namespace nn ON nn.oid=c.relnamespace WHERE nn.nspname NOT LIKE 'pg_%' AND nn.nspname<>'information_schema' AND c.relkind IN ('r','p','v','m','f','S') LOOP
   IF p.relkind='S' THEN
    IF has_sequence_privilege(n,p.oid,'USAGE,SELECT,UPDATE') THEN RAISE EXCEPTION 'Unexpected sequence ACL: % %.%',n,p.nspname,p.relname; END IF;
   ELSE
    IF has_table_privilege(n,p.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') OR has_any_column_privilege(n,p.oid,'SELECT,INSERT,UPDATE,REFERENCES') THEN RAISE EXCEPTION 'Unexpected table/column ACL: % %.%',n,p.nspname,p.relname; END IF;
   END IF;
  END LOOP;
 END LOOP;
 -- Refuse operator privileges for worker and standard application identities. Helpers not exposed.
 IF installed THEN
 IF EXISTS(
   SELECT FROM pg_proc f CROSS JOIN LATERAL aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) g
   WHERE (f.pronamespace=to_regnamespace('lf_mail_qa_operator') OR f.oid=ANY(wk::oid[])
     OR f.oid IN (to_regprocedure('private.lf452_context_tenant()'),to_regprocedure('private.lf452_worker_action(text,jsonb)')))
     AND g.grantee<>f.proowner
     AND NOT (g.privilege_type='EXECUTE' AND NOT g.is_grantable AND
       ((f.oid=ANY(op::oid[]) AND g.grantee='lfqa_operator'::regrole)
         OR (f.oid=ANY(wk::oid[]) AND g.grantee='lfqa_worker'::regrole)))
 ) THEN RAISE EXCEPTION 'Unexpected QA function grantee'; END IF;
 IF EXISTS(
   SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) g
   WHERE c.oid IN (to_regclass('lf_mail_qa_operator.transaction_context'),to_regclass('lf_mail_qa_operator.binding'),
     to_regclass('lf_mail_qa_operator.previous_definition'),to_regclass('private.rm015_mail_qa_scope')) AND g.grantee<>c.relowner
 ) OR EXISTS(
   SELECT FROM pg_class c WHERE c.oid IN (to_regclass('lf_mail_qa_operator.transaction_context'),
     to_regclass('lf_mail_qa_operator.binding'),to_regclass('private.rm015_mail_qa_scope'))
     AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity OR c.relowner<>'rm015_public_writer'::regrole)
 ) THEN RAISE EXCEPTION 'Unexpected QA table owner, RLS or ACL'; END IF;
 FOREACH a IN ARRAY ARRAY['service_role','authenticated','anon','resto_service_writer','lfqa_worker'] LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=a) THEN RAISE EXCEPTION 'Fixture role absent: %',a; END IF;
  FOREACH x IN ARRAY op LOOP IF has_function_privilege(a,x,'EXECUTE') THEN RAISE EXCEPTION 'Operator leakage: % %',a,x; END IF; END LOOP;
 END LOOP;
 END IF;
 -- Fixture context and business tables must be recorded in the candidate test manifest and FORCE RLS verified by actual case adapter; no assumption from names alone.
END $$;
SELECT 'PASS ACL';
