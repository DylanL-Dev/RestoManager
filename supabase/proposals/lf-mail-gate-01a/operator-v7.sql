-- Local-only component of install.sql, with the global lock already held.
select pg_catalog.set_config('lf_mail_operator.install_tenant', :'qa_tenant', true);
-- The fence table belongs to the writer: read it AS the writer. A hosted installer is a
-- NOINHERIT member (SET only) and has no direct right on it. No right is granted here.
set local role rm015_public_writer;
do $$begin if pg_catalog.to_regclass('private.rm015_mail_qa_scope') is null then raise exception 'Operator installation scope absent/drift';end if;
 if not exists(select 1 from private.rm015_mail_qa_scope where singleton and phase='OFF' and lease is null and lease_until is null and verified_at is null and version=0) then raise exception 'Dedicated empty QA tenant required';end if;end$$;
reset role;
do $$declare tid uuid:=current_setting('lf_mail_operator.install_tenant')::uuid;begin
 -- Schema must not exist; verify exact fence in same global lock.
 if pg_catalog.to_regnamespace('lf_mail_qa_operator') is not null or pg_catalog.to_regclass('private.rm015_mail_qa_scope') is null then raise exception 'Operator installation scope absent/drift';end if;
 if not exists(select 1 from public.restaurants where id=tid) then raise exception 'Approved dedicated tenant absent';end if;
 if exists(select 1 from private.rm015_mail where state='sending')
   or exists(select 1 from public.reservations where restaurant_id=tid)
   or exists(select 1 from private.rm015_requests where restaurant_id=tid)
   or exists(select 1 from private.rm015_mail where restaurant_id=tid)
   or exists(select 1 from public.table_holds where restaurant_id=tid)
   or exists(select 1 from private.booking_drafts_v3 where restaurant_id=tid) then raise exception 'Dedicated empty QA tenant required';end if;
 if not pg_catalog.has_function_privilege('rm015_public_writer','public.rm015_gateway_v1(text,jsonb)','EXECUTE')
   or not pg_catalog.has_function_privilege('rm015_public_writer','private.rm015_slot(uuid,date,text,time,integer,uuid)','EXECUTE')
   or not pg_catalog.has_function_privilege('rm015_public_writer','private.rm015_scope(uuid)','EXECUTE') then raise exception 'Writer calls drift';end if;
end$$;
create schema lf_mail_qa_operator authorization rm015_public_writer;
set local role rm015_public_writer;
revoke all on schema lf_mail_qa_operator from public,anon,authenticated,service_role;
grant usage on schema lf_mail_qa_operator to lfqa_operator;
create table lf_mail_qa_operator.binding(singleton boolean primary key default true check(singleton), login name not null, tenant uuid not null);
alter table lf_mail_qa_operator.binding enable row level security;
alter table lf_mail_qa_operator.binding force row level security;
create policy writer on lf_mail_qa_operator.binding to rm015_public_writer using(true) with check(true);
revoke all on lf_mail_qa_operator.binding from public,anon,authenticated,service_role;
insert into lf_mail_qa_operator.binding(login,tenant) values('lfqa_operator',current_setting('lf_mail_operator.install_tenant')::uuid);

-- All invariant failures intentionally omit raw data. Not executable by service_role directly.
create function lf_mail_qa_operator.must(ok boolean) returns void language plpgsql volatile security invoker set search_path='' as $$begin
 if ok is distinct from true then raise exception 'QA operator invariant' using errcode='PQA02';end if;
