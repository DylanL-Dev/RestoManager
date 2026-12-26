-- RM-RECEPTION-UX-FINAL — repli SÛR de guest-mentions-private-v1 (PROPOSITION, NON APPLIQUÉE).
-- Retire uniquement les points d'entrée (RPC) : plus aucune lecture ni écriture possible depuis
-- les postes. La table privée private.rm_guest_mentions_v1 et ses mentions sont CONSERVÉES
-- (aucun droit direct, RLS active, hors Realtime) pour qu'une ré-application les retrouve.
-- Aucune réservation n'est touchée. La purge définitive de la table est une opération distincte,
-- destructive, qui exige une autorisation écrite précise et n'est volontairement pas fournie ici.
begin;
set local lock_timeout = '3s';
drop function if exists public.guest_mentions_write_v1(uuid, integer, jsonb);
drop function if exists public.guest_mentions_read_v1(uuid[]);
drop function if exists private.rm_guest_mentions_actor_v1();
commit;
