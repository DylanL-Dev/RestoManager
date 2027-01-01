-- Conservation : efface l'historique du menu antérieur à une date. Fichier psql (17), non exécuté ; la durée reste à
-- décider par le propriétaire. Garde-fou : jamais moins de 90 jours.
--   psql … -v before=<AAAA-MM-JJ> -v expected_sha256=<ligne 2 d'un EXPORT fait juste avant> -f daily-menu-v1.RETENTION.sql
-- Les suggestions (réutilisables) sont gardées, ainsi que tout plat encore cité. Les révisions effacées concernent des
-- services qui ne peuvent plus revenir à l'écran (borne maximale : lendemain 02:59) : aucune ancienne requête ne se rouvre.
\set ON_ERROR_STOP on
begin;
set local search_path=pg_catalog;
set local lock_timeout='3s';
grant rm_menu_owner to current_user with inherit true,set false;
create function pg_temp.rm_menu_retention(p_before date,p_sha256 text) returns jsonb language plpgsql set search_path='' as $$
declare t text; n bigint; r jsonb:='{}'; begin
  if current_user<>'postgres' or not (select rolbypassrls from pg_catalog.pg_roles where rolname=current_user) then raise exception 'RM_MENU_RETENTION: exécutant inattendu'; end if;
  if p_before is null or p_before>(private.rm_menu_now_v1() at time zone 'Europe/Paris')::date-90 then raise exception 'RM_MENU_RETENTION: moins de 90 jours'; end if;
  lock table private.rm_menu_plans,private.rm_menu_slots,private.rm_menu_overrides,private.rm_menu_dish_states,private.rm_menu_generations,private.rm_menu_operations,
    private.rm_menu_audit,private.rm_menu_dishes in access exclusive mode;
  if encode(sha256(convert_to(private.rm_menu_export_v1()::text,'UTF8')),'hex') is distinct from p_sha256 then raise exception 'RM_MENU_EXPORT_REQUIRED'; end if;
  foreach t in array array['rm_menu_audit','rm_menu_dish_states','rm_menu_generations','rm_menu_dishes'] loop execute format('alter table private.%I disable trigger rm_menu_guard',t); end loop;
  foreach t in array array['rm_menu_slots','rm_menu_overrides','rm_menu_dish_states','rm_menu_generations'] loop
    execute format('delete from private.%I where service_date<$1',t) using p_before; get diagnostics n=row_count; r:=r||jsonb_build_object(t,n);
  end loop;
  delete from private.rm_menu_audit where created_at<(p_before::timestamp at time zone 'Europe/Paris'); get diagnostics n=row_count; r:=r||jsonb_build_object('rm_menu_audit',n);
  delete from private.rm_menu_dishes d where d.created_at<(p_before::timestamp at time zone 'Europe/Paris')
    and not exists (select 1 from private.rm_menu_plans p where p.restaurant_id=d.restaurant_id and (p.draft @> jsonb_build_array(jsonb_build_object('id',d.id)) or p.published @> jsonb_build_array(jsonb_build_object('id',d.id))))
    and not exists (select 1 from private.rm_menu_overrides o where o.restaurant_id=d.restaurant_id and o.items @> jsonb_build_array(jsonb_build_object('id',d.id)))
    and not exists (select 1 from private.rm_menu_dish_states z where (z.restaurant_id,z.dish_id)=(d.restaurant_id,d.id));
  get diagnostics n=row_count; r:=r||jsonb_build_object('rm_menu_dishes',n);
  foreach t in array array['rm_menu_audit','rm_menu_dish_states','rm_menu_generations','rm_menu_dishes'] loop execute format('alter table private.%I enable trigger rm_menu_guard',t); end loop;
  return r;
end $$;
select pg_temp.rm_menu_retention($1::date,$2) \bind :before :expected_sha256 \g
drop function pg_temp.rm_menu_retention(date,text);
revoke rm_menu_owner from current_user granted by current_user;
commit;
