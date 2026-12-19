-- Install after employee-isolation-v1 and the existing DEV service engine.
-- Access remains closed until both gateway and venue are explicitly enabled.
begin;

do $$
begin
  if to_regprocedure('private.express_check_tables_v2(uuid,uuid[],integer,tstzrange,timestamptz,uuid)') is null
    or to_regprocedure('private.rm_ops_seat_span(timestamptz,timestamptz,timestamptz)') is null
    or not exists(select from pg_attribute where attrelid='public.reservations'::regclass and attname='edit_version' and not attisdropped) then
    raise exception 'Le moteur de Coup de feu DEV est requis.';
  end if;
end $$;

-- The operator supplies inert Auth identities. Enrollment never attaches an
-- existing staff or customer identity and issues no Supabase Auth credential.
create table employee_isolation_private.employee_post_pool (
  auth_user uuid primary key references auth.users(id) on delete cascade,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade
);
alter table employee_isolation_private.employee_post_pool enable row level security;
alter table employee_isolation_private.employee_post_identities
  add column label text not null default 'Poste',
  add column pair_hash bytea unique check (octet_length(pair_hash)=32),
  add column pair_expires_at timestamptz,
  add constraint employee_pairing_state check ((pair_hash is null)=(pair_expires_at is null));

create table employee_isolation_private.employee_claims (
  reservation_id uuid primary key references public.reservations(id) on delete cascade,
  token_hash bytea not null references employee_isolation_private.employee_sessions(token_hash) on delete cascade,
  expires_at timestamptz not null
);
alter table employee_isolation_private.employee_claims enable row level security;
create table employee_isolation_private.employee_actions (
  id bigint generated always as identity primary key,
  restaurant_id uuid not null,
  employee_id uuid not null,
  post_id uuid not null,
  reservation_id uuid not null,
  action text not null check (action in ('accompany','install','release')),
  recorded_at timestamptz not null default clock_timestamp()
);
alter table employee_isolation_private.employee_actions enable row level security;
revoke all on all tables in schema employee_isolation_private
  from public, anon, authenticated, service_role, rm_employee_isolation_service;

create or replace function employee_isolation_private.eligible_post(p_credential_hash bytea)
returns setof employee_isolation_private.employee_post_identities
language sql stable set search_path = '' as $$
  select p.*
  from employee_isolation_private.employee_post_identities p
  join employee_isolation_private.employee_module m using (restaurant_id)
  where octet_length(p_credential_hash)=32 and p.credential_hash=p_credential_hash
    and m.enabled and p.revoked_at is null and p.pair_hash is null
    and not exists(select from public.staff_profiles s where s.user_id=p.auth_user)
$$;

create function employee_isolation_private.redeem_post(p_pair bytea)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  station employee_isolation_private.employee_post_identities;
  credential text;
begin
  if octet_length(p_pair) is distinct from 32 then return '{"ok":false,"code":"denied"}'; end if;
  select p.* into station from employee_isolation_private.employee_post_identities p
    where p.pair_hash=p_pair for update;
  if not found or station.revoked_at is not null or station.pair_expires_at<=clock_timestamp()
    or not exists(select from employee_isolation_private.employee_module
      where restaurant_id=station.restaurant_id and enabled)
    or exists(select from public.staff_profiles where user_id=station.auth_user) then
    return '{"ok":false,"code":"denied"}';
  end if;
  credential := encode(extensions.gen_random_bytes(32),'hex');
  update employee_isolation_private.employee_post_identities
    set credential_hash=sha256(convert_to(credential,'UTF8')),pair_hash=null,pair_expires_at=null
    where auth_user=station.auth_user;
  return jsonb_build_object('ok',true,'credential',credential);
end $$;

create function employee_isolation_private.manager_venue(p_actor uuid) returns uuid
language sql stable set search_path = '' as $$
  select s.restaurant_id from public.staff_profiles s
  join employee_isolation_private.employee_module m using (restaurant_id)
  where s.user_id = p_actor and s.active and s.role = 'fb_admin' and m.enabled
