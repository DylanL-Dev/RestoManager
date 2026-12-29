-- DEV proposal. No profile or service is armed by this transaction.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

-- Use transient catalogue references for both a fresh install and reactivation.
-- Retained journals are locked and verified before anything persistent is changed.
create temporary table lf366_expected_receipts (
 restaurant_id uuid not null,
 command_id uuid not null,
 employee_id uuid not null,
 post_id uuid not null,
 service_day date not null,
 service_key text not null check (service_key in ('lunch','dinner')),
 table_id uuid not null,
 guests integer not null check (guests between 1 and 50),
 reservation_id uuid not null unique,
 installed_at timestamptz not null,
 primary key (restaurant_id,command_id)
) on commit drop;
create temporary table lf366_expected_attempts (
 restaurant_id uuid not null,
 command_id uuid not null,
 employee_id uuid not null,
 post_id uuid not null,
 service_day date not null,
 service_key text not null check (service_key in ('lunch','dinner')),
 table_id uuid not null,
 guests integer not null check (guests between 1 and 50),
 phase text not null default 'prepared' check (phase in ('prepared','installed','cancelled')),
 prepared_at timestamptz not null,
 acknowledged_at timestamptz,
 manager_resolved boolean not null default false,
 primary key (restaurant_id,command_id),
 check (acknowledged_at is null or phase<>'prepared')
) on commit drop;
create unique index on pg_temp.lf366_expected_attempts(restaurant_id,post_id) where acknowledged_at is null;
create temporary table lf366_expected_manager_audit (
 restaurant_id uuid not null,
 post_id uuid not null,
 command_id uuid not null,
 actor_id uuid not null,
 observed_phase text not null check (observed_phase in ('prepared','installed','cancelled')),
 recorded_at timestamptz not null,
 primary key (restaurant_id,command_id)
) on commit drop;

do $retained$
declare
 entry record;
 journal pg_class;
 actual oid;
 baseline oid;
 kind text;
 receipts regclass:=to_regclass('employee_isolation_private.lf366_walkin_receipts');
 attempts regclass:=to_regclass('employee_isolation_private.lf366_walkin_attempts');
 audit regclass:=to_regclass('employee_isolation_private.lf366_walkin_manager_audit');
