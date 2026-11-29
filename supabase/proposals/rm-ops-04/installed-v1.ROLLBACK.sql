begin;
set local lock_timeout = '3s';

drop function if exists public.express_edit_installed_v1(text,uuid,uuid,text,text,text,integer,uuid[],uuid);
drop function if exists private.express_edit_installed_v1(text,uuid,uuid,text,text,text,integer,uuid[],uuid);
drop function if exists public.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text);
drop function if exists private.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text);
drop table if exists private.express_installed_confirmation;
alter table private.express_occupant_confirmation drop column if exists ops04_name, drop column if exists ops04_named_token;

create or replace function public.service_sync_state_v1()
returns jsonb language sql security invoker set search_path='' as $$
 select jsonb_set(jsonb_set(jsonb_set(state,'{capabilities,quick_release}','1'::jsonb),
  '{capabilities,express_service}','1'::jsonb),'{capabilities,express_service_v2}','1'::jsonb)
 from (select private.rm012_sync_api() as state) snapshot;
$$;
notify pgrst,'reload schema';
commit;
