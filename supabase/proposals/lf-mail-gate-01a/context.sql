-- Included by install.sql after the scope and operator definitions, before COMMIT.
SET LOCAL ROLE rm015_public_writer;
CREATE TABLE lf_mail_qa_operator.transaction_context (
  backend_pid integer NOT NULL,
  transaction_id xid8 NOT NULL,
  principal name NOT NULL,
  tenant uuid NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('arm', 'rotate', 'cleanup', 'worker')),
  active boolean NOT NULL DEFAULT true,
  seal_tuple jsonb,
  cancel_payload jsonb,
  cancel_request uuid,
  cancel_reservation uuid,
  PRIMARY KEY (backend_pid, transaction_id)
);
ALTER TABLE lf_mail_qa_operator.transaction_context ENABLE ROW LEVEL SECURITY;
ALTER TABLE lf_mail_qa_operator.transaction_context FORCE ROW LEVEL SECURITY;
CREATE POLICY writer ON lf_mail_qa_operator.transaction_context TO rm015_public_writer USING (true) WITH CHECK (true);

CREATE FUNCTION lf_mail_qa_operator.must_close_context() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (
    SELECT FROM lf_mail_qa_operator.transaction_context
    WHERE backend_pid = NEW.backend_pid AND transaction_id = NEW.transaction_id
  ) THEN
    RAISE EXCEPTION 'QA transaction lacks its final seal' USING ERRCODE = 'PQA03';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER lf452_close_context AFTER INSERT ON lf_mail_qa_operator.transaction_context
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION lf_mail_qa_operator.must_close_context();

CREATE FUNCTION lf_mail_qa_operator.open_context(p_tenant uuid, p_purpose text) RETURNS void
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  INSERT INTO lf_mail_qa_operator.transaction_context(backend_pid,transaction_id,principal,tenant,purpose)
  VALUES (pg_catalog.pg_backend_pid(),pg_catalog.pg_current_xact_id(),session_user,p_tenant,p_purpose)
$$;

