-- RM384 COMPLETE ROLLBACK — DEV only, authorized after recipe, DO NOT apply partial tranches.
-- One atomic transaction: any metadata drift, privilege error or restrictive/nonempty state aborts all changes.
begin;
set local lock_timeout='3s';
-- Tranche room-state-employee-projection.ROLLBACK.sql
-- Only removes additive projection after the existing snapshot raccord is rolled back.
set local lock_timeout='3s';
drop function private.rm384_employee_room_projection_v1(bytea,bytea,timestamptz);

-- Tranche reception-slot-capacity.ROLLBACK.sql
-- Only removes the aggregate read API; all reservations and room states remain.
set local lock_timeout='3s';
drop function public.rm384_reception_slot_capacity_v1(timestamptz[]);

-- Tranche room-state-routing.ROLLBACK.sql
-- RM384 rollback exact routing candidate; only within authorized full bundle.
set local lock_timeout='3s';
lock table private.rm384_room_states in share row exclusive mode;
-- Installing or removing the routing guard cannot silently reinterpret any closed/reserve service.
do $rm384_state$ begin
 if exists(select 1 from private.rm384_room_states where state <> 'open') then
  raise exception 'RM384 rollback refused: restrictive service state exists' using errcode='55000';
 end if;
end $rm384_state$;
create temp table rm384_route_preflight on commit drop as
 select v.sig,v.schema_name,v.owner_name,v.before_hash,v.after_hash,p.oid,p.proowner,p.proacl,p.prosecdef,p.proconfig, n.nspacl
 from (values
 ('private.acquire_table_hold(uuid,timestamp with time zone,timestamp with time zone)','private','resto_service_writer','1167ac09f0e5e2f3df161033fd91dcc0','863c4f6d61edbf21bd092b68a6856219'),
 ('private.acquire_table_hold_v2(uuid,timestamp with time zone,timestamp with time zone,uuid)','private','resto_service_writer','57850825fc15621c8de236ea7e17c803','6067850714ad34ecfbc839a4e1ddc853'),
 ('private.confirm_reservation(text,text,integer,timestamp with time zone,timestamp with time zone,uuid[],text)','private','resto_service_writer','69d714123eb04b4e76a0a4a9a00e3620','b578d10e07bcb49988c32192e37d5d46'),
 ('public.booking_draft_v3(uuid,text,timestamp with time zone,timestamp with time zone,integer,uuid[],text,text,text)','public','resto_service_writer','62fb7441e79b3c5dba85fd63800cb5bd','7393944162badd500a6c003daf9e5537'),
 ('private.update_reservation_v4(uuid,uuid,text,text,integer,timestamp with time zone,timestamp with time zone,uuid[],text)','private','resto_service_writer','b14d58f95630a030c77d12c11bd9d6d3','5950239496f4e8a4af87e60041d75c7a'),
 ('private.express_check_tables_v2(uuid,uuid[],integer,tstzrange,timestamp with time zone,uuid)','private','resto_service_writer','737bbabc2d8ca17ee171749c6e19daec','72b695022d58938c2fcb84b11c4d15c7'),
 ('public.apply_smart_placement_v3(uuid,jsonb)','public','postgres','d7d8d97f7ab8adce3ad3201098fec799','af6199a51def29c079abd87d53f96d11'),
 ('public.apply_smart_placement_v4(uuid,jsonb,boolean,boolean)','public','resto_service_writer','8108b15073320e85b2108f142d4c9e57','6caa5e9cfd57047e6ace67eb2bae79dc'),
 ('public.move_seated_party_v1(uuid,uuid,uuid)','public','resto_service_writer','af1b1dad43f051a878ace81e7def901f','3c3c872dc1f00353a5e1aaf33ef2cb6e'),
 ('public.seat_reservation_v1(uuid,text,uuid)','public','resto_service_writer','e5bb91ddf7062037abd18075fe9ae5af','e6b51a404a6108c2fc78f06a806de1da'),
 ('public.rm_release05_install_v1(text,uuid,uuid,uuid[])','public','resto_service_writer','5f1fa04d0ab93248de67a3623d598efc','d9e036f5c7add2537e2abc3ae2363034'),
 ('private.rm015_slot(uuid,date,text,time without time zone,integer,uuid)','private','rm015_public_writer','16176ccfe975180a5297a966e76cd888','695145da7420c7ecae901cad04f9c88d')
 ) as v(sig,schema_name,owner_name,before_hash,after_hash)
 left join pg_catalog.pg_proc p on p.oid=pg_catalog.to_regprocedure(v.sig)
 left join pg_catalog.pg_namespace n on n.oid=p.pronamespace;
do $rm384_preflight$ begin
 if exists(select 1 from pg_temp.rm384_route_preflight q where q.oid is null or pg_catalog.pg_get_userbyid(q.proowner) is distinct from q.owner_name or pg_catalog.md5(pg_catalog.pg_get_functiondef(q.oid)) is distinct from q.before_hash) then
  raise exception 'RM384 route owner, signature or definition drift' using errcode='55000';
 end if;
 if exists(select 1 from pg_temp.rm384_route_preflight q where not pg_catalog.has_schema_privilege(current_user,q.schema_name,'CREATE') or not pg_catalog.pg_has_role(current_user,q.proowner,'USAGE')) then
  raise exception 'RM384 migration executor lacks existing rights' using errcode='42501';
 end if;
end $rm384_preflight$;

CREATE OR REPLACE FUNCTION private.acquire_table_hold(p_table_id uuid, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_user uuid := auth.uid(); v_hold uuid; v_conflict boolean;
begin
 if v_user is null or (select private.current_staff_role()) not in ('reception','fb_admin') then
  raise exception 'Accès non autorisé' using errcode='42501',detail='FORBIDDEN';
 end if;
 if p_table_id is null or p_starts_at is null or p_ends_at is null
 or p_ends_at<=p_starts_at or p_ends_at-p_starts_at>interval '6 hours'
 or p_starts_at<now()-interval '5 minutes' then
  raise exception 'Créneau invalide' using errcode='22023',detail='INVALID_INPUT';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_table_id::text,0));
 if not exists(select 1 from public.restaurant_tables t where t.id=p_table_id and t.active
   and exists(select 1 from public.restaurant_rooms m where m.id=t.room_id and m.active)) then
  raise exception 'Table indisponible' using errcode='22023',detail='INVALID_INPUT';
 end if;
 select exists(
  select 1 from public.reservation_tables rt
  join public.reservations r on r.id=rt.reservation_id
  where rt.table_id=p_table_id and r.status in ('reserved','confirmed','late','arrived','seated')
  and r.starts_at<p_ends_at and r.ends_at>p_starts_at
 ) into v_conflict;
 if v_conflict then raise exception 'Table déjà réservée' using errcode='23P01',detail='TABLE_CONFLICT'; end if;
 select h.id into v_hold from public.table_holds h
 where h.table_id=p_table_id and h.expires_at>clock_timestamp()
 and h.starts_at<p_ends_at and h.ends_at>p_starts_at
 and h.held_by=v_user
 order by h.created_at desc limit 1;
 if exists(select 1 from public.table_holds h
 where h.table_id=p_table_id and h.expires_at>clock_timestamp()
 and h.starts_at<p_ends_at and h.ends_at>p_starts_at
 and h.held_by IS DISTINCT FROM v_user) then
  raise exception 'Table temporairement bloquée par un collègue' using errcode='23P01',detail='HOLD_CONFLICT';
 end if;
 if v_hold is not null then
  update public.table_holds set starts_at=p_starts_at,ends_at=p_ends_at,
  expires_at=clock_timestamp()+interval '3 minutes' where id=v_hold;
 else
  insert into public.table_holds(table_id,held_by,starts_at,ends_at,expires_at)
  values(p_table_id,v_user,p_starts_at,p_ends_at,clock_timestamp()+interval '3 minutes')
  returning id into v_hold;
 end if;
 return v_hold;
end $function$;

