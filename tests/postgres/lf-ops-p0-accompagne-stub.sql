-- LF-OPS-P0 (#404) — catalogue minimal FICTIF pour exécuter la proposition shared-claims-v1
-- sur un Postgres local jetable (sans Supabase). Reproduit uniquement les signatures et les
-- comportements utilisés : verrou express v1, révision, sessions PIN et act simplifié.
do $roles$ begin
 if not exists(select from pg_roles where rolname='anon') then create role anon; end if;
 if not exists(select from pg_roles where rolname='authenticated') then create role authenticated; end if;
 if not exists(select from pg_roles where rolname='service_role') then create role service_role; end if;
 if not exists(select from pg_roles where rolname='rm_employee_isolation_service') then create role rm_employee_isolation_service; end if;
end $roles$;
create schema auth; create schema private; create schema employee_isolation_private;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
create function private.current_staff_role() returns text language sql stable as $$ select nullif(current_setting('test.role',true),'') $$;
create function private.staff_restaurant() returns uuid language sql stable as $$ select nullif(current_setting('test.venue',true),'')::uuid $$;
create table public.restaurant_service_changes(restaurant_id uuid primary key,revision bigint not null default 1);
create function private.rm012_sync_api() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('revision',coalesce((select revision::text from public.restaurant_service_changes where restaurant_id=private.staff_restaurant()),'0')) $$;
create function private.lock_express_service_v1(p_revision text) returns uuid language plpgsql security invoker set search_path='' as $$
declare venue uuid;
begin
 if auth.uid() is null or private.current_staff_role() is distinct from 'fb_admin' then
  raise exception 'Action réservée à l’équipe du restaurant.' using errcode='42501',detail='FORBIDDEN'; end if;
 venue:=private.staff_restaurant();
 perform pg_advisory_xact_lock(hashtextextended('restaurant-mutation-v1:'||venue::text,0));
 if p_revision is null or p_revision is distinct from (private.rm012_sync_api()->>'revision') then
  raise exception 'Le service a changé.' using errcode='40001',detail='STALE_VERSION'; end if;
 return venue;
end $$;
create table public.reservations(id uuid primary key,restaurant_id uuid not null,status text not null,
 edit_version uuid not null default gen_random_uuid(),starts_at timestamptz not null,walkin_type text,
 seated_at timestamptz,updated_at timestamptz);
create function private.bump() returns trigger language plpgsql as $$ begin new.edit_version:=gen_random_uuid();return new; end $$;
create trigger bump before update on public.reservations for each row execute function private.bump();
create table employee_isolation_private.employee_profiles(id uuid primary key,revoked_at timestamptz);
create table employee_isolation_private.employee_sessions(token_hash bytea primary key,employee_id uuid not null,
 revoked_at timestamptz,expires_at timestamptz not null);
create table employee_isolation_private.employee_claims(
 reservation_id uuid primary key references public.reservations(id) on delete cascade,
 token_hash bytea not null references employee_isolation_private.employee_sessions(token_hash) on delete cascade,
 expires_at timestamptz not null);
-- act simplifié : mêmes lectures de prise en charge, même upsert, même traduction d’erreurs.
create function employee_isolation_private.act(p_post bytea,p_token bytea,p_action text,p_reservation uuid,p_version uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare stamp timestamptz:=clock_timestamp();other_claim boolean;reservation record;
begin
 select * into reservation from public.reservations where id=p_reservation for update;
 if reservation.edit_version is distinct from p_version then return '{"ok":false,"code":"conflict"}'; end if;
 if p_action='cancel-claim' then
  delete from employee_isolation_private.employee_claims where reservation_id=p_reservation and token_hash=p_token;
  return '{"ok":true}'; end if;
 select c.token_hash is distinct from p_token into other_claim from employee_isolation_private.employee_claims c
  join employee_isolation_private.employee_sessions session using(token_hash)
  where c.reservation_id=p_reservation and c.expires_at>stamp and session.revoked_at is null and session.expires_at>stamp;
 if other_claim then return '{"ok":false,"code":"conflict"}'; end if;
 if p_action='accompany' then
  insert into employee_isolation_private.employee_claims(reservation_id,token_hash,expires_at)
   values(p_reservation,p_token,stamp+interval '2 minutes')
   on conflict(reservation_id) do update set token_hash=excluded.token_hash,expires_at=excluded.expires_at;
  update public.reservations set status='arrived' where id=p_reservation and status<>'arrived';
 elsif p_action='install' then
  if other_claim is distinct from false then return '{"ok":false,"code":"conflict"}'; end if;
  update public.reservations set status='seated',seated_at=stamp where id=p_reservation;
  delete from employee_isolation_private.employee_claims where reservation_id=p_reservation;
 end if;
 return '{"ok":true}';
exception when exclusion_violation or serialization_failure or check_violation or invalid_parameter_value
 then return '{"ok":false,"code":"conflict"}';
end $$;
