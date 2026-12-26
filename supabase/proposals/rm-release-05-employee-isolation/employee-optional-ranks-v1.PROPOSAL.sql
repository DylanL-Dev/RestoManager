-- LF366 optional ranks, local draft, DEV proposal only.
-- Depends on exact #405 catalogue. No policy rows or privilege changes for new mode by default.
begin;
set local lock_timeout='3s';
set local statement_timeout='60s';
do $preflight$
declare f record;
begin
 if current_user<>'postgres' or to_regclass('employee_isolation_private.lf366_work_policy') is not null then
   raise exception 'LF366: exact inactive owner required';
 end if;
 for f in select * from (values
  ('employee_isolation_private.work_scope(bytea,bytea,timestamptz)','ee2da4cbb144045b886a44019dd98f7a'),
  ('employee_isolation_private.snapshot_at(bytea,bytea,timestamptz)','cd671ec70f4ef47f47f0fcc13c979f72'),
  ('employee_isolation_private.act(bytea,bytea,text,uuid,uuid)','9d2b9129bbeddea208ee0a483ad2b61a'),
  ('employee_isolation_private.reassignment(bytea,bytea,uuid,uuid,uuid)','e779ec05cf188aecfb21fc53f120f5cb'),
  ('employee_isolation_private.can_accompany_at(bytea,bytea,uuid,timestamptz)','b67b622c2462fc817fbc2293ab2332a8'),
  ('employee_isolation_private.scoped_reservations(uuid,timestamptz,timestamptz,jsonb)','036dcd8c7653ccdd0a5a4cd9d2b548f1')
 ) v(signature,definition_hash) loop
  if md5(pg_get_functiondef(to_regprocedure(f.signature))) is distinct from f.definition_hash then
   raise exception 'LF366: post405 contract drift (%)',f.signature;
  end if;
 end loop;
 if has_schema_privilege('authenticated','employee_isolation_private','USAGE') or has_schema_privilege('anon','employee_isolation_private','USAGE')
 then raise exception 'LF366: employee schema must remain private'; end if;
end $preflight$;

create table employee_isolation_private.lf366_work_policy(
 restaurant_id uuid primary key references public.restaurants(id),
 ranks_enabled boolean not null,
 updated_at timestamptz not null default clock_timestamp()
);
create table employee_isolation_private.lf366_work_permissions(
 restaurant_id uuid not null references employee_isolation_private.lf366_work_policy(restaurant_id),
 employee_id uuid not null,
 work_without_rank boolean not null default false,
 allergies_allowed boolean not null default false,
 reinforcement_day date,
 reinforcement_key text check(reinforcement_key in ('lunch','dinner')),
 reinforcement_rank_id text check(length(reinforcement_rank_id) between 1 and 64),
 reinforcement_until timestamptz,
 primary key(restaurant_id,employee_id),
 foreign key(restaurant_id,employee_id) references employee_isolation_private.employee_profiles(restaurant_id,id) on delete cascade,
 check ((reinforcement_day is null and reinforcement_key is null and reinforcement_rank_id is null and reinforcement_until is null)
 or (reinforcement_day is not null and reinforcement_key is not null and reinforcement_rank_id is not null and reinforcement_until is not null))
);
create table employee_isolation_private.lf366_work_audit(
 id bigint generated always as identity primary key,
 restaurant_id uuid not null,
 actor_id uuid not null,
 employee_id uuid,
 action text not null check(action in ('set-ranks','set-permissions','set-reinforcement','clear-reinforcement')),
 recorded_at timestamptz not null default clock_timestamp()
);
create table employee_isolation_private.lf366_scope_original(
 signature text primary key, function_oid oid not null, owner_oid oid not null, acl aclitem[],
 config text[], security_definer boolean not null, original_definition text not null, installed_definition text
);
alter table employee_isolation_private.lf366_work_policy enable row level security;
alter table employee_isolation_private.lf366_work_permissions enable row level security;
alter table employee_isolation_private.lf366_work_audit enable row level security;
alter table employee_isolation_private.lf366_scope_original enable row level security;
revoke all on employee_isolation_private.lf366_work_policy,employee_isolation_private.lf366_work_permissions,
 employee_isolation_private.lf366_work_audit,employee_isolation_private.lf366_scope_original
 from public,anon,authenticated,service_role,resto_service_writer,rm_employee_gateway_login,rm_employee_isolation_service;
