-- Requires capacity-v1.PROPOSAL.sql and the RM-015 hotel catalog.
-- Existing RPC identities, ACLs and validation stay in place.
begin;
set local lock_timeout = '3s';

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
   if current_setting('restomanager.rm_release05_capacity',true) is distinct from 'on' then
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
   if current_setting('restomanager.rm_release05_capacity', true) = 'on' then
    perform private.rm_release05_confirm_capacity_v1(private.staff_restaurant(),d.booking,d.ids,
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
 if b.id is null and current_setting('restomanager.rm_release05_capacity', true) = 'on' then
  begin
   perform private.rm_release05_confirm_capacity_v1(r.restaurant_id,r.id,ids,'revisable');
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
