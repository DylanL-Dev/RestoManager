begin;
-- Draft only. DO NOT apply to hosted DEV before approval; default inactive.
set local lock_timeout='5s';
do $pre$
begin
 if current_user <> 'postgres' then raise exception 'expected owner postgres'; end if;
 if md5(pg_get_functiondef('employee_isolation_private.manage(uuid,text,uuid,text,text,text,bytea)'::regprocedure)) <> '8069a02486b3063a7a5ea1f6157fb818'
 or md5(pg_get_functiondef('employee_isolation_private.manage(uuid,text,uuid,text,text,text,bytea,text)'::regprocedure)) <> '6f54bc45170fe642315901aa1d9fe89e' then raise exception 'stale manage baseline'; end if;
 if not exists(select from pg_constraint where conrelid='employee_isolation_private.employee_post_identities'::regclass
   and conname='employee_post_identities_auth_user_fkey' and confrelid='auth.users'::regclass and confdeltype='c' and convalidated) then
   raise exception 'legacy FK changed';
 end if;
end $pre$;
create temporary table rm366_acl_before on commit drop as
select oid,proowner,proacl::text,prosecdef,proconfig::text from pg_proc where oid in
('employee_isolation_private.manage(uuid,text,uuid,text,text,text,bytea)'::regprocedure,'employee_isolation_private.manage(uuid,text,uuid,text,text,text,bytea,text)'::regprocedure);
create temporary table rm366_rel_before on commit drop as
select oid,relowner,relacl::text,relrowsecurity,relforcerowsecurity from pg_class where oid in
('employee_isolation_private.employee_module'::regclass,'employee_isolation_private.employee_post_identities'::regclass,
 'employee_isolation_private.employee_post_pool'::regclass,'employee_isolation_private.employee_sessions'::regclass,
 'employee_isolation_private.employee_claims'::regclass,'employee_isolation_private.employee_actions'::regclass);
alter table employee_isolation_private.employee_module
 add column autonomous_enroll_per_hour integer check(autonomous_enroll_per_hour>0);
alter table employee_isolation_private.employee_post_identities
 add column post_origin text not null default 'legacy_auth',
 add column native_issued_at timestamptz,
 add column legacy_auth_user uuid generated always as (case when post_origin='legacy_auth' then auth_user else null end) stored,
 add constraint employee_post_origin_check check(
    (post_origin='legacy_auth' and native_issued_at is null)
 or (post_origin='native' and native_issued_at is not null));
alter table employee_isolation_private.employee_post_identities add constraint employee_post_identities_legacy_auth_user_fkey
 foreign key(legacy_auth_user) references auth.users(id) on delete cascade;
