-- Recette et autorisation distinctes ; ce grant ne crée aucun établissement activé.
begin;
grant execute on function hotel_reception_private.desk_read_v1(bytea,bytea,text) to rm_hotel_reception_gateway;
commit;
