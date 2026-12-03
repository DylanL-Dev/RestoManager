-- Deactivate RM-OPS-05.1 without unassigning any reservation or deleting audit events.
begin;
set local lock_timeout='3s';
set local statement_timeout='60s';
drop function if exists public.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid);
drop function if exists private.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid);
drop table if exists private.express_placement_confirmation;

create or replace function public.service_sync_state_v1()
returns jsonb language sql security invoker set search_path='' as $$
 select jsonb_set(jsonb_set(jsonb_set(jsonb_set(state,'{capabilities,quick_release}','1'::jsonb),
  '{capabilities,express_service}','1'::jsonb),'{capabilities,express_service_v2}','1'::jsonb),
  '{capabilities,express_installed}','1'::jsonb)
 from (select private.rm012_sync_api() as state) snapshot;
$$;
notify pgrst,'reload schema';
commit;
