-- Requires capacity-v1.PROPOSAL.sql and the RM-015 hotel catalog.
-- Existing RPC identities, ACLs and validation stay in place.
begin;
set local lock_timeout = '3s';

-- The deployment owner designates one DEV QA venue through the private catalog.
-- The empty catalog is the default. Neither staff nor the public gateway can write it.
create table private.rm_release05_qa_control (
  singleton boolean primary key default true check (singleton),
  restaurant_id uuid not null references public.restaurants(id),
  enabled boolean not null default false
);
alter table private.rm_release05_qa_control enable row level security;
revoke all on private.rm_release05_qa_control from public,anon,authenticated,service_role,
  resto_service_writer,rm015_public_writer;
create trigger rm_release05_qa_signal after insert or update of enabled or delete
on private.rm_release05_qa_control for each row execute function private.signal_restaurant_change();

create function private.rm_release05_qa_enabled_v1(p_restaurant uuid) returns boolean
language sql stable security definer set search_path = ''
as $qa$
  select exists (
    select 1 from private.rm_release05_qa_control c
    where c.enabled and c.restaurant_id=p_restaurant and p_restaurant=private.staff_restaurant()
  )
$qa$;
revoke all on function private.rm_release05_qa_enabled_v1(uuid)
  from public,anon,authenticated,service_role;
grant execute on function private.rm_release05_qa_enabled_v1(uuid)
  to resto_service_writer,rm015_public_writer;

-- The original foundation keeps its internal switch. Only lift it around the
-- authorized invocation and keep the normal RLS context of the channel writer.
create function private.rm_release05_confirm_qa_v1(
  p_restaurant uuid,p_reservation uuid,p_tables uuid[],p_kind text
) returns void language plpgsql security invoker set search_path = ''
as $confirm$
declare
  previous text := current_setting('restomanager.rm_release05_capacity',true);
begin
  if not private.rm_release05_qa_enabled_v1(p_restaurant) then
    raise exception 'Confirmation de capacité indisponible.' using errcode='55000',detail='CAPACITY_DISABLED';
  end if;
  perform set_config('restomanager.rm_release05_capacity','on',true);
  perform private.rm_release05_confirm_capacity_v1(p_restaurant,p_reservation,p_tables,p_kind);
  perform set_config('restomanager.rm_release05_capacity',coalesce(previous,''),true);
end
$confirm$;
revoke all on function private.rm_release05_confirm_qa_v1(uuid,uuid,uuid[],text)
  from public,anon,authenticated,service_role;
grant execute on function private.rm_release05_confirm_qa_v1(uuid,uuid,uuid[],text)
  to resto_service_writer,rm015_public_writer;

grant select, insert on private.rm_release05_capacity_commitments
  to resto_service_writer, rm015_public_writer;
create policy rm_release05_channel_scope on private.rm_release05_capacity_commitments
  to resto_service_writer, rm015_public_writer
  using (exists (
    select 1 from public.reservations r where r.id = reservation_id
      and r.restaurant_id = (select private.staff_restaurant())
  ))
  with check (exists (
    select 1 from public.reservations r where r.id = reservation_id
      and r.restaurant_id = (select private.staff_restaurant())
  ));
grant execute on function private.rm_release05_confirm_capacity_v1(uuid,uuid,uuid[],text)
  to resto_service_writer, rm015_public_writer;

do $patch$
declare
  target regprocedure;
  original text;
  anchor text;
  hook text;
begin
  target := 'public.booking_draft_v3(uuid,text,timestamptz,timestamptz,integer,uuid[],text,text,text)'::regprocedure;
  original := pg_get_functiondef(target);
  anchor := $action$elsif p_action='confirm' then$action$;
  hook := $promise$elsif p_action in ('confirm','confirm_promised') then
  /* RM_RELEASE05_PROMISE_BEGIN */
  if p_action='confirm_promised' then
   if staff_role is distinct from 'fb_admin' then
    raise exception 'Promesse réservée au Restaurant.' using errcode='42501',detail='FORBIDDEN';
   end if;
   if not private.rm_release05_qa_enabled_v1(private.staff_restaurant()) then
    raise exception 'Promesse de table indisponible.' using errcode='55000',detail='CAPACITY_DISABLED';
   end if;
   if p_tables is null or d.ids is null or cardinality(p_tables)<>cardinality(d.ids)
     or not (p_tables @> d.ids)
     or (d.booking is not null and not exists (
       select 1 from private.rm_release05_capacity_commitments c where c.reservation_id=d.booking and c.kind='promised'
     )) then
    raise exception 'Les tables maintenues ont changé.' using errcode='40001',detail='CAPACITY_STALE';
   end if;
  end if;
  /* RM_RELEASE05_PROMISE_END */$promise$;
  if cardinality(string_to_array(original,anchor)) <> 2 then
    raise exception 'RM-RELEASE-05: action de confirmation Restaurant/Réception inattendue.';
  end if;
  original := replace(original,anchor,hook);

  anchor := 'update private.booking_drafts_v3 set booking=d.booking where key=p_key and staff=auth.uid();';
  hook := $staff$/* RM_RELEASE05_CHANNELS_BEGIN */
   if private.rm_release05_qa_enabled_v1(private.staff_restaurant()) then
    perform private.rm_release05_confirm_qa_v1(private.staff_restaurant(),d.booking,d.ids,
     case when p_action='confirm_promised' then 'promised' else 'revisable' end);
   end if;
   /* RM_RELEASE05_CHANNELS_END */
   $staff$;
  if cardinality(string_to_array(original,anchor)) <> 2 then
    raise exception 'RM-RELEASE-05: point de confirmation Restaurant/Réception inattendu.';
  end if;
  execute replace(original,anchor,hook||anchor);

  target := 'private.rm015_commit(uuid,jsonb)'::regprocedure;
  original := pg_get_functiondef(target);
  anchor := 'update private.rm015_requests set reservation_id=r.id,';
  hook := $web$/* RM_RELEASE05_CHANNELS_BEGIN */
 if b.id is null and private.rm_release05_qa_enabled_v1(r.restaurant_id) then
  begin
   perform private.rm_release05_confirm_qa_v1(r.restaurant_id,r.id,ids,'revisable');
  exception when exclusion_violation then
   raise exception 'Créneau indisponible' using errcode='RM015',detail='FULL';
  end;
 end if;
 /* RM_RELEASE05_CHANNELS_END */
 $web$;
  if cardinality(string_to_array(original,anchor)) <> 2 then
    raise exception 'RM-RELEASE-05: point de confirmation Web/Hôtel inattendu.';
  end if;
  execute replace(original,anchor,hook||anchor);
end
$patch$;
commit;
