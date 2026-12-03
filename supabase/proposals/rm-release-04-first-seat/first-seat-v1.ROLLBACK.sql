-- Restore the pre-migration snapshot contract without deleting business data.
begin;
set local lock_timeout='3s';
set local statement_timeout='60s';

do $prerequisites$
begin
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.service_sync_state_v1()')
  and md5(prosrc) in ('e40689a84c4a4eaac9bbc5ce5eca8226','356a908756294000aefbd10f5bc57eb0')) then
  raise exception 'L’instantané a changé depuis la première affectation. Arrêt du retour arrière.';
 end if;
end
$prerequisites$;

create or replace function public.service_sync_state_v1()
returns jsonb language sql security invoker set search_path='' as $$
 select jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(state,'{capabilities,quick_release}','1'::jsonb),
  '{capabilities,express_service}','1'::jsonb),'{capabilities,express_service_v2}','1'::jsonb),
  '{capabilities,express_installed}','1'::jsonb),'{capabilities,express_operations}','1'::jsonb)
 from (select private.rm012_sync_api() as state) snapshot;
$$;
drop function if exists public.express_first_seat_v1(text,uuid,text,uuid,uuid);
drop function if exists private.express_first_seat_v1(text,uuid,text,uuid,uuid);
notify pgrst,'reload schema';
commit;
