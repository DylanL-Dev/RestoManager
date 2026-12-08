-- RM-012 — Vérification d'activation, LECTURE SEULE (aucune écriture, aucune donnée client)
-- À exécuter par le propriétaire dans l'éditeur SQL du projet PROD tnsrkargogckgtsxipwd,
-- puis à l'identique sur DEV lykoybacslvmhtzftqsf (référence connue active) pour comparer.
begin transaction read only;
set local statement_timeout = '15s';

-- 1. Historique des migrations RM-012
select version, name from supabase_migrations.schema_migrations
 where version like '20261117%' or name ilike '%rm012%' order by version;

-- 2. Objets attendus (true = présent)
select o.kind, o.name, o.present from (values
 ('table','public.service_regularization_audit', to_regclass('public.service_regularization_audit') is not null),
 ('table','public.service_regularization_policy',to_regclass('public.service_regularization_policy') is not null),
 ('rpc','public.rm012_services_v1',  to_regprocedure('public.rm012_services_v1(date,date,integer)') is not null),
 ('rpc','public.rm012_regularize_v1',to_regprocedure('public.rm012_regularize_v1(date,uuid,uuid,text,uuid,text)') is not null),
 ('rpc','public.rm012_close_v1',     to_regprocedure('public.rm012_close_v1(date,uuid)') is not null),
 ('rpc','public.service_sync_state_v1',to_regprocedure('public.service_sync_state_v1()') is not null),
 ('private','private.rm012_sync_api',to_regprocedure('private.rm012_sync_api()') is not null),
 ('private','private.rm012_archive_day',to_regprocedure('private.rm012_archive_day(uuid,date,uuid,text)') is not null),
 ('private','private.rm012_auto_close_job',to_regprocedure('private.rm012_auto_close_job(integer)') is not null),
 ('extension','pg_cron', exists(select 1 from pg_extension where extname='pg_cron'))
) as o(kind,name,present);

-- 3. RLS activée et forcée
select c.relname, c.relrowsecurity as rls, c.relforcerowsecurity as forced
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relname in ('service_regularization_audit','service_regularization_policy');

-- 4. Politiques et déclencheurs RM-012
select tablename, policyname, cmd, roles from pg_policies where policyname like 'rm012_%' order by 1,2;
select c.relname as table_name, t.tgname, t.tgenabled from pg_trigger t join pg_class c on c.oid=t.tgrelid
 where not t.tgisinternal and t.tgname like 'rm012_%' order by 1,2;

-- 5. Droits d'exécution (attendu : anon=false, authenticated=true sur les RPC publiques ; job privé non exposé)
select f.sig,
 has_function_privilege('anon',f.sig,'execute') as anon,
 has_function_privilege('authenticated',f.sig,'execute') as authenticated
 from (values ('public.rm012_services_v1(date,date,integer)'),('public.rm012_close_v1(date,uuid)'),
              ('public.service_sync_state_v1()'),('private.rm012_auto_close_job(integer)')) f(sig)
 where to_regprocedure(f.sig) is not null;

-- 6. Empreintes des corps (à comparer avec DEV)
select p.oid::regprocedure as fn, md5(p.prosrc) as body_md5, p.prosecdef as security_definer
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname in ('public','private') and (p.proname like 'rm012_%' or p.proname='service_sync_state_v1')
 order by 1::text;

rollback;

-- 7. SEULEMENT si l'étape 2 indique service_regularization_policy=true (agrégats, aucune donnée client) :
-- begin transaction read only;
-- select (select count(*) from public.restaurants) as restaurants, count(*) as policies,
--        min(starts_on) as first_start, bool_and(automatic_closure) as all_auto
--   from public.service_regularization_policy;
-- rollback;

-- 8. SEULEMENT si l'étape 2 indique pg_cron=true (sinon la requête échoue, c'est normal) :
-- begin transaction read only;
-- select jobname, schedule, active from cron.job where jobname='rm012-safe-automatic-close';
-- select status, count(*), max(start_time) as last_run from cron.job_run_details
--  where jobid=(select jobid from cron.job where jobname='rm012-safe-automatic-close')
--    and start_time > now() - interval '24 hours' group by status;
-- rollback;
