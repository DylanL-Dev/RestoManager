-- Read-only. Stop unless every prerequisite returns true.
select 'B3 et RM-OPS-04' as prerequisite,
 to_regprocedure('private.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text)') is not null
 and to_regprocedure('private.express_check_tables_v2(uuid,uuid[],integer,tstzrange,timestamptz,uuid)') is not null
 and to_regprocedure('public.apply_smart_placement_v4(uuid,jsonb,boolean,boolean)') is not null
 and to_regprocedure('private.lock_express_service_v1(text)') is not null
 and strpos(pg_get_functiondef('public.service_sync_state_v1()'::regprocedure),'express_installed')>0 as ok
union all
select 'Verrou commun au contrat historique',
 strpos(pg_get_functiondef('public.apply_smart_placement_v3(uuid,jsonb)'::regprocedure),'private.lock_restaurant_mutation_v1()')>0
union all
select 'Rôle interne sans privilège de contournement',
 exists(select 1 from pg_roles where rolname='resto_service_writer' and not rolsuper and not rolbypassrls);
