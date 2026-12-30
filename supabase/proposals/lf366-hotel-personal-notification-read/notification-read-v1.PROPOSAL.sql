-- Contrat préparatoire LF366. Aucun grant, RPC publique, inscription Edge ou import des accusés partagés.
begin;
set local search_path=pg_catalog;

create table hotel_reception_private.personal_notification_reads (
  restaurant_id uuid not null,
  employee_id uuid not null,
  event_id uuid not null,
  read_at timestamptz not null,
  primary key (restaurant_id,employee_id,event_id),
  foreign key (restaurant_id,employee_id) references hotel_reception_private.profiles(restaurant_id,id)
);
alter table hotel_reception_private.personal_notification_reads enable row level security;
revoke all on hotel_reception_private.personal_notification_reads
  from public, anon, authenticated, service_role, rm_hotel_reception_gateway;

create function hotel_reception_private.notification_read_v1(
  p_post bytea, p_token bytea, p_action text, p_ids uuid[]
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  venue uuid;
  employee uuid;
  ids uuid[];
  stamp timestamptz;
  denied constant jsonb := '{"ok":false,"code":"denied"}';
begin
  if octet_length(p_post) is distinct from 32 or octet_length(p_token) is distinct from 32 then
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
    join hotel_reception_private.posts p on (p.restaurant_id,p.id)=(s.restaurant_id,s.post_id)
    join hotel_reception_private.profiles e on (e.restaurant_id,e.id)=(s.restaurant_id,s.employee_id)
    where s.restaurant_id=venue and p.credential_hash=p_post and s.token_hash=p_token
      and p.revoked_at is null and e.revoked_at is null and s.expires_at>stamp
    for share of s,v,p,e;
  if not found then return denied; end if;

  if p_action is null or p_action not in ('status','mark-read')
     or p_ids is null or array_ndims(p_ids) is distinct from 1
     or cardinality(p_ids)>100 or array_position(p_ids,null) is not null then
    return '{"ok":false,"code":"invalid"}';
  end if;
  select array_agg(distinct id) into ids from unnest(p_ids) as requested(id);

  -- L'établissement, le dossier, le type et la même fenêtre que le flux #372
  -- sont contrôlés même si l'identifiant transmis était visible auparavant.
  if (select count(*) from (
    select e.id from private.rm_reception_events_v1 e
    join public.reservations r on (r.restaurant_id,r.id)=(e.restaurant_id,e.reservation_id)
    where e.restaurant_id=venue and e.kind in ('created','cancelled','time_changed','arrived')
      and e.created_at>stamp-interval '7 days'
    order by e.created_at desc,e.id desc limit 100
  ) visible where visible.id=any(ids)) <> cardinality(ids) then
    return '{"ok":false,"code":"unavailable"}';
  end if;

  if p_action='mark-read' then
    insert into hotel_reception_private.personal_notification_reads(restaurant_id,employee_id,event_id,read_at)
      select venue,employee,id,stamp from unnest(ids) as requested(id)
      on conflict (restaurant_id,employee_id,event_id) do nothing;
  end if;
  return jsonb_build_object('ok',true,'reads',(
    select jsonb_agg(jsonb_build_object('eventId',requested.id,'readAt',personal.read_at) order by requested.id)
    from unnest(ids) requested(id)
    left join hotel_reception_private.personal_notification_reads personal
      on personal.restaurant_id=venue and personal.employee_id=employee and personal.event_id=requested.id
  ));
end $$;

revoke all on function hotel_reception_private.notification_read_v1(bytea,bytea,text,uuid[])
  from public, anon, authenticated, service_role, rm_hotel_reception_gateway;
commit;