$$;

create function employee_isolation_private.rank_sections(p_venue uuid, p_day date, p_service text)
returns setof jsonb language sql stable set search_path = '' as $$
  select item.value from public.live_floor_service_ranks r
  cross join lateral jsonb_array_elements(r.sections) item
  where r.restaurant_id=p_venue and r.service_day=p_day and r.service_key=p_service
$$;

create function employee_isolation_private.manage(
  p_actor uuid, p_action text, p_id uuid, p_name text, p_rank text, p_address text, p_proof bytea
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  venue uuid := employee_isolation_private.manager_venue(p_actor);
  frame record;
  post_id uuid;
  pair_code text;
  name text := btrim(p_name);
  denied constant jsonb := '{"ok":false,"code":"denied"}';
begin
  if venue is null then return denied; end if;
  perform pg_advisory_xact_lock(hashtextextended('restaurant-mutation-v1:'||venue::text,0));
  perform 1 from public.staff_profiles where user_id=p_actor for share;
  perform 1 from employee_isolation_private.employee_module where restaurant_id=venue for share;
  if employee_isolation_private.manager_venue(p_actor) is distinct from venue then return denied; end if;
  select * into frame from employee_isolation_private.service_at(venue, clock_timestamp());

  case p_action
  when 'list' then
    return jsonb_build_object('ok',true,
      'service',jsonb_build_object('day',frame.service_day,'key',frame.service_key),
      'ranks',coalesce((select jsonb_agg(jsonb_build_object('id',s->>'id','name',s->>'name'))
        from employee_isolation_private.rank_sections(venue,frame.service_day,frame.service_key) s), '[]'::jsonb),
      'profiles',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'name',e.display_name,'rank',a.rank_id)
        order by e.display_name,e.id)
        from employee_isolation_private.employee_profiles e
        left join employee_isolation_private.employee_rank_assignments a
          on a.restaurant_id=venue and a.employee_id=e.id and a.service_day=frame.service_day and a.service_key=frame.service_key
        where e.restaurant_id=venue and e.revoked_at is null), '[]'::jsonb),
      'posts',coalesce((select jsonb_agg(jsonb_build_object('id',p.auth_user,'name',p.label,
        'state',case when p.pair_hash is null then 'active' when p.pair_expires_at>clock_timestamp() then 'pending' else 'expired' end)
        order by p.label,p.auth_user)
        from employee_isolation_private.employee_post_identities p where p.restaurant_id=venue and p.revoked_at is null), '[]'::jsonb));
  when 'enroll' then
    if char_length(name) not between 1 and 40 or name is null then return denied; end if;
    select pool.auth_user into post_id from employee_isolation_private.employee_post_pool pool
      where pool.restaurant_id=venue
        and not exists(select from employee_isolation_private.employee_post_identities p where p.auth_user=pool.auth_user)
        and not exists(select from public.staff_profiles s where s.user_id=pool.auth_user)
      order by pool.auth_user limit 1 for update of pool;
    if post_id is null then return '{"ok":false,"code":"no_station"}'; end if;
    pair_code := encode(extensions.gen_random_bytes(32),'hex');
    insert into employee_isolation_private.employee_post_identities
      (auth_user,restaurant_id,credential_hash,label,pair_hash,pair_expires_at)
      values(post_id,venue,extensions.gen_random_bytes(32),name,sha256(convert_to(pair_code,'UTF8')),clock_timestamp()+interval '10 minutes');
    return jsonb_build_object('ok',true,'pairCode',pair_code);
  when 'rotate-post' then
    perform 1 from employee_isolation_private.employee_post_identities
      where auth_user=p_id and restaurant_id=venue and revoked_at is null for update;
    if not found then return denied; end if;
    delete from employee_isolation_private.employee_sessions where auth_user=p_id and restaurant_id=venue;
    pair_code := encode(extensions.gen_random_bytes(32),'hex');
    update employee_isolation_private.employee_post_identities set credential_hash=extensions.gen_random_bytes(32),
      pair_hash=sha256(convert_to(pair_code,'UTF8')),pair_expires_at=clock_timestamp()+interval '10 minutes',
      failed_attempts=0,last_failure_at=null where auth_user=p_id;
    return jsonb_build_object('ok',true,'pairCode',pair_code);
  when 'revoke-post' then
    update employee_isolation_private.employee_post_identities set revoked_at=clock_timestamp(),pair_hash=null,pair_expires_at=null
      where auth_user=p_id and restaurant_id=venue and revoked_at is null;
    if not found then return denied; end if;
    delete from employee_isolation_private.employee_sessions where auth_user=p_id and restaurant_id=venue;
  when 'create-profile' then
    if name is null or char_length(name) not between 1 and 40 or octet_length(p_proof) is distinct from 32 then
      return denied;
    end if;
    insert into employee_isolation_private.employee_profiles(restaurant_id,display_name,role,pin_hash)
      values(venue,name,'server',extensions.crypt(encode(p_proof,'hex'),extensions.gen_salt('bf',10)));
  when 'rename-profile' then
    if name is null or char_length(name) not between 1 and 40 then return denied; end if;
    update employee_isolation_private.employee_profiles set display_name=name
      where id=p_id and restaurant_id=venue and role='server' and revoked_at is null;
    if not found then return denied; end if;
  when 'reset-pin' then
    if octet_length(p_proof) is distinct from 32 then return denied; end if;
    update employee_isolation_private.employee_profiles
      set pin_hash=extensions.crypt(encode(p_proof,'hex'),extensions.gen_salt('bf',10)), failed_attempts=0,last_failure_at=null
      where id=p_id and restaurant_id=venue and role='server' and revoked_at is null;
    if not found then return denied; end if;
    delete from employee_isolation_private.employee_sessions where restaurant_id=venue and employee_id=p_id;
  when 'revoke-profile' then
    update employee_isolation_private.employee_profiles set revoked_at=clock_timestamp()
      where id=p_id and restaurant_id=venue and role='server' and revoked_at is null;
    if not found then return denied; end if;
    delete from employee_isolation_private.employee_sessions where restaurant_id=venue and employee_id=p_id;
  when 'assign-rank' then
    if frame.service_day is null or p_address is distinct from (frame.service_day::text||':'||frame.service_key)
      or not exists(select from employee_isolation_private.employee_profiles
        where id=p_id and restaurant_id=venue and role='server' and revoked_at is null) then return denied; end if;
    perform 1 from public.live_floor_service_ranks
      where restaurant_id=venue and service_day=frame.service_day and service_key=frame.service_key for share;
    if p_rank is null then
      delete from employee_isolation_private.employee_rank_assignments
        where (restaurant_id,employee_id,service_day,service_key)=(venue,p_id,frame.service_day,frame.service_key);
    elsif (select count(*) from employee_isolation_private.rank_sections(venue,frame.service_day,frame.service_key) s
      where s->>'id'=p_rank)=1 then
      insert into employee_isolation_private.employee_rank_assignments(restaurant_id,employee_id,service_day,service_key,rank_id)
        values(venue,p_id,frame.service_day,frame.service_key,p_rank)
        on conflict(restaurant_id,employee_id,service_day,service_key) do update set rank_id=excluded.rank_id;
    else return denied;
    end if;
    delete from employee_isolation_private.employee_claims c
      using employee_isolation_private.employee_sessions es
      where c.token_hash=es.token_hash and es.restaurant_id=venue and es.employee_id=p_id;
  else return denied;
  end case;
  return '{"ok":true}';
