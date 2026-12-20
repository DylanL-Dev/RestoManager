-- RM-RELEASE-05-SESSIONS · proposition additive, à installer après employee-isolation-v1
-- puis employee-service-v1. Aucune table, aucun rôle, aucune donnée métier nouvelle.
--
-- 1. Rôle « Accueil Restaurant » (`host`, déjà prévu par la contrainte de v1) : un profil
--    Accueil voit et sert tout l'établissement pendant le service courant. Le périmètre est
--    toujours recalculé côté serveur à chaque demande ; le navigateur ne choisit rien.
-- 2. Choix du rôle à la création, changement de rôle et déblocage d'un PIN par le
--    Responsable (fb_admin) via une surcharge `manage(..., p_role)`. La signature
--    historique à 7 arguments reste en place et accordée : un gateway plus ancien
--    continue de fonctionner pendant le déploiement (SQL d'abord, gateway ensuite).
-- 3. Le choix des profils sur le poste affiche le rang du service et l'état verrouillé.
--
-- Le module reste fermé tant que `employee_module.enabled` n'est pas ouvert.
begin;

do $$
begin
  if to_regprocedure('employee_isolation_private.work_scope(bytea,bytea,timestamptz)') is null
    or to_regprocedure('employee_isolation_private.manage(uuid,text,uuid,text,text,text,bytea)') is null then
    raise exception 'employee-service-v1 est requis avant employee-sessions-v2.';
  end if;
end $$;

-- Section synthétique « tout l'établissement » pour l'Accueil : tables actives des salles actives.
create function employee_isolation_private.venue_section(p_venue uuid)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id','etablissement','name','Tout l’établissement','color','#e9b872',
    'tables',coalesce((select jsonb_agg(t.id::text order by t.id)
      from public.restaurant_tables t join public.restaurant_rooms m
        on m.id=t.room_id and m.restaurant_id=t.restaurant_id and m.active
      where t.restaurant_id=p_venue and t.active),'[]'::jsonb))
$$;

create or replace function employee_isolation_private.work_scope(p_post bytea,p_token bytea,p_at timestamptz)
returns table(restaurant_id uuid,employee_id uuid,display_name text,service_day date,service_key text,
  starts_at timestamptz,ends_at timestamptz, section jsonb)
language sql stable set search_path = '' as $$
  select ctx.restaurant_id,ctx.employee_id,e.display_name,ctx.service_day,ctx.service_key,ctx.starts_at,ctx.ends_at,
    case when ctx.profile_role='host' then employee_isolation_private.venue_section(ctx.restaurant_id)
    else (select case when count(*)=1 then jsonb_agg(s)->0 end
     from employee_isolation_private.employee_rank_assignments a
     cross join lateral employee_isolation_private.rank_sections(a.restaurant_id,a.service_day,a.service_key) s
     where (a.restaurant_id,a.employee_id,a.service_day,a.service_key)
       =(ctx.restaurant_id,ctx.employee_id,ctx.service_day,ctx.service_key)
       and s->>'id'=a.rank_id) end
  from employee_isolation_private.session_context(p_post,p_token,p_at) ctx
  join employee_isolation_private.employee_profiles e on e.id=ctx.employee_id
  join public.restaurant_hours hours on hours.restaurant_id=ctx.restaurant_id and hours.id=1
  where ctx.profile_role in ('server','host')
    and (hours.weekly_schedule -> ((array['monday','tuesday','wednesday','thursday','friday','saturday','sunday'])
      [extract(isodow from ctx.service_day)::integer]) -> ctx.service_key -> 'enabled') = 'true'::jsonb
    and not exists(select from public.service_closures c
    where c.restaurant_id=ctx.restaurant_id and c.service_date=ctx.service_day)
$$;

