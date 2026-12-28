-- Run only after separately reviewing the retry risk of restoring the old codes.
-- Drain affected RPCs first and roll this back before the dependent #405 SQL.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '3s';
set local statement_timeout = '45s';
select pg_advisory_xact_lock(hashtextextended('lfops-deterministic-conflicts-v1', 0));
lock table private.lfops_conflict_backup_v1 in access exclusive mode;
do $restore$
declare saved private.lfops_conflict_backup_v1;
begin
  if not exists (select from private.lfops_conflict_backup_v1) then raise exception 'LF-OPS-P0: sauvegarde absente'; end if;
  for saved in select * from private.lfops_conflict_backup_v1 order by signature loop
    if to_regprocedure(saved.signature)::oid is distinct from saved.function_oid
      or pg_get_functiondef(saved.function_oid) is distinct from saved.installed_definition
      or (select to_jsonb(p)-'prosrc'-'prosqlbody' from pg_proc p where p.oid=saved.function_oid) is distinct from saved.original_metadata then
      raise exception 'LF-OPS-P0: dérive après installation (%)',saved.signature;
    end if;
    execute saved.original_definition;
    if pg_get_functiondef(saved.function_oid) is distinct from saved.original_definition
      or (select to_jsonb(p)-'prosrc'-'prosqlbody' from pg_proc p where p.oid=saved.function_oid) is distinct from saved.original_metadata then
      raise exception 'LF-OPS-P0: restauration non exacte (%)',saved.signature;
    end if;
  end loop;
end $restore$;
drop table private.lfops_conflict_backup_v1;
commit;