end$$;
create function lf_mail_qa_operator.bound(t uuid) returns void language plpgsql volatile security invoker set search_path='' as $$begin
 if current_user<>'rm015_public_writer' or current_setting('role',true) is distinct from 'none' or
  session_user<>'lfqa_operator' or
  nullif(current_setting('request.jwt.claim.sub',true),'') is not null or
  nullif(current_setting('request.jwt.claims',true),'') is not null or
  current_setting('transaction_isolation')<>'read committed' then
  raise exception 'QA operator authorization refused' using errcode='42501';end if;
 -- Global lock FIRST, before touching binding (including AccessShare) to preserve teardown ordering.
 perform pg_catalog.pg_advisory_xact_lock(15015,45103);
 if not exists(select 1 from lf_mail_qa_operator.binding where singleton and login=session_user and tenant=t) or
  not exists(select 1 from pg_catalog.pg_roles where rolname=session_user and rolcanlogin and not(rolsuper or rolbypassrls or rolinherit or rolcreaterole or rolcreatedb or rolreplication)) or
  exists(select from pg_catalog.pg_auth_members where member=session_user::regrole) then
  raise exception 'QA operator authorization refused' using errcode='42501';end if;
end$$;
-- Strict global -> singleton -> tenant -> request -> reservation -> queue.
-- VOLATILE is mandatory: commands inside PL/pgSQL at READ COMMITTED receive a new snapshot AFTER lock waits.
create function lf_mail_qa_operator.arm_confirmation(
 sentinel uuid, new_scope uuid, tenant uuid, req_id uuid, res_id uuid, confirmation uuid, obsolete uuid,
 ver int, obsolete_ver int, starts timestamptz, email text, expiry timestamptz
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare s private.rm015_mail_qa_scope; r private.rm015_requests; b public.reservations; oldj private.rm015_mail; j private.rm015_mail; n int; stamp timestamptz;
begin
 perform lf_mail_qa_operator.bound(tenant);
 perform lf_mail_qa_operator.must(sentinel is not null and new_scope is not null and req_id is not null and res_id is not null and confirmation is not null and obsolete is not null and
  (select count(distinct k)=4 from unnest(array[sentinel,new_scope,confirmation,obsolete]) k) and ver between 2 and 2147483645 and obsolete_ver between 1 and ver-1 and starts is not null and expiry is not null and email=btrim(email) and length(email) between 3 and 320);
 select * into strict s from private.rm015_mail_qa_scope where singleton for update;
 perform lf_mail_qa_operator.must(s.scope_id=sentinel and s.phase='OFF' and s.version=0 and s.lease is null and s.lease_until is null and s.verified_at is null);
 perform lf_mail_qa_operator.open_context(tenant,'arm');
 perform private.rm015_scope(tenant);
 perform lf_mail_qa_operator.must(not exists(select 1 from private.rm015_mail where state='sending'));
 select * into strict r from private.rm015_requests where restaurant_id=tenant and id=req_id for update;
 perform lf_mail_qa_operator.must(r.version=ver and r.state='confirmed' and r.starts_at=starts and r.contact->>'email'=email and r.reservation_id=res_id and r.contact->>'guestType'='external');
 select * into strict b from public.reservations where restaurant_id=tenant and id=res_id for update;
 perform lf_mail_qa_operator.must(b.status in ('reserved','confirmed') and b.source_channel='web' and b.starts_at=starts and b.hotel_room is null);
 perform lf_mail_qa_operator.must((select count(*)=1 from private.rm015_requests where restaurant_id=tenant) and (select count(*)=1 from public.reservations where restaurant_id=tenant)
  and not exists(select 1 from private.rm015_mail where restaurant_id=tenant and request_id is distinct from req_id)
  and not exists(select 1 from public.table_holds where restaurant_id=tenant) and not exists(select 1 from private.booking_drafts_v3 where restaurant_id=tenant));
 perform id from private.rm015_mail where restaurant_id=tenant and request_id=req_id order by version,id for update;
 perform lf_mail_qa_operator.must((select count(*)=2 from private.rm015_mail where restaurant_id=tenant and request_id=req_id));
 select * into strict oldj from private.rm015_mail where restaurant_id=tenant and request_id=req_id and id=obsolete;
 select * into strict j from private.rm015_mail where restaurant_id=tenant and request_id=req_id and id=confirmation;
 stamp:=private.rm015_now();
 perform lf_mail_qa_operator.must(oldj.version=obsolete_ver and j.version=ver and oldj.event='confirmed' and j.event='confirmed' and oldj.state='queued' and j.state='queued' and oldj.attempts=0 and j.attempts=0 and
  oldj.lease is null and oldj.lease_until is null and oldj.sent_at is null and oldj.provider_id is null and oldj.remind_for is null and
  j.lease is null and j.lease_until is null and j.sent_at is null and j.provider_id is null and j.remind_for is null and
  oldj.created_at<=starts-interval '60 minutes' and j.created_at<=starts-interval '60 minutes' and oldj.next_at<=stamp and j.next_at<=stamp);
 perform lf_mail_qa_operator.must(stamp<expiry and expiry<=least(stamp+interval '20 minutes',starts-interval '60 minutes'));
 update private.rm015_mail set state='superseded' where id=obsolete and restaurant_id=tenant and request_id=req_id and version=obsolete_ver and event='confirmed' and state='queued' and attempts=0 and lease is null and lease_until is null and sent_at is null and provider_id is null and remind_for is null;
 get diagnostics n=row_count;perform lf_mail_qa_operator.must(n=1);
 stamp:=private.rm015_now();
 perform lf_mail_qa_operator.must(stamp<expiry and expiry<=least(stamp+interval '20 minutes',starts-interval '60 minutes'));
 update private.rm015_mail_qa_scope set scope_id=new_scope,restaurant_id=tenant,request_id=req_id,reservation_id=res_id,job_id=confirmation,version=ver,event='confirmed',starts_at=starts,recipient=email,armed_at=stamp,expires_at=expiry,phase='ARMED',lease=null,lease_until=null,verified_at=null where singleton and scope_id=sentinel and phase='OFF';
 get diagnostics n=row_count;perform lf_mail_qa_operator.must(n=1);
 perform lf_mail_qa_operator.close_context(jsonb_build_array(new_scope,tenant,req_id,confirmation,ver,starts,'confirmed','ARMED'));
 return jsonb_build_object('phase','ARMED','obsoleteConfirmationSuperseded',true,'queuedExact',1);
end$$;
create function lf_mail_qa_operator.receipt(id uuid) returns text language sql immutable strict security invoker set search_path='' as $$select 'o2s-'||pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to('rm015-'||id::text,'UTF8')),'hex')$$;