-- Même décision que v1 (statut, fenêtre du service, toutes les tables dans le périmètre),
-- calculée sur le périmètre serveur unique de work_scope (rang du Serveur ou établissement
-- de l'Accueil). work_scope ajoute les contrôles d'horaires et de clôture.
create or replace function employee_isolation_private.can_accompany_at(
  p_credential_hash bytea, p_token_hash bytea, p_reservation uuid, p_at timestamptz
) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select from employee_isolation_private.work_scope(p_credential_hash, p_token_hash, p_at) s
    join public.reservations r on r.id = p_reservation and r.restaurant_id = s.restaurant_id
    where s.section is not null and jsonb_typeof(s.section -> 'tables') = 'array'
      and r.status in ('reserved', 'confirmed', 'late', 'arrived')
      and r.starts_at >= s.starts_at and r.starts_at < s.ends_at
      and exists (select from public.reservation_tables rt where rt.reservation_id = r.id)
      and not exists (
        select from public.reservation_tables rt
        left join public.restaurant_tables t
          on t.id = rt.table_id and t.restaurant_id = s.restaurant_id and t.active
        where rt.reservation_id = r.id
          and (rt.restaurant_id is distinct from s.restaurant_id or t.id is null
            or ((s.section -> 'tables') ? t.id::text) is not true)
      )
  )
$$;

create or replace function employee_isolation_private.list_profiles(p_credential_hash bytea) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'displayName', p.display_name, 'role', p.role,
    'rankName', rank.section ->> 'name', 'rankColor', rank.section ->> 'color',
    'locked', p.failed_attempts >= 5 and p.last_failure_at > statement_timestamp() - interval '15 minutes'
  ) order by p.display_name, p.id), '[]'::jsonb)
  from employee_isolation_private.eligible_post(p_credential_hash) post
  cross join lateral employee_isolation_private.service_at(post.restaurant_id, statement_timestamp()) service
  join employee_isolation_private.employee_profiles p using (restaurant_id)
  left join lateral (
    select s as section
    from employee_isolation_private.employee_rank_assignments a
    cross join lateral employee_isolation_private.rank_sections(a.restaurant_id, a.service_day, a.service_key) s
    where p.role = 'server' and a.restaurant_id = p.restaurant_id and a.employee_id = p.id
      and a.service_day = service.service_day and a.service_key = service.service_key and s ->> 'id' = a.rank_id
    limit 1
  ) rank on true
  where p.revoked_at is null
$$;

-- Droits projetés selon le rôle : « Mon rang » pour le Serveur, « Tout » pour l'Accueil.
create or replace function employee_isolation_private.snapshot_at(p_post bytea,p_token bytea,p_at timestamptz)
returns jsonb language sql stable set search_path = '' as $$
  with scope as (
    select w.*, e.role from employee_isolation_private.work_scope(p_post,p_token,p_at) w
    join employee_isolation_private.employee_profiles e on e.id=w.employee_id
  ),
  tables as materialized (
    select t.* from scope s cross join lateral employee_isolation_private.scoped_tables(s.restaurant_id,s.section) t
  ), dossiers as materialized (
    select r.* from scope s cross join lateral employee_isolation_private.scoped_reservations(
      s.restaurant_id,s.starts_at,s.ends_at,s.section) r
  )
  select coalesce((select jsonb_build_object(
    'ok',true,'at',p_at,'service',jsonb_build_object('day',s.service_day,'key',s.service_key,'from',s.starts_at,'to',s.ends_at),
    'rights',jsonb_build_object('employeeId',s.employee_id,'displayName',s.display_name,
      'role',s.role,'roleLabel',case when s.role='host' then 'Accueil Restaurant' else 'Serveur' end,
      'rank',s.section-'tables','scopes',case when s.section is null then '[]'::jsonb
        when s.role='host' then '["all"]'::jsonb else '["mine"]'::jsonb end,
      'defaultScope',case when s.role='host' then 'all' else 'mine' end,
      'can',jsonb_build_object('accompany',s.section is not null,'install',s.section is not null)),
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

create function employee_isolation_private.manage(
  p_actor uuid, p_action text, p_id uuid, p_name text, p_rank text, p_address text, p_proof bytea, p_role text
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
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
          and not exists(select from public.staff_profiles s where s.user_id=pool.auth_user)));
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
end $$;

revoke all on function employee_isolation_private.venue_section(uuid) from public, anon, authenticated, service_role;
revoke all on function employee_isolation_private.manage(uuid,text,uuid,text,text,text,bytea,text)
  from public, anon, authenticated, service_role;
grant execute on function employee_isolation_private.manage(uuid,text,uuid,text,text,text,bytea,text)
  to rm_employee_isolation_service;
commit;
