begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

do $preflight$
begin
 if to_regprocedure('private.express_walkin_v2(text,uuid[],integer,text,text,uuid)') is null
 or to_regprocedure('private.express_check_tables_v2(uuid,uuid[],integer,tstzrange,timestamptz,uuid)') is null
 or to_regprocedure('public.quick_release_v1(uuid,uuid,uuid[],boolean)') is null
 or to_regprocedure('private.lock_express_service_v1(text)') is null
 or (select rolbypassrls or rolsuper from pg_roles where rolname='resto_service_writer') is distinct from false then
  raise exception 'Contrat B3 ou rôle interne incompatible.';
 end if;
end
$preflight$;

alter table private.express_occupant_confirmation add column if not exists ops04_name text, add column if not exists ops04_named_token uuid;
create table if not exists private.express_installed_confirmation (
 restaurant_id uuid not null,
 actor_id uuid not null,
 token uuid not null,
 draft jsonb not null,
 expires_at timestamptz not null,
 primary key (restaurant_id, actor_id)
);
alter table private.express_installed_confirmation enable row level security;
alter table private.express_installed_confirmation force row level security;
revoke all on private.express_installed_confirmation from public,anon,authenticated,service_role;
grant select,insert,update,delete on private.express_installed_confirmation to resto_service_writer;
drop policy if exists express_installed_own_confirmation on private.express_installed_confirmation;
create policy express_installed_own_confirmation on private.express_installed_confirmation to resto_service_writer
 using (restaurant_id=private.staff_restaurant() and actor_id=auth.uid() and private.current_staff_role()='fb_admin')
 with check (restaurant_id=private.staff_restaurant() and actor_id=auth.uid() and private.current_staff_role()='fb_admin');

create or replace function private.express_named_walkin_v1(
 p_revision text,p_tables uuid[],p_guests integer,p_type text,p_room text,p_confirmation uuid,p_name text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 venue uuid:=private.lock_express_service_v1(p_revision);
 guest text:=nullif(btrim(p_name),'');
 result jsonb;
begin
 if length(guest)>120 then
  raise exception 'Nom trop long.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 if p_confirmation is not null and not exists (
  select 1 from private.express_occupant_confirmation c
  where c.restaurant_id=venue and c.actor_id=auth.uid() and c.token=p_confirmation and c.ops04_named_token=c.token and c.ops04_name=coalesce(guest,'')
 ) then
  raise exception 'Le nom ou la confirmation a changé.' using errcode='40001',detail='STALE_VERSION';
 end if;
 result:=private.express_walkin_v2(p_revision,p_tables,p_guests,p_type,p_room,p_confirmation);
 if result->>'status'='room_conflict' then
  update private.express_occupant_confirmation set ops04_name=coalesce(guest,''),ops04_named_token=token
   where restaurant_id=venue and actor_id=auth.uid() and token=(result->>'token')::uuid;
 elsif guest is not null then
  update public.reservations set guest_name=guest,updated_at=clock_timestamp()
   where restaurant_id=venue and id=(result->>'reservation_id')::uuid;
 end if;
 return result;
end $$;