end $$;

-- Returns a single server-owned scope. A missing rank or a closed service
-- yields no tables, cards or notifications.
create function employee_isolation_private.work_scope(p_post bytea,p_token bytea,p_at timestamptz)
returns table(restaurant_id uuid,employee_id uuid,display_name text,service_day date,service_key text,
  starts_at timestamptz,ends_at timestamptz, section jsonb)
language sql stable set search_path = '' as $$
  select ctx.restaurant_id,ctx.employee_id,e.display_name,ctx.service_day,ctx.service_key,ctx.starts_at,ctx.ends_at,
    (select case when count(*)=1 then jsonb_agg(s)->0 end
     from employee_isolation_private.employee_rank_assignments a
     cross join lateral employee_isolation_private.rank_sections(a.restaurant_id,a.service_day,a.service_key) s
     where (a.restaurant_id,a.employee_id,a.service_day,a.service_key)
       =(ctx.restaurant_id,ctx.employee_id,ctx.service_day,ctx.service_key)
       and s->>'id'=a.rank_id)
  from employee_isolation_private.session_context(p_post,p_token,p_at) ctx
  join employee_isolation_private.employee_profiles e on e.id=ctx.employee_id
  join public.restaurant_hours hours on hours.restaurant_id=ctx.restaurant_id and hours.id=1
  where ctx.profile_role='server'
    and (hours.weekly_schedule -> ((array['monday','tuesday','wednesday','thursday','friday','saturday','sunday'])
      [extract(isodow from ctx.service_day)::integer]) -> ctx.service_key -> 'enabled') = 'true'::jsonb
    and not exists(select from public.service_closures c
    where c.restaurant_id=ctx.restaurant_id and c.service_date=ctx.service_day)
