-- RM-RELEASE-05-EMPLOYEE-SERVER — PROPOSITION, NON APPLIQUÉE (aucune base hébergée).
-- Socle serveur des profils employés, droits par rang et PIN à 4 chiffres.
--
-- ÉTAT : DÉSACTIVÉ. Aucune ligne dans private.employee_module => toutes les fonctions
-- répondent « module désactivé » (55000) et l'application garde son comportement actuel
-- (repli : droits du compte Supabase, inchangés).
-- NE PAS ACTIVER tant que les chemins listés dans
-- docs/audits/RM-RELEASE-05_EMPLOYEE_SERVER_20261217.md (§ « Chemins restant à protéger »)
-- ne sont pas bornés : un poste connecté avec un compte fb_admin conserve, hors de ce module,
-- la lecture RLS et les RPC historiques de l'établissement.
--
-- Principes :
--  * Le PIN ne remplace jamais Auth Supabase : chaque appel exige auth.uid() d'un compte
--    fb_admin actif ; une session employé ne fait que RESTREINDRE ce compte, jamais l'étendre.
--  * Le serveur détermine établissement, rôle, rang, service, expiration et capacités.
--  * Réception hôtel (compte 'reception') : refusée ici, ses droits existants sont inchangés.
--  * Rangs : lus dans public.live_floor_service_ranks (persistés par service), sans copie ;
--    seule l'affectation employé -> identifiant de rang est stockée.
--  * PIN haché bcrypt (pgcrypto), tables privées sans aucun droit pour anon/authenticated,
--    essais comptés atomiquement (verrous de ligne), retour générique {ok:false,code:'denied'}.
--  * Jeton de session aléatoire (256 bits) remis une seule fois, stocké haché (SHA-256),
--    lié au compte Auth, à l'établissement et au service ; expiration + révocation.
--  * Toutes les fonctions publiques sont VOLATILE : PostgREST refuse alors GET, donc ni PIN
--    ni jeton ne peuvent passer dans une URL.
begin;
create extension if not exists pgcrypto with schema extensions;

create table private.employee_module (
  restaurant_id uuid primary key references public.restaurants(id) on delete cascade,
  enabled boolean not null default false
);

create table private.employee_profiles (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  display_name text not null check (display_name=btrim(display_name) and char_length(display_name) between 1 and 40),
  role text not null check (role in ('manager','host','server')),
  pin_hash text not null,
  active boolean not null default true,
  revoked_at timestamptz,
  failed_attempts integer not null default 0 check (failed_attempts>=0),
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  unique (restaurant_id,id)
);

