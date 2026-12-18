-- Assertions sur le catalogue de test et des données entièrement fictives.
create schema employee_test;
grant usage on schema employee_test to anon, authenticated, service_role, rm_employee_isolation_service;
create function employee_test.id(p_group integer, p_number integer) returns uuid
language sql immutable return (p_group || '0000000-0000-4000-8000-' || lpad(p_number::text, 12, '0'))::uuid;
create function employee_test.digest(p_kind text, p_number integer) returns bytea
language sql immutable return sha256(convert_to(p_kind || p_number, 'UTF8'));
-- Exercise the isolated SQL contract with opaque proofs, generated per test run.
create table employee_test.proofs (id integer primary key, proof bytea not null);
insert into employee_test.proofs select n, extensions.gen_random_bytes(32) from generate_series(1, 5) n;
create function employee_test.pin_proof(p_fixture integer) returns bytea
language sql stable security definer set search_path = ''
return (select proof from employee_test.proofs where id=p_fixture);
create function employee_test.ok(p_condition boolean, p_case text) returns text
language plpgsql as $$
begin
  if p_condition is not true then raise exception 'Échec : %', p_case; end if;
  return 'OK · ' || p_case;
end $$;
create function employee_test.denied(p_statement text) returns boolean
language plpgsql as $$
begin
  execute p_statement;
  return false;
exception when insufficient_privilege then return true;
end $$;

insert into public.restaurants (id, name)
select employee_test.id(1, n), 'Établissement fictif ' || n from generate_series(1, 2) n;
update public.restaurant_hours set lunch_enabled = true, dinner_enabled = true;
insert into auth.users (id) select employee_test.id(2, n) from generate_series(1, 7) n;
insert into public.staff_profiles (user_id, restaurant_id, display_name, role, active) values
  (employee_test.id(2, 4), employee_test.id(1, 1), 'Responsable fictif', 'fb_admin', true),
  (employee_test.id(2, 5), employee_test.id(1, 1), 'Réception fictive', 'reception', true),
  (employee_test.id(2, 6), employee_test.id(1, 1), 'Profil historique inactif', 'fb_admin', false);
insert into employee_isolation_private.employee_module (restaurant_id)
select id from public.restaurants;
insert into employee_isolation_private.employee_post_identities (auth_user, restaurant_id, credential_hash)
select employee_test.id(2, n), employee_test.id(1, case n when 3 then 2 else 1 end),
  employee_test.digest('poste fictif', n)
from generate_series(1, 7) n;
insert into employee_isolation_private.employee_profiles (id, restaurant_id, display_name, role, pin_hash)
select employee_test.id(9, n), employee_test.id(1, case n when 4 then 2 else 1 end),
  'Profil fictif ' || n, case n when 2 then 'host' else 'server' end,
  extensions.crypt(encode(employee_test.pin_proof(n), 'hex'), extensions.gen_salt('bf', 10))
from generate_series(1, 4) n;

set role rm_employee_isolation_service;
select employee_test.ok(
  employee_isolation_private.list_profiles(employee_test.digest('poste fictif', 1)) = '[]'
  and employee_isolation_private.open_session(employee_test.digest('poste fictif', 1),
    employee_test.id(9, 1), employee_test.pin_proof(1)) = '{"ok":false,"code":"denied"}',
  'module désactivé par défaut');
reset role;

update employee_isolation_private.employee_module set enabled = true;
insert into public.restaurant_rooms (id, name, restaurant_id) values
  (employee_test.id(3, 1), 'Salle fictive A', employee_test.id(1, 1)),
  (employee_test.id(3, 2), 'Salle fictive B', employee_test.id(1, 2));
insert into public.restaurant_tables (id, room_id, label, seats, restaurant_id)
select employee_test.id(4, n), employee_test.id(3, r), 'Table ' || n, 4, employee_test.id(1, r)
from (values (1, 1), (2, 1), (3, 2)) fixture(n, r);

