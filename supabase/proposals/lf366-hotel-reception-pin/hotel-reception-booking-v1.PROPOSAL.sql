-- LF366 — réservations Hôtel par un salarié Réception identifié au PIN.
-- PROPOSITION hors migrations. L'installation n'ouvre rien : aucun GRANT à la passerelle,
-- aucun établissement activé, aucun droit personnel attribué (voir ARM.PROPOSAL).
--
-- Dépendances : identité et suivi Hôtel (#447), journal Réception (#372), états de salles
-- (RM384, déjà routés dans le moteur). Aucune fonction partagée n'est remplacée.
--
-- * Pas d'impersonation : auth.uid() reste nul, created_by reste nul. L'auteur (salarié + poste)
--   est écrit dans booking_operations, dans la même transaction que la réservation.
-- * Le moteur existant choisit les tables (rm384_ranked_new_booking_sets_v1 / ranked_booking_sets).
--   Ces fonctions s'appuient sur la RLS : elles sont exécutées par un rôle dédié, sans connexion,
--   limité à l'établissement prouvé, sur le modèle de rm015_public_writer (RM015).
-- * Même verrou d'établissement que le Restaurant, la Réception et le Web : la vérification et
--   l'écriture sont atomiques, donc aucun maintien durable n'est créé ; ceux des autres sont respectés.
begin;
set local search_path=pg_catalog;
set local lock_timeout='3s';

do $preflight$
declare missing text;
begin
  select string_agg(f,', ') into missing from unnest(array[
    'hotel_reception_private.desk_read_v1(bytea,bytea,text)',
    'hotel_reception_private.desk_reservations_v1(uuid,date,integer)',
    'private.rm_reception_state_v1(text,text,text)',
    'private.rm_reception_notes_v1(text)',
    'private.rm_reception_journal_v1()',
    'private.ranked_booking_sets(uuid,uuid[],integer,timestamptz,timestamptz)',
    'private.restaurant_service_open_at_v1(uuid,timestamptz)',
    'private.rm384_ranked_new_booking_sets_v1(uuid,uuid,uuid[],integer,timestamptz,timestamptz)',
    'private.rm384_assert_new_booking_tables_v1(uuid,timestamptz,timestamptz,uuid[])',
    'private.rm384_arrival_window_v1(uuid,timestamptz)'
  ]) f where to_regprocedure(f) is null;
  if missing is not null or to_regclass('private.rm_release05_capacity_commitments') is null
     or not exists (select 1 from pg_trigger where tgrelid='public.reservations'::regclass
       and tgname='rm_reception_journal_v1' and tgenabled='O') then
    raise exception 'LF366: prérequis absent : %',coalesce(missing,'journal Réception ou engagements');
  end if;
end $preflight$;

-- 1. Données privées --------------------------------------------------------------------------
create table hotel_reception_private.booking_venues (
  restaurant_id uuid primary key references hotel_reception_private.venues(restaurant_id),
  enabled boolean not null default false
);
-- Permissions personnelles. Pas de ligne = consultation seule.
create table hotel_reception_private.booking_rights (
  restaurant_id uuid not null,
  employee_id uuid not null,
  rights text[] not null check (rights <@ array['create','edit','cancel'] and array_position(rights,null) is null),
  updated_by uuid not null,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (restaurant_id,employee_id),
  foreign key (restaurant_id,employee_id) references hotel_reception_private.profiles(restaurant_id,id)
);
-- Audit et reçu d'idempotence en une seule ligne : l'un n'existe jamais sans l'autre.
create table hotel_reception_private.booking_operations (
  restaurant_id uuid not null,
  operation_key uuid not null,
  operation text not null check (operation in ('create','edit','cancel')),
  reservation_id uuid not null,
  employee_id uuid not null,
  post_id uuid not null,
  request_digest bytea not null check (octet_length(request_digest)=32),
  before_state jsonb,
  after_state jsonb not null,
  result jsonb not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (restaurant_id,operation_key),
  foreign key (restaurant_id,employee_id) references hotel_reception_private.profiles(restaurant_id,id),
  foreign key (restaurant_id,post_id) references hotel_reception_private.posts(restaurant_id,id)
);
create index booking_operations_reservation_idx
  on hotel_reception_private.booking_operations(restaurant_id,reservation_id,created_at);
alter table hotel_reception_private.booking_venues enable row level security;
alter table hotel_reception_private.booking_rights enable row level security;
alter table hotel_reception_private.booking_operations enable row level security;
revoke all on hotel_reception_private.booking_venues,hotel_reception_private.booking_rights,
  hotel_reception_private.booking_operations
  from public,anon,authenticated,service_role,rm_hotel_reception_gateway;

-- 2. Rôle d'écriture borné --------------------------------------------------------------------
create role rm_hotel_reception_writer nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
do $$ begin execute format('grant rm_hotel_reception_writer to %I with inherit true, set true',current_user); end $$;
grant usage on schema public,private to rm_hotel_reception_writer;
grant usage,create on schema hotel_reception_private to rm_hotel_reception_writer;

grant select on public.restaurant_hours,public.service_closures,public.restaurant_rooms,public.restaurant_tables,
  public.table_fusion_links,public.table_holds,public.reservations,public.reservation_tables,
  private.rm384_room_states to rm_hotel_reception_writer;
grant insert(restaurant_id,guest_name,hotel_room,party_size,starts_at,ends_at,notes),
  update(guest_name,hotel_room,party_size,starts_at,ends_at,notes,status,updated_at,edit_version)
  on public.reservations to rm_hotel_reception_writer;
grant insert(restaurant_id,reservation_id,table_id),delete on public.reservation_tables to rm_hotel_reception_writer;
grant execute on function private.ranked_booking_sets(uuid,uuid[],integer,timestamptz,timestamptz),
  private.restaurant_service_open_at_v1(uuid,timestamptz),
  private.rm384_ranked_new_booking_sets_v1(uuid,uuid,uuid[],integer,timestamptz,timestamptz),
  private.rm384_assert_new_booking_tables_v1(uuid,timestamptz,timestamptz,uuid[]),
  private.rm384_assert_selection_v1(uuid[]),
  private.rm384_arrival_window_v1(uuid,timestamptz),private.rm384_shift_window_v1(uuid,date,text),
  private.rm384_open_tables_v1(uuid,date,text) to rm_hotel_reception_writer;

-- L'établissement est posé par desk_booking_v1 après vérification des deux preuves. Sans lui, la
-- comparaison est nulle : aucune ligne. Ces politiques ne concernent aucun autre rôle.
do $policies$
declare t text;
begin
  foreach t in array array['public.restaurant_hours','public.service_closures','public.restaurant_rooms',
    'public.restaurant_tables','public.table_fusion_links','public.table_holds','public.reservations',
    'public.reservation_tables','private.rm384_room_states'] loop
    execute format($p$create policy lf366_hotel_reception on %s to rm_hotel_reception_writer
      using (restaurant_id=(select nullif(current_setting('lf366.hotel_venue',true),'')::uuid))
      with check (restaurant_id=(select nullif(current_setting('lf366.hotel_venue',true),'')::uuid))$p$,t);
  end loop;
end $policies$;

-- 3. Verdict d'un créneau : même calcul pour l'affichage et pour l'écriture ----------------------
create function hotel_reception_private.booking_slot_v1(p_reservation uuid,p_previous uuid[],p_guests integer,
  p_start timestamptz,p_end timestamptz,p_room text,p_lock boolean)
returns table(state text,ids uuid[]) language plpgsql security definer set search_path='' as $$
declare
  venue uuid := nullif(current_setting('lf366.hotel_venue',true),'')::uuid;
  candidate uuid[];
  t uuid;
begin
  ids := null;
  if venue is null or p_start<now()-interval '5 minutes'
     or not private.restaurant_service_open_at_v1(venue,p_start)
     or not exists (select 1 from private.rm384_arrival_window_v1(venue,p_start))
     or exists (select 1 from public.service_closures c where c.restaurant_id=venue
       and c.service_date=(p_start at time zone 'Europe/Paris')::date) then
    state := 'out_of_service'; return next; return;
  end if;
  for candidate in select c.ids
    from private.rm384_ranked_new_booking_sets_v1(venue,p_reservation,p_previous,p_guests,p_start,p_end)
      with ordinality c(ids,position)
    where (cardinality(c.ids)<=3 or c.ids=p_previous) order by c.position loop
    -- Un groupe historique n'est repris que si ses tables sont toujours reliées.
    continue when cardinality(candidate)>1 and cardinality(candidate)<>(
      with recursive reached(id) as (
        select candidate[1] union
        select case when l.table_a=r.id then l.table_b else l.table_a end from reached r
          join public.table_fusion_links l on r.id in (l.table_a,l.table_b)
          where l.table_a=any(candidate) and l.table_b=any(candidate)
      ) select count(*) from reached);
    if p_lock then
      for t in select x from unnest(candidate) x order by x loop
        perform pg_advisory_xact_lock(hashtextextended(t::text,0));
      end loop;
      continue when not exists (select 1
        from private.rm384_ranked_new_booking_sets_v1(venue,p_reservation,p_previous,p_guests,p_start,p_end) c
        where c.ids=candidate);
    end if;
    ids := candidate; exit;
  end loop;
  state := case when ids is null then 'fully_booked'
    when exists (select 1 from public.reservations r where r.restaurant_id=venue
      and r.id is distinct from p_reservation and lower(btrim(r.hotel_room))=lower(p_room)
      and r.status in ('reserved','confirmed','late','arrived','seated')
      and r.starts_at<p_end and r.ends_at>p_start) then 'room_conflict'
    else 'available' end;
  return next;
end $$;

-- 4. Écriture seule, après verdict -----------------------------------------------------------
create function hotel_reception_private.booking_write_v1(p_action text,p_reservation uuid,p_name text,p_room text,
  p_guests integer,p_start timestamptz,p_end timestamptz,p_notes text,p_tables uuid[])
returns uuid language plpgsql security definer set search_path='' as $$
declare
  venue uuid := nullif(current_setting('lf366.hotel_venue',true),'')::uuid;
  target uuid := p_reservation;
begin
  if p_tables is not null then
    perform private.rm384_assert_new_booking_tables_v1(venue,p_start,p_end,p_tables);
  end if;
  if p_action='create' then
    insert into public.reservations(restaurant_id,guest_name,hotel_room,party_size,starts_at,ends_at,notes)
      values(venue,p_name,p_room,p_guests,p_start,p_end,p_notes) returning id into target;
  elsif p_action='edit' then
    update public.reservations set guest_name=p_name,hotel_room=p_room,party_size=p_guests,
      starts_at=p_start,ends_at=p_end,notes=p_notes,updated_at=clock_timestamp()
      where restaurant_id=venue and id=target;
  else
    update public.reservations set status='cancelled',updated_at=clock_timestamp()
      where restaurant_id=venue and id=target;
  end if;
  if not found then raise exception 'Réservation introuvable.' using errcode='P0002'; end if;
  if p_tables is not null then
    delete from public.reservation_tables where restaurant_id=venue and reservation_id=target;
    insert into public.reservation_tables(restaurant_id,reservation_id,table_id)
      select venue,target,x from unnest(p_tables) x;
  end if;
  return target;
end $$;

revoke all on function hotel_reception_private.booking_slot_v1(uuid,uuid[],integer,timestamptz,timestamptz,text,boolean),
  hotel_reception_private.booking_write_v1(text,uuid,text,text,integer,timestamptz,timestamptz,text,uuid[])
  from public,anon,authenticated,service_role,rm_hotel_reception_gateway;
alter function hotel_reception_private.booking_slot_v1(uuid,uuid[],integer,timestamptz,timestamptz,text,boolean)
  owner to rm_hotel_reception_writer;
alter function hotel_reception_private.booking_write_v1(text,uuid,text,text,integer,timestamptz,timestamptz,text,uuid[])
  owner to rm_hotel_reception_writer;
do $$ begin execute format('grant execute on function
  hotel_reception_private.booking_slot_v1(uuid,uuid[],integer,timestamptz,timestamptz,text,boolean),
  hotel_reception_private.booking_write_v1(text,uuid,text,text,integer,timestamptz,timestamptz,text,uuid[]) to %I',current_user); end $$;
revoke create on schema hotel_reception_private from rm_hotel_reception_writer;
do $$ begin execute format('grant rm_hotel_reception_writer to %I with inherit false, set true',current_user); end $$;

-- Un dossier n'est modifiable ici que s'il est Hôtel, à venir ou en cours, et issu de l'équipe.
-- Les demandes Web gardent leur propre circuit (rm015_watch_booking).
create function hotel_reception_private.booking_open_v1(r public.reservations)
returns boolean language sql stable security invoker set search_path='' as $$
  select r.source_channel='staff' and r.status in ('reserved','confirmed','late') and r.ends_at>now()
    and (nullif(btrim(r.hotel_room),'') is not null or position('[RESTOMANAGER:HOTEL]' in coalesce(r.notes,''))>0)
$$;

-- 5. Entrée unique du poste -------------------------------------------------------------------
-- Réponse : {ok:false,code:'denied'} si une preuve ou un droit manque, sinon {ok:true,data:…}.
-- Un refus métier est une donnée : {ok:false,state:…}. Aucune table, aucun rang ne sort d'ici.
create function hotel_reception_private.desk_booking_v1(p_post bytea,p_token bytea,p_action text,p_key uuid,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  venue uuid; employee uuid; post uuid; allowed text[]; stamp timestamptz;
  hours public.restaurant_hours%rowtype;
  old public.reservations%rowtype; fresh public.reservations%rowtype;
  receipt hotel_reception_private.booking_operations%rowtype;
  digest bytea; previous uuid[]; chosen uuid[]; verdict text; outcome jsonb;
  g integer; s timestamptz; e timestamptz; starts timestamptz[]; room text; guest text; texts text;
  max_notes constant integer := case p_action when 'edit' then 2000 else 500 end; -- 500 à la création, comme #372
  old_state jsonb; changes text[]; target uuid; lock_room text;
  err_code text; err_message text; err_detail text;
  denied constant jsonb := '{"ok":false,"code":"denied"}';
begin
  if octet_length(p_post) is distinct from 32 or octet_length(p_token) is distinct from 32 or p_action is null
     or p_action not in ('context','reservations','availability','create','edit','cancel') then return denied; end if;
  select p.restaurant_id into venue from hotel_reception_private.posts p
    where p.credential_hash=p_post and p.revoked_at is null;
  if venue is null then return denied; end if;
  -- Même ordre que les révocations (#447) : elles attendent la fin de l'opération, ou la précèdent.
  perform pg_advisory_xact_lock(hashtextextended('hotel-reception-pin-v1:'||venue::text,0));
  stamp := clock_timestamp();
  select x.employee_id,x.post_id into employee,post
    from hotel_reception_private.sessions x
    join hotel_reception_private.venues v on v.restaurant_id=x.restaurant_id and v.enabled
    join hotel_reception_private.desk_venues d on d.restaurant_id=x.restaurant_id and d.enabled
    join hotel_reception_private.booking_venues b on b.restaurant_id=x.restaurant_id and b.enabled
    join hotel_reception_private.posts p on (p.restaurant_id,p.id)=(x.restaurant_id,x.post_id)
    join hotel_reception_private.profiles f on (f.restaurant_id,f.id)=(x.restaurant_id,x.employee_id)
    where x.restaurant_id=venue and p.credential_hash=p_post and x.token_hash=p_token
      and p.revoked_at is null and f.revoked_at is null and x.expires_at>stamp
    for share of x,v,d,b,p,f;
  if not found then return denied; end if;
  select r.rights into allowed from hotel_reception_private.booking_rights r
    where r.restaurant_id=venue and r.employee_id=employee for share;
  if coalesce(cardinality(allowed),0)=0 then return denied; end if;
  if p_action in ('create','edit','cancel') and not p_action=any(allowed)
     or p_action='availability' and not allowed && array['create','edit'] then return denied; end if;

  select * into hours from public.restaurant_hours h where h.restaurant_id=venue;
  if p_action='context' then
    return jsonb_build_object('ok',true,'data',jsonb_build_object('version',1,'scope','hotel_reception','booking',true,
      'rights',to_jsonb(allowed),'placement',false,'tables',false,'hours',jsonb_build_object(
        'duration',hours.duration,'weeklySchedule',hours.weekly_schedule,'shifts',jsonb_build_object(
          'lunch',jsonb_build_object('enabled',hours.lunch_enabled,'start',to_char(hours.lunch_start,'HH24:MI'),'end',to_char(hours.lunch_end,'HH24:MI')),
          'dinner',jsonb_build_object('enabled',hours.dinner_enabled,'start',to_char(hours.dinner_start,'HH24:MI'),'end',to_char(hours.dinner_end,'HH24:MI'))))));
  elsif p_action='reservations' then
    -- Projection de #447, plus la version à présenter pour modifier. Une seule instruction : la
    -- version correspond toujours aux valeurs affichées.
    return jsonb_build_object('ok',true,'data',coalesce((select jsonb_agg(item||case
        when hotel_reception_private.booking_open_v1(r) then jsonb_build_object('editVersion',r.edit_version) else '{}' end)
      from hotel_reception_private.desk_reservations_v1(venue,null,62) item
      join public.reservations r on r.restaurant_id=venue and r.id=(item->>'id')::uuid),'[]'::jsonb));
  end if;

  if jsonb_typeof(p_input) is distinct from 'object' then return '{"ok":true,"data":{"ok":false,"state":"invalid"}}'; end if;
  perform set_config('lf366.hotel_venue',venue::text,true);

  if p_action='availability' then
    begin
      g := (p_input->>'guests')::integer;
      room := nullif(btrim(p_input->>'room'),'');
      select array_agg(x::timestamptz order by n) into starts
        from jsonb_array_elements_text(p_input->'starts') with ordinality q(x,n);
    exception when data_exception then g := null;
    end;
    if g is null or g not between 1 and 50 or coalesce(cardinality(starts),0) not between 1 and 8
       or room is null or length(room)>40 then
      return '{"ok":true,"data":{"ok":false,"state":"invalid"}}';
    end if;
    outcome := '[]';
    foreach s in array starts loop
      select q.state into verdict from hotel_reception_private.booking_slot_v1(
        null,null,g,s,s+make_interval(mins=>hours.duration),room,false) q;
      outcome := outcome||jsonb_build_object('start',s,'state',verdict);
    end loop;
    perform set_config('lf366.hotel_venue','',true);
    return jsonb_build_object('ok',true,'data',outcome);
  end if;

  -- Mutations : verrou commun au Restaurant, à la Réception et au Web, puis rejeu éventuel.
  if p_key is null then return '{"ok":true,"data":{"ok":false,"state":"invalid"}}'; end if;
  perform pg_advisory_xact_lock(hashtextextended('restaurant-mutation-v1:'||venue::text,0));
  stamp := clock_timestamp();
  digest := sha256(convert_to(p_action||E'\n'||p_input::text,'UTF8'));
  select * into receipt from hotel_reception_private.booking_operations o
    where o.restaurant_id=venue and o.operation_key=p_key;
  if found then
    if (receipt.employee_id,receipt.post_id,receipt.request_digest)=(employee,post,digest) then
      return jsonb_build_object('ok',true,'data',receipt.result);
    end if;
    return denied; -- clé d'un autre salarié, d'un autre poste ou d'une autre demande
  end if;

  begin
    if p_action<>'create' then
      select * into old from public.reservations r
        where r.restaurant_id=venue and r.id=(p_input->>'id')::uuid for update;
      if not found or old.source_channel<>'staff' or nullif(btrim(old.hotel_room),'') is null
         and position('[RESTOMANAGER:HOTEL]' in coalesce(old.notes,''))=0 then
        raise exception 'Dossier absent.' using errcode='P0001',detail='LF366:not_found';
      end if;
      if old.edit_version is distinct from (p_input->>'version')::uuid then
        raise exception 'Dossier modifié.' using errcode='P0001',detail='LF366:stale';
      end if;
      if not hotel_reception_private.booking_open_v1(old) then
        raise exception 'Dossier fermé.' using errcode='P0001',detail='LF366:status';
      end if;
      select array_agg(a.table_id order by a.table_id) into previous from public.reservation_tables a
        where a.restaurant_id=venue and a.reservation_id=old.id;
      old_state := jsonb_build_object('guest_name',old.guest_name,'hotel_room',old.hotel_room,'party_size',old.party_size,
        'starts_at',old.starts_at,'ends_at',old.ends_at,'status',old.status,'notes',old.notes,'tables',to_jsonb(previous));
    end if;

    if p_action='cancel' then
      target := hotel_reception_private.booking_write_v1('cancel',old.id,null,null,null,null,null,null,null);
    else
      room := nullif(btrim(p_input->>'room'),'');
      guest := coalesce(nullif(btrim(p_input->>'name'),''),'Chambre '||room);
      g := (p_input->>'guests')::integer;
      s := coalesce((p_input->>'start')::timestamptz,old.starts_at);
      e := s+case when p_action='edit' then old.ends_at-old.starts_at else make_interval(mins=>hours.duration) end;
      if room is null or length(room)>40 or length(guest)>160 or g is null or g not between 1 and 50
         or e is null or e<=s or e-s>interval '6 hours' or length(coalesce(p_input->>'notes',''))>max_notes then
        raise exception 'Saisie invalide.' using errcode='22023',detail='INVALID_INPUT';
      end if;
      texts := case
        when p_action='create' then private.rm_reception_notes_v1(p_input->>'notes')
        when p_input ? 'notes' then concat_ws(E'\n',nullif(btrim(regexp_replace(p_input->>'notes',
          '\[RESTOMANAGER:[A-Z_]+\]','','g'),E' \r\n\t'),''),'[RESTOMANAGER:HOTEL]')
        else old.notes end;
      for lock_room in select distinct lower(btrim(x)) from unnest(array[old.hotel_room,room]) x
        where nullif(btrim(x),'') is not null order by 1 loop
        perform pg_advisory_xact_lock(hashtextextended('hotel-room:'||venue::text||':'||lock_room,0));
      end loop;

      if p_action='edit' and previous is not null and (g,s)=(old.party_size,old.starts_at) then
        -- Créneau et couverts inchangés : la table reste acquise, seule la chambre est vérifiée.
        verdict := case when exists (select 1 from public.reservations r where r.restaurant_id=venue and r.id<>old.id
          and lower(btrim(r.hotel_room))=lower(room) and r.status in ('reserved','confirmed','late','arrived','seated')
          and r.starts_at<e and r.ends_at>s) then 'room_conflict' else 'available' end;
      else
        select q.state,q.ids into verdict,chosen
          from hotel_reception_private.booking_slot_v1(old.id,previous,g,s,e,room,true) q;
        -- Une table promise par le Restaurant n'est jamais remplacée par la Réception.
        if verdict='available' and chosen is distinct from previous and exists (
          select 1 from private.rm_release05_capacity_commitments c where c.reservation_id=old.id and c.kind='promised') then
          verdict := 'fully_booked';
        end if;
      end if;
      if verdict<>'available' then
        raise exception 'Créneau refusé.' using errcode='P0001',detail='LF366:'||verdict;
      end if;
      target := hotel_reception_private.booking_write_v1(p_action,old.id,guest,room,g,s,e,texts,
        case when chosen is distinct from previous then chosen end);
    end if;

    select * into strict fresh from public.reservations r where r.restaurant_id=venue and r.id=target;
    select array_agg(a.table_id order by a.table_id) into chosen from public.reservation_tables a
      where a.restaurant_id=venue and a.reservation_id=target;
    outcome := jsonb_build_object('ok',true,'reservation',jsonb_build_object('id',fresh.id,
      'date',to_char(fresh.starts_at at time zone 'Europe/Paris','YYYY-MM-DD'),
      'time',to_char(fresh.starts_at at time zone 'Europe/Paris','HH24:MI'),'status',fresh.status));

    -- Les alertes Restaurant et le journal Réception déduisent l'auteur de auth.uid(), nul ici.
    if p_action='create' then
      insert into public.fb_reservation_alerts(restaurant_id,reservation_id,guest_name,hotel_room,party_size,starts_at)
        values(venue,fresh.id,fresh.guest_name,fresh.hotel_room,fresh.party_size,fresh.starts_at);
    else
      changes := array_remove(array[
        case when old.guest_name is distinct from fresh.guest_name then 'client' end,
        case when old.hotel_room is distinct from fresh.hotel_room then 'chambre' end,
        case when old.party_size is distinct from fresh.party_size then 'couverts' end,
        case when (old.starts_at,old.ends_at) is distinct from (fresh.starts_at,fresh.ends_at) then 'horaire' end,
        case when old.notes is distinct from fresh.notes then 'consignes' end],null);
      if p_action='cancel' or cardinality(changes)>0 then
        insert into public.reservation_change_alerts(reservation_id,restaurant_id,event_type,guest_name,hotel_room,
          party_size,starts_at,previous_guest_name,previous_hotel_room,previous_party_size,previous_starts_at,changed_fields)
        values(fresh.id,venue,case when p_action='cancel' then 'cancelled' else 'modified' end,fresh.guest_name,fresh.hotel_room,
          fresh.party_size,fresh.starts_at,old.guest_name,old.hotel_room,old.party_size,old.starts_at,changes);
      end if;
    end if;
    update private.rm_reception_events_v1 j set actor_role='reception',previous_starts_at=null,
        kind=case when j.kind='time_changed' then 'reception_changed' else j.kind end
      where j.restaurant_id=venue and j.reservation_id=fresh.id and j.created_at>=stamp and j.actor_role is null;

    insert into hotel_reception_private.booking_operations(restaurant_id,operation_key,operation,reservation_id,
      employee_id,post_id,request_digest,before_state,after_state,result)
    values(venue,p_key,p_action,fresh.id,employee,post,digest,old_state,jsonb_build_object('guest_name',fresh.guest_name,
      'hotel_room',fresh.hotel_room,'party_size',fresh.party_size,'starts_at',fresh.starts_at,'ends_at',fresh.ends_at,
      'status',fresh.status,'notes',fresh.notes,'tables',to_jsonb(chosen)),outcome);
  exception when others then
    -- Tout est annulé ici : réservation, tables, alertes et audit.
    get stacked diagnostics err_code=returned_sqlstate,err_message=message_text,err_detail=pg_exception_detail;
    if err_code in ('40P01','55P03') then raise; end if; -- incident passager : le poste réessaie avec la même clé
    outcome := jsonb_build_object('ok',false,'state',case
      when err_detail like 'LF366:%' then substr(err_detail,7)
      when err_code in ('22P02','22007','22008','22003') then 'invalid'
      when err_code='P0002' then 'not_found'
      else private.rm_reception_state_v1(err_code,err_message,err_detail) end);
  end;
  perform set_config('lf366.hotel_venue','',true);
  return jsonb_build_object('ok',true,'data',outcome);
end $$;

-- 6. Droits personnels, donnés par le responsable Restaurant -------------------------------------
-- Mêmes preuves que manage() (#447). p_rights nul : lecture ; tableau vide : consultation seule.
create function hotel_reception_private.booking_rights_v1(p_actor uuid,p_auth_session uuid,p_employee uuid,p_rights text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  venue uuid;
  current text[];
  denied constant jsonb := '{"ok":false,"code":"denied"}';
begin
  select s.restaurant_id into venue from public.staff_profiles s
    where s.user_id=p_actor and s.active and s.role='fb_admin';
  if venue is null then return denied; end if;
  perform pg_advisory_xact_lock(hashtextextended('hotel-reception-pin-v1:'||venue::text,0));
  perform 1 from public.staff_profiles s
    where s.user_id=p_actor and s.restaurant_id=venue and s.active and s.role='fb_admin' for share;
  if not found then return denied; end if;
  perform 1 from auth.sessions s where s.id=p_auth_session and s.user_id=p_actor
    and (s.not_after is null or s.not_after>clock_timestamp()) for share;
  if not found then return denied; end if;
  perform 1 from hotel_reception_private.venues v where v.restaurant_id=venue and v.enabled for share;
  if not found then return denied; end if;
  perform 1 from hotel_reception_private.profiles f
    where f.restaurant_id=venue and f.id=p_employee and f.revoked_at is null for share;
  if not found then return denied; end if;
  if p_rights is not null then
    if not p_rights <@ array['create','edit','cancel'] or array_position(p_rights,null) is not null then return denied; end if;
    insert into hotel_reception_private.booking_rights(restaurant_id,employee_id,rights,updated_by)
      values(venue,p_employee,array(select distinct x from unnest(p_rights) x order by x),p_actor)
      on conflict (restaurant_id,employee_id) do update
        set rights=excluded.rights,updated_by=excluded.updated_by,updated_at=clock_timestamp();
  end if;
  select r.rights into current from hotel_reception_private.booking_rights r
    where r.restaurant_id=venue and r.employee_id=p_employee;
  return jsonb_build_object('ok',true,'id',p_employee,'rights',coalesce(to_jsonb(current),'[]'::jsonb));
end $$;

revoke all on function hotel_reception_private.booking_open_v1(public.reservations),
  hotel_reception_private.desk_booking_v1(bytea,bytea,text,uuid,jsonb),
  hotel_reception_private.booking_rights_v1(uuid,uuid,uuid,text[])
  from public,anon,authenticated,service_role,rm_hotel_reception_gateway;
commit;
