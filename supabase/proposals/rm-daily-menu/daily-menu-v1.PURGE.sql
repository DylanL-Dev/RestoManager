-- Purge du menu d'UN établissement déjà supprimé. Fichier psql (17), non exécuté, à valider avant toute activation.
--   psql … -v restaurant=<uuid> -v expected_sha256=<ligne 2 d'un EXPORT fait juste avant> -f daily-menu-v1.PURGE.sql
-- L'identifiant est ensuite interdit au menu pour toujours. Refus si l'établissement existe encore.
-- Réservations, clients et horaires ne sont pas touchés.
\set ON_ERROR_STOP on
begin;
set local search_path=pg_catalog;
set local lock_timeout='3s';
grant rm_menu_owner to current_user with inherit true,set false;
create function pg_temp.rm_menu_purge(p_restaurant uuid,p_sha256 text) returns jsonb language plpgsql set search_path='' as $$
declare t text; n bigint; r jsonb:='{}'; begin
  if current_user<>'postgres' or not (select rolbypassrls from pg_catalog.pg_roles where rolname=current_user) then raise exception 'RM_MENU_PURGE: exécutant inattendu'; end if;
  if p_restaurant is null or exists (select 1 from public.restaurants x where x.id=p_restaurant) then raise exception 'RM_MENU_PURGE: établissement encore présent'; end if;
  perform pg_advisory_xact_lock(hashtextextended('rm-menu-v1:'||p_restaurant::text,0));
  lock table private.rm_menu_audit,private.rm_menu_dishes,private.rm_menu_dish_states,private.rm_menu_generations,private.rm_menu_plans in access exclusive mode;
  if encode(sha256(convert_to(private.rm_menu_export_v1()::text,'UTF8')),'hex') is distinct from p_sha256 then raise exception 'RM_MENU_EXPORT_REQUIRED'; end if;
  insert into private.rm_menu_retired values(p_restaurant,private.rm_menu_now_v1());
  foreach t in array array['rm_menu_previews','rm_menu_operations','rm_menu_audit','rm_menu_dish_states','rm_menu_generations','rm_menu_overrides','rm_menu_slots','rm_menu_plans','rm_menu_dishes'] loop
    if t in ('rm_menu_audit','rm_menu_dish_states','rm_menu_generations','rm_menu_plans','rm_menu_dishes') then execute format('alter table private.%I disable trigger rm_menu_guard',t); end if;
    execute format('delete from private.%I where restaurant_id=$1',t) using p_restaurant; get diagnostics n=row_count; r:=r||jsonb_build_object(t,n);
  end loop;
  -- Les clés étrangères sont vérifiées avant de réarmer les protections.
  foreach t in array array['rm_menu_audit','rm_menu_dish_states','rm_menu_generations','rm_menu_plans','rm_menu_dishes'] loop execute format('alter table private.%I enable trigger rm_menu_guard',t); end loop;
  return r;
end $$;
select pg_temp.rm_menu_purge($1::uuid,$2) \bind :restaurant :expected_sha256 \g
drop function pg_temp.rm_menu_purge(uuid,text);
revoke rm_menu_owner from current_user granted by current_user;
commit;
