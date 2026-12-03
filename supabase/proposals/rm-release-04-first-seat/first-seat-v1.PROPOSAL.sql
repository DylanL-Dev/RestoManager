-- RM-RELEASE-04 DEV. Apply only after RM-OPS-05.1 and separate authorization.
begin;
set local lock_timeout='3s';
set local statement_timeout='60s';

do $prerequisites$
begin
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.service_sync_state_v1()')
  and md5(prosrc) in ('e40689a84c4a4eaac9bbc5ce5eca8226','356a908756294000aefbd10f5bc57eb0'))
 or to_regprocedure('private.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid)') is null
 or to_regprocedure('private.lock_express_service_v1(text)') is null
 or to_regprocedure('private.express_check_tables_v2(uuid,uuid[],integer,tstzrange,timestamptz,uuid)') is null
 or to_regprocedure('private.rm_ops_seat_span(timestamptz,timestamptz,timestamptz)') is null
 or (select rolsuper or rolbypassrls from pg_roles where rolname='resto_service_writer') is distinct from false then
  raise exception 'Prérequis de la première affectation non conformes. Vérifiez le préflight DEV.';
 end if;
end
$prerequisites$;

create or replace function private.express_first_seat_v1(
 p_revision text,p_reservation_id uuid,p_expected_status text,p_version uuid,p_table uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 venue uuid:=private.lock_express_service_v1(p_revision);
 target public.reservations%rowtype;
 stamp timestamptz:=clock_timestamp();
begin
 select * into target from public.reservations
 where restaurant_id=venue and id=p_reservation_id for update;
 if not found then
  raise exception 'Réservation indisponible.' using errcode='42501',detail='FORBIDDEN';
 end if;
 if target.edit_version is distinct from p_version or target.status is distinct from p_expected_status
 or target.status not in ('reserved','confirmed','late','arrived') or target.walkin_type is not null
 or exists(select 1 from public.reservation_tables a where a.restaurant_id=venue and a.reservation_id=target.id) then
  raise exception 'Le statut ou l’attribution de cette réservation a changé.' using errcode='40001',detail='STALE_VERSION';
 end if;
 if abs(extract(epoch from (target.starts_at-stamp)))>21600 then
  raise exception 'Réservation hors du service.' using errcode='22023',detail='OUTSIDE_SERVICE';
 end if;
 perform private.express_check_tables_v2(venue,array[p_table],target.party_size,
  private.rm_ops_seat_span(target.starts_at,target.ends_at,stamp),stamp,target.id);

 insert into public.reservation_tables(restaurant_id,reservation_id,table_id) values(venue,target.id,p_table);
 update public.reservations set status='seated',seated_at=stamp,updated_at=stamp
 where restaurant_id=venue and id=target.id;
 insert into public.placement_events(restaurant_id,reservation_id,actor_id,action,to_tables,details)
 values(venue,target.id,auth.uid(),'seat',array[p_table],jsonb_build_object('first_assignment',true));
 return jsonb_build_object('seated_at',stamp);
end $$;

do $ownership$
declare had_create boolean:=has_schema_privilege('resto_service_writer','private','CREATE');
begin
 if not had_create then grant create on schema private to resto_service_writer; end if;
 alter function private.express_first_seat_v1(text,uuid,text,uuid,uuid) owner to resto_service_writer;
 if not had_create then revoke create on schema private from resto_service_writer; end if;
end
$ownership$;

create or replace function public.express_first_seat_v1(
 p_revision text,p_reservation_id uuid,p_expected_status text,p_version uuid,p_table uuid
) returns jsonb language sql security invoker set search_path='' as $$
 select private.express_first_seat_v1($1,$2,$3,$4,$5);
$$;
revoke all on function private.express_first_seat_v1(text,uuid,text,uuid,uuid),
 public.express_first_seat_v1(text,uuid,text,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function private.express_first_seat_v1(text,uuid,text,uuid,uuid),
 public.express_first_seat_v1(text,uuid,text,uuid,uuid) to authenticated;

create or replace function public.service_sync_state_v1()
returns jsonb language sql security invoker set search_path='' as $$
 select jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(state,'{capabilities,quick_release}','1'::jsonb),
  '{capabilities,express_service}','1'::jsonb),'{capabilities,express_service_v2}','1'::jsonb),
  '{capabilities,express_installed}','1'::jsonb),'{capabilities,express_operations}','1'::jsonb),
  '{capabilities,express_first_seat}','1'::jsonb)
 from (select private.rm012_sync_api() as state) snapshot;
$$;
notify pgrst,'reload schema';
commit;