create or replace function private.express_edit_installed_v1(
 p_revision text,p_id uuid,p_version uuid,p_name text,p_room text,p_type text,p_guests integer,
 p_destination uuid[],p_confirmation uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 venue uuid:=private.lock_express_service_v1(p_revision);
 target public.reservations%rowtype;
 hours public.restaurant_hours%rowtype;
 stamp timestamptz:=clock_timestamp();
 local_now timestamp:=stamp at time zone 'Europe/Paris';
 local_start timestamp;
 shifts jsonb;
 guest text:=nullif(btrim(p_name),'');
 room_key text:=nullif(lower(btrim(p_room)),'');
 old_room text;
 assigned uuid[];
 destination uuid[];
 table_key uuid;
 duration interval;
 conflicts integer;
 conflicting_id uuid;
 conflict_request jsonb;
 receipt uuid;
 moved boolean;
begin
 if length(guest)>120 or p_type is null or p_type not in ('hotel','exterieur')
 or p_guests is null or p_guests not between 1 and 40
 or (room_key is not null and (p_type<>'hotel' or room_key !~ '^[0-9]{1,6}[a-z]?$')) then
  raise exception 'Identité ou nombre de couverts invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 select * into target from public.reservations where restaurant_id=venue and id=p_id for update;
 if not found then raise exception 'Dossier indisponible.' using errcode='42501',detail='FORBIDDEN'; end if;
 if target.status<>'seated' or p_version is null or target.edit_version is distinct from p_version then
  raise exception 'Le dossier a changé.' using errcode='40001',detail='STALE_VERSION';
 end if;
 local_start:=target.starts_at at time zone 'Europe/Paris';
 select * into strict hours from public.restaurant_hours where restaurant_id=venue and id=1 for share;
 shifts:=case when hours.weekly_schedule is not null then
  hours.weekly_schedule->(array['monday','tuesday','wednesday','thursday','friday','saturday','sunday'])[extract(isodow from local_now)::int]
 else jsonb_build_object(
  'lunch',jsonb_build_object('enabled',hours.lunch_enabled and not (
   (extract(isodow from local_now)=6 and hours.saturday_lunch_closed) or
   (extract(isodow from local_now)=7 and hours.sunday_lunch_closed)),
   'start',hours.lunch_start,'end',hours.lunch_end),
  'dinner',jsonb_build_object('enabled',hours.dinner_enabled,'start',hours.dinner_start,'end',hours.dinner_end)) end;
 if local_start::date<>local_now::date or not exists(
  select 1 from jsonb_each(shifts) as shift(name,spec)
  where name in ('lunch','dinner') and (spec->>'enabled')::boolean
   and local_start::time between (spec->>'start')::time and (spec->>'end')::time
   and local_now::time between (spec->>'start')::time and (spec->>'end')::time
 ) then
  raise exception 'Dossier hors du service actuel.' using errcode='22023',detail='OUTSIDE_SERVICE';
 end if;

 select array_agg(a.table_id order by a.table_id) into assigned from public.reservation_tables a
  where a.restaurant_id=venue and a.reservation_id=p_id;
 destination:=case when p_destination is null then assigned else array(select t from unnest(p_destination) t order by t) end;
 moved:=destination is distinct from assigned;
 for table_key in select distinct t from unnest(assigned||destination) t where t is not null order by t loop
  perform pg_advisory_xact_lock(hashtextextended(table_key::text,0));
 end loop;
 duration:=target.ends_at-target.starts_at;
 perform private.express_check_tables_v2(venue,destination,p_guests,
  case when moved then tstzrange(stamp,greatest(stamp+interval '1 minute',coalesce(target.seated_at,target.starts_at)+duration),'[)')
       else 'empty'::tstzrange end,stamp,p_id);

 old_room:=nullif(lower(btrim(target.hotel_room)),'');
 if room_key is not null and room_key is distinct from old_room then
  perform pg_advisory_xact_lock(hashtextextended('hotel-room:'||venue::text||':'||room_key,0));
  select count(*),(array_agg(r.id))[1] into conflicts,conflicting_id
   from public.reservations r where r.restaurant_id=venue and r.id<>p_id and lower(btrim(r.hotel_room))=room_key
   and (r.status='seated' or (r.status in ('reserved','confirmed','late','arrived')
    and r.starts_at<greatest(target.ends_at,coalesce(target.seated_at,target.starts_at)+duration,stamp+interval '1 minute')
    and r.ends_at>least(target.starts_at,stamp)));
  if conflicts>1 then
   raise exception 'Deux occupants sont déjà enregistrés.' using errcode='23P01',detail='ROOM_LIMIT';
  end if;
 end if;
 if conflicts=1 then
  conflict_request:=jsonb_build_array(p_revision,p_id,p_version,guest,room_key,p_type,p_guests,destination,conflicting_id,
   (stamp at time zone 'Europe/Paris')::date);
  if p_confirmation is null then
   insert into private.express_installed_confirmation as c(restaurant_id,actor_id,token,draft,expires_at)
    values(venue,auth.uid(),gen_random_uuid(),conflict_request,clock_timestamp()+interval '60 seconds')
    on conflict(restaurant_id,actor_id) do update set token=excluded.token,draft=excluded.draft,expires_at=excluded.expires_at
    returning c.token into receipt;
   return jsonb_build_object('status','room_conflict','token',receipt,'reservation_id',conflicting_id,'revision',p_revision);
  end if;
  delete from private.express_installed_confirmation where restaurant_id=venue and actor_id=auth.uid()
   and token=p_confirmation and draft=conflict_request and expires_at>clock_timestamp();
  if not found then
   raise exception 'La confirmation a changé ou expiré.' using errcode='40001',detail='STALE_VERSION';
  end if;
 elsif p_confirmation is not null then
  raise exception 'Le conflit de chambre a changé.' using errcode='40001',detail='STALE_VERSION';
 end if;

 update public.reservations set guest_name=coalesce(guest,'Client de passage'),hotel_room=room_key,party_size=p_guests,
  walkin_type=case when target.walkin_type is not null then p_type end,
  notes=case when target.walkin_type is not null then target.notes
   else concat_ws(E'\n',nullif(regexp_replace(coalesce(target.notes,''),'(?n)^[ \t]*\[RESTOMANAGER:(HOTEL|EXTERIEUR)\][ \t\r]*$\n?','','g'),''),
    case when p_type='hotel' then '[RESTOMANAGER:HOTEL]' else '[RESTOMANAGER:EXTERIEUR]' end) end,
  updated_at=stamp
  where id=p_id and restaurant_id=venue;
 if moved then
  delete from public.reservation_tables where reservation_id=p_id and restaurant_id=venue;
  insert into public.reservation_tables(reservation_id,table_id,restaurant_id)
   select p_id,t,venue from unnest(destination) t;
 end if;
 insert into public.placement_events(restaurant_id,reservation_id,actor_id,action,from_tables,to_tables,details)
  values(venue,p_id,auth.uid(),case when moved then 'move_seated' else 'reassign' end,assigned,destination,
   jsonb_build_object('installed_edit',true,'name_changed',target.guest_name is distinct from coalesce(guest,'Client de passage'),
    'room_changed',old_room is distinct from room_key,'guests_before',target.party_size,'guests_after',p_guests,
    'second_occupant',p_confirmation is not null));
 return jsonb_build_object('status','updated','reservation_id',p_id);
end $$;

do $ownership$
declare had_create boolean:=has_schema_privilege('resto_service_writer','private','CREATE');
begin
 if not had_create then grant create on schema private to resto_service_writer; end if;
 alter function private.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text) owner to resto_service_writer;
 alter function private.express_edit_installed_v1(text,uuid,uuid,text,text,text,integer,uuid[],uuid) owner to resto_service_writer;
 if not had_create then revoke create on schema private from resto_service_writer; end if;
