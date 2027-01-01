-- #173 lot 1 — carte du jour. Proposition HORS migrations, NON APPLIQUÉE, sans activation.
-- Lecture publique et limite d'appels sont posées FERMÉES : aucun rôle ne peut les exécuter.
-- Aucune table, fonction, politique ou déclencheur existant n'est modifié. Ajouts sur l'existant :
--   lecture de 3 + 2 + 3 colonnes, 6 politiques SELECT réservées aux rôles du menu, et le droit
--   d'exécuter deux fonctions d'identité. Rien n'est lu ni écrit côté réservations.
-- R4 : chaque appel de Gestion porte la personne et l'établissement attendus par l'écran, comparés à l'identité authentifiée.
--   Aucun droit, politique ni verrou sur staff_profiles.
begin;
set local search_path=pg_catalog;
set local lock_timeout='3s';

do $preflight$ begin
  if current_user<>'postgres' then raise exception 'RM_MENU_PREFLIGHT: installateur inattendu'; end if;
  if exists (select 1 from pg_roles where rolname like 'rm\_menu%')
    or exists (select 1 from pg_class where relname like 'rm\_menu%')
    or exists (select 1 from pg_proc where proname like 'rm\_menu%') then
    raise exception 'RM_MENU_PREFLIGHT: déjà installé, ou reste d’une pose précédente'; end if;
  if to_regprocedure('private.staff_restaurant()') is null or to_regprocedure('private.current_staff_role()') is null
    or (select count(*) from pg_attribute where not attisdropped and (attrelid,attname) in (
      (to_regclass('public.restaurant_hours'),'restaurant_id'),(to_regclass('public.restaurant_hours'),'weekly_schedule'),
      (to_regclass('public.restaurant_hours'),'duration'),(to_regclass('public.service_closures'),'restaurant_id'),
      (to_regclass('public.service_closures'),'service_date'),(to_regclass('private.rm015_settings'),'restaurant_id'),
      (to_regclass('private.rm015_settings'),'slug'),(to_regclass('private.rm015_settings'),'enabled')))<>8 then
    raise exception 'RM_MENU_PREFLIGHT: schéma différent du contrat relu'; end if;
  if exists (select 1 from pg_class where oid in ('public.restaurant_hours'::regclass,'public.service_closures'::regclass,
    'private.rm015_settings'::regclass) and not relrowsecurity) then raise exception 'RM_MENU_PREFLIGHT: RLS absente'; end if;
end $preflight$;

-- ---------- Rôles : aucun ne se connecte, n'hérite, ni ne contourne la RLS ----------
create role rm_menu_owner   nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls; -- tables, séquence, fonctions internes
create role rm_menu_reader  nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls; -- lecture publique
create role rm_menu_writer  nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls; -- Gestion
create role rm_menu_limiter nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls; -- limite d'appels
create role rm_menu_runtime nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls; -- identité B, SANS aucun droit ici

