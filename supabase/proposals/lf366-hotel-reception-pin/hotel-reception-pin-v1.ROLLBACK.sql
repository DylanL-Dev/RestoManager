-- Repli du lot isolé. Garder les profils, associations et preuves d'audit.
begin;
revoke execute on all functions in schema hotel_reception_private from public, anon, authenticated, service_role, rm_hotel_reception_gateway;
update hotel_reception_private.venues set enabled=false where enabled;
update hotel_reception_private.sessions set expires_at=least(expires_at,clock_timestamp()) where expires_at>clock_timestamp();
update hotel_reception_private.posts set pair_expires_at=least(pair_expires_at,clock_timestamp()) where pair_expires_at>clock_timestamp();
commit;
