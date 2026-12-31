-- Recette et autorisation distinctes. Ces droits d'exécution n'activent aucun établissement
-- (booking_venues) et n'attribuent aucun droit personnel (booking_rights).
-- Refus si le catalogue diffère du contrat relu. L'activation d'un établissement refait ce contrôle.
begin;
do $$ declare issues text[] := hotel_reception_private.booking_contract_v1(); begin
  if cardinality(issues)>0 then raise exception 'LF366: armement refusé, catalogue divergent : %',array_to_string(issues,' ; '); end if;
end $$;
grant execute on function hotel_reception_private.desk_booking_v1(bytea,bytea,text,uuid,jsonb),
  hotel_reception_private.booking_rights_v1(uuid,uuid,uuid,text[]) to rm_hotel_reception_gateway;
commit;