begin
 if current_user<>'postgres' or (receipts is null)<>(attempts is null) or
    (attempts is null and audit is not null) or
    to_regclass('employee_isolation_private.lf366_walkin_permissions') is not null or
    to_regclass('employee_isolation_private.lf366_walkin_original') is not null then
  raise exception 'LF366 Passage : état de réactivation inattendu';
 end if;
 if attempts is null then
  create table employee_isolation_private.lf366_walkin_receipts (like pg_temp.lf366_expected_receipts including all);
  create table employee_isolation_private.lf366_walkin_attempts (like pg_temp.lf366_expected_attempts including defaults including constraints);
  alter table employee_isolation_private.lf366_walkin_attempts add primary key (restaurant_id,command_id);
  create unique index lf366_walkin_one_unresolved_post
   on employee_isolation_private.lf366_walkin_attempts(restaurant_id,post_id) where acknowledged_at is null;
  alter table employee_isolation_private.lf366_walkin_receipts enable row level security;
  alter table employee_isolation_private.lf366_walkin_attempts enable row level security;
  revoke all on employee_isolation_private.lf366_walkin_receipts,employee_isolation_private.lf366_walkin_attempts
   from public,anon,authenticated,service_role,resto_service_writer,rm_employee_gateway_login,rm_employee_isolation_service;
  receipts:=to_regclass('employee_isolation_private.lf366_walkin_receipts');
  attempts:=to_regclass('employee_isolation_private.lf366_walkin_attempts');
 end if;
 for entry in select * from (values
  ('employee_isolation_private.lf366_walkin_receipts',receipts,'pg_temp.lf366_expected_receipts'::regclass),
  ('employee_isolation_private.lf366_walkin_attempts',attempts,'pg_temp.lf366_expected_attempts'::regclass),
  ('employee_isolation_private.lf366_walkin_manager_audit',audit,'pg_temp.lf366_expected_manager_audit'::regclass)
 ) as t(qualified_name,retained,expected) where retained is not null loop
  actual:=entry.retained;
  baseline:=entry.expected;
  if not exists(select from pg_class where oid=actual and relkind='r') then
   raise exception 'LF366 Passage : journal ordinaire requis (%)',entry.retained;
  end if;
  execute format('lock table only %s in access exclusive mode',entry.qualified_name);
  select * into strict journal from pg_class where oid=actual;
  if to_regclass(entry.qualified_name) is distinct from entry.retained
   or journal.relkind<>'r' or journal.relpersistence<>'p' or journal.relispartition
   or journal.relowner<>'postgres'::regrole or not journal.relrowsecurity or journal.relforcerowsecurity
   or exists(select from pg_inherits where inhrelid=actual or inhparent=actual)
   or exists(select from pg_policy where polrelid=actual)
   or exists(select from pg_trigger where tgrelid=actual)
   or exists(select from pg_rewrite where ev_class=actual)
   or exists(select from pg_attribute where attrelid=actual and attnum>0 and attacl is not null)
   or array(select item::text from unnest(coalesce(journal.relacl,acldefault('r',journal.relowner))) item order by item::text)
      is distinct from array(select item::text from unnest(acldefault('r','postgres'::regrole)) item order by item::text) then
   raise exception 'LF366 Passage : propriétaire, RLS ou ACL inattendus (%)',entry.retained;
  end if;
  kind:=null;
  with catalog(relation,property,definition) as (
   select attrelid,'colonnes',jsonb_build_array(attnum,attname,atttypid,atttypmod,attcollation,attnotnull,
     attisdropped,atthasdef,attidentity,attgenerated,pg_get_expr(adbin,adrelid,true),attinhcount,attislocal)
    from pg_attribute left join pg_attrdef on (adrelid,adnum)=(attrelid,attnum)
    where attrelid in (actual,baseline) and attnum>0
   union all
   select conrelid,'contraintes',jsonb_build_array(pg_get_constraintdef(oid,true),convalidated,condeferrable,
     condeferred,conislocal,coninhcount,connoinherit)
    from pg_constraint where conrelid in (actual,baseline)
   union all
   select indrelid,'index',jsonb_build_array(relam,indisunique,indisprimary,indisexclusion,indimmediate,
     indisvalid,indisready,indislive,indnullsnotdistinct,indnkeyatts,indnatts,indkey,indcollation,indclass,indoption,
     pg_get_expr(indpred,indrelid,true),pg_get_expr(indexprs,indrelid,true))
    from pg_index join pg_class on oid=indexrelid where indrelid in (actual,baseline)
  )
  select property into kind from catalog group by property
   having jsonb_agg(definition order by definition) filter(where relation=actual) is distinct from
          jsonb_agg(definition order by definition) filter(where relation=baseline) limit 1;
  if kind is not null then raise exception 'LF366 Passage : % inattendus (%)',kind,entry.retained; end if;
 end loop;
 if exists (
  select from employee_isolation_private.lf366_walkin_attempts a
  full join employee_isolation_private.lf366_walkin_receipts r using (restaurant_id,command_id)
  where a.acknowledged_at is null or (a.phase='installed') is distinct from (r.command_id is not null)
     or (r.command_id is not null and (r.employee_id,r.post_id,r.service_day,r.service_key,r.table_id,r.guests)
      is distinct from (a.employee_id,a.post_id,a.service_day,a.service_key,a.table_id,a.guests))
 ) then raise exception 'LF366 Passage : historique ou reçu incohérent'; end if;
 if audit is not null then
  if exists (
   select from employee_isolation_private.lf366_walkin_manager_audit x
   left join employee_isolation_private.lf366_walkin_attempts a using (restaurant_id,command_id)
   where (a.post_id,a.phase,a.manager_resolved) is distinct from
    (x.post_id,case when x.observed_phase='prepared' then 'cancelled' else x.observed_phase end,true)
  ) then raise exception 'LF366 Passage : audit Responsable incohérent'; end if;
 end if;
