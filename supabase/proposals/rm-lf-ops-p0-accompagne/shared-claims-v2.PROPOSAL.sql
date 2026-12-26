-- #405. Proposition inactive, à exécuter uniquement dans le laboratoire isolé.
-- OFF by default. Existing paired PIN sessions are the sole claim holders.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

-- Preserve the existing code, owners, ACLs and OIDs. In particular never run the
-- legacy placement logic as postgres: its SECURITY DEFINER writer remains intact.
do $preflight$
declare sig text; expected_md5 text;
begin
  if current_user <> 'postgres' then raise exception 'LF405 requires the existing postgres owner'; end if;
  if to_regprocedure('employee_isolation_private.live_claim_v1(uuid,timestamptz)') is not null then
    raise exception 'LF405: historical proposal v1 is already installed';
  end if;
  if md5(pg_get_functiondef('employee_isolation_private.act(bytea,bytea,text,uuid,uuid)'::regprocedure))
      is distinct from '31f98bf50ba1bcf13dc0c192b3985b44' then
    raise exception 'LF405: employee act definition changed';
  end if;
  if to_regclass('private.rm384_room_states') is null then raise exception 'LF405 requires #395'; end if;
  if not exists (select from pg_attribute where attrelid = 'employee_isolation_private.employee_post_identities'::regclass
    and attname = 'post_origin' and not attisdropped) then raise exception 'LF405 requires #407'; end if;
  for sig,expected_md5 in
    select * from (values
      ('private.rm384_shift_window_v1(uuid,date,text)','a071e55f2eb32b7dca5fa6f266bbef74'),
      ('private.express_check_tables_v2(uuid,uuid[],integer,tstzrange,timestamptz,uuid)','737bbabc2d8ca17ee171749c6e19daec'),
      ('public.apply_smart_placement_v4(uuid,jsonb,boolean,boolean)','8108b15073320e85b2108f142d4c9e57'),
      ('public.seat_reservation_v1(uuid,text,uuid)','e5bb91ddf7062037abd18075fe9ae5af'),
      ('public.rm_release05_install_v1(text,uuid,uuid,uuid[])','5f1fa04d0ab93248de67a3623d598efc')
    ) as routes(signature,definition_md5)
  loop
    if md5(pg_get_functiondef(to_regprocedure(sig))) is distinct from expected_md5 then
      raise exception 'LF405: #395 route definition changed (%)',sig;
    end if;
  end loop;
  if (select rolsuper or rolbypassrls from pg_roles where rolname = 'resto_service_writer') is distinct from false
    or has_schema_privilege('resto_service_writer','public','CREATE')
    or has_schema_privilege('resto_service_writer','private','CREATE')
    or has_schema_privilege('resto_service_writer','employee_isolation_private','USAGE,CREATE') then
    raise exception 'LF405: unexpected writing role privileges';
  end if;
  foreach sig in array array['private.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid)',
    'private.express_first_seat_v1(text,uuid,text,uuid,uuid)',
    'private.express_seat_v2(text,uuid,text,uuid,uuid[],jsonb)',
    'private.express_seat_v1(text,uuid,text,uuid,jsonb)',
    'public.rm_release05_install_v1(text,uuid,uuid,uuid[])'] loop
    if not exists (select from pg_proc where oid = to_regprocedure(sig)
      and proowner = 'resto_service_writer'::regrole and prosecdef) then
      raise exception 'LF405: unexpected entry owner (%)',sig;
    end if;
  end loop;
  foreach sig in array array['public.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid)',
    'public.express_first_seat_v1(text,uuid,text,uuid,uuid)',
    'public.express_seat_v2(text,uuid,text,uuid,uuid[],jsonb)',
    'public.express_seat_v1(text,uuid,text,uuid,jsonb)'] loop
    if not exists (select from pg_proc where oid = to_regprocedure(sig) and not prosecdef)
      or not has_function_privilege('authenticated',sig,'EXECUTE')
      or has_function_privilege('anon',sig,'EXECUTE') then
      raise exception 'LF405: unexpected Auth entry ACL or identity (%)',sig;
    end if;
  end loop;
  foreach sig in array array['public.seat_reservation_v1(uuid,text,uuid)',
    'public.apply_smart_placement_v4(uuid,jsonb,boolean,boolean)'] loop
    if not exists (select from pg_proc where oid = sig::regprocedure
      and pg_get_userbyid(proowner) = 'resto_service_writer' and prosecdef)
      or has_function_privilege('authenticated',sig,'EXECUTE')
      or has_function_privilege('anon',sig,'EXECUTE')
      or has_function_privilege('service_role',sig,'EXECUTE') then
      raise exception 'LF405: unexpected placement helper ACL or owner (%)', sig;
    end if;
  end loop;
  foreach sig in array array['public.reservations','public.reservation_tables'] loop
    if not (select relrowsecurity from pg_class where oid = sig::regclass)
      or has_any_column_privilege('authenticated',sig,'INSERT,UPDATE')
      or has_any_column_privilege('anon',sig,'INSERT,UPDATE')
      or has_table_privilege('authenticated',sig,'DELETE')
      or has_table_privilege('anon',sig,'DELETE') then
      raise exception 'LF405: unexpected reservation ACL or RLS (%)', sig;
    end if;
  end loop;
