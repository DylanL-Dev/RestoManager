-- Remove the two manager entry points; keep attempts, receipts and manager audit.
-- Roll back this layer before exterior-v1. No historical data is deleted.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
drop function employee_isolation_private.lf366_walkin_manager_read_v1(uuid,uuid),
 employee_isolation_private.lf366_walkin_manager_finish_v1(uuid,uuid,uuid,uuid,text);
drop function employee_isolation_private.lf366_walkin_manager_venue(uuid,uuid),
 employee_isolation_private.lf366_walkin_manager_receipt(employee_isolation_private.lf366_walkin_attempts);
drop index employee_isolation_private.lf366_walkin_pending_for_manager;
commit;
