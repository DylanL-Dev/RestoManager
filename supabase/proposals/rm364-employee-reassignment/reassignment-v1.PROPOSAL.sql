-- DEV only. Apply after #349 capacity commitments and #355 employee service.
begin;

do $preflight$
begin
  if to_regclass('private.rm_release05_capacity_commitments') is null
    or to_regprocedure('employee_isolation_private.act(bytea,bytea,text,uuid,uuid)') is null
    or to_regprocedure('private.express_check_tables_v2(uuid,uuid[],integer,tstzrange,timestamptz,uuid)') is null then
    raise exception 'RM364 requiert les contrats DEV #349 et #355.';
  end if;
end
$preflight$;

alter table employee_isolation_private.employee_actions
  drop constraint employee_actions_action_check,
  add constraint employee_actions_action_check check (action in ('accompany','install','release','reassign'));

create function employee_isolation_private.reassignment(
  p_post bytea,p_token bytea,p_reservation uuid,p_version uuid,p_destination uuid
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  denied constant jsonb := '{"ok":false,"code":"denied"}';
  conflict constant jsonb := '{"ok":false,"code":"conflict"}';
  post record;
  scope record;
  reservation record;
  candidate record;
  placement_span tstzrange;
  stamp timestamptz;
  choices jsonb := '[]'::jsonb;
begin
  if p_version is null or p_reservation is null then return denied; end if;
  select * into post from employee_isolation_private.eligible_post(p_post);
  if not found then return denied; end if;
  perform pg_advisory_xact_lock(hashtextextended('restaurant-mutation-v1:'||post.restaurant_id::text,0));
  perform 1 from employee_isolation_private.employee_module where restaurant_id=post.restaurant_id for share;
  perform 1 from employee_isolation_private.employee_post_identities where auth_user=post.auth_user for update;
  perform 1 from employee_isolation_private.employee_sessions where token_hash=p_token and auth_user=post.auth_user for update;
  if not found then return denied; end if;
  -- RM364 est une action de rang. L’Accueil conserve le périmètre établissement
  -- de ses autres actions (#367), mais ne dispose pas d’un rang Serveur pour celle-ci.
  perform 1 from employee_isolation_private.employee_profiles
    where id=(select employee_id from employee_isolation_private.employee_sessions where token_hash=p_token)
      and role='server' for share;
  if not found then return denied; end if;
  select * into scope from employee_isolation_private.work_scope(p_post,p_token,clock_timestamp());
  if not found or scope.section is null then return denied; end if;
  perform 1 from public.restaurant_hours where id=1 and restaurant_id=scope.restaurant_id for share;
  perform 1 from public.live_floor_service_ranks where restaurant_id=scope.restaurant_id
    and service_day=scope.service_day and service_key=scope.service_key for share;
  perform 1 from public.reservations where id=p_reservation and restaurant_id=scope.restaurant_id for update;
  if not found then return denied; end if;

  stamp := clock_timestamp();
  select * into scope from employee_isolation_private.work_scope(p_post,p_token,stamp);
  if not found or scope.section is null then return denied; end if;
  select * into reservation from employee_isolation_private.scoped_reservations(
    scope.restaurant_id,scope.starts_at,scope.ends_at,scope.section) where id=p_reservation;
  if not found then return denied; end if;
  if reservation.version is distinct from p_version then return conflict; end if;
  if reservation.status not in ('reserved','confirmed','late','arrived') or reservation.seated_at is not null
    or reservation.walkin_type is not null or cardinality(reservation.table_ids)<>1 then return denied; end if;
  if not employee_isolation_private.can_accompany_at(p_post,p_token,p_reservation,stamp) or not exists(
    select 1 from employee_isolation_private.employee_claims
    where reservation_id=p_reservation and token_hash=p_token and expires_at>stamp
  ) then return denied; end if;
  if exists(select 1 from private.rm_release05_capacity_commitments
    where reservation_id=p_reservation and kind='promised') then return conflict; end if;

  -- Protect both the reserved interval and placement now, using existing service rules.
  placement_span := range_merge(tstzrange(reservation.starts_at,reservation.ends_at,'[)'),
    private.rm_ops_seat_span(reservation.starts_at,reservation.ends_at,stamp));
  if p_destination is not null then
    if p_destination=reservation.table_ids[1] or not exists(
      select 1 from employee_isolation_private.scoped_tables(scope.restaurant_id,scope.section) where id=p_destination
    ) then return denied; end if;
    perform private.express_check_tables_v2(scope.restaurant_id,array[p_destination],reservation.party_size,
      placement_span,stamp,p_reservation);
    update public.reservation_tables set table_id=p_destination
      where reservation_id=p_reservation and restaurant_id=scope.restaurant_id and table_id=reservation.table_ids[1];
    if not found then return conflict; end if;
    -- reservation_tables triggers invalidate edit_version and signal the shared service.
    insert into employee_isolation_private.employee_actions(restaurant_id,employee_id,post_id,reservation_id,action)
      values(scope.restaurant_id,scope.employee_id,post.auth_user,p_reservation,'reassign');
    return '{"ok":true}';
  end if;

  for candidate in select id,label,room_name from employee_isolation_private.scoped_tables(scope.restaurant_id,scope.section)
    where id<>reservation.table_ids[1] and seats>=reservation.party_size order by id
  loop
    begin
      perform private.express_check_tables_v2(scope.restaurant_id,array[candidate.id],reservation.party_size,
        placement_span,stamp,p_reservation);
      choices := choices || jsonb_build_array(jsonb_build_object('id',candidate.id,'label',candidate.label,'room',candidate.room_name));
      exit when jsonb_array_length(choices)>=20;
    exception when exclusion_violation or invalid_parameter_value then
      null;
    end;
  end loop;
  return jsonb_build_object('ok',true,'choices',choices);
exception
  when exclusion_violation or serialization_failure or check_violation or invalid_parameter_value or unique_violation
    then return conflict;
  when insufficient_privilege then return denied;
end $$;

revoke all on function employee_isolation_private.reassignment(bytea,bytea,uuid,uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function employee_isolation_private.reassignment(bytea,bytea,uuid,uuid,uuid)
  to rm_employee_isolation_service;
commit;
