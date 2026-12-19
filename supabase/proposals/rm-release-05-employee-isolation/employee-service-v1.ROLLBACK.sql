-- DEV protégé uniquement, après fermeture du gateway côté hébergement.
-- Conserve profils, affectations, postes, historique et écritures de service.
begin;
update employee_isolation_private.employee_module set enabled=false where enabled;
update employee_isolation_private.employee_sessions set revoked_at=clock_timestamp() where revoked_at is null;
delete from employee_isolation_private.employee_claims;
update employee_isolation_private.employee_post_identities
  set revoked_at=clock_timestamp(),pair_hash=null,pair_expires_at=null where pair_hash is not null;
revoke execute on all functions in schema employee_isolation_private from rm_employee_isolation_service;
revoke usage on schema employee_isolation_private from rm_employee_isolation_service;
commit;