revoke all on sequence employee_isolation_private.lf366_work_audit_id_seq
 from public,anon,authenticated,service_role,resto_service_writer,rm_employee_gateway_login,rm_employee_isolation_service;
insert into employee_isolation_private.lf366_scope_original(signature,function_oid,owner_oid,acl,config,security_definer,original_definition)
 select s,p.oid,p.proowner,p.proacl,p.proconfig,p.prosecdef,pg_get_functiondef(p.oid)
 from unnest(array['employee_isolation_private.work_scope(bytea,bytea,timestamptz)','employee_isolation_private.snapshot_at(bytea,bytea,timestamptz)']) s
 join pg_proc p on p.oid=s::regprocedure;

-- This helper is called only from already verified employee session scope, not a public RPC.
-- The old rank algorithm is retained for tenants without an explicitly configured row.
create function employee_isolation_private.lf366_section_v1(p_venue uuid,p_employee uuid,p_role text,p_day date,p_key text,p_at timestamptz)
returns jsonb language plpgsql stable set search_path='' as $scope$
declare policy employee_isolation_private.lf366_work_policy; permissions employee_isolation_private.lf366_work_permissions;
 chosen_rank text; section jsonb;
begin
 select * into policy from employee_isolation_private.lf366_work_policy where restaurant_id=p_venue;
 if not found or p_role is null or p_role not in ('server','host') then return null; end if;
 select * into permissions from employee_isolation_private.lf366_work_permissions where restaurant_id=p_venue and employee_id=p_employee;
 if p_role='host' or (not policy.ranks_enabled and permissions.work_without_rank is true) then
  section:=employee_isolation_private.venue_section(p_venue);
  return section||jsonb_build_object('lf366_scope','all');
 end if;
 if not policy.ranks_enabled then return null; end if;
 if permissions.reinforcement_until>p_at and permissions.reinforcement_day=p_day and permissions.reinforcement_key=p_key then
  chosen_rank:=permissions.reinforcement_rank_id;
 else
  select a.rank_id into chosen_rank from employee_isolation_private.employee_rank_assignments a
   where a.restaurant_id=p_venue and a.employee_id=p_employee and a.service_day=p_day and a.service_key=p_key;
 end if;
 if chosen_rank is null then return null; end if;
 select case when count(*)=1 then jsonb_agg(s)->0 end into section
 from employee_isolation_private.rank_sections(p_venue,p_day,p_key) s where s->>'id'=chosen_rank;
 return section||jsonb_build_object('lf366_scope','mine');
end $scope$;
revoke all on function employee_isolation_private.lf366_section_v1(uuid,uuid,text,date,text,timestamptz)
 from public,anon,authenticated,service_role,resto_service_writer,rm_employee_gateway_login,rm_employee_isolation_service;

-- A profile's manager must explicitly grant temporary reinforcement. Changing
-- the regular rank in that service or the role/revocation invalidates it,
-- instead of letting an old temporary scope reappear.
create function employee_isolation_private.lf366_clear_reinforcement_v1()
returns trigger language plpgsql security definer set search_path='' as $clear$
declare changed_venue uuid;
begin
 if TG_TABLE_NAME='employee_rank_assignments' then
  if TG_OP in ('UPDATE','DELETE') then
   update employee_isolation_private.lf366_work_permissions p
   set reinforcement_day=null,reinforcement_key=null,reinforcement_rank_id=null,reinforcement_until=null
   where (p.restaurant_id,p.employee_id,p.reinforcement_day,p.reinforcement_key)=(OLD.restaurant_id,OLD.employee_id,OLD.service_day,OLD.service_key);
  end if;
  if TG_OP in ('UPDATE','INSERT') then
   update employee_isolation_private.lf366_work_permissions p
   set reinforcement_day=null,reinforcement_key=null,reinforcement_rank_id=null,reinforcement_until=null
   where (p.restaurant_id,p.employee_id,p.reinforcement_day,p.reinforcement_key)=(NEW.restaurant_id,NEW.employee_id,NEW.service_day,NEW.service_key);
  end if;
 else
  if OLD.role is distinct from NEW.role or OLD.revoked_at is distinct from NEW.revoked_at then
   update employee_isolation_private.lf366_work_permissions p
    set work_without_rank=false,allergies_allowed=false,reinforcement_day=null,reinforcement_key=null,reinforcement_rank_id=null,reinforcement_until=null
    where p.restaurant_id=NEW.restaurant_id and p.employee_id=NEW.id;
  end if;
 end if;
 changed_venue:=case when TG_OP='DELETE' then OLD.restaurant_id else NEW.restaurant_id end;
 if exists(select from employee_isolation_private.lf366_work_policy where restaurant_id=changed_venue) then
  perform employee_isolation_private.lf405_bump_revision(changed_venue);
 end if;
 if TG_OP='DELETE' then return OLD; end if;
 return NEW;
