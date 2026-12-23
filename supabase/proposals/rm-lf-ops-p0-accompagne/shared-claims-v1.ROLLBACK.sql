-- LF-OPS-P0 (#404) — retour arrière de shared-claims-v1 (PROPOSITION NON APPLIQUÉE).
-- Retirer d’abord la capacité express_escort_hold si elle a été activée.
begin;
set local lock_timeout='3s';
drop function if exists public.express_claims_v1(text,uuid);
drop function if exists public.express_claim_v1(text,uuid,uuid,text,uuid);
drop function if exists private.express_claims_v1(text,uuid);
drop function if exists private.express_claim_v1(text,uuid,uuid,text,uuid);
drop trigger if exists reservation_claim_cleanup_v1 on public.reservations;
drop trigger if exists reservation_claim_guard_v1 on public.reservations;
drop trigger if exists employee_claims_revision_v1 on employee_isolation_private.employee_claims;
drop trigger if exists employee_claims_exclusive_v1 on employee_isolation_private.employee_claims;
drop function if exists employee_isolation_private.reservation_claim_cleanup_v1();
drop function if exists employee_isolation_private.reservation_claim_guard_v1();
drop function if exists employee_isolation_private.claims_revision_v1();
drop function if exists employee_isolation_private.claims_exclusive_v1();
drop function if exists employee_isolation_private.live_claim_v1(uuid,timestamptz);
-- Les prises en charge du Restaurant partagé sont éphémères (3 min) : on les supprime.
delete from employee_isolation_private.employee_claims where token_hash is null;
alter table employee_isolation_private.employee_claims
 drop constraint if exists employee_claims_one_holder,
 drop column if exists claimed_at,
 drop column if exists staff_device,
 drop column if exists staff_user,
 alter column token_hash set not null;
commit;