select service_day, service_key from employee_isolation_private.service_at(employee_test.id(1, 1), now()) \gset
insert into public.live_floor_service_ranks (restaurant_id, service_day, service_key, revision, sections)
select employee_test.id(1, 1), day, service, 1, jsonb_build_array(
  jsonb_build_object('id', 'rang-a', 'tables', jsonb_build_array(employee_test.id(4, 1))),
  jsonb_build_object('id', 'rang-b', 'tables', jsonb_build_array(employee_test.id(4, 2))))
from (values (:'service_day'::date, :'service_key'), (date '2040-01-02', 'dinner')) s(day, service);
insert into employee_isolation_private.employee_rank_assignments
  (restaurant_id, employee_id, service_day, service_key, rank_id)
select employee_test.id(1, 1), employee_test.id(9, 1), service_day, service_key, 'rang-a'
from public.live_floor_service_ranks;

insert into public.reservations (id, restaurant_id, guest_name, party_size, starts_at, ends_at, status)
select employee_test.id(5, n), employee_test.id(1, r), 'Hôte fictif ' || n, 2, start_at,
  start_at + interval '1 hour', status
from employee_isolation_private.service_at(employee_test.id(1, 1), now()) service
cross join lateral (values
  (1, 1, service.starts_at + interval '30 minutes', 'confirmed'),
  (2, 1, service.starts_at + interval '30 minutes', 'confirmed'),
  (3, 1, service.starts_at + interval '30 minutes', 'confirmed'),
  (4, 1, service.ends_at, 'confirmed'),
  (5, 2, service.starts_at + interval '30 minutes', 'confirmed'),
  (6, 1, service.starts_at + interval '30 minutes', 'confirmed'),
  (7, 1, timestamptz '2040-01-03 00:30 Europe/Paris', 'confirmed'),
  (8, 1, service.starts_at + interval '30 minutes', 'cancelled')
) fixture(n, r, start_at, status);
insert into public.reservation_tables (reservation_id, table_id, restaurant_id)
select employee_test.id(5, b), employee_test.id(4, t), employee_test.id(1, r)
from (values (1,1,1), (2,2,1), (3,1,1), (3,2,1), (4,1,1), (5,3,2), (7,1,1), (8,1,1)) fixture(b,t,r);

select employee_test.ok(
  not pg_has_role('rm_employee_isolation_service', 'authenticated', 'member')
  and not pg_has_role('rm_employee_isolation_service', 'service_role', 'member')
  and not pg_has_role('rm_employee_isolation_service', 'resto_service_writer', 'member')
  and not pg_has_role('authenticator', 'rm_employee_isolation_service', 'member')
  and exists (select from pg_roles where rolname = 'rm_employee_isolation_service'
    and not (rolcanlogin or rolinherit or rolbypassrls or rolsuper or rolcreaterole)),
  'principal privé sans connexion, héritage privilégié ni accès PostgREST');
select employee_test.ok(
  (select count(*) = 5 and bool_and(c.relrowsecurity and not has_table_privilege(
    'rm_employee_isolation_service', c.oid, 'SELECT, INSERT, UPDATE, DELETE'))
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'employee_isolation_private' and c.relkind = 'r'),
  'RLS sur chacune des cinq tables privées sans droits directs pour le service');

set role anon;
select employee_test.ok(employee_test.denied(
  'select employee_isolation_private.list_profiles(null)'), 'rôle anonyme refusé côté base');
reset role;

set role service_role;
select employee_test.ok(employee_test.denied(
  'select employee_isolation_private.list_profiles(null)'), 'rôle API service_role refusé côté base');
reset role;

set role authenticated;
select set_config('request.jwt.claim.sub', employee_test.id(2, 4)::text, false) as manager_claim \gset
select employee_test.ok((select count(*) from public.reservations) = 7
  and has_function_privilege('public.install_walkin_group_v3(uuid[],integer,text,text)', 'execute')
  and employee_test.denied('select employee_isolation_private.list_profiles(null)'),
  'Responsable historique : lecture et droit métier conservés, contrat privé inaccessible');