end $retained$;
create table employee_isolation_private.lf366_walkin_permissions (
 restaurant_id uuid not null,
 employee_id uuid not null,
 service_day date not null,
 service_key text not null check (service_key in ('lunch','dinner')),
 primary key (restaurant_id,employee_id,service_day,service_key),
 foreign key (restaurant_id,employee_id) references employee_isolation_private.employee_profiles(restaurant_id,id) on delete cascade
);
create table employee_isolation_private.lf366_walkin_original (
 signature regprocedure primary key,
 owner_oid oid not null,
 acl aclitem[],
 config text[],
 original text not null,
 installed text
);
alter table employee_isolation_private.lf366_walkin_permissions enable row level security;
alter table employee_isolation_private.lf366_walkin_original enable row level security;
revoke all on employee_isolation_private.lf366_walkin_permissions,employee_isolation_private.lf366_walkin_original
 from public,anon,authenticated,service_role,resto_service_writer,
 rm_employee_gateway_login,rm_employee_isolation_service;

-- Both callers are existing SECURITY DEFINER entry points. This helper is never granted to the gateway role.
create function employee_isolation_private.lf366_walkin_allowed(
 p_venue uuid,p_employee uuid,p_day date,p_key text,p_at timestamptz
) returns boolean language sql stable set search_path = '' as $$
 select exists (
  select from employee_isolation_private.lf366_walkin_permissions p
  join employee_isolation_private.lf366_work_policy w using (restaurant_id)
  join employee_isolation_private.employee_profiles e on (e.restaurant_id,e.id)=(p.restaurant_id,p.employee_id)
  where (p.restaurant_id,p.employee_id,p.service_day,p.service_key)=(p_venue,p_employee,p_day,p_key)
    and e.role='server' and e.revoked_at is null
    and exists(select from private.rm384_arrival_window_v1(p_venue,p_at) a
      where (a.service_day,a.service_key)=(p_day,p_key))
 )
$$;

-- The snapshot reveals only an action flag. Another profile sees neither a
-- pending command nor its identity, service, table, covers or outcome.
create function employee_isolation_private.lf366_walkin_hint(p_post bytea,p_token bytea,p_at timestamptz)
returns text language sql stable set search_path = '' as $$
 select case when a.command_id is null then 'walkinExterior'
  when (a.employee_id,a.service_day,a.service_key)=(s.employee_id,s.service_day,s.service_key)
   and exists(select from employee_isolation_private.scoped_tables(s.restaurant_id,s.section) t where t.id=a.table_id)
   then 'reconcileWalkin' end
 from employee_isolation_private.work_scope(p_post,p_token,p_at) s
 join employee_isolation_private.eligible_post(p_post) p on p.restaurant_id=s.restaurant_id
 left join employee_isolation_private.lf366_walkin_attempts a
  on (a.restaurant_id,a.post_id)=(p.restaurant_id,p.auth_user) and a.acknowledged_at is null
 where s.section->>'lf366_scope' in ('mine','all')
  and employee_isolation_private.lf366_walkin_allowed(s.restaurant_id,s.employee_id,s.service_day,s.service_key,p_at)
$$;

create function employee_isolation_private.lf366_walkin_exterior(
 p_post bytea,p_token bytea,p_address text,p_table uuid,p_command uuid
) returns jsonb language plpgsql volatile set search_path = '' as $$
declare
 post record;
 scope record;
 attempt employee_isolation_private.lf366_walkin_attempts%rowtype;
 stamp timestamptz;
 finish timestamptz;
 requested text[] := regexp_match(p_address,'^walkin-(prepare|exterior):([0-9]{4}-[0-9]{2}-[0-9]{2}):(lunch|dinner):([1-9]|[1-4][0-9]|50)$');
 is_reconcile boolean := p_address='walkin-reconcile';
 automatic_actor text := substring(p_address from '^walkin-auto-ack:([0-9a-f-]{36})$');
 is_ack boolean := p_address='walkin-ack' or automatic_actor is not null;
 covers integer;
 span tstzrange;
 booking uuid;
 reason text;
