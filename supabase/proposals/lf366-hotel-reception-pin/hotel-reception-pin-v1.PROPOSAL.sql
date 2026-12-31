-- LF366 — identité Hôtel/Réception. Proposition hors migrations, désarmée à l'installation.
begin;
set local search_path=pg_catalog;

create role rm_hotel_reception_gateway nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
create schema hotel_reception_private authorization postgres;
revoke all on schema hotel_reception_private from public, anon, authenticated, service_role;
grant usage on schema hotel_reception_private to rm_hotel_reception_gateway;

-- Le déploiement de cette proposition ne crée aucune ligne d'armement.
create table hotel_reception_private.venues (
  restaurant_id uuid primary key references public.restaurants(id),
  enabled boolean not null default false
);
create table hotel_reception_private.profiles (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references hotel_reception_private.venues(restaurant_id),
  label text not null check (char_length(label) between 1 and 40),
  pin_hash text not null,
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  revoked_at timestamptz,
  revoked_by uuid,
  failures integer not null default 0 check (failures between 0 and 5),
  failure_window timestamptz,
  unique (restaurant_id,id)
);
create table hotel_reception_private.posts (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references hotel_reception_private.venues(restaurant_id),
  label text not null check (char_length(label) between 1 and 40),
  issued_by uuid not null,
  issued_at timestamptz not null default clock_timestamp(),
  pair_hash bytea unique check (octet_length(pair_hash)=32),
  pair_expires_at timestamptz,
  credential_hash bytea unique check (octet_length(credential_hash)=32),
  revoked_at timestamptz,
  revoked_by uuid,
  failures integer not null default 0 check (failures between 0 and 10),
  failure_window timestamptz,
  check ((pair_hash is null) = (pair_expires_at is null)),
  check (pair_hash is null or credential_hash is null),
  unique (restaurant_id,id)
);
create table hotel_reception_private.sessions (
  post_id uuid primary key,
  restaurant_id uuid not null,
  employee_id uuid not null,
  token_hash bytea not null unique check (octet_length(token_hash)=32),
  expires_at timestamptz not null,
  foreign key (restaurant_id,post_id) references hotel_reception_private.posts(restaurant_id,id),
  foreign key (restaurant_id,employee_id) references hotel_reception_private.profiles(restaurant_id,id)
);
alter table hotel_reception_private.venues enable row level security;
alter table hotel_reception_private.profiles enable row level security;
alter table hotel_reception_private.posts enable row level security;
alter table hotel_reception_private.sessions enable row level security;
revoke all on all tables in schema hotel_reception_private
  from public, anon, authenticated, service_role, rm_hotel_reception_gateway;