create table private.employee_rank_assignments (
  restaurant_id uuid not null,
  service_day date not null,
  service_key text not null check (service_key in ('lunch','dinner')),
  employee_id uuid not null,
  rank_id text not null check (rank_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  primary key (restaurant_id,service_day,service_key,employee_id),
  foreign key (restaurant_id,employee_id) references private.employee_profiles(restaurant_id,id) on delete cascade
);

create table private.employee_sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash bytea not null unique,
  restaurant_id uuid not null,
  employee_id uuid not null,
  auth_user uuid not null,
  service_day date not null,
  service_key text not null check (service_key in ('lunch','dinner')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  foreign key (restaurant_id,employee_id) references private.employee_profiles(restaurant_id,id) on delete cascade
);
create index employee_sessions_employee on private.employee_sessions(employee_id) where revoked_at is null;

create table private.employee_post_throttle (
  auth_user uuid primary key,
  window_start timestamptz not null,
  failures integer not null default 0
);

alter table private.employee_module enable row level security;
alter table private.employee_profiles enable row level security;
alter table private.employee_rank_assignments enable row level security;
alter table private.employee_sessions enable row level security;
alter table private.employee_post_throttle enable row level security;
revoke all on private.employee_module, private.employee_profiles, private.employee_rank_assignments,
  private.employee_sessions, private.employee_post_throttle from public, anon, authenticated;

-- Compte Auth vérifié + module activé. Réception, compte inactif ou anonyme : refus.
create function private.employee_account_context() returns uuid
language plpgsql stable security definer set search_path='' as $$
declare rid uuid := private.staff_restaurant();
begin
  if auth.uid() is null or rid is null or private.current_staff_role() is distinct from 'fb_admin' then
    raise exception 'Accès refusé' using errcode='42501';
  end if;
  if not exists(select from private.employee_module m where m.restaurant_id=rid and m.enabled) then
    raise exception 'Module employés désactivé' using errcode='55000';
  end if;
  return rid;
end $$;

-- Fenêtre d'un service (heure de Paris). Le dîner court jusqu'à 05:00 le lendemain.
create function private.employee_service_window(rid uuid, p_day date, p_key text, out starts_at timestamptz, out ends_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
declare boundary time;
begin
  select h.dinner_start - interval '1 hour' into boundary from public.restaurant_hours h where h.restaurant_id=rid limit 1;
  if boundary is null or boundary not between time '11:00' and time '20:00' then boundary := time '16:00'; end if;
  if p_key='lunch' then
    starts_at := (p_day + time '05:00') at time zone 'Europe/Paris';
    ends_at := (p_day + boundary) at time zone 'Europe/Paris';
  elsif p_key='dinner' then
    starts_at := (p_day + boundary) at time zone 'Europe/Paris';
    ends_at := (p_day + 1 + time '05:00') at time zone 'Europe/Paris';
  else
    raise exception 'Service invalide' using errcode='22023';
  end if;
end $$;

-- Service courant déterminé par le serveur (après minuit => dîner de la veille).
create function private.employee_service_at(rid uuid, p_at timestamptz, out service_day date, out service_key text, out ends_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
declare loc timestamp := p_at at time zone 'Europe/Paris'; w record;
begin
  if loc::time < time '05:00' then
    service_day := loc::date - 1; service_key := 'dinner';
  else
    service_day := loc::date;
    w := private.employee_service_window(rid, service_day, 'lunch');
    service_key := case when p_at < w.ends_at then 'lunch' else 'dinner' end;
  end if;
  ends_at := (private.employee_service_window(rid, service_day, service_key)).ends_at;
end $$;

-- Session employé valide pour CE compte Auth et CET établissement, sinon refus générique.
create function private.employee_session_ctx(p_token text) returns private.employee_sessions
language plpgsql stable security definer set search_path='' as $$
declare rid uuid := private.employee_account_context(); s private.employee_sessions;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'Session employé invalide' using errcode='42501';
  end if;
  select x.* into s from private.employee_sessions x
   where x.token_hash=sha256(convert_to(p_token,'UTF8')) and x.restaurant_id=rid and x.auth_user=auth.uid()
     and x.revoked_at is null and x.expires_at>now();
  if s.id is null or not exists(select from private.employee_profiles p
      where p.id=s.employee_id and p.restaurant_id=rid and p.active and p.revoked_at is null) then
    raise exception 'Session employé invalide' using errcode='42501';
  end if;
  return s;
end $$;

-- Rang de l'employé pour le service de la session : lu dans les rangs persistés (aucune copie).
create function private.employee_session_rank(s private.employee_sessions) returns jsonb
language sql stable security definer set search_path='' as $$
  select sec from private.employee_rank_assignments a
  join public.live_floor_service_ranks r on r.restaurant_id=a.restaurant_id and r.service_day=a.service_day and r.service_key=a.service_key
  cross join lateral jsonb_array_elements(r.sections) sec
  where a.restaurant_id=s.restaurant_id and a.service_day=s.service_day and a.service_key=s.service_key
    and a.employee_id=s.employee_id and sec->>'id'=a.rank_id
  limit 1
$$;

create function private.employee_rights(s private.employee_sessions) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare p private.employee_profiles; rk jsonb; scopes jsonb; can jsonb;
begin
  select * into strict p from private.employee_profiles where id=s.employee_id and restaurant_id=s.restaurant_id;
  rk := case when p.role='server' then private.employee_session_rank(s) end;
  if p.role='manager' then
    scopes := '["all"]';
    can := '{"servicePortfolio":true,"manageEmployees":true,"accompany":true,"install":true,"walkIn":true,"editLayout":true}';
  elsif p.role='host' then
    scopes := '["all"]';
    can := '{"servicePortfolio":false,"manageEmployees":false,"accompany":true,"install":true,"walkIn":true,"editLayout":false}';
  elsif rk is not null then
    scopes := '["mine"]';
    can := '{"servicePortfolio":false,"manageEmployees":false,"accompany":true,"install":true,"walkIn":false,"editLayout":false}';
  else -- serveur sans rang pour ce service : repli sans donnée ni action
    scopes := '[]';
    can := '{"servicePortfolio":false,"manageEmployees":false,"accompany":false,"install":false,"walkIn":false,"editLayout":false}';
  end if;
  return jsonb_build_object(
    'contract','rm-employee-rights/1',
    'employeeId',p.id, 'displayName',p.display_name, 'role',p.role,
    'roleLabel',case p.role when 'manager' then 'Responsable de salle' when 'host' then 'Accueil restaurant' else 'Serveur·se' end,
    'rank',case when rk is null then null else jsonb_build_object('id',rk->>'id','name',rk->>'name','color',rk->>'color') end,
    'scopes',scopes, 'defaultScope',scopes->>0, 'can',can,
    'service',jsonb_build_object('day',s.service_day,'key',s.service_key),
    'expiresAt',s.expires_at);
end $$;

create function private.employee_pin_ok(p_pin text) returns boolean
language sql immutable set search_path='' as $$
  select p_pin ~ '^[0-9]{4}$' and p_pin !~ '^(.)\1{3}$'
     and p_pin not in ('0123','1234','2345','3456','4567','5678','6789','9876','8765','7654','6543','5432','4321','3210')
$$;

-- Ouverture d'une session par PIN. Réponse générique en cas d'échec (jamais d'exception
-- pour un PIN faux, sinon le compteur d'essais serait annulé avec la transaction).
create function private.employee_open_session_v1(p_employee uuid, p_pin text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare rid uuid := private.employee_account_context(); p private.employee_profiles;
  th private.employee_post_throttle; ok boolean := false; svc record; tok text; s private.employee_sessions;
begin
  -- Fenêtre glissante de 15 min par compte Auth (poste) : 10 échecs max, tous profils confondus.
  insert into private.employee_post_throttle as t(auth_user,window_start,failures) values(auth.uid(),now(),0)
  on conflict (auth_user) do update set
    window_start=case when t.window_start<now()-interval '15 minutes' then now() else t.window_start end,
    failures=case when t.window_start<now()-interval '15 minutes' then 0 else t.failures end
  returning * into th;
  select * into p from private.employee_profiles x where x.id=p_employee and x.restaurant_id=rid for update;
  if p.id is not null and p_pin ~ '^[0-9]{4}$' then
    ok := extensions.crypt(p_pin, p.pin_hash)=p.pin_hash;
  else
    perform extensions.crypt('0000', extensions.gen_salt('bf',10)); -- même coût, profil inconnu ou PIN mal formé
  end if;
  ok := ok and p.active and p.revoked_at is null and (p.locked_until is null or p.locked_until<=now()) and th.failures<10;
  if ok is not true then
    update private.employee_post_throttle set failures=failures+1 where auth_user=auth.uid();
    if p.id is not null and (p.locked_until is null or p.locked_until<=now()) then
      update private.employee_profiles set
        failed_attempts=case when failed_attempts+1>=5 then 0 else failed_attempts+1 end,
        locked_until=case when failed_attempts+1>=5 then now()+interval '15 minutes' else null end
      where id=p.id;
    end if;
    return '{"ok":false,"code":"denied"}'::jsonb;
  end if;
  update private.employee_profiles set failed_attempts=0, locked_until=null where id=p.id;
  svc := private.employee_service_at(rid, now());
  -- Une seule session active par employé et par poste.
  update private.employee_sessions set revoked_at=now() where employee_id=p.id and auth_user=auth.uid() and revoked_at is null;
  tok := encode(extensions.gen_random_bytes(32),'hex');
  insert into private.employee_sessions(token_hash,restaurant_id,employee_id,auth_user,service_day,service_key,expires_at)
  values(sha256(convert_to(tok,'UTF8')),rid,p.id,auth.uid(),svc.service_day,svc.service_key,least(now()+interval '8 hours',svc.ends_at))
  returning * into s;
  return jsonb_build_object('ok',true,'session',jsonb_build_object('token',tok,'expiresAt',s.expires_at),'rights',private.employee_rights(s));
end $$;

create function private.employee_rights_v1(p_token text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
begin return private.employee_rights(private.employee_session_ctx(p_token)); end $$;

create function private.employee_close_session_v1(p_token text) returns void
language plpgsql volatile security definer set search_path='' as $$
declare s private.employee_sessions := private.employee_session_ctx(p_token);
begin update private.employee_sessions set revoked_at=now() where id=s.id; end $$;

-- Liste pour le sélecteur de profils : noms, rôle, rang du service courant. Aucun état d'essai.
create function private.employee_profiles_v1() returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare rid uuid := private.employee_account_context(); svc record;
begin
  svc := private.employee_service_at(rid, now());
  return coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'displayName',p.display_name,
      'roleLabel',case p.role when 'manager' then 'Responsable de salle' when 'host' then 'Accueil restaurant' else 'Serveur·se' end,
      'rankName',coalesce(sec->>'name',''),'rankColor',sec->>'color') order by p.display_name)
    from private.employee_profiles p
    left join private.employee_rank_assignments a on a.employee_id=p.id and a.restaurant_id=rid
      and a.service_day=svc.service_day and a.service_key=svc.service_key
    left join public.live_floor_service_ranks r on r.restaurant_id=rid and r.service_day=svc.service_day and r.service_key=svc.service_key
    left join lateral (select e from jsonb_array_elements(r.sections) e where e->>'id'=a.rank_id limit 1) x(sec) on true
    where p.restaurant_id=rid and p.active and p.revoked_at is null),'[]'::jsonb);
end $$;

-- Dossiers du service, bornés par le serveur selon la portée autorisée.
-- `proposals` reste vide : les propositions (#349) devront être filtrées par
-- private.employee_scope_tables() avant d'être ajoutées ici.
create function private.employee_scope_tables(s private.employee_sessions) returns text[]
language plpgsql stable security definer set search_path='' as $$
declare rk jsonb := private.employee_session_rank(s);
begin
  if rk is null then return '{}'; end if;
  return array(select jsonb_array_elements_text(rk->'tables'));
end $$;

create function private.employee_service_arrivals_v1(p_token text, p_scope text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare s private.employee_sessions := private.employee_session_ctx(p_token); rights jsonb := private.employee_rights(s);
  w record; tabs text[]; rk_id text;
begin
  if p_scope is null or not (rights->'scopes') ? p_scope then
    raise exception 'Portée refusée' using errcode='42501';
  end if;
  w := private.employee_service_window(s.restaurant_id, s.service_day, s.service_key);
  if p_scope='mine' then tabs := private.employee_scope_tables(s); rk_id := rights->'rank'->>'id'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id',r.id,'name',r.guest_name,'pax',r.party_size,
      'time',to_char(r.starts_at at time zone 'Europe/Paris','HH24:MI'),
      'origin',case when r.hotel_room is not null or r.walkin_type='hotel' then 'hotel' else 'ext' end,
      'room',r.hotel_room,
      'state',case r.status when 'arrived' then 'arrived' else 'expected' end,
      'rankIds',case when p_scope='mine' then jsonb_build_array(rk_id) else coalesce((
          select jsonb_agg(distinct sec->>'id') from public.live_floor_service_ranks lr
          cross join lateral jsonb_array_elements(lr.sections) sec
          where lr.restaurant_id=s.restaurant_id and lr.service_day=s.service_day and lr.service_key=s.service_key
            and exists(select from public.reservation_tables rt where rt.reservation_id=r.id
                       and sec->'tables' ? rt.table_id::text)),'[]'::jsonb) end,
      'proposals','[]'::jsonb) order by r.starts_at, r.id)
    from public.reservations r
    where r.restaurant_id=s.restaurant_id
      and r.status in ('reserved','confirmed','late','arrived')
      and r.starts_at>=w.starts_at and r.starts_at<w.ends_at
      and (p_scope='all' or exists(select from public.reservation_tables rt
           where rt.reservation_id=r.id and rt.restaurant_id=s.restaurant_id and rt.table_id::text=any(tabs)))),
    '[]'::jsonb);
