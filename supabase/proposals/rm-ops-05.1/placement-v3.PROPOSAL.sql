-- RM-OPS-05.1 DEV candidate, after B3 and RM-OPS-04.
begin;
set local lock_timeout='3s';
set local statement_timeout='60s';

do $prerequisites$
begin
 if to_regprocedure('private.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text)') is null
 or to_regprocedure('public.apply_smart_placement_v4(uuid,jsonb,boolean,boolean)') is null
 or to_regprocedure('private.express_seat_v2(text,uuid,text,uuid,uuid[],jsonb)') is null
 or strpos(pg_get_functiondef('public.service_sync_state_v1()'::regprocedure),'express_installed')=0
 or coalesce(strpos(pg_get_functiondef(to_regprocedure('public.apply_smart_placement_v3(uuid,jsonb)')),
   'private.lock_restaurant_mutation_v1()'),0)=0
 or (select rolsuper or rolbypassrls from pg_roles where rolname='resto_service_writer') is distinct from false then
  raise exception 'B3 et RM-OPS-04 doivent être actifs avant RM-OPS-05.1.';
 end if;
end
$prerequisites$;

create table if not exists private.express_placement_confirmation (
 restaurant_id uuid not null,
 actor_id uuid not null,
 token uuid not null default gen_random_uuid(),
 request jsonb not null,
 conflicting_reservation uuid not null,
 expires_at timestamptz not null,
 primary key (restaurant_id,actor_id)
);
alter table private.express_placement_confirmation enable row level security;
alter table private.express_placement_confirmation force row level security;
revoke all on private.express_placement_confirmation from public,anon,authenticated,service_role,resto_service_writer;
grant select,insert,update,delete on private.express_placement_confirmation to resto_service_writer;
drop policy if exists own_placement_confirmation on private.express_placement_confirmation;
create policy own_placement_confirmation on private.express_placement_confirmation to resto_service_writer
 using (restaurant_id=private.staff_restaurant() and actor_id=auth.uid() and private.current_staff_role()='fb_admin')
 with check (restaurant_id=private.staff_restaurant() and actor_id=auth.uid() and private.current_staff_role()='fb_admin');