end $clear$;
revoke all on function employee_isolation_private.lf366_clear_reinforcement_v1()
 from public,anon,authenticated,service_role,resto_service_writer,rm_employee_gateway_login,rm_employee_isolation_service;
create trigger lf366_rank_clears_reinforcement after insert or update or delete on employee_isolation_private.employee_rank_assignments
 for each row execute function employee_isolation_private.lf366_clear_reinforcement_v1();
create trigger lf366_profile_clears_permissions after update of role,revoked_at on employee_isolation_private.employee_profiles
 for each row execute function employee_isolation_private.lf366_clear_reinforcement_v1();

-- Single private gateway endpoint. Actor comes from verified Auth user,
-- session id from the same verified bearer. Recheck both in PostgreSQL.
-- Service role can execute this exact entry only, no table grants.
create function employee_isolation_private.lf366_manage_work_v1(p_actor uuid,p_auth_session uuid,p_action text,p_employee uuid,p_settings jsonb)
returns jsonb language plpgsql security definer set search_path='' as $manage$
declare venue uuid; policy employee_isolation_private.lf366_work_policy; frame record;
 stamp timestamptz; until_at timestamptz; chosen_rank text; profile_role text; had_policy boolean;
 denied constant jsonb:='{"ok":false,"code":"denied"}'; ok constant jsonb:='{"ok":true}';
