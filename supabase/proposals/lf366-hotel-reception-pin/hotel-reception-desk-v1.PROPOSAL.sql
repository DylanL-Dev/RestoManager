-- LF366 : proposition de lecture Réception personnelle. Aucun armement implicite.
begin;
set local search_path=pg_catalog;

create table hotel_reception_private.desk_venues (
  restaurant_id uuid primary key references hotel_reception_private.venues(restaurant_id),
  enabled boolean not null default false
);
alter table hotel_reception_private.desk_venues enable row level security;
revoke all on hotel_reception_private.desk_venues
  from public,anon,authenticated,service_role,rm_hotel_reception_gateway;

-- Dossier Hôtel : une chambre ou le marqueur Hôtel, et jamais le marqueur Extérieur. Un dossier
-- contradictoire n'est ni montré ni modifiable au PIN : le Restaurant le corrige.
create function hotel_reception_private.desk_is_hotel_v1(p_room text,p_notes text)
returns boolean language sql immutable security invoker set search_path='' as $$
  select (nullif(btrim(p_room),'') is not null or position('[RESTOMANAGER:HOTEL]' in coalesce(p_notes,''))>0)
    and coalesce(p_notes,'') !~* '\[\s*RESTOMANAGER\s*:\s*EXTERIEUR\s*\]'
$$;

-- Même projection que #372, dossiers contradictoires exclus. Les helpers sont privés et jamais appelables par la passerelle.
create function hotel_reception_private.desk_reservations_v1(v_restaurant uuid,p_from date,p_days integer)
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
declare v_from date:=coalesce(p_from,(now() at time zone 'Europe/Paris')::date-1);
 v_days integer:=least(greatest(coalesce(p_days,62),1),62);
begin
 return query
 select jsonb_build_object(
   'id',r.id,'type','hotel','client',r.guest_name,'hotelRoom',r.hotel_room,'guests',r.party_size,
   'date',to_char(r.starts_at at time zone 'Europe/Paris','YYYY-MM-DD'),
   'time',to_char(r.starts_at at time zone 'Europe/Paris','HH24:MI'),
   'status',r.status,'details',r.notes,
   'timeChangedByRestaurant',coalesce(last_change.kind='time_changed',false))
 from public.reservations r
 left join lateral (select e.kind from private.rm_reception_events_v1 e
   where e.reservation_id=r.id and e.restaurant_id=v_restaurant
     and e.kind in ('created','time_changed','reception_changed')
   order by e.created_at desc limit 1) last_change on true
 where r.restaurant_id=v_restaurant
   and hotel_reception_private.desk_is_hotel_v1(r.hotel_room,r.notes)
   and r.starts_at>=(v_from::timestamp at time zone 'Europe/Paris')
   and r.starts_at<((v_from+v_days)::timestamp at time zone 'Europe/Paris')
 order by r.starts_at,r.id;
end $$;

create function hotel_reception_private.desk_notifications_v1(v_restaurant uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 return coalesce((select jsonb_agg(x order by x->>'createdAt' desc) from (
  select jsonb_build_object('id',e.id,'kind',e.kind,'createdAt',e.created_at,'readAt',e.read_at,'reservationId',e.reservation_id,
   'reservation',jsonb_build_object('client',r.guest_name,'hotelRoom',r.hotel_room,'guests',r.party_size,
     'date',to_char(r.starts_at at time zone 'Europe/Paris','YYYY-MM-DD'),
     'time',to_char(r.starts_at at time zone 'Europe/Paris','HH24:MI'),
     'previousTime',to_char(e.previous_starts_at at time zone 'Europe/Paris','HH24:MI'))) x
  from private.rm_reception_events_v1 e join public.reservations r on r.id=e.reservation_id and r.restaurant_id=e.restaurant_id
  where e.restaurant_id=v_restaurant and hotel_reception_private.desk_is_hotel_v1(r.hotel_room,r.notes) and e.kind<>'reception_changed' and e.created_at>now()-interval '7 days'
  order by e.created_at desc limit 100) s),'[]'::jsonb);
end $$;

create function hotel_reception_private.desk_read_v1(p_post bytea,p_token bytea,p_action text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  venue uuid;
  employee uuid;
  stamp timestamptz;
  result jsonb;
  denied constant jsonb := '{"ok":false,"code":"denied"}';
begin
  if octet_length(p_post) is distinct from 32 or octet_length(p_token) is distinct from 32
     or p_action is null or p_action not in ('context','reservations','notifications') then
    return denied;
  end if;
  select p.restaurant_id into venue from hotel_reception_private.posts p
    where p.credential_hash=p_post and p.revoked_at is null;
  if venue is null then return denied; end if;
  perform pg_advisory_xact_lock(hashtextextended('hotel-reception-pin-v1:'||venue::text,0));
  stamp := clock_timestamp();
  select s.employee_id into employee
    from hotel_reception_private.sessions s
    join hotel_reception_private.venues v on v.restaurant_id=s.restaurant_id and v.enabled
    join hotel_reception_private.desk_venues d on d.restaurant_id=s.restaurant_id and d.enabled
    join hotel_reception_private.posts p on (p.restaurant_id,p.id)=(s.restaurant_id,s.post_id)
    join hotel_reception_private.profiles e on (e.restaurant_id,e.id)=(s.restaurant_id,s.employee_id)
    where s.restaurant_id=venue and p.credential_hash=p_post and s.token_hash=p_token
      and p.revoked_at is null and e.revoked_at is null and s.expires_at>stamp
    for share of s,v,d,p,e;
  if not found then return denied; end if;

  if p_action='context' then
    result := '{"version":1,"scope":"hotel_reception","booking":false,"placement":false,"tables":false,"notificationsRead":true,"notificationsWrite":false}';
  elsif p_action='reservations' then
    select coalesce(jsonb_agg(item),'[]'::jsonb) into result
      from hotel_reception_private.desk_reservations_v1(venue,null,62) item;
  else
    result := hotel_reception_private.desk_notifications_v1(venue);
  end if;
  return jsonb_build_object('ok',true,'data',result);
end $$;

revoke all on function hotel_reception_private.desk_read_v1(bytea,bytea,text),
  hotel_reception_private.desk_reservations_v1(uuid,date,integer),
  hotel_reception_private.desk_notifications_v1(uuid),
  hotel_reception_private.desk_is_hotel_v1(text,text)
  from public,anon,authenticated,service_role,rm_hotel_reception_gateway;
commit;