end $preflight$;

lock table public.reservations, public.reservation_tables,
  employee_isolation_private.employee_claims in share row exclusive mode;

-- Bind the latch to the existing QA selection when preparing the catalogue.
-- Clearing that external QA selection never disarms the guards.
create table employee_isolation_private.lf405_lab (
  singleton boolean primary key default true check (singleton),
  laboratory_id uuid references public.restaurants(id),
  enabled boolean not null default false check (not enabled or laboratory_id is not null)
);
insert into employee_isolation_private.lf405_lab(laboratory_id)
values ((select restaurant_id from private.rm_release05_qa_control));
create table employee_isolation_private.lf405_context (
  transaction_id xid8 not null default pg_current_xact_id(),
  backend_pid integer not null default pg_backend_pid(),
  restaurant_id uuid not null,
  reservation_id uuid not null,
  operation text not null check (operation in ('install','reassign')),
  token_hash bytea not null,
  primary key (transaction_id,backend_pid,reservation_id)
);
create table employee_isolation_private.lf405_original_functions (
  signature text primary key,
  function_oid oid not null,
  original_definition text not null,
  installed_definition text not null,
  owner_oid oid not null,
  acl aclitem[],
  config text[],
  security_definer boolean not null
);
alter table employee_isolation_private.lf405_lab enable row level security;
alter table employee_isolation_private.lf405_context enable row level security;
alter table employee_isolation_private.lf405_original_functions enable row level security;
revoke all on employee_isolation_private.lf405_lab, employee_isolation_private.lf405_context,
  employee_isolation_private.lf405_original_functions from public, anon, authenticated, service_role,
  resto_service_writer, rm_employee_gateway_login, rm_employee_isolation_service;