create function lf_mail_qa_operator.rotate_reminder(
 previous_scope uuid, new_scope uuid, tenant uuid, req_id uuid, res_id uuid, confirmation uuid, confirmation_lease uuid, obsolete uuid, reminder uuid,
 ver int, obsolete_ver int, starts timestamptz, previous_expiry timestamptz, email text, expiry timestamptz
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare s private.rm015_mail_qa_scope; r private.rm015_requests; b public.reservations; oldj private.rm015_mail; j private.rm015_mail; n int; stamp timestamptz; before_rows jsonb; after_rows jsonb;
begin
 perform lf_mail_qa_operator.bound(tenant);
 perform lf_mail_qa_operator.must((select count(distinct k)=5 from unnest(array[previous_scope,new_scope,confirmation,obsolete,reminder]) k) and req_id is not null and res_id is not null and confirmation_lease is not null and ver between 2 and 2147483645 and obsolete_ver between 1 and ver-1 and starts is not null and previous_expiry is not null and expiry is not null and email=btrim(email) and length(email) between 3 and 320);
 select * into strict s from private.rm015_mail_qa_scope where singleton for update;
 perform lf_mail_qa_operator.must(s.scope_id=previous_scope and s.restaurant_id=tenant and s.request_id=req_id and s.reservation_id=res_id and s.job_id=confirmation and s.version=ver and s.event='confirmed' and s.phase='SENT' and s.lease=confirmation_lease and s.verified_at is not null and s.lease_until is not null and s.verified_at<=s.lease_until and s.lease_until<=s.expires_at and s.starts_at=starts and s.expires_at=previous_expiry and s.recipient=email);
 perform lf_mail_qa_operator.open_context(tenant,'rotate');
 perform private.rm015_scope(tenant);
 perform lf_mail_qa_operator.must(not exists(select 1 from private.rm015_mail where state='sending'));
 select * into strict r from private.rm015_requests where restaurant_id=tenant and id=req_id and reservation_id=res_id for update;
 perform lf_mail_qa_operator.must(r.version=ver and r.state='confirmed' and r.starts_at=starts and r.contact->>'email'=email and r.contact->>'guestType'='external');
 select * into strict b from public.reservations where restaurant_id=tenant and id=res_id for update;
 perform lf_mail_qa_operator.must(b.status in ('reserved','confirmed') and b.source_channel='web' and b.starts_at=starts and b.hotel_room is null);
 perform lf_mail_qa_operator.must((select count(*)=1 from private.rm015_requests where restaurant_id=tenant) and (select count(*)=1 from public.reservations where restaurant_id=tenant)
  and not exists(select 1 from private.rm015_mail where restaurant_id=tenant and request_id is distinct from req_id)
  and not exists(select 1 from public.table_holds where restaurant_id=tenant) and not exists(select 1 from private.booking_drafts_v3 where restaurant_id=tenant)
  and not exists(select 1 from private.rm015_mail where id=reminder));
 perform id from private.rm015_mail where restaurant_id=tenant and request_id=req_id order by version,id for update;
 select coalesce(jsonb_agg(to_jsonb(m) order by version,id),'[]') into before_rows from private.rm015_mail m where restaurant_id=tenant and request_id=req_id;
 perform lf_mail_qa_operator.must(jsonb_array_length(before_rows)=2);
 select * into strict oldj from private.rm015_mail where restaurant_id=tenant and request_id=req_id and id=obsolete;
 select * into strict j from private.rm015_mail where restaurant_id=tenant and request_id=req_id and id=confirmation;
 perform lf_mail_qa_operator.must(oldj.version=obsolete_ver and j.version=ver and oldj.event='confirmed' and j.event='confirmed' and oldj.state='superseded' and j.state='sent' and oldj.attempts=0 and j.attempts=1 and
  oldj.lease is null and oldj.lease_until is null and oldj.sent_at is null and oldj.provider_id is null and oldj.remind_for is null and
  j.lease=confirmation_lease and j.lease_until is null and j.sent_at is not null and j.provider_id=lf_mail_qa_operator.receipt(confirmation) and j.remind_for is null and
  oldj.created_at<=starts-interval '60 minutes' and j.created_at<=starts-interval '60 minutes' and j.sent_at>=s.verified_at and j.sent_at<=least(s.expires_at,s.lease_until+interval '90 seconds'));
 -- tighter operational deadline gives time to verify the reminder, rotate STOP and clean up before H-31.
 stamp:=private.rm015_now();
 perform lf_mail_qa_operator.must(stamp>=starts-interval '60 minutes' and stamp<=starts-interval '45 minutes' and expiry>=stamp+interval '2 minutes' and expiry<=least(stamp+interval '20 minutes',starts-interval '40 minutes'));
 update private.rm015_mail_qa_scope set scope_id=new_scope,job_id=reminder,event='reminder',armed_at=stamp,expires_at=expiry,phase='ARMED',lease=null,lease_until=null,verified_at=null where singleton and scope_id=previous_scope and job_id=confirmation and phase='SENT' and lease=confirmation_lease;
 get diagnostics n=row_count;perform lf_mail_qa_operator.must(n=1);
 select coalesce(jsonb_agg(to_jsonb(m) order by version,id),'[]') into after_rows from private.rm015_mail m where restaurant_id=tenant and request_id=req_id;
 perform lf_mail_qa_operator.must(after_rows=before_rows);
 perform lf_mail_qa_operator.close_context(jsonb_build_array(new_scope,tenant,req_id,reminder,ver,starts,'reminder','ARMED'));
 return jsonb_build_object('phase','ARMED','event','reminder','queueUnchanged',true,'confirmationPreserved',true);
end$$;

create function lf_mail_qa_operator.cleanup(
 active_scope uuid, tenant uuid, req_id uuid, res_id uuid, confirmation uuid, confirmation_lease uuid, reminder uuid, reminder_lease uuid, obsolete uuid, operation uuid,
 ver int, obsolete_ver int, starts timestamptz, email text, token_hash text, slug text
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare s private.rm015_mail_qa_scope; r private.rm015_requests; b public.reservations; oldj private.rm015_mail; c private.rm015_mail; j private.rm015_mail; n int; payload jsonb;
 prior_rows jsonb; after_prior jsonb; foreign_before text; foreign_after text; added_ids uuid[]; added_versions integer[]; cancelled jsonb;
begin
 perform lf_mail_qa_operator.bound(tenant);
 perform lf_mail_qa_operator.must(active_scope is not null and req_id is not null and res_id is not null and confirmation_lease is not null and reminder_lease is not null and operation is not null and
  (select count(distinct k)=3 from unnest(array[confirmation,reminder,obsolete]) k) and ver between 2 and 2147483645 and obsolete_ver between 1 and ver-1 and starts is not null and email=btrim(email) and length(email) between 3 and 320 and token_hash~'^[a-f0-9]{64}$' and length(slug)>0);
 select * into strict s from private.rm015_mail_qa_scope where singleton for update;
 perform lf_mail_qa_operator.must(s.scope_id=active_scope and s.restaurant_id=tenant and s.request_id=req_id and s.reservation_id=res_id and s.job_id=reminder and s.version=ver and s.event='reminder' and s.phase='SENT' and s.lease=reminder_lease and s.verified_at is not null and s.lease_until is not null and s.verified_at<=s.lease_until and s.lease_until<=s.expires_at and s.starts_at=starts and s.recipient=email);
 perform lf_mail_qa_operator.open_context(tenant,'cleanup');
 perform private.rm015_scope(tenant);
 perform lf_mail_qa_operator.must(not exists(select 1 from private.rm015_mail where state='sending'));
 select * into strict r from private.rm015_requests where restaurant_id=tenant and id=req_id and reservation_id=res_id for update;
 perform lf_mail_qa_operator.must(r.version=ver and r.state='confirmed' and r.starts_at=starts and r.contact->>'email'=email and r.contact->>'guestType'='external' and r.token_hash=token_hash and r.token_expires_at>private.rm015_now());
 select * into strict b from public.reservations where restaurant_id=tenant and id=res_id for update;
 perform lf_mail_qa_operator.must(b.status in ('reserved','confirmed') and b.source_channel='web' and b.starts_at=starts and b.hotel_room is null and b.starts_at>private.rm015_now() and b.party_size=(r.draft->>'party')::integer);
 perform lf_mail_qa_operator.must((select count(*)=1 from private.rm015_requests where restaurant_id=tenant) and (select count(*)=1 from public.reservations where restaurant_id=tenant)
  and (select count(*)=1 from private.rm015_settings c0 where c0.restaurant_id=tenant and c0.slug=cleanup.slug and c0.cancellation_minutes=0)
  and not exists(select 1 from public.table_holds where restaurant_id=tenant and web_request_id is distinct from req_id)
  and not exists(select 1 from private.rm015_operations o where o.restaurant_id=tenant and o.request_id=req_id and o.operation_id=operation)
  and not exists(select 1 from private.rm015_mail where restaurant_id=tenant and request_id is distinct from req_id)
  and not exists(select 1 from private.booking_drafts_v3 where restaurant_id=tenant));
 perform id from private.rm015_mail where restaurant_id=tenant and request_id=req_id order by id for update;
 select coalesce(jsonb_agg(to_jsonb(m) order by id),'[]') into prior_rows from private.rm015_mail m where restaurant_id=tenant and request_id=req_id;
 perform lf_mail_qa_operator.must(jsonb_array_length(prior_rows)=3);
 select * into strict oldj from private.rm015_mail where restaurant_id=tenant and request_id=req_id and id=obsolete;
 select * into strict c from private.rm015_mail where restaurant_id=tenant and request_id=req_id and id=confirmation;
 select * into strict j from private.rm015_mail where restaurant_id=tenant and request_id=req_id and id=reminder;
 perform lf_mail_qa_operator.must(oldj.version=obsolete_ver and c.version=ver and j.version=ver and oldj.event='confirmed' and c.event='confirmed' and j.event='reminder' and oldj.state='superseded' and c.state='sent' and j.state='sent' and oldj.attempts=0 and c.attempts=1 and j.attempts=1 and
  oldj.lease is null and oldj.lease_until is null and oldj.sent_at is null and oldj.provider_id is null and oldj.remind_for is null and
  c.lease=confirmation_lease and c.lease_until is null and c.sent_at is not null and c.provider_id=lf_mail_qa_operator.receipt(confirmation) and c.remind_for is null and
  j.lease=reminder_lease and j.lease_until is null and j.sent_at is not null and j.provider_id=lf_mail_qa_operator.receipt(reminder) and j.remind_for=starts and
  j.sent_at>=s.verified_at and j.sent_at<=least(s.expires_at,s.lease_until+interval '90 seconds'));
 select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(coalesce(string_agg(pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(to_jsonb(m)::text,'UTF8')),'hex'),',' order by id),''),'UTF8')),'hex') into foreign_before from private.rm015_mail m where restaurant_id is distinct from tenant or request_id is distinct from req_id;
 perform lf_mail_qa_operator.must((select count(*)=0 from private.rm015_audit where restaurant_id=tenant and request_id=req_id and reservation_id=res_id and actor_type='public_api' and action in ('cancelled','cancel')) and private.rm015_now()<starts-interval '31 minutes');
 payload:=jsonb_build_object('restaurant',slug,'token_hash',token_hash,'operation',operation,'version',ver);
 update lf_mail_qa_operator.transaction_context set cancel_payload=payload,cancel_request=req_id,cancel_reservation=res_id
 where backend_pid=pg_backend_pid() and transaction_id=pg_current_xact_id_if_assigned() and principal=session_user and active;
 perform lf_mail_qa_operator.must(found);
 cancelled:=public.rm015_gateway_v1('cancel',payload);
 update lf_mail_qa_operator.transaction_context set cancel_payload=null,cancel_request=null,cancel_reservation=null
 where backend_pid=pg_backend_pid() and transaction_id=pg_current_xact_id_if_assigned() and principal=session_user and active;
 perform lf_mail_qa_operator.must(cancelled->'data'->>'state'='cancelled');
 perform private.rm015_scope(tenant);
 perform lf_mail_qa_operator.must((select state='cancelled' and version=ver+2 from private.rm015_requests where restaurant_id=tenant and id=req_id and reservation_id=res_id) and (select status='cancelled' from public.reservations where restaurant_id=tenant and id=res_id)
  and not exists(select 1 from public.table_holds where restaurant_id=tenant and web_request_id=req_id)
  and exists(select 1 from private.rm015_operations where restaurant_id=tenant and request_id=req_id and operation_id=operation and action='cancel')
  and (select count(*)=1 from private.rm015_audit where restaurant_id=tenant and request_id=req_id and reservation_id=res_id and actor_type='public_api' and action='cancelled')
  and (select count(*)=1 from private.rm015_audit where restaurant_id=tenant and request_id=req_id and reservation_id=res_id and actor_type='public_api' and action='cancel'));
 perform id from private.rm015_mail where restaurant_id=tenant and request_id=req_id order by id for update;
 perform lf_mail_qa_operator.must((select count(*)=5 from private.rm015_mail where restaurant_id=tenant and request_id=req_id));
 select coalesce(jsonb_agg(to_jsonb(m) order by id),'[]') into after_prior from private.rm015_mail m where restaurant_id=tenant and request_id=req_id and id=any(array[obsolete,confirmation,reminder]);
 perform lf_mail_qa_operator.must(after_prior=prior_rows);
 select array_agg(id order by id),array_agg(version order by version) into added_ids,added_versions from private.rm015_mail where restaurant_id=tenant and request_id=req_id and id<>all(array[obsolete,confirmation,reminder]);
 perform lf_mail_qa_operator.must(cardinality(added_ids)=2 and added_versions=array[ver+1,ver+2]);
 perform lf_mail_qa_operator.must((select count(*)=2 from private.rm015_mail where restaurant_id=tenant and request_id=req_id and id=any(added_ids) and event='cancelled' and version=any(array[ver+1,ver+2]) and state='queued' and attempts=0 and lease is null and lease_until is null and sent_at is null and provider_id is null and remind_for is null));
 update private.rm015_mail set state='superseded' where restaurant_id=tenant and request_id=req_id and id=any(added_ids) and event='cancelled' and version=any(array[ver+1,ver+2]) and state='queued' and attempts=0 and lease is null and lease_until is null and sent_at is null and provider_id is null and remind_for is null;
 get diagnostics n=row_count;perform lf_mail_qa_operator.must(n=2);
 select coalesce(jsonb_agg(to_jsonb(m) order by id),'[]') into after_prior from private.rm015_mail m where restaurant_id=tenant and request_id=req_id and id=any(array[obsolete,confirmation,reminder]);
 perform lf_mail_qa_operator.must(after_prior=prior_rows and (select count(*)=5 from private.rm015_mail where restaurant_id=tenant and request_id=req_id) and (select count(*)=2 from private.rm015_mail where restaurant_id=tenant and request_id=req_id and id=any(added_ids) and event='cancelled' and state='superseded' and attempts=0 and lease is null and lease_until is null and sent_at is null and provider_id is null and remind_for is null));
 select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(coalesce(string_agg(pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(to_jsonb(m)::text,'UTF8')),'hex'),',' order by id),''),'UTF8')),'hex') into foreign_after from private.rm015_mail m where restaurant_id is distinct from tenant or request_id is distinct from req_id;
 perform lf_mail_qa_operator.must(foreign_after=foreign_before and coalesce((private.rm015_slot(tenant,(r.draft->>'date')::date,r.draft->>'service',(r.draft->>'time')::time,(r.draft->>'party')::integer,null)->>'available')::boolean,false));
 update private.rm015_mail_qa_scope set phase='OFF' where singleton and scope_id=active_scope and phase='SENT' and job_id=reminder and lease=reminder_lease;
 get diagnostics n=row_count;perform lf_mail_qa_operator.must(n=1);
 perform lf_mail_qa_operator.close_context(jsonb_build_array(active_scope,tenant,req_id,reminder,ver,starts,'reminder','OFF'));
 return jsonb_build_object('state','OFF','reservationCancelled',true,'capacityAvailable',true,'cancellationJobsSuppressed',2,'priorJobsUnchanged',true,'outsideQueueUnchanged',true);
