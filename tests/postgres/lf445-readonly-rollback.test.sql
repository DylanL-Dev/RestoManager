-- PROPOSITION ONLY. Use exact same run token as the installer; does not drop pre-existing RPC.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='4s';
SET LOCAL statement_timeout='20s';
DO $rollback$
DECLARE
  n integer;
  f oid;
  marker text;
  suffix text;
  prefix constant text := 'LF445_READONLY_QA_734f1186:'||'__QA_RUN_TOKEN__'||':renamed=';
  specs constant text[] := ARRAY[
    'public.reception_reservations_v3(date,integer)',
    'public.reception_exterior_command_v1(text,uuid)',
    'public.reception_availability_v2(text,integer,text,timestamptz[],integer)'
  ];
  spec text;
  private_v2 oid;
  private_v3 oid;
BEGIN
  IF current_user <> 'postgres' OR '__QA_RUN_TOKEN__' !~ '^[a-f0-9-]{36}$' THEN
    RAISE EXCEPTION 'LF445-QA: invalid operator or marker'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('lf445-readonly-qa-wrapper',0));
  private_v2 := to_regprocedure('private.reception_reservations_v2(date,integer)');
  private_v3 := to_regprocedure('private.reception_reservations_v3(date,integer)');
  SELECT count(*) INTO n FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace
   WHERE ns.nspname='public' AND p.proname IN ('reception_reservations_v3','reception_exterior_command_v1','reception_availability_v2',
     'reception_reservations_v2','reception_confirm_booking_v2');
  IF (private_v2 IS NULL) = (private_v3 IS NULL)
    OR (SELECT count(*) FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace
      WHERE ns.nspname='private' AND p.proname IN ('reception_availability_v2',
        'reception_confirm_booking_v2','reception_reservations_v2','reception_reservations_v3','reception_exterior_command_v1')) <> 4
  THEN RAISE EXCEPTION 'LF445-QA: private state mismatch; no automatic drop'; END IF;
  FOREACH f IN ARRAY ARRAY[
      to_regprocedure('private.reception_availability_v2(text,integer,text,timestamptz[],integer)')::oid,
      to_regprocedure('private.reception_confirm_booking_v2(uuid,text,text,text,integer,timestamptz,integer,text)')::oid,
      coalesce(private_v2,private_v3),
      to_regprocedure('private.reception_exterior_command_v1(text,uuid)')::oid,
      to_regprocedure('private.lf391_reception_room_v2(text,text)')::oid,
      to_regprocedure('private.lf391_reception_notes_v2(text,text)')::oid
    ] LOOP
    IF f IS NULL OR NOT EXISTS(SELECT FROM pg_proc p JOIN pg_roles r ON r.oid=p.proowner
      WHERE p.oid=f AND r.rolname='postgres'
      AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE')
      AND NOT has_function_privilege('anon',p.oid,'EXECUTE')
      AND NOT has_function_privilege('service_role',p.oid,'EXECUTE')
      AND NOT EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
          WHERE acl.grantee=0 AND acl.privilege_type='EXECUTE'))
    THEN RAISE EXCEPTION 'LF445-QA: unknown private ACL, no automatic drop'; END IF;
  END LOOP;
  IF n=0 THEN
    RETURN; -- already disarmed; never rename anything without marker
  END IF;
  IF n<>3 OR private_v2 IS NOT NULL OR private_v3 IS NULL
    OR to_regprocedure('private.reception_exterior_command_v1(text,uuid)') IS NULL
    OR to_regprocedure('private.reception_availability_v2(text,integer,text,timestamptz[],integer)') IS NULL
    OR to_regprocedure('private.reception_confirm_booking_v2(uuid,text,text,text,integer,timestamptz,integer,text)') IS NULL
  THEN RAISE EXCEPTION 'LF445-QA: unexpected state, no automatic drop'; END IF;
  FOREACH spec IN ARRAY specs LOOP
    f := to_regprocedure(spec);
    IF f IS NULL OR NOT EXISTS(SELECT FROM pg_proc p JOIN pg_roles r ON r.oid=p.proowner
      WHERE p.oid=f AND r.rolname='postgres' AND p.prosecdef)
    THEN RAISE EXCEPTION 'LF445-QA: wrong owner or missing temporary wrapper'; END IF;
    marker := obj_description(f,'pg_proc');
    IF marker IS NULL OR marker NOT IN (prefix||'yes',prefix||'no')
      OR (suffix IS NOT NULL AND marker IS DISTINCT FROM prefix||suffix)
    THEN RAISE EXCEPTION 'LF445-QA: ownership marker mismatch, no automatic drop'; END IF;
    suffix := substr(marker,length(prefix)+1);
  END LOOP;
  -- Exact names/owners/comments were verified above; DROP defaults RESTRICT (never CASCADE).
  FOREACH spec IN ARRAY specs LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role',spec);
    EXECUTE format('DROP FUNCTION %s RESTRICT',spec);
  END LOOP;
  IF suffix='yes' THEN
    ALTER FUNCTION private.reception_reservations_v3(date,integer) RENAME TO reception_reservations_v2;
  END IF;
END $rollback$;
NOTIFY pgrst,'reload schema';
COMMIT;
