-- RM-RELEASE-04 — Préflight, LECTURE SEULE (catalogue uniquement, aucune ligne client, aucune écriture).
-- Projet PROD attendu : tnsrkargogckgtsxipwd. Exécution par le propriétaire uniquement, après RM-012-VERIF (#298).
-- Chaque ligne porte un verdict : OK, INFO ou ARRÊT. Une seule ligne ARRÊT interdit la migration.
-- Testé sur bases PostgreSQL jetables par tests/postgres/rm-release-04.cjs.
begin transaction read only;
set local statement_timeout = '15s';

with required(sig) as (values
 ('private.rm012_sync_api()'),('public.service_sync_state_v1()'),
 ('private.lock_restaurant_mutation_v1()'),('private.staff_restaurant()'),('private.current_staff_role()'),
 ('public.apply_smart_placement_v3(uuid,jsonb)'),('public.change_reservation_status_v3(uuid,text,text)'),
 ('public.install_walkin_group_v3(uuid[],integer,text,text)'),('public.install_walkin_group_v4(uuid[],integer,text,text,boolean)'),
 ('private.restaurant_service_open_at_v1(uuid,timestamp with time zone)'),
 ('private.confirm_reservation(text,text,integer,timestamp with time zone,timestamp with time zone,uuid[],text)')
),
absent(sig) as (values
 ('public.placement_events'),('public.apply_smart_placement_v4(uuid,jsonb,boolean,boolean)'),
 ('public.quick_release_v1(uuid,uuid,uuid[],boolean)'),('public.express_seat_v1(text,uuid,text,uuid,jsonb)'),
 ('public.express_walkin_v1(text,uuid,integer,text,text)'),('public.express_walkin_v2(text,uuid[],integer,text,text,uuid)'),
 ('public.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text)')
),
placement as (
 select md5(prosrc) as hash from pg_proc where oid=to_regprocedure('public.apply_smart_placement_v3(uuid,jsonb)')
),
guard as (
 select prosrc as body from pg_proc
 where oid=to_regprocedure('private.confirm_reservation(text,text,integer,timestamp with time zone,timestamp with time zone,uuid[],text)')
),
writer as (
 select rolcanlogin,rolsuper,rolbypassrls from pg_roles where rolname='resto_service_writer'
),
checks(step,item,verdict,detail) as (
 select 'A prérequis',r.sig,case when to_regprocedure(r.sig) is null then 'ARRÊT' else 'OK' end,
        case when to_regprocedure(r.sig) is null then 'absent' else 'présent' end
  from required r
 union all
 select 'B placement v3','md5',
  case (select hash from placement)
   when '4d7538c16784ba283ab62ead4c8a4054' then 'OK' when '18ecbde3e3b5868fdc143b853188cf96' then 'OK' else 'ARRÊT' end,
  coalesce((select hash from placement),'absent')
 union all
 select 'C garde chambre','private.confirm_reservation',
  case
   when (select body from guard) like '%not coalesce(v_role=''fb_admin''%' then 'OK'
   when (select body from guard) like '%if v_room is not null and not (v_role=''fb_admin'' and p_notes=''[RM:WALKIN_SEPARATE_OCCUPANT_V1]'' and current_setting(''restomanager.second_occupant_confirmed'',true)=''yes'') and exists (%' then 'OK'
   when regexp_replace(coalesce((select body from guard),''),'\s+','','g') like '%ifv_roomisnotnullandnot(v_role=''fb_admin''andp_notes=''[RM:WALKIN_SEPARATE_OCCUPANT_V1]''andcurrent_setting(''restomanager.second_occupant_confirmed'',true)=''yes'')andexists(%' then 'OK'
   else 'ARRÊT' end,
  case
   when (select body from guard) like '%not coalesce(v_role=''fb_admin''%' then 'déjà corrigée (#292)'
   when (select body from guard) like '%and current_setting(''restomanager.second_occupant_confirmed'',true)=''yes'') and exists (%' then 'mise en forme DEV'
   when (select body from guard) like '%v_role=''fb_admin''%' then 'mise en forme PROD multiligne : normalisée par la migration'
   else 'garde inconnue' end
 union all
 select 'D rôle d''écriture','resto_service_writer',
  case when exists(select 1 from writer where not rolcanlogin and not rolsuper and not rolbypassrls) then 'OK' else 'ARRÊT' end,
  coalesce((select 'login='||rolcanlogin||' super='||rolsuper||' bypassrls='||rolbypassrls from writer),'absent')
 union all
 select 'D rôle d''écriture','execute private.restaurant_service_open_at_v1',
  case when to_regprocedure('private.restaurant_service_open_at_v1(uuid,timestamp with time zone)') is not null
        and has_function_privilege('resto_service_writer','private.restaurant_service_open_at_v1(uuid,timestamp with time zone)','execute')
       then 'OK' else 'ARRÊT' end, 'requis par Express'
 union all
 select 'D rôle d''écriture','hérite de authenticated','INFO',
  case when pg_has_role('resto_service_writer','authenticated','usage') then 'oui (comme DEV, migration 20261109210500)'
       else 'non : le droit interne sur install_walkin_group_v4 sera accordé explicitement' end
 union all
 select 'D rôle d''écriture','execute public.install_walkin_group_v4',
  case when to_regprocedure('public.install_walkin_group_v4(uuid[],integer,text,text,boolean)') is null then 'ARRÊT'
       when has_function_privilege('resto_service_writer','public.install_walkin_group_v4(uuid[],integer,text,text,boolean)','execute') then 'OK'
       else 'INFO' end,
  case when has_function_privilege('resto_service_writer','public.install_walkin_group_v4(uuid[],integer,text,text,boolean)','execute')
       then 'présent' else 'absent : accordé par la migration (appel interne Express v2)' end
 union all
 select 'D rôle d''écriture','create public/private',
  case when has_schema_privilege('resto_service_writer','public','create') or has_schema_privilege('resto_service_writer','private','create')
       then 'ARRÊT' else 'OK' end, 'doit être refusé'
 union all
 select 'E objets du lot',a.sig,
  case when coalesce(to_regclass(a.sig)::text,to_regprocedure(a.sig)::text) is null then 'OK' else 'INFO' end,
  case when coalesce(to_regclass(a.sig)::text,to_regprocedure(a.sig)::text) is null then 'absent (attendu)' else 'déjà présent : réapplication idempotente' end
  from absent a
 union all
 select 'F passages RM-005',w.sig,
  case when p.oid is null then 'ARRÊT' when md5(p.prosrc)=w.hash then 'OK' else 'INFO' end,
  case when p.oid is null then 'absente'
       when md5(p.prosrc)=w.hash then 'déjà identique à DEV'
       else 'sera remplacée par la version DEV : groupes de 4 tables, horaires hebdomadaires, horaires par établissement (#93)' end
  from (values
   ('private.install_walkin_v3(uuid,integer,text,text)','ba4169f612685c3084d7077771b0d39b'),
   ('public.install_walkin_group_v3(uuid[],integer,text,text)','039236fb2714af1f3def330220c742f9'),
   ('public.install_walkin_group_v4(uuid[],integer,text,text,boolean)','4f541533943175c79158f3293d846590'),
   ('public.reception_update_reservation_with_table_v1(uuid,uuid,text,text,integer,timestamp with time zone,timestamp with time zone,uuid[],text)','daddcd1fcd2953e34559ba5aea77c618'),
   ('public.booking_draft_v3(uuid,text,timestamp with time zone,timestamp with time zone,integer,uuid[],text,text,text)','073aee05234d2806fa3cd3e2866ecef5'),
   ('public.reception_booking_v3(uuid,text,text,integer,timestamp with time zone,timestamp with time zone,text)','016548a0982997b03917100a4a34a9f8')
  ) w(sig,hash) left join pg_proc p on p.oid=to_regprocedure(w.sig)
 union all
 select 'G migrations','supabase_migrations.schema_migrations','INFO',
  (select count(*)||' versions, dernière '||coalesce(max(version),'-') from supabase_migrations.schema_migrations)
)
select step,item,verdict,detail from checks
union all
select 'Z synthèse','—',
 case when count(*) filter (where verdict='ARRÊT')=0 then 'GO' else 'NO-GO' end,
 count(*) filter (where verdict='ARRÊT')||' ligne(s) ARRÊT, '||count(*) filter (where verdict='INFO')||' ligne(s) INFO'
from checks
order by 1,2;
rollback;