select set_config('request.jwt.claim.sub', employee_test.id(2, 5)::text, false) as reception_claim \gset
select employee_test.ok((select count(*) from public.reservations) = 7
  and employee_test.denied('select employee_isolation_private.list_profiles(null)'),
  'Réception historique : lecture conservée, contrat privé inaccessible');
select set_config('request.jwt.claim.sub', employee_test.id(2, 1)::text, false) as employee_claim \gset
select employee_test.ok((select count(*) from public.reservations) = 0
  and employee_test.denied('select employee_isolation_private.list_profiles(null)'),
  'identité Auth dédiée : aucun accès au contrat via authenticated, aucune ligne métier');
reset role;
reset request.jwt.claim.sub;

set role rm_employee_isolation_service;
select employee_test.ok(employee_test.denied('select * from public.reservations')
  and employee_test.denied('update public.restaurant_hours set duration = 1')
  and employee_test.denied('select public.install_walkin_group_v3(null, null, null, null)')
  and employee_test.denied('select * from employee_isolation_private.employee_profiles')
  and employee_test.denied('select employee_isolation_private.can_accompany_at(null, null, null, now())'),
  'rôle de service : tables privées, lecture directe et droits Responsable refusés');
select employee_test.ok(
  jsonb_array_length(employee_isolation_private.list_profiles(employee_test.digest('poste fictif', 1))) = 3
  and jsonb_array_length(employee_isolation_private.list_profiles(employee_test.digest('poste fictif', 3))) = 1
  and not exists (
    select from generate_series(4, 6) n
    where employee_isolation_private.list_profiles(employee_test.digest('poste fictif', n)) <> '[]'
  ), 'profils limités à l’établissement, identités historiques actives et inactives exclues');

select employee_test.ok(employee_isolation_private.open_session(employee_test.digest('poste fictif', 3),
  employee_test.id(9, 1), employee_test.pin_proof(1)) = '{"ok":false,"code":"denied"}',
  'un poste ne peut pas ouvrir le profil d’un autre établissement');
select employee_isolation_private.open_session(employee_test.digest('poste fictif', 1), employee_test.id(9, 1),
  employee_test.pin_proof(1)) as login \gset
