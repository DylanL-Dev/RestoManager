-- RM-RECEPTION-370-SERVER — repli de reception-gateway-v1.PROPOSAL.sql (NON APPLIQUÉ).
-- Retire uniquement les objets ajoutés. Aucune réservation, maintien ni alerte existante n'est
-- touché : les réservations créées par la Réception restent dans public.reservations.
-- Le journal privé et les seules alertes manuelles ajoutées par cette proposition sont retirés.
begin;
drop trigger if exists rm_reception_journal_v1 on public.reservations;
drop function if exists public.reception_manage_booking_v1(uuid,uuid,text,text,text,integer,timestamptz,text);
alter table public.reservation_change_alerts drop constraint reservation_change_alerts_event_type_check;
delete from public.reservation_change_alerts where event_type='reception_request';
alter table public.reservation_change_alerts add constraint reservation_change_alerts_event_type_check
 check (event_type in ('modified','cancelled'));
drop function if exists public.reception_mark_notifications_read_v1(uuid[]);
drop function if exists public.reception_notifications_v1();
drop function if exists public.reception_confirm_booking_v1(uuid,text,text,integer,timestamptz,integer,text);
drop function if exists public.reception_availability_v1(integer,text,timestamptz[],integer);
drop function if exists public.reception_reservations_v1(date,integer);
drop function if exists private.rm_reception_journal_v1();
drop table if exists private.rm_reception_events_v1;
drop function if exists private.rm_reception_notes_v1(text);
drop function if exists private.rm_reception_state_v1(text,text,text);
drop function if exists private.rm_reception_actor_v1();
commit;
