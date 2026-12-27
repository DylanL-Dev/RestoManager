CREATE OR REPLACE FUNCTION employee_isolation_private.work_scope(p_post bytea, p_token bytea, p_at timestamp with time zone)
 RETURNS TABLE(restaurant_id uuid, employee_id uuid, display_name text, service_day date, service_key text, starts_at timestamp with time zone, ends_at timestamp with time zone, section jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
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
$function$;
