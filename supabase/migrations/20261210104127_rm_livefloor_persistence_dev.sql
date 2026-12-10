-- RM-LIVEFLOOR-02 DEV. Only layout geometry and editor-defined sections.
begin;
create table public.live_floor_plans (
  restaurant_id uuid primary key references public.restaurants(id) on delete cascade,
  draft_version integer not null check (draft_version > 0),
  draft jsonb not null,
  published_version integer not null default 0,
  published jsonb,
  check ((published is null) = (published_version = 0))
);
create table public.live_floor_history (
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  version integer not null,
  draft_version integer not null,
  payload jsonb not null,
  published_at timestamptz not null default now(),
  published_by uuid not null,
  primary key (restaurant_id, version)
);

alter table public.live_floor_plans enable row level security;
alter table public.live_floor_history enable row level security;
revoke all on public.live_floor_plans, public.live_floor_history from public, anon, authenticated;
grant select on public.live_floor_plans, public.live_floor_history to authenticated;
create policy live_floor_admin_read on public.live_floor_plans for select to authenticated
using (restaurant_id = (select private.staff_restaurant()) and (select private.current_staff_role()) = 'fb_admin');
create policy live_floor_admin_read on public.live_floor_history for select to authenticated
using (restaurant_id = (select private.staff_restaurant()) and (select private.current_staff_role()) = 'fb_admin');

create function private.live_floor_fields(v jsonb, fields text[]) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(v) = 'object' and v ?& fields and v - fields = '{}'::jsonb
$$;
create function private.live_floor_number(v jsonb, lo numeric, hi numeric) returns boolean
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(v) = 'number' then (v::text)::numeric between lo and hi else false end
$$;

create function private.live_floor_validate(rid uuid, p jsonb) returns void
language plpgsql set search_path = '' as $$
declare
  rm jsonb; item jsonb; win jsonb; k text; entry record; section jsonb;
  rooms jsonb := '{}'; ids text[] := '{}'; assigned text[] := '{}';
  shape_types text[] := array['round2','round4','round8','square2','square4','rect6','rect8','rect10','bench','high'];
begin
  if (private.live_floor_fields(p,array['version','rooms','pos','decor','sections'])
      and octet_length(p::text) <= 524288 and p->'version' = '1'
      and jsonb_typeof(p->'pos') = 'object'
      and jsonb_array_length(p->'rooms') between 1 and 128
      and jsonb_array_length(p->'decor') <= 2000
      and jsonb_array_length(p->'sections') <= 128) is not true then
    raise exception 'Format de plan invalide' using errcode='22023';
  end if;
  for rm in select value from jsonb_array_elements(p->'rooms') loop
    k := rm->>'id';
    if (private.live_floor_fields(rm,array['id','x','y','w','h','floor','wins'])
        and not rooms ? k and exists(select from public.restaurant_rooms r
          where r.id::text=k and r.restaurant_id=rid and r.active)
        and private.live_floor_number(rm->'x',-100000,100000) and private.live_floor_number(rm->'y',-100000,100000)
        and private.live_floor_number(rm->'w',100,30000) and private.live_floor_number(rm->'h',100,30000)
        and rm->>'floor' in ('pl','carpet') and jsonb_array_length(rm->'wins') <= 32) is not true then
      raise exception 'Salle ou dimensions invalides' using errcode='22023';
    end if;
    for win in select value from jsonb_array_elements(rm->'wins') loop
      if (private.live_floor_fields(win,array['side','a','b']) and win->>'side' in ('l','r','t','b')
          and private.live_floor_number(win->'a',0,30000) and private.live_floor_number(win->'b',0,30000)
          and (win->'a') < (win->'b') and (win->'b') <=
            case when win->>'side' in ('l','r') then rm->'h' else rm->'w' end) is not true then
        raise exception 'Fenêtre invalide' using errcode='22023';
      end if;
    end loop;
    rooms := rooms || jsonb_build_object(k,rm);
  end loop;
  if exists(select from public.restaurant_rooms r where r.restaurant_id=rid and r.active and not rooms ? r.id::text) then
    raise exception 'Catalogue des salles modifié' using errcode='22023';
  end if;
  for entry in select key, value from jsonb_each(p->'pos') loop
    item := entry.value;
    rm := rooms->(item->>'room');
    if (private.live_floor_fields(item,array['room','x','y','r','type']) and rm is not null
        and exists(select from public.restaurant_tables t where t.id=(substring(entry.key from 3))::uuid
          and entry.key='t-'||t.id::text and t.restaurant_id=rid and t.active and t.room_id::text=item->>'room')
        and item->>'type' = any(shape_types) and private.live_floor_number(item->'r',0,359)
        and private.live_floor_number(item->'x',(rm->>'x')::numeric,(rm->>'x')::numeric+(rm->>'w')::numeric)
        and private.live_floor_number(item->'y',(rm->>'y')::numeric,(rm->>'y')::numeric+(rm->>'h')::numeric)) is not true then
      raise exception 'Table ou position invalide' using errcode='22023';
    end if;
  end loop;
  for item in select value from jsonb_array_elements(p->'decor') loop
    rm := rooms->(item->>'room'); k := item->>'id';
    if (private.live_floor_fields(item,array['id','type','room','x','y','w','h','r','label'])
        and k ~ '^(d[0-9a-f-]+|ad-[a-z0-9-]+)$' and length(k)<=128 and not k=any(ids)
        and rm is not null and item->>'type' in ('entry','exit','kitchen','passage','bar','plant','sofa','wall','pillar')
        and jsonb_typeof(item->'label')='string' and length(item->>'label')<=64
        and private.live_floor_number(item->'x',(rm->>'x')::numeric,(rm->>'x')::numeric+(rm->>'w')::numeric)
        and private.live_floor_number(item->'y',(rm->>'y')::numeric,(rm->>'y')::numeric+(rm->>'h')::numeric)
        and private.live_floor_number(item->'w',1,30000) and private.live_floor_number(item->'h',1,30000)
        and private.live_floor_number(item->'r',0,359)) is not true then
      raise exception 'Élément de salle invalide' using errcode='22023';
    end if;
    ids := array_append(ids,k);
  end loop;
  for section in select value from jsonb_array_elements(p->'sections') loop
    k := section->>'id';
    if (private.live_floor_fields(section,array['id','name','color','tables'])
        and k ~ '^w[0-9a-f-]{1,64}$' and not k=any(ids) and jsonb_typeof(section->'name')='string'
        and length(trim(section->>'name')) between 1 and 40 and section->>'color' ~ '^#[0-9a-fA-F]{6}$'
        and jsonb_typeof(section->'tables')='array') is not true then
      raise exception 'Rang invalide' using errcode='22023';
    end if;
    ids := array_append(ids,k);
    for k in select value from jsonb_array_elements_text(section->'tables') loop
      if (p->'pos' ? k and not k=any(assigned)) is not true then
        raise exception 'Affectation de rang invalide' using errcode='22023';
      end if;
      assigned := array_append(assigned,k);
    end loop;
  end loop;
