-- Isolated proposal. No existing RPC calls this function and no client role can execute it.
begin;

create table private.rm_release05_capacity_commitments (
  reservation_id uuid primary key references public.reservations(id) on delete cascade,
  kind text not null check (kind in ('revisable', 'promised')),
  promised_tables uuid[],
  check (
    (kind = 'revisable' and promised_tables is null)
    or (kind = 'promised' and promised_tables is not null and cardinality(promised_tables) > 0)
  )
);
alter table private.rm_release05_capacity_commitments enable row level security;
revoke all on private.rm_release05_capacity_commitments from public, anon, authenticated,
  service_role, resto_service_writer;

-- Call only within the acceptance transaction, after the existing channel-specific
-- validations and allocation write. reservation_tables remains the capacity witness.
-- A missing commitment means a legacy assignment whose intent has never been classified.
-- Physical occupancy remains represented by reservations.status and its assigned tables.
create function private.rm_release05_confirm_capacity_v1(
  p_restaurant uuid, p_reservation uuid, p_expected_tables uuid[], p_kind text
) returns uuid
language plpgsql security invoker set search_path = ''
as $function$
declare
  booking public.reservations%rowtype;
  existing private.rm_release05_capacity_commitments%rowtype;
  expected uuid[];
  assigned uuid[];
begin
  if current_setting('restomanager.rm_release05_capacity', true) is distinct from 'on' then
    raise exception 'Le socle de confirmation est désactivé.'
      using errcode = '55000', detail = 'CAPACITY_DISABLED';
  end if;
  if p_restaurant is null or p_reservation is null or p_kind is null
    or p_kind not in ('revisable', 'promised') or p_expected_tables is null
    or cardinality(p_expected_tables) not between 1 and 3
    or array_position(p_expected_tables, null) is not null then
    raise exception 'Engagement de capacité invalide.' using errcode = '22023';
  end if;

  if private.staff_restaurant() is distinct from p_restaurant then
    raise exception 'Établissement non autorisé.' using errcode = '42501', detail = 'FORBIDDEN';
  end if;

  -- Same transaction lock as staff booking and RM-015. Take it before reading
  -- mutable booking state, so an earlier proposal cannot win after another writer.
  perform pg_advisory_xact_lock(hashtextextended('restaurant-mutation-v1:' || p_restaurant::text, 0));
  select * into booking from public.reservations
    where restaurant_id = p_restaurant and id = p_reservation for update;
  if not found or booking.status not in ('reserved', 'confirmed')
    or booking.walkin_type is not null or booking.seated_at is not null then
    raise exception 'La réservation a changé.' using errcode = '40001', detail = 'CAPACITY_STALE';
  end if;

  select array_agg(t order by t) into expected from unnest(p_expected_tables) as tables(t);
  select array_agg(a.table_id order by a.table_id) into assigned
    from public.reservation_tables a
    join public.restaurant_tables t on t.id = a.table_id and t.restaurant_id = a.restaurant_id
    where a.restaurant_id = p_restaurant and a.reservation_id = p_reservation;
  if assigned is distinct from expected then
    raise exception 'L’affectation a changé.' using errcode = '40001', detail = 'CAPACITY_STALE';
  end if;

  select * into existing from private.rm_release05_capacity_commitments where reservation_id = p_reservation;
  if found then
    if existing.kind <> p_kind or (p_kind = 'promised' and existing.promised_tables <> assigned)
      or booking.status <> 'confirmed' or booking.confirmed_at is null then
      raise exception 'L’engagement a changé.' using errcode = '40001', detail = 'CAPACITY_STALE';
    end if;
    return p_reservation;
  end if;

  if private.check_fusion_selection(assigned) is distinct from true or not exists (
    select 1 from private.ranked_booking_sets(
      p_reservation, null, booking.party_size, booking.starts_at, booking.ends_at
    ) candidate where cardinality(candidate.ids) = cardinality(assigned) and candidate.ids @> assigned
  ) or exists (
    -- The ranking uses planned intervals. A seated guest remains a physical
    -- blocker after the planned end, until an explicit release.
    select 1 from public.reservations r
    join public.reservation_tables a on a.restaurant_id = r.restaurant_id and a.reservation_id = r.id
    where r.restaurant_id = p_restaurant and r.id <> p_reservation
      and r.status = 'seated' and a.table_id = any(assigned)
  ) or exists (
    -- This conservative phase has no solver for overlapping legacy bookings
    -- with no capacity witness. Do not silently discount one.
    select 1 from public.reservations r
    where r.restaurant_id = p_restaurant and r.id <> p_reservation
      and r.status in ('reserved', 'confirmed', 'late', 'arrived', 'seated')
      and (r.status = 'seated' or (r.starts_at < booking.ends_at and booking.starts_at < r.ends_at))
      and not exists (select 1 from public.reservation_tables a
        where a.restaurant_id = r.restaurant_id and a.reservation_id = r.id)
  ) then
    raise exception 'La capacité n’est plus garantie.' using errcode = '23P01', detail = 'CAPACITY_CONFLICT';
  end if;

  insert into private.rm_release05_capacity_commitments (reservation_id, kind, promised_tables)
    values (p_reservation, p_kind, case when p_kind = 'promised' then assigned end);
  update public.reservations set status = 'confirmed', confirmed_at = coalesce(confirmed_at, clock_timestamp()),
    updated_at = clock_timestamp()
    where restaurant_id = p_restaurant and id = p_reservation
      and (status <> 'confirmed' or confirmed_at is null);
  return p_reservation;
end;
$function$;
revoke all on function private.rm_release05_confirm_capacity_v1(uuid, uuid, uuid[], text) from public,
  anon, authenticated, service_role, resto_service_writer;

commit;