$$;

create function employee_isolation_private.scoped_tables(p_venue uuid,p_section jsonb)
returns table(id uuid,label text,room_id uuid,room_name text,seats integer)
language sql stable set search_path = '' as $$
  select t.id,t.label,m.id,m.name,t.seats
  from public.restaurant_tables t join public.restaurant_rooms m
    on m.id=t.room_id and m.restaurant_id=t.restaurant_id and m.active
  where t.restaurant_id=p_venue and t.active and (p_section->'tables') ? t.id::text
$$;

create function employee_isolation_private.scoped_reservations(
  p_venue uuid,p_from timestamptz,p_to timestamptz,p_section jsonb
) returns table(id uuid,guest_name text,hotel_room text,party_size integer,starts_at timestamptz,
  ends_at timestamptz,seated_at timestamptz,status text,version uuid,table_ids uuid[],walkin_type text,service_notes text)
language sql stable set search_path = '' as $$
  with allowed_tables as materialized (select id from employee_isolation_private.scoped_tables(p_venue,p_section))
  select r.id,r.guest_name,r.hotel_room,r.party_size,r.starts_at,r.ends_at,r.seated_at,r.status,r.edit_version, a.ids,r.walkin_type,r.notes
  from public.reservations r
  join lateral (
    select array_agg(rt.table_id order by rt.table_id) ids
    from public.reservation_tables rt left join allowed_tables t on t.id=rt.table_id
    where rt.reservation_id=r.id
    having count(*)>0 and bool_and(t.id is not null and rt.restaurant_id=p_venue)
  ) a on true
  where r.restaurant_id=p_venue and r.starts_at>=p_from and r.starts_at<p_to
    and r.status in ('reserved','confirmed','late','arrived','seated')
$$;