create function employee_isolation_private.lf405_enabled(p_venue uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (select from employee_isolation_private.lf405_lab where laboratory_id = p_venue and enabled)
$$;

-- The coordinated writers already hold the restaurant advisory lock. In a long
-- repeatable-read transaction a row lock additionally detects a changed latch,
-- including when the old snapshot still showed OFF. No row lock on the normal RC path.
create function employee_isolation_private.lf405_write_enabled(p_venue uuid)
returns boolean language plpgsql volatile set search_path = '' as $$
declare lab uuid; flag boolean;
begin
  if current_setting('transaction_isolation') in ('repeatable read','serializable') then
    select laboratory_id into lab from employee_isolation_private.lf405_lab;
    if not found then raise exception 'LF405: activation snapshot unavailable' using errcode = '40001'; end if;
    if lab is null or lab is distinct from p_venue then return false; end if;
    select enabled into strict flag from employee_isolation_private.lf405_lab for share;
    return flag;
  end if;
  return employee_isolation_private.lf405_enabled(p_venue);
end $$;

create function employee_isolation_private.lf405_bump_revision(p_venue uuid)
returns void language sql set search_path = '' as $$
  insert into public.restaurant_service_changes(restaurant_id) values (p_venue)
  on conflict (restaurant_id) do update set revision = public.restaurant_service_changes.revision + 1
$$;

-- Owner-only operation in the isolated lab. An unexpired row blocks both
-- directions even if temporarily ineligible (a rank or service can reopen).
create function employee_isolation_private.lf405_set_lab(p_venue uuid, p_enabled boolean)
returns void language plpgsql set search_path = '' as $$
declare selected uuid; flag boolean;
begin
  if current_user <> 'postgres' or p_venue is null or p_enabled is null
    or current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'LF405: invalid lab transition' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('restaurant-mutation-v1:'||p_venue::text,0));
  select laboratory_id,enabled into strict selected,flag from employee_isolation_private.lf405_lab for update;
  if selected is distinct from p_venue then
    raise exception 'LF405: QA tenant required' using errcode = '42501';
  end if;
  if p_enabled = flag then return; end if;
  if p_enabled then
    perform from private.rm_release05_qa_control where restaurant_id = p_venue and enabled for share;
    if not found then raise exception 'LF405: QA tenant required' using errcode = '42501'; end if;
  end if;
  if exists (select from employee_isolation_private.employee_claims c
      join public.reservations r on r.id = c.reservation_id
      where r.restaurant_id = p_venue and c.expires_at > clock_timestamp())
    or exists (select from employee_isolation_private.lf405_context where restaurant_id = p_venue) then
    raise exception 'LF405: drain claims and contexts before switching' using errcode = '55000';
  end if;
  update employee_isolation_private.lf405_lab set enabled = p_enabled;
  perform employee_isolation_private.lf405_bump_revision(p_venue);
end $$;

create function employee_isolation_private.lf405_booking_in_service(
  p_venue uuid, p_day date, p_service text, p_starts timestamptz)
returns boolean language sql stable set search_path = '' as $$
  select exists (select from private.rm384_shift_window_v1(p_venue,p_day,p_service) w
    where date_trunc('minute',p_starts) between w.starts_at and w.last_arrival)
$$;

create function employee_isolation_private.lf405_live_claim(p_reservation uuid, p_at timestamptz)
returns setof employee_isolation_private.employee_claims language sql stable set search_path = '' as $$
  select c.* from employee_isolation_private.employee_claims c
  join public.reservations r on r.id = c.reservation_id
  join employee_isolation_private.employee_sessions s on s.token_hash = c.token_hash and s.restaurant_id = r.restaurant_id
  where c.reservation_id = p_reservation and c.expires_at > p_at
    and employee_isolation_private.can_accompany_at(s.credential_hash,s.token_hash,r.id,p_at)
$$;

create function employee_isolation_private.lf405_assert_transition(p_venue uuid, p_reservation uuid, p_operation text)
returns void language plpgsql set search_path = '' as $$
declare holder bytea; ctx employee_isolation_private.lf405_context;
begin
  if not employee_isolation_private.lf405_write_enabled(p_venue) then return; end if;
  select token_hash into holder from employee_isolation_private.lf405_live_claim(p_reservation,clock_timestamp());
  select * into ctx from employee_isolation_private.lf405_context c
  where c.transaction_id = pg_current_xact_id_if_assigned() and c.backend_pid = pg_backend_pid()
    and c.restaurant_id = p_venue and c.reservation_id = p_reservation;
  if holder is null and ctx.reservation_id is null then return; end if;
  if holder is null or ctx.reservation_id is null or holder is distinct from ctx.token_hash
    or (p_operation = 'install' and ctx.operation <> 'install') then
    raise exception 'Accompagnement à revérifier.' using errcode = '23514', detail = 'CLAIMED_ELSEWHERE';
  end if;
end $$;

create function employee_isolation_private.lf405_seat_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'seated' and old.status is distinct from 'seated' then
    perform employee_isolation_private.lf405_assert_transition(old.restaurant_id,old.id,'install');
  end if;
  return new;
end $$;
create trigger lf405_seat_guard before update on public.reservations
  for each row execute function employee_isolation_private.lf405_seat_guard();

