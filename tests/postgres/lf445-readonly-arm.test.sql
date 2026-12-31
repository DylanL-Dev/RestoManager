-- TEST COPY ONLY, disposable fixture; MUST NOT be applied to Supabase or any hosted database.
-- Render placeholders via render.py, with verified fixture UID and approved probe instants.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '4s';
SET LOCAL statement_timeout = '20s';
DO $guard$
DECLARE
  qa_uid constant uuid := '__QA_UID__'::uuid;
  qa_tenant constant uuid := '__LOCAL_FIXTURE_TENANT__'::uuid;
  paris_day constant date := '__QA_DAY__'::date;
  deadline constant timestamptz := '__QA_EXPIRY__'::timestamptz;
  starts constant timestamptz[] := ARRAY(SELECT value::timestamptz FROM jsonb_array_elements_text('__QA_SLOTS__'::jsonb));
  old_gate oid := to_regprocedure('private.reception_reservations_v2(date,integer)');
  new_gate oid := to_regprocedure('private.reception_reservations_v3(date,integer)');
  target record;
BEGIN
  IF current_user <> 'postgres'
     OR (clock_timestamp() AT TIME ZONE 'Europe/Paris')::date <> paris_day
     OR deadline <= clock_timestamp()
     OR deadline > clock_timestamp() + interval '20 minutes'
     OR '__QA_RUN_TOKEN__' !~ '^[a-f0-9-]{36}$'
     OR __QA_DURATION__ NOT BETWEEN 15 AND 360
     OR cardinality(starts) NOT BETWEEN 1 AND 64
     OR EXISTS(SELECT FROM unnest(starts) s WHERE s IS NULL OR NOT isfinite(s)
       OR (s AT TIME ZONE 'Europe/Paris')::date NOT BETWEEN paris_day AND paris_day+1)
     OR (SELECT count(DISTINCT s) FROM unnest(starts) s) <> cardinality(starts)
     OR (SELECT count(*) FROM public.staff_profiles s WHERE s.user_id=qa_uid
         AND s.restaurant_id=qa_tenant AND s.active AND s.role='reception') <> 1
  THEN RAISE EXCEPTION 'LF445-QA: invalid explicit fixture parameters or role'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('lf445-readonly-qa-wrapper',0));

  IF EXISTS(SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE n.nspname='public' AND p.proname IN ('reception_availability_v2',
       'reception_confirm_booking_v2','reception_reservations_v2','reception_reservations_v3','reception_exterior_command_v1'))
     OR (old_gate IS NULL) = (new_gate IS NULL)
     OR (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE n.nspname='private' AND p.proname IN ('reception_availability_v2',
       'reception_confirm_booking_v2','reception_reservations_v2','reception_reservations_v3','reception_exterior_command_v1')) <> 4
  THEN RAISE EXCEPTION 'LF445-QA: private exact disarmed state required'; END IF;
  FOR target IN SELECT x.fn FROM unnest(ARRAY[
      to_regprocedure('private.reception_availability_v2(text,integer,text,timestamptz[],integer)')::oid,
      to_regprocedure('private.reception_confirm_booking_v2(uuid,text,text,text,integer,timestamptz,integer,text)')::oid,
      coalesce(old_gate,new_gate),
      to_regprocedure('private.reception_exterior_command_v1(text,uuid)')::oid,
      to_regprocedure('private.lf391_reception_room_v2(text,text)')::oid,
      to_regprocedure('private.lf391_reception_notes_v2(text,text)')::oid
    ]) x(fn)
  LOOP
    IF target.fn IS NULL OR NOT EXISTS(SELECT FROM pg_proc q JOIN pg_roles r ON r.oid=q.proowner
       WHERE q.oid=target.fn AND r.rolname='postgres'
         AND NOT has_function_privilege('authenticated', q.oid, 'EXECUTE')
         AND NOT has_function_privilege('anon', q.oid, 'EXECUTE')
         AND NOT has_function_privilege('service_role', q.oid, 'EXECUTE')
         AND NOT EXISTS(SELECT FROM aclexplode(coalesce(q.proacl,acldefault('f',q.proowner))) acl
          WHERE acl.grantee=0 AND acl.privilege_type='EXECUTE'))
    THEN RAISE EXCEPTION 'LF445-QA: unknown owner, missing function, or activated private ACL'; END IF;
  END LOOP;
  IF old_gate IS NOT NULL THEN
    ALTER FUNCTION private.reception_reservations_v2(date,integer) RENAME TO reception_reservations_v3;
    PERFORM set_config('lf445qa.renamed','yes',true);
  ELSE
    PERFORM set_config('lf445qa.renamed','no',true);
  END IF;