begin
 if p_actor is null or p_auth_session is null or p_action is null or
  p_action not in ('read','set-ranks','set-permissions','set-reinforcement','clear-reinforcement') or
  jsonb_typeof(p_settings) is distinct from 'object' then return denied; end if;
 venue:=employee_isolation_private.manager_venue(p_actor);
 if venue is null then return denied; end if;
 perform pg_advisory_xact_lock(hashtextextended('restaurant-mutation-v1:'||venue::text,0));
 perform 1 from public.staff_profiles where user_id=p_actor and restaurant_id=venue and active and role='fb_admin' for share;
 if not found then return denied; end if;
 perform 1 from employee_isolation_private.employee_module where restaurant_id=venue and enabled for share;
 if not found or employee_isolation_private.manager_venue(p_actor) is distinct from venue then return denied; end if;
 stamp:=clock_timestamp();
 perform 1 from auth.sessions s where s.id=p_auth_session and s.user_id=p_actor and (s.not_after is null or s.not_after>stamp) for share;
 if not found then return denied; end if;
 select * into policy from employee_isolation_private.lf366_work_policy where restaurant_id=venue for update;
 had_policy:=found;
 if p_action='read' then
  if p_employee is not null or p_settings<>'{}'::jsonb then return denied; end if;
  return jsonb_build_object('ok',true,'workPolicy',case when had_policy then 1 else null end,
     'ranksEnabled',coalesce(policy.ranks_enabled,true),
     'profiles',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,
       'workWithoutRank',coalesce(p.work_without_rank,false),'allergiesAllowed',coalesce(p.allergies_allowed,false),
       'reinforcement',case when p.reinforcement_until>stamp then jsonb_build_object('day',p.reinforcement_day,
        'key',p.reinforcement_key,'rankId',p.reinforcement_rank_id,'until',p.reinforcement_until) else null end)
       order by e.id) from employee_isolation_private.employee_profiles e left join employee_isolation_private.lf366_work_permissions p
       on p.restaurant_id=e.restaurant_id and p.employee_id=e.id where e.restaurant_id=venue and e.revoked_at is null),'[]'::jsonb));
 end if;
 if p_action='set-ranks' then
  if p_employee is not null or (p_settings - 'ranksEnabled')<>'{}'::jsonb or jsonb_typeof(p_settings->'ranksEnabled') is distinct from 'boolean' then return denied; end if;
  insert into employee_isolation_private.lf366_work_policy(restaurant_id,ranks_enabled,updated_at)
   values(venue,(p_settings->>'ranksEnabled')::boolean,stamp)
   on conflict(restaurant_id) do update set ranks_enabled=excluded.ranks_enabled,updated_at=excluded.updated_at;
  if had_policy and policy.ranks_enabled is distinct from (p_settings->>'ranksEnabled')::boolean then
   update employee_isolation_private.lf366_work_permissions set reinforcement_day=null,reinforcement_key=null,reinforcement_rank_id=null,reinforcement_until=null
    where restaurant_id=venue;
  end if;
 else
  if not had_policy or p_employee is null then return denied; end if;
  select role into profile_role from employee_isolation_private.employee_profiles where restaurant_id=venue and id=p_employee and revoked_at is null for share;
  if not found or profile_role not in ('server','host') then return denied; end if;
  if p_action='set-permissions' then
   if (p_settings - array['workWithoutRank','allergiesAllowed']) <> '{}'::jsonb
    or jsonb_typeof(p_settings->'workWithoutRank') is distinct from 'boolean'
    or jsonb_typeof(p_settings->'allergiesAllowed') is distinct from 'boolean'
    or (profile_role='host' and (p_settings->>'workWithoutRank')::boolean) then return denied; end if;
   insert into employee_isolation_private.lf366_work_permissions(restaurant_id,employee_id,work_without_rank,allergies_allowed)
    values(venue,p_employee,(p_settings->>'workWithoutRank')::boolean,(p_settings->>'allergiesAllowed')::boolean)
    on conflict(restaurant_id,employee_id) do update set work_without_rank=excluded.work_without_rank,allergies_allowed=excluded.allergies_allowed;
  elsif p_action='clear-reinforcement' then
   if p_settings<>'{}'::jsonb then return denied; end if;
   update employee_isolation_private.lf366_work_permissions set reinforcement_day=null,reinforcement_key=null,reinforcement_rank_id=null,reinforcement_until=null
    where restaurant_id=venue and employee_id=p_employee;
  elsif p_action='set-reinforcement' then
   if profile_role<>'server' or not policy.ranks_enabled
    or (p_settings - array['rankId','service','minutes']) <> '{}'::jsonb
    or jsonb_typeof(p_settings->'rankId') is distinct from 'string'
    or jsonb_typeof(p_settings->'service') is distinct from 'string'
    or jsonb_typeof(p_settings->'minutes') is distinct from 'number' then return denied; end if;
   chosen_rank:=p_settings->>'rankId';
   if length(chosen_rank) not between 1 and 64 or (p_settings->>'minutes') not in ('15','30','60','120') then return denied; end if;
   select * into frame from employee_isolation_private.service_at(venue,stamp);
   if not found or (frame.service_day::text||':'||frame.service_key) is distinct from (p_settings->>'service') then return denied; end if;
   until_at:=least(frame.ends_at,stamp+make_interval(mins=>(p_settings->>'minutes')::int));
   if until_at<=stamp or
    (select count(*) from employee_isolation_private.rank_sections(venue,frame.service_day,frame.service_key) s where s->>'id'=chosen_rank)<>1
    or not exists(select from private.rm384_shift_window_v1(venue,frame.service_day,frame.service_key)) then return denied; end if;
   insert into employee_isolation_private.lf366_work_permissions(restaurant_id,employee_id,reinforcement_day,reinforcement_key,reinforcement_rank_id,reinforcement_until)
    values(venue,p_employee,frame.service_day,frame.service_key,chosen_rank,until_at)
    on conflict(restaurant_id,employee_id) do update set reinforcement_day=excluded.reinforcement_day,reinforcement_key=excluded.reinforcement_key,
     reinforcement_rank_id=excluded.reinforcement_rank_id,reinforcement_until=excluded.reinforcement_until;
  end if;
 end if;
 insert into employee_isolation_private.lf366_work_audit(restaurant_id,actor_id,employee_id,action) values(venue,p_actor,p_employee,p_action);
 perform employee_isolation_private.lf405_bump_revision(venue);
 return ok;