end $$;

-- Administration : session Responsable obligatoire. Amorçage : sans session, un compte
-- fb_admin ne peut créer qu'un premier Responsable tant qu'aucun n'est actif.
create function private.employee_manager_ctx(p_token text) returns uuid
language plpgsql volatile security definer set search_path='' as $$
declare rid uuid := private.employee_account_context(); s private.employee_sessions;
begin
  if p_token is null then return null; end if;
  s := private.employee_session_ctx(p_token);
  if not exists(select from private.employee_profiles p where p.id=s.employee_id and p.role='manager') then
    raise exception 'Action réservée au responsable' using errcode='42501';
  end if;
  return rid;
end $$;

create function private.employee_save_profile_v1(p_token text, p_employee uuid, p_name text, p_role text, p_pin text) returns uuid
language plpgsql volatile security definer set search_path='' as $$
declare rid uuid := private.employee_account_context(); mgr uuid := private.employee_manager_ctx(p_token); saved uuid;
begin
  if mgr is null then
    perform 1 from public.restaurants where id=rid for no key update; -- amorçage sérialisé par établissement
    if p_employee is not null or p_role is distinct from 'manager' or exists(select from private.employee_profiles
        where restaurant_id=rid and role='manager' and active and revoked_at is null) then
      raise exception 'Action réservée au responsable' using errcode='42501';
    end if;
  end if;
  if p_name is null or p_role is null or p_role not in ('manager','host','server') then
    raise exception 'Profil invalide' using errcode='22023';
  end if;
  if p_pin is not null and not private.employee_pin_ok(p_pin) then
    raise exception 'Code à 4 chiffres trop simple ou invalide' using errcode='22023';
  end if;
  if p_employee is null then
    if p_pin is null then raise exception 'Code requis' using errcode='22023'; end if;
    insert into private.employee_profiles(restaurant_id,display_name,role,pin_hash)
    values(rid,btrim(p_name),p_role,extensions.crypt(p_pin,extensions.gen_salt('bf',10))) returning id into saved;
  else
    update private.employee_profiles set display_name=btrim(p_name), role=p_role,
      pin_hash=coalesce(extensions.crypt(p_pin,extensions.gen_salt('bf',10)),pin_hash),
      failed_attempts=case when p_pin is null then failed_attempts else 0 end,
      locked_until=case when p_pin is null then locked_until end
    where id=p_employee and restaurant_id=rid and revoked_at is null returning id into saved;
    if saved is null then raise exception 'Profil introuvable' using errcode='42501'; end if;
    -- Changement de rôle ou de code : les sessions ouvertes sont révoquées.
    update private.employee_sessions set revoked_at=now() where employee_id=saved and revoked_at is null;
  end if;
  return saved;
