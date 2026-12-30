-- Proposal only. Separate review and grant required for exterior management.
begin;
create function public.reception_manage_exterior_v1(
  p_id uuid, p_version uuid, p_action text, p_name text default null,
  p_guests integer default null, p_start timestamptz default null, p_notes text default null
) returns boolean language plpgsql security definer set search_path='' as $$
declare
  venue uuid := private.rm_reception_actor_v1();
  actor uuid := auth.uid();
  booking public.reservations%rowtype;
  guest text;
  start_at timestamptz;
begin
  if private.lock_restaurant_mutation_v1() is distinct from venue then
    raise exception 'Accès réservé à la Réception.' using errcode='42501',detail='FORBIDDEN';
  end if;
  perform 1 from public.staff_profiles s
    where s.user_id=actor and s.restaurant_id=venue and s.active and s.role='reception' for share;
  if not found then
    raise exception 'Accès réservé à la Réception.' using errcode='42501',detail='FORBIDDEN';
  end if;
  select r.* into booking
    from public.reservations r
    join private.lf391_reception_receipts_v2 b on (b.restaurant_id,b.reservation_id)=(r.restaurant_id,r.id)
    where r.restaurant_id=venue and r.id=p_id and b.booking_type='exterieur'
      and nullif(btrim(r.hotel_room),'') is null
      and position('[RESTOMANAGER:EXTERIEUR]' in coalesce(r.notes,''))>0
      and position('[RESTOMANAGER:HOTEL]' in coalesce(r.notes,''))=0
    for update of r;
  if not found then raise exception 'Réservation introuvable.' using errcode='P0002'; end if;
  if p_version is null or booking.edit_version is distinct from p_version then
    raise exception 'La réservation a changé.' using errcode='PT409',detail='STALE_VERSION';
  end if;
  if booking.status not in ('reserved','confirmed','late') then
    raise exception 'La réservation ne peut plus être modifiée.' using errcode='22023',detail='STATUS';
  end if;
  if p_action='cancel' and p_name is null and p_guests is null and p_start is null and p_notes is null then
    return public.cancel_reservation_v3(p_id);
  end if;
  if p_action is distinct from 'edit' then
    raise exception 'Action invalide.' using errcode='22023',detail='INVALID_INPUT';
  end if;
  guest := btrim(coalesce(p_name,booking.guest_name),E' \t\r\n');
  if guest is null or guest='' or lower(guest) in ('client extérieur','client exterieur','sans nom','anonyme') then
    raise exception 'Indiquez le nom du client extérieur.' using errcode='22023',detail='NAME_REQUIRED';
  end if;
  start_at := coalesce(p_start,booking.starts_at);
  if not isfinite(start_at) or coalesce(p_guests,booking.party_size) not between 1 and 50 then
    raise exception 'Réservation invalide.' using errcode='22023',detail='INVALID_INPUT';
  end if;
  perform public.reception_update_reservation_v4(p_id,p_version,guest,null,
    coalesce(p_guests,booking.party_size),start_at,start_at+(booking.ends_at-booking.starts_at),
    case when p_notes is null then booking.notes else private.lf391_reception_notes_v2('exterieur',p_notes) end);
  return true;
end $$;
alter function public.reception_manage_exterior_v1(uuid,uuid,text,text,integer,timestamptz,text) owner to postgres;
revoke all on function public.reception_manage_exterior_v1(uuid,uuid,text,text,integer,timestamptz,text)
  from public, anon, authenticated, service_role;
commit;