-- Check the old claim before the first assignment mutation can change the rank
-- calculation. For a transfer also check the destination dossier and tenant.
create function employee_isolation_private.lf405_assignment_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' then
    perform employee_isolation_private.lf405_assert_transition(old.restaurant_id,old.reservation_id,'assignment');
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if tg_op = 'INSERT' then
    -- Some existing INSERT routes omit restaurant_id until the scope trigger.
    perform employee_isolation_private.lf405_assert_transition(
      coalesce((select restaurant_id from public.reservations where id = new.reservation_id),new.restaurant_id),
      new.reservation_id,'assignment');
  elsif (old.restaurant_id,old.reservation_id) is distinct from (new.restaurant_id,new.reservation_id) then
    perform employee_isolation_private.lf405_assert_transition(
      coalesce((select restaurant_id from public.reservations where id = new.reservation_id),new.restaurant_id),
      new.reservation_id,'assignment');
  end if;
  return new;
end $$;
create trigger lf405_assignment_guard before insert or update or delete on public.reservation_tables
  for each row execute function employee_isolation_private.lf405_assignment_guard();

create function employee_isolation_private.lf405_cleanup()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status not in ('reserved','confirmed','late','arrived')
    and employee_isolation_private.lf405_write_enabled(new.restaurant_id) then
    delete from employee_isolation_private.employee_claims where reservation_id = new.id;
  end if;
  return null;
end $$;
create trigger lf405_cleanup after update of status on public.reservations
  for each row when (old.status is distinct from new.status)
  execute function employee_isolation_private.lf405_cleanup();

create function employee_isolation_private.lf405_signal_claim()
returns trigger language plpgsql security definer set search_path = '' as $$
declare venue uuid;
begin
  select r.restaurant_id into venue from public.reservations r where r.id = coalesce(new.reservation_id,old.reservation_id);
  if venue is not null and employee_isolation_private.lf405_write_enabled(venue) then
    perform employee_isolation_private.lf405_bump_revision(venue);
  end if;
  return null;
end $$;
create trigger lf405_signal_claim after insert or update or delete on employee_isolation_private.employee_claims
  for each row execute function employee_isolation_private.lf405_signal_claim();

create function employee_isolation_private.lf405_open_context(
  p_venue uuid, p_reservation uuid, p_operation text, p_token bytea)
returns void language sql set search_path = '' as $$
  insert into employee_isolation_private.lf405_context(restaurant_id,reservation_id,operation,token_hash)
  values (p_venue,p_reservation,p_operation,p_token)
$$;
create function employee_isolation_private.lf405_close_context(p_reservation uuid)
returns void language sql set search_path = '' as $$
  delete from employee_isolation_private.lf405_context
  where transaction_id = pg_current_xact_id_if_assigned() and backend_pid = pg_backend_pid()
    and reservation_id = p_reservation
$$;

-- The paired PIN channel already publishes ownership. The shared manager
-- account can only read busy dossiers, with no holder or reusable proof.
create function public.express_claims_v2(p_revision text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  venue uuid := private.staff_restaurant(); stamp timestamptz := statement_timestamp();
  session_id text := auth.jwt()->>'session_id'; revision text; claims jsonb; valid_until timestamptz;
begin
  if auth.uid() is null or private.current_staff_role() is distinct from 'fb_admin'
    or pg_input_is_valid(session_id,'uuid') is not true then
    raise exception 'Session Responsable requise.' using errcode = '42501', detail = 'FORBIDDEN';
  end if;
  if not exists (select from auth.sessions s where s.id = session_id::uuid and s.user_id = auth.uid()
    and (s.not_after is null or s.not_after > stamp)) then
    raise exception 'Session Responsable indisponible.' using errcode = '42501', detail = 'FORBIDDEN';
  end if;
  if not employee_isolation_private.lf405_enabled(venue) then
    raise exception 'Accompagnement laboratoire indisponible.' using errcode = '55000', detail = 'CAPABILITY_REQUIRED';
  end if;
  select coalesce((select c.revision::text from public.restaurant_service_changes c where c.restaurant_id = venue),'0')
    into revision;
  if p_revision is distinct from revision then
    raise exception 'Révision des accompagnements inconnue.' using errcode = '40001', detail = 'NOT_SYNCED';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('reservation_id',r.id,'own',false) order by r.id),'[]'),
    least(stamp + interval '5 seconds',min(c.expires_at)) into claims,valid_until
  from public.reservations r cross join lateral employee_isolation_private.lf405_live_claim(r.id,stamp) c
  where r.restaurant_id = venue and r.status in ('reserved','confirmed','late','arrived');
  return jsonb_build_object('revision',revision,'observed_at',stamp,'valid_until',valid_until,'claims',claims);
