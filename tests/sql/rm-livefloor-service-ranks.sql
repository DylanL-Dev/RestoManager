-- Isolated PostgreSQL fixture only; run after the DEV rank migration.
insert into public.restaurants(id) values ('00000000-0000-4000-8000-000000000001'),('00000000-0000-4000-8000-000000000002');
insert into public.restaurant_tables(id,restaurant_id,active) values
 ('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001',true),
 ('00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000002',true);
insert into public.live_floor_plans values ('00000000-0000-4000-8000-000000000001',3,'{"test":"draft"}',2,'{"test":"published"}');
set role authenticated;
select set_config('lf.restaurant','00000000-0000-4000-8000-000000000001',false),
       set_config('lf.user','00000000-0000-4000-8000-000000000091',false),
       set_config('lf.role','fb_admin',false);
do $$
declare
 rid uuid := '00000000-0000-4000-8000-000000000001';
 actor uuid := '00000000-0000-4000-8000-000000000091';
 other uuid := '00000000-0000-4000-8000-000000000002';
 payload jsonb := '[{"id":"s","name":"Sacha","color":"#123456","tables":["00000000-0000-4000-8000-000000000011"]}]';
begin
  if public.save_live_floor_ranks_v1(rid,actor,'2032-11-08','dinner',0,payload)<>1 then raise exception 'Initial revision'; end if;
  perform public.save_live_floor_ranks_v1(rid,actor,'2032-11-08','lunch',0,'[]');
  perform public.create_live_floor_rank_template_v1(rid,actor,'Dîner fictif',payload);
  begin
    perform public.save_live_floor_ranks_v1(rid,actor,'2032-11-08','dinner',0,'[]');
    raise exception 'Stale update permitted';
  exception when serialization_failure then null; end;
  begin
    perform public.save_live_floor_ranks_v1(other,actor,'2032-11-08','dinner',0,payload);
    raise exception 'Other restaurant write permitted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.save_live_floor_ranks_v1(rid,actor,'2032-11-08','dinner',1,replace(payload::text,'000000000011','000000000021')::jsonb);
    raise exception 'Other restaurant table permitted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.save_live_floor_ranks_v1(rid,'00000000-0000-4000-8000-000000000099','2032-11-08','dinner',1,payload);
    raise exception 'Another identity permitted';
  exception when insufficient_privilege then null; end;
  if (select sections from public.live_floor_service_ranks where service_key='dinner') is distinct from payload or
     (select sections from public.live_floor_service_ranks where service_key='lunch') is distinct from '[]'::jsonb or
     (select sections from public.live_floor_rank_templates where name='Dîner fictif') is distinct from payload
  then raise exception 'Service or template isolation'; end if;
  if not exists(select from public.live_floor_plans where draft_version=3 and published_version=2
    and draft='{"test":"draft"}' and published='{"test":"published"}') then raise exception 'Plan changed'; end if;
  perform set_config('lf.role','reception',false);
  if exists(select from public.live_floor_service_ranks) or exists(select from public.live_floor_rank_templates)
  then raise exception 'Reception read permitted'; end if;
  begin
    perform public.create_live_floor_rank_template_v1(rid,actor,'Interdit',payload);
    raise exception 'Reception write permitted';
  exception when insufficient_privilege then null; end;
  perform set_config('lf.role','fb_admin',false);
  perform set_config('lf.restaurant',other::text,false);
  if exists(select from public.live_floor_service_ranks) or exists(select from public.live_floor_rank_templates)
  then raise exception 'Other restaurant read permitted'; end if;
end $$;
reset role;
