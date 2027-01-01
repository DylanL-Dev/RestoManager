-- Export déterministe avant tout retrait. LECTURE : la transaction est toujours annulée.
-- Sortie : ligne 1, le JSON {schema, data, counts} à conserver (identifiants du personnel : fichier NON public) ;
-- ligne 2, l'empreinte SHA-256 du texte exact de la ligne 1. La conserver AILLEURS que le fichier : retrait et reprise
-- l'exigent, et une empreinte rangée avec les données ne prouverait rien.
begin isolation level repeatable read;
set local search_path=pg_catalog;
do $$ begin
  if current_user<>'postgres' or not (select rolbypassrls from pg_roles where rolname=current_user) then
    raise exception 'RM_MENU_EXPORT: sans contournement de la RLS, l’export serait vide'; end if;
end $$;
grant rm_menu_owner to current_user with inherit true;
select private.rm_menu_export_v1()::text;
select encode(sha256(convert_to(private.rm_menu_export_v1()::text,'UTF8')),'hex');
rollback;
