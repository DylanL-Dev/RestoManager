-- Isolated PostgreSQL 17 review only. Pass qa_tenant for the synthetic, empty institution.
-- Apply the exact baseline-v2 only inside the same disposable lab.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SELECT pg_catalog.pg_advisory_xact_lock(15015,45103);
DO $$
BEGIN
  IF current_database()<>'rm012' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1'
    OR current_setting('server_version_num')::integer NOT BETWEEN 170000 AND 179999
    OR current_setting('listen_addresses')<>'127.0.0.1' OR session_user<>'postgres'
    OR current_user<>session_user OR to_regnamespace('lf_mail_qa_operator') IS NOT NULL
  THEN RAISE EXCEPTION 'GATE-01A isolated fixture or catalog prerequisite refused'; END IF;
END
$$;
\ir audit-acl.sql
\ir scope-v7.sql
\ir operator-v7.sql
\ir context.sql
\ir audit-acl.sql
COMMIT;
