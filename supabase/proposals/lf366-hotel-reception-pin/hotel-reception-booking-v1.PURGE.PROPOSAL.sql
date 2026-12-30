-- PROPOSITION de purge de l'audit des réservations au PIN. Jamais planifiée ni exécutée par ce lot.
-- Les durées sont une décision du propriétaire et de son responsable du traitement : aucune valeur
-- par défaut. Dans la même session, avant ce fichier :
--   set lf366.purge_venue = '<uuid>';
--   set lf366.purge_digests_before = '<date ISO>';  -- empreintes de demande effacées
--   set lf366.purge_rows_before = '<date ISO>';     -- lignes d'audit supprimées
-- Plancher technique de 48 h : une réponse perdue doit rester vérifiable.
-- La réservation elle-même, ses alertes et le journal Réception suivent leurs propres règles.
begin;
do $purge$
declare
  venue uuid := nullif(current_setting('lf366.purge_venue',true),'')::uuid;
  digests timestamptz := nullif(current_setting('lf366.purge_digests_before',true),'')::timestamptz;
  removed timestamptz := nullif(current_setting('lf366.purge_rows_before',true),'')::timestamptz;
  a integer; b integer;
begin
  if venue is null or digests is null or removed is null then raise exception 'LF366: établissement et dates de purge à préciser'; end if;
  if greatest(digests,removed)>clock_timestamp()-interval '48 hours' or removed>digests then
    raise exception 'LF366: dates de purge refusées';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('hotel-reception-pin-v1:'||venue::text,0));
  delete from hotel_reception_private.booking_operations where restaurant_id=venue and created_at<removed;
  get diagnostics a = row_count;
  update hotel_reception_private.booking_operations set request_digest=null
    where restaurant_id=venue and created_at<digests and request_digest is not null;
  get diagnostics b = row_count;
  raise notice 'LF366 purge : % ligne(s) supprimée(s), % empreinte(s) effacée(s)',a,b;
end $purge$;
commit;