begin
 if not (is_reconcile or is_ack) and (requested is null or p_table is null or p_command is null) then
  raise exception 'Commande Passage invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 covers := requested[4]::integer;
 select * into post from employee_isolation_private.eligible_post(p_post);
 if not found then raise exception 'Passage indisponible.' using errcode='42501',detail='FORBIDDEN'; end if;
 perform pg_advisory_xact_lock(hashtextextended('restaurant-mutation-v1:'||post.restaurant_id::text,0));
 perform 1 from employee_isolation_private.employee_module where restaurant_id=post.restaurant_id for share;
 perform 1 from employee_isolation_private.employee_post_identities where auth_user=post.auth_user for update;
 perform 1 from employee_isolation_private.employee_sessions where token_hash=p_token and auth_user=post.auth_user for update;
 if not found then raise exception 'Passage indisponible.' using errcode='42501',detail='FORBIDDEN'; end if;
 perform 1 from employee_isolation_private.employee_profiles
   where id=(select employee_id from employee_isolation_private.employee_sessions where token_hash=p_token) for share;
 perform 1 from public.restaurant_hours where id=1 and restaurant_id=post.restaurant_id for share;
 stamp := clock_timestamp();
 select * into scope from employee_isolation_private.work_scope(p_post,p_token,stamp);
 if not found or coalesce(scope.section->>'lf366_scope','') not in ('mine','all')
  or scope.restaurant_id is distinct from post.restaurant_id then
  raise exception 'Passage indisponible.' using errcode='42501',detail='FORBIDDEN';
 end if;
 -- Lock the grant row so disarm and an already-started command cannot interleave.
 perform 1 from employee_isolation_private.lf366_walkin_permissions
  where (restaurant_id,employee_id,service_day,service_key)=(scope.restaurant_id,scope.employee_id,scope.service_day,scope.service_key) for share;
 if not found then raise exception 'Passage indisponible.' using errcode='42501',detail='FORBIDDEN'; end if;
 if not employee_isolation_private.lf366_walkin_allowed(scope.restaurant_id,scope.employee_id,scope.service_day,scope.service_key,stamp) then
  raise exception 'Passage indisponible.' using errcode='42501',detail='FORBIDDEN';
 end if;

 if is_reconcile or is_ack then
  select * into attempt from employee_isolation_private.lf366_walkin_attempts a
   where (a.restaurant_id,a.post_id,a.employee_id,a.service_day,a.service_key)=
    (scope.restaurant_id,post.auth_user,scope.employee_id,scope.service_day,scope.service_key)
    and ((is_reconcile and a.acknowledged_at is null) or (is_ack and a.command_id=p_command))
    and exists(select from employee_isolation_private.scoped_tables(scope.restaurant_id,scope.section) t where t.id=a.table_id);
  if not found or (is_ack and attempt.phase='prepared') then
   raise exception 'Passage indisponible.' using errcode='42501',detail='FORBIDDEN';
  end if;
  if is_ack then
   if automatic_actor is not null and (scope.employee_id::text<>automatic_actor or attempt.phase<>'installed'
     or not exists(select from employee_isolation_private.lf366_walkin_receipts r
      where (r.restaurant_id,r.command_id,r.employee_id,r.post_id,r.service_day,r.service_key,r.table_id,r.guests)=
       (attempt.restaurant_id,attempt.command_id,attempt.employee_id,attempt.post_id,attempt.service_day,attempt.service_key,attempt.table_id,attempt.guests))) then
    raise exception 'Le reçu Passage ne correspond plus.' using errcode='PT409',detail='COMMAND_CHANGED';
   end if;
   update employee_isolation_private.lf366_walkin_attempts set acknowledged_at=coalesce(acknowledged_at,stamp)
    where (restaurant_id,command_id)=(scope.restaurant_id,attempt.command_id);
   return '{"ok":true}';
  end if;
  if attempt.phase='prepared' then
   update employee_isolation_private.lf366_walkin_attempts set phase='cancelled'
    where (restaurant_id,command_id)=(scope.restaurant_id,attempt.command_id);
   attempt.phase := 'cancelled';
  end if;
  return jsonb_build_object('ok',true,'command',attempt.command_id,'outcome',attempt.phase);
 end if;

 if not exists(select from employee_isolation_private.scoped_tables(scope.restaurant_id,scope.section) t where t.id=p_table) then
  raise exception 'Passage indisponible.' using errcode='42501',detail='FORBIDDEN';
 end if;
 if (requested[2],requested[3]) is distinct from (to_char(scope.service_day,'YYYY-MM-DD'),scope.service_key) then
  raise exception 'Le service a changé.' using errcode='PT409',detail='STALE_SERVICE';
 end if;
 select * into attempt from employee_isolation_private.lf366_walkin_attempts
  where (restaurant_id,command_id)=(scope.restaurant_id,p_command);
 if found then
  if (attempt.employee_id,attempt.post_id) is distinct from (scope.employee_id,post.auth_user) then
   raise exception 'Passage indisponible.' using errcode='42501',detail='FORBIDDEN';
  end if;
  if (attempt.table_id,attempt.guests,attempt.service_day,attempt.service_key) is distinct from
   (p_table,covers,scope.service_day,scope.service_key) or attempt.phase='cancelled' then
   raise exception 'La demande a changé.' using errcode='PT409',detail='COMMAND_CHANGED';
  end if;
  if attempt.phase='installed' then return '{"ok":true,"outcome":"installed"}'; end if;
  if requested[1]='prepare' then return '{"ok":true,"outcome":"prepared"}'; end if;
 elsif requested[1]<>'prepare' or exists (select from employee_isolation_private.lf366_walkin_attempts
   where (restaurant_id,post_id)=(scope.restaurant_id,post.auth_user) and acknowledged_at is null) then
  raise exception 'Passage indisponible.' using errcode='42501',detail='FORBIDDEN';
 end if;
 select stamp+make_interval(mins=>w.duration) into finish from private.rm384_arrival_window_v1(scope.restaurant_id,stamp) w
  where (w.service_day,w.service_key)=(scope.service_day,scope.service_key);
 if finish is null or finish<=stamp or finish-stamp>interval '6 hours' then
  raise exception 'Arrivées fermées pour ce service.' using errcode='PT409',detail='OUTSIDE_SERVICE';
 end if;
 span := tstzrange(stamp,finish,'[)');
 perform private.express_check_tables_v2(scope.restaurant_id,array[p_table],covers,span,stamp,null);
 -- An unplaced promise cannot be treated as spare physical capacity.
 if exists(select from public.reservations r
  left join private.rm_release05_capacity_commitments c on c.reservation_id=r.id
  where r.restaurant_id=scope.restaurant_id and r.status in ('reserved','confirmed','late','arrived','seated')
   and (r.status='seated' or tstzrange(r.starts_at,r.ends_at,'[)')&&span)
   and (c.kind='revisable' or not exists(select from public.reservation_tables a
     where (a.restaurant_id,a.reservation_id)=(r.restaurant_id,r.id)))) then
  raise exception 'Capacité à vérifier.' using errcode='PT409',detail='CAPACITY_UNPLACED';
 end if;
 if not exists(select from employee_isolation_private.work_scope(p_post,p_token,clock_timestamp()) s
  where (s.restaurant_id,s.employee_id,s.service_day,s.service_key)=(scope.restaurant_id,scope.employee_id,scope.service_day,scope.service_key)
    and s.section is not distinct from scope.section
    and employee_isolation_private.lf366_walkin_allowed(s.restaurant_id,s.employee_id,s.service_day,s.service_key,clock_timestamp())) then
  raise exception 'Passage indisponible.' using errcode='42501',detail='FORBIDDEN';
 end if;
 if requested[1]='prepare' then
  insert into employee_isolation_private.lf366_walkin_attempts
   (restaurant_id,command_id,employee_id,post_id,service_day,service_key,table_id,guests,prepared_at)
  values(scope.restaurant_id,p_command,scope.employee_id,post.auth_user,scope.service_day,scope.service_key,p_table,covers,stamp);
  return '{"ok":true,"outcome":"prepared"}';
 end if;
 perform private.validate_booking_identity_v1(null,null);
 -- New exterior dossier only: no actor impersonation, hotel claim, moves or synthetic hold.
 -- Use the normal INSERT/assignment/seat path and its constraint, claim and signal_change triggers.
 insert into public.reservations(restaurant_id,guest_name,party_size,starts_at,ends_at,status,walkin_type)
  values(scope.restaurant_id,'Client de passage',covers,stamp,finish,'reserved','exterieur') returning id into booking;
 insert into public.reservation_tables(restaurant_id,reservation_id,table_id) values(scope.restaurant_id,booking,p_table);
 update public.reservations set status='seated',seated_at=stamp,updated_at=stamp
  where (restaurant_id,id)=(scope.restaurant_id,booking);
 insert into employee_isolation_private.lf366_walkin_receipts
  (restaurant_id,command_id,employee_id,post_id,service_day,service_key,table_id,guests,reservation_id,installed_at)
 values(scope.restaurant_id,p_command,scope.employee_id,post.auth_user,scope.service_day,scope.service_key,p_table,covers,booking,stamp);
 update employee_isolation_private.lf366_walkin_attempts set phase='installed'
  where (restaurant_id,command_id)=(scope.restaurant_id,p_command);
 return jsonb_build_object('ok',true,'outcome','installed','command',p_command,'employee',scope.employee_id,'autoAck',true);