create function employee_isolation_private.snapshot_at(p_post bytea,p_token bytea,p_at timestamptz)
returns jsonb language sql stable set search_path = '' as $$
  with scope as (select * from employee_isolation_private.work_scope(p_post,p_token,p_at)),
  tables as materialized (
    select t.* from scope s cross join lateral employee_isolation_private.scoped_tables(s.restaurant_id,s.section) t
  ), dossiers as materialized (
    select r.* from scope s cross join lateral employee_isolation_private.scoped_reservations(
      s.restaurant_id,s.starts_at,s.ends_at,s.section) r
  )
  select coalesce((select jsonb_build_object(
    'ok',true,'at',p_at,'service',jsonb_build_object('day',s.service_day,'key',s.service_key,'from',s.starts_at,'to',s.ends_at),
    'rights',jsonb_build_object('employeeId',s.employee_id,'displayName',s.display_name,'roleLabel','Serveur',
      'rank',s.section-'tables','scopes',case when s.section is null then '[]'::jsonb else '["mine"]'::jsonb end,
      'defaultScope','mine','can',jsonb_build_object('accompany',s.section is not null,'install',s.section is not null)),
    'tables',coalesce((select jsonb_agg(to_jsonb(t) order by t.room_name,t.label) from tables t),'[]'::jsonb),
    'plan',(select jsonb_build_object('version',1,
      'rooms',coalesce((select jsonb_agg(room) from jsonb_array_elements(p.published->'rooms') room
        where exists(select from tables t where t.room_id::text=room->>'id')),'[]'::jsonb),
      'pos',coalesce((select jsonb_object_agg(k,v) from jsonb_each(p.published->'pos') pos(k,v)
        where exists(select from tables t where 't-'||t.id::text=k and t.room_id::text=v->>'room')),'{}'::jsonb),
      'sections','[]'::jsonb,'decor','[]'::jsonb)
      from public.live_floor_plans p where p.restaurant_id=s.restaurant_id and p.published is not null and s.section is not null),
    'links',coalesce((select jsonb_agg(jsonb_build_array(f.table_a,f.table_b)) from public.table_fusion_links f
      join tables a on a.id=f.table_a join tables b on b.id=f.table_b where f.restaurant_id=s.restaurant_id),'[]'::jsonb),
    'counts',jsonb_build_object('waiting',(select count(*) from dossiers where status<>'seated'),
      'seated',(select count(*) from dossiers where status='seated')),
    'reservations',coalesce((select jsonb_agg(to_jsonb(r)||jsonb_build_object(
      'claimed',valid.token_hash is not null,'own_claim',valid.token_hash=p_token) order by r.starts_at,r.id)
      from dossiers r left join lateral (
        select c.token_hash from employee_isolation_private.employee_claims c
        join employee_isolation_private.employee_sessions session using (token_hash)
        join employee_isolation_private.employee_profiles e on e.id=session.employee_id and e.revoked_at is null
        where c.reservation_id=r.id and c.expires_at>p_at and session.revoked_at is null and session.expires_at>p_at
          and session.service_day=s.service_day and session.service_key=s.service_key
      ) valid on true),'[]'::jsonb),
    'notifications',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'reservationId',d.id,'kind',a.kind)
      order by a.created_at,a.id) from (
        select id,reservation_id,restaurant_id,created_at,read_at,'change' as kind from public.reservation_change_alerts
        union all
        select id,reservation_id,restaurant_id,created_at,read_at,'new' from public.fb_reservation_alerts
      ) a join dossiers d on d.id=a.reservation_id
      where a.restaurant_id=s.restaurant_id and a.created_at>=s.starts_at and a.read_at is null),'[]'::jsonb))
    from scope s),'{"ok":false,"code":"denied"}'::jsonb)
$$;

create function employee_isolation_private.snapshot(p_post bytea,p_token bytea)
returns jsonb language sql stable security definer set search_path = '' as $$
  select employee_isolation_private.snapshot_at(p_post,p_token,statement_timestamp())
$$;

