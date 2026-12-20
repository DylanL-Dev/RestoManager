-- Retour arrière de employee-sessions-v2 : rétablit les définitions de v1 à l'identique.
-- Fermer d'abord le gateway. Les profils Accueil restent stockés mais n'ont plus aucun
-- périmètre (work_scope v1 ne sert que les Serveurs) ; leurs sessions sont fermées.
-- Aucun profil, rang, journal ni écriture métier n'est supprimé.
begin;
delete from employee_isolation_private.employee_sessions s
  using employee_isolation_private.employee_profiles p
  where p.id=s.employee_id and p.role='host';
drop function if exists employee_isolation_private.manage(uuid,text,uuid,text,text,text,bytea,text);

create or replace function employee_isolation_private.list_profiles(p_credential_hash bytea) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'displayName', p.display_name, 'role', p.role
  ) order by p.display_name, p.id), '[]'::jsonb)
  from employee_isolation_private.eligible_post(p_credential_hash) post
  cross join lateral employee_isolation_private.service_at(post.restaurant_id, statement_timestamp()) service
  join employee_isolation_private.employee_profiles p using (restaurant_id)
  where p.revoked_at is null
$$;

create or replace function employee_isolation_private.can_accompany_at(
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

create or replace function employee_isolation_private.work_scope(p_post bytea,p_token bytea,p_at timestamptz)
returns table(restaurant_id uuid,employee_id uuid,display_name text,service_day date,service_key text,
  starts_at timestamptz,ends_at timestamptz, section jsonb)
language sql stable set search_path = '' as $$
  select ctx.restaurant_id,ctx.employee_id,e.display_name,ctx.service_day,ctx.service_key,ctx.starts_at,ctx.ends_at,
    (select case when count(*)=1 then jsonb_agg(s)->0 end
     from employee_isolation_private.employee_rank_assignments a
     cross join lateral employee_isolation_private.rank_sections(a.restaurant_id,a.service_day,a.service_key) s
     where (a.restaurant_id,a.employee_id,a.service_day,a.service_key)
       =(ctx.restaurant_id,ctx.employee_id,ctx.service_day,ctx.service_key)
       and s->>'id'=a.rank_id)
  from employee_isolation_private.session_context(p_post,p_token,p_at) ctx
  join employee_isolation_private.employee_profiles e on e.id=ctx.employee_id
  join public.restaurant_hours hours on hours.restaurant_id=ctx.restaurant_id and hours.id=1
  where ctx.profile_role='server'
    and (hours.weekly_schedule -> ((array['monday','tuesday','wednesday','thursday','friday','saturday','sunday'])
      [extract(isodow from ctx.service_day)::integer]) -> ctx.service_key -> 'enabled') = 'true'::jsonb
    and not exists(select from public.service_closures c
    where c.restaurant_id=ctx.restaurant_id and c.service_date=ctx.service_day)
$$;

create or replace function employee_isolation_private.snapshot_at(p_post bytea,p_token bytea,p_at timestamptz)
returns jsonb language sql stable set search_path = '' as $$
  with scope as (select * from employee_isolation_private.work_scope(p_post,p_token,p_at)),
  tables as materialized (
    select t.* from scope s cross join lateral employee_isolation_private.scoped_tables(s.restaurant_id,s.section) t
  ), dossiers as materialized (
    select r.* from scope s cross join lateral employee_isolation_private.scoped_reservations(
      s.restaurant_id,s.starts_at,s.ends_at,s.section) r
  )
  select coalesce((select jsonb_build_object(
    'ok',true,'at',p_at,'service',jsonb_build_object('day',s.service_day,'key',s.service_key,'from',s.starts_at,'to',s.ends_at),
    'rights',jsonb_build_object('employeeId',s.employee_id,'displayName',s.display_name,'roleLabel','Serveur',
      'rank',s.section-'tables','scopes',case when s.section is null then '[]'::jsonb else '["mine"]'::jsonb end,
      'defaultScope','mine','can',jsonb_build_object('accompany',s.section is not null,'install',s.section is not null)),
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

drop function if exists employee_isolation_private.venue_section(uuid);
commit;
