-- Retrait complet de la liste des noms. Rouvre l'accès direct open_session : un poste associé pourrait de
-- nouveau ouvrir tout profil dont il connaît la référence et le PIN. Refusé tant qu'un établissement est activé :
-- désarmer d'abord chacun avec hotel-reception-pin-v1.ROLLBACK.sql. Remettre ensuite l'Edge précédente.
begin;
set local search_path=pg_catalog;
set local lock_timeout='5s';
do $$ begin
  if current_user<>'postgres' or to_regnamespace('hotel_reception_roster_private') is null then
    raise exception 'LF366 poste: rien à retirer'; end if;
  lock table hotel_reception_private.venues in share mode;
  if exists (select 1 from hotel_reception_private.venues where enabled) then
    raise exception 'LF366 poste: un établissement est encore activé, rien n’est changé'; end if;
end $$;
drop function hotel_reception_roster_private.open_v1(bytea,uuid,bytea);
drop function hotel_reception_roster_private.roster_v1(bytea);
drop function hotel_reception_roster_private.post_profiles_v1(uuid,uuid,uuid,uuid[]);
drop table hotel_reception_roster_private.post_profiles;
drop schema hotel_reception_roster_private;
grant execute on function hotel_reception_private.open_session(bytea,uuid,bytea) to rm_hotel_reception_gateway;
commit;
