-- Only the isolated proposal objects are removed. A rollback must not undo a booking.
begin;
set local lock_timeout = '3s';
lock table private.rm_release05_capacity_commitments in access exclusive mode nowait;
do $guard$
begin
  if to_regclass('private.rm_release05_qa_control') is not null
    or to_regprocedure('public.rm_release05_install_v1(text,uuid,uuid,uuid[])') is not null then
    raise exception 'Retirez d’abord les propositions d’installation et de canaux.';
  end if;
  if exists(select 1 from private.rm_release05_capacity_commitments where kind='promised') then
    raise exception 'Conservez le registre des promesses et utilisez le repli fonctionnel.';
  end if;
end
$guard$;
drop function private.rm_release05_confirm_capacity_v1(uuid, uuid, uuid[], text);
drop table private.rm_release05_capacity_commitments;
commit;
