-- #391 — proposition additive DEV. Installation désarmée dans private : PostgREST ne voit aucun nouveau RPC.
-- La négociation v3 est différente du client historique v2.
begin;
set local search_path = pg_catalog;

do $preflight$
begin
  if to_regprocedure('private.rm_reception_actor_v1()') is null
     or to_regprocedure('private.rm_reception_state_v1(text,text,text)') is null
     or to_regprocedure('private.lock_restaurant_mutation_v1()') is null
     or to_regprocedure('public.reception_reservations_v1(date,integer)') is null
     or to_regprocedure('public.booking_draft_v3(uuid,text,timestamptz,timestamptz,integer,uuid[],text,text,text)') is null
     or not exists (select from pg_trigger
       where tgrelid='public.reservations'::regclass and tgname='require_named_exterior_guest'
         and tgenabled in ('O','A') and not tgisinternal) then
    raise exception 'LF391 : prérequis du contrat Réception absents.';
  end if;
end $preflight$;

-- Aucune clé de brouillon v1 ni donnée client brute dans le journal.
-- Un reçu survit à la suppression ou à la modification du dossier.
create table private.lf391_reception_receipts_v2 (
  command_id uuid primary key,
  restaurant_id uuid not null,
  actor_id uuid not null,
  booking_type text not null check (booking_type in ('hotel','exterieur')),
  request_digest bytea not null check (octet_length(request_digest)=32),
  reservation_id uuid not null unique,
  recorded_at timestamptz not null default clock_timestamp()
);
alter table private.lf391_reception_receipts_v2 owner to postgres;
alter table private.lf391_reception_receipts_v2 enable row level security;
revoke all on private.lf391_reception_receipts_v2 from public, anon, authenticated, service_role;

-- One outstanding exterior operation per verified account and establishment.
-- The slot stores a reference only; the booking receipt remains authoritative.
create table private.lf391_reception_exterior_slot_v1 (
  restaurant_id uuid not null,
  actor_id uuid not null,
  command_id uuid not null unique,
  primary key (restaurant_id,actor_id)
);
alter table private.lf391_reception_exterior_slot_v1 owner to postgres;
alter table private.lf391_reception_exterior_slot_v1 enable row level security;
revoke all on private.lf391_reception_exterior_slot_v1 from public, anon, authenticated, service_role;