END $guard$;

-- No helper grant; each function checks the trusted auth.uid() and existing actor.
-- The old v2 and the real confirmation API never appear in public.
CREATE FUNCTION public.reception_reservations_v3(p_from date,p_days integer)
RETURNS SETOF jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $list$
DECLARE
  qa_uid constant uuid := '__QA_UID__'::uuid;
  qa_tenant constant uuid := '__LOCAL_FIXTURE_TENANT__'::uuid;
  expected_from constant date := '__QA_DAY__'::date - 1;
  expected_ids constant uuid[] := ARRAY(SELECT i FROM unnest(ARRAY[__LOCAL_FIXTURE_IDS__]::uuid[]) i ORDER BY i);
  deadline constant timestamptz := '__QA_EXPIRY__'::timestamptz;
  actual_ids uuid[];
  result_rows jsonb[];
BEGIN
  IF auth.uid() IS DISTINCT FROM qa_uid OR clock_timestamp() >= deadline THEN
    RAISE EXCEPTION 'Function unavailable' USING ERRCODE='42883';
  END IF;
  BEGIN
    IF private.rm_reception_actor_v1() IS DISTINCT FROM qa_tenant
       OR NOT EXISTS(SELECT FROM public.staff_profiles s WHERE s.user_id=qa_uid
         AND s.restaurant_id=qa_tenant AND s.active AND s.role='reception') THEN
       RAISE EXCEPTION 'Function unavailable' USING ERRCODE='42883';
    END IF;
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE EXCEPTION 'Function unavailable' USING ERRCODE='42883';
  END;
  IF (clock_timestamp() AT TIME ZONE 'Europe/Paris')::date <> '__QA_DAY__'::date
    OR coalesce(p_from,expected_from) <> expected_from OR coalesce(p_days,62) <> 62 THEN
    RAISE EXCEPTION 'Function unavailable' USING ERRCODE='42883';
  END IF;
  SELECT array_agg((item->>'id')::uuid ORDER BY (item->>'id')::uuid),
         array_agg(item ORDER BY item->>'date',item->>'time',item->>'id')
    INTO actual_ids,result_rows
    FROM private.reception_reservations_v3(expected_from,62) t(item);
  IF actual_ids IS DISTINCT FROM expected_ids THEN
    RAISE EXCEPTION 'Function unavailable' USING ERRCODE='42883';
  END IF;
  RETURN QUERY SELECT unnest(result_rows);
END $list$;