create index employee_post_identities_legacy_auth_user_idx on employee_isolation_private.employee_post_identities(legacy_auth_user) where legacy_auth_user is not null;
create index employee_post_native_issued_idx on employee_isolation_private.employee_post_identities(restaurant_id,native_issued_at) where post_origin='native';
alter table employee_isolation_private.employee_post_identities drop constraint employee_post_identities_auth_user_fkey;
CREATE OR REPLACE FUNCTION employee_isolation_private.manage(p_actor uuid, p_action text, p_id uuid, p_name text, p_rank text, p_address text, p_proof bytea)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  venue uuid := employee_isolation_private.manager_venue(p_actor);
  frame record;
  post_id uuid;
  native_post boolean := false;
  native_at timestamptz;
  native_budget integer;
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
    if post_id is null then
      -- Existing tenant lock and manager/module revalidation are above.
      -- Under snapshot isolation, the rolling counter could observe a prior snapshot.
      if current_setting('transaction_isolation') <> 'read committed' then return denied; end if;
      select autonomous_enroll_per_hour into native_budget
        from employee_isolation_private.employee_module where restaurant_id=venue and enabled;
      native_at := clock_timestamp();
      if native_budget is null then return '{"ok":false,"code":"no_station"}'; end if;
      if (select count(*) from employee_isolation_private.employee_post_identities p
           where p.restaurant_id=venue and p.post_origin='native' and p.native_issued_at>native_at-interval '1 hour') >= native_budget then
        return '{"ok":false,"code":"pairing_rate_limited"}';
      end if;
      post_id := pg_catalog.gen_random_uuid();
      if exists(select from auth.users u where u.id=post_id)
        or exists(select from public.staff_profiles s where s.user_id=post_id)
        or exists(select from employee_isolation_private.employee_post_pool p where p.auth_user=post_id)
        or exists(select from employee_isolation_private.employee_post_identities p where p.auth_user=post_id) then return denied; end if;
      native_post := true;
    end if;
    pair_code := encode(extensions.gen_random_bytes(32),'hex');
    insert into employee_isolation_private.employee_post_identities
      (auth_user,restaurant_id,credential_hash,label,pair_hash,pair_expires_at,post_origin,native_issued_at)
      values(post_id,venue,extensions.gen_random_bytes(32),name,sha256(convert_to(pair_code,'UTF8')),clock_timestamp()+interval '10 minutes',
        case when native_post then 'native' else 'legacy_auth' end,native_at);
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
end $function$;
CREATE OR REPLACE FUNCTION employee_isolation_private.manage(p_actor uuid, p_action text, p_id uuid, p_name text, p_rank text, p_address text, p_proof bytea, p_role text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  venue uuid := employee_isolation_private.manager_venue(p_actor);
  frame record;
  name text := btrim(p_name);
  denied constant jsonb := '{"ok":false,"code":"denied"}';
begin
  if venue is null then return denied; end if;
  -- Les opérations inchangées gardent exactement le contrat v1.
  if p_action in ('enroll','rotate-post','revoke-post') then
    return employee_isolation_private.manage(p_actor,p_action,p_id,p_name,p_rank,p_address,p_proof);
  end if;
  perform pg_advisory_xact_lock(hashtextextended('restaurant-mutation-v1:'||venue::text,0));
  perform 1 from public.staff_profiles where user_id=p_actor for share;
  perform 1 from employee_isolation_private.employee_module where restaurant_id=venue for share;
  if employee_isolation_private.manager_venue(p_actor) is distinct from venue then return denied; end if;
  select * into frame from employee_isolation_private.service_at(venue, clock_timestamp());

  case p_action
  when 'list' then
    return jsonb_build_object('ok',true,
      'service',jsonb_build_object('day',frame.service_day,'key',frame.service_key),
      'ranks',coalesce((select jsonb_agg(jsonb_build_object('id',s->>'id','name',s->>'name','color',s->>'color'))
        from employee_isolation_private.rank_sections(venue,frame.service_day,frame.service_key) s), '[]'::jsonb),
      'profiles',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'name',e.display_name,'role',e.role,
        'rank',a.rank_id,'locked',e.failed_attempts>=5 and e.last_failure_at>clock_timestamp()-interval '15 minutes',
        'active',exists(select from employee_isolation_private.employee_sessions es
          where es.restaurant_id=venue and es.employee_id=e.id and es.revoked_at is null and es.expires_at>clock_timestamp()))
        order by e.display_name,e.id)
        from employee_isolation_private.employee_profiles e
        left join employee_isolation_private.employee_rank_assignments a
          on a.restaurant_id=venue and a.employee_id=e.id and a.service_day=frame.service_day and a.service_key=frame.service_key
        where e.restaurant_id=venue and e.revoked_at is null), '[]'::jsonb),
      'posts',coalesce((select jsonb_agg(jsonb_build_object('id',p.auth_user,'name',p.label,
        'state',case when p.pair_hash is null then 'active' when p.pair_expires_at>clock_timestamp() then 'pending' else 'expired' end,
        'session',(select e.display_name from employee_isolation_private.employee_sessions es
          join employee_isolation_private.employee_profiles e on e.id=es.employee_id
          where es.auth_user=p.auth_user and es.revoked_at is null and es.expires_at>clock_timestamp()))
        order by p.label,p.auth_user)
        from employee_isolation_private.employee_post_identities p where p.restaurant_id=venue and p.revoked_at is null), '[]'::jsonb),
      'available',(select count(*) from employee_isolation_private.employee_post_pool pool
        where pool.restaurant_id=venue
          and not exists(select from employee_isolation_private.employee_post_identities p where p.auth_user=pool.auth_user)
          and not exists(select from public.staff_profiles s where s.user_id=pool.auth_user)),
      'canEnroll',(exists(select from employee_isolation_private.employee_post_pool pool
        where pool.restaurant_id=venue
          and not exists(select from employee_isolation_private.employee_post_identities p where p.auth_user=pool.auth_user)
          and not exists(select from public.staff_profiles s where s.user_id=pool.auth_user))
        or coalesce((select m.autonomous_enroll_per_hour >
          (select count(*) from employee_isolation_private.employee_post_identities p
            where p.restaurant_id=venue and p.post_origin='native' and p.native_issued_at>clock_timestamp()-interval '1 hour')
          from employee_isolation_private.employee_module m where m.restaurant_id=venue and m.enabled),false)),
      'autonomousEnrollment',exists(select from employee_isolation_private.employee_module m
        where m.restaurant_id=venue and m.enabled and m.autonomous_enroll_per_hour is not null));
  when 'create-profile' then
    if name is null or char_length(name) not between 1 and 40 or octet_length(p_proof) is distinct from 32
      or coalesce(p_role,'server') not in ('server','host') then
      return denied;
    end if;
    insert into employee_isolation_private.employee_profiles(restaurant_id,display_name,role,pin_hash)
      values(venue,name,coalesce(p_role,'server'),extensions.crypt(encode(p_proof,'hex'),extensions.gen_salt('bf',10)));
  when 'rename-profile' then
    if name is null or char_length(name) not between 1 and 40 then return denied; end if;
    update employee_isolation_private.employee_profiles set display_name=name
      where id=p_id and restaurant_id=venue and revoked_at is null;
    if not found then return denied; end if;
  when 'set-role' then
    if p_role is null or p_role not in ('server','host') then return denied; end if;
    update employee_isolation_private.employee_profiles set role=p_role
      where id=p_id and restaurant_id=venue and revoked_at is null and role<>p_role;
    if not found then
      if exists(select from employee_isolation_private.employee_profiles
        where id=p_id and restaurant_id=venue and revoked_at is null and role=p_role) then return '{"ok":true}'; end if;
      return denied;
    end if;
    -- Un changement de périmètre ferme la session et les accompagnements en cours.
    delete from employee_isolation_private.employee_sessions where restaurant_id=venue and employee_id=p_id;
  when 'unlock-profile' then
    update employee_isolation_private.employee_profiles set failed_attempts=0,last_failure_at=null
      where id=p_id and restaurant_id=venue and revoked_at is null;
    if not found then return denied; end if;
  when 'reset-pin' then
    if octet_length(p_proof) is distinct from 32 then return denied; end if;
    update employee_isolation_private.employee_profiles
      set pin_hash=extensions.crypt(encode(p_proof,'hex'),extensions.gen_salt('bf',10)), failed_attempts=0,last_failure_at=null
      where id=p_id and restaurant_id=venue and revoked_at is null;
    if not found then return denied; end if;
    delete from employee_isolation_private.employee_sessions where restaurant_id=venue and employee_id=p_id;
  when 'revoke-profile' then
    update employee_isolation_private.employee_profiles set revoked_at=clock_timestamp()
      where id=p_id and restaurant_id=venue and revoked_at is null;
    if not found then return denied; end if;
    delete from employee_isolation_private.employee_sessions where restaurant_id=venue and employee_id=p_id;
  when 'assign-rank' then
    -- Les rangs restent ceux de Live Floor ; seul un Serveur reçoit un rang.
    return employee_isolation_private.manage(p_actor,p_action,p_id,p_name,p_rank,p_address,p_proof);
  else return denied;
  end case;
  return '{"ok":true}';
end $function$;

do $post$
begin
 if exists(select * from rm366_acl_before except select oid,proowner,proacl::text,prosecdef,proconfig::text from pg_proc)
 or exists(select * from rm366_rel_before except select oid,relowner,relacl::text,relrowsecurity,relforcerowsecurity from pg_class) then raise exception 'owner ACL RLS changed'; end if;
 if exists(select from employee_isolation_private.employee_post_identities where post_origin<>'legacy_auth' or legacy_auth_user is distinct from auth_user)
 or exists(select from employee_isolation_private.employee_module where autonomous_enroll_per_hour is not null) then raise exception 'unexpected activation or legacy mapping'; end if;
end $post$;
commit;