create function private.reception_exterior_command_v1(p_action text,p_key uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  venue uuid := private.rm_reception_actor_v1();
  actor uuid := auth.uid();
  current_key uuid;
  reservation uuid;
begin
  if private.lock_restaurant_mutation_v1() is distinct from venue then
    raise exception 'Accès réservé à la Réception.' using errcode='42501',detail='FORBIDDEN';
  end if;
  perform 1 from public.staff_profiles s
    where s.user_id=actor and s.restaurant_id=venue and s.active and s.role='reception' for share;
  if not found then
    raise exception 'Accès réservé à la Réception.' using errcode='42501',detail='FORBIDDEN';
  end if;
  if p_action is null or p_action not in ('status','begin','abandon','ack')
     or (p_action in ('status','begin') and p_key is not null)
     or (p_action in ('abandon','ack') and p_key is null) then
    raise exception 'Commande invalide.' using errcode='22023',detail='INVALID_INPUT';
  end if;

  select s.command_id into current_key from private.lf391_reception_exterior_slot_v1 s
    where s.restaurant_id=venue and s.actor_id=actor;
  select b.reservation_id into reservation from private.lf391_reception_receipts_v2 b
    where b.command_id=current_key and b.restaurant_id=venue and b.actor_id=actor and b.booking_type='exterieur';

  if p_action='begin' and current_key is null then
    current_key := gen_random_uuid();
    insert into private.lf391_reception_exterior_slot_v1 values (venue,actor,current_key);
    return jsonb_build_object('phase','pending','key',current_key,'acquired',true);
  end if;
  if p_action in ('abandon','ack') then
    if current_key is distinct from p_key
       or (p_action='abandon' and reservation is not null)
       or (p_action='ack' and reservation is null) then
      raise exception 'Relisez la commande Réception.' using errcode='PT409',detail='COMMAND_STATE_CHANGED';
    end if;
    delete from private.lf391_reception_exterior_slot_v1 where restaurant_id=venue and actor_id=actor;
    return '{"phase":"idle"}';
  end if;
  if current_key is null then return '{"phase":"idle"}'; end if;
  return jsonb_build_object('phase',case when reservation is null then 'pending' else 'confirmed' end,
    'key',current_key,'reservationId',reservation);
end $$;
revoke all on function private.reception_exterior_command_v1(text,uuid)
  from public, anon, authenticated, service_role;

create function private.lf391_reception_room_v2(p_type text, p_room text)
returns text language plpgsql immutable set search_path='' as $$
declare room text := nullif(btrim(p_room, E' \t\r\n'),'');
begin
  if p_type is null or p_type not in ('hotel','exterieur') then
    raise exception 'Type de réservation invalide.' using errcode='22023', detail='INVALID_INPUT';
  end if;
  if p_type='hotel' and room is null then
    raise exception 'Indiquez le numéro de chambre du client hôtel.' using errcode='22023', detail='ROOM_REQUIRED';
  end if;
  if p_type='exterieur' and room is not null then
    raise exception 'Un client extérieur ne peut pas avoir de chambre.' using errcode='22023', detail='INVALID_INPUT';
  end if;
  return room;
end $$;

create function private.lf391_reception_notes_v2(p_type text, p_notes text)
returns text language sql immutable set search_path='' as $$
  select concat_ws(E'\n',
    nullif(btrim(regexp_replace(left(coalesce(p_notes,''),500),
      '\[RESTOMANAGER:[A-Z_]+\]','','gi'), E' \t\r\n'),''),
    case p_type
      when 'hotel' then '[RESTOMANAGER:HOTEL]'
      when 'exterieur' then '[RESTOMANAGER:EXTERIEUR]'
    end)
$$;

revoke all on function private.lf391_reception_room_v2(text,text),
  private.lf391_reception_notes_v2(text,text) from public, anon, authenticated, service_role;

create function private.reception_availability_v2(
  p_type text, p_guests integer, p_room text, p_starts timestamptz[], p_duration_minutes integer
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  room text;
  slot timestamptz;
  draft_key uuid;
  slots jsonb := '[]'::jsonb;
  verdict text;
  code text;
  message text;
  detail text;
begin
  perform private.rm_reception_actor_v1();
  room := private.lf391_reception_room_v2(p_type,p_room);
  if p_guests is null or p_guests not between 1 and 50
     or p_starts is null or array_ndims(p_starts) is distinct from 1
     or cardinality(p_starts) not between 1 and 8 or array_position(p_starts,null) is not null
     or p_duration_minutes is null or p_duration_minutes not between 15 and 360 then
    raise exception 'Demande de disponibilité invalide.' using errcode='22023', detail='INVALID_INPUT';
  end if;

  foreach slot in array p_starts loop
    begin
      draft_key := gen_random_uuid();
      perform public.booking_draft_v3(draft_key,'hold',slot,
        slot+make_interval(mins=>p_duration_minutes),p_guests);
      perform public.booking_draft_v3(draft_key,'confirm',p_name=>'Vérification Réception',
        p_room=>room,p_notes=>private.lf391_reception_notes_v2(p_type,null));
      -- PostgreSQL annule le brouillon, les tables, le dossier et les triggers de la sonde.
      raise exception 'Fin de sonde LF391.' using errcode='PZ391';
    exception
      when sqlstate 'PZ391' then verdict := 'available';
      when serialization_failure or deadlock_detected then raise;
      when insufficient_privilege then
        raise exception 'Accès réservé à la Réception.' using errcode='42501', detail='FORBIDDEN';
      when exclusion_violation or check_violation or invalid_parameter_value or sqlstate 'PT409' then
        get stacked diagnostics code=returned_sqlstate,message=message_text,detail=pg_exception_detail;
        verdict := private.rm_reception_state_v1(code,message,detail);
      when others then verdict := 'error';
    end;
    if verdict='forbidden' then
      raise exception 'Accès réservé à la Réception.' using errcode='42501', detail='FORBIDDEN';
    end if;
    slots := slots||jsonb_build_object('start',slot,'state',verdict);
  end loop;
  return slots;
end $$;

create function private.reception_confirm_booking_v2(
  p_key uuid, p_type text, p_name text, p_room text, p_guests integer,
  p_start timestamptz, p_duration_minutes integer, p_notes text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  venue uuid := private.rm_reception_actor_v1();
  actor uuid := auth.uid();
  room text;
  guest text;
  notes text;
  digest bytea;
  receipt private.lf391_reception_receipts_v2%rowtype;
  draft_key uuid;
  reservation uuid;
  verdict text;
  code text;
  message text;
  detail text;
begin
  room := private.lf391_reception_room_v2(p_type,p_room);
  guest := nullif(btrim(p_name,E' \t\r\n'),'');
  if p_type='exterieur' and (guest is null or lower(guest) in ('client extérieur','client exterieur','sans nom','anonyme')) then
    raise exception 'Indiquez le nom du client extérieur.' using errcode='22023', detail='NAME_REQUIRED';
  end if;
  if p_key is null or p_start is null or not isfinite(p_start)
     or p_guests is null or p_guests not between 1 and 50
     or p_duration_minutes is null or p_duration_minutes not between 15 and 360 then
    raise exception 'Réservation Réception invalide.' using errcode='22023', detail='INVALID_INPUT';
  end if;
  guest := coalesce(guest,'Chambre '||room);
  notes := private.lf391_reception_notes_v2(p_type,p_notes);
  digest := sha256(convert_to(jsonb_build_array(p_type,guest,room,p_guests,
    extract(epoch from p_start),p_duration_minutes,notes)::text,'UTF8'));

  -- Même ordre que le moteur : établissement, puis clé d'opération.
  if private.lock_restaurant_mutation_v1() is distinct from venue then
    raise exception 'Accès réservé à la Réception.' using errcode='42501', detail='FORBIDDEN';
  end if;
  perform 1 from public.staff_profiles s
    where s.user_id=actor and s.restaurant_id=venue and s.active and s.role='reception' for share;
  if not found then
    raise exception 'Accès réservé à la Réception.' using errcode='42501', detail='FORBIDDEN';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('lf391-reception-v2:'||p_key::text,0));
  select * into receipt from private.lf391_reception_receipts_v2 where command_id=p_key;
  if found then
    if (receipt.restaurant_id,receipt.actor_id) is distinct from (venue,actor) then
      raise exception 'Accès réservé à la Réception.' using errcode='42501', detail='FORBIDDEN';
    end if;
    if receipt.request_digest is distinct from digest then
      raise exception 'Cette demande de réservation a changé.' using errcode='PT409', detail='COMMAND_CHANGED';
    end if;
    return jsonb_build_object('ok',true,'reservation',jsonb_build_object('id',receipt.reservation_id,'type',receipt.booking_type));
  end if;

  if p_type='exterieur' and not exists(
    select from private.lf391_reception_exterior_slot_v1 s
    where s.restaurant_id=venue and s.actor_id=actor and s.command_id=p_key
  ) then
    raise exception 'Relisez la commande Réception.' using errcode='PT409',detail='COMMAND_STATE_CHANGED';
  end if;

  -- La clé publique v2 ne peut ni libérer ni confirmer une ancienne saisie v1.
  draft_key := gen_random_uuid();
  begin
    perform public.booking_draft_v3(draft_key,'hold',p_start,
      p_start+make_interval(mins=>p_duration_minutes),p_guests);
    reservation := (public.booking_draft_v3(draft_key,'confirm',p_name=>guest,p_room=>room,p_notes=>notes)->>'booking')::uuid;
    if not exists(select from public.reservations r where r.id=reservation and r.restaurant_id=venue) then
      raise exception 'Confirmation Réception non vérifiée.';
    end if;
    insert into private.lf391_reception_receipts_v2(command_id,restaurant_id,actor_id,booking_type,request_digest,reservation_id)
      values(p_key,venue,actor,p_type,digest,reservation);
  exception
    when serialization_failure or deadlock_detected then raise;
    when insufficient_privilege then
      raise exception 'Accès réservé à la Réception.' using errcode='42501', detail='FORBIDDEN';
    when exclusion_violation or check_violation or invalid_parameter_value or sqlstate 'PT409' then
      get stacked diagnostics code=returned_sqlstate,message=message_text,detail=pg_exception_detail;
      verdict := private.rm_reception_state_v1(code,message,detail);
      if verdict='forbidden' then
        raise exception 'Accès réservé à la Réception.' using errcode='42501', detail='FORBIDDEN';
      end if;
      return jsonb_build_object('ok',false,'state',verdict);
    when others then
      return jsonb_build_object('ok',false,'state','error');
  end;
  return jsonb_build_object('ok',true,'reservation',jsonb_build_object('id',reservation,'type',p_type));
end $$;

-- Réutilise la projection Hôtel et ajoute seulement les Extérieurs confirmés
-- dans cette passerelle. Les Extérieurs créés par Restaurant restent hors lot.
create function private.reception_reservations_v3(p_from date,p_days integer)
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
declare
  venue uuid := private.rm_reception_actor_v1();
  start_day date := coalesce(p_from,(now() at time zone 'Europe/Paris')::date-1);
  days integer := least(greatest(coalesce(p_days,62),1),62);
begin
  return query select result.item from (
    select h.item from public.reception_reservations_v1(start_day,days) h(item)
    union all
    select jsonb_build_object('id',r.id,'type','exterieur','client',r.guest_name,
      'hotelRoom',null,'guests',r.party_size,
      'date',to_char(r.starts_at at time zone 'Europe/Paris','YYYY-MM-DD'),
      'time',to_char(r.starts_at at time zone 'Europe/Paris','HH24:MI'),
      'status',r.status,'editVersion',r.edit_version,'details',r.notes)
    from private.lf391_reception_receipts_v2 b
    join public.reservations r on (r.id,r.restaurant_id)=(b.reservation_id,b.restaurant_id)
    where b.restaurant_id=venue and b.booking_type='exterieur'
      and nullif(btrim(r.hotel_room),'') is null
      and position('[RESTOMANAGER:EXTERIEUR]' in coalesce(r.notes,''))>0
      and position('[RESTOMANAGER:HOTEL]' in coalesce(r.notes,''))=0
      and r.starts_at>=(start_day::timestamp at time zone 'Europe/Paris')
      and r.starts_at<((start_day+days)::timestamp at time zone 'Europe/Paris')
  ) result
  order by result.item->>'date',result.item->>'time',result.item->>'id';
end $$;

alter function private.reception_confirm_booking_v2(uuid,text,text,text,integer,timestamptz,integer,text) owner to postgres;
alter function private.reception_reservations_v3(date,integer) owner to postgres;
revoke all on function private.reception_availability_v2(text,integer,text,timestamptz[],integer),
  private.reception_confirm_booking_v2(uuid,text,text,text,integer,timestamptz,integer,text),
  private.reception_reservations_v3(date,integer) from public, anon, authenticated, service_role;

commit;
