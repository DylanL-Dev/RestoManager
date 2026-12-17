-- Run before channels-v1.ROLLBACK.sql. Keep all existing service rows and events.
begin;
set local lock_timeout = '3s';
lock table private.rm_release05_qa_control in share row exclusive mode nowait;
lock table private.rm_release05_capacity_commitments in share row exclusive mode nowait;
do $$
begin
  if exists(select 1 from private.rm_release05_qa_control where enabled) then
    raise exception 'Désactivez d’abord le laboratoire QA avant la désinstallation.';
  end if;
  if exists(select 1 from private.rm_release05_capacity_commitments where kind='promised') then
    raise exception 'Conservez les protections SQL et utilisez le repli par désactivation du garde-fou.';
  end if;
end $$;
do $unpatch$
declare
  definition text := pg_get_functiondef('private.rm012_sync_api()'::regprocedure);
begin
  if cardinality(string_to_array(definition,'/* RM_RELEASE05_SYNC_BEGIN */')) <> 2
    or cardinality(string_to_array(definition,'/* RM_RELEASE05_SYNC_END */')) <> 2 then
    raise exception 'RM-RELEASE-05: marqueurs de repli de synchronisation inattendus.';
  end if;
  execute split_part(definition,'/* RM_RELEASE05_SYNC_BEGIN */',1)
      ||ltrim(split_part(definition,'/* RM_RELEASE05_SYNC_END */',2), E' \t\n\r');
end
$unpatch$;
drop trigger rm_release05_guard_install on public.reservations;
drop function private.rm_release05_guard_install_v1();
drop trigger rm_release05_keep_promise on public.reservation_tables;
drop function private.rm_release05_keep_promise_v1();
drop function public.rm_release05_install_v1(text,uuid,uuid,uuid[]);
drop function private.rm_release05_same_service_v1(uuid,timestamptz,timestamptz,timestamptz);
notify pgrst,'reload schema';
commit;