select (:'login'::jsonb #>> '{session,token}') as token \gset
select sha256(convert_to(:'token', 'UTF8')) as token_hash \gset
select employee_test.ok(:'login'::jsonb ->> 'ok' = 'true'
  and :'login'::jsonb #>> '{service,key}' = :'service_key' and length(:'token') = 64,
  'PIN valide et session opaque liée au service courant');
select employee_test.ok(employee_isolation_private.authorize_reservation_action(
  employee_test.digest('poste fictif', 1), :'token_hash', 'accompany', employee_test.id(5, 1)),
  'serveur : réservation du service courant sur la table de son rang');
select employee_test.ok(not exists (
  select from (values (2), (3), (4), (5), (6), (8)) b(n)
  where employee_isolation_private.authorize_reservation_action(
    employee_test.digest('poste fictif', 1), :'token_hash', 'accompany', employee_test.id(5, n))
), 'autre rang, tables mixtes, autre service ou établissement, sans table et annulée refusés');
select employee_test.ok(not exists (
  select from (values (2), (3)) site(n)
  where employee_isolation_private.authorize_reservation_action(
    employee_test.digest('poste fictif', n), :'token_hash', 'accompany', employee_test.id(5, 1))
) and not employee_isolation_private.authorize_reservation_action(
  employee_test.digest('poste fictif', 1), :'token_hash', 'manageEmployees', employee_test.id(5, 1)),
  'jeton lié au poste, action Responsable refusée par le contrat');

select sha256(convert_to(employee_isolation_private.open_session(employee_test.digest('poste fictif', 2),
  employee_test.id(9, 2), employee_test.pin_proof(2)) #>> '{session,token}', 'UTF8')) as host_token \gset
select employee_test.ok(:'host_token'::bytea is not null and not employee_isolation_private.authorize_reservation_action(
  employee_test.digest('poste fictif', 2), :'host_token', 'accompany', employee_test.id(5, 1)),
  'accueil restaurant : PIN accepté, action réservée au serveur de ce rang');
reset role;

update public.restaurant_tables set active = false where id = employee_test.id(4, 1);
set role rm_employee_isolation_service;
select employee_test.ok(not employee_isolation_private.authorize_reservation_action(
  employee_test.digest('poste fictif', 1), :'token_hash', 'accompany', employee_test.id(5, 1)),
  'désactivation de la table prise en compte immédiatement');
reset role;
update public.restaurant_tables set active = true where id = employee_test.id(4, 1);
update employee_isolation_private.employee_rank_assignments set rank_id = 'rang-disparu'
where service_day = :'service_day' and service_key = :'service_key';
set role rm_employee_isolation_service;
select employee_test.ok(not employee_isolation_private.authorize_reservation_action(
  employee_test.digest('poste fictif', 1), :'token_hash', 'accompany', employee_test.id(5, 1)),
  'rang retiré après l’ouverture de session');
reset role;
update employee_isolation_private.employee_rank_assignments set rank_id = 'rang-a'
where service_day = :'service_day' and service_key = :'service_key';

update employee_isolation_private.employee_profiles set revoked_at = now() where id = employee_test.id(9, 1);
set role rm_employee_isolation_service;
select employee_test.ok(not employee_isolation_private.authorize_reservation_action(
  employee_test.digest('poste fictif', 1), :'token_hash', 'accompany', employee_test.id(5, 1)),
  'profil révoqué après l’ouverture de session');
reset role;
update employee_isolation_private.employee_profiles set revoked_at = null where id = employee_test.id(9, 1);

update public.restaurant_hours set lunch_enabled = false, dinner_enabled = false
where restaurant_id = employee_test.id(1, 1);
set role rm_employee_isolation_service;
select employee_test.ok(not employee_isolation_private.authorize_reservation_action(
  employee_test.digest('poste fictif', 1), :'token_hash', 'accompany', employee_test.id(5, 1)),
  'service courant désactivé après l’ouverture de session');
reset role;
update public.restaurant_hours set lunch_enabled = true, dinner_enabled = true
where restaurant_id = employee_test.id(1, 1);

set role rm_employee_isolation_service;
select sha256(convert_to(employee_isolation_private.open_session(employee_test.digest('poste fictif', 1),
  employee_test.id(9, 1), employee_test.pin_proof(1)) #>> '{session,token}', 'UTF8')) as rotated_token \gset
select employee_test.ok(employee_isolation_private.authorize_reservation_action(
  employee_test.digest('poste fictif', 1), :'rotated_token', 'accompany', employee_test.id(5, 1))
  and not employee_isolation_private.authorize_reservation_action(
    employee_test.digest('poste fictif', 1), :'token_hash', 'accompany', employee_test.id(5, 1)),
  'une nouvelle session rend l’ancien jeton inutilisable');
reset role;

select employee_test.ok(
  (select token_hash = :'rotated_token' and expires_at <= service.ends_at and expires_at <= now() + interval '8 hours'
    from employee_isolation_private.employee_sessions s
    cross join lateral employee_isolation_private.service_at(s.restaurant_id, now()) service
    where s.auth_user = employee_test.id(2, 1)),
  'seul le condensat du jeton est conservé et l’expiration est bornée');
\set token_hash :rotated_token

update employee_isolation_private.employee_post_identities set revoked_at = now() where auth_user = employee_test.id(2, 1);
set role rm_employee_isolation_service;
select employee_test.ok(employee_isolation_private.list_profiles(employee_test.digest('poste fictif', 1)) = '[]'
  and not employee_isolation_private.authorize_reservation_action(
    employee_test.digest('poste fictif', 1), :'token_hash', 'accompany', employee_test.id(5, 1)),
  'poste révoqué : profil et session immédiatement inaccessibles');
reset role;
update employee_isolation_private.employee_post_identities set revoked_at = null where auth_user = employee_test.id(2, 1);
update employee_isolation_private.employee_sessions set expires_at = statement_timestamp()
where auth_user = employee_test.id(2, 1);
set role rm_employee_isolation_service;
select employee_test.ok(not employee_isolation_private.authorize_reservation_action(
  employee_test.digest('poste fictif', 1), :'token_hash', 'accompany', employee_test.id(5, 1)),
  'session expirée refusée');
select employee_isolation_private.close_session(employee_test.digest('poste fictif', 2), :'host_token');
reset role;
select employee_test.ok(not exists (select from employee_isolation_private.session_context(
  employee_test.digest('poste fictif', 2), :'host_token', statement_timestamp())), 'fermeture de session');

update employee_isolation_private.employee_sessions
set service_day = date '2040-01-02', service_key = 'dinner', expires_at = timestamptz '2040-01-03 08:00 Europe/Paris'
where auth_user = employee_test.id(2, 1);
select employee_test.ok(employee_isolation_private.can_accompany_at(
  employee_test.digest('poste fictif', 1), :'token_hash', employee_test.id(5, 7),
  timestamptz '2040-01-03 01:00 Europe/Paris')
  and not employee_isolation_private.can_accompany_at(
    employee_test.digest('poste fictif', 1), :'token_hash', employee_test.id(5, 7),
    timestamptz '2040-01-03 05:00 Europe/Paris'),
  'après minuit : même dîner et même rang, refus à la bascule de 05 h même sans expiration');
update public.restaurant_hours set dinner_start = time '22:30', dinner_end = time '23:30'
where restaurant_id = employee_test.id(1, 1);
select employee_test.ok(not employee_isolation_private.can_accompany_at(
  employee_test.digest('poste fictif', 1), :'token_hash', employee_test.id(5, 7),
  timestamptz '2040-01-03 01:00 Europe/Paris'),
  'borne de service hors du découpage pris en charge : refus sans horaire de secours');
update public.restaurant_hours set dinner_start = time '19:00', dinner_end = time '21:30'
where restaurant_id = employee_test.id(1, 1);

set role rm_employee_isolation_service;
select employee_test.ok(employee_isolation_private.open_session(employee_test.digest('poste fictif', 7),
  employee_test.id(9, 3), employee_test.pin_proof(5)) = '{"ok":false,"code":"denied"}',
  'échec PIN générique');
do $$
begin
  for i in 1..4 loop
    perform employee_isolation_private.open_session(employee_test.digest('poste fictif', 7),
      employee_test.id(9, 3), employee_test.pin_proof(5));
  end loop;
end $$;
select employee_test.ok(employee_isolation_private.open_session(employee_test.digest('poste fictif', 2),
  employee_test.id(9, 3), employee_test.pin_proof(3)) = '{"ok":false,"code":"denied"}',
  'cinq échecs verrouillent le profil pour tous les postes');
do $$
begin
  for i in 1..5 loop
    perform employee_isolation_private.open_session(employee_test.digest('poste fictif', 7),
      employee_test.id(9, 9), employee_test.pin_proof(5));
  end loop;
end $$;
select employee_test.ok(employee_isolation_private.open_session(employee_test.digest('poste fictif', 7),
  employee_test.id(9, 1), employee_test.pin_proof(1)) = '{"ok":false,"code":"denied"}',
  'dix échecs verrouillent le poste, y compris les profils inconnus');
reset role;
select employee_test.ok(
  (select failed_attempts = 5 from employee_isolation_private.employee_profiles where id = employee_test.id(9, 3))
  and (select failed_attempts = 10 from employee_isolation_private.employee_post_identities
       where auth_user = employee_test.id(2, 7)),
  'compteurs persistés et bornés');
