-- Isolated review only. Supply qa_scope, qa_scope_hash and qa_queue_hash from an independent observer.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SELECT pg_catalog.pg_advisory_xact_lock(15015,45103);
SELECT pg_catalog.set_config('lf452.repli_scope', :'qa_scope', true),
       pg_catalog.set_config('lf452.repli_scope_hash', :'qa_scope_hash', true),
       pg_catalog.set_config('lf452.repli_queue_hash', :'qa_queue_hash', true);
DO $$
DECLARE s private.rm015_mail_qa_scope; tenant_id uuid; f record; queue_hash text;
BEGIN
  IF current_database()<>'rm012' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1'
    OR current_setting('listen_addresses')<>'127.0.0.1' OR session_user<>'postgres' OR current_user<>session_user
  THEN RAISE EXCEPTION 'GATE-01A isolated rollback prerequisite refused'; END IF;
  SELECT * INTO STRICT s FROM private.rm015_mail_qa_scope WHERE singleton FOR UPDATE;
  SELECT tenant INTO STRICT tenant_id FROM lf_mail_qa_operator.binding WHERE singleton;
  PERFORM pg_advisory_xact_lock(hashtextextended('restaurant-mutation-v1:'||tenant_id::text,0));
  SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.id),'[]')::text,'UTF8')),'hex')
    INTO queue_hash FROM private.rm015_mail m WHERE m.restaurant_id=tenant_id;
  IF s.phase<>'OFF' OR s.scope_id<>current_setting('lf452.repli_scope')::uuid
     OR encode(sha256(convert_to(to_jsonb(s)::text,'UTF8')),'hex')<>current_setting('lf452.repli_scope_hash')
     OR queue_hash<>current_setting('lf452.repli_queue_hash')
     OR EXISTS(SELECT FROM private.rm015_mail WHERE state='sending')
     OR EXISTS(SELECT FROM lf_mail_qa_operator.transaction_context)
     OR EXISTS(SELECT FROM public.table_holds WHERE restaurant_id=tenant_id)
     OR EXISTS(SELECT FROM private.booking_drafts_v3 WHERE restaurant_id=tenant_id)
  THEN RAISE EXCEPTION 'GATE-01A rollback evidence refused'; END IF;
  IF s.version=0 THEN
    IF s.lease IS NOT NULL OR s.verified_at IS NOT NULL
      OR EXISTS(SELECT FROM private.rm015_requests WHERE restaurant_id=tenant_id)
      OR EXISTS(SELECT FROM public.reservations WHERE restaurant_id=tenant_id)
      OR EXISTS(SELECT FROM private.rm015_mail WHERE restaurant_id=tenant_id)
    THEN RAISE EXCEPTION 'GATE-01A rollback pristine evidence refused'; END IF;
  ELSIF s.restaurant_id<>tenant_id OR s.event<>'reminder' OR s.lease IS NULL OR s.verified_at IS NULL
    OR (SELECT count(*) FROM private.rm015_requests WHERE restaurant_id=tenant_id)<>1
    OR (SELECT count(*) FROM public.reservations WHERE restaurant_id=tenant_id)<>1
    OR NOT EXISTS(SELECT FROM private.rm015_requests WHERE id=s.request_id AND restaurant_id=tenant_id
      AND reservation_id=s.reservation_id AND state='cancelled' AND version=s.version+2)
    OR NOT EXISTS(SELECT FROM public.reservations WHERE id=s.reservation_id AND restaurant_id=tenant_id AND status='cancelled')
    OR (SELECT count(*) FROM private.rm015_mail WHERE restaurant_id=tenant_id)<>5
    OR (SELECT count(*) FROM private.rm015_mail WHERE request_id=s.request_id AND state='sent' AND event IN ('confirmed','reminder'))<>2
    OR (SELECT count(*) FROM private.rm015_mail WHERE request_id=s.request_id AND state='superseded' AND event='cancelled')<>2
    OR (SELECT count(*) FROM private.rm015_mail WHERE request_id=s.request_id AND state='superseded' AND event='confirmed')<>1
  THEN RAISE EXCEPTION 'GATE-01A rollback completed evidence refused'; END IF;

  IF (SELECT count(*) FROM lf_mail_qa_operator.previous_definition)<>4
    OR EXISTS(SELECT FROM lf_mail_qa_operator.previous_definition WHERE candidate_body IS DISTINCT FROM pg_get_functiondef(fn))
  THEN RAISE EXCEPTION 'GATE-01A rollback shared function drift'; END IF;
  FOR f IN SELECT ddl FROM lf_mail_qa_operator.previous_definition ORDER BY fn::text LOOP
    EXECUTE f.ddl;
  END LOOP;
END
$$;
\ir audit-acl.sql
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_proc WHERE oid='public.rm015_mail_v1(text,jsonb)'::regprocedure
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='7cc10b9df5c1668c493abe5ee01779ff453991cd446f1d185b1ef3aa7e15a038')
  THEN RAISE EXCEPTION 'GATE-01A normal mail fence drift'; END IF;
END
$$;

\ir normal-hold.sql
DROP FUNCTION public.rm015_mail_qa_v1(text,jsonb);
DROP FUNCTION private.lf452_worker_action(text,jsonb);
DROP FUNCTION private.lf452_context_tenant();
DROP FUNCTION lf_mail_qa_operator.arm_confirmation(uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,integer,timestamptz,text,timestamptz);
DROP FUNCTION lf_mail_qa_operator.rotate_reminder(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,integer,timestamptz,timestamptz,text,timestamptz);
DROP FUNCTION lf_mail_qa_operator.cleanup(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,integer,timestamptz,text,text,text);
DROP FUNCTION lf_mail_qa_operator.seal(uuid,uuid,uuid,uuid,integer,timestamptz,text,text);
DROP FUNCTION lf_mail_qa_operator.open_context(uuid,text);
DROP FUNCTION lf_mail_qa_operator.close_context(jsonb);
DROP TABLE lf_mail_qa_operator.transaction_context;
DROP FUNCTION lf_mail_qa_operator.must_close_context();
DROP FUNCTION lf_mail_qa_operator.bound(uuid);
DROP FUNCTION lf_mail_qa_operator.receipt(uuid);
DROP FUNCTION lf_mail_qa_operator.must(boolean);
DROP TABLE lf_mail_qa_operator.previous_definition;
DROP TABLE lf_mail_qa_operator.binding;
DROP SCHEMA lf_mail_qa_operator;
DROP TABLE private.rm015_mail_qa_scope;
\ir audit-acl.sql
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_proc WHERE oid='public.rm015_mail_v1(text,jsonb)'::regprocedure
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='7942da7d43f35d70447b537d8b05b2196b52da6d396414e0ea4bc7ceb8d14593')
  THEN RAISE EXCEPTION 'GATE-01A normal mail hold missing'; END IF;
END
$$;
COMMIT;
