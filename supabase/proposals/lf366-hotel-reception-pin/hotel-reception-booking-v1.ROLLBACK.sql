-- Désarmement des réservations au PIN pour UN SEUL établissement. La consultation (#447) continue.
-- Dans la même session, avant ce fichier :
--   set lf366.rollback_venue = '<uuid de l''établissement autorisé>';
-- Échoue sans rien changer si l'établissement manque, est inconnu ou n'est pas dans l'état attendu
-- (activé). Les autres établissements, les droits SQL de la passerelle, les réservations, l'audit et
-- les droits personnels ne sont pas touchés. Coupure générale : bookingEnabled=false dans l'Edge.
begin;
set local lock_timeout='5s';
do $rollback$
declare
  venue uuid := nullif(current_setting('lf366.rollback_venue',true),'')::uuid;
  others text; changed integer;
begin
  if venue is null then raise exception 'LF366: établissement à désarmer non précisé'; end if;
  -- Attend la fin d'une écriture en cours dans cet établissement.
  perform pg_advisory_xact_lock(hashtextextended('hotel-reception-pin-v1:'||venue::text,0));
  select coalesce(string_agg(b.restaurant_id||':'||b.enabled,',' order by b.restaurant_id),'') into others
    from hotel_reception_private.booking_venues b where b.restaurant_id<>venue;
  update hotel_reception_private.booking_venues set enabled=false where restaurant_id=venue and enabled;
  get diagnostics changed = row_count;
  if changed<>1 then raise exception 'LF366: état inattendu, cet établissement n’est pas activé'; end if;
  if others is distinct from (select coalesce(string_agg(b.restaurant_id||':'||b.enabled,',' order by b.restaurant_id),'')
      from hotel_reception_private.booking_venues b where b.restaurant_id<>venue) then
    raise exception 'LF366: un autre établissement a changé pendant le repli, recommencer';
  end if;
end $rollback$;
commit;
