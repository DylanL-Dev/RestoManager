-- RM-RELEASE-04 — Préflight, LECTURE SEULE (catalogue uniquement, aucune ligne client, aucune écriture).
-- FICHIER GÉNÉRÉ : node scripts/prepare-rm-release-04.cjs --write (mêmes empreintes que la migration).
-- Projet PROD attendu : tnsrkargogckgtsxipwd. Exécution par le propriétaire uniquement, après RM-012-VERIF (#298).
-- Même règle que la migration : toute définition inconnue d'un objet modifié ou appelé = ARRÊT, aucune migration.
-- Verdicts OK, INFO ou ARRÊT ; la ligne « Z synthèse » donne GO ou NO-GO. Empreintes : md5(prosrc).
-- PROD attendue = catalogue PROD du 17/11 + fonctions de passage des phases RM-005 A/B/C du 14/11 (archive #121).
begin transaction read only;
set local statement_timeout = '15s';

with known(sig,prod,dev,lot) as (values
 ('public.apply_smart_placement_v3(uuid,jsonb)',array['4d7538c16784ba283ab62ead4c8a4054']::text[],array[]::text[],array['18ecbde3e3b5868fdc143b853188cf96']::text[]),
 ('public.service_sync_state_v1()',array['4fff7cd8e1d7c14df367529fae939851']::text[],array[]::text[],array['21f20f78cba91677b5e146d2b0dff6c1','042e6e352daefe12b250472e5bb7829a','675252cbfe284cfa54d68ef65e0f2843','e40689a84c4a4eaac9bbc5ce5eca8226','356a908756294000aefbd10f5bc57eb0']::text[]),
 ('private.confirm_reservation(text,text,integer,timestamp with time zone,timestamp with time zone,uuid[],text)',array['6d2361e6b3f99dc8ed20abbbbab58273']::text[],array['ee21d4447239814de0076fd0432cb686']::text[],array['17452a7f9a73563afb6a379cbd01227f']::text[]),
 ('private.install_walkin_v3(uuid,integer,text,text)',array['ba4169f612685c3084d7077771b0d39b']::text[],array[]::text[],array[]::text[]),
 ('public.install_walkin_group_v3(uuid[],integer,text,text)',array['039236fb2714af1f3def330220c742f9']::text[],array[]::text[],array[]::text[]),
 ('public.install_walkin_group_v4(uuid[],integer,text,text,boolean)',array['517bce2f40418ad8e15cf9bdd5ae5b2c']::text[],array['4f541533943175c79158f3293d846590']::text[],array[]::text[]),
 ('private.restaurant_service_open_at_v1(uuid,timestamp with time zone)',array['591fbac1db0ea62d8a7bff1076c8b728']::text[],array[]::text[],array[]::text[])
),
required(sig) as (values
 ('private.rm012_sync_api()'),('public.service_sync_state_v1()'),('private.lock_restaurant_mutation_v1()'),
 ('private.staff_restaurant()'),('private.current_staff_role()'),('public.change_reservation_status_v3(uuid,text,text)')
),
absent(sig) as (values
 ('public.placement_events'),('public.apply_smart_placement_v4(uuid,jsonb,boolean,boolean)'),
 ('public.quick_release_v1(uuid,uuid,uuid[],boolean)'),('public.express_seat_v1(text,uuid,text,uuid,jsonb)'),
 ('public.express_walkin_v1(text,uuid,integer,text,text)'),('public.express_walkin_v2(text,uuid[],integer,text,text,uuid)'),
 ('public.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text)'),
 ('public.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid)'),('private.express_placement_confirmation'),
 ('public.express_first_seat_v1(text,uuid,text,uuid,uuid)')
),
writer as (select rolcanlogin,rolsuper,rolbypassrls from pg_roles where rolname='resto_service_writer'),
group4 as (select to_regprocedure('public.install_walkin_group_v4(uuid[],integer,text,text,boolean)') as oid),
checks(step,item,verdict,detail) as (
 select 'A prérequis',r.sig,case when to_regprocedure(r.sig) is null then 'ARRÊT' else 'OK' end,
        case when to_regprocedure(r.sig) is null then 'absent' else 'présent' end
  from required r
 union all
 select 'B définitions connues',k.sig,
  case when p.oid is not null and md5(p.prosrc)=any(k.prod||k.dev||k.lot) then 'OK' else 'ARRÊT' end,
  case when p.oid is null then 'absente'
       when md5(p.prosrc)=any(k.prod) then 'PROD attendue'
       when md5(p.prosrc)=any(k.dev) then 'version DEV'
       when md5(p.prosrc)=any(k.lot) then 'déjà modifiée par ce lot (réapplication)'
       else 'INCONNUE '||md5(p.prosrc)||' : aucune migration' end
  from known k left join pg_proc p on p.oid=to_regprocedure(k.sig)
 union all
 select 'C rôle d''écriture','resto_service_writer',
  case when exists(select 1 from writer where not rolcanlogin and not rolsuper and not rolbypassrls) then 'OK' else 'ARRÊT' end,
  coalesce((select 'login='||rolcanlogin||' super='||rolsuper||' bypassrls='||rolbypassrls from writer),'absent')
 union all
 select 'C rôle d''écriture','hérite de authenticated','INFO',
  case when pg_has_role('resto_service_writer','authenticated','usage') then 'oui (comme indiqué par 20261109210500)'
       else 'non : droit interne sur install_walkin_group_v4 accordé et tracé par la migration' end
 union all
 select 'C rôle d''écriture','execute private.restaurant_service_open_at_v1',
  case when to_regprocedure('private.restaurant_service_open_at_v1(uuid,timestamp with time zone)') is not null
        and has_function_privilege('resto_service_writer','private.restaurant_service_open_at_v1(uuid,timestamp with time zone)','execute')
       then 'OK' else 'ARRÊT' end,'requis par Express'
 union all
 select 'C rôle d''écriture','commentaire install_walkin_group_v4',
  case when (select oid from group4) is null then 'ARRÊT'
       when has_function_privilege('resto_service_writer',(select oid from group4),'execute') then 'OK'
       when obj_description((select oid from group4),'pg_proc') is null then 'OK' else 'ARRÊT' end,
  coalesce(obj_description((select oid from group4),'pg_proc'),'aucun (droit interne traçable)')
 union all
 select 'C rôle d''écriture','anon sur install_walkin_group_v4',
  case when (select oid from group4) is not null and has_function_privilege('anon',(select oid from group4),'execute') then 'ARRÊT' else 'OK' end,
  'doit être refusé'
 union all
 select 'C rôle d''écriture','create public/private',
  case when has_schema_privilege('resto_service_writer','public','create') or has_schema_privilege('resto_service_writer','private','create')
       then 'ARRÊT' else 'OK' end,'doit être refusé'
 union all
 select 'D objets du lot',a.sig,
  case when coalesce(to_regclass(a.sig)::text,to_regprocedure(a.sig)::text) is null then 'OK' else 'INFO' end,
  case when coalesce(to_regclass(a.sig)::text,to_regprocedure(a.sig)::text) is null then 'absent (attendu)' else 'déjà présent : réapplication idempotente' end
  from absent a
 union all
 select 'E migrations','supabase_migrations.schema_migrations','INFO',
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
