-- PROPOSITION de purge de l'audit des réservations au PIN. Jamais planifiée ni exécutée par ce lot.
-- Les durées sont une décision du propriétaire et de son responsable du traitement : aucune valeur
-- par défaut. Dans la même session, avant ce fichier :
--   set lf366.purge_venue = '<uuid>';
--   set lf366.purge_digests_before = '<date ISO>';  -- empreintes de demande effacées
--   set lf366.purge_rows_before = '<date ISO>';     -- lignes d'audit supprimées
-- Plancher technique de 48 h : une réponse perdue doit rester vérifiable.
-- Anti-rejeu : reçus et tickets partent ensemble. Une clé sans ticket est toujours refusée, et un ticket
-- n'est accepté que 5 minutes : purger ne rend donc jamais une ancienne clé utilisable.
-- La réservation elle-même, ses alertes et le journal Réception suivent leurs propres règles.
begin;
do $purge$
declare
  venue uuid := nullif(current_setting('lf366.purge_venue',true),'')::uuid;
  digests timestamptz := nullif(current_setting('lf366.purge_digests_before',true),'')::timestamptz;
  removed timestamptz := nullif(current_setting('lf366.purge_rows_before',true),'')::timestamptz;
  a integer; b integer; c integer;
begin
  if venue is null or digests is null or removed is null then raise exception 'LF366: établissement et dates de purge à préciser'; end if;
  if greatest(digests,removed)>clock_timestamp()-interval '48 hours' or removed>digests then
    raise exception 'LF366: dates de purge refusées';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('hotel-reception-pin-v1:'||venue::text,0));
  perform pg_advisory_xact_lock(hashtextextended('restaurant-mutation-v1:'||venue::text,0));
  delete from hotel_reception_private.booking_operations where restaurant_id=venue and created_at<removed;
  get diagnostics a = row_count;
  -- Un reçu n'est jamais plus ancien que son ticket : tout reçu supprimé perd aussi le sien.
  delete from hotel_reception_private.booking_tickets t where t.restaurant_id=venue and t.issued_at<removed
    and not exists (select 1 from hotel_reception_private.booking_operations o
      where (o.restaurant_id,o.operation_key)=(t.restaurant_id,t.operation_key));
  get diagnostics c = row_count;
  update hotel_reception_private.booking_operations set request_digest=null
    where restaurant_id=venue and created_at<digests and request_digest is not null;
  get diagnostics b = row_count;
  raise notice 'LF366 purge : % ligne(s) supprimée(s), % empreinte(s) effacée(s), % ticket(s) supprimé(s)',a,b,c;
end $purge$;
commit;
