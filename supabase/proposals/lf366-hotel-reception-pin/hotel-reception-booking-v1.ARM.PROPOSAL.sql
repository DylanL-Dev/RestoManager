-- Recette et autorisation distinctes. Ces droits d'exécution n'activent aucun établissement
-- (booking_venues) et n'attribuent aucun droit personnel (booking_rights).
begin;
grant execute on function hotel_reception_private.desk_booking_v1(bytea,bytea,text,uuid,jsonb),
  hotel_reception_private.booking_rights_v1(uuid,uuid,uuid,text[]) to rm_hotel_reception_gateway;
commit;
