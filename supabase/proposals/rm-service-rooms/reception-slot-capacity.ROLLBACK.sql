-- Only removes the aggregate read API; all reservations and room states remain.
begin;
set local lock_timeout='3s';
drop function public.rm384_reception_slot_capacity_v1(timestamptz[]);
commit;