CREATE FUNCTION public.reception_exterior_command_v1(p_action text,p_key uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $status$
DECLARE
  qa_uid constant uuid := '__QA_UID__'::uuid;
  qa_tenant constant uuid := '__LOCAL_FIXTURE_TENANT__'::uuid;
  deadline constant timestamptz := '__QA_EXPIRY__'::timestamptz;
  result jsonb;
BEGIN
  IF auth.uid() IS DISTINCT FROM qa_uid OR clock_timestamp() >= deadline THEN
    RAISE EXCEPTION 'Function unavailable' USING ERRCODE='42883';
  END IF;
  BEGIN
    IF private.rm_reception_actor_v1() IS DISTINCT FROM qa_tenant
       OR NOT EXISTS(SELECT FROM public.staff_profiles s WHERE s.user_id=qa_uid
         AND s.restaurant_id=qa_tenant AND s.active AND s.role='reception') THEN
       RAISE EXCEPTION 'Function unavailable' USING ERRCODE='42883';
    END IF;
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE EXCEPTION 'Function unavailable' USING ERRCODE='42883';
  END;
  IF p_action IS DISTINCT FROM 'status' OR p_key IS NOT NULL THEN
    RAISE EXCEPTION 'QA status only' USING ERRCODE='42501';
  END IF;
  result := private.reception_exterior_command_v1('status',NULL);
  IF result IS DISTINCT FROM '{"phase":"idle"}'::jsonb THEN
    RAISE EXCEPTION 'Function unavailable' USING ERRCODE='42883';
  END IF;
  RETURN result;
END $status$;

CREATE FUNCTION public.reception_availability_v2(p_type text,p_guests integer,p_room text,p_starts timestamptz[],p_duration_minutes integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $probe$
DECLARE
  qa_uid constant uuid := '__QA_UID__'::uuid;
  qa_tenant constant uuid := '__LOCAL_FIXTURE_TENANT__'::uuid;
  deadline constant timestamptz := '__QA_EXPIRY__'::timestamptz;
  starts constant timestamptz[] := ARRAY(SELECT value::timestamptz FROM jsonb_array_elements_text('__QA_SLOTS__'::jsonb));
  result jsonb;
BEGIN
  IF auth.uid() IS DISTINCT FROM qa_uid OR clock_timestamp() >= deadline THEN
    RAISE EXCEPTION 'Function unavailable' USING ERRCODE='42883';
  END IF;
  BEGIN
    IF private.rm_reception_actor_v1() IS DISTINCT FROM qa_tenant
       OR NOT EXISTS(SELECT FROM public.staff_profiles s WHERE s.user_id=qa_uid
         AND s.restaurant_id=qa_tenant AND s.active AND s.role='reception') THEN
       RAISE EXCEPTION 'Function unavailable' USING ERRCODE='42883';
    END IF;
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE EXCEPTION 'Function unavailable' USING ERRCODE='42883';
  END;
  IF (clock_timestamp() AT TIME ZONE 'Europe/Paris')::date <> '__QA_DAY__'::date
     OR p_type IS DISTINCT FROM 'exterieur' OR p_guests IS DISTINCT FROM 2
     OR p_room IS NOT NULL OR p_duration_minutes IS DISTINCT FROM __QA_DURATION__
     OR p_starts IS NULL OR array_ndims(p_starts) IS DISTINCT FROM 1
     OR cardinality(p_starts) NOT BETWEEN 1 AND 8
     OR EXISTS(SELECT FROM unnest(p_starts) x WHERE x IS NULL OR NOT isfinite(x) OR NOT (x=ANY(starts)))
     OR (SELECT count(DISTINCT x) FROM unnest(p_starts) x) <> cardinality(p_starts)
  THEN RAISE EXCEPTION 'QA probe outside scope' USING ERRCODE='22023'; END IF;
  -- Outermost additional DB subtransaction rolls back even if the private probe changes.
  -- Does NOT protect synchronous external I/O; root must verify the trigger chain and emails OFF.
  BEGIN
    result := private.reception_availability_v2('exterieur',2,NULL,p_starts,__QA_DURATION__);
    RAISE EXCEPTION 'QA probe rollback' USING ERRCODE='PQA45';
  EXCEPTION WHEN SQLSTATE 'PQA45' THEN NULL;
  END;
  IF jsonb_typeof(result) IS DISTINCT FROM 'array'
    OR jsonb_array_length(result) <> cardinality(p_starts) THEN
    RAISE EXCEPTION 'QA invalid probe result' USING ERRCODE='22023';
  END IF;
  RETURN result;
END $probe$;

REVOKE ALL ON FUNCTION public.reception_reservations_v3(date,integer),
  public.reception_exterior_command_v1(text,uuid),
  public.reception_availability_v2(text,integer,text,timestamptz[],integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reception_reservations_v3(date,integer),
  public.reception_exterior_command_v1(text,uuid),
  public.reception_availability_v2(text,integer,text,timestamptz[],integer)
  TO authenticated;

DO $mark$
DECLARE
  f regprocedure;
  marker text := 'LF445_READONLY_QA_734f1186:'||'__QA_RUN_TOKEN__'||':renamed='||current_setting('lf445qa.renamed');
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.reception_reservations_v3(date,integer)'::regprocedure,
    'public.reception_exterior_command_v1(text,uuid)'::regprocedure,
    'public.reception_availability_v2(text,integer,text,timestamptz[],integer)'::regprocedure
  ] LOOP
    IF EXISTS(
      SELECT FROM pg_proc p
      CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE p.oid=f::oid AND a.privilege_type='EXECUTE'
      AND (a.grantee NOT IN (p.proowner,'authenticated'::regrole::oid)
           OR (a.grantee='authenticated'::regrole::oid AND a.is_grantable))
    ) OR NOT has_function_privilege('authenticated',f::oid,'EXECUTE')
    OR has_function_privilege('anon',f::oid,'EXECUTE')
    OR has_function_privilege('service_role',f::oid,'EXECUTE')
    THEN RAISE EXCEPTION 'LF445-QA: unexpected wrapper ACL'; END IF;
    EXECUTE format('COMMENT ON FUNCTION %s IS %L',f,marker);
  END LOOP;
END $mark$;
NOTIFY pgrst,'reload schema';
COMMIT;