-- L'Edge a vérifié le bearer auprès de GoTrue. Le UUID du compte ainsi obtenu et
-- le session_id du même bearer sont revalidés ici. Le tenant n'est jamais fourni par le navigateur.
create function hotel_reception_private.manage(
  p_actor uuid, p_auth_session uuid, p_operation text, p_id uuid, p_label text, p_pin bytea
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  venue uuid;
  profile_id uuid;
  given_label text := nullif(btrim(p_label,E' \t\r\n'),'');
  code text;
  stamp timestamptz;
  denied constant jsonb := '{"ok":false,"code":"denied"}';
begin
  if p_auth_session is null or p_actor is null or p_operation is null
     or p_operation not in ('list','create-profile','rotate-pin','revoke-profile','issue-post','revoke-post') then
    return denied;
  end if;
  select s.restaurant_id into venue from public.staff_profiles s
    where s.user_id=p_actor and s.active and s.role='fb_admin';
  if venue is null then return denied; end if;
  perform pg_advisory_xact_lock(hashtextextended('hotel-reception-pin-v1:'||venue::text,0));
  stamp := clock_timestamp();
  perform 1 from public.staff_profiles s
    where s.user_id=p_actor and s.restaurant_id=venue and s.active and s.role='fb_admin' for share;
  if not found then return denied; end if;
  perform 1 from auth.sessions s
    where s.id=p_auth_session and s.user_id=p_actor and (s.not_after is null or s.not_after>stamp) for share;
  if not found then return denied; end if;
  perform 1 from hotel_reception_private.venues v where v.restaurant_id=venue and v.enabled for share;
  if not found then return denied; end if;

  if p_operation='list' then
    return jsonb_build_object('ok',true,'profiles',coalesce((
      select jsonb_agg(jsonb_build_object('id',id,'label',label) order by label,id) from
        (select id,label from hotel_reception_private.profiles where restaurant_id=venue and revoked_at is null
          order by label,id limit 50) s),'[]'::jsonb),'posts',coalesce((
      select jsonb_agg(jsonb_build_object('id',id,'label',label,'paired',paired) order by label,id) from
        (select id,label,credential_hash is not null as paired from hotel_reception_private.posts
          where restaurant_id=venue and revoked_at is null and
            (credential_hash is not null or pair_expires_at>stamp) order by label,id limit 50) s),'[]'::jsonb));
  elsif p_operation='create-profile' then
    if p_pin is null or octet_length(p_pin)<>32 or given_label is null or char_length(given_label)>40
       or (select count(*) from hotel_reception_private.profiles where restaurant_id=venue and revoked_at is null)>=50 then
      return denied;
    end if;
    insert into hotel_reception_private.profiles(restaurant_id,label,created_by,pin_hash)
      values(venue,given_label,p_actor,extensions.crypt(encode(p_pin,'hex'),extensions.gen_salt('bf',10)))
      returning id into profile_id;
    return jsonb_build_object('ok',true,'id',profile_id);
  elsif p_operation in ('rotate-pin','revoke-profile') then
    if p_operation='rotate-pin' then
      if p_pin is null or octet_length(p_pin)<>32 then return denied; end if;
      update hotel_reception_private.profiles
        set pin_hash=extensions.crypt(encode(p_pin,'hex'),extensions.gen_salt('bf',10)),
          failures=0,failure_window=null where id=p_id and restaurant_id=venue and revoked_at is null;
    else
      update hotel_reception_private.profiles set revoked_at=stamp,revoked_by=p_actor
        where id=p_id and restaurant_id=venue and revoked_at is null;
    end if;
    if not found then return denied; end if;
    delete from hotel_reception_private.sessions where employee_id=p_id and restaurant_id=venue;
  elsif p_operation='issue-post' then
    if given_label is null or char_length(given_label)>40
       or (select count(*) from hotel_reception_private.posts where restaurant_id=venue
          and revoked_at is null and (credential_hash is not null or pair_expires_at>stamp))>=50
       or (select count(*) from hotel_reception_private.posts where restaurant_id=venue
          and issued_at>stamp-interval '1 hour')>=12 then return denied; end if;
    code := encode(extensions.gen_random_bytes(32),'hex');
    insert into hotel_reception_private.posts(restaurant_id,label,issued_by,pair_hash,pair_expires_at)
      values(venue,given_label,p_actor,sha256(convert_to('lf366-hotel-pair-v1:'||code,'UTF8')),stamp+interval '10 min');
    return jsonb_build_object('ok',true,'pairCode',code);
  elsif p_operation='revoke-post' then
    update hotel_reception_private.posts set revoked_at=stamp,revoked_by=p_actor,
      pair_hash=null,pair_expires_at=null,credential_hash=null
      where id=p_id and restaurant_id=venue and revoked_at is null;
    if not found then return denied; end if;
    delete from hotel_reception_private.sessions where post_id=p_id and restaurant_id=venue;
  end if;
  return '{"ok":true}';
end $$;

create function hotel_reception_private.pair(p_hash bytea)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  venue uuid;
  credential text;
  stamp timestamptz;
  denied constant jsonb := '{"ok":false,"code":"denied"}';
begin
  if octet_length(p_hash) is distinct from 32 then return denied; end if;
  select p.restaurant_id into venue from hotel_reception_private.posts p where p.pair_hash=p_hash;
  if venue is null then return denied; end if;
  perform pg_advisory_xact_lock(hashtextextended('hotel-reception-pin-v1:'||venue::text,0));
  stamp := clock_timestamp();
  perform 1 from hotel_reception_private.venues v where v.restaurant_id=venue and v.enabled for share;
  if not found then return denied; end if;
  perform 1 from public.staff_profiles s join hotel_reception_private.posts p on p.issued_by=s.user_id
    where p.pair_hash=p_hash and p.restaurant_id=venue and s.restaurant_id=venue and s.active and s.role='fb_admin'
    for share of s;
  if not found then return denied; end if;
  credential := encode(extensions.gen_random_bytes(32),'hex');
  update hotel_reception_private.posts set
    pair_hash=null,pair_expires_at=null,credential_hash=sha256(convert_to('lf366-hotel-post-v1:'||credential,'UTF8'))
    where restaurant_id=venue and pair_hash=p_hash and pair_expires_at>stamp and revoked_at is null;
  if not found then return denied; end if;
  return jsonb_build_object('ok',true,'credential',credential);
end $$;

-- Confirmation d'identite seule. Un PIN Hôtel ne produit pas de JWT GoTrue.
create function hotel_reception_private.open_session(p_post bytea, p_employee uuid, p_pin bytea)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  venue uuid;
  post hotel_reception_private.posts%rowtype;
  employee hotel_reception_private.profiles%rowtype;
  token text;
  stamp timestamptz;
  until_at timestamptz;
  matches boolean := false;
  denied constant jsonb := '{"ok":false,"code":"denied"}';
begin
  if octet_length(p_post) is distinct from 32 or octet_length(p_pin) is distinct from 32 then return denied; end if;
  select p.restaurant_id into venue from hotel_reception_private.posts p where p.credential_hash=p_post;
  if venue is null then return denied; end if;
  perform pg_advisory_xact_lock(hashtextextended('hotel-reception-pin-v1:'||venue::text,0));
  stamp := clock_timestamp();
  perform 1 from hotel_reception_private.venues v where v.restaurant_id=venue and v.enabled for share;
  if not found then return denied; end if;
  select * into post from hotel_reception_private.posts
    where credential_hash=p_post and restaurant_id=venue and revoked_at is null;
  if not found or (post.failures>=10 and post.failure_window>stamp-interval '15 min') then return denied; end if;
  select * into employee from hotel_reception_private.profiles
    where id=p_employee and restaurant_id=venue and revoked_at is null;
  if employee.id is not null and (employee.failures<5 or employee.failure_window<=stamp-interval '15 min') then
    matches := extensions.crypt(encode(p_pin,'hex'),employee.pin_hash)=employee.pin_hash;
  else
    perform extensions.crypt(encode(p_pin,'hex'),extensions.gen_salt('bf',10));
  end if;

  if matches is not true then
    update hotel_reception_private.posts p set
      failures=case when p.failure_window>stamp-interval '15 min' then p.failures+1 else 1 end,
      failure_window=case when p.failure_window>stamp-interval '15 min' then p.failure_window else stamp end
      where p.id=post.id;
    update hotel_reception_private.profiles e set
      failures=case when e.failure_window>stamp-interval '15 min' then e.failures+1 else 1 end,
      failure_window=case when e.failure_window>stamp-interval '15 min' then e.failure_window else stamp end
      where e.id=employee.id and (e.failures<5 or e.failure_window<=stamp-interval '15 min');
    return denied;
  end if;
  update hotel_reception_private.posts set failures=0,failure_window=null where id=post.id;
  update hotel_reception_private.profiles set failures=0,failure_window=null where id=employee.id;
  token := encode(extensions.gen_random_bytes(32),'hex');
  until_at := clock_timestamp()+interval '8 hours';
  delete from hotel_reception_private.sessions where post_id=post.id;
  insert into hotel_reception_private.sessions(post_id,restaurant_id,employee_id,token_hash,expires_at)
    values(post.id,venue,employee.id,sha256(convert_to('lf366-hotel-session-v1:'||token,'UTF8')),until_at);
  return jsonb_build_object('ok',true,'token',token,'expiresAt',until_at);
end $$;

create function hotel_reception_private.session_state(p_post bytea,p_token bytea)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce((select jsonb_build_object('ok',true,'scope','hotel_reception','expiresAt',s.expires_at,
    'employee',jsonb_build_object('id',e.id,'label',e.label),
    'rights',jsonb_build_object('session',true,'booking',false,'placement',false,'tables',false,
      'install',false,'release',false,'admin',false,'rank',false,'notifications',false))
  from hotel_reception_private.sessions s
  join hotel_reception_private.venues v on v.restaurant_id=s.restaurant_id and v.enabled
  join hotel_reception_private.posts p on (p.restaurant_id,p.id)=(s.restaurant_id,s.post_id)
  join hotel_reception_private.profiles e on (e.restaurant_id,e.id)=(s.restaurant_id,s.employee_id)
  where p.credential_hash=p_post and s.token_hash=p_token and p.revoked_at is null
    and e.revoked_at is null and s.expires_at>statement_timestamp()),'{"ok":false,"code":"denied"}'::jsonb)
$$;

create function hotel_reception_private.close_session(p_post bytea,p_token bytea)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  -- Le jeton fait partie du filtre DELETE : une fermeture retardée ne peut pas
  -- fermer une autre session, même sur le même poste.
  delete from hotel_reception_private.sessions s using hotel_reception_private.posts p
    where (p.restaurant_id,p.id)=(s.restaurant_id,s.post_id)
      and p.credential_hash=p_post and s.token_hash=p_token;
  return '{"ok":true}';
end $$;

revoke all on all functions in schema hotel_reception_private
  from public, anon, authenticated, service_role, rm_hotel_reception_gateway;
grant execute on function hotel_reception_private.manage(uuid,uuid,text,uuid,text,bytea),
  hotel_reception_private.pair(bytea), hotel_reception_private.open_session(bytea,uuid,bytea),
  hotel_reception_private.session_state(bytea,bytea), hotel_reception_private.close_session(bytea,bytea)
  to rm_hotel_reception_gateway;

commit;