end $$;

-- Preserve the original definitions, metadata and existing PIN entry points.
create function pg_temp.lf405_replace(p_source text, p_before text, p_after text)
returns text language plpgsql set search_path = '' as $$
declare first_position integer := strpos(p_source,p_before);
begin
  if first_position = 0 or strpos(substr(p_source,first_position+length(p_before)),p_before) <> 0 then
    raise exception 'LF405: missing or repeated definition anchor (%)', split_part(p_before,E'\n',1);
  end if;
  return replace(p_source,p_before,p_after);
end $$;

do $patch$
declare sig text; original text; candidate text; entry pg_proc;
begin
  foreach sig in array array['employee_isolation_private.act(bytea,bytea,text,uuid,uuid)',
    'employee_isolation_private.snapshot_at(bytea,bytea,timestamptz)',
    'employee_isolation_private.reassignment(bytea,bytea,uuid,uuid,uuid)',
    'employee_isolation_private.work_scope(bytea,bytea,timestamptz)',
    'employee_isolation_private.can_accompany_at(bytea,bytea,uuid,timestamptz)'] loop
    select * into strict entry from pg_proc where oid = sig::regprocedure;
    if entry.proowner <> 'postgres'::regrole or entry.proconfig is distinct from array['search_path=""']
      or (entry.proname in ('act','reassignment') and (not entry.prosecdef
        or not has_function_privilege('rm_employee_isolation_service',entry.oid,'EXECUTE')))
      or has_function_privilege('authenticated',entry.oid,'EXECUTE')
      or has_function_privilege('anon',entry.oid,'EXECUTE')
      or has_function_privilege('service_role',entry.oid,'EXECUTE') then
      raise exception 'LF405: unexpected PIN catalogue metadata (%)', sig;
    end if;
    original := pg_get_functiondef(entry.oid);
    candidate := original;
    case entry.proname
    when 'work_scope' then
      candidate := pg_temp.lf405_replace(candidate,$before$    and (hours.weekly_schedule -> ((array['monday','tuesday','wednesday','thursday','friday','saturday','sunday'])
      [extract(isodow from ctx.service_day)::integer]) -> ctx.service_key -> 'enabled') = 'true'::jsonb$before$,$after$    and case when employee_isolation_private.lf405_enabled(ctx.restaurant_id) then
      exists (select from private.rm384_shift_window_v1(ctx.restaurant_id,ctx.service_day,ctx.service_key))
    else (hours.weekly_schedule -> ((array['monday','tuesday','wednesday','thursday','friday','saturday','sunday'])
      [extract(isodow from ctx.service_day)::integer]) -> ctx.service_key -> 'enabled') = 'true'::jsonb end$after$);
    when 'can_accompany_at' then
      candidate := pg_temp.lf405_replace(candidate,$before$      and r.starts_at >= s.starts_at and r.starts_at < s.ends_at$before$,$after$      and r.starts_at >= s.starts_at and r.starts_at < s.ends_at
      and (not employee_isolation_private.lf405_enabled(s.restaurant_id)
        or employee_isolation_private.lf405_booking_in_service(s.restaurant_id,s.service_day,s.service_key,r.starts_at))$after$);
    when 'act' then
      candidate := pg_temp.lf405_replace(candidate,'  other_claim boolean;',
        E'  other_claim boolean;\n  guarded boolean;\n  holder bytea;');
      candidate := pg_temp.lf405_replace(candidate,$before$  perform pg_advisory_xact_lock(hashtextextended('restaurant-mutation-v1:'||post.restaurant_id::text,0));$before$,$after$  perform pg_advisory_xact_lock(hashtextextended('restaurant-mutation-v1:'||post.restaurant_id::text,0));
  guarded := employee_isolation_private.lf405_write_enabled(post.restaurant_id);$after$);
      candidate := pg_temp.lf405_replace(candidate,$before$  if p_action='cancel-claim' then$before$,$after$  if guarded then
    select token_hash into holder from employee_isolation_private.lf405_live_claim(p_reservation,stamp);
    if holder is not null and holder is distinct from p_token then return conflict; end if;
  end if;
  if p_action='cancel-claim' then$after$);
      candidate := pg_temp.lf405_replace(candidate,$before$  select c.token_hash is distinct from p_token into other_claim
    from employee_isolation_private.employee_claims c
    join employee_isolation_private.employee_sessions session using(token_hash)
    join employee_isolation_private.employee_profiles e on e.id=session.employee_id and e.revoked_at is null
    where c.reservation_id=p_reservation and c.expires_at>stamp and session.revoked_at is null
      and session.expires_at>stamp and session.service_day=scope.service_day and session.service_key=scope.service_key;
  if other_claim then return conflict; end if;$before$,$after$  if not guarded then
    select c.token_hash is distinct from p_token into other_claim
      from employee_isolation_private.employee_claims c
      join employee_isolation_private.employee_sessions session using(token_hash)
      join employee_isolation_private.employee_profiles e on e.id=session.employee_id and e.revoked_at is null
      where c.reservation_id=p_reservation and c.expires_at>stamp and session.revoked_at is null
        and session.expires_at>stamp and session.service_day=scope.service_day and session.service_key=scope.service_key;
    if other_claim then return conflict; end if;
  end if;$after$);
      candidate := pg_temp.lf405_replace(candidate,$before$  if p_action='accompany' then
    insert into employee_isolation_private.employee_claims(reservation_id,token_hash,expires_at)
      values(p_reservation,p_token,least(scope.ends_at,stamp+interval '2 minutes'))
      on conflict(reservation_id) do update set token_hash=excluded.token_hash,expires_at=excluded.expires_at;
    update public.reservations set status='arrived',arrived_at=coalesce(arrived_at,stamp),updated_at=stamp
      where id=p_reservation and restaurant_id=scope.restaurant_id and status<>'arrived';
  elsif p_action='install' then
    if other_claim is distinct from false then return conflict; end if;$before$,$after$  if p_action='accompany' then
    -- An already owned claim is resumable without extending its deadline.
    if guarded and holder is not null then return '{"ok":true}'; end if;
    insert into employee_isolation_private.employee_claims(reservation_id,token_hash,expires_at)
      values(p_reservation,p_token,least(scope.ends_at,stamp+case when guarded then interval '3 minutes' else interval '2 minutes' end,
        case when guarded then (select expires_at from employee_isolation_private.employee_sessions where token_hash=p_token) end))
      on conflict(reservation_id) do update set token_hash=excluded.token_hash,expires_at=excluded.expires_at;
    if not guarded then
      update public.reservations set status='arrived',arrived_at=coalesce(arrived_at,stamp),updated_at=stamp
        where id=p_reservation and restaurant_id=scope.restaurant_id and status<>'arrived';
    end if;
  elsif p_action='install' then
    if (guarded and holder is null) or (not guarded and other_claim is distinct from false) then return conflict; end if;$after$);
      candidate := pg_temp.lf405_replace(candidate,$before$    update public.reservations set status='seated',seated_at=stamp,updated_at=stamp
      where id=p_reservation and restaurant_id=scope.restaurant_id;$before$,$after$    if guarded then
      perform employee_isolation_private.lf405_open_context(scope.restaurant_id,p_reservation,'install',p_token);
    end if;
    update public.reservations set status='seated',seated_at=stamp,updated_at=stamp
      where id=p_reservation and restaurant_id=scope.restaurant_id;
    if guarded then perform employee_isolation_private.lf405_close_context(p_reservation); end if;$after$);
    when 'snapshot_at' then
      candidate := pg_temp.lf405_replace(candidate,
        $before$'claimed',valid.token_hash is not null,'own_claim',valid.token_hash=p_token$before$,
        $after$'claimed',valid.token_hash is not null,'own_claim',case when employee_isolation_private.lf405_enabled(s.restaurant_id)
        then coalesce(valid.token_hash=p_token,false) else valid.token_hash=p_token end$after$);
      candidate := pg_temp.lf405_replace(candidate,$before$          and session.service_day=s.service_day and session.service_key=s.service_key$before$,$after$          and session.service_day=s.service_day and session.service_key=s.service_key
          and not employee_isolation_private.lf405_enabled(s.restaurant_id)
        union all
        select c.token_hash from employee_isolation_private.lf405_live_claim(r.id,p_at) c
        where employee_isolation_private.lf405_enabled(s.restaurant_id)$after$);
      candidate := pg_temp.lf405_replace(candidate,$before$    from scope s),'{"ok":false,"code":"denied"}'::jsonb)$before$,
        $after$    || case when employee_isolation_private.lf405_enabled(s.restaurant_id)
      then '{"escort_hold":1}'::jsonb else '{}'::jsonb end
    from scope s),'{"ok":false,"code":"denied"}'::jsonb)$after$);
    when 'reassignment' then
      candidate := pg_temp.lf405_replace(candidate,'  candidate record;',E'  candidate record;\n  guarded boolean;');
      candidate := pg_temp.lf405_replace(candidate,$before$  perform pg_advisory_xact_lock(hashtextextended('restaurant-mutation-v1:'||post.restaurant_id::text,0));$before$,$after$  perform pg_advisory_xact_lock(hashtextextended('restaurant-mutation-v1:'||post.restaurant_id::text,0));
  guarded := employee_isolation_private.lf405_write_enabled(post.restaurant_id);$after$);
      candidate := pg_temp.lf405_replace(candidate,'    update public.reservation_tables set table_id=p_destination',
        E'    if guarded then\n      perform employee_isolation_private.lf405_open_context(scope.restaurant_id,p_reservation,\'reassign\',p_token);\n    end if;\n    update public.reservation_tables set table_id=p_destination');
      candidate := pg_temp.lf405_replace(candidate,'    if not found then return conflict; end if;',
        E'    if not found then\n      if guarded then perform employee_isolation_private.lf405_close_context(p_reservation); end if;\n      return conflict;\n    end if;\n    if guarded then perform employee_isolation_private.lf405_close_context(p_reservation); end if;');
    end case;
    execute candidate;
    insert into employee_isolation_private.lf405_original_functions
      values (sig,entry.oid,original,pg_get_functiondef(entry.oid),entry.proowner,entry.proacl,entry.proconfig,entry.prosecdef);
    if not exists (select from pg_proc p where p.oid = sig::regprocedure and p.oid = entry.oid
      and p.proacl is not distinct from entry.proacl and p.proowner = entry.proowner
      and p.proconfig is not distinct from entry.proconfig and p.prosecdef = entry.prosecdef) then
      raise exception 'LF405: unexpected PIN metadata change (%)', sig;
    end if;
  end loop;