create or replace function private.express_placement_v3(
 p_revision text,p_mode text,p_target uuid,p_tables uuid[],p_changes jsonb,
 p_allow_room_change boolean,p_walkin jsonb,p_confirmation uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 venue uuid:=private.lock_express_service_v1(p_revision);
 stamp timestamptz:=clock_timestamp();
 within_service tstzrange;
 target public.reservations%rowtype;
 move_count integer;
 reachable integer;
 booking_root uuid;
 live_revision text;
 receipt jsonb;
 challenge jsonb;
 conflict_id uuid;
 expected_conflict uuid;
 token uuid;
 guests integer;
 room text;
 client_type text;
 client_name text;
 draft jsonb;
begin
 if p_mode is null or p_mode not in ('seat','reassign','walk-in') or p_allow_room_change is null
 or jsonb_typeof(p_changes) is distinct from 'array' or p_tables is null
 or cardinality(p_tables) not between 1 and 4 or array_position(p_tables,null) is not null
 or cardinality(p_tables)<>(select count(distinct t) from unnest(p_tables) t) then
  raise exception 'Placement invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 move_count:=jsonb_array_length(p_changes);
 if move_count>8 or (p_mode='walk-in' and move_count not between 1 and 7)
 or (p_mode='reassign' and move_count<1)
 or (p_mode<>'walk-in' and (p_target is null or p_walkin is not null or p_confirmation is not null))
 or (p_mode='walk-in' and (p_target is not null or jsonb_typeof(p_walkin) is distinct from 'object')) then
  raise exception 'Réaffectation invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 if p_mode<>'walk-in' then
  select * into target from public.reservations where restaurant_id=venue and id=p_target for update;
  if not found then raise exception 'Réservation indisponible.' using errcode='42501',detail='FORBIDDEN'; end if;
  if target.walkin_type is not null or target.status not in ('reserved','confirmed','late','arrived')
   or (p_mode='reassign' and target.status='arrived') then
   raise exception 'Le statut de cette réservation a changé.' using errcode='40001',detail='STALE_VERSION';
  end if;
  if abs(extract(epoch from (target.starts_at-stamp)))>21600 then
   raise exception 'Réservation hors du service.' using errcode='22023',detail='OUTSIDE_SERVICE';
  end if;
  if move_count=0 then
   perform private.express_check_tables_v2(venue,p_tables,target.party_size,
    private.rm_ops_seat_span(target.starts_at,target.ends_at,stamp),stamp,target.id);
   if array(select t from unnest(p_tables) t order by t) is distinct from
     array(select a.table_id from public.reservation_tables a where a.restaurant_id=venue and a.reservation_id=p_target order by a.table_id) then
    raise exception 'L’attribution a changé.' using errcode='40001',detail='STALE_VERSION';
   end if;
   update public.reservations set status='seated',seated_at=stamp,updated_at=stamp where restaurant_id=venue and id=p_target;
   insert into public.placement_events(restaurant_id,reservation_id,actor_id,action,to_tables)
    values(venue,p_target,auth.uid(),'seat',p_tables);
   return jsonb_build_object('seated_at',stamp);
  end if;
  if cardinality(p_tables)<>1 or (p_changes->0->>'id') is distinct from p_target::text
   or (p_changes->0->>'to_table') is distinct from p_tables[1]::text then
   raise exception 'Cible de permutation invalide.' using errcode='22023',detail='INVALID_INPUT';
  end if;
  within_service:=case when p_mode='seat' then private.rm_ops_seat_span(target.starts_at,target.ends_at,stamp)
   else tstzrange(target.starts_at,target.ends_at,'[)') end;
 else
  select tstzrange(stamp,stamp+make_interval(mins=>duration),'[)') into strict within_service
   from public.restaurant_hours where id=1 and restaurant_id=venue for share;
  guests:=(p_walkin->>'guests')::integer;
  room:=nullif(lower(btrim(p_walkin->>'room')),'');
  client_type:=p_walkin->>'type';
  client_name:=nullif(btrim(p_walkin->>'name'),'');
  if guests is null or guests not between 1 and 40 or client_type is null or client_type not in ('hotel','exterieur')
   or not coalesce(private.restaurant_service_open_at_v1(venue,stamp),false) then
   raise exception 'Passage invalide ou service fermé.' using errcode='22023',detail='INVALID_INPUT';
  end if;
  draft:=jsonb_build_array(p_revision,p_tables,p_changes,p_allow_room_change,guests,client_type,room,client_name);
  if p_confirmation is not null then
   select c.conflicting_reservation into expected_conflict from private.express_placement_confirmation c
    where c.restaurant_id=venue and c.actor_id=auth.uid() and c.token=p_confirmation
      and c.request=draft and c.expires_at>stamp;
   if not found then raise exception 'Confirmation expirée ou dossier modifié.' using errcode='40001',detail='STALE_VERSION'; end if;
  end if;
 end if;

 -- Every move must still describe its actual origin, status and version.
 -- Only records reached by overlapping the target or another reached move qualify.
 with recursive plan as (
  select j.*,case when j.id=p_target then within_service else tstzrange(r.starts_at,r.ends_at,'[)') end as span
  from jsonb_to_recordset(p_changes) j(id uuid,from_table uuid,to_table uuid,expected_status text,expected_version uuid)
  join public.reservations r on r.id=j.id and r.restaurant_id=venue and r.status=j.expected_status
   and r.edit_version=j.expected_version and r.walkin_type is null
   and (r.status in ('reserved','confirmed','late') or (p_mode='seat' and j.id=p_target and r.status='arrived'))
  join public.reservation_tables a on a.restaurant_id=venue and a.reservation_id=r.id and a.table_id=j.from_table
  join public.restaurant_tables origin on origin.id=j.from_table and origin.restaurant_id=venue
  join public.restaurant_tables dest on dest.id=j.to_table and dest.restaurant_id=venue
  where (p_allow_room_change or origin.room_id=dest.room_id)
   and (p_mode<>'walk-in' or j.to_table<>all(p_tables))
 ), connected(id) as (
  select id from plan where id=p_target or (p_mode='walk-in' and from_table=any(p_tables) and span&&within_service)
  union
  select child.id from connected c join plan parent on parent.id=c.id
   join plan child on child.from_table=parent.to_table and child.span&&parent.span
 )
 select count(*),(array_agg(c.id order by c.id))[1] into reachable,booking_root from connected c;
 if reachable<>move_count then
  raise exception 'Plan périmé, non confirmé ou indépendant de la cible.' using errcode='40001',detail='STALE_VERSION';
 end if;
 if p_mode<>'walk-in' then
  return public.apply_smart_placement_v4(p_target,p_changes,p_mode='seat',p_allow_room_change);
 end if;

 -- A duplicate hotel room needs the existing distinct-occupant confirmation.
 -- The savepoint rolls back tentative moves and the underlying receipt before
 -- issuing a receipt specifically bound to this plan and this actor.
 begin
  perform public.apply_smart_placement_v4(booking_root,p_changes,false,p_allow_room_change);
  live_revision:=private.rm012_sync_api()->>'revision';
  receipt:=private.express_named_walkin_v1(live_revision,p_tables,guests,client_type,room,null,client_name);
  if receipt->>'status'='room_conflict' then
   conflict_id:=(receipt->>'reservation_id')::uuid;
   if p_confirmation is null then raise exception 'RM_OPS_05_1_OCCUPANT' using errcode='P0551'; end if;
   if conflict_id is distinct from expected_conflict then
    raise exception 'Le dossier de la chambre a changé.' using errcode='40001',detail='STALE_VERSION';
   end if;
   receipt:=private.express_named_walkin_v1(live_revision,p_tables,guests,client_type,room,(receipt->>'token')::uuid,client_name);
  elsif p_confirmation is not null then
   raise exception 'Le conflit de chambre a changé.' using errcode='40001',detail='STALE_VERSION';
  end if;
 exception when sqlstate 'P0551' then
  challenge:=jsonb_build_object('status','room_conflict','reservation_id',conflict_id,'revision',p_revision);
 end;
 if challenge is not null then
  insert into private.express_placement_confirmation as c(restaurant_id,actor_id,request,conflicting_reservation,expires_at)
   values(venue,auth.uid(),draft,conflict_id,clock_timestamp()+interval '60 seconds')
   on conflict(restaurant_id,actor_id) do update set token=gen_random_uuid(),request=excluded.request,
    conflicting_reservation=excluded.conflicting_reservation,expires_at=excluded.expires_at
   returning c.token into token;
  return challenge||jsonb_build_object('token',token);
 end if;
 delete from private.express_placement_confirmation where restaurant_id=venue and actor_id=auth.uid();
 return receipt;
end $$;

do $ownership$
declare had_create boolean:=has_schema_privilege('resto_service_writer','private','CREATE');
begin
 if not had_create then grant create on schema private to resto_service_writer; end if;
 alter function private.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid) owner to resto_service_writer;
 if not had_create then revoke create on schema private from resto_service_writer; end if;
end
$ownership$;

create or replace function public.express_placement_v3(
 p_revision text,p_mode text,p_target uuid,p_tables uuid[],p_changes jsonb,
 p_allow_room_change boolean,p_walkin jsonb,p_confirmation uuid
) returns jsonb language sql security invoker set search_path='' as $$
 select private.express_placement_v3($1,$2,$3,$4,$5,$6,$7,$8);
$$;
revoke all on function private.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid),
 public.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function private.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid),
 public.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid) to authenticated;

create or replace function public.service_sync_state_v1()
returns jsonb language sql security invoker set search_path='' as $$
 select jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(state,'{capabilities,quick_release}','1'::jsonb),
  '{capabilities,express_service}','1'::jsonb),'{capabilities,express_service_v2}','1'::jsonb),
  '{capabilities,express_installed}','1'::jsonb),'{capabilities,express_operations}','1'::jsonb)
 from (select private.rm012_sync_api() as state) snapshot;
$$;
notify pgrst,'reload schema';
commit;
