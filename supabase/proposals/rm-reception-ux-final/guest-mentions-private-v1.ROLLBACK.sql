-- RM-RECEPTION-UX-FINAL — repli de guest-mentions-private-v1 (PROPOSITION, NON APPLIQUÉE).
-- Retire uniquement les objets ajoutés ; aucune réservation n'est touchée.
begin;
set local lock_timeout = '3s';
drop function if exists public.guest_mentions_write_v1(uuid, integer, jsonb);
drop function if exists public.guest_mentions_read_v1(uuid[]);
drop function if exists private.rm_guest_mentions_actor_v1();
drop table if exists private.rm_guest_mentions_v1;
commit;
