-- Contrat privé à tester sur PostgreSQL jetable. Alternative au contrat v1 de #351.
-- Aucun rôle PostgREST, identifiant SQL utilisable, RPC public ou écriture métier.
begin;

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create role rm_employee_isolation_service nologin noinherit nosuperuser
  nocreatedb nocreaterole noreplication nobypassrls;
create schema employee_isolation_private;
revoke all on schema employee_isolation_private from public, anon, authenticated, service_role;
grant usage on schema employee_isolation_private to rm_employee_isolation_service;

create table employee_isolation_private.employee_module (
  restaurant_id uuid primary key references public.restaurants(id) on delete cascade,
  enabled boolean not null default false
);

-- Le justificatif du poste est un secret aléatoire de 32 octets distinct de Supabase Auth.
-- Seul son condensat entre dans ce contrat, via le service privé.
create table employee_isolation_private.employee_post_identities (
  auth_user uuid primary key references auth.users(id) on delete cascade,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  credential_hash bytea not null unique check (octet_length(credential_hash) = 32),
  revoked_at timestamptz,
  failed_attempts integer not null default 0 check (failed_attempts between 0 and 10),
  last_failure_at timestamptz,
  unique (auth_user, restaurant_id, credential_hash)
);

create table employee_isolation_private.employee_profiles (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 40),
  role text not null check (role in ('host', 'server')),
  -- bcrypt du HMAC-SHA-256 (hex) du PIN, calculé par le service avec une clé hors base.
  pin_hash text not null check (pin_hash ~ '^\$2a\$10\$[./A-Za-z0-9]{53}$'),
  revoked_at timestamptz,
  failed_attempts integer not null default 0 check (failed_attempts between 0 and 5),
  last_failure_at timestamptz,
  unique (restaurant_id, id)
);

create table employee_isolation_private.employee_rank_assignments (
  restaurant_id uuid not null,
  employee_id uuid not null,
  service_day date not null,
  service_key text not null check (service_key in ('lunch', 'dinner')),
  rank_id text not null check (rank_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  primary key (restaurant_id, employee_id, service_day, service_key),
  foreign key (restaurant_id, employee_id)
    references employee_isolation_private.employee_profiles(restaurant_id, id) on delete cascade
);

-- Une seule session par poste. Une rotation du justificatif exige de retirer la session,
-- dans la même transaction, avant de mettre à jour le poste.
create table employee_isolation_private.employee_sessions (
  auth_user uuid primary key,
  restaurant_id uuid not null,
  credential_hash bytea not null,
  employee_id uuid not null,
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  service_day date not null,
  service_key text not null check (service_key in ('lunch', 'dinner')),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  foreign key (auth_user, restaurant_id, credential_hash)
    references employee_isolation_private.employee_post_identities(auth_user, restaurant_id, credential_hash)
    on delete cascade,
  foreign key (restaurant_id, employee_id)
    references employee_isolation_private.employee_profiles(restaurant_id, id) on delete cascade
);

alter table employee_isolation_private.employee_module enable row level security;
alter table employee_isolation_private.employee_post_identities enable row level security;
alter table employee_isolation_private.employee_profiles enable row level security;
alter table employee_isolation_private.employee_rank_assignments enable row level security;
alter table employee_isolation_private.employee_sessions enable row level security;
revoke all on all tables in schema employee_isolation_private
  from public, anon, authenticated, service_role, rm_employee_isolation_service;

create function employee_isolation_private.eligible_post(p_credential_hash bytea)
returns setof employee_isolation_private.employee_post_identities
language sql stable set search_path = '' as $$
  select p.*
  from employee_isolation_private.employee_post_identities p
  join employee_isolation_private.employee_module m using (restaurant_id)
  where octet_length(p_credential_hash) = 32 and p.credential_hash = p_credential_hash
    and m.enabled and p.revoked_at is null
    and not exists (select from public.staff_profiles s where s.user_id = p.auth_user)
$$;

-- Date métier de Paris et découpage de #351. Un service désactivé ou des horaires
-- absents ou invalides donnent zéro ligne. La ligne de référence porte l'identifiant 1.
create function employee_isolation_private.service_at(p_restaurant uuid, p_at timestamptz)
returns table (service_day date, service_key text, starts_at timestamptz, ends_at timestamptz)
language sql stable set search_path = '' as $$
  with hours as (
    select p_at at time zone 'Europe/Paris' as local_at, h.lunch_enabled, h.dinner_enabled,
      h.dinner_start - interval '1 hour' as boundary
    from public.restaurant_hours h where h.restaurant_id = p_restaurant and h.id = 1
  ), service as (
    select case when local_at::time < time '05:00' then local_at::date - 1
      else local_at::date end as day,
      local_at::time >= time '05:00' and local_at::time < boundary as lunch,
      lunch_enabled, dinner_enabled, boundary
    from hours where local_at is not null and boundary between time '11:00' and time '20:00'
  )
  select day, case when lunch then 'lunch' else 'dinner' end,
    (day + case when lunch then time '05:00' else boundary end) at time zone 'Europe/Paris',
    (case when lunch then day + boundary else day + 1 + time '05:00' end) at time zone 'Europe/Paris'
  from service where case when lunch then lunch_enabled else dinner_enabled end
$$;

create function employee_isolation_private.list_profiles(p_credential_hash bytea) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'displayName', p.display_name, 'role', p.role
  ) order by p.display_name, p.id), '[]'::jsonb)
  from employee_isolation_private.eligible_post(p_credential_hash) post
  cross join lateral employee_isolation_private.service_at(post.restaurant_id, statement_timestamp()) service
  join employee_isolation_private.employee_profiles p using (restaurant_id)
  where p.revoked_at is null
