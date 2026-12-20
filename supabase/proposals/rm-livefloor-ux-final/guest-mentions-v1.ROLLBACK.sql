-- RM-LIVEFLOOR-UX-FINAL — retour arrière de la PROPOSITION guest-mentions-v1 (non appliquée).
-- Supprime la fonction puis la colonne : les mentions saisies entre-temps sont perdues
-- (aucune autre donnée n'est touchée). Exporter guest_mentions avant si nécessaire.
begin;
drop function if exists public.set_guest_mentions_v1(text, uuid, uuid, jsonb);
drop function if exists private.set_guest_mentions_v1(text, uuid, uuid, jsonb);
alter table public.reservations drop constraint if exists reservations_guest_mentions_shape;
alter table public.reservations drop column if exists guest_mentions;
commit;
