-- Read only. Stop unless each check returns true.
select 'Instantané RM-OPS-05.1' as prerequisite,
 exists(select 1 from pg_proc where oid=to_regprocedure('public.service_sync_state_v1()')
  and md5(prosrc)='e40689a84c4a4eaac9bbc5ce5eca8226') as ok
union all
select 'Placement, verrou, contrôle des tables et fenêtre d’installation',
 to_regprocedure('private.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid)') is not null
 and to_regprocedure('private.lock_express_service_v1(text)') is not null
 and to_regprocedure('private.express_check_tables_v2(uuid,uuid[],integer,tstzrange,timestamptz,uuid)') is not null
 and to_regprocedure('private.rm_ops_seat_span(timestamptz,timestamptz,timestamptz)') is not null
union all
select 'Rôle interne soumis aux RLS',
 exists(select 1 from pg_roles where rolname='resto_service_writer' and not rolsuper and not rolbypassrls);