create function employee_isolation_private.act(
  p_post bytea,p_token bytea,p_action text,p_reservation uuid,p_version uuid
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  denied constant jsonb := '{"ok":false,"code":"denied"}';
  conflict constant jsonb := '{"ok":false,"code":"conflict"}';
  post record;
  scope record;
  reservation record;
  stamp timestamptz;
  other_claim boolean;
begin
  if p_action is null or p_action not in ('accompany','install','release','cancel-claim') or p_version is null then return denied; end if;
  select * into post from employee_isolation_private.eligible_post(p_post);
  if not found then return denied; end if;
  perform pg_advisory_xact_lock(hashtextextended('restaurant-mutation-v1:'||post.restaurant_id::text,0));
  perform 1 from employee_isolation_private.employee_module where restaurant_id=post.restaurant_id for share;
  perform 1 from employee_isolation_private.employee_post_identities where auth_user=post.auth_user for update;
  perform 1 from employee_isolation_private.employee_sessions where token_hash=p_token and auth_user=post.auth_user for update;
  if not found then return denied; end if;
  perform 1 from employee_isolation_private.employee_profiles
    where id=(select employee_id from employee_isolation_private.employee_sessions where token_hash=p_token) for share;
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
  if p_action='cancel-claim' then
    delete from employee_isolation_private.employee_claims where reservation_id=p_reservation and token_hash=p_token;
    return '{"ok":true}';
  end if;
  if (p_action='release') is distinct from (reservation.status='seated') then return conflict; end if;
  if p_action<>'release' and not employee_isolation_private.can_accompany_at(p_post,p_token,p_reservation,stamp) then
    return denied;
  end if;

  select c.token_hash is distinct from p_token into other_claim
    from employee_isolation_private.employee_claims c
    join employee_isolation_private.employee_sessions session using(token_hash)
    join employee_isolation_private.employee_profiles e on e.id=session.employee_id and e.revoked_at is null
    where c.reservation_id=p_reservation and c.expires_at>stamp and session.revoked_at is null
      and session.expires_at>stamp and session.service_day=scope.service_day and session.service_key=scope.service_key;
  if other_claim then return conflict; end if;

  if p_action='accompany' then
    insert into employee_isolation_private.employee_claims(reservation_id,token_hash,expires_at)
      values(p_reservation,p_token,least(scope.ends_at,stamp+interval '2 minutes'))
      on conflict(reservation_id) do update set token_hash=excluded.token_hash,expires_at=excluded.expires_at;
    update public.reservations set status='arrived',arrived_at=coalesce(arrived_at,stamp),updated_at=stamp
      where id=p_reservation and restaurant_id=scope.restaurant_id and status<>'arrived';
  elsif p_action='install' then
    if other_claim is distinct from false then return conflict; end if;
    -- The employee can keep the existing assignment only. The same guard as
    -- Coup de feu rechecks the full window, capacity, holds and physical occupancy.
    perform private.express_check_tables_v2(scope.restaurant_id,reservation.table_ids,reservation.party_size,
      private.rm_ops_seat_span(reservation.starts_at,reservation.ends_at,stamp),stamp,p_reservation);
    update public.reservations set status='seated',seated_at=stamp,updated_at=stamp
      where id=p_reservation and restaurant_id=scope.restaurant_id;
    delete from employee_isolation_private.employee_claims where reservation_id=p_reservation;
  else
    update public.reservations set status='released',released_at=stamp,updated_at=stamp
      where id=p_reservation and restaurant_id=scope.restaurant_id;
    delete from employee_isolation_private.employee_claims where reservation_id=p_reservation;
  end if;
  insert into employee_isolation_private.employee_actions(restaurant_id,employee_id,post_id,reservation_id,action)
    values(scope.restaurant_id,scope.employee_id,post.auth_user,p_reservation,p_action);
  return '{"ok":true}';
exception
  when exclusion_violation or serialization_failure or check_violation or invalid_parameter_value
    then return '{"ok":false,"code":"conflict"}';
  when insufficient_privilege then return '{"ok":false,"code":"denied"}';
end $$;

revoke all on all functions in schema employee_isolation_private from public, anon, authenticated, service_role;
grant execute on function employee_isolation_private.redeem_post(bytea),employee_isolation_private.manage(uuid,text,uuid,text,text,text,bytea),
  employee_isolation_private.snapshot(bytea,bytea),employee_isolation_private.act(bytea,bytea,text,uuid,uuid)
  to rm_employee_isolation_service;
commit;