end $$;

create function private.employee_revoke_v1(p_token text, p_employee uuid) returns void
language plpgsql volatile security definer set search_path='' as $$
declare rid uuid := private.employee_manager_ctx(p_token);
begin
  if rid is null then raise exception 'Action réservée au responsable' using errcode='42501'; end if;
  update private.employee_profiles set active=false, revoked_at=now() where id=p_employee and restaurant_id=rid;
  if not found then raise exception 'Profil introuvable' using errcode='42501'; end if;
  update private.employee_sessions set revoked_at=now() where employee_id=p_employee and revoked_at is null;
end $$;

create function private.employee_assign_rank_v1(p_token text, p_employee uuid, p_day date, p_service text, p_rank text) returns void
language plpgsql volatile security definer set search_path='' as $$
declare rid uuid := private.employee_manager_ctx(p_token);
begin
  if rid is null then raise exception 'Action réservée au responsable' using errcode='42501'; end if;
  if not exists(select from private.employee_profiles where id=p_employee and restaurant_id=rid and role='server' and active and revoked_at is null) then
    raise exception 'Profil introuvable' using errcode='42501';
  end if;
  if p_rank is null then
    delete from private.employee_rank_assignments where restaurant_id=rid and service_day=p_day and service_key=p_service and employee_id=p_employee;
    return;
  end if;
  if not exists(select from public.live_floor_service_ranks r cross join lateral jsonb_array_elements(r.sections) sec
      where r.restaurant_id=rid and r.service_day=p_day and r.service_key=p_service and sec->>'id'=p_rank) then
    raise exception 'Rang inconnu pour ce service' using errcode='22023';
  end if;
  insert into private.employee_rank_assignments values(rid,p_day,p_service,p_employee,p_rank)
  on conflict (restaurant_id,service_day,service_key,employee_id) do update set rank_id=excluded.rank_id;
