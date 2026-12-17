-- Run before channels-v1.ROLLBACK.sql. Keep all existing service rows and events.
begin;
set local lock_timeout = '3s';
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
notify pgrst,'reload schema';
commit;
