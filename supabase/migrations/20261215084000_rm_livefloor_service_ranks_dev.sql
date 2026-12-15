-- RM-LIVEFLOOR-05 DEV: rank assignments do not write to plan or reservation tables.
begin;
create table public.live_floor_service_ranks (
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  service_day date not null,
  service_key text not null check (service_key in ('lunch','dinner')),
  revision integer not null check (revision > 0),
  sections jsonb not null,
  primary key (restaurant_id,service_day,service_key)
);
create table public.live_floor_rank_templates (
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  name text not null check (name=btrim(name) and char_length(name) between 1 and 40),
  sections jsonb not null,
  primary key (restaurant_id,name)
);
alter table public.live_floor_service_ranks enable row level security;
alter table public.live_floor_rank_templates enable row level security;
revoke all on public.live_floor_service_ranks, public.live_floor_rank_templates from public, anon, authenticated;
grant select on public.live_floor_service_ranks, public.live_floor_rank_templates to authenticated;
create policy live_floor_ranks_admin_read on public.live_floor_service_ranks for select to authenticated
using (restaurant_id=(select private.staff_restaurant()) and (select private.current_staff_role())='fb_admin');
create policy live_floor_templates_admin_read on public.live_floor_rank_templates for select to authenticated
using (restaurant_id=(select private.staff_restaurant()) and (select private.current_staff_role())='fb_admin');

create function private.live_floor_rank_validate(rid uuid, sections jsonb) returns void
language plpgsql set search_path = '' as $$
declare s jsonb; tid text; seen_tables text[] := '{}'; seen_ranks text[] := '{}';
begin
  if jsonb_typeof(sections) is distinct from 'array' or octet_length(sections::text)>65536 then
    raise exception 'Rangs invalides' using errcode='22023';
  end if;
  if jsonb_array_length(sections)>128 then raise exception 'Trop de rangs' using errcode='22023'; end if;
  for s in select value from jsonb_array_elements(sections) loop
    if (private.live_floor_fields(s,array['id','name','color','tables'])
        and jsonb_typeof(s->'id')='string' and (s->>'id') ~ '^[A-Za-z0-9_-]{1,64}$'
        and (s->>'id') <> all(seen_ranks)
        and jsonb_typeof(s->'name')='string' and char_length(btrim(s->>'name')) between 1 and 20
        and jsonb_typeof(s->'color')='string' and (s->>'color') ~ '^#[0-9A-Fa-f]{6}$'
        and jsonb_typeof(s->'tables')='array') is not true then
      raise exception 'Rang invalide' using errcode='22023';
    end if;
    seen_ranks := array_append(seen_ranks,s->>'id');
    for tid in select value from jsonb_array_elements_text(s->'tables') loop
      if tid is null or tid = any(seen_tables) or not exists(
        select from public.restaurant_tables t where t.id::text=tid and t.restaurant_id=rid and t.active
      ) then raise exception 'Table de rang invalide' using errcode='22023'; end if;
      seen_tables := array_append(seen_tables,tid);
    end loop;
  end loop;
end $$;

create function private.save_live_floor_ranks_v1(p_restaurant uuid,p_user uuid,p_day date,p_service text,p_revision integer,p_sections jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare rid uuid := private.live_floor_scope(p_restaurant,p_user); saved integer;
begin
  if p_day is null or p_service is null or p_service not in ('lunch','dinner') or p_revision is null or p_revision<0 then
    raise exception 'Service invalide' using errcode='22023';
  end if;
  perform private.live_floor_rank_validate(rid,p_sections);
  if p_revision=0 then
    insert into public.live_floor_service_ranks values(rid,p_day,p_service,1,p_sections)
    on conflict do nothing returning revision into saved;
  else
    update public.live_floor_service_ranks set revision=revision+1,sections=p_sections
    where restaurant_id=rid and service_day=p_day and service_key=p_service and revision=p_revision
    returning revision into saved;
  end if;
  if saved is null then raise exception 'Rangs modifiés sur un autre appareil' using errcode='40001'; end if;
  return saved;
end $$;

create function private.create_live_floor_rank_template_v1(p_restaurant uuid,p_user uuid,p_name text,p_sections jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare rid uuid := private.live_floor_scope(p_restaurant,p_user);
begin
  perform private.live_floor_rank_validate(rid,p_sections);
  -- Serialize template creation only within one establishment.
  perform 1 from public.restaurants where id=rid for no key update;
  if (select count(*) from public.live_floor_rank_templates where restaurant_id=rid)>=100 then
    raise exception 'Limite de modèles atteinte' using errcode='22023';
  end if;
  insert into public.live_floor_rank_templates values(rid,btrim(p_name),p_sections);
end $$;

create function public.save_live_floor_ranks_v1(p_restaurant uuid,p_user uuid,p_day date,p_service text,p_revision integer,p_sections jsonb)
returns integer language sql security invoker set search_path='' as $$
  select private.save_live_floor_ranks_v1(p_restaurant,p_user,p_day,p_service,p_revision,p_sections)
$$;
create function public.create_live_floor_rank_template_v1(p_restaurant uuid,p_user uuid,p_name text,p_sections jsonb)
returns void language sql security invoker set search_path='' as $$
  select private.create_live_floor_rank_template_v1(p_restaurant,p_user,p_name,p_sections)
$$;
revoke all on function private.live_floor_rank_validate(uuid,jsonb),
  private.save_live_floor_ranks_v1(uuid,uuid,date,text,integer,jsonb), public.save_live_floor_ranks_v1(uuid,uuid,date,text,integer,jsonb),
  private.create_live_floor_rank_template_v1(uuid,uuid,text,jsonb), public.create_live_floor_rank_template_v1(uuid,uuid,text,jsonb)
from public, anon, authenticated;
grant execute on function private.save_live_floor_ranks_v1(uuid,uuid,date,text,integer,jsonb), public.save_live_floor_ranks_v1(uuid,uuid,date,text,integer,jsonb),
  private.create_live_floor_rank_template_v1(uuid,uuid,text,jsonb), public.create_live_floor_rank_template_v1(uuid,uuid,text,jsonb) to authenticated;
commit;