end
$ownership$;

create or replace function public.express_named_walkin_v1(
 p_revision text,p_tables uuid[],p_guests integer,p_type text,p_room text,p_confirmation uuid,p_name text
) returns jsonb language sql security invoker set search_path='' as $$
 select private.express_named_walkin_v1($1,$2,$3,$4,$5,$6,$7);
$$;
create or replace function public.express_edit_installed_v1(
 p_revision text,p_id uuid,p_version uuid,p_name text,p_room text,p_type text,p_guests integer,
 p_destination uuid[],p_confirmation uuid
) returns jsonb language sql security invoker set search_path='' as $$
 select private.express_edit_installed_v1($1,$2,$3,$4,$5,$6,$7,$8,$9);
$$;
revoke all on function public.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text),
 private.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text),
 public.express_edit_installed_v1(text,uuid,uuid,text,text,text,integer,uuid[],uuid),
 private.express_edit_installed_v1(text,uuid,uuid,text,text,text,integer,uuid[],uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text),
 private.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text),
 public.express_edit_installed_v1(text,uuid,uuid,text,text,text,integer,uuid[],uuid),
 private.express_edit_installed_v1(text,uuid,uuid,text,text,text,integer,uuid[],uuid)
 to authenticated;

create or replace function public.service_sync_state_v1()
returns jsonb language sql security invoker set search_path='' as $$
 select jsonb_set(jsonb_set(jsonb_set(jsonb_set(state,'{capabilities,quick_release}','1'::jsonb),
  '{capabilities,express_service}','1'::jsonb),'{capabilities,express_service_v2}','1'::jsonb),
  '{capabilities,express_installed}','1'::jsonb)
 from (select private.rm012_sync_api() as state) snapshot;
$$;
notify pgrst,'reload schema';
commit;
