-- #405. Isolated rollback of shared-claims-v2.PROPOSAL.sql.
-- Withdraw the manager contract and drain live claims before removing the guard.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
lock table public.reservations, public.reservation_tables,
  employee_isolation_private.employee_claims in share row exclusive mode;

-- Abort as one transaction if another change took over a definition or if a
-- valid proof would be revoked by rollback. No PIN claim is discarded.
do $restore$
declare saved employee_isolation_private.lf405_original_functions;
begin
  if current_user <> 'postgres'
    or (select count(*) from employee_isolation_private.lf405_original_functions) <> 3
    or exists (select from employee_isolation_private.lf405_context)
    or exists (select from employee_isolation_private.employee_claims c
      cross join lateral employee_isolation_private.lf405_live_claim(c.reservation_id,clock_timestamp()) live) then
    raise exception 'LF405: rollback blocked by a live claim, context or incomplete restore metadata';
  end if;
  for saved in select * from employee_isolation_private.lf405_original_functions loop
    if not exists (select from pg_proc p where p.oid = to_regprocedure(saved.signature) and p.oid = saved.function_oid
      and p.proowner = saved.owner_oid and p.proacl is not distinct from saved.acl
      and p.proconfig is not distinct from saved.config and p.prosecdef = saved.security_definer
      and pg_get_functiondef(p.oid) = saved.installed_definition) then
      raise exception 'LF405: refusing rollback over a changed definition (%)',saved.signature;
    end if;
    execute saved.original_definition;
  end loop;
end $restore$;

delete from employee_isolation_private.employee_claims where staff_actor is not null;
drop trigger lf405_signal_claim on employee_isolation_private.employee_claims;
drop trigger lf405_cleanup on public.reservations;
drop trigger lf405_assignment_guard on public.reservation_tables;
drop trigger lf405_seat_guard on public.reservations;
drop function public.express_claim_install_v1(text,uuid,uuid,text,text,text,uuid[],jsonb,boolean),
  public.express_claims_v2(text,jsonb), public.express_claim_v2(text,uuid,uuid,text,text);
drop function employee_isolation_private.lf405_open_context(uuid,uuid,text,employee_isolation_private.employee_claims),
  employee_isolation_private.lf405_close_context(uuid),
  employee_isolation_private.lf405_assert_transition(uuid,uuid,text),
  employee_isolation_private.lf405_live_claim(uuid,timestamptz),
  employee_isolation_private.lf405_staff_active(uuid,uuid,uuid,timestamptz),
  employee_isolation_private.lf405_staff_session(uuid,timestamptz,boolean),
  employee_isolation_private.lf405_staff_in_service(uuid,timestamptz,timestamptz),
  employee_isolation_private.lf405_proof_hash(text),
  employee_isolation_private.lf405_seat_guard(), employee_isolation_private.lf405_assignment_guard(),
  employee_isolation_private.lf405_cleanup(), employee_isolation_private.lf405_signal_claim();
drop table employee_isolation_private.lf405_context, employee_isolation_private.lf405_original_functions;
alter table employee_isolation_private.employee_claims
  drop constraint lf405_one_holder,
  alter column token_hash set not null,
  drop column staff_actor,
  drop column staff_session,
  drop column staff_proof_hash;
commit;
