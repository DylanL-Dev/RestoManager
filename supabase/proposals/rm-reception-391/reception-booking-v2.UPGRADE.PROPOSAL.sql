-- DEV uniquement : transition réversible du contrat v2 déjà installé et désarmé dans private.
-- Ne jamais exposer le point de négociation v2 de l'ancienne interface.
begin;
do $guard$
begin
  if (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='private' and p.proname in ('reception_availability_v2','reception_confirm_booking_v2','reception_reservations_v2','reception_exterior_command_v1')
        and not has_function_privilege('authenticated',p.oid,'EXECUTE')
        and not has_function_privilege('anon',p.oid,'EXECUTE')
        and not has_function_privilege('service_role',p.oid,'EXECUTE'))<>4
    or exists(select from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname in ('reception_availability_v2','reception_confirm_booking_v2','reception_reservations_v2','reception_reservations_v3','reception_exterior_command_v1'))
    or to_regprocedure('private.reception_reservations_v3(date,integer)') is not null
  then raise exception 'État désarmé exact LF391 requis.'; end if;
end $guard$;
alter function private.reception_reservations_v2(date,integer) rename to reception_reservations_v3;
notify pgrst,'reload schema';
commit;
