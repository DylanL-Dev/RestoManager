-- #405. Proposition inactive, à exécuter uniquement dans le laboratoire isolé.
-- La capacité express_escort_hold reste absente. Relire le préflight avant tout raccord.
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
  for sig,expected_md5 in
    select * from (values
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

alter table employee_isolation_private.employee_claims
  alter column token_hash drop not null,
  add column staff_actor uuid,
  add column staff_session uuid,
  add column staff_proof_hash bytea,
  add constraint lf405_one_holder check (
    (token_hash is not null and staff_actor is null and staff_session is null and staff_proof_hash is null)
    or (token_hash is null and staff_actor is not null and staff_session is not null
      and staff_proof_hash is not null and octet_length(staff_proof_hash) = 32));

-- Regular postgres-owned relations, never temp relations or caller settings.
-- xid8 includes the epoch. The PID also binds the context to one backend.
create table employee_isolation_private.lf405_context (
  transaction_id xid8 not null default pg_current_xact_id(),
  backend_pid integer not null default pg_backend_pid(),
  restaurant_id uuid not null,
  reservation_id uuid not null,
  operation text not null check (operation in ('install','reassign')),
  token_hash bytea,
  staff_actor uuid,
  staff_session uuid,
  staff_proof_hash bytea,
  primary key (transaction_id, backend_pid, reservation_id)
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
alter table employee_isolation_private.lf405_context enable row level security;
alter table employee_isolation_private.lf405_original_functions enable row level security;
revoke all on employee_isolation_private.lf405_context, employee_isolation_private.lf405_original_functions
  from public, anon, authenticated, service_role, resto_service_writer,
    rm_employee_gateway_login, rm_employee_isolation_service;

create function employee_isolation_private.lf405_staff_active(p_actor uuid, p_session uuid, p_venue uuid, p_at timestamptz)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select from auth.sessions s join public.staff_profiles p on p.user_id = s.user_id
    where s.id = p_session and s.user_id = p_actor and (s.not_after is null or s.not_after > p_at)
      and p.restaurant_id = p_venue and p.active and p.role = 'fb_admin'
  )
$$;

create function employee_isolation_private.lf405_staff_session(p_venue uuid, p_at timestamptz, p_lock boolean)
returns uuid language plpgsql set search_path = '' as $$
declare claim text := auth.jwt()->>'session_id'; session_id uuid; actor uuid := auth.uid();
begin
  if pg_input_is_valid(claim,'uuid') is not true then
    raise exception 'Session Responsable requise.' using errcode = '42501', detail = 'FORBIDDEN';
  end if;
  session_id := claim::uuid;
  if p_lock then
    perform from auth.sessions s where s.id = session_id and s.user_id = actor for share;
    perform from public.staff_profiles p where p.user_id = actor and p.restaurant_id = p_venue for share;
    p_at := clock_timestamp();
  end if;
  if not employee_isolation_private.lf405_staff_active(actor,session_id,p_venue,p_at) then
    raise exception 'Session Responsable indisponible.' using errcode = '42501', detail = 'FORBIDDEN';
  end if;
  return session_id;
end $$;

create function employee_isolation_private.lf405_proof_hash(p_proof text)
returns bytea language sql immutable strict set search_path = '' as $$
  select case when octet_length(p_proof) = 64 and p_proof collate pg_catalog."C" ~ '^[0-9a-f]{64}$'
    then sha256(convert_to(p_proof,'UTF8')) end
$$;

create function employee_isolation_private.lf405_staff_in_service(p_venue uuid, p_starts timestamptz, p_at timestamptz)
returns boolean language sql stable set search_path = '' as $$
  select exists (select from employee_isolation_private.service_at(p_venue,p_at) s
    join public.restaurant_hours h on h.restaurant_id = p_venue and h.id = 1
    where p_starts >= s.starts_at and p_starts < s.ends_at
      and (h.weekly_schedule -> ((array['monday','tuesday','wednesday','thursday','friday','saturday','sunday'])
        [extract(isodow from s.service_day)::integer]) -> s.service_key -> 'enabled') = 'true'::jsonb
      and not exists (select from public.service_closures sc
        where sc.restaurant_id = p_venue and sc.service_date = s.service_day))
$$;

create function employee_isolation_private.lf405_live_claim(p_reservation uuid, p_at timestamptz)
returns setof employee_isolation_private.employee_claims language sql stable set search_path = '' as $$
  select c.* from employee_isolation_private.employee_claims c
  join public.reservations r on r.id = c.reservation_id
  where c.reservation_id = p_reservation and c.expires_at > p_at
    and r.status in ('reserved','confirmed','late','arrived')
    and ((c.token_hash is not null and exists (
      select from employee_isolation_private.employee_sessions s
      where s.token_hash = c.token_hash and s.restaurant_id = r.restaurant_id
        and employee_isolation_private.can_accompany_at(s.credential_hash,s.token_hash,r.id,p_at)))
      or (c.staff_actor is not null and r.walkin_type is null
        and employee_isolation_private.lf405_staff_active(c.staff_actor,c.staff_session,r.restaurant_id,p_at)
        and employee_isolation_private.lf405_staff_in_service(r.restaurant_id,r.starts_at,p_at)))
$$;

create function employee_isolation_private.lf405_assert_transition(p_venue uuid, p_reservation uuid, p_operation text)
returns void language plpgsql set search_path = '' as $$
declare holder employee_isolation_private.employee_claims; ctx employee_isolation_private.lf405_context;
begin
  select * into holder from employee_isolation_private.lf405_live_claim(p_reservation,clock_timestamp());
  select * into ctx from employee_isolation_private.lf405_context c
  where c.transaction_id = pg_current_xact_id_if_assigned() and c.backend_pid = pg_backend_pid()
    and c.restaurant_id = p_venue and c.reservation_id = p_reservation;
  if holder.reservation_id is null and ctx.reservation_id is null then return; end if;
  if holder.reservation_id is null or ctx.reservation_id is null
    or (p_operation = 'install' and ctx.operation <> 'install')
    or (holder.token_hash,holder.staff_actor,holder.staff_session,holder.staff_proof_hash)
       is distinct from (ctx.token_hash,ctx.staff_actor,ctx.staff_session,ctx.staff_proof_hash) then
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

-- An assignment can be moved before the status write. Check the original rank
-- before the first change (including the other bookings in a permutation).
create function employee_isolation_private.lf405_assignment_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' then
    perform employee_isolation_private.lf405_assert_transition(old.restaurant_id,old.reservation_id,'assignment');
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if tg_op = 'INSERT' then
    perform employee_isolation_private.lf405_assert_transition(new.restaurant_id,new.reservation_id,'assignment');
  elsif (old.restaurant_id,old.reservation_id) is distinct from (new.restaurant_id,new.reservation_id) then
    perform employee_isolation_private.lf405_assert_transition(new.restaurant_id,new.reservation_id,'assignment');
  end if;
  return new;
end $$;
create trigger lf405_assignment_guard before insert or update or delete on public.reservation_tables
  for each row execute function employee_isolation_private.lf405_assignment_guard();

create function employee_isolation_private.lf405_cleanup()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status not in ('reserved','confirmed','late','arrived') then
    delete from employee_isolation_private.employee_claims where reservation_id = new.id;
  end if;
  return null;
end $$;
create trigger lf405_cleanup after update of status on public.reservations
  for each row when (old.status is distinct from new.status)
  execute function employee_isolation_private.lf405_cleanup();

create function employee_isolation_private.lf405_signal_claim()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.restaurant_service_changes(restaurant_id)
  select r.restaurant_id from public.reservations r where r.id = coalesce(new.reservation_id,old.reservation_id)
  on conflict (restaurant_id) do update set revision = public.restaurant_service_changes.revision + 1;
  return null;
end $$;
create trigger lf405_signal_claim after insert or update or delete on employee_isolation_private.employee_claims
  for each row execute function employee_isolation_private.lf405_signal_claim();

-- Context creation is private. PIN reaches this point only after act or RM364
-- has locked and checked scope, version and the live holder.
create function employee_isolation_private.lf405_open_context(
  p_venue uuid, p_reservation uuid, p_operation text, p_holder employee_isolation_private.employee_claims)
returns void language sql set search_path = '' as $$
  insert into employee_isolation_private.lf405_context
    (restaurant_id,reservation_id,operation,token_hash,staff_actor,staff_session,staff_proof_hash)
  values (p_venue,p_reservation,p_operation,p_holder.token_hash,p_holder.staff_actor,p_holder.staff_session,p_holder.staff_proof_hash)
$$;
create function employee_isolation_private.lf405_close_context(p_reservation uuid)
returns void language sql set search_path = '' as $$
  delete from employee_isolation_private.lf405_context
  where transaction_id = pg_current_xact_id_if_assigned() and backend_pid = pg_backend_pid()
    and reservation_id = p_reservation
$$;

-- Only a newly acquired claim returns a proof. The same account or session
-- cannot retrieve it. Retrying with a proof proves possession and can renew it.
create function public.express_claim_v2(p_revision text, p_reservation_id uuid, p_version uuid, p_action text, p_proof text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  venue uuid := private.lock_express_service_v1(p_revision);
  stamp timestamptz := clock_timestamp(); actor uuid := auth.uid();
  session_id uuid := employee_isolation_private.lf405_staff_session(venue,stamp,true);
  target public.reservations; holder employee_isolation_private.employee_claims;
  proof text; proof_hash bytea := employee_isolation_private.lf405_proof_hash(p_proof);
  expiry timestamptz;
begin
  if p_action is null or p_action not in ('accompany','cancel-claim') or p_version is null
    or (p_proof is not null and proof_hash is null) then
    raise exception 'Demande invalide.' using errcode = '22023', detail = 'INVALID_INPUT';
  end if;
  select * into target from public.reservations where restaurant_id = venue and id = p_reservation_id for update;
  if not found then raise exception 'Dossier indisponible.' using errcode = '42501', detail = 'FORBIDDEN'; end if;
  stamp := clock_timestamp();
  if target.edit_version is distinct from p_version then
    raise exception 'Dossier modifié.' using errcode = '40001', detail = 'STALE_VERSION';
  end if;
  select * into holder from employee_isolation_private.lf405_live_claim(target.id,stamp);
  if holder.reservation_id is not null and (actor,session_id,proof_hash)
      is distinct from (holder.staff_actor,holder.staff_session,holder.staff_proof_hash) then
    raise exception 'Un autre poste accompagne ce dossier.' using errcode = '23514', detail = 'CLAIMED_ELSEWHERE';
  end if;
  if p_action = 'cancel-claim' then
    delete from employee_isolation_private.employee_claims where reservation_id = target.id
      and staff_actor = actor and staff_session = session_id and staff_proof_hash = proof_hash;
    return jsonb_build_object('reservation_id',target.id,'status','released',
      'revision',private.rm012_sync_api()->>'revision');
  end if;
  if target.status not in ('reserved','confirmed','late','arrived') or target.walkin_type is not null
    or target.seated_at is not null or not employee_isolation_private.lf405_staff_in_service(venue,target.starts_at,stamp) then
    raise exception 'Dossier hors du service ou déjà installé.' using errcode = '22023', detail = 'OUTSIDE_SERVICE';
  end if;
  if holder.reservation_id is null then
    if p_proof is not null then
      raise exception 'Accompagnement expiré.' using errcode = '40001', detail = 'STALE_CLAIM';
    end if;
    proof := encode(extensions.gen_random_bytes(32),'hex');
    proof_hash := employee_isolation_private.lf405_proof_hash(proof);
  end if;
  expiry := stamp + interval '3 minutes';
  insert into employee_isolation_private.employee_claims(reservation_id,token_hash,staff_actor,staff_session,staff_proof_hash,expires_at)
  values (target.id,null,actor,session_id,proof_hash,expiry)
  on conflict (reservation_id) do update set token_hash = null, staff_actor = excluded.staff_actor,
    staff_session = excluded.staff_session, staff_proof_hash = excluded.staff_proof_hash, expires_at = excluded.expires_at;
  return jsonb_strip_nulls(jsonb_build_object('reservation_id',target.id,'status','claimed','expires_at',expiry,
    'proof',proof,'revision',private.rm012_sync_api()->>'revision'));
end $$;

-- Revision and projection share the stable statement snapshot. Any failure
-- makes claim status unknown to the caller; an empty valid list means free.
create function public.express_claims_v2(p_revision text, p_proofs jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  venue uuid := private.staff_restaurant(); stamp timestamptz := statement_timestamp(); actor uuid := auth.uid();
  session_id uuid := employee_isolation_private.lf405_staff_session(venue,stamp,false);
  revision text; claims jsonb; valid_until timestamptz;
begin
  select coalesce((select c.revision::text from public.restaurant_service_changes c where c.restaurant_id = venue),'0')
    into revision;
  if revision is null or p_revision is distinct from revision then
    raise exception 'Révision des accompagnements inconnue.' using errcode = '40001', detail = 'NOT_SYNCED';
  end if;
  if jsonb_typeof(p_proofs) is distinct from 'object' or pg_column_size(p_proofs) > 32768 then
    raise exception 'Projection invalide.' using errcode = '22023', detail = 'NOT_SYNCED';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('reservation_id',r.id,'own',coalesce(
      (c.staff_actor,c.staff_session,c.staff_proof_hash) =
      (actor,session_id,employee_isolation_private.lf405_proof_hash(p_proofs->>r.id::text)),false)) order by r.id),'[]'),
    least(stamp + interval '5 seconds',min(c.expires_at)) into claims,valid_until
  from public.reservations r
    cross join lateral employee_isolation_private.lf405_live_claim(r.id,stamp) c
  where r.restaurant_id = venue and r.status in ('reserved','confirmed','late','arrived');
  return jsonb_build_object('revision',revision,'observed_at',stamp,'valid_until',valid_until,'claims',claims);
end $$;

-- A closed dispatch passes through the five existing write paths. Their ACL,
-- checks, placement events and #395 checks are retained. The proof covers only
-- the target dossier, even when the delegated operation contains a permutation.
create function public.express_claim_install_v1(p_revision text, p_reservation_id uuid, p_version uuid,
  p_expected_status text, p_proof text, p_route text, p_tables uuid[], p_changes jsonb, p_allow_room_change boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  venue uuid := private.lock_express_service_v1(p_revision);
  stamp timestamptz := clock_timestamp(); actor uuid := auth.uid();
  session_id uuid := employee_isolation_private.lf405_staff_session(venue,stamp,true);
  target public.reservations; holder employee_isolation_private.employee_claims;
  proof_hash bytea := employee_isolation_private.lf405_proof_hash(p_proof); receipt jsonb;
begin
  select * into target from public.reservations where restaurant_id = venue and id = p_reservation_id for update;
  if not found then raise exception 'Dossier indisponible.' using errcode = '42501', detail = 'FORBIDDEN'; end if;
  if p_version is null or target.edit_version is distinct from p_version or target.status is distinct from p_expected_status then
    raise exception 'Dossier modifié.' using errcode = '40001', detail = 'STALE_VERSION';
  end if;
  select * into holder from employee_isolation_private.lf405_live_claim(target.id,clock_timestamp());
  if holder.reservation_id is null or proof_hash is null or (actor,session_id,proof_hash)
      is distinct from (holder.staff_actor,holder.staff_session,holder.staff_proof_hash) then
    raise exception 'Preuve de poste requise.' using errcode = '23514', detail = 'CLAIMED_ELSEWHERE';
  end if;
  if p_route in ('first-seat','seat-v1') and cardinality(p_tables) is distinct from 1 then
    raise exception 'Table unique requise.' using errcode = '22023', detail = 'INVALID_INPUT';
  end if;
  perform employee_isolation_private.lf405_open_context(venue,target.id,'install',holder);
  case p_route
    when 'placement-v3' then receipt := public.express_placement_v3(p_revision,'seat',target.id,p_tables,p_changes,p_allow_room_change,null,null);
    when 'capacity' then receipt := public.rm_release05_install_v1(p_revision,target.id,p_version,p_tables);
    when 'first-seat' then receipt := public.express_first_seat_v1(p_revision,target.id,p_expected_status,p_version,p_tables[1]);
    when 'seat-v2' then receipt := public.express_seat_v2(p_revision,target.id,p_expected_status,p_version,p_tables,p_changes);
    when 'seat-v1' then receipt := public.express_seat_v1(p_revision,target.id,p_expected_status,p_tables[1],p_changes);
    else raise exception 'Installation inconnue.' using errcode = '22023', detail = 'INVALID_INPUT';
  end case;
  perform employee_isolation_private.lf405_close_context(target.id);
  return receipt;
end $$;

-- Replace only unique, literal anchors. Keep the #395 snapshot projection and
-- RM364 eligibility, table and service checks from the definitions in place.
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
    'employee_isolation_private.reassignment(bytea,bytea,uuid,uuid,uuid)'] loop
    select * into strict entry from pg_proc where oid = sig::regprocedure;
    if entry.proowner <> 'postgres'::regrole or entry.proconfig is distinct from array['search_path=""']
      or (entry.proname <> 'snapshot_at' and (not entry.prosecdef
        or not has_function_privilege('rm_employee_isolation_service',entry.oid,'EXECUTE')))
      or has_function_privilege('authenticated',entry.oid,'EXECUTE')
      or has_function_privilege('anon',entry.oid,'EXECUTE')
      or has_function_privilege('service_role',entry.oid,'EXECUTE') then
      raise exception 'LF405: unexpected PIN catalogue metadata (%)', sig;
    end if;
    original := pg_get_functiondef(entry.oid);
    candidate := original;
    case entry.proname
    when 'act' then
      candidate := pg_temp.lf405_replace(candidate,'other_claim boolean;',
        'holder employee_isolation_private.employee_claims;');
      candidate := pg_temp.lf405_replace(candidate,$before$  if p_action='cancel-claim' then
    delete from employee_isolation_private.employee_claims where reservation_id=p_reservation and token_hash=p_token;
    return '{"ok":true}';
  end if;$before$,$after$  select * into holder from employee_isolation_private.lf405_live_claim(p_reservation,stamp);
  if holder.reservation_id is not null and holder.token_hash is distinct from p_token then return conflict; end if;
  if p_action='cancel-claim' then
    delete from employee_isolation_private.employee_claims where reservation_id=p_reservation and token_hash=p_token;
    return '{"ok":true}';
  end if;$after$);
      candidate := pg_temp.lf405_replace(candidate,$before$  select c.token_hash is distinct from p_token into other_claim
    from employee_isolation_private.employee_claims c
    join employee_isolation_private.employee_sessions session using(token_hash)
    join employee_isolation_private.employee_profiles e on e.id=session.employee_id and e.revoked_at is null
    where c.reservation_id=p_reservation and c.expires_at>stamp and session.revoked_at is null
      and session.expires_at>stamp and session.service_day=scope.service_day and session.service_key=scope.service_key;
  if other_claim then return conflict; end if;

$before$,'');
      candidate := pg_temp.lf405_replace(candidate,$before$      on conflict(reservation_id) do update set token_hash=excluded.token_hash,expires_at=excluded.expires_at;
    update public.reservations set status='arrived',arrived_at=coalesce(arrived_at,stamp),updated_at=stamp
      where id=p_reservation and restaurant_id=scope.restaurant_id and status<>'arrived';
  elsif p_action='install' then
    if other_claim is distinct from false then return conflict; end if;$before$,$after$      on conflict(reservation_id) do update set token_hash=excluded.token_hash,expires_at=excluded.expires_at,
        staff_actor=null,staff_session=null,staff_proof_hash=null;
  elsif p_action='install' then
    if holder.reservation_id is null or holder.token_hash is distinct from p_token then return conflict; end if;$after$);
      candidate := pg_temp.lf405_replace(candidate,$before$    update public.reservations set status='seated',seated_at=stamp,updated_at=stamp
      where id=p_reservation and restaurant_id=scope.restaurant_id;
    delete from employee_isolation_private.employee_claims where reservation_id=p_reservation;$before$,$after$    perform employee_isolation_private.lf405_open_context(scope.restaurant_id,p_reservation,'install',holder);
    update public.reservations set status='seated',seated_at=stamp,updated_at=stamp
      where id=p_reservation and restaurant_id=scope.restaurant_id;
    perform employee_isolation_private.lf405_close_context(p_reservation);$after$);
    when 'snapshot_at' then
      candidate := pg_temp.lf405_replace(candidate,
        $before$'claimed',valid.token_hash is not null,'own_claim',valid.token_hash=p_token$before$,
        $after$'claimed',valid.reservation_id is not null,'own_claim',coalesce(valid.token_hash=p_token,false)$after$);
      candidate := pg_temp.lf405_replace(candidate,$before$        select c.token_hash from employee_isolation_private.employee_claims c
        join employee_isolation_private.employee_sessions session using (token_hash)
        join employee_isolation_private.employee_profiles e on e.id=session.employee_id and e.revoked_at is null
        where c.reservation_id=r.id and c.expires_at>p_at and session.revoked_at is null and session.expires_at>p_at
          and session.service_day=s.service_day and session.service_key=s.service_key$before$,
        $after$        select c.reservation_id,c.token_hash from employee_isolation_private.lf405_live_claim(r.id,p_at) c$after$);
    when 'reassignment' then
      candidate := pg_temp.lf405_replace(candidate,'  candidate record;',
        E'  candidate record;\n  holder employee_isolation_private.employee_claims;');
      candidate := pg_temp.lf405_replace(candidate,$before$  if not employee_isolation_private.can_accompany_at(p_post,p_token,p_reservation,stamp) or not exists(
    select 1 from employee_isolation_private.employee_claims
    where reservation_id=p_reservation and token_hash=p_token and expires_at>stamp
  ) then return denied; end if;$before$,$after$  select * into holder from employee_isolation_private.lf405_live_claim(p_reservation,stamp);
  if not employee_isolation_private.can_accompany_at(p_post,p_token,p_reservation,stamp)
    or holder.reservation_id is null or holder.token_hash is distinct from p_token then return denied; end if;$after$);
      candidate := pg_temp.lf405_replace(candidate,'    update public.reservation_tables set table_id=p_destination',
        E'    perform employee_isolation_private.lf405_open_context(scope.restaurant_id,p_reservation,\'reassign\',holder);\n    update public.reservation_tables set table_id=p_destination');
      candidate := pg_temp.lf405_replace(candidate,'    -- reservation_tables triggers invalidate edit_version and signal the shared service.',
        E'    perform employee_isolation_private.lf405_close_context(p_reservation);\n    -- reservation_tables triggers invalidate edit_version and signal the shared service.');
      candidate := pg_temp.lf405_replace(candidate,'    if not found then return conflict; end if;',
        E'    if not found then\n      perform employee_isolation_private.lf405_close_context(p_reservation);\n      return conflict;\n    end if;');
    end case;
    execute candidate;
    insert into employee_isolation_private.lf405_original_functions
      values (sig,entry.oid,original,pg_get_functiondef(entry.oid),entry.proowner,entry.proacl,entry.proconfig,entry.prosecdef);
    if not exists (select from pg_proc p where p.oid = sig::regprocedure and p.oid = entry.oid
      and p.proacl is not distinct from entry.proacl and p.proowner = entry.proowner
      and p.proconfig is not distinct from entry.proconfig and p.prosecdef = entry.prosecdef) then
      raise exception 'LF405: PIN ACL or metadata changed (%)', sig;
    end if;
  end loop;
end $patch$;
drop function pg_temp.lf405_replace(text,text,text);

revoke all on function employee_isolation_private.lf405_staff_active(uuid,uuid,uuid,timestamptz),
  employee_isolation_private.lf405_staff_session(uuid,timestamptz,boolean),
  employee_isolation_private.lf405_proof_hash(text),
  employee_isolation_private.lf405_staff_in_service(uuid,timestamptz,timestamptz),
  employee_isolation_private.lf405_live_claim(uuid,timestamptz),
  employee_isolation_private.lf405_assert_transition(uuid,uuid,text),
  employee_isolation_private.lf405_seat_guard(), employee_isolation_private.lf405_assignment_guard(),
  employee_isolation_private.lf405_cleanup(), employee_isolation_private.lf405_signal_claim(),
  employee_isolation_private.lf405_open_context(uuid,uuid,text,employee_isolation_private.employee_claims),
  employee_isolation_private.lf405_close_context(uuid)
  from public, anon, authenticated, service_role, resto_service_writer,
    rm_employee_gateway_login, rm_employee_isolation_service;
revoke all on function public.express_claim_v2(text,uuid,uuid,text,text),
  public.express_claims_v2(text,jsonb), public.express_claim_install_v1(text,uuid,uuid,text,text,text,uuid[],jsonb,boolean)
  from public, anon, authenticated, service_role, resto_service_writer,
    rm_employee_gateway_login, rm_employee_isolation_service;
grant execute on function public.express_claim_v2(text,uuid,uuid,text,text),
  public.express_claims_v2(text,jsonb), public.express_claim_install_v1(text,uuid,uuid,text,text,text,uuid[],jsonb,boolean)
  to authenticated;
commit;