$$;

create function employee_isolation_private.open_session(
  p_credential_hash bytea, p_employee uuid, p_pin_proof bytea
) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  post employee_isolation_private.employee_post_identities;
  profile employee_isolation_private.employee_profiles;
  service record;
  at_time timestamptz;
  token text;
  expiry timestamptz;
  pin_matches boolean;
  denied constant jsonb := '{"ok":false,"code":"denied"}';
begin
  -- Sérialise par poste, puis par profil (y compris depuis plusieurs postes).
  select p.* into post
  from employee_isolation_private.employee_post_identities p
  where p.credential_hash = p_credential_hash for update;
  if not found or not exists (select from employee_isolation_private.eligible_post(p_credential_hash)) then
    return denied;
  end if;
  at_time := clock_timestamp();
  if post.failed_attempts = 10 and post.last_failure_at > at_time - interval '15 minutes' then
    return denied;
  end if;
  select * into service from employee_isolation_private.service_at(post.restaurant_id, at_time);
  if not found then return denied; end if;

  select p.* into profile
  from employee_isolation_private.employee_profiles p
  where p.restaurant_id = post.restaurant_id and p.id = p_employee and p.revoked_at is null
  for update;
  at_time := clock_timestamp();

  if octet_length(p_pin_proof) = 32 and profile.id is not null
    and (profile.failed_attempts < 5 or profile.last_failure_at <= at_time - interval '15 minutes') then
    pin_matches := extensions.crypt(encode(p_pin_proof, 'hex'), profile.pin_hash) = profile.pin_hash;
  else
    perform extensions.crypt(repeat('0', 64), extensions.gen_salt('bf', 10));
  end if;

  if pin_matches is not true then
    update employee_isolation_private.employee_post_identities
    set failed_attempts = case when last_failure_at > at_time - interval '15 minutes'
      then least(failed_attempts + 1, 10) else 1 end,
      last_failure_at = at_time
    where auth_user = post.auth_user;
    update employee_isolation_private.employee_profiles
    set failed_attempts = case when last_failure_at > at_time - interval '15 minutes'
      then failed_attempts + 1 else 1 end,
      last_failure_at = at_time
    where id = profile.id and (failed_attempts < 5 or last_failure_at <= at_time - interval '15 minutes');
    return denied;
  end if;

  at_time := clock_timestamp();
  select * into service from employee_isolation_private.service_at(post.restaurant_id, at_time);
  if not found or not exists (select from employee_isolation_private.eligible_post(p_credential_hash)) then
    return denied;
  end if;
  update employee_isolation_private.employee_profiles
  set failed_attempts = 0, last_failure_at = null where id = profile.id;
  expiry := least(at_time + interval '8 hours', service.ends_at);
  token := encode(extensions.gen_random_bytes(32), 'hex');

  delete from employee_isolation_private.employee_sessions where auth_user = post.auth_user;
  insert into employee_isolation_private.employee_sessions (
    auth_user, restaurant_id, credential_hash, employee_id, token_hash, service_day, service_key, expires_at
  ) values (post.auth_user, post.restaurant_id, p_credential_hash, profile.id,
    sha256(convert_to(token, 'UTF8')), service.service_day, service.service_key, expiry);

  return jsonb_build_object('ok', true, 'session', jsonb_build_object('token', token, 'expiresAt', expiry),
    'profile', jsonb_build_object('id', profile.id, 'role', profile.role),
    'service', jsonb_build_object('day', service.service_day, 'key', service.service_key));
