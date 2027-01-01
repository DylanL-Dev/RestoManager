-- Retrait complet de la carte du jour. Aucun DROP … CASCADE : une dépendance oubliée annule tout.
-- Si des données existent, donner d'abord l'empreinte de l'export correspondant :
--   set rm_menu.export_sha256='<ligne 2 de daily-menu-v1.EXPORT.sql>';
-- Horaires, clôtures, portail et réservations ne sont pas touchés.
begin;
set local search_path=pg_catalog;
set local lock_timeout='3s';
do $$ begin
  if current_user<>'postgres' or not (select rolbypassrls from pg_roles where rolname=current_user) then raise exception 'RM_MENU_ROLLBACK: exécutant inattendu'; end if;
  if to_regrole('rm_menu_owner') is null then raise exception 'RM_MENU_ROLLBACK: rien à retirer'; end if;
end $$;
grant rm_menu_owner,rm_menu_reader,rm_menu_writer,rm_menu_limiter to current_user with inherit true,set true;
revoke execute on function public.rm_menu_staff_v1(text,jsonb,uuid,uuid) from authenticated;
lock table private.rm_menu_dishes,private.rm_menu_plans,private.rm_menu_slots,private.rm_menu_overrides,private.rm_menu_generations,
  private.rm_menu_dish_states,private.rm_menu_previews,private.rm_menu_operations,private.rm_menu_audit,private.rm_menu_rate,private.rm_menu_rate_salt,private.rm_menu_retired in access exclusive mode;
do $$ declare e jsonb:=private.rm_menu_export_v1(); begin
  if exists (select 1 from jsonb_each_text(e->'counts') c where c.value<>'0') and encode(sha256(convert_to(e::text,'UTF8')),'hex') is distinct from current_setting('rm_menu.export_sha256',true) then
    raise exception 'RM_MENU_EXPORT_REQUIRED' using detail='Exporter, conserver le fichier, puis donner son empreinte.'; end if;
end $$;
drop function public.rm_menu_public_v1(text);
drop function public.rm_menu_rate_v1(text,integer);
drop function public.rm_menu_staff_v1(text,jsonb,uuid,uuid);
drop function private.rm_menu_run_v1(text,jsonb,uuid,uuid);
drop policy rm_menu_reader on public.restaurant_hours;
drop policy rm_menu_writer on public.restaurant_hours;
drop policy rm_menu_reader on public.service_closures;
drop policy rm_menu_writer on public.service_closures;
drop policy rm_menu_reader on private.rm015_settings;
drop policy rm_menu_writer on private.rm015_settings;
drop function private.rm_menu_export_v1();
drop function private.rm_menu_plan_v1(private.rm_menu_plans,boolean);
drop table private.rm_menu_rate;
drop table private.rm_menu_rate_salt;
drop table private.rm_menu_audit;
drop table private.rm_menu_operations;
drop table private.rm_menu_previews;
drop table private.rm_menu_dish_states;
drop table private.rm_menu_generations;
drop table private.rm_menu_overrides;
drop table private.rm_menu_slots;
drop table private.rm_menu_plans;
drop table private.rm_menu_dishes;
drop table private.rm_menu_retired;
drop function private.rm_menu_situation_v1(uuid,uuid,text,jsonb,timestamptz);
drop function private.rm_menu_bump_v1(uuid,date,text);
drop function private.rm_menu_items_v1(uuid,jsonb,integer,timestamptz);
drop function private.rm_menu_int_v1(jsonb,bigint);
drop function private.rm_menu_text_v1(jsonb,text);
drop function private.rm_menu_keys_v1(jsonb,text[]);
drop function private.rm_menu_active_v1(timestamptz,date,timestamptz);
drop function private.rm_menu_service_v1(uuid,date,text);
drop function private.rm_menu_bound_v1(date,text,integer);
drop function private.rm_menu_scope_v1(uuid,uuid,uuid,uuid);
drop function private.rm_menu_actor_v1();
drop function private.rm_menu_user_v1();
drop function private.rm_menu_fail_v1(text,jsonb);
drop function private.rm_menu_iso_v1(timestamptz);
drop function private.rm_menu_now_v1();
drop function private.rm_menu_guard_v1();
revoke select (restaurant_id,weekly_schedule,duration) on public.restaurant_hours from rm_menu_reader,rm_menu_writer;
revoke select (restaurant_id,service_date) on public.service_closures from rm_menu_reader,rm_menu_writer;
revoke select (restaurant_id,slug,enabled) on private.rm015_settings from rm_menu_reader,rm_menu_writer;
revoke execute on function private.staff_restaurant(),private.current_staff_role() from rm_menu_writer;
revoke usage on schema private from rm_menu_owner,rm_menu_reader,rm_menu_writer,rm_menu_limiter;
drop role rm_menu_runtime;
drop role rm_menu_limiter;
drop role rm_menu_writer;
drop role rm_menu_reader;
drop role rm_menu_owner;
commit;
