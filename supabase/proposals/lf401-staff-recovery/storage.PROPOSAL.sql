-- LF401 isolated proposal. The login role and operational wiring require separate review.
begin;
create role lf401_recovery_backend nologin;
create schema lf401_private;
revoke all on schema lf401_private from public, anon, authenticated, service_role;
grant usage on schema lf401_private to lf401_recovery_backend;

create table lf401_private.budgets (
 key text primary key,
 expires timestamptz not null,
 used integer not null check (used > 0)
);
create table lf401_private.jobs (
 id bigint generated always as identity primary key,
 sealed text not null,
 expires timestamptz not null
);
create table lf401_private.proofs (
 digest text primary key check (digest ~ '^[0-9a-f]{64}$'),
 kind text not null check (kind in ('link','grant')),
 origin text not null,
 sealed text not null,
 expires timestamptz not null
);
alter table lf401_private.budgets enable row level security;
alter table lf401_private.jobs enable row level security;
alter table lf401_private.proofs enable row level security;
revoke all on all tables in schema lf401_private from public, anon, authenticated, service_role;
grant select,insert,update,delete on lf401_private.budgets to lf401_recovery_backend;
grant select,insert,delete on lf401_private.jobs,lf401_private.proofs to lf401_recovery_backend;
grant update (expires) on lf401_private.jobs,lf401_private.proofs to lf401_recovery_backend;
create policy recovery_budget on lf401_private.budgets for all to lf401_recovery_backend using (true) with check (true);
create policy recovery_job on lf401_private.jobs for all to lf401_recovery_backend using (true) with check (true);
create policy recovery_proof on lf401_private.proofs for all to lf401_recovery_backend using (true) with check (true);

-- Exact current Auth identity; a Root entry always excludes the identity.
-- The write guard locks the membership and the Root registry until GoTrue answers.
create function lf401_private.active_staff(p_email text,p_user uuid,p_write boolean)
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare matched uuid;
begin
 if p_email is null or p_email<>lower(btrim(p_email))
    or split_part(p_email,'@',2) in ('accounts.restomanager.example.com','restomanager.example.com')
    or (p_write and p_user is null) then
  return null;
 end if;
 if p_write then
  lock table public.platform_admins in share mode;
  perform 1 from public.staff_profiles where user_id=p_user for share;
 end if;
 select u.id into strict matched
 from auth.users u
 join public.staff_profiles s on s.user_id=u.id
 where lower(u.email)=p_email and (p_user is null or u.id=p_user)
   and u.email_confirmed_at is not null and u.deleted_at is null and not u.is_sso_user
   and not u.is_anonymous and (u.banned_until is null or u.banned_until<=clock_timestamp())
   and s.active and s.restaurant_id is not null and s.role in ('reception','fb_admin')
   and not exists(select from public.platform_admins r where r.user_id=u.id);
 return matched;
exception when no_data_found or too_many_rows then return null;
end $$;
revoke all on function lf401_private.active_staff(text,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function lf401_private.active_staff(text,uuid,boolean) to lf401_recovery_backend;
commit;