end $patch$;
drop function pg_temp.lf405_replace(text,text,text);

revoke all on function employee_isolation_private.lf405_set_lab(uuid,boolean),
  employee_isolation_private.lf405_enabled(uuid), employee_isolation_private.lf405_write_enabled(uuid),
  employee_isolation_private.lf405_booking_in_service(uuid,date,text,timestamptz),
  employee_isolation_private.lf405_bump_revision(uuid), employee_isolation_private.lf405_live_claim(uuid,timestamptz),
  employee_isolation_private.lf405_assert_transition(uuid,uuid,text),
  employee_isolation_private.lf405_seat_guard(), employee_isolation_private.lf405_assignment_guard(),
  employee_isolation_private.lf405_cleanup(), employee_isolation_private.lf405_signal_claim(),
  employee_isolation_private.lf405_open_context(uuid,uuid,text,bytea), employee_isolation_private.lf405_close_context(uuid)
  from public, anon, authenticated, service_role, resto_service_writer,
    rm_employee_gateway_login, rm_employee_isolation_service;
revoke all on function public.express_claims_v2(text) from public, anon, authenticated, service_role,
  resto_service_writer, rm_employee_gateway_login, rm_employee_isolation_service;
grant execute on function public.express_claims_v2(text) to authenticated;
commit;