-- ---------- Tables ----------
-- Établissements supprimés puis purgés : leur identifiant ne peut plus servir au menu (il n'y a pas de clé
-- étrangère vers public.restaurants, pour ne pas changer la suppression d'un établissement).
create table private.rm_menu_retired (restaurant_id uuid primary key, retired_at timestamptz not null);
create table private.rm_menu_dishes (            -- identité d'un plat : un autre texte est un autre plat
  restaurant_id uuid not null, id uuid not null default gen_random_uuid(),
  kind text not null check (kind in ('starter','main','dessert','formula')), identity text not null,
  created_at timestamptz not null, primary key (restaurant_id,id));
create table private.rm_menu_plans (
  restaurant_id uuid not null, id uuid not null default gen_random_uuid(),
  starts_on date not null, ends_on date not null, draft jsonb not null, draft_rev bigint not null check (draft_rev>0),
  published jsonb, published_from date, published_to date, published_rev bigint not null default 0 check (published_rev>=0), created_at timestamptz not null,
  status text not null default 'draft' check (status in ('draft','published','withdrawn')), updated_at timestamptz not null,
  primary key (restaurant_id,id), check (ends_on between starts_on and starts_on+92),
  check ((status='draft')=(published_rev=0)), check (num_nulls(published,published_from,published_to)=case when published_rev=0 then 3 else 0 end));
create index rm_menu_plans_history on private.rm_menu_plans(restaurant_id,created_at desc,id desc);
create table private.rm_menu_slots (
  restaurant_id uuid not null, service_date date not null, service text not null check (service in ('lunch','dinner')),
  plan_id uuid not null, primary key (restaurant_id,service_date,service),
  foreign key (restaurant_id,plan_id) references private.rm_menu_plans(restaurant_id,id));
create index rm_menu_slots_plan on private.rm_menu_slots(restaurant_id,plan_id);
create table private.rm_menu_overrides (
  restaurant_id uuid not null, service_date date not null, service text not null check (service in ('lunch','dinner')),
  mode text not null check (mode in ('menu','hidden')), items jsonb,
  primary key (restaurant_id,service_date,service), check ((mode='menu')=(items is not null)));
-- Compteur par date et service : survit au retrait du contenu. Il n'est jamais remis à zéro, donc
-- « A puis B puis A » ne redonne jamais une ancienne révision.
create table private.rm_menu_generations (
  restaurant_id uuid not null, service_date date not null, service text not null check (service in ('lunch','dinner')),
  gen bigint not null check (gen>0), primary key (restaurant_id,service_date,service));
create table private.rm_menu_dish_states (
  restaurant_id uuid not null, service_date date not null, service text not null check (service in ('lunch','dinner')),
  dish_id uuid not null, state text not null check (state in ('available','out','gone')), dish_rev bigint not null check (dish_rev>0),
  primary key (restaurant_id,service_date,service,dish_id),
  foreign key (restaurant_id,dish_id) references private.rm_menu_dishes(restaurant_id,id));
create table private.rm_menu_previews (
  restaurant_id uuid not null, token_hash bytea not null check (octet_length(token_hash)=32), actor_id uuid not null,
  action text not null check (action in ('publish','withdraw')), plan_id uuid not null, options jsonb not null,
  fingerprint text not null, expires_at timestamptz not null, consumed_at timestamptz,
  primary key (restaurant_id,token_hash), foreign key (restaurant_id,plan_id) references private.rm_menu_plans(restaurant_id,id));
create index rm_menu_previews_expiry on private.rm_menu_previews(restaurant_id,expires_at);
create index rm_menu_previews_plan on private.rm_menu_previews(restaurant_id,plan_id);
create table private.rm_menu_operations (
  restaurant_id uuid not null, actor_id uuid not null, operation uuid not null, action text not null,
  fingerprint bytea not null, result jsonb not null, created_at timestamptz not null, primary key (restaurant_id,actor_id,operation));
create index rm_menu_operations_age on private.rm_menu_operations(restaurant_id,created_at);
create table private.rm_menu_audit (              -- ajout seul ; ni nom de plat, ni donnée client
  id bigint generated always as identity primary key, restaurant_id uuid not null, actor_id uuid not null,
  operation uuid not null, action text not null, detail jsonb not null, created_at timestamptz not null);
create table private.rm_menu_rate (
  fingerprint bytea not null check (octet_length(fingerprint)=32), window_start timestamptz not null, hits integer not null check (hits>0),
  primary key (fingerprint,window_start));
create index rm_menu_rate_age on private.rm_menu_rate(window_start);
create table private.rm_menu_rate_salt (day date primary key, salt bytea not null check (octet_length(salt)=32));

-- ---------- Verrous d'intégrité ----------
create function private.rm_menu_guard_v1() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if tg_argv[0]='append' then raise exception 'RM_MENU_APPEND_ONLY' using errcode='23514'; end if;
  if tg_op in ('DELETE','TRUNCATE') then raise exception 'RM_MENU_MONOTONE' using errcode='23514'; end if;
  if tg_argv[0]='gen' then if new.gen<=old.gen then raise exception 'RM_MENU_MONOTONE' using errcode='23514'; end if;
  elsif tg_argv[0]='dish' then if new.dish_rev<=old.dish_rev then raise exception 'RM_MENU_MONOTONE' using errcode='23514'; end if;
  elsif new.draft_rev<old.draft_rev or new.published_rev<old.published_rev
    or ((new.draft,new.starts_on,new.ends_on) is distinct from (old.draft,old.starts_on,old.ends_on) and new.draft_rev=old.draft_rev)
    or ((new.published,new.published_from,new.published_to,new.status) is distinct from (old.published,old.published_from,old.published_to,old.status)
      and new.published_rev=old.published_rev) then raise exception 'RM_MENU_MONOTONE' using errcode='23514'; end if;
  return new;
end $$;
do $$ declare x text[]; begin
  foreach x slice 1 in array array[['rm_menu_generations','gen'],['rm_menu_dish_states','dish'],['rm_menu_plans','plan'],['rm_menu_audit','append'],['rm_menu_dishes','append'],['rm_menu_retired','append']] loop
    execute format('create trigger rm_menu_guard before update or delete on private.%I for each row execute function private.rm_menu_guard_v1(%L)',x[1],x[2]);
    execute format('create trigger rm_menu_guard_truncate before truncate on private.%I for each statement execute function private.rm_menu_guard_v1(%L)',x[1],x[2]);
  end loop;
end $$;

-- ---------- Fonctions internes : droits de l'appelant, jamais ceux du propriétaire ----------
create function private.rm_menu_now_v1() returns timestamptz language sql volatile security invoker set search_path='' as $$ select clock_timestamp() $$;
create function private.rm_menu_iso_v1(p timestamptz) returns text language sql stable security invoker set search_path='' as $$
  select to_char(p at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') $$;

create function private.rm_menu_fail_v1(p_code text,p_detail jsonb default '{}') returns void language plpgsql security invoker set search_path='' as $$
begin
  raise exception using message=p_code,detail=p_detail::text,errcode=case p_code when 'FORBIDDEN' then '42501' when 'CONTEXT' then '42501' when 'INVALID' then '22023'
    when 'ISOLATION' then '25001' when 'NOT_FOUND' then 'PT404' else 'PT409' end;
end $$;

-- Établissement du Responsable connecté, sinon NULL. L'identité est lue comme dans RM-015 : sur un projet
-- hébergé, « postgres » ne peut pas donner accès au schéma auth. Le contrôle du rôle appelant écarte
-- service_role et toute passerelle (poste PIN) qui prêterait une identité.
create function private.rm_menu_user_v1() returns uuid language sql stable security invoker set search_path='' as $$
  select case when current_setting('role',true)='authenticated' and pg_input_is_valid(s.sub,'uuid') then s.sub::uuid end
  from (select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub') sub) s $$;
create function private.rm_menu_actor_v1() returns uuid language sql stable security invoker set search_path='' as $$
  select case when private.rm_menu_user_v1() is not null and private.current_staff_role()='fb_admin' then (select v.id from (select private.staff_restaurant() id) v
    where not exists (select 1 from private.rm_menu_retired r where r.restaurant_id=v.id)) end $$;

-- Un écran resté ouvert sur A ne doit rien lire ni écrire dans B si la personne a été réaffectée. Comparaison seule : l'appelant
-- donne d'abord l'identité CAPTURÉE, celle qui servira au verrou et aux cibles, puis l'identité relue en base.
create function private.rm_menu_scope_v1(p_expected_actor uuid,p_expected_restaurant uuid,p_actor uuid,p_venue uuid) returns void language plpgsql volatile security invoker set search_path='' as $$
begin
  if p_actor is null or p_venue is null then perform private.rm_menu_fail_v1('FORBIDDEN'); end if;
  if p_expected_actor is distinct from p_actor or p_expected_restaurant is distinct from p_venue then perform private.rm_menu_fail_v1('CONTEXT'); end if;
end $$;

-- Fin d'affichage ESTIMÉE : dernière arrivée + durée d'une table. La vraie heure de fermeture n'existe pas
-- encore (#3) ; quand elle existera, seule cette fonction changera. Ne jamais modifier « duration » pour le menu.
create function private.rm_menu_bound_v1(p_date date,p_last text,p_duration integer) returns timestamptz language sql stable security invoker set search_path='' as $$
  select case when p_last ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and p_duration between 30 and 180
    then ((p_date+p_last::time) at time zone 'Europe/Paris')+make_interval(mins=>p_duration) end $$;

-- Un service : ouvert ou non, borne, source et contenu effectif (exception, sinon suggestion, sinon rien).
create function private.rm_menu_service_v1(p_restaurant uuid,p_date date,p_service text)
returns table(is_open boolean,until_at timestamptz,source text,items jsonb) language sql stable security invoker set search_path='' as $$
  select h.enabled is true and h.until_at is not null and not exists (select 1 from public.service_closures c
      where c.restaurant_id=p_restaurant and c.service_date=p_date),
    h.until_at, coalesce(o.mode,case when p.id is not null then 'plan' end),
    case when o.mode is null then p.published else o.items end
  from (select 1) one
  left join lateral (select d.part->'enabled'='true'::jsonb enabled,private.rm_menu_bound_v1(p_date,d.part->>'end',r.duration) until_at
    from public.restaurant_hours r cross join lateral (select r.weekly_schedule->((array['monday','tuesday','wednesday','thursday',
      'friday','saturday','sunday'])[extract(isodow from p_date)::integer])->p_service part) d where r.restaurant_id=p_restaurant) h on true
  left join private.rm_menu_overrides o on (o.restaurant_id,o.service_date,o.service)=(p_restaurant,p_date,p_service)
  left join private.rm_menu_slots s on (s.restaurant_id,s.service_date,s.service)=(p_restaurant,p_date,p_service)
  left join private.rm_menu_plans p on (p.restaurant_id,p.id)=(s.restaurant_id,s.plan_id) and p.status='published'
    and p_date between p.published_from and p.published_to $$;   -- une référence hors période ne montre jamais rien
create function private.rm_menu_active_v1(p_until timestamptz,p_date date,p_now timestamptz) returns boolean language sql stable security invoker set search_path='' as $$
  select coalesce(p_until>p_now,p_date>=(p_now at time zone 'Europe/Paris')::date) $$;

-- Contrôles de forme : toute clé en trop ou absente est refusée.
create function private.rm_menu_keys_v1(p jsonb,p_keys text[]) returns void language plpgsql stable security invoker set search_path='' as $$
begin
  if jsonb_typeof(p) is distinct from 'object' then perform private.rm_menu_fail_v1('INVALID'); end if;
  if not p ?& p_keys or (select count(*) from jsonb_object_keys(p))<>cardinality(p_keys) then perform private.rm_menu_fail_v1('INVALID','{"field":"keys"}'); end if;
end $$;
create function private.rm_menu_text_v1(p jsonb,p_type text) returns text language plpgsql stable security invoker set search_path='' as $$
declare v text:=p#>>'{}'; begin
  if jsonb_typeof(p) is distinct from 'string' or not (case p_type
    when 'uuid' then v ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    when 'date' then v ~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' and pg_input_is_valid(v,'date')
    when 'service' then v in ('lunch','dinner') when 'token' then v ~ '^[0-9a-f]{64}$' else false end) then
    perform private.rm_menu_fail_v1('INVALID',jsonb_build_object('field',p_type)); end if;
  return v;
end $$;
create function private.rm_menu_int_v1(p jsonb,p_max bigint) returns bigint language plpgsql stable security invoker set search_path='' as $$
begin
  if jsonb_typeof(p) is distinct from 'number' or p#>>'{}' !~ '^[0-9]{1,15}$' or (p#>>'{}')::bigint>p_max then
    perform private.rm_menu_fail_v1('INVALID','{"field":"number"}'); end if;
  return (p#>>'{}')::bigint;
end $$;

-- Plats : forme canonique, puis identifiant. Un identifiant n'est gardé que si type, nom et précision sont
-- les mêmes (casse et espaces ignorés). Sinon refus : un plat remplacé n'hérite de rien, sa saisie est neuve.
create function private.rm_menu_items_v1(p_restaurant uuid,p_items jsonb,p_min integer,p_now timestamptz) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  codes constant text[]:=array['celery','crustaceans','eggs','fish','gluten','lupin','milk','molluscs','mustard','nuts','peanuts','sesame','soy','sulphites'];
  -- Caractères de contrôle et marques qui renversent le sens de lecture.
  hidden constant text:='['||chr(1)||'-'||chr(31)||chr(127)||'-'||chr(159)||chr(8206)||chr(8207)||chr(8234)||'-'||chr(8238)||chr(8294)||'-'||chr(8297)||']';
  x jsonb; k text; n text; d text; a jsonb; price bigint; known text; key text; dish uuid; seen uuid[]:='{}'; result jsonb:='[]';
begin
  if jsonb_typeof(p_items) is distinct from 'array' then perform private.rm_menu_fail_v1('INVALID','{"field":"items"}'); end if;
  if jsonb_array_length(p_items) not between p_min and 40 then perform private.rm_menu_fail_v1('INVALID','{"field":"items"}'); end if;
  for x in select e from jsonb_array_elements(p_items) with ordinality t(e,o) order by o loop
    perform private.rm_menu_keys_v1(x,array['id','kind','name','desc','priceCents','allergens']);
    k:=x->>'kind';
    if jsonb_typeof(x->'kind')<>'string' or k not in ('starter','main','dessert','formula') then perform private.rm_menu_fail_v1('INVALID','{"field":"kind"}'); end if;
    if jsonb_typeof(x->'name')<>'string' or jsonb_typeof(x->'desc')<>'string' or (x->>'name')||(x->>'desc') ~ hidden then
      perform private.rm_menu_fail_v1('INVALID','{"field":"name"}'); end if;
    n:=btrim(regexp_replace(normalize(x->>'name',NFC),'\s+',' ','g')); d:=btrim(regexp_replace(normalize(x->>'desc',NFC),'\s+',' ','g'));
    if char_length(n) not between 1 and 90 or char_length(d)>140 then perform private.rm_menu_fail_v1('INVALID','{"field":"name"}'); end if;
    price:=null; if x->'priceCents'<>'null'::jsonb then price:=private.rm_menu_int_v1(x->'priceCents',99999); end if;
    a:=x->'allergens';                              -- null (non renseignés) et [] (aucun déclaré) restent distincts
    if a<>'null'::jsonb then
      if jsonb_typeof(a)<>'array' then perform private.rm_menu_fail_v1('INVALID','{"field":"allergens"}'); end if;
      if exists (select 1 from jsonb_array_elements(a) e where jsonb_typeof(e)<>'string' or e#>>'{}'<>all(codes))
        or (select count(*)<>count(distinct e) from jsonb_array_elements(a) e) then perform private.rm_menu_fail_v1('INVALID','{"field":"allergens"}'); end if;
      a:=(select coalesce(jsonb_agg(e order by e#>>'{}' collate "C"),'[]') from jsonb_array_elements(a) e);
    end if;
    key:=lower(n)||chr(31)||lower(d);
    if x->'id'='null'::jsonb then
      insert into private.rm_menu_dishes(restaurant_id,kind,identity,created_at) values(p_restaurant,k,key,p_now) returning id into dish;
    else
      dish:=private.rm_menu_text_v1(x->'id','uuid')::uuid; known:=null;
      select r.kind||chr(31)||r.identity into known from private.rm_menu_dishes r where r.restaurant_id=p_restaurant and r.id=dish;
      if known is null then perform private.rm_menu_fail_v1('NOT_FOUND'); end if;
      if known<>k||chr(31)||key then perform private.rm_menu_fail_v1('DISH_CHANGED',jsonb_build_object('id',dish)); end if;
      if dish=any(seen) then perform private.rm_menu_fail_v1('INVALID','{"field":"id"}'); end if;
    end if;
    seen:=seen||dish;
    result:=result||jsonb_build_array(jsonb_build_object('id',dish,'kind',k,'name',n,'desc',d,'priceCents',price,'allergens',a));
  end loop;
  return result;
end $$;

create function private.rm_menu_bump_v1(p_restaurant uuid,p_date date,p_service text) returns bigint language sql volatile security invoker set search_path='' as $$
  insert into private.rm_menu_generations as g(restaurant_id,service_date,service,gen) values(p_restaurant,p_date,p_service,1)
  on conflict (restaurant_id,service_date,service) do update set gen=g.gen+1 returning gen $$;

-- Effet exact d'une publication ou d'un retrait, service par service, avec l'empreinte de tout ce dont il dépend.
create function private.rm_menu_situation_v1(p_restaurant uuid,p_plan uuid,p_action text,p_options jsonb,p_now timestamptz) returns jsonb language sql stable security invoker set search_path='' as $$
  with plan as (select * from private.rm_menu_plans p where (p.restaurant_id,p.id)=(p_restaurant,p_plan)),
  -- Tout service qui peut encore revenir à l'écran, terminé compris (un horaire peut être prolongé) : depuis la
  -- veille, car aucune borne ne dépasse le lendemain 02:59. Et toute référence que l'action doit effacer.
  keys as (
    select g::date d,x.s,true in_new from plan p cross join generate_series(greatest(p.starts_on,(p_now at time zone 'Europe/Paris')::date-1)::timestamp,p.ends_on::timestamp,interval '1 day') g
      cross join (values ('lunch'),('dinner')) x(s) where p_action='publish'
    union all select s.service_date,s.service,false from private.rm_menu_slots s cross join plan p where s.restaurant_id=p_restaurant and s.plan_id=p_plan
      and (p_action='withdraw' or s.service_date not between p.starts_on and p.ends_on)),
  cells as (
    select k.d,k.s,v.is_open,v.until_at,not private.rm_menu_active_v1(v.until_at,k.d,p_now) ended,o.mode,o.items,s.plan_id,coalesce(g.gen,0) gen,
      case when not k.in_new then 'lost' when q.id<>p_plan and p_options->>'conflicts'='keep' then 'kept' else 'take' end change
    from (select d,s,bool_or(in_new) in_new from keys group by d,s) k
    cross join lateral private.rm_menu_service_v1(p_restaurant,k.d,k.s) v
    left join private.rm_menu_slots s on (s.restaurant_id,s.service_date,s.service)=(p_restaurant,k.d,k.s)
    left join private.rm_menu_plans q on (q.restaurant_id,q.id)=(s.restaurant_id,s.plan_id) and q.status='published' and k.d between q.published_from and q.published_to
    left join private.rm_menu_overrides o on (o.restaurant_id,o.service_date,o.service)=(p_restaurant,k.d,k.s)
    left join private.rm_menu_generations g on (g.restaurant_id,g.service_date,g.service)=(p_restaurant,k.d,k.s)),
  full_cells as (
    select c.*,t.revs,case when c.change='take' then t.lost else '[]' end lost,case when c.change='take' then t.kept else '[]' end kept from cells c cross join plan p cross join lateral (
      select jsonb_agg(jsonb_build_array(z.dish_id,z.dish_rev) order by z.dish_id) revs,
        coalesce(jsonb_agg(jsonb_build_object('id',z.dish_id,'state',z.state) order by z.dish_id) filter (where z.state<>'available'
          and not p.draft @> jsonb_build_array(jsonb_build_object('id',z.dish_id))
          and not coalesce(c.items @> jsonb_build_array(jsonb_build_object('id',z.dish_id)),false)),'[]') lost,
        coalesce(jsonb_agg(jsonb_build_object('id',z.dish_id,'state',z.state) order by z.dish_id) filter (where z.state<>'available'
          and p.draft @> jsonb_build_array(jsonb_build_object('id',z.dish_id))),'[]') kept
      from private.rm_menu_dish_states z where (z.restaurant_id,z.service_date,z.service)=(p_restaurant,c.d,c.s)) t)
  select jsonb_build_object(
    'services',coalesce(jsonb_agg(jsonb_build_object('date',c.d,'service',c.s,'change',c.change,'open',c.is_open,'ended',c.ended,'until',private.rm_menu_iso_v1(c.until_at),
      'override',c.mode,'dishStatesLost',c.lost,'dishStatesKept',c.kept) order by c.d,c.s desc),'[]'),
    'fingerprint',encode(sha256(convert_to(jsonb_build_array(p_action,p_options,(select jsonb_build_array(p.id,p.draft_rev,p.published_rev,p.status) from plan p),
      jsonb_agg(jsonb_build_array(c.d,c.s,c.change,c.is_open,c.ended,c.until_at at time zone 'UTC',c.mode,c.plan_id,c.gen,c.revs) order by c.d,c.s desc))::text,'UTF8')),'hex'))
  from full_cells c $$;

-- Fiche d'une suggestion pour Gestion : résumé, ou contenu complet.
create function private.rm_menu_plan_v1(p private.rm_menu_plans,p_full boolean) returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('id',p.id,'status',p.status,'startsOn',p.starts_on,'endsOn',p.ends_on,'draftRev',p.draft_rev,'publishedRev',p.published_rev,
    'publishedFrom',p.published_from,'publishedTo',p.published_to,'createdAt',private.rm_menu_iso_v1(p.created_at),'updatedAt',private.rm_menu_iso_v1(p.updated_at),
    'dishes',jsonb_array_length(p.draft),'firstDishes',jsonb_path_query_array(p.draft,'$[0 to 2].name'))
    ||case when p_full then jsonb_build_object('draft',p.draft,'published',p.published) else '{}' end $$;

-- Export déterministe : même contenu, même texte. L'empreinte est donnée À PART, jamais dans le fichier. Aperçus et compteurs d'appels exclus (éphémères).
create function private.rm_menu_export_v1() returns jsonb language sql stable security invoker set search_path='' set timezone='UTC' as $$
  with d as (select jsonb_build_object(
    'rm_menu_retired',(select coalesce(jsonb_agg(to_jsonb(t) order by t.restaurant_id),'[]') from private.rm_menu_retired t),
    'rm_menu_dishes',(select coalesce(jsonb_agg(to_jsonb(t) order by t.restaurant_id,t.id),'[]') from private.rm_menu_dishes t),
    'rm_menu_plans',(select coalesce(jsonb_agg(to_jsonb(t) order by t.restaurant_id,t.id),'[]') from private.rm_menu_plans t),
    'rm_menu_slots',(select coalesce(jsonb_agg(to_jsonb(t) order by t.restaurant_id,t.service_date,t.service),'[]') from private.rm_menu_slots t),
    'rm_menu_overrides',(select coalesce(jsonb_agg(to_jsonb(t) order by t.restaurant_id,t.service_date,t.service),'[]') from private.rm_menu_overrides t),
    'rm_menu_generations',(select coalesce(jsonb_agg(to_jsonb(t) order by t.restaurant_id,t.service_date,t.service),'[]') from private.rm_menu_generations t),
    'rm_menu_dish_states',(select coalesce(jsonb_agg(to_jsonb(t) order by t.restaurant_id,t.service_date,t.service,t.dish_id),'[]') from private.rm_menu_dish_states t),
    'rm_menu_operations',(select coalesce(jsonb_agg(to_jsonb(t) order by t.restaurant_id,t.actor_id,t.operation),'[]') from private.rm_menu_operations t),
    'rm_menu_audit',(select coalesce(jsonb_agg(to_jsonb(t) order by t.id),'[]') from private.rm_menu_audit t)) data)
  select jsonb_build_object('schema',1,'data',d.data,
    'counts',(select jsonb_object_agg(e.key,jsonb_array_length(e.value)) from jsonb_each(d.data) e)) from d $$;

-- ---------- Lecture publique : fermée à la pose ----------
create function public.rm_menu_public_v1(p_slug text) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_now timestamptz:=private.rm_menu_now_v1(); today date:=(v_now at time zone 'Europe/Paris')::date; venue uuid; services jsonb; next_at timestamptz;
begin
  select s.restaurant_id into venue from private.rm015_settings s where s.slug=p_slug and s.enabled and s.slug is not null;
  -- Tant qu'un service de la veille est ouvert, lui seul compte, même s'il n'a rien à montrer. Les menus du jour
  -- n'arrivent qu'à sa borne. « next_at » est la prochaine fin de service, avec ou sans contenu.
  with live as (select k.d,k.s,v.until_at,v.items from (select today+x.n d,y.s from (values (-1),(0)) x(n) cross join (values ('lunch'),('dinner')) y(s) where venue is not null) k
      cross join lateral private.rm_menu_service_v1(venue,k.d,k.s) v where v.is_open and v.until_at>v_now),
  scope as (select l.* from live l where l.d=(select min(m.d) from live m))
  select coalesce(jsonb_agg(jsonb_build_object('date',k.d,'service',k.s,'until',private.rm_menu_iso_v1(k.until_at),'items',i.items) order by k.d,k.s desc) filter (where i.any_left),'[]'),min(k.until_at)
    into services,next_at
  from scope k cross join lateral (select jsonb_agg(jsonb_build_object('kind',e->'kind','name',e->'name','desc',e->'desc','priceCents',e->'priceCents',
      'allergens',e->'allergens','soldOut',z.state is not distinct from 'out') order by t.o) items,bool_or(coalesce(z.state,'available')='available') any_left
    from jsonb_array_elements(k.items) with ordinality t(e,o)
    left join private.rm_menu_dish_states z on (z.restaurant_id,z.service_date,z.service,z.dish_id)=(venue,k.d,k.s,(e->>'id')::uuid)
    where z.state is distinct from 'gone') i;
  return jsonb_build_object('schema',1,'serverTime',private.rm_menu_iso_v1(v_now),
    'validUntil',private.rm_menu_iso_v1(least(next_at,(today+1)::timestamp at time zone 'Europe/Paris')),
    'revision',encode(sha256(convert_to(services::text,'UTF8')),'hex'),'services',services);
end $$;

-- ---------- Limite d'appels dédiée : fermée à la pose, seuil fourni par l'appelant (non fixé, G-CHARGE) ----------
create function public.rm_menu_rate_v1(p_address text,p_limit integer) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  v_now timestamptz:=private.rm_menu_now_v1(); v_start timestamptz:=date_bin('60 seconds',v_now,'2000-01-01T00:00:00Z');
  today date:=(v_now at time zone 'UTC')::date; address inet; v_salt bytea; n integer;
begin
  if p_address is null or p_address like '%/%' or not pg_input_is_valid(p_address,'inet') or p_limit is null or p_limit not between 1 and 100000 then
    perform private.rm_menu_fail_v1('INVALID'); end if;
  address:=p_address::inet;
  if address<<'::ffff:0:0/96'::inet then address:=substring(host(address) from '[0-9.]+$')::inet; end if;
  if family(address)=6 then address:=network(set_masklen(address,64)); end if;
  delete from private.rm_menu_rate_salt s where s.day<today-1;
  insert into private.rm_menu_rate_salt values(today,uuid_send(gen_random_uuid())||uuid_send(gen_random_uuid())) on conflict do nothing;
  select s.salt into strict v_salt from private.rm_menu_rate_salt s where s.day=today;
  delete from private.rm_menu_rate r where (r.fingerprint,r.window_start) in (select o.fingerprint,o.window_start from private.rm_menu_rate o
    where o.window_start<v_now-interval '2 minutes' order by o.window_start limit 5 for update skip locked);
  insert into private.rm_menu_rate as r values(sha256(v_salt||convert_to(address::text,'UTF8')),v_start,1)
    on conflict (fingerprint,window_start) do update set hits=least(r.hits+1,1000000) returning hits into n;
  return jsonb_build_object('allowed',n<=p_limit,'retryAfter',case when n<=p_limit then 0 else ceil(extract(epoch from v_start+interval '60 seconds'-v_now))::integer end);
end $$;

-- ---------- Gestion : Responsable uniquement ----------
-- Travail interne, sans droit propre : « venue » et « actor » sont déjà établis par le serveur. Toute ligne lue ou écrite vise
-- « venue », et la RLS exige en plus que ce soit encore l'établissement du compte.
create function private.rm_menu_run_v1(p_action text,p_payload jsonb,venue uuid,actor uuid) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  v_now timestamptz; today date; op uuid; fp bytea; prior record;
  result jsonb; detail jsonb; plan private.rm_menu_plans%rowtype; pre private.rm_menu_previews%rowtype; situation jsonb; cell record; x jsonb;
  d1 date; d2 date; svc text; v_items jsonb; v_token text; rev bigint; cur_gen bigint; cur_rev bigint; dish uuid; seen text[]:='{}';
begin
  if p_action='state' then
    d1:=private.rm_menu_text_v1(p_payload->'from','date')::date; d2:=private.rm_menu_text_v1(p_payload->'to','date')::date;
    if d2 not between d1 and d1+92 then perform private.rm_menu_fail_v1('INVALID','{"field":"date"}'); end if;
    v_now:=private.rm_menu_now_v1();
    return jsonb_build_object('schema',1,'serverTime',private.rm_menu_iso_v1(v_now),'today',(v_now at time zone 'Europe/Paris')::date,
      'portalOpen',exists (select 1 from private.rm015_settings s where s.restaurant_id=venue and s.enabled and s.slug is not null),
      -- Toutes les suggestions en ligne qui couvrent la période demandée, sans limite cachée ; le contenu se lit avec « plan ».
      'plans',(select coalesce(jsonb_agg(private.rm_menu_plan_v1(p,false)||jsonb_build_object('services',(select count(*) from private.rm_menu_slots s
          where s.restaurant_id=venue and s.plan_id=p.id and s.service_date between greatest(d1,p.published_from) and least(d2,p.published_to))) order by p.published_from,p.created_at,p.id),'[]')
        from private.rm_menu_plans p where p.restaurant_id=venue and p.status='published' and p.published_from<=d2 and p.published_to>=d1),
      'services',(select jsonb_agg(jsonb_build_object('date',k.d::date,'service',k.s,'open',v.is_open,'until',private.rm_menu_iso_v1(v.until_at),'source',v.source,
          'contentRev',coalesce(g.gen,0),'planId',w.id,'publishedRev',w.published_rev,'items',(select jsonb_agg(e||jsonb_build_object('state',coalesce(z.state,'available'),'dishRev',coalesce(z.dish_rev,0)) order by t.o)
            from jsonb_array_elements(v.items) with ordinality t(e,o) left join private.rm_menu_dish_states z
              on (z.restaurant_id,z.service_date,z.service,z.dish_id)=(venue,k.d::date,k.s,(e->>'id')::uuid))) order by k.d,k.s desc)
        from (select g d,y.s from generate_series(d1::timestamp,d2::timestamp,interval '1 day') g cross join (values ('lunch'),('dinner')) y(s)) k
        cross join lateral private.rm_menu_service_v1(venue,k.d::date,k.s) v
        left join private.rm_menu_slots c on (c.restaurant_id,c.service_date,c.service)=(venue,k.d::date,k.s)
        left join private.rm_menu_plans w on (w.restaurant_id,w.id)=(c.restaurant_id,c.plan_id) and w.status='published' and k.d::date between w.published_from and w.published_to
        left join private.rm_menu_generations g on (g.restaurant_id,g.service_date,g.service)=(venue,k.d::date,k.s)));
  elsif p_action='plan' then
    select * into plan from private.rm_menu_plans p where (p.restaurant_id,p.id)=(venue,private.rm_menu_text_v1(p_payload->'id','uuid')::uuid);
    if not found then perform private.rm_menu_fail_v1('NOT_FOUND'); end if;
    return private.rm_menu_plan_v1(plan,true);
  elsif p_action='plans' then
    -- Historique par ordre de création, qui ne change jamais : aucune ligne sautée ni répétée d'une page à l'autre.
    if p_payload->'after'<>'null'::jsonb then
      select * into plan from private.rm_menu_plans p where (p.restaurant_id,p.id)=(venue,private.rm_menu_text_v1(p_payload->'after','uuid')::uuid);
      if not found then perform private.rm_menu_fail_v1('NOT_FOUND'); end if;
    end if;
    return (with q as (select p r,p.id,row_number() over (order by p.created_at desc,p.id desc) n from private.rm_menu_plans p
        where p.restaurant_id=venue and (plan.id is null or (p.created_at,p.id)<(plan.created_at,plan.id)) order by p.created_at desc,p.id desc limit 51)
      select jsonb_build_object('schema',1,'plans',coalesce(jsonb_agg(private.rm_menu_plan_v1(q.r,false) order by q.n) filter (where q.n<=50),'[]'),
        'next',case when count(*)>50 then (select l.id from q l where l.n=50) end) from q);
  end if;

  v_now:=private.rm_menu_now_v1(); today:=(v_now at time zone 'Europe/Paris')::date;

  if p_action='preview' then
    select * into plan from private.rm_menu_plans p where (p.restaurant_id,p.id)=(venue,private.rm_menu_text_v1(p_payload->'id','uuid')::uuid);
    if not found then perform private.rm_menu_fail_v1('NOT_FOUND'); end if;
    if p_payload->>'action'='publish' then
      if p_payload->'conflicts' not in ('"keep"','"replace"') then perform private.rm_menu_fail_v1('INVALID','{"field":"conflicts"}'); end if;
      rev:=private.rm_menu_int_v1(p_payload->'draftRev',999999999); x:=jsonb_build_object('conflicts',p_payload->'conflicts');
      if rev<>plan.draft_rev then perform private.rm_menu_fail_v1('STALE',jsonb_build_object('draftRev',plan.draft_rev)); end if;
    elsif p_payload->'action'='"withdraw"' then
      if jsonb_typeof(p_payload->'keepOverrides')<>'boolean' then perform private.rm_menu_fail_v1('INVALID','{"field":"keepOverrides"}'); end if;
      rev:=private.rm_menu_int_v1(p_payload->'publishedRev',999999999); x:=jsonb_build_object('keepOverrides',p_payload->'keepOverrides');
      if plan.status<>'published' or rev<>plan.published_rev then perform private.rm_menu_fail_v1('STALE',jsonb_build_object('publishedRev',plan.published_rev)); end if;
    else perform private.rm_menu_fail_v1('INVALID','{"field":"action"}'); end if;
    situation:=private.rm_menu_situation_v1(venue,plan.id,p_payload->>'action',x,v_now);
    -- Rien à montrer : un motif distinct. Le brouillon reste enregistré ; une période entièrement fermée (CLOSED)
    -- se prépare ainsi et se publie à la réouverture.
    if p_payload->>'action'='publish' then
      if plan.draft='[]' then perform private.rm_menu_fail_v1('EMPTY'); end if;
      if not situation->'services' @> '[{"change":"take","open":true,"ended":false}]' then
        perform private.rm_menu_fail_v1(case when situation->'services' @> '[{"change":"take","ended":false}]' then 'CLOSED'
          when situation->'services' @> '[{"change":"kept","ended":false}]' then 'KEPT' else 'ENDED' end); end if;
    end if;
    v_token:=encode(uuid_send(gen_random_uuid())||uuid_send(gen_random_uuid()),'hex');
    delete from private.rm_menu_previews p where p.restaurant_id=venue and p.expires_at<v_now-interval '1 day';
    insert into private.rm_menu_previews values(venue,sha256(convert_to(v_token,'UTF8')),actor,p_payload->>'action',plan.id,x,situation->>'fingerprint',v_now+interval '10 minutes',null);
    return jsonb_build_object('token',v_token,'expiresAt',private.rm_menu_iso_v1(v_now+interval '10 minutes'),'services',situation->'services');
  end if;

  op:=private.rm_menu_text_v1(p_payload->'operation','uuid')::uuid; fp:=sha256(convert_to((p_payload-'operation')::text,'UTF8'));
  select o.action,o.fingerprint,o.result into prior from private.rm_menu_operations o where (o.restaurant_id,o.actor_id,o.operation)=(venue,actor,op);
  -- Envoi resté sans réponse : lecture seule, pour CETTE personne et CET établissement. Le verrou du menu est déjà pris, donc
  -- un envoi en train d'aboutir a été attendu. « none » vaut à cet instant : rien n'est noté, rien n'est rejoué.
  if p_action='lookup' then
    return case when found then jsonb_build_object('status','done','action',prior.action,'result',prior.result) else '{"status":"none"}' end;
  end if;
  if found then
    if prior.action<>p_action or prior.fingerprint<>fp then perform private.rm_menu_fail_v1('IDEMPOTENCY'); end if;
    return prior.result;
  end if;

  if p_action='save_draft' then
    d1:=private.rm_menu_text_v1(p_payload->'startsOn','date')::date; d2:=private.rm_menu_text_v1(p_payload->'endsOn','date')::date;
    if d2 not between d1 and d1+92 or d2>today+400 then perform private.rm_menu_fail_v1('INVALID','{"field":"date"}'); end if;
    rev:=private.rm_menu_int_v1(p_payload->'expectedDraftRev',999999999);
    if p_payload->'id'='null'::jsonb then
      if rev<>0 then perform private.rm_menu_fail_v1('INVALID','{"field":"expectedDraftRev"}'); end if;
      v_items:=private.rm_menu_items_v1(venue,p_payload->'items',0,v_now);
      insert into private.rm_menu_plans(restaurant_id,starts_on,ends_on,draft,draft_rev,created_at,updated_at) values(venue,d1,d2,v_items,1,v_now,v_now) returning * into plan;
    else
      select * into plan from private.rm_menu_plans p where (p.restaurant_id,p.id)=(venue,private.rm_menu_text_v1(p_payload->'id','uuid')::uuid);
      if not found then perform private.rm_menu_fail_v1('NOT_FOUND'); end if;
      if rev<>plan.draft_rev then perform private.rm_menu_fail_v1('STALE',jsonb_build_object('draftRev',plan.draft_rev)); end if;
      v_items:=private.rm_menu_items_v1(venue,p_payload->'items',0,v_now);
      update private.rm_menu_plans p set starts_on=d1,ends_on=d2,draft=v_items,draft_rev=p.draft_rev+1,updated_at=v_now where (p.restaurant_id,p.id)=(venue,plan.id) returning * into plan;
    end if;
    result:=jsonb_build_object('id',plan.id,'draftRev',plan.draft_rev,'items',plan.draft);
    detail:=jsonb_build_object('plan',plan.id,'draftRev',plan.draft_rev,'from',d1,'to',d2,'dishes',jsonb_array_length(plan.draft));

  elsif p_action in ('publish','withdraw') then
    select * into pre from private.rm_menu_previews p where (p.restaurant_id,p.token_hash)=(venue,sha256(convert_to(private.rm_menu_text_v1(p_payload->'token','token'),'UTF8')))
      and p.actor_id=actor and p.action=p_action and p.consumed_at is null and p.expires_at>v_now;
    if not found then perform private.rm_menu_fail_v1('PREVIEW'); end if;
    situation:=private.rm_menu_situation_v1(venue,pre.plan_id,pre.action,pre.options,v_now);
    if situation->>'fingerprint'<>pre.fingerprint then perform private.rm_menu_fail_v1('STALE'); end if;
    update private.rm_menu_previews p set consumed_at=v_now where (p.restaurant_id,p.token_hash)=(venue,pre.token_hash);
    if p_action='publish' then
      update private.rm_menu_plans p set published=p.draft,published_from=p.starts_on,published_to=p.ends_on,published_rev=p.published_rev+1,status='published',updated_at=v_now
        where (p.restaurant_id,p.id)=(venue,pre.plan_id) returning * into plan;
    else
      update private.rm_menu_plans p set published_rev=p.published_rev+1,status='withdrawn',updated_at=v_now where (p.restaurant_id,p.id)=(venue,pre.plan_id) returning * into plan;
    end if;
    for cell in select (e->>'date')::date d,e->>'service' s,e->>'change' change from jsonb_array_elements(situation->'services') e where e->>'change'<>'kept' loop
      if cell.change='take' then
        insert into private.rm_menu_slots values(venue,cell.d,cell.s,plan.id) on conflict (restaurant_id,service_date,service) do update set plan_id=excluded.plan_id;
      else
        delete from private.rm_menu_slots s where (s.restaurant_id,s.service_date,s.service)=(venue,cell.d,cell.s);
        if pre.options->'keepOverrides'='false'::jsonb then delete from private.rm_menu_overrides o where (o.restaurant_id,o.service_date,o.service)=(venue,cell.d,cell.s); end if;
      end if;
      perform private.rm_menu_bump_v1(venue,cell.d,cell.s);
    end loop;
    result:=jsonb_build_object('id',plan.id,'draftRev',plan.draft_rev,'publishedRev',plan.published_rev,'status',plan.status);
    detail:=result||jsonb_build_object('options',pre.options,'services',(select jsonb_agg(jsonb_build_array(e->'date',e->'service',e->'change')) from jsonb_array_elements(situation->'services') e));

  elsif p_action in ('set_override','clear_override') then
    d1:=private.rm_menu_text_v1(p_payload->'date','date')::date;
    if d1>today+400 or jsonb_typeof(p_payload->'targets')<>'array' then perform private.rm_menu_fail_v1('INVALID','{"field":"targets"}'); end if;
    if jsonb_array_length(p_payload->'targets') not between 1 and 2 then perform private.rm_menu_fail_v1('INVALID','{"field":"targets"}'); end if;
    for x in select e from jsonb_array_elements(p_payload->'targets') e loop
      perform private.rm_menu_keys_v1(x,array['service','contentRev']); svc:=private.rm_menu_text_v1(x->'service','service'); rev:=private.rm_menu_int_v1(x->'contentRev',999999999999);
      if svc=any(seen) then perform private.rm_menu_fail_v1('INVALID','{"field":"targets"}'); end if; seen:=seen||svc;
      select private.rm_menu_active_v1(v.until_at,d1,v_now) live into cell from private.rm_menu_service_v1(venue,d1,svc) v;
      if not cell.live then perform private.rm_menu_fail_v1('ENDED'); end if;
      cur_gen:=coalesce((select g.gen from private.rm_menu_generations g where (g.restaurant_id,g.service_date,g.service)=(venue,d1,svc)),0);
      if rev<>cur_gen then perform private.rm_menu_fail_v1('STALE',jsonb_build_object('service',svc,'contentRev',cur_gen)); end if;
    end loop;
    if p_action='set_override' then
      if p_payload->'mode'='"menu"' then v_items:=private.rm_menu_items_v1(venue,p_payload->'items',1,v_now);
      elsif p_payload->'mode'<>'"hidden"' or p_payload->'items'<>'null'::jsonb then perform private.rm_menu_fail_v1('INVALID','{"field":"mode"}'); end if;
    end if;
    result:='[]';
    foreach svc in array seen loop
      if p_action='set_override' then
        insert into private.rm_menu_overrides values(venue,d1,svc,p_payload->>'mode',v_items) on conflict (restaurant_id,service_date,service) do update set mode=excluded.mode,items=excluded.items;
      else
        delete from private.rm_menu_overrides o where (o.restaurant_id,o.service_date,o.service)=(venue,d1,svc);
        if not found then perform private.rm_menu_fail_v1('NOT_FOUND'); end if;
      end if;
      result:=result||jsonb_build_array(jsonb_build_object('service',svc,'contentRev',private.rm_menu_bump_v1(venue,d1,svc)));
    end loop;
    result:=jsonb_build_object('date',d1,'targets',result,'items',v_items);
    detail:=result-'items'||jsonb_build_object('mode',p_payload->'mode');

  else -- set_dish
    d1:=private.rm_menu_text_v1(p_payload->'date','date')::date; svc:=private.rm_menu_text_v1(p_payload->'service','service'); dish:=private.rm_menu_text_v1(p_payload->'dishId','uuid')::uuid;
    if p_payload->'state' not in ('"available"','"out"','"gone"') then perform private.rm_menu_fail_v1('INVALID','{"field":"state"}'); end if;
    perform private.rm_menu_keys_v1(p_payload->'expected',array['contentRev','dishRev']);
    select private.rm_menu_active_v1(v.until_at,d1,v_now) live,v.items into cell from private.rm_menu_service_v1(venue,d1,svc) v;
    if not cell.live then perform private.rm_menu_fail_v1('ENDED'); end if;
    cur_gen:=coalesce((select g.gen from private.rm_menu_generations g where (g.restaurant_id,g.service_date,g.service)=(venue,d1,svc)),0);
    cur_rev:=coalesce((select z.dish_rev from private.rm_menu_dish_states z where (z.restaurant_id,z.service_date,z.service,z.dish_id)=(venue,d1,svc,dish)),0);
    if private.rm_menu_int_v1(p_payload->'expected'->'contentRev',999999999999)<>cur_gen or private.rm_menu_int_v1(p_payload->'expected'->'dishRev',999999999999)<>cur_rev then
      perform private.rm_menu_fail_v1('STALE',jsonb_build_object('contentRev',cur_gen,'dishRev',cur_rev)); end if;
    if not coalesce(cell.items @> jsonb_build_array(jsonb_build_object('id',dish)),false) then perform private.rm_menu_fail_v1('NOT_FOUND'); end if;
    insert into private.rm_menu_dish_states as z values(venue,d1,svc,dish,p_payload->>'state',1)
      on conflict (restaurant_id,service_date,service,dish_id) do update set state=excluded.state,dish_rev=z.dish_rev+1 returning dish_rev into cur_rev;
    result:=jsonb_build_object('date',d1,'service',svc,'dishId',dish,'state',p_payload->'state','contentRev',cur_gen,'dishRev',cur_rev); detail:=result;
  end if;

  insert into private.rm_menu_audit(restaurant_id,actor_id,operation,action,detail,created_at) values(venue,actor,op,p_action,detail,v_now);
  delete from private.rm_menu_previews p where p.restaurant_id=venue and p.expires_at<v_now-interval '1 day';
  delete from private.rm_menu_operations o where o.restaurant_id=venue and o.created_at<v_now-interval '30 days';
  insert into private.rm_menu_operations values(venue,actor,op,p_action,fp,result,v_now);
  return result;
end $$;

-- Seule porte de Gestion. L'établissement et la personne viennent du jeton et du profil ACTIF ; les deux « expected » disent ce que
-- l'écran croit, ne donnent aucun droit et sont comparés trois fois : à l'identité capturée avant le verrou, puis à l'identité
-- relue après le verrou et juste avant la réponse (renvoi d'une opération compris). Un écart annule tout. Le profil n'est PAS verrouillé : une réaffectation validée après le dernier
-- contrôle n'arrête pas l'appel, dont les effets restent dans l'établissement d'origine.
create function public.rm_menu_staff_v1(p_action text,p_payload jsonb,p_expected_actor uuid,p_expected_restaurant uuid) returns jsonb language plpgsql volatile security definer set search_path='' set lock_timeout='2s' as $$
declare venue uuid:=private.rm_menu_actor_v1(); actor uuid:=private.rm_menu_user_v1(); result jsonb;
begin
  perform private.rm_menu_scope_v1(p_expected_actor,p_expected_restaurant,actor,venue);
  if current_setting('transaction_isolation')<>'read committed' then perform private.rm_menu_fail_v1('ISOLATION'); end if;
  if p_payload is null or octet_length(p_payload::text)>65536 then perform private.rm_menu_fail_v1('INVALID','{"field":"size"}'); end if;
  if p_action='state' then perform private.rm_menu_keys_v1(p_payload,array['from','to']);
  elsif p_action='plans' then perform private.rm_menu_keys_v1(p_payload,array['after']);
  elsif p_action='plan' then perform private.rm_menu_keys_v1(p_payload,array['id']);
  elsif p_action='preview' and p_payload->>'action'='publish' then perform private.rm_menu_keys_v1(p_payload,array['action','id','draftRev','conflicts']);
  elsif p_action='preview' then perform private.rm_menu_keys_v1(p_payload,array['action','id','publishedRev','keepOverrides']);
  elsif p_action='save_draft' then perform private.rm_menu_keys_v1(p_payload,array['operation','id','expectedDraftRev','startsOn','endsOn','items']);
  elsif p_action in ('publish','withdraw') then perform private.rm_menu_keys_v1(p_payload,array['operation','token']);
  elsif p_action='set_override' then perform private.rm_menu_keys_v1(p_payload,array['operation','date','targets','mode','items']);
  elsif p_action='clear_override' then perform private.rm_menu_keys_v1(p_payload,array['operation','date','targets']);
  elsif p_action='set_dish' then perform private.rm_menu_keys_v1(p_payload,array['operation','date','service','dishId','state','expected']);
  elsif p_action='lookup' then perform private.rm_menu_keys_v1(p_payload,array['operation']);
  else perform private.rm_menu_fail_v1('INVALID','{"field":"action"}'); end if;

  -- Verrou propre au menu, sur l'établissement établi par le serveur : ni celui des réservations, ni jamais les deux ensemble.
  if p_action not in ('state','plan','plans') then
    begin perform pg_advisory_xact_lock(hashtextextended('rm-menu-v1:'||venue::text,0));
    exception when lock_not_available then perform private.rm_menu_fail_v1('BUSY'); end;
    perform private.rm_menu_scope_v1(p_expected_actor,p_expected_restaurant,private.rm_menu_user_v1(),private.rm_menu_actor_v1());
  end if;
  -- Un compte réaffecté en plein travail fait échouer la RLS : dire pourquoi plutôt que rendre l'erreur brute.
  begin result:=private.rm_menu_run_v1(p_action,p_payload,venue,actor);
  exception when others then perform private.rm_menu_scope_v1(p_expected_actor,p_expected_restaurant,private.rm_menu_user_v1(),private.rm_menu_actor_v1()); raise; end;
  perform private.rm_menu_scope_v1(p_expected_actor,p_expected_restaurant,private.rm_menu_user_v1(),private.rm_menu_actor_v1());
  return jsonb_build_object('scope',jsonb_build_object('actorId',actor,'restaurantId',venue),'data',result);
end $$;

-- ---------- Droits : tout fermer, puis le strict nécessaire ----------
do $$ declare t record; begin
  for t in select oid::regclass r,relkind from pg_class where relname like 'rm\_menu%' and relkind in ('r','S') loop
    execute format('revoke all on %s %s from public,anon,authenticated,service_role',case t.relkind when 'S' then 'sequence' else 'table' end,t.r);
    if t.relkind='r' then execute format('alter table %s enable row level security',t.r); execute format('alter table %s force row level security',t.r); end if;
  end loop;
  for t in select oid::regprocedure r from pg_proc where proname like 'rm\_menu%' loop
    execute format('revoke all on function %s from public,anon,authenticated,service_role',t.r); end loop;
end $$;
grant usage on schema private to rm_menu_owner,rm_menu_reader,rm_menu_writer,rm_menu_limiter;
grant select (restaurant_id,weekly_schedule,duration) on public.restaurant_hours to rm_menu_reader,rm_menu_writer;
grant select (restaurant_id,service_date) on public.service_closures to rm_menu_reader,rm_menu_writer;
grant select (restaurant_id,slug,enabled) on private.rm015_settings to rm_menu_reader,rm_menu_writer;
grant execute on function private.staff_restaurant(),private.current_staff_role() to rm_menu_writer;
grant select (restaurant_id,id,status,published,published_from,published_to) on private.rm_menu_plans to rm_menu_reader;
grant select on private.rm_menu_slots,private.rm_menu_overrides to rm_menu_reader;
grant select (restaurant_id,service_date,service,dish_id,state) on private.rm_menu_dish_states to rm_menu_reader;
grant select (restaurant_id) on private.rm_menu_retired to rm_menu_reader,rm_menu_writer;
grant select,insert on private.rm_menu_dishes to rm_menu_writer;
grant select,insert,update on private.rm_menu_plans,private.rm_menu_generations,private.rm_menu_dish_states to rm_menu_writer;
grant select,insert,update,delete on private.rm_menu_slots,private.rm_menu_overrides,private.rm_menu_previews to rm_menu_writer;
grant select,insert,delete on private.rm_menu_operations to rm_menu_writer;
grant insert on private.rm_menu_audit to rm_menu_writer;
grant select,insert,update,delete on private.rm_menu_rate,private.rm_menu_rate_salt to rm_menu_limiter;
grant execute on function private.rm_menu_now_v1(),private.rm_menu_iso_v1(timestamptz),private.rm_menu_bound_v1(date,text,integer),private.rm_menu_service_v1(uuid,date,text) to rm_menu_reader,rm_menu_writer;
grant execute on function private.rm_menu_now_v1(),private.rm_menu_fail_v1(text,jsonb) to rm_menu_limiter;
grant execute on function private.rm_menu_fail_v1(text,jsonb),private.rm_menu_user_v1(),private.rm_menu_actor_v1(),private.rm_menu_scope_v1(uuid,uuid,uuid,uuid),private.rm_menu_run_v1(text,jsonb,uuid,uuid),private.rm_menu_active_v1(timestamptz,date,timestamptz),
  private.rm_menu_keys_v1(jsonb,text[]),private.rm_menu_text_v1(jsonb,text),private.rm_menu_int_v1(jsonb,bigint),private.rm_menu_items_v1(uuid,jsonb,integer,timestamptz),
  private.rm_menu_bump_v1(uuid,date,text),private.rm_menu_situation_v1(uuid,uuid,text,jsonb,timestamptz),
  private.rm_menu_plan_v1(private.rm_menu_plans,boolean) to rm_menu_writer;
grant execute on function public.rm_menu_staff_v1(text,jsonb,uuid,uuid) to authenticated;
-- public.rm_menu_public_v1 et public.rm_menu_rate_v1 : AUCUN droit tant que G-ID, G-IP et G-CHARGE sont ouverts.

-- ---------- Politiques ----------
-- rm015_settings ne dépend que d'elle-même et des établissements purgés ; les autres politiques du lecteur la consultent : pas de récursion.
create policy rm_menu_reader on private.rm015_settings for select to rm_menu_reader using (enabled and slug is not null
  and not exists (select 1 from private.rm_menu_retired r where r.restaurant_id=rm015_settings.restaurant_id));
create policy rm_menu_reader on private.rm_menu_retired for select to rm_menu_reader using (true);
create policy rm_menu_writer on private.rm_menu_retired for select to rm_menu_writer using (restaurant_id=(select private.staff_restaurant()));
do $$ declare t text; begin
  foreach t in array array['public.restaurant_hours','public.service_closures','private.rm_menu_plans','private.rm_menu_slots','private.rm_menu_overrides','private.rm_menu_dish_states'] loop
    execute format('create policy rm_menu_reader on %1$s for select to rm_menu_reader using (exists (select 1 from private.rm015_settings s where s.restaurant_id=%1$s.restaurant_id and s.enabled and s.slug is not null))',t);
  end loop;
  foreach t in array array['public.restaurant_hours','public.service_closures','private.rm015_settings'] loop
    execute format('create policy rm_menu_writer on %s for select to rm_menu_writer using (restaurant_id=(select private.rm_menu_actor_v1()))',t);
  end loop;
  foreach t in array array['rm_menu_dishes','rm_menu_plans','rm_menu_slots','rm_menu_overrides','rm_menu_generations','rm_menu_dish_states','rm_menu_previews','rm_menu_operations'] loop
    execute format('create policy rm_menu_writer on private.%I to rm_menu_writer using (restaurant_id=(select private.rm_menu_actor_v1())) with check (restaurant_id=(select private.rm_menu_actor_v1()))',t);
  end loop;
end $$;
create policy rm_menu_writer on private.rm_menu_audit for insert to rm_menu_writer with check (restaurant_id=(select private.rm_menu_actor_v1()) and actor_id=(select private.rm_menu_user_v1()));
create policy rm_menu_limiter on private.rm_menu_rate to rm_menu_limiter using (true) with check (true);
create policy rm_menu_limiter on private.rm_menu_rate_salt to rm_menu_limiter using (true) with check (true);

-- ---------- Propriétaires : droits de pose temporaires, retirés avant la fin ----------
do $$ declare t record; r text; begin
  foreach r in array array['rm_menu_owner','rm_menu_reader','rm_menu_writer','rm_menu_limiter'] loop
    execute format('grant %I to current_user with inherit false,set true',r); execute format('grant create on schema public,private to %I',r); end loop;
  for t in select oid::regclass n from pg_class where relname like 'rm\_menu%' and relkind='r' loop execute format('alter table %s owner to rm_menu_owner',t.n); end loop;
  for t in select oid::regprocedure n,proname from pg_proc where proname like 'rm\_menu%' loop
    execute format('alter function %s owner to %I',t.n,case t.proname when 'rm_menu_public_v1' then 'rm_menu_reader' when 'rm_menu_staff_v1' then 'rm_menu_writer'
      when 'rm_menu_rate_v1' then 'rm_menu_limiter' else 'rm_menu_owner' end); end loop;
  foreach r in array array['rm_menu_owner','rm_menu_reader','rm_menu_writer','rm_menu_limiter'] loop
    execute format('revoke create on schema public,private from %I',r); execute format('revoke %I from current_user granted by current_user',r); end loop;
end $$;

-- ---------- Contrôle final : la moindre ouverture en trop annule la pose ----------
do $$ begin
  -- Une seule appartenance par rôle : le créateur, donnée par le superutilisateur d'amorçage, administration
  -- seulement. Aucun rôle du menu n'est membre d'un autre rôle.
  if (select count(*) from pg_auth_members m where m.roleid::regrole::text like 'rm\_menu%')<>5
    or exists (select 1 from pg_auth_members m where m.roleid::regrole::text like 'rm\_menu%' and not (m.member='postgres'::regrole
      and m.grantor=10 and m.admin_option and not m.inherit_option and not m.set_option))
    or exists (select 1 from pg_auth_members m where m.member::regrole::text like 'rm\_menu%') then raise exception 'RM_MENU_POSTCHECK: appartenance de rôle inattendue'; end if;
  if exists (select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.proname like 'rm\_menu%'
    and coalesce((select rolname from pg_roles where oid=a.grantee),'PUBLIC') not in ('rm_menu_owner','rm_menu_reader','rm_menu_writer','rm_menu_limiter')
    and not (p.proname='rm_menu_staff_v1' and a.grantee='authenticated'::regrole)) then raise exception 'RM_MENU_POSTCHECK: exécution trop ouverte'; end if;
  if exists (select 1 from pg_class c cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a where c.relname like 'rm\_menu%' and c.relkind in ('r','S')
    and coalesce((select rolname from pg_roles where oid=a.grantee),'PUBLIC') not in ('rm_menu_owner','rm_menu_reader','rm_menu_writer','rm_menu_limiter')) then
    raise exception 'RM_MENU_POSTCHECK: table trop ouverte'; end if;
  if exists (select 1 from pg_class where relname like 'rm\_menu%' and relkind='r' and not (relrowsecurity and relforcerowsecurity)) then raise exception 'RM_MENU_POSTCHECK: RLS'; end if;
  if (select array_agg(oid::regprocedure::text||' '||pronargdefaults) from pg_proc where proname='rm_menu_staff_v1') is distinct from array['public.rm_menu_staff_v1(text,jsonb,uuid,uuid) 0'] then
    raise exception 'RM_MENU_POSTCHECK: signature de Gestion inattendue'; end if;
  if exists (select 1 from pg_class c cross join lateral aclexplode(c.relacl) a where c.oid='public.staff_profiles'::regclass and a.grantee::regrole::text like 'rm\_menu%')
    or exists (select 1 from pg_attribute t cross join lateral aclexplode(t.attacl) a where t.attrelid='public.staff_profiles'::regclass and a.grantee::regrole::text like 'rm\_menu%')
    or exists (select 1 from pg_policy where polrelid='public.staff_profiles'::regclass and polname like 'rm\_menu%') then raise exception 'RM_MENU_POSTCHECK: droit sur les profils'; end if;
end $$;
commit;