end$$;

-- Recheck inside SAME transaction after signed STOP beforeCommit. No mutation; no lock release.
create function lf_mail_qa_operator.seal(active_scope uuid,tenant uuid,req_id uuid,job_id uuid,ver int,starts timestamptz,mail_event text,target_phase text) returns boolean language plpgsql volatile security definer set search_path='' as $$
declare s private.rm015_mail_qa_scope; stamp timestamptz;
begin
 perform lf_mail_qa_operator.bound(tenant);
 select * into strict s from private.rm015_mail_qa_scope where singleton for update;
 perform lf_mail_qa_operator.must(exists(
  select from lf_mail_qa_operator.transaction_context c where c.backend_pid=pg_backend_pid()
   and c.transaction_id=pg_current_xact_id_if_assigned() and c.principal=session_user and not c.active
   and c.seal_tuple=jsonb_build_array(active_scope,seal.tenant,req_id,job_id,ver,starts,mail_event,target_phase)));
 perform lf_mail_qa_operator.must(s.scope_id=active_scope and s.restaurant_id=tenant and s.request_id=req_id and s.job_id=seal.job_id and s.version=ver and s.starts_at=starts and s.event=mail_event and s.phase=target_phase);
 stamp:=private.rm015_now();
 perform lf_mail_qa_operator.must((target_phase='ARMED' and s.lease is null and stamp>=s.armed_at and stamp<s.expires_at and ((mail_event='confirmed' and stamp<starts-interval '60 minutes') or (mail_event='reminder' and stamp<=starts-interval '45 minutes'))) or
  (target_phase='OFF' and mail_event='reminder' and s.lease is not null and stamp<starts-interval '31 minutes'));
 perform lf_mail_qa_operator.close_context();
 return true;
