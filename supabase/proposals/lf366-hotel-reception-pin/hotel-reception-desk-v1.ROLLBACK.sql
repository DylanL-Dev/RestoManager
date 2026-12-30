-- Désarmement du suivi uniquement. Profils et historique conservés.
begin;
revoke execute on function hotel_reception_private.desk_read_v1(bytea,bytea,text)
  from public,anon,authenticated,service_role,rm_hotel_reception_gateway;
update hotel_reception_private.desk_venues set enabled=false where enabled;
commit;