end $manage$;
revoke all on function employee_isolation_private.lf366_manage_work_v1(uuid,uuid,text,uuid,jsonb)
 from public,anon,authenticated,service_role,resto_service_writer,rm_employee_gateway_login,rm_employee_isolation_service;
grant execute on function employee_isolation_private.lf366_manage_work_v1(uuid,uuid,text,uuid,jsonb) to rm_employee_isolation_service;

CREATE OR REPLACE FUNCTION employee_isolation_private.work_scope(p_post bytea, p_token bytea, p_at timestamp with time zone)
 RETURNS TABLE(restaurant_id uuid, employee_id uuid, display_name text, service_day date, service_key text, starts_at timestamp with time zone, ends_at timestamp with time zone, section jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select ctx.restaurant_id,ctx.employee_id,e.display_name,ctx.service_day,ctx.service_key,ctx.starts_at,ctx.ends_at,
    case when policy.restaurant_id is not null then employee_isolation_private.lf366_section_v1(
      ctx.restaurant_id,ctx.employee_id,ctx.profile_role,ctx.service_day,ctx.service_key,p_at)
    when ctx.profile_role='host' then employee_isolation_private.venue_section(ctx.restaurant_id)
    else (select case when count(*)=1 then jsonb_agg(s)->0 end
     from employee_isolation_private.employee_rank_assignments a
     cross join lateral employee_isolation_private.rank_sections(a.restaurant_id,a.service_day,a.service_key) s
     where (a.restaurant_id,a.employee_id,a.service_day,a.service_key)
       =(ctx.restaurant_id,ctx.employee_id,ctx.service_day,ctx.service_key)
       and s->>'id'=a.rank_id) end
  from employee_isolation_private.session_context(p_post,p_token,p_at) ctx
  join employee_isolation_private.employee_profiles e on e.id=ctx.employee_id
  join public.restaurant_hours hours on hours.restaurant_id=ctx.restaurant_id and hours.id=1
  left join employee_isolation_private.lf366_work_policy policy on policy.restaurant_id=ctx.restaurant_id
  where ctx.profile_role in ('server','host')
    and case when employee_isolation_private.lf405_enabled(ctx.restaurant_id) then
      exists (select from private.rm384_shift_window_v1(ctx.restaurant_id,ctx.service_day,ctx.service_key))
    else (hours.weekly_schedule -> ((array['monday','tuesday','wednesday','thursday','friday','saturday','sunday'])
      [extract(isodow from ctx.service_day)::integer]) -> ctx.service_key -> 'enabled') = 'true'::jsonb end
    and not exists(select from public.service_closures c
    where c.restaurant_id=ctx.restaurant_id and c.service_date=ctx.service_day)
$function$;

CREATE OR REPLACE FUNCTION employee_isolation_private.snapshot_at(p_post bytea, p_token bytea, p_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with scope as (
    select w.*, e.role, policy.restaurant_id is not null as policy_on,
      coalesce(permissions.allergies_allowed,false) as allergies_allowed
    from employee_isolation_private.work_scope(p_post,p_token,p_at) w
    join employee_isolation_private.employee_profiles e on e.id=w.employee_id and e.restaurant_id=w.restaurant_id
    left join employee_isolation_private.lf366_work_policy policy on policy.restaurant_id=w.restaurant_id
    left join employee_isolation_private.lf366_work_permissions permissions on permissions.restaurant_id=w.restaurant_id and permissions.employee_id=w.employee_id
  ),
  tables as materialized (
    select t.* from scope s cross join lateral employee_isolation_private.scoped_tables(s.restaurant_id,s.section) t
  ), dossiers as materialized (
    select r.* from scope s cross join lateral employee_isolation_private.scoped_reservations(
      s.restaurant_id,s.starts_at,s.ends_at,s.section) r
  )
  select coalesce((select jsonb_build_object(
    'ok',true,'at',p_at,'room_states',private.rm384_employee_room_projection_v1(p_post,p_token,p_at),'service',jsonb_build_object('day',s.service_day,'key',s.service_key,'from',s.starts_at,'to',s.ends_at),
    'rights',case when s.policy_on then jsonb_build_object('workPolicy',1,'employeeId',s.employee_id,'displayName',s.display_name,
      'role',s.role,'roleLabel',case when s.role='host' then 'Accueil Restaurant' else 'Serveur' end,
      'rank',case when s.section->>'lf366_scope'='mine' then s.section-'tables'-'lf366_scope' else null end,
      'scopes',case when s.section is null then '[]'::jsonb else jsonb_build_array(s.section->>'lf366_scope') end,
      'defaultScope',s.section->>'lf366_scope',
      'can',jsonb_build_object('accompany',s.section is not null,'install',s.section is not null,
        'release',s.section is not null,'reassign',s.section is not null and s.role='server',
        'allergies',s.section is not null and s.allergies_allowed))
      else jsonb_build_object('employeeId',s.employee_id,'displayName',s.display_name,
      'role',s.role,'roleLabel',case when s.role='host' then 'Accueil Restaurant' else 'Serveur' end,
      'rank',s.section-'tables','scopes',case when s.section is null then '[]'::jsonb
        when s.role='host' then '["all"]'::jsonb else '["mine"]'::jsonb end,
      'defaultScope',case when s.role='host' then 'all' else 'mine' end,
      'can',jsonb_build_object('accompany',s.section is not null,'install',s.section is not null)) end,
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
    'reservations',coalesce((select jsonb_agg(
      (case when s.policy_on and not s.allergies_allowed then (to_jsonb(r)-'service_notes')||jsonb_build_object('service_notes','')
        else to_jsonb(r) end)||jsonb_build_object(
      'claimed',valid.token_hash is not null,'own_claim',case when employee_isolation_private.lf405_enabled(s.restaurant_id)
        then coalesce(valid.token_hash=p_token,false) else valid.token_hash=p_token end) order by r.starts_at,r.id)
      from dossiers r left join lateral (
        select c.token_hash from employee_isolation_private.employee_claims c
        join employee_isolation_private.employee_sessions session using (token_hash)
        join employee_isolation_private.employee_profiles e on e.id=session.employee_id and e.revoked_at is null
        where c.reservation_id=r.id and c.expires_at>p_at and session.revoked_at is null and session.expires_at>p_at
          and session.service_day=s.service_day and session.service_key=s.service_key
          and not employee_isolation_private.lf405_enabled(s.restaurant_id)
        union all
        select c.token_hash from employee_isolation_private.lf405_live_claim(r.id,p_at) c
        where employee_isolation_private.lf405_enabled(s.restaurant_id)
      ) valid on true),'[]'::jsonb),
    'notifications',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'reservationId',d.id,'kind',a.kind)
      order by a.created_at,a.id) from (
        select id,reservation_id,restaurant_id,created_at,read_at,'change' as kind from public.reservation_change_alerts
        union all
        select id,reservation_id,restaurant_id,created_at,read_at,'new' from public.fb_reservation_alerts
      ) a join dossiers d on d.id=a.reservation_id
      where a.restaurant_id=s.restaurant_id and a.created_at>=s.starts_at and a.read_at is null),'[]'::jsonb))
    || case when employee_isolation_private.lf405_enabled(s.restaurant_id)
      then '{"escort_hold":1}'::jsonb else '{}'::jsonb end
    from scope s),'{"ok":false,"code":"denied"}'::jsonb)
$function$;

-- Confirm exact original object identities and permissions survived.
do $verify$
declare f employee_isolation_private.lf366_scope_original; p pg_proc;
begin
 for f in select * from employee_isolation_private.lf366_scope_original loop
  select * into strict p from pg_proc where oid=f.function_oid;
  if p.proowner<>f.owner_oid or p.proacl is distinct from f.acl or p.proconfig is distinct from f.config or p.prosecdef<>f.security_definer then
   raise exception 'LF366: catalogue metadata changed';
  end if;
  update employee_isolation_private.lf366_scope_original set installed_definition=pg_get_functiondef(p.oid) where signature=f.signature;
 end loop;
end $verify$;
commit;
