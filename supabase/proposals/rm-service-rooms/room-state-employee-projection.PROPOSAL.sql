-- CANDIDAT #384 : extension privée destinée au snapshot employé existant.
-- Aucun nouvel endpoint public, rôle, accès ou projection générale.
-- Le futur raccord doit appeler sous le propriétaire du snapshot déjà authentifié.
begin;
set local lock_timeout='3s';
create function private.rm384_employee_room_projection_v1(p_post bytea,p_token bytea,p_at timestamptz)
returns jsonb language sql stable security invoker set search_path='' as $scope$
 with scope as materialized (
  select * from employee_isolation_private.work_scope(p_post,p_token,p_at)
  where p_at is not null
 ), visible_rooms as materialized (
  select distinct s.restaurant_id,s.service_day,s.service_key,t.room_id
  from scope s cross join lateral employee_isolation_private.scoped_tables(s.restaurant_id,s.section) t
 )
 select jsonb_build_object('day',s.service_day,'key',s.service_key,'observedAt',p_at,
  'rooms',coalesce((select jsonb_agg(jsonb_build_object('room_id',r.id,'state',
   case when not r.active then 'closed' else coalesce(rs.state,'open') end,'active',r.active) order by r.id)
   from visible_rooms v join public.restaurant_rooms r on r.id=v.room_id and r.restaurant_id=v.restaurant_id
   left join private.rm384_room_states rs on rs.restaurant_id=v.restaurant_id and rs.room_id=v.room_id
    and rs.service_day=v.service_day and rs.service_key=v.service_key
   where v.restaurant_id=s.restaurant_id and v.service_day=s.service_day and v.service_key=s.service_key),'[]'::jsonb))
 from scope s
$scope$;
revoke all on function private.rm384_employee_room_projection_v1(bytea,bytea,timestamptz)
 from public,anon,authenticated,service_role,rm_employee_gateway_login,rm_employee_isolation_service;
commit;