end $$;

create function employee_isolation_private.session_context(
  p_credential_hash bytea, p_token_hash bytea, p_at timestamptz
) returns table (
  restaurant_id uuid, employee_id uuid, profile_role text, service_day date, service_key text,
  starts_at timestamptz, ends_at timestamptz
)
language sql stable set search_path = '' as $$
  select s.restaurant_id, s.employee_id, p.role, s.service_day, s.service_key, current_service.starts_at,
    current_service.ends_at
  from employee_isolation_private.eligible_post(p_credential_hash) post
  join employee_isolation_private.employee_sessions s using (auth_user, restaurant_id, credential_hash)
  join employee_isolation_private.employee_profiles p on p.restaurant_id = s.restaurant_id and p.id = s.employee_id
  join lateral employee_isolation_private.service_at(s.restaurant_id, p_at) current_service
    on current_service.service_day = s.service_day and current_service.service_key = s.service_key
  where octet_length(p_token_hash) = 32 and s.token_hash = p_token_hash
    and s.revoked_at is null and s.expires_at > p_at and p.revoked_at is null
$$;

create function employee_isolation_private.close_session(p_credential_hash bytea, p_token_hash bytea)
returns void
language sql volatile security definer set search_path = '' as $$
  update employee_isolation_private.employee_sessions s set revoked_at = statement_timestamp()
  from employee_isolation_private.eligible_post(p_credential_hash) post
  where s.auth_user = post.auth_user and s.restaurant_id = post.restaurant_id
    and s.credential_hash = post.credential_hash and s.token_hash = p_token_hash and s.revoked_at is null
$$;

-- Décision privée pour une action candidate. Tous les éléments nécessaires à la
-- décision sont lus en base, avec un instant commun. Aucune opération métier.
create function employee_isolation_private.can_accompany_at(
  p_credential_hash bytea, p_token_hash bytea, p_reservation uuid, p_at timestamptz
) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select from employee_isolation_private.session_context(p_credential_hash, p_token_hash, p_at) ctx
    join public.reservations r on r.id = p_reservation and r.restaurant_id = ctx.restaurant_id
    join employee_isolation_private.employee_rank_assignments a
      on a.restaurant_id = ctx.restaurant_id and a.employee_id = ctx.employee_id
      and a.service_day = ctx.service_day and a.service_key = ctx.service_key
    join public.live_floor_service_ranks ranks
      on ranks.restaurant_id = a.restaurant_id and ranks.service_day = a.service_day
      and ranks.service_key = a.service_key
    cross join lateral (
      select value as section, count(*) over () as matches
      from jsonb_array_elements(case when jsonb_typeof(ranks.sections) = 'array'
        then ranks.sections else '[]'::jsonb end)
      where jsonb_typeof(value -> 'id') = 'string' and value ->> 'id' = a.rank_id
    ) rank
    where ctx.profile_role = 'server' and rank.matches = 1
      and jsonb_typeof(rank.section -> 'tables') = 'array'
      and r.status in ('reserved', 'confirmed', 'late', 'arrived')
      and r.starts_at >= ctx.starts_at and r.starts_at < ctx.ends_at
      and exists (select from public.reservation_tables rt where rt.reservation_id = r.id)
      and not exists (
        select from public.reservation_tables rt
        left join public.restaurant_tables t
          on t.id = rt.table_id and t.restaurant_id = ctx.restaurant_id and t.active
        where rt.reservation_id = r.id
          and (rt.restaurant_id is distinct from ctx.restaurant_id or t.id is null
            or ((rank.section -> 'tables') ? t.id::text) is not true)
      )
  )
$$;

create function employee_isolation_private.authorize_reservation_action(
  p_credential_hash bytea, p_token_hash bytea, p_action text, p_reservation uuid
) returns boolean
language sql stable security definer set search_path = '' as $$
  select case when p_action = 'accompany' then
    employee_isolation_private.can_accompany_at(p_credential_hash, p_token_hash, p_reservation, statement_timestamp())
    else false end
$$;

revoke all on all functions in schema employee_isolation_private
  from public, anon, authenticated, service_role, rm_employee_isolation_service;
grant execute on function
  employee_isolation_private.list_profiles(bytea),
  employee_isolation_private.open_session(bytea, uuid, bytea),
  employee_isolation_private.close_session(bytea, bytea),
  employee_isolation_private.authorize_reservation_action(bytea, bytea, text, uuid)
to rm_employee_isolation_service;
commit;
