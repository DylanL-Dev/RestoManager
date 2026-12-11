-- RM-LIVEFLOOR-03B DEV. Add optional visual dimensions to the existing v1 format.
-- No data rewrite or privilege change. If needed, disable dimension controls in a build
-- that retains the compatible reader and writer; leave this validator in place.
-- Pre-dimension builds do not understand plans containing the new optional keys.
begin;
create or replace function private.live_floor_validate(rid uuid, p jsonb) returns void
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
    if ((private.live_floor_fields(item,array['room','x','y','r','type'])
        or (private.live_floor_fields(item,array['room','x','y','r','type','w','h'])
          and private.live_floor_number(item->'w',20,600)
          and private.live_floor_number(item->'h',20,600)
          and (item->>'type' not like 'round%' and item->>'type' not like 'square%' and item->>'type'<>'high' or item->'w'=item->'h')))
        and rm is not null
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
commit;