exception
 when exclusion_violation or check_violation or invalid_parameter_value then
  get stacked diagnostics reason=PG_EXCEPTION_DETAIL;
  if reason in ('ROOM_UNAVAILABLE','HOLD_CONFLICT','TABLE_CONFLICT','INVALID_INPUT','CLAIMED_ELSEWHERE') then
   raise exception 'Table ou capacité indisponible.' using errcode='PT409',detail=reason;
  end if;
  raise;
end $$;

-- Owner-only operation for a verified handoff from the Responsable. Require the
-- exact pending command and observed phase. Keep the attempt as a tombstone.
create function employee_isolation_private.lf366_walkin_manager_resolve(
 p_venue uuid,p_post_id uuid,p_command uuid,p_expected_phase text
) returns void language plpgsql volatile set search_path = '' as $$
begin
 if current_user<>'postgres' then raise exception 'Accès refusé.' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('restaurant-mutation-v1:'||p_venue::text,0));
 update employee_isolation_private.lf366_walkin_attempts a
  set phase=case when a.phase='prepared' then 'cancelled' else a.phase end,
      acknowledged_at=clock_timestamp(),manager_resolved=true
  where (a.restaurant_id,a.post_id,a.command_id,a.phase)=(p_venue,p_post_id,p_command,p_expected_phase)
    and a.acknowledged_at is null
    and (a.phase='installed')=exists(select from employee_isolation_private.lf366_walkin_receipts r
      where (r.restaurant_id,r.command_id,r.post_id,r.employee_id)=(a.restaurant_id,a.command_id,a.post_id,a.employee_id));
 if not found then raise exception 'Relecture du Passage requise.' using errcode='PT409',detail='COMMAND_CHANGED'; end if;
