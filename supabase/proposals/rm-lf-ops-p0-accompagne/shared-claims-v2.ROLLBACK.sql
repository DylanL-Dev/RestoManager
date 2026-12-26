-- #405. Isolated rollback of shared-claims-v2.PROPOSAL.sql.
-- Drain the enabled lab first. All claims, including OFF-tenant rows, are retained.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
lock table employee_isolation_private.lf405_lab, public.reservations, public.reservation_tables,
  employee_isolation_private.employee_claims in share row exclusive mode;

do $restore$
declare saved employee_isolation_private.lf405_original_functions;
begin
  if current_user <> 'postgres' or current_setting('transaction_isolation') <> 'read committed'
    or (select count(*) from employee_isolation_private.lf405_original_functions) <> 5
    or exists (select from employee_isolation_private.lf405_context)
    or exists (select from employee_isolation_private.employee_claims c
      join public.reservations r on r.id = c.reservation_id
      join employee_isolation_private.lf405_lab lab on lab.laboratory_id = r.restaurant_id and lab.enabled
      where c.expires_at > clock_timestamp()) then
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

drop trigger lf405_signal_claim on employee_isolation_private.employee_claims;
drop trigger lf405_cleanup on public.reservations;
drop trigger lf405_assignment_guard on public.reservation_tables;
drop trigger lf405_seat_guard on public.reservations;
drop function public.express_claims_v2(text);
drop function employee_isolation_private.lf405_set_lab(uuid,boolean),
  employee_isolation_private.lf405_enabled(uuid), employee_isolation_private.lf405_write_enabled(uuid),
  employee_isolation_private.lf405_booking_in_service(uuid,date,text,timestamptz),
  employee_isolation_private.lf405_bump_revision(uuid), employee_isolation_private.lf405_live_claim(uuid,timestamptz),
  employee_isolation_private.lf405_assert_transition(uuid,uuid,text),
  employee_isolation_private.lf405_seat_guard(), employee_isolation_private.lf405_assignment_guard(),
  employee_isolation_private.lf405_cleanup(), employee_isolation_private.lf405_signal_claim(),
  employee_isolation_private.lf405_open_context(uuid,uuid,text,bytea), employee_isolation_private.lf405_close_context(uuid);
drop table employee_isolation_private.lf405_context, employee_isolation_private.lf405_original_functions,
  employee_isolation_private.lf405_lab;
commit;
