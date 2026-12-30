-- Désarmement des réservations au PIN. La consultation (#447) continue de fonctionner.
-- Réservations, audit, reçus et droits personnels sont conservés ; le rôle d'écriture reste
-- sans connexion et n'est plus atteignable.
begin;
revoke execute on function hotel_reception_private.desk_booking_v1(bytea,bytea,text,uuid,jsonb),
  hotel_reception_private.booking_rights_v1(uuid,uuid,uuid,text[])
  from public,anon,authenticated,service_role,rm_hotel_reception_gateway;
update hotel_reception_private.booking_venues set enabled=false where enabled;
commit;