end $$;

-- Façades exposées (security invoker), même convention que live_floor_*.
create function public.employee_open_session_v1(p_employee uuid, p_pin text) returns jsonb
language sql volatile security invoker set search_path='' as $$ select private.employee_open_session_v1(p_employee,p_pin) $$;
create function public.employee_rights_v1(p_token text) returns jsonb
language sql volatile security invoker set search_path='' as $$ select private.employee_rights_v1(p_token) $$;
create function public.employee_close_session_v1(p_token text) returns void
language sql volatile security invoker set search_path='' as $$ select private.employee_close_session_v1(p_token) $$;
create function public.employee_profiles_v1() returns jsonb
language sql volatile security invoker set search_path='' as $$ select private.employee_profiles_v1() $$;
create function public.employee_service_arrivals_v1(p_token text, p_scope text) returns jsonb
language sql volatile security invoker set search_path='' as $$ select private.employee_service_arrivals_v1(p_token,p_scope) $$;
create function public.employee_save_profile_v1(p_token text, p_employee uuid, p_name text, p_role text, p_pin text) returns uuid
language sql volatile security invoker set search_path='' as $$ select private.employee_save_profile_v1(p_token,p_employee,p_name,p_role,p_pin) $$;
create function public.employee_revoke_v1(p_token text, p_employee uuid) returns void
language sql volatile security invoker set search_path='' as $$ select private.employee_revoke_v1(p_token,p_employee) $$;
create function public.employee_assign_rank_v1(p_token text, p_employee uuid, p_day date, p_service text, p_rank text) returns void
language sql volatile security invoker set search_path='' as $$ select private.employee_assign_rank_v1(p_token,p_employee,p_day,p_service,p_rank) $$;

-- Aucune fonction n'est exécutable par défaut ; seules les entrées prévues le sont pour authenticated.
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','private') and p.proname like 'employee\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;
grant execute on function
  private.employee_open_session_v1(uuid,text), public.employee_open_session_v1(uuid,text),
  private.employee_rights_v1(text), public.employee_rights_v1(text),
  private.employee_close_session_v1(text), public.employee_close_session_v1(text),
  private.employee_profiles_v1(), public.employee_profiles_v1(),
  private.employee_service_arrivals_v1(text,text), public.employee_service_arrivals_v1(text,text),
  private.employee_save_profile_v1(text,uuid,text,text,text), public.employee_save_profile_v1(text,uuid,text,text,text),
  private.employee_revoke_v1(text,uuid), public.employee_revoke_v1(text,uuid),
  private.employee_assign_rank_v1(text,uuid,date,text,text), public.employee_assign_rank_v1(text,uuid,date,text,text)
to authenticated;
commit;