CREATE FUNCTION lf_mail_qa_operator.close_context(p_seal jsonb DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF p_seal IS NULL THEN
    DELETE FROM lf_mail_qa_operator.transaction_context
    WHERE backend_pid=pg_catalog.pg_backend_pid() AND transaction_id=pg_catalog.pg_current_xact_id_if_assigned()
      AND principal=session_user;
  ELSE
    UPDATE lf_mail_qa_operator.transaction_context
    SET active=false, seal_tuple=p_seal, cancel_payload=NULL, cancel_request=NULL, cancel_reservation=NULL
    WHERE backend_pid=pg_catalog.pg_backend_pid() AND transaction_id=pg_catalog.pg_current_xact_id_if_assigned()
      AND principal=session_user AND active;
    PERFORM lf_mail_qa_operator.must(found);
  END IF;
END
$$;
RESET ROLE;

CREATE FUNCTION private.lf452_context_tenant() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT tenant FROM lf_mail_qa_operator.transaction_context
  WHERE backend_pid=pg_catalog.pg_backend_pid() AND transaction_id=pg_catalog.pg_current_xact_id_if_assigned()
    AND principal=session_user AND active
    AND current_setting('role')='none'
    AND nullif(current_setting('request.jwt.claim.sub',true),'') IS NULL
    AND nullif(current_setting('request.jwt.claims',true),'') IS NULL
$$;
ALTER FUNCTION private.lf452_context_tenant() OWNER TO rm015_public_writer;
REVOKE ALL ON FUNCTION private.lf452_context_tenant() FROM PUBLIC, anon, authenticated, service_role;

-- A private snapshot permits exact rollback of the four pre-existing bodies.
CREATE TABLE lf_mail_qa_operator.previous_definition (
  fn regprocedure PRIMARY KEY, ddl text NOT NULL, candidate_body text
);
REVOKE ALL ON lf_mail_qa_operator.previous_definition FROM PUBLIC, anon, authenticated, service_role;

DO $patch$
DECLARE
  staff_fn regprocedure := 'private.staff_restaurant()'::regprocedure;
  scope_fn regprocedure := 'private.rm015_scope(uuid)'::regprocedure;
  gateway_fn regprocedure := 'public.rm015_gateway_v1(text,jsonb)'::regprocedure;
  watch_fn regprocedure := 'private.rm015_watch_booking()'::regprocedure;
  target_fn regprocedure;
  original text;
  updated text;
  anchor text;
  request_anchor text := $a$ if p_action in ('submit','modify','cancel') then$a$;
BEGIN
  -- The laboratory fixture has a superuser staff helper owner. Other topologies need an explicit review.
  IF NOT EXISTS (SELECT FROM pg_proc p JOIN pg_roles r ON r.oid=p.proowner WHERE p.oid=staff_fn AND r.rolsuper) THEN
    RAISE EXCEPTION 'Unexpected staff helper owner';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=gateway_fn AND proowner='rm015_public_writer'::regrole AND prosecdef) THEN
    RAISE EXCEPTION 'Unexpected gateway owner';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=gateway_fn
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='f5e823b6da8ec0c76c608056ea4c82428829e3dd52bd4f882f498091feabf737') THEN
    RAISE EXCEPTION 'Unexpected gateway body';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_proc WHERE oid=watch_fn AND proowner='rm015_public_writer'::regrole AND prosecdef
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='52c62135fa3fdcf1005d5a9a8506e3f6a7d904094929e764cb492cb9226b1a85') THEN
    RAISE EXCEPTION 'Unexpected canonical booking trigger function';
  END IF;
  FOREACH target_fn IN ARRAY ARRAY[staff_fn,scope_fn,gateway_fn,watch_fn] LOOP
    original:=pg_catalog.pg_get_functiondef(target_fn);
    INSERT INTO lf_mail_qa_operator.previous_definition(fn,ddl) VALUES(target_fn,original);
    IF target_fn=staff_fn THEN
      anchor:=$a$nullif(current_setting('rm015.restaurant',true),'')::uuid else null end$a$;
      updated:=replace(original,anchor,replace(anchor,'else null','else private.lf452_context_tenant()'));
    ELSIF target_fn=scope_fn THEN
      -- pg_get_functiondef uses a different quoting delimiter from the source file.
      anchor:=E'\nbegin\n';
      IF position(anchor IN original)=0 THEN anchor:=E'$function$begin\n'; END IF;
      updated:=replace(original,anchor,anchor ||
        E' if current_user=''rm015_public_writer'' and private.lf452_context_tenant()=p_restaurant then\n' ||
        E'  perform pg_advisory_xact_lock(hashtextextended(''restaurant-mutation-v1:''||p_restaurant::text,0)); return;\n end if;\n');
    ELSIF target_fn=gateway_fn THEN
      anchor:=$a$if current_setting('role',true) is distinct from 'service_role' or $a$;
      updated:=replace(original,anchor,
        $a$if not (p_action='cancel' and exists(
          select from lf_mail_qa_operator.transaction_context
          where backend_pid=pg_backend_pid() and transaction_id=pg_current_xact_id_if_assigned()
            and principal=session_user and active and purpose='cleanup'
            and tenant=private.lf452_context_tenant() and cancel_payload=p_payload
        )) and (current_setting('role',true) is distinct from 'service_role' or $a$);
      updated:=replace(updated,$a$::uuid) is not null then raise exception 'Accès refusé'$a$,
        $a$::uuid) is not null) then raise exception 'Accès refusé'$a$);
      IF (length(updated)-length(replace(updated,request_anchor,'')))<>length(request_anchor) THEN
        RAISE EXCEPTION 'GATE-01A gateway request anchor drift';
      END IF;
      updated:=replace(updated,request_anchor,
        $a$ if current_setting('role',true)='none' and not exists(
   select from lf_mail_qa_operator.transaction_context
   where backend_pid=pg_backend_pid() and transaction_id=pg_current_xact_id_if_assigned()
     and principal=session_user and active and purpose='cleanup'
     and tenant=c.restaurant_id and cancel_request=r.id and cancel_payload=p_payload
 ) then raise exception 'Accès refusé' using errcode='42501';end if;
$a$ || request_anchor);
    ELSE
      anchor:=$a$current_setting('role',true) is distinct from 'service_role' then return new;end if;$a$;
      updated:=replace(original,anchor,$a$current_setting('role',true) is distinct from 'service_role'
        and not (tg_op='UPDATE' and old.status is distinct from new.status and new.status='cancelled'
          and exists(select from lf_mail_qa_operator.transaction_context
            where backend_pid=pg_backend_pid() and transaction_id=pg_current_xact_id_if_assigned()
              and principal=session_user and active and purpose='cleanup'
              and tenant=new.restaurant_id and tenant=private.lf452_context_tenant()
              and cancel_reservation=new.id and cancel_request=new.id and cancel_payload is not null))
        then return new;end if;$a$);
    END IF;
    IF original=updated OR (length(original)-length(replace(original,anchor,'')))<>length(anchor) THEN
      RAISE EXCEPTION 'GATE-01A function anchor drift: %',target_fn;
    END IF;
    EXECUTE updated;
    UPDATE lf_mail_qa_operator.previous_definition AS d SET candidate_body=pg_catalog.pg_get_functiondef(target_fn)
    WHERE d.fn=target_fn;
  END LOOP;
END
$patch$;

REVOKE ALL ON TABLE lf_mail_qa_operator.transaction_context FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA lf_mail_qa_operator FROM PUBLIC, anon, authenticated, service_role;