exception when invalid_text_representation then
  raise exception 'Identifiant de table invalide' using errcode='22023';
end $$;

-- Scope is derived here. Client assertions prevent a queued operation crossing an identity change.
create function private.live_floor_scope(expected_restaurant uuid, expected_user uuid) returns uuid
language plpgsql stable set search_path = '' as $$
declare rid uuid := private.staff_restaurant();
begin
  if auth.uid() is null or rid is null or private.current_staff_role() is distinct from 'fb_admin'
     or rid is distinct from expected_restaurant or auth.uid() is distinct from expected_user then
    raise exception 'Accès refusé' using errcode='42501';
  end if;
  return rid;
end $$;

create function private.save_live_floor_draft_v1(p_restaurant uuid,p_user uuid,p_expected_version integer,p_payload jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare rid uuid := private.live_floor_scope(p_restaurant,p_user); saved integer;
begin
  if p_expected_version is null or p_expected_version < 0 then
    raise exception 'Version requise' using errcode='22023';
  end if;
  perform private.live_floor_validate(rid,p_payload);
  if p_expected_version=0 then
    insert into public.live_floor_plans(restaurant_id,draft_version,draft) values(rid,1,p_payload)
      on conflict (restaurant_id) do nothing returning draft_version into saved;
  else
    update public.live_floor_plans set draft=p_payload,draft_version=draft_version+1
      where restaurant_id=rid and draft_version=p_expected_version returning draft_version into saved;
  end if;
  if saved is null then raise exception 'Conflit de brouillon' using errcode='40001'; end if;
  return saved;
end $$;

create function private.publish_live_floor_v1(p_restaurant uuid,p_user uuid,p_expected_version integer,p_expected_published integer)
returns integer language plpgsql security definer set search_path = '' as $$
declare rid uuid := private.live_floor_scope(p_restaurant,p_user); plan public.live_floor_plans;
begin
  if p_expected_version is null or p_expected_version<1 or p_expected_published is null or p_expected_published<0 then
    raise exception 'Versions requises' using errcode='22023';
  end if;
  select * into plan from public.live_floor_plans where restaurant_id=rid for update;
  if not found or plan.draft_version<>p_expected_version or plan.published_version<>p_expected_published then
    raise exception 'Conflit de publication' using errcode='40001';
  end if;
  perform private.live_floor_validate(rid,plan.draft);
  update public.live_floor_plans set published=draft,published_version=published_version+1 where restaurant_id=rid;
  insert into public.live_floor_history(restaurant_id,version,draft_version,payload,published_by)
    values(rid,plan.published_version+1,plan.draft_version,plan.draft,auth.uid());
  return plan.published_version+1;
end $$;

create function public.save_live_floor_draft_v1(p_restaurant uuid,p_user uuid,p_expected_version integer,p_payload jsonb)
returns integer language sql security invoker set search_path = '' as $$
  select private.save_live_floor_draft_v1(p_restaurant,p_user,p_expected_version,p_payload)
$$;
create function public.publish_live_floor_v1(p_restaurant uuid,p_user uuid,p_expected_version integer,p_expected_published integer)
returns integer language sql security invoker set search_path = '' as $$
  select private.publish_live_floor_v1(p_restaurant,p_user,p_expected_version,p_expected_published)
$$;
revoke all on function private.live_floor_fields(jsonb,text[]), private.live_floor_number(jsonb,numeric,numeric),
  private.live_floor_scope(uuid,uuid), private.live_floor_validate(uuid,jsonb),
  private.save_live_floor_draft_v1(uuid,uuid,integer,jsonb), private.publish_live_floor_v1(uuid,uuid,integer,integer),
  public.save_live_floor_draft_v1(uuid,uuid,integer,jsonb), public.publish_live_floor_v1(uuid,uuid,integer,integer)
  from public, anon, authenticated;
grant execute on function private.save_live_floor_draft_v1(uuid,uuid,integer,jsonb), private.publish_live_floor_v1(uuid,uuid,integer,integer),
  public.save_live_floor_draft_v1(uuid,uuid,integer,jsonb), public.publish_live_floor_v1(uuid,uuid,integer,integer) to authenticated;
commit;