CREATE OR REPLACE FUNCTION private.acquire_table_hold_v2(p_table_id uuid, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone, p_owner_token uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid;
begin
 if auth.uid() is null or private.current_staff_role() not in ('reception','fb_admin') then raise exception 'Accès refusé' using errcode='42501'; end if;
 if p_owner_token is null then raise exception 'Jeton de session requis' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_table_id::text,0));
 if exists(select 1 from public.table_holds where table_id=p_table_id and expires_at>clock_timestamp()
 and starts_at<p_ends_at and ends_at>p_starts_at and (held_by is distinct from auth.uid() or owner_token is distinct from p_owner_token))
 then raise exception 'Table déjà bloquée par une autre session' using errcode='23P01'; end if;
 v_id:=private.acquire_table_hold(p_table_id,p_starts_at,p_ends_at);
 update public.table_holds set owner_token=p_owner_token where id=v_id and held_by=auth.uid();
 return v_id;
end $function$;

CREATE OR REPLACE FUNCTION private.confirm_reservation(p_guest_name text, p_hotel_room text, p_party_size integer, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone, p_table_ids uuid[], p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_user uuid := auth.uid();
 v_role text;
 v_table uuid;
 v_id uuid;
 v_count integer;
 v_seats integer;
 v_room text := nullif(btrim(p_hotel_room),'');
begin
 perform private.validate_booking_identity_v1(p_hotel_room,p_notes);
 v_role := private.current_staff_role();
 if v_user is null or v_role is null or v_role not in ('reception','fb_admin') then
  raise exception 'Accès non autorisé' using errcode='42501',detail='FORBIDDEN';
 end if;
 if p_guest_name is null or length(btrim(p_guest_name)) not between 1 and 160
 or p_party_size is null or p_party_size not between 1 and 50
 or p_starts_at is null or p_ends_at is null
 or p_ends_at <= p_starts_at or p_ends_at-p_starts_at > interval '6 hours'
 or p_starts_at < now()-interval '5 minutes'
 or p_table_ids is null or cardinality(p_table_ids) not between 1 and 4
 or array_position(p_table_ids,null) is not null then
  raise exception 'Réservation invalide' using errcode='22023',detail='INVALID_INPUT';
 end if;
 if v_room is not null and length(v_room)>40 then
  raise exception 'Numéro de chambre invalide' using errcode='22023',detail='INVALID_INPUT';
 end if;
 select count(*) into v_count from (select distinct x from unnest(p_table_ids) x) q;
 if v_count <> cardinality(p_table_ids) then
  raise exception 'Tables en double' using errcode='22023',detail='INVALID_INPUT';
 end if;
 -- Lock all table IDs in stable order: acquisition uses the same advisory lock.
 for v_table in select distinct x from unnest(p_table_ids) x order by x loop
  perform pg_advisory_xact_lock(hashtextextended(v_table::text,0));
 end loop;
 -- Lock hotel-room identity to serialize duplicate-room checks.
 if v_room is not null then
  perform pg_advisory_xact_lock(hashtextextended('hotel-room:'||private.staff_restaurant()::text||':'||lower(v_room),0));
 end if;
 select count(*),coalesce(sum(seats),0) into v_count,v_seats
 from public.restaurant_tables t where t.id=any(p_table_ids) and t.active
  and exists(select 1 from public.restaurant_rooms m where m.id=t.room_id and m.active);
 if v_count <> cardinality(p_table_ids) or v_seats < p_party_size then
  raise exception 'Tables inexistantes, désactivées ou capacité insuffisante' using errcode='22023',detail='INVALID_INPUT';
 end if;
 -- Every selected table must have an unexpired hold owned by this user
 -- for exactly this booking interval.
 if exists (
  select 1 from unnest(p_table_ids) x
  where not exists(
   select 1 from public.table_holds h
   where h.table_id=x and h.held_by=v_user and h.expires_at>clock_timestamp()
   and h.starts_at=p_starts_at and h.ends_at=p_ends_at
  )
 ) then
  raise exception 'Verrouillage expiré ou absent : sélectionnez à nouveau les tables' using errcode='23P01',detail='HOLD_EXPIRED';
 end if;
 if exists (
  select 1 from public.reservation_tables rt
  join public.reservations r on r.id=rt.reservation_id
  where rt.table_id=any(p_table_ids)
  and r.status in ('reserved','confirmed','late','arrived','seated')
  and r.starts_at<p_ends_at and r.ends_at>p_starts_at
 ) or exists (
  select 1 from public.table_holds h
  where h.table_id=any(p_table_ids) and h.held_by IS DISTINCT FROM v_user
  and h.expires_at>clock_timestamp()
  and h.starts_at<p_ends_at and h.ends_at>p_starts_at
 ) then
  raise exception 'Conflit de disponibilité des tables' using errcode='23P01',detail='TABLE_CONFLICT';
 end if;
 if v_room is not null and not coalesce(v_role='fb_admin' and p_notes='[RM:WALKIN_SEPARATE_OCCUPANT_V1]' and current_setting('restomanager.second_occupant_confirmed',true)='yes',false) and exists (
  select 1 from public.reservations r
  where r.restaurant_id=private.staff_restaurant() and lower(btrim(r.hotel_room))=lower(v_room)
  and r.status in ('reserved','confirmed','late','arrived','seated')
  and r.starts_at<p_ends_at and r.ends_at>p_starts_at
 ) then
  raise exception 'Cette chambre possède déjà une réservation sur ce créneau' using errcode='23P01',detail='ROOM_CONFLICT';
 end if;
 insert into public.reservations(guest_name,hotel_room,party_size,starts_at,ends_at,notes,created_by)
 values(btrim(p_guest_name),v_room,p_party_size,p_starts_at,p_ends_at,p_notes,v_user)
 returning id into v_id;
 insert into public.reservation_tables(reservation_id,table_id)
 select v_id,x from unnest(p_table_ids) x;
 delete from public.table_holds
 where held_by=v_user and table_id=any(p_table_ids)
 and starts_at=p_starts_at and ends_at=p_ends_at;
 return v_id;
end $function$;

CREATE OR REPLACE FUNCTION public.booking_draft_v3(p_key uuid, p_action text, p_start timestamp with time zone DEFAULT NULL::timestamp with time zone, p_end timestamp with time zone DEFAULT NULL::timestamp with time zone, p_guests integer DEFAULT NULL::integer, p_tables uuid[] DEFAULT NULL::uuid[], p_name text DEFAULT NULL::text, p_room text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare staff_role text;d private.booking_drafts_v3;candidate record;t uuid;held uuid[];deadline timestamptz;
begin
 perform private.lock_restaurant_mutation_v1();
 staff_role:=private.current_staff_role();
 if p_key is null then raise exception 'Référence de saisie invalide.' using errcode='22023',detail='INVALID_INPUT';end if;
 perform pg_advisory_xact_lock(hashtextextended('draft:'||p_key::text,0));
 select * into d from private.booking_drafts_v3 where key=p_key;
 if found and d.staff<>auth.uid() then raise exception 'Compte non autorisé.' using errcode='42501',detail='FORBIDDEN';end if;
 if p_action='release' then
  -- Never remove committed operation keys: retries must not create a second booking.
  if d.booking is null then
   delete from public.table_holds where held_by=auth.uid() and owner_token=d.lock_token;
   delete from private.booking_drafts_v3 where key=p_key and staff=auth.uid();
   return jsonb_build_object('state','released','reservation_id',null);
  end if;
  -- A confirmation may have committed since the client's previous status read.
  return jsonb_build_object('state','committed','reservation_id',d.booking,'booking',d.booking,'tables',d.ids);
 elsif p_action in ('confirm','confirm_promised') then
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
  /* RM_RELEASE05_PROMISE_END */
  if d.key is null then raise exception 'Maintien expiré. Revérifiez la disponibilité.' using errcode='23P01',detail='HOLD_EXPIRED';end if;
  if d.booking is null then
   if d.expires<=clock_timestamp() then raise exception 'Maintien expiré. Revérifiez la disponibilité.' using errcode='23P01',detail='HOLD_EXPIRED';end if;
   d.booking:=private.confirm_reservation_v3(p_name,p_room,d.guests,d.starts,d.ends,d.ids,d.lock_token,p_notes);
   /* RM_RELEASE05_CHANNELS_BEGIN */
   if private.rm_release05_qa_enabled_v1(private.staff_restaurant()) then
    perform private.rm_release05_confirm_qa_v1(private.staff_restaurant(),d.booking,d.ids,
     case when p_action='confirm_promised' then 'promised' else 'revisable' end);
   end if;
   /* RM_RELEASE05_CHANNELS_END */
   update private.booking_drafts_v3 set booking=d.booking where key=p_key and staff=auth.uid();
  end if;
  return jsonb_build_object('booking',d.booking,'tables',d.ids);
 elsif p_action='extend' then
  if d.key is null or d.booking is not null or d.expires<=clock_timestamp() then
   raise exception 'Maintien expiré. Revérifiez la disponibilité.' using errcode='23P01',detail='HOLD_EXPIRED';end if;
  deadline:=clock_timestamp()+interval '3 minutes';
  update public.table_holds set expires_at=deadline where held_by=auth.uid() and owner_token=d.lock_token
   and table_id=any(d.ids) and starts_at=d.starts and ends_at=d.ends and expires_at>clock_timestamp();
  if (select count(*) from public.table_holds where held_by=auth.uid() and owner_token=d.lock_token
       and table_id=any(d.ids) and expires_at=deadline)<>cardinality(d.ids) then
   raise exception 'Maintien expiré. Revérifiez la disponibilité.' using errcode='23P01',detail='HOLD_EXPIRED';end if;
  update private.booking_drafts_v3 set expires=deadline where key=p_key;
 elsif p_action='hold' then
  if d.key is not null then
   if d.starts is distinct from p_start or d.ends is distinct from p_end or d.guests is distinct from p_guests
    or (p_tables is not null and not (d.ids @> p_tables and p_tables @> d.ids)) then
    raise exception 'Cette saisie correspond à une autre demande.' using errcode='22023',detail='INVALID_INPUT';end if;
   if d.booking is not null then return jsonb_build_object('booking',d.booking,'tables',d.ids);end if;
   if d.expires<=clock_timestamp() or (select count(*) from public.table_holds where held_by=auth.uid()
     and owner_token=d.lock_token and table_id=any(d.ids) and starts_at=d.starts and ends_at=d.ends
     and expires_at>clock_timestamp())<>cardinality(d.ids) then
    raise exception 'Maintien expiré. Revérifiez la disponibilité.' using errcode='23P01',detail='HOLD_EXPIRED';end if;
   deadline:=d.expires;
  else
   if p_guests is null or p_guests not between 1 and 50 or p_start is null or p_end is null or p_end<=p_start
    or p_start<now()-interval '5 minutes' or p_end-p_start>interval '6 hours'
    or (p_tables is not null and (cardinality(p_tables) not between 1 and 3 or array_position(p_tables,null) is not null
      or cardinality(p_tables)<>(select count(distinct x) from unnest(p_tables) x))) then
    raise exception 'Créneau ou couverts invalides.' using errcode='22023',detail='INVALID_INPUT';end if;
   if not private.restaurant_service_open_at_v1(private.staff_restaurant(),p_start) then
    raise exception 'Choisissez un créneau pendant un service ouvert.' using errcode='22023',detail='OUTSIDE_SERVICE';end if;
   if staff_role='reception' and p_tables is not null then
    raise exception 'La table est attribuée automatiquement.' using errcode='42501',detail='FORBIDDEN';end if;
   delete from private.booking_drafts_v3 where staff=auth.uid() and booking is null and expires<clock_timestamp()-interval '1 day';
   d.lock_token:=gen_random_uuid();
   for candidate in select * from private.ranked_booking_sets(null,null,p_guests,p_start,p_end) c
    where cardinality(c.ids)<=3 and (p_tables is null or (cardinality(c.ids)=cardinality(p_tables) and c.ids @> p_tables)) loop
    begin
     held:='{}';
     foreach t in array candidate.ids loop held:=array_append(held,private.acquire_table_hold_v2(t,p_start,p_end,d.lock_token));end loop;
     d.ids:=candidate.ids;exit;
    exception when exclusion_violation then null;
    end;
   end loop;
   if d.ids is null then
    if exists(select 1 from public.table_holds h where h.expires_at>clock_timestamp() and h.starts_at<p_end
      and h.ends_at>p_start and (p_tables is null or h.table_id=any(p_tables))) then
     raise exception 'Une table est temporairement maintenue. Revérifiez la disponibilité.' using errcode='23P01',detail='HOLD_CONFLICT';
    end if;
    raise exception 'Aucune table compatible disponible pour ce créneau.' using errcode='23P01',detail='NO_COMPATIBLE_TABLE';
   end if;
   update public.table_holds set draft_role=staff_role where id=any(held);
   select min(expires_at) into deadline from public.table_holds where id=any(held);
   insert into private.booking_drafts_v3(key,staff,lock_token,ids,guests,starts,ends,expires)
    values(p_key,auth.uid(),d.lock_token,d.ids,p_guests,p_start,p_end,deadline);
  end if;
 else raise exception 'Action inconnue.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 select array_agg(id order by id) into held from public.table_holds where held_by=auth.uid() and owner_token=d.lock_token;
 return jsonb_build_object('tables',d.ids,'holds',held,'seconds',greatest(0,extract(epoch from deadline-clock_timestamp())));
end $function$;

CREATE OR REPLACE FUNCTION private.update_reservation_v4(p_reservation_id uuid, p_expected_version uuid, p_guest_name text, p_hotel_room text, p_party_size integer, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone, p_table_ids uuid[], p_notes text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_status text;v_version uuid;v_old_room text;v_room text:=nullif(btrim(p_hotel_room),'');
 v_table uuid;v_lock_room text;v_count integer;v_seats integer;
begin
 perform private.lock_restaurant_mutation_v1();
 if auth.uid() is null or coalesce(private.current_staff_role(),'') not in ('reception','fb_admin') then
  raise exception 'Accès refusé' using errcode='42501',detail='FORBIDDEN';
 end if;
 if p_expected_version is null then
  raise exception 'Actualisez la fiche avant de la modifier.' using errcode='RM002',detail='MISSING_VERSION';
 end if;
 if p_guest_name is null or length(btrim(p_guest_name)) not between 1 and 160
    or p_party_size is null or p_party_size not between 1 and 50
    or p_starts_at is null or p_ends_at is null or p_ends_at<=p_starts_at
    or p_ends_at-p_starts_at>interval '6 hours' or (v_room is not null and length(v_room)>40)
    or p_table_ids is null or cardinality(p_table_ids) not between 1 and 20
    or array_position(p_table_ids,null) is not null
    or (select count(distinct x) from unnest(p_table_ids) x)<>cardinality(p_table_ids) then
  raise exception 'Données invalides' using errcode='22023',detail='INVALID_INPUT';
 end if;
 -- RLS applies to this non-owner, non-BYPASSRLS function owner.
 select status,hotel_room,edit_version into v_status,v_old_room,v_version
  from public.reservations where id=p_reservation_id for update;
 if not found then raise exception 'Réservation introuvable' using errcode='P0002';end if;
 if v_version is distinct from p_expected_version then
  raise exception 'Cette réservation a été modifiée. Votre saisie n’a pas été enregistrée.' using errcode='RM001',detail='STALE_VERSION';
 end if;
 if v_status not in ('reserved','confirmed','late','arrived') then
  raise exception 'Statut non modifiable' using errcode='22023',detail='INVALID_INPUT';
 end if;
 perform private.validate_booking_identity_v1(p_hotel_room,p_notes,v_old_room,true);
 -- Serialize all mutations before rows, then lock the complete table set.
 for v_table in select distinct x from (
   select table_id x from public.reservation_tables where reservation_id=p_reservation_id
   union select unnest(p_table_ids)) z order by x loop
  perform pg_advisory_xact_lock(hashtextextended(v_table::text,0));
 end loop;
 if not private.check_fusion_selection(p_table_ids) then
  raise exception 'Tables non fusionnables' using errcode='22023',detail='INVALID_INPUT';
 end if;
 -- Same room lock namespace as creation. Lock both old/new identities in order.
 for v_lock_room in select distinct lower(btrim(x)) from unnest(array[v_old_room,v_room]) x
                    where nullif(btrim(x),'') is not null order by 1 loop
  perform pg_advisory_xact_lock(hashtextextended('hotel-room:'||private.staff_restaurant()::text||':'||v_lock_room,0));
 end loop;
 select count(*),coalesce(sum(seats),0) into v_count,v_seats
  from public.restaurant_tables t where t.id=any(p_table_ids) and t.active
   and exists(select 1 from public.restaurant_rooms m where m.id=t.room_id and m.active);
 if v_count<>cardinality(p_table_ids) or v_seats<p_party_size then
  raise exception 'Capacité ou table invalide' using errcode='22023',detail='INVALID_INPUT';
 end if;
 if exists(select 1 from public.reservation_tables rt join public.reservations r on r.id=rt.reservation_id
   where rt.table_id=any(p_table_ids) and r.id<>p_reservation_id
   and r.status in ('reserved','confirmed','late','arrived','seated')
   and r.starts_at<p_ends_at and r.ends_at>p_starts_at)
 or exists(select 1 from public.table_holds h where h.table_id=any(p_table_ids)
   and (h.draft_role is not null or h.held_by IS DISTINCT FROM auth.uid()) and h.expires_at>clock_timestamp()
   and h.starts_at<p_ends_at and h.ends_at>p_starts_at) then
  raise exception 'Table occupée sur ce créneau' using errcode='23P01',detail='TABLE_CONFLICT';
 end if;
 if v_room is not null and exists(select 1 from public.reservations r where r.id<>p_reservation_id
   and lower(btrim(r.hotel_room))=lower(v_room) and r.status in ('reserved','confirmed','late','arrived','seated')
   and r.starts_at<p_ends_at and r.ends_at>p_starts_at) then
  raise exception 'Chambre déjà réservée sur ce créneau' using errcode='23P01',detail='ROOM_CONFLICT';
 end if;
 update public.reservations set guest_name=btrim(p_guest_name),hotel_room=v_room,party_size=p_party_size,
  starts_at=p_starts_at,ends_at=p_ends_at,notes=p_notes,updated_at=clock_timestamp() where id=p_reservation_id;
 delete from public.reservation_tables where reservation_id=p_reservation_id;
 insert into public.reservation_tables(reservation_id,table_id) select p_reservation_id,x from unnest(p_table_ids) x;
 select edit_version into v_version from public.reservations where id=p_reservation_id;
 return v_version;
end $function$;

CREATE OR REPLACE FUNCTION private.express_check_tables_v2(p_venue uuid, p_tables uuid[], p_guests integer, p_span tstzrange, p_now timestamp with time zone, p_exclude uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 table_id uuid;
 found_tables integer;
 seats integer;
begin
 if p_tables is null or cardinality(p_tables) not between 1 and 4 or array_position(p_tables,null) is not null
 or (select count(distinct t) from unnest(p_tables) t)<>cardinality(p_tables)
 or p_guests is null or p_guests<1 then
  raise exception 'Sélection de tables invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 for table_id in select t from unnest(p_tables) t order by t loop
  perform pg_advisory_xact_lock(hashtextextended(table_id::text,0));
 end loop;
 select count(*),sum(t.seats) into found_tables,seats from public.restaurant_tables t
 join public.restaurant_rooms m on m.id=t.room_id and m.restaurant_id=p_venue and m.active
 where t.id=any(p_tables) and t.restaurant_id=p_venue and t.active;
 if found_tables<>cardinality(p_tables) then
  raise exception 'Une table ou sa salle est indisponible.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 if seats<p_guests or private.check_fusion_selection(p_tables) is distinct from true then
  raise exception 'Fusion non autorisée ou capacité insuffisante.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 if exists(select 1 from public.table_holds h where h.restaurant_id=p_venue
  and h.table_id=any(p_tables) and h.expires_at>p_now and tstzrange(h.starts_at,h.ends_at,'[)')&&p_span) then
  raise exception 'Une table est maintenue.' using errcode='23P01',detail='HOLD_CONFLICT';
 end if;
 if exists(select 1 from public.reservation_tables a join public.reservations r
  on r.id=a.reservation_id and r.restaurant_id=p_venue where a.restaurant_id=p_venue
  and a.table_id=any(p_tables) and r.id is distinct from p_exclude
  and (r.status='seated' or (r.status in ('reserved','confirmed','late','arrived') and tstzrange(r.starts_at,r.ends_at,'[)')&&p_span))) then
  raise exception 'Une table est occupée ou prévue sur ce créneau.' using errcode='23P01',detail='TABLE_CONFLICT';
 end if;
end $function$;

CREATE OR REPLACE FUNCTION public.apply_smart_placement_v3(p_target_reservation_id uuid, p_changes jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_restaurant uuid := private.staff_restaurant();
 v_entry record;
 v_res public.reservations%rowtype;
 v_current_table uuid;
 v_table uuid;
 v_seats integer;
 v_count integer := 0;
 v_time timestamptz := clock_timestamp();
begin
 perform private.lock_restaurant_mutation_v1();
 if (select auth.uid()) is null or private.current_staff_role() is distinct from 'fb_admin' or v_restaurant is null then
  raise exception 'Placement réservé à l’équipe du restaurant.' using errcode='42501',detail='FORBIDDEN';
 end if;
 if p_target_reservation_id is null or jsonb_typeof(p_changes) is distinct from 'array'
   or jsonb_array_length(p_changes) not between 1 and 8 then
  raise exception 'Réorganisation invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 if (select count(distinct (e->>'id')) from jsonb_array_elements(p_changes) e) <> jsonb_array_length(p_changes)
   or (select count(*) from jsonb_array_elements(p_changes) e where e->>'id'=p_target_reservation_id::text) <> 1 then
  raise exception 'Réservations incohérentes.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 -- Serialize this operation with other smart placement actions in the same restaurant.
 perform private.lock_restaurant_mutation_v1();
 perform pg_advisory_xact_lock(hashtextextended('smart-placement:'||v_restaurant::text,0));
 -- Existing creation and status RPCs also lock individual tables. Use the same lock key.
 -- Lock reservations first, matching the existing RPC lock order.
 perform 1 from public.reservations r
  where r.restaurant_id=v_restaurant and r.id in (select (e->>'id')::uuid from jsonb_array_elements(p_changes) e)
  order by r.id for update;
 for v_table in
  select distinct tbl from (
   select (e->>'from_table')::uuid tbl from jsonb_array_elements(p_changes) e
   union all
   select (e->>'to_table')::uuid tbl from jsonb_array_elements(p_changes) e
  ) q order by tbl
 loop
  if v_table is null then raise exception 'Table manquante.' using errcode='22023',detail='INVALID_INPUT'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_table::text,0));
 end loop;
 for v_entry in
  select x.* from jsonb_to_recordset(p_changes)
   as x(id uuid,from_table uuid,to_table uuid,expected_status text) order by id
 loop
  v_count := v_count + 1;
  if v_entry.id is null or v_entry.from_table is null or v_entry.to_table is null
    or v_entry.expected_status is null or v_entry.from_table=v_entry.to_table then
   raise exception 'Modification de table invalide.' using errcode='22023',detail='INVALID_INPUT';
  end if;
  select * into v_res from public.reservations
    where id=v_entry.id and restaurant_id=v_restaurant;
  if not found then raise exception 'Réservation introuvable dans cet établissement.' using errcode='42501',detail='FORBIDDEN'; end if;
  if v_res.status is distinct from v_entry.expected_status or
     v_res.status not in ('reserved','confirmed','late','arrived') or
     (v_entry.id<>p_target_reservation_id and v_res.status='arrived') or
     v_res.walkin_type is not null then
   raise exception 'Une réservation a changé. Actualisez avant de confirmer.' using errcode='40001';
  end if;
  select count(*),(array_agg(table_id))[1] into v_seats,v_current_table
    from public.reservation_tables where reservation_id=v_entry.id and restaurant_id=v_restaurant;
  if v_seats<>1 or v_current_table is distinct from v_entry.from_table then
   raise exception 'L’attribution a changé ou contient une fusion. Actualisez.' using errcode='40001';
  end if;
  select t.seats into v_seats from public.restaurant_tables t
   where t.id=v_entry.to_table and t.restaurant_id=v_restaurant and t.active
    and exists(select 1 from public.restaurant_rooms m where m.id=t.room_id and m.restaurant_id=v_restaurant and m.active);
  if not found or v_seats<v_res.party_size then
   raise exception 'Table désactivée ou capacité insuffisante.' using errcode='22023',detail='INVALID_INPUT';
  end if;
  if exists(select 1 from public.table_holds h
   where h.table_id=v_entry.to_table and h.expires_at>v_time
     and h.starts_at<v_res.ends_at and h.ends_at>v_res.starts_at) then
   raise exception 'Une table est maintenue pendant une réservation en cours.' using errcode='23P01';
  end if;
  -- Compare the FINAL allocation: other moved reservations use their destination.
  if exists(
   select 1 from public.reservations other
    join public.reservation_tables other_rt on other_rt.reservation_id=other.id
    left join lateral (
      select (e->>'to_table')::uuid new_table from jsonb_array_elements(p_changes) e
      where e->>'id'=other.id::text
    ) moved on true
    where other.restaurant_id=v_restaurant and other.id<>v_res.id
      and other.status in ('reserved','confirmed','late','arrived','seated')
      and coalesce(moved.new_table,other_rt.table_id)=v_entry.to_table
      and (other.status='seated' or (other.starts_at<v_res.ends_at and other.ends_at>v_res.starts_at))
  ) then
   raise exception 'Conflit de table détecté. Aucune modification enregistrée.' using errcode='23P01';
  end if;
 end loop;
 if v_count<>jsonb_array_length(p_changes) then
  raise exception 'Réorganisation incomplète.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 -- All changes occur within the RPC transaction. Any failure rolls everything back.
 for v_entry in select x.* from jsonb_to_recordset(p_changes)
    as x(id uuid,from_table uuid,to_table uuid,expected_status text)
 loop
  update public.reservation_tables set table_id=v_entry.to_table
    where restaurant_id=v_restaurant and reservation_id=v_entry.id and table_id=v_entry.from_table;
  if not found then raise exception 'Attribution modifiée entre-temps.' using errcode='40001'; end if;
 end loop;
 update public.reservations set status='seated', seated_at=v_time, updated_at=v_time
   where id=p_target_reservation_id and restaurant_id=v_restaurant
     and status in ('reserved','confirmed','late','arrived');
 if not found then raise exception 'Installation impossible, statut modifié.' using errcode='40001'; end if;
 return v_count;
end
$function$;

CREATE OR REPLACE FUNCTION public.apply_smart_placement_v4(p_target_reservation_id uuid, p_changes jsonb, p_seat boolean DEFAULT true, p_allow_room_change boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_restaurant uuid := private.staff_restaurant();
 v_entry record;
 v_res public.reservations%rowtype;
 v_target public.reservations%rowtype;
 v_current_table uuid;
 v_table uuid;
 v_seats integer;
 v_count integer := 0;
 v_time timestamptz := clock_timestamp();
 v_span tstzrange;
 v_from_room uuid;
 v_to_room uuid;
begin
 perform private.lock_restaurant_mutation_v1();
 if (select auth.uid()) is null or private.current_staff_role() is distinct from 'fb_admin' or v_restaurant is null then
  raise exception 'Placement réservé à l’équipe du restaurant.' using errcode='42501',detail='FORBIDDEN';
 end if;
 if p_target_reservation_id is null or p_seat is null or p_allow_room_change is null or jsonb_typeof(p_changes) is distinct from 'array'
   or jsonb_array_length(p_changes) not between 1 and 8 then
  raise exception 'Réorganisation invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 if (select count(distinct (e->>'id')) from jsonb_array_elements(p_changes) e) <> jsonb_array_length(p_changes)
   or (select count(*) from jsonb_array_elements(p_changes) e where e->>'id'=p_target_reservation_id::text) <> 1 then
  raise exception 'Réservations incohérentes.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('smart-placement:'||v_restaurant::text,0));
 perform 1 from public.reservations r
  where r.restaurant_id=v_restaurant and r.id in (select (e->>'id')::uuid from jsonb_array_elements(p_changes) e)
  order by r.id for update;
 for v_table in
  select distinct tbl from (
   select (e->>'from_table')::uuid tbl from jsonb_array_elements(p_changes) e
   union all select (e->>'to_table')::uuid tbl from jsonb_array_elements(p_changes) e) q order by tbl
 loop
  if v_table is null then raise exception 'Table manquante.' using errcode='22023',detail='INVALID_INPUT'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_table::text,0));
 end loop;
 select * into v_target from public.reservations where id=p_target_reservation_id and restaurant_id=v_restaurant;
 if not found then raise exception 'Réservation introuvable dans cet établissement.' using errcode='42501',detail='FORBIDDEN'; end if;
 -- Occupation réelle de la cible : à partir de maintenant si on l'installe maintenant.
 v_span := case when p_seat then private.rm_ops_seat_span(v_target.starts_at,v_target.ends_at,v_time)
                else tstzrange(v_target.starts_at,v_target.ends_at,'[)') end;
 for v_entry in
  select x.* from jsonb_to_recordset(p_changes) as x(id uuid,from_table uuid,to_table uuid,expected_status text) order by id
 loop
  v_count := v_count + 1;
  if v_entry.id is null or v_entry.from_table is null or v_entry.to_table is null
    or v_entry.expected_status is null or v_entry.from_table=v_entry.to_table then
   raise exception 'Modification de table invalide.' using errcode='22023',detail='INVALID_INPUT';
  end if;
  select * into v_res from public.reservations where id=v_entry.id and restaurant_id=v_restaurant;
  if not found then raise exception 'Réservation introuvable dans cet établissement.' using errcode='42501',detail='FORBIDDEN'; end if;
  if v_res.status is distinct from v_entry.expected_status
     or v_res.status not in ('reserved','confirmed','late','arrived')
     or (v_entry.id<>p_target_reservation_id and v_res.status='arrived')
     or (not p_seat and v_res.status='arrived')
     or v_res.walkin_type is not null then
   raise exception 'Une réservation a changé. Actualisez avant de confirmer.' using errcode='40001',detail='STALE_VERSION';
  end if;
  select count(*),(array_agg(table_id))[1] into v_seats,v_current_table
   from public.reservation_tables where reservation_id=v_entry.id and restaurant_id=v_restaurant;
  if v_seats<>1 or v_current_table is distinct from v_entry.from_table then
   raise exception 'L’attribution a changé ou contient une fusion. Actualisez.' using errcode='40001',detail='STALE_VERSION';
  end if;
  select t.seats,t.room_id into v_seats,v_to_room from public.restaurant_tables t
   where t.id=v_entry.to_table and t.restaurant_id=v_restaurant and t.active
    and exists(select 1 from public.restaurant_rooms m where m.id=t.room_id and m.restaurant_id=v_restaurant and m.active);
  if not found or v_seats<v_res.party_size then
   raise exception 'Table désactivée ou capacité insuffisante.' using errcode='22023',detail='INVALID_INPUT';
  end if;
  -- Même salle par défaut pour les réservations déplacées par le moteur (la cible choisit librement).
  select t.room_id into v_from_room from public.restaurant_tables t where t.id=v_entry.from_table and t.restaurant_id=v_restaurant;
  if v_entry.id<>p_target_reservation_id and not p_allow_room_change and v_from_room is distinct from v_to_room then
   raise exception 'Ce déplacement change un client de salle.' using errcode='22023',detail='ROOM_CHANGE_REQUIRED';
  end if;
  if exists(select 1 from public.table_holds h
   where h.table_id=v_entry.to_table and h.expires_at>v_time
     and tstzrange(h.starts_at,h.ends_at,'[)') && case when v_entry.id=p_target_reservation_id then v_span else tstzrange(v_res.starts_at,v_res.ends_at,'[)') end) then
   raise exception 'Une table est maintenue pendant une réservation en cours.' using errcode='23P01',detail='HOLD_CONFLICT';
  end if;
  if exists(
   select 1 from public.reservations other
    join public.reservation_tables other_rt on other_rt.reservation_id=other.id
    left join lateral (select (e->>'to_table')::uuid new_table from jsonb_array_elements(p_changes) e where e->>'id'=other.id::text) moved on true
   where other.restaurant_id=v_restaurant and other.id<>v_res.id and other.status='seated'
     and coalesce(moved.new_table,other_rt.table_id)=v_entry.to_table) then
   raise exception 'Table occupée par un client installé.' using errcode='23P01',detail='TARGET_OCCUPIED';
  end if;
  if exists(
   select 1 from public.reservations other
    join public.reservation_tables other_rt on other_rt.reservation_id=other.id
    left join lateral (select (e->>'to_table')::uuid new_table from jsonb_array_elements(p_changes) e where e->>'id'=other.id::text) moved on true
   where other.restaurant_id=v_restaurant and other.id<>v_res.id
     and other.status in ('reserved','confirmed','late','arrived')
     and coalesce(moved.new_table,other_rt.table_id)=v_entry.to_table
     and tstzrange(other.starts_at,other.ends_at,'[)') &&
         case when other.id=p_target_reservation_id then v_span
              when v_entry.id=p_target_reservation_id then v_span
              else tstzrange(v_res.starts_at,v_res.ends_at,'[)') end) then
   raise exception 'Conflit de table détecté. Aucune modification enregistrée.' using errcode='23P01',detail='TABLE_CONFLICT';
  end if;
 end loop;
 if v_count<>jsonb_array_length(p_changes) then
  raise exception 'Réorganisation incomplète.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 for v_entry in select x.* from jsonb_to_recordset(p_changes) as x(id uuid,from_table uuid,to_table uuid,expected_status text)
 loop
  update public.reservation_tables set table_id=v_entry.to_table
   where restaurant_id=v_restaurant and reservation_id=v_entry.id and table_id=v_entry.from_table;
  if not found then raise exception 'Attribution modifiée entre-temps.' using errcode='40001',detail='STALE_VERSION'; end if;
  insert into public.placement_events(restaurant_id,reservation_id,actor_id,action,from_tables,to_tables,details)
  values(v_restaurant,v_entry.id,auth.uid(),
   case when v_entry.id<>p_target_reservation_id then 'reassign' when p_seat then 'swap_seat' else 'reassign' end,
   array[v_entry.from_table],array[v_entry.to_table],
   jsonb_build_object('target',p_target_reservation_id,'operation_size',v_count,'seat',p_seat));
 end loop;
 if p_seat then
  update public.reservations set status='seated',seated_at=v_time,updated_at=v_time
   where id=p_target_reservation_id and restaurant_id=v_restaurant and status in ('reserved','confirmed','late','arrived');
  if not found then raise exception 'Installation impossible, statut modifié.' using errcode='40001',detail='STALE_VERSION'; end if;
 end if;
 return jsonb_build_object('changed',v_count,'seated',p_seat,'seated_at',case when p_seat then v_time end);
end
$function$;

CREATE OR REPLACE FUNCTION public.move_seated_party_v1(p_reservation_id uuid, p_from_table uuid, p_to_table uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_restaurant uuid := private.staff_restaurant();
 v_time timestamptz := clock_timestamp();
 v_res public.reservations%rowtype;
 v_count integer;
 v_current uuid;
 v_seats integer;
 v_span tstzrange;
begin
 perform private.lock_restaurant_mutation_v1();
 if (select auth.uid()) is null or private.current_staff_role() is distinct from 'fb_admin' or v_restaurant is null then
  raise exception 'Action réservée à l’équipe du restaurant.' using errcode='42501',detail='FORBIDDEN';
 end if;
 if p_reservation_id is null or p_from_table is null or p_to_table is null or p_from_table=p_to_table then
  raise exception 'Demande invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('smart-placement:'||v_restaurant::text,0));
 perform pg_advisory_xact_lock(hashtextextended(least(p_from_table,p_to_table)::text,0));
 perform pg_advisory_xact_lock(hashtextextended(greatest(p_from_table,p_to_table)::text,0));
 select * into v_res from public.reservations where id=p_reservation_id and restaurant_id=v_restaurant for update;
 if not found then raise exception 'Réservation introuvable dans cet établissement.' using errcode='42501',detail='FORBIDDEN'; end if;
 if v_res.status<>'seated' then raise exception 'Le client n’est plus installé.' using errcode='40001',detail='STALE_VERSION'; end if;
 select count(*),(array_agg(table_id))[1] into v_count,v_current from public.reservation_tables where reservation_id=p_reservation_id;
 if v_count<>1 or v_current<>p_from_table then raise exception 'L’attribution a changé ou contient une fusion.' using errcode='40001',detail='STALE_VERSION'; end if;
 select t.seats into v_seats from public.restaurant_tables t where t.id=p_to_table and t.restaurant_id=v_restaurant and t.active
  and exists(select 1 from public.restaurant_rooms m where m.id=t.room_id and m.restaurant_id=v_restaurant and m.active);
 if not found or v_seats<v_res.party_size then raise exception 'Table désactivée ou capacité insuffisante.' using errcode='22023',detail='INVALID_INPUT'; end if;
 if exists(select 1 from public.reservations o join public.reservation_tables t on t.reservation_id=o.id
   where t.table_id=p_to_table and o.restaurant_id=v_restaurant and o.status='seated') then
  raise exception 'Table occupée par un client installé.' using errcode='23P01',detail='TARGET_OCCUPIED';
 end if;
 -- Occupation restante : de maintenant jusqu'à la fin estimée (au moins 30 min).
 v_span := tstzrange(v_time,greatest(coalesce(v_res.seated_at,v_res.starts_at)+(v_res.ends_at-v_res.starts_at),v_time+interval '30 minutes'),'[)');
 if exists(select 1 from public.table_holds h where h.table_id=p_to_table and h.expires_at>v_time and tstzrange(h.starts_at,h.ends_at,'[)') && v_span) then
  raise exception 'Une table est maintenue.' using errcode='23P01',detail='HOLD_CONFLICT';
 end if;
 if exists(select 1 from public.reservations o join public.reservation_tables t on t.reservation_id=o.id
   where t.table_id=p_to_table and o.restaurant_id=v_restaurant and o.status in ('reserved','confirmed','late','arrived')
     and tstzrange(o.starts_at,o.ends_at,'[)') && v_span) then
  raise exception 'Table prévue pour un autre client.' using errcode='23P01',detail='TABLE_CONFLICT';
 end if;
 update public.reservation_tables set table_id=p_to_table where reservation_id=p_reservation_id and table_id=p_from_table;
 insert into public.placement_events(restaurant_id,reservation_id,actor_id,action,from_tables,to_tables)
 values(v_restaurant,p_reservation_id,auth.uid(),'move_seated',array[p_from_table],array[p_to_table]);
 return jsonb_build_object('moved_at',v_time);
end
$function$;

CREATE OR REPLACE FUNCTION public.seat_reservation_v1(p_reservation_id uuid, p_expected_status text, p_table uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_restaurant uuid := private.staff_restaurant();
 v_time timestamptz := clock_timestamp();
 v_res public.reservations%rowtype;
 v_count integer;
 v_current uuid;
begin
 perform private.lock_restaurant_mutation_v1();
 if (select auth.uid()) is null or private.current_staff_role() is distinct from 'fb_admin' or v_restaurant is null then
  raise exception 'Action réservée à l’équipe du restaurant.' using errcode='42501',detail='FORBIDDEN';
 end if;
 if p_reservation_id is null or p_expected_status is null or p_table is null then
  raise exception 'Demande invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('smart-placement:'||v_restaurant::text,0));
 perform pg_advisory_xact_lock(hashtextextended(p_table::text,0));
 select * into v_res from public.reservations where id=p_reservation_id and restaurant_id=v_restaurant for update;
 if not found then raise exception 'Réservation introuvable dans cet établissement.' using errcode='42501',detail='FORBIDDEN'; end if;
 if v_res.status is distinct from p_expected_status or v_res.status not in ('reserved','confirmed','late','arrived') then
  raise exception 'La réservation a changé. Actualisez.' using errcode='40001',detail='STALE_VERSION';
 end if;
 select count(*),(array_agg(table_id))[1] into v_count,v_current from public.reservation_tables
  where reservation_id=p_reservation_id and restaurant_id=v_restaurant;
 if v_count<>1 or v_current is distinct from p_table then
  raise exception 'L’attribution a changé. Actualisez.' using errcode='40001',detail='STALE_VERSION';
 end if;
 if not exists(select 1 from public.restaurant_tables t where t.id=p_table and t.restaurant_id=v_restaurant and t.active
   and exists(select 1 from public.restaurant_rooms m where m.id=t.room_id and m.restaurant_id=v_restaurant and m.active)) then
  raise exception 'Table désactivée.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 if exists(select 1 from public.reservations o join public.reservation_tables t on t.reservation_id=o.id
   where t.table_id=p_table and o.id<>p_reservation_id and o.restaurant_id=v_restaurant and o.status='seated') then
  raise exception 'Table occupée par un client installé.' using errcode='23P01',detail='TARGET_OCCUPIED';
 end if;
 if exists(select 1 from public.reservations o join public.reservation_tables t on t.reservation_id=o.id
   where t.table_id=p_table and o.id<>p_reservation_id and o.restaurant_id=v_restaurant
     and o.status in ('reserved','confirmed','late','arrived')
     and tstzrange(o.starts_at,o.ends_at,'[)') && private.rm_ops_seat_span(v_res.starts_at,v_res.ends_at,v_time)) then
  raise exception 'Table encore prévue pour un autre client.' using errcode='23P01',detail='TABLE_CONFLICT';
 end if;
 update public.reservations set status='seated',seated_at=v_time,updated_at=v_time where id=p_reservation_id;
 insert into public.placement_events(restaurant_id,reservation_id,actor_id,action,to_tables)
 values(v_restaurant,p_reservation_id,auth.uid(),'seat',array[p_table]);
 return jsonb_build_object('seated_at',v_time);
end
$function$;

CREATE OR REPLACE FUNCTION public.rm_release05_install_v1(p_revision text, p_reservation_id uuid, p_version uuid, p_tables uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  venue uuid;
  target public.reservations%rowtype;
  commitment private.rm_release05_capacity_commitments%rowtype;
  stamp timestamptz;
  span tstzrange;
  selected uuid[];
  previous uuid[];
begin
  if auth.uid() is null or private.current_staff_role() is distinct from 'fb_admin' then
    raise exception 'Action réservée au Restaurant.' using errcode='42501',detail='FORBIDDEN';
  end if;
  venue := private.lock_restaurant_mutation_v1();
  select * into target from public.reservations where restaurant_id=venue and id=p_reservation_id for update;
  if not found then
    raise exception 'Dossier indisponible.' using errcode='42501',detail='FORBIDDEN';
  end if;
  if not private.rm_release05_qa_enabled_v1(venue) then
    raise exception 'Première installation indisponible.' using errcode='55000',detail='CAPACITY_DISABLED';
  end if;
  select * into commitment from private.rm_release05_capacity_commitments where reservation_id=target.id;
  if p_revision is distinct from (private.rm012_sync_api()->>'revision')
    or target.edit_version is distinct from p_version or target.status not in ('confirmed','late','arrived')
    or target.walkin_type is not null or target.seated_at is not null
    or commitment.reservation_id is null then
    raise exception 'La proposition a changé. Actualisez le service.' using errcode='40001',detail='STALE_VERSION';
  end if;
  stamp := private.rm012_now();
  if not private.rm_release05_same_service_v1(venue,target.starts_at,target.ends_at,stamp) then
    raise exception 'Dossier hors du service.' using errcode='22023',detail='OUTSIDE_SERVICE';
  end if;
  if p_tables is null or cardinality(p_tables) not between 1 and 3
    or cardinality(p_tables)<>(select count(distinct t) from unnest(p_tables) t)
    or private.check_fusion_selection(p_tables) is distinct from true then
    raise exception 'Table ou fusion incompatible.' using errcode='22023',detail='INVALID_INPUT';
  end if;
  select array_agg(t order by t) into selected from unnest(p_tables) t;
  if commitment.kind='promised' and commitment.promised_tables is distinct from selected then
    raise exception 'Cette réservation conserve sa table promise.' using errcode='23P01',detail='PROMISED_TABLE';
  end if;
  select array_agg(a.table_id order by a.table_id) into previous
    from public.reservation_tables a where a.restaurant_id=venue and a.reservation_id=target.id;
  span := private.rm_ops_seat_span(target.starts_at,target.ends_at,stamp);

  -- Check both the booking window and the physical installation window. No
  -- other dossier is moved, including any commitment whose intent is unknown.
  if previous is null or not exists(
    select 1 from private.ranked_booking_sets(target.id,null,target.party_size,lower(span),upper(span)) c
      where c.ids=selected
  ) or exists(
    select 1 from public.reservations r where r.restaurant_id=venue and r.id<>target.id
      and r.status in ('reserved','confirmed','late','arrived','seated')
      and (r.status='seated' or lower(span)<r.ends_at and r.starts_at<upper(span))
      and (not exists(select 1 from public.reservation_tables a
                       where a.restaurant_id=venue and a.reservation_id=r.id)
        or (r.status='seated' and exists(select 1 from public.reservation_tables a
                       where a.restaurant_id=venue and a.reservation_id=r.id and a.table_id=any(selected))))
  ) then
    raise exception 'Ce placement a changé. Choisissez une autre proposition.' using errcode='40001',detail='STALE_VERSION';
  end if;

  if previous<>selected then
    delete from public.reservation_tables a where a.restaurant_id=venue and a.reservation_id=target.id;
    insert into public.reservation_tables(restaurant_id,reservation_id,table_id)
      select venue,target.id,t from unnest(selected) t;
  end if;
  insert into public.placement_events(restaurant_id,reservation_id,actor_id,action,from_tables,to_tables,details,created_at)
    values(venue,target.id,auth.uid(),'seat',previous,selected,jsonb_build_object('capacity_commitment_install',true),stamp);
  update public.reservations set status='seated',seated_at=stamp,updated_at=stamp
    where restaurant_id=venue and id=target.id;
  return jsonb_build_object('seated_at',stamp);
end
$function$;

CREATE OR REPLACE FUNCTION private.rm015_slot(p_restaurant uuid, p_date date, p_service text, p_time time without time zone, p_party integer, p_ignore uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare c private.rm015_settings;h public.restaurant_hours;part jsonb;day_key text;start_at timestamptz;finish timestamptz;lo time;hi time;win_start timestamptz;win_end timestamptz;capacity integer;arrivals integer;lim integer;first_ids uuid[];ids uuid[];n integer:=0;lead_min integer;
begin
 select * into strict c from private.rm015_settings where restaurant_id=p_restaurant;select * into strict h from public.restaurant_hours where restaurant_id=p_restaurant;
 if (not c.enabled and not exists(select 1 from private.rm015_requests where id=p_ignore and (reservation_id is not null or state in ('pending','pending_change')))) or p_party is null or p_party not between 1 and c.max_party or p_service not in ('lunch','dinner') or p_date is null or p_time is null or p_date<(private.rm015_now() at time zone 'Europe/Paris')::date or p_date>(private.rm015_now() at time zone 'Europe/Paris')::date+c.horizon_days then return jsonb_build_object('available',false,'reason','invalid');end if;
 day_key:=(array['monday','tuesday','wednesday','thursday','friday','saturday','sunday'])[extract(isodow from p_date)::integer];part:=h.weekly_schedule->day_key->p_service;
 if part is null or not coalesce((part->>'enabled')::boolean,false) then return jsonb_build_object('available',false,'reason','closed');end if;
 lo:=(part->>'start')::time;hi:=(part->>'end')::time;start_at:=(p_date+p_time) at time zone 'Europe/Paris';finish:=start_at+make_interval(mins=>h.duration);
 lead_min:=c.lead_minutes;
 if exists(select 1 from private.rm015_requests where id=p_ignore and starts_at=start_at and state in ('draft','pending','pending_change') and expires_at>private.rm015_now()) then lead_min:=0;end if;
 if p_time<lo or p_time>hi or extract(second from p_time)<>0 or extract(minute from p_time)::integer%15<>0
 or (start_at at time zone 'Europe/Paris') is distinct from p_date+p_time
 or ((start_at-interval '1 hour') at time zone 'Europe/Paris')=p_date+p_time or ((start_at+interval '1 hour') at time zone 'Europe/Paris')=p_date+p_time
 or start_at<private.rm015_now()+make_interval(mins=>lead_min)
 or exists(select 1 from public.service_closures where restaurant_id=p_restaurant and service_date=p_date) then return jsonb_build_object('available',false,'reason','closed');end if;
 select coalesce(sum(t.seats),0) into capacity from public.restaurant_tables t join public.restaurant_rooms m on m.id=t.room_id and m.restaurant_id=t.restaurant_id where t.restaurant_id=p_restaurant and t.active and m.active;
 if h.arrival_limit_percent is null or h.arrival_limit_percent not between 40 and 90 then return jsonb_build_object('available',false,'reason','configuration');end if;
 lim:=greatest(1,ceil(capacity*h.arrival_limit_percent/100.0)::integer);win_start:=greatest((p_date+lo) at time zone 'Europe/Paris',date_trunc('hour',start_at at time zone 'Europe/Paris') at time zone 'Europe/Paris');win_end:=least(win_start+interval '1 hour',((p_date+hi) at time zone 'Europe/Paris')+interval '1 minute');
 select coalesce(sum(party_size),0) into arrivals from public.reservations where restaurant_id=p_restaurant and id is distinct from p_ignore and status in ('reserved','confirmed','late','arrived','seated') and walkin_type is null and starts_at>=win_start and starts_at<win_end;
 select arrivals+coalesce(sum((q.draft->>'party')::integer),0) into arrivals from private.rm015_requests q where q.restaurant_id=p_restaurant and q.id is distinct from p_ignore and q.state in ('draft','pending','pending_change') and q.expires_at>private.rm015_now() and q.starts_at>=win_start and q.starts_at<win_end;
 select arrivals+coalesce(sum(d.guests),0) into arrivals from private.booking_drafts_v3 d where d.restaurant_id=p_restaurant and d.booking is null and d.expires>private.rm015_now() and d.starts>=win_start and d.starts<win_end and exists(select 1 from public.table_holds lease where lease.owner_token=d.lock_token and lease.held_by=d.staff and lease.expires_at>private.rm015_now());
 if arrivals+p_party>lim then return jsonb_build_object('available',false,'reason','arrivals');end if;
 for ids in select s.ids from private.ranked_booking_sets(p_ignore,null,p_party,start_at,finish) s where not exists(select 1 from public.reservation_tables a join public.reservations r on r.id=a.reservation_id and r.restaurant_id=a.restaurant_id where r.restaurant_id=p_restaurant and a.table_id=any(s.ids) and r.status='seated' and r.id is distinct from p_ignore) loop n:=n+1;if n=1 then first_ids:=ids;end if;exit when n>=2;end loop;
 if n=0 then return jsonb_build_object('available',false,'reason','full');end if;
 return jsonb_build_object('available',true,'level',case when n=1 or arrivals+p_party>=lim then 'limited' else 'available' end,'ids',to_jsonb(first_ids),'starts_at',start_at,'ends_at',finish,'manual',p_party>=4);
end $function$;

do $rm384_postflight$ begin
 if exists(select 1 from pg_temp.rm384_route_preflight q left join pg_catalog.pg_proc p on p.oid=pg_catalog.to_regprocedure(q.sig) left join pg_catalog.pg_namespace n on n.oid=p.pronamespace
  where p.oid is distinct from q.oid or p.proowner is distinct from q.proowner or p.proacl is distinct from q.proacl or p.prosecdef is distinct from q.prosecdef or p.proconfig is distinct from q.proconfig or n.nspacl is distinct from q.nspacl or pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) is distinct from q.after_hash) then
  raise exception 'RM384 postflight failed: definition or historic rights differ' using errcode='55000';
 end if;
end $rm384_postflight$;

-- Tranche room-state-access.ROLLBACK.sql
-- Remove only new API and scopes; preserve configured room states.
-- Run when all dependent route changes have already been rolled back.
set local lock_timeout='3s';
drop function public.rm384_set_room_state_v1(date,text,uuid,text,text);
drop function public.rm384_room_states_v1(date,text);
revoke execute on function private.rm384_assert_selection_v1(uuid[]),private.rm384_assert_new_booking_tables_v1(uuid,timestamptz,timestamptz,uuid[]),
 private.rm384_assert_existing_tables_v1(uuid,uuid,uuid[]),private.rm384_assert_edit_tables_v1(uuid,uuid,integer,timestamptz,timestamptz,uuid[]),
 private.rm384_closure_conflicts_v1(uuid,date,text,uuid,timestamptz),private.rm384_set_room_state_v1(date,text,uuid,text,text)
 from resto_service_writer;
revoke execute on function private.rm384_shift_window_v1(uuid,date,text),private.rm384_arrival_window_v1(uuid,timestamptz),
 private.rm384_open_tables_v1(uuid,date,text),private.rm384_open_capacity_v1(uuid,date,text),
 private.rm384_ranked_new_booking_sets_v1(uuid,uuid,uuid[],integer,timestamptz,timestamptz)
 from resto_service_writer,rm015_public_writer;
revoke insert,update on private.rm384_room_states from resto_service_writer;
revoke select on private.rm384_room_states from resto_service_writer,rm015_public_writer;
drop policy rm384_manager_update on private.rm384_room_states;
drop policy rm384_manager_insert on private.rm384_room_states;
drop policy rm384_writer_read on private.rm384_room_states;

-- Tranche room-state-contract.ROLLBACK.sql
-- Only for the empty, isolated contract. Preserve any configured service states.
set local lock_timeout='3s';
do $guard$
begin
 if exists (select 1 from private.rm384_room_states) then
  raise exception 'RM384 rollback refused: room service states exist; preserve them before removing the contract.';
 end if;
end $guard$;
drop function private.rm384_set_room_state_v1(date,text,uuid,text,text);
drop function private.rm384_closure_conflicts_v1(uuid,date,text,uuid,timestamptz);
drop function private.rm384_open_capacity_v1(uuid,date,text);
drop function private.rm384_assert_edit_tables_v1(uuid,uuid,integer,timestamptz,timestamptz,uuid[]);
drop function private.rm384_assert_existing_tables_v1(uuid,uuid,uuid[]);
drop function private.rm384_assert_new_booking_tables_v1(uuid,timestamptz,timestamptz,uuid[]);
drop function private.rm384_assert_selection_v1(uuid[]);
drop function private.rm384_ranked_new_booking_sets_v1(uuid,uuid,uuid[],integer,timestamptz,timestamptz);
drop function private.rm384_open_tables_v1(uuid,date,text);
drop function private.rm384_arrival_window_v1(uuid,timestamptz);
drop function private.rm384_shift_window_v1(uuid,date,text);
drop table private.rm384_room_states;

commit;
