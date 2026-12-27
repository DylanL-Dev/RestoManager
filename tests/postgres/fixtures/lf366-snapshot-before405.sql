CREATE OR REPLACE FUNCTION employee_isolation_private.snapshot_at(p_post bytea, p_token bytea, p_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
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
    'ok',true,'at',p_at,'room_states',private.rm384_employee_room_projection_v1(p_post,p_token,p_at),'service',jsonb_build_object('day',s.service_day,'key',s.service_key,'from',s.starts_at,'to',s.ends_at),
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
$function$;