end$$;

-- Explicit ACLs: helper calls by writer only, private schema excludes all app DB roles except service_role's static entry points.
revoke all on all functions in schema lf_mail_qa_operator from public,anon,authenticated,service_role;
grant execute on function lf_mail_qa_operator.arm_confirmation(uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,integer,timestamptz,text,timestamptz),
 lf_mail_qa_operator.rotate_reminder(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,integer,timestamptz,timestamptz,text,timestamptz),
 lf_mail_qa_operator.cleanup(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,integer,timestamptz,text,text,text),
 lf_mail_qa_operator.seal(uuid,uuid,uuid,uuid,integer,timestamptz,text,text) to lfqa_operator;
-- Fail closed if unexpected default ACLs gave a third party access at creation.
do $$declare writer oid:='rm015_public_writer'::regrole; svc oid:='lfqa_operator'::regrole;begin
 if exists(select 1 from pg_catalog.pg_namespace n cross join lateral pg_catalog.aclexplode(coalesce(n.nspacl,pg_catalog.acldefault('n',n.nspowner))) a where n.nspname='lf_mail_qa_operator' and (a.grantee not in (writer,svc) or (a.grantee=svc and (a.privilege_type<>'USAGE' or a.is_grantable)))) or
  exists(select 1 from pg_catalog.pg_class c cross join lateral pg_catalog.aclexplode(coalesce(c.relacl,pg_catalog.acldefault('r',c.relowner))) a where c.oid='lf_mail_qa_operator.binding'::regclass and a.grantee<>writer) or
  exists(select 1 from pg_catalog.pg_proc p cross join lateral pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a where p.pronamespace='lf_mail_qa_operator'::regnamespace and (a.grantee not in (writer,svc) or (a.grantee=svc and (a.privilege_type<>'EXECUTE' or a.is_grantable or p.proname not in ('arm_confirmation','rotate_reminder','cleanup','seal'))))) or
  not exists(select 1 from pg_catalog.pg_namespace where nspname='lf_mail_qa_operator' and nspowner=writer) or
  not exists(select 1 from pg_catalog.pg_class where oid='lf_mail_qa_operator.binding'::regclass and relowner=writer and relrowsecurity and relforcerowsecurity) or
  (select count(*)=7 and bool_and(proowner=writer) from pg_catalog.pg_proc where pronamespace='lf_mail_qa_operator'::regnamespace) is distinct from true then
  raise exception 'Unexpected operator privileges or object inventory';end if;
end$$;
reset role;