end $$;
revoke all on function employee_isolation_private.lf366_walkin_allowed(uuid,uuid,date,text,timestamptz),
 employee_isolation_private.lf366_walkin_hint(bytea,bytea,timestamptz),
 employee_isolation_private.lf366_walkin_manager_resolve(uuid,uuid,uuid,text),
 employee_isolation_private.lf366_walkin_exterior(bytea,bytea,text,uuid,uuid)
 from public,anon,authenticated,service_role,resto_service_writer,rm_employee_gateway_login,rm_employee_isolation_service;

-- Preserve OIDs, ownership, configuration, exact old function bodies and ACLs.
do $install$
declare entry record; patched text;
 old_body constant text := E'\nbegin\n  if p_action is null';
 old_catch constant text := E'  when insufficient_privilege then return ''{"ok":false,"code":"denied"}'';\nend ';
 old_snapshot constant text := 'select employee_isolation_private.snapshot_at(p_post,p_token,statement_timestamp())';
begin
 if current_user<>'postgres' or to_regclass('private.lfops_conflict_backup_v1') is null
  or to_regclass('employee_isolation_private.lf366_work_permissions') is null then
  raise exception 'LF366 Passage: catalogue #416 et rangs facultatifs requis';
 end if;
 for entry in select p.oid,p.proowner,p.proacl,p.proconfig,p.prosecdef,p.proname,pg_get_functiondef(p.oid) as def
  from pg_proc p where p.oid in ('employee_isolation_private.act(bytea,bytea,text,uuid,uuid)'::regprocedure,
    'employee_isolation_private.snapshot(bytea,bytea)'::regprocedure)
 loop
  if entry.proowner<>'postgres'::regrole or not entry.prosecdef or entry.proconfig is distinct from array['search_path=""']
   or has_function_privilege('authenticated',entry.oid,'EXECUTE') or has_function_privilege('anon',entry.oid,'EXECUTE') then
   raise exception 'LF366 Passage: metadata inattendue (%)',entry.oid::regprocedure;
  end if;
  if entry.proname='act' then
   if strpos(entry.def,old_body)=0 or strpos(entry.def,old_catch)=0 or not exists (
    select from private.lfops_conflict_backup_v1 b where b.function_oid=entry.oid and b.installed_definition=entry.def
   ) then
    raise exception 'LF366 Passage: contrat act inattendu';
   end if;
   -- Run the new operation outside the legacy serialization catch.
   patched := replace(replace(entry.def,old_body,$body$
begin
  if starts_with(p_action,'walkin-exterior:') or starts_with(p_action,'walkin-prepare:') or starts_with(p_action,'walkin-auto-ack:')
     or p_action in ('walkin-reconcile','walkin-ack') then
    return employee_isolation_private.lf366_walkin_exterior(p_post,p_token,p_action,p_reservation,p_version);
  end if;
  begin
  if p_action is null$body$),old_catch,replace(old_catch,E'\nend ',E'\n  end;\nend '));
  else
   if btrim((select prosrc from pg_proc where oid=entry.oid),E' \n\r\t')<>old_snapshot then
    raise exception 'LF366 Passage: contrat snapshot inattendu';
   end if;
   patched := replace(entry.def,old_snapshot,$snapshot$
    with payload as materialized (
     select employee_isolation_private.snapshot_at(p_post,p_token,statement_timestamp()) as value
    )
    select case when hint.action is not null then jsonb_set(payload.value,array['rights','can',hint.action],'true'::jsonb)
     else payload.value end from payload
    left join lateral (select employee_isolation_private.lf366_walkin_hint(p_post,p_token,statement_timestamp()) as action
      where payload.value#>>'{rights,can,install}'='true') hint on true$snapshot$);
  end if;
  execute patched;
  insert into employee_isolation_private.lf366_walkin_original values
   (entry.oid,entry.proowner,entry.proacl,entry.proconfig,entry.def,pg_get_functiondef(entry.oid));
 end loop;
end $install$;
commit;
