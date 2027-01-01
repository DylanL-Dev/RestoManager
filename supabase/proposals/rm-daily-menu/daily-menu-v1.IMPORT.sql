-- Reprise d'un export dans des tables VIDES. Fichier psql (17) ; le contenu et l'empreinte passent en paramètres
-- liés : ni dans le texte SQL, ni dans un réglage. L'empreinte vient de la ligne 2 de l'export, conservée à part.
--   RM_MENU_EXPORT_FILE=/chemin/export.json psql … -v expected_sha256=<empreinte> -f daily-menu-v1.IMPORT.sql
-- Les révisions sont reprises telles quelles : une requête refusée avant le retrait le reste après.
\set ON_ERROR_STOP on
begin;
set local search_path=pg_catalog;
set local lock_timeout='3s';
set local log_parameter_max_length_on_error=0;
do $$ begin
  if current_user<>'postgres' or not (select rolbypassrls from pg_roles where rolname=current_user) then raise exception 'RM_MENU_IMPORT: exécutant inattendu'; end if;
  -- Contrôle AVANT l'envoi des données : le serveur ne doit pas écrire les paramètres dans son journal.
  if current_setting('log_parameter_max_length')<>'0' and (current_setting('log_statement')='all' or current_setting('log_min_duration_statement')<>'-1'
      or current_setting('log_min_duration_sample')<>'-1' or current_setting('log_transaction_sample_rate')::numeric>0)
    or coalesce(current_setting('auto_explain.log_min_duration',true),'-1')<>'-1' then
    raise exception 'RM_MENU_IMPORT: ce serveur journaliserait le contenu, reprise refusée'; end if;
end $$;
grant rm_menu_owner to current_user with inherit true,set false;
create function pg_temp.rm_menu_import(p_export text,p_sha256 text) returns text language plpgsql set search_path='' as $$
declare e jsonb; d jsonb; begin
  -- L'empreinte d'abord : un texte modifié n'est même pas lu comme JSON.
  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' or p_export is null or encode(sha256(convert_to(p_export,'UTF8')),'hex')<>p_sha256 then
    raise exception 'RM_MENU_IMPORT: empreinte différente'; end if;
  begin
    e:=p_export::jsonb; d:=e->'data';
    if e->'schema' is distinct from '1'::jsonb or exists (select 1 from jsonb_each_text(private.rm_menu_export_v1()->'counts') c where c.value<>'0') then
      raise exception 'REFUS'; end if;
    insert into private.rm_menu_retired select * from jsonb_populate_recordset(null::private.rm_menu_retired,d->'rm_menu_retired');
    insert into private.rm_menu_dishes select * from jsonb_populate_recordset(null::private.rm_menu_dishes,d->'rm_menu_dishes');
    insert into private.rm_menu_plans select * from jsonb_populate_recordset(null::private.rm_menu_plans,d->'rm_menu_plans');
    insert into private.rm_menu_slots select * from jsonb_populate_recordset(null::private.rm_menu_slots,d->'rm_menu_slots');
    insert into private.rm_menu_overrides select * from jsonb_populate_recordset(null::private.rm_menu_overrides,d->'rm_menu_overrides');
    insert into private.rm_menu_generations select * from jsonb_populate_recordset(null::private.rm_menu_generations,d->'rm_menu_generations');
    insert into private.rm_menu_dish_states select * from jsonb_populate_recordset(null::private.rm_menu_dish_states,d->'rm_menu_dish_states');
    insert into private.rm_menu_operations select * from jsonb_populate_recordset(null::private.rm_menu_operations,d->'rm_menu_operations');
    insert into private.rm_menu_audit overriding system value select * from jsonb_populate_recordset(null::private.rm_menu_audit,d->'rm_menu_audit');
    perform setval('private.rm_menu_audit_id_seq',coalesce((select max(id) from private.rm_menu_audit),0)+1,false);
    if private.rm_menu_export_v1()::text<>p_export then raise exception 'REFUS'; end if;   -- clé en trop, valeur transformée, table oubliée
  exception when others then
    -- Le message d'origine peut citer une ligne entière : seul son code sort.
    raise exception 'RM_MENU_IMPORT: contenu refusé (%), ou tables non vides',sqlstate;
  end;
  return 'RM_MENU_IMPORT: repris et vérifié';
end $$;
\set export `cat "$RM_MENU_EXPORT_FILE"`
select pg_temp.rm_menu_import($1,$2) \bind :export :expected_sha256 \g
drop function pg_temp.rm_menu_import(text,text);
revoke rm_menu_owner from current_user granted by current_user;
commit;
