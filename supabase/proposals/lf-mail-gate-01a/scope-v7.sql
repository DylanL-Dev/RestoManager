-- Local-only component of install.sql, with the global lock already held.
do $$begin
 if (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.rm015_mail_v1(text,jsonb)'))
    is distinct from '3f6fbda2aff45a3f8573db755c377b0a' then raise exception 'Unexpected v2 baseline';end if;
 -- Fail closed on catalog drift. No extension, schema or role privilege is broadened.
 if not has_schema_privilege('rm015_public_writer','pg_catalog','USAGE') or
   coalesce(has_function_privilege('rm015_public_writer',to_regprocedure('pg_catalog.sha256(bytea)'),'EXECUTE'),false) is not true or
   coalesce(has_function_privilege('rm015_public_writer',to_regprocedure('pg_catalog.convert_to(text,name)'),'EXECUTE'),false) is not true or
   coalesce(has_function_privilege('rm015_public_writer',to_regprocedure('pg_catalog.encode(bytea,text)'),'EXECUTE'),false) is not true then
  raise exception 'Review qualified catalog receipt functions';end if;
 if not has_schema_privilege('rm015_public_writer','public','USAGE') or not has_schema_privilege('rm015_public_writer','private','USAGE') or
   not has_table_privilege('rm015_public_writer','private.rm015_requests','SELECT') or not has_table_privilege('rm015_public_writer','private.rm015_requests','UPDATE') or
   not has_table_privilege('rm015_public_writer','public.reservations','SELECT') or not has_table_privilege('rm015_public_writer','public.reservations','UPDATE') or
   not has_table_privilege('rm015_public_writer','private.rm015_mail','SELECT') or not has_table_privilege('rm015_public_writer','private.rm015_mail','UPDATE') or
   not has_table_privilege('rm015_public_writer','private.rm015_mail','INSERT') or
   (select rolbypassrls or rolsuper from pg_roles where rolname='rm015_public_writer') is distinct from false or
   pg_has_role('rm015_public_writer','postgres','USAGE') or pg_has_role('rm015_public_writer','postgres','SET') or
   pg_has_role('rm015_public_writer','resto_service_writer','USAGE') or
   (select md5(prosrc) from pg_proc where oid=to_regprocedure('private.staff_restaurant()')) is distinct from '22ab90f871ae03d27a414d87444498a4' or
   not has_function_privilege('rm015_public_writer','private.rm015_scope(uuid)','EXECUTE') or
   (select md5(prosrc) from pg_proc where oid=to_regprocedure('private.rm015_scope(uuid)')) is distinct from 'ec8bf54abcad6efdee6c8e1c57fc6c3a' then
  raise exception 'Review writer/tenant-lock prerequisites';end if;
 if not pg_has_role(current_user,'rm015_public_writer','SET') then raise exception 'SET ROLE required';end if;
 perform set_config('lf_mail_scope.installer',current_user,true);
end$$;
-- Capture and restore temporary grants, as exact #452 v2 migration does.
do $$declare s text; added text:='';begin
 foreach s in array array['private','public'] loop
 if not exists(select 1 from pg_namespace n,aclexplode(n.nspacl) a where n.nspname=s and a.grantee='rm015_public_writer'::regrole and a.privilege_type='CREATE') then
 execute format('grant create on schema %I to rm015_public_writer',s); added:=added||s||',';end if;
 end loop; perform set_config('lf_mail_scope.create_added',added,true);
end$$;
set local role rm015_public_writer;
create table private.rm015_mail_qa_scope(
 singleton boolean primary key default true check(singleton),
 scope_id uuid not null unique, restaurant_id uuid not null, request_id uuid not null,
 job_id uuid not null unique, reservation_id uuid not null, version integer not null check(version>=0),
 event text not null check(event in ('confirmed','reminder')), starts_at timestamptz not null,
 recipient text not null check(length(recipient) between 3 and 320 and recipient=btrim(recipient)),
 armed_at timestamptz not null, expires_at timestamptz not null,
 check(expires_at>armed_at and expires_at<=armed_at+interval '20 minutes' and expires_at<=starts_at),
 phase text not null check(phase in ('ARMED','CLAIMED','VERIFIED','SENT','FAILED','UNCERTAIN','OFF')),
 lease uuid, verified_at timestamptz, lease_until timestamptz,
 check((lease is null)=(lease_until is null))
);
alter table private.rm015_mail_qa_scope enable row level security;
alter table private.rm015_mail_qa_scope force row level security;
create policy scope_writer_only on private.rm015_mail_qa_scope to rm015_public_writer using(true) with check(true);
revoke all on private.rm015_mail_qa_scope from public,anon,authenticated,service_role;
-- OFF sentinel inserted before installation transaction commits; must never permit claim.
with t as (select clock_timestamp() as stamp)
insert into private.rm015_mail_qa_scope(singleton,scope_id,restaurant_id,request_id,job_id,reservation_id,version,event,starts_at,recipient,armed_at,expires_at,phase)
select true,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),0,'confirmed',stamp+interval '1 day','off@example.test',stamp,stamp+interval '1 minute','OFF' from t;
do $$begin
 if (select count(*) from private.rm015_mail_qa_scope where singleton and phase='OFF' and lease is null and lease_until is null and verified_at is null)<>1 then raise exception 'Missing persistent OFF fence';end if;
end$$;

create or replace function public.rm015_mail_v1(p_action text,p_payload jsonb default '{}') returns jsonb language plpgsql security definer set search_path='' as $$
declare j private.rm015_mail;r private.rm015_requests;c private.rm015_settings;claimed uuid;result jsonb:='[]';v jsonb;added integer;total integer:=0;stamp timestamptz:=private.rm015_now();
begin
 if current_setting('role',true) is distinct from 'service_role' or (coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),(nullif(current_setting('request.jwt.claims',true),'')::jsonb ->> 'sub'))::uuid) is not null or p_action not in ('claim','ack','fail','remind','verify','protocol') then raise exception 'Accès refusé' using errcode='42501';end if;
 if p_action='protocol' then return jsonb_build_object('version',2);end if;
 -- LF-MAIL-QA-SCOPE-04: global maintenance fence. A persistent row, including OFF/expired, blocks all normal worker actions.
 perform pg_advisory_xact_lock_shared(15015,45103);
 if exists(select 1 from private.rm015_mail_qa_scope) then raise exception 'QA_MAINTENANCE' using errcode='55000';end if;
 if p_action='remind' then
  -- Repérage sans verrou, puis relecture sous le verrou du restaurant concerné, toujours dans le même ordre.
  for c in select * from private.rm015_settings order by restaurant_id loop
   perform set_config('rm015.restaurant',c.restaurant_id::text,true);
   if not exists(select 1 from private.rm015_reminder_due(c.restaurant_id,stamp)) then continue;end if;
   perform private.rm015_scope(c.restaurant_id);
   insert into private.rm015_mail(restaurant_id,request_id,version,event,remind_for,next_at,created_at)
    select c.restaurant_id,due.request_id,due.version,'reminder',due.starts_at,stamp,stamp from private.rm015_reminder_due(c.restaurant_id,stamp) due on conflict do nothing;
   get diagnostics added=row_count;total:=total+added;
  end loop;
  return jsonb_build_object('queued',total);
 end if;
 if p_action='claim' then
  -- Un rappel n'est servi que si l'appelant l'a explicitement activé. Sinon il reste en file, puis expire à 30 minutes.
  for j in select * from private.rm015_mail where ((state='queued' and next_at<=stamp) or (state='sending' and lease_until<stamp)) and (event<>'reminder' or p_payload->'reminders'='true'::jsonb) order by restaurant_id,created_at,id limit 5 loop
   perform private.rm015_scope(j.restaurant_id);perform private.rm015_expire(j.restaurant_id);
   if j.created_at<stamp-interval '23 hours' then update private.rm015_mail set state='uncertain' where id=j.id and state in ('sending','queued');continue;end if;
   if exists(select 1 from private.rm015_mail newer where newer.request_id=j.request_id and newer.version>j.version and newer.event<>'reminder' and newer.state<>'superseded')
    or (j.event='reminder' and not private.rm015_reminder_live(j,stamp)) then update private.rm015_mail set state='superseded' where id=j.id and state in ('queued','sending');continue;end if;
   claimed:=gen_random_uuid();
   update private.rm015_mail set state='sending',lease=claimed,lease_until=stamp+interval '90 seconds',attempts=attempts+1 where id=j.id and ((state='queued' and next_at<=stamp) or (state='sending' and lease_until<stamp));
   if not found then continue;end if;
   select * into strict r from private.rm015_requests where id=j.request_id;select * into strict c from private.rm015_settings where restaurant_id=j.restaurant_id;
   v:=private.rm015_view(r.id)->'data';
  -- Liste fermée : ni note, ni allergie, ni chambre, ni téléphone du client ne quittent la base.
  result:=result||jsonb_build_array(jsonb_build_object('id',j.id,'lease',claimed,'event',j.event,'email',r.contact->>'email','tokenCipher',r.token_cipher,'restaurant',c.slug,'restaurantName',coalesce(nullif(c.public_profile->>'name',''),(select name from public.restaurants where id=c.restaurant_id)),'restaurantProfile',jsonb_build_object('address',c.public_profile->'address','phone',c.public_profile->'phone'),'firstName',r.contact->>'firstName','record',jsonb_build_object('state',v->'state','reference',v->'reference','deadline',v->'deadline','tokenExpiresAt',v->'tokenExpiresAt','canModify',v->'canModify','canCancel',v->'canCancel',
    'draft',jsonb_build_object('party',v->'draft'->'party','date',v->'draft'->'date','time',v->'draft'->'time'),
    'booking',case when jsonb_typeof(v->'booking')='object' then jsonb_build_object('party',v->'booking'->'party','date',v->'booking'->'date','time',v->'booking'->'time') end)));
  end loop;return result;
 end if;
 select * into j from private.rm015_mail where id=(p_payload->>'id')::uuid;
 if not found then return jsonb_build_object('accepted',false);end if;perform private.rm015_scope(j.restaurant_id);
 if p_action='verify' then
  if j.lease is distinct from (p_payload->>'lease')::uuid or j.state<>'sending' or j.lease_until<=stamp then return jsonb_build_object('accepted',false);end if;
  if exists(select 1 from private.rm015_mail newer where newer.request_id=j.request_id and newer.version>j.version and newer.event<>'reminder' and newer.state<>'superseded') or (j.event='reminder' and not private.rm015_reminder_live(j,stamp)) then
   update private.rm015_mail set state='superseded',lease_until=null where id=j.id and state='sending';return jsonb_build_object('accepted',false);
  end if;
  return jsonb_build_object('accepted',true);
 end if;
 if p_action='ack' then
  update private.rm015_mail set state='sent',sent_at=stamp,provider_id=left(p_payload->>'providerId',200),lease_until=null where id=j.id and lease=(p_payload->>'lease')::uuid and state='sending';
 else
  update private.rm015_mail set state=case when (p_payload->>'terminal')::boolean then 'failed' when attempts>=8 then 'uncertain' else 'queued' end,next_at=stamp+make_interval(secs=>least(3600,30*(2^least(attempts,7))::integer)),lease_until=null where id=j.id and lease=(p_payload->>'lease')::uuid and state='sending';
  if found then perform private.rm015_audit_event(j.request_id,'email_failure',null,null);end if;
 end if;
 return jsonb_build_object('accepted',found);
end $$;

create function private.lf452_worker_action(p_action text,p_payload jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare q private.rm015_mail_qa_scope;j private.rm015_mail;r private.rm015_requests;c private.rm015_settings;
 b public.reservations; stamp timestamptz; claimed uuid; v jsonb; receipt text; next_phase text; claim_deadline timestamptz; inserted_count integer:=0;
begin
 if p_action='protocol' then return jsonb_build_object('version',1);end if;
 perform pg_advisory_xact_lock_shared(15015,45103);
 select * into q from private.rm015_mail_qa_scope where singleton for update;
 if not found or q.version=0 or q.scope_id is distinct from (p_payload->>'scope')::uuid
   or not exists(select from lf_mail_qa_operator.binding where singleton and tenant=q.restaurant_id) then
  return case when p_action='claim' then '[]'::jsonb else jsonb_build_object('accepted',false,'phase','UNKNOWN') end;end if;
 -- Caller and operator must pin the same immutable tuple before any queue or fixture mutation.
 if p_action='claim' then
  if jsonb_typeof(p_payload) is distinct from 'object' or
     (p_payload - array['scope','id','tenantId','requestId','reservationId','version','event','startsAt','expiresAt','email']) <> '{}'::jsonb or
     not (p_payload ?& array['scope','id','tenantId','requestId','reservationId','version','event','startsAt','expiresAt','email']) or
     jsonb_typeof(p_payload->'scope') is distinct from 'string' or
     jsonb_typeof(p_payload->'id') is distinct from 'string' or
     jsonb_typeof(p_payload->'tenantId') is distinct from 'string' or
     jsonb_typeof(p_payload->'requestId') is distinct from 'string' or
     jsonb_typeof(p_payload->'reservationId') is distinct from 'string' or
     jsonb_typeof(p_payload->'version') is distinct from 'number' or
     jsonb_typeof(p_payload->'event') is distinct from 'string' or
     jsonb_typeof(p_payload->'startsAt') is distinct from 'string' or
     jsonb_typeof(p_payload->'expiresAt') is distinct from 'string' or
     jsonb_typeof(p_payload->'email') is distinct from 'string' then return '[]'::jsonb;end if;
  if p_payload->>'startsAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$' or
     p_payload->>'expiresAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$' then return '[]'::jsonb;end if;
  -- Malformed UUID/time or out-of-range numeric fails the entire transaction closed.
  if (p_payload->>'scope')::uuid is distinct from q.scope_id or
     (p_payload->>'id')::uuid is distinct from q.job_id or
     (p_payload->>'tenantId')::uuid is distinct from q.restaurant_id or
     (p_payload->>'requestId')::uuid is distinct from q.request_id or
     (p_payload->>'reservationId')::uuid is distinct from q.reservation_id or
     (p_payload->'version') is distinct from to_jsonb(q.version) or
     p_payload->>'event' is distinct from q.event or
     (p_payload->>'startsAt')::timestamptz is distinct from q.starts_at or
     (p_payload->>'expiresAt')::timestamptz is distinct from q.expires_at or
     p_payload->>'email' is distinct from q.recipient then return '[]'::jsonb;end if;
 end if;
 -- Lock order global shared > singleton > tenant > exact request > exact reservation > exact queue.
 -- No normal producers may run while QA scope exists. Check writer privileges and real ordering in isolated PG before use.
 perform lf_mail_qa_operator.open_context(q.restaurant_id,'worker');
 perform private.rm015_scope(q.restaurant_id);
 if p_action in ('claim','verify') then
  select * into r from private.rm015_requests where id=q.request_id and restaurant_id=q.restaurant_id for update;
  select * into b from public.reservations where id=q.reservation_id and restaurant_id=q.restaurant_id for update;
 end if;
 select * into j from private.rm015_mail where id=q.job_id and restaurant_id=q.restaurant_id and request_id=q.request_id and version=q.version and event=q.event for update;
 -- Time is sampled only after all blocking locks acquired. The clock actually progresses in DEV.
 stamp:=private.rm015_now();
 receipt:='o2s-'||pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to('rm015-'||q.job_id::text,'UTF8')),'hex');
 if p_action in ('ack','terminal','verify') and ((p_payload->>'id')::uuid is distinct from q.job_id or (p_payload->>'lease')::uuid is distinct from q.lease
  or q.lease is null or j.id is null or j.lease is distinct from q.lease) then return jsonb_build_object('accepted',false,'phase','UNKNOWN');end if;
 -- ACK must never require the booking to remain live after a send. Exact lease + verified phase only.
 if p_action in ('ack','terminal') and q.phase='SENT' then
  if j.state='sent' and j.provider_id=receipt and (p_action='terminal' or p_payload->>'providerId'=receipt) then
   return jsonb_build_object('accepted',true,'phase','SENT','providerId',receipt);end if;
  return jsonb_build_object('accepted',false,'phase','UNKNOWN');
 end if;
 if p_action='ack' then
  if q.phase<>'VERIFIED' or j.state<>'sending' or stamp>least(q.expires_at,q.lease_until+interval '90 seconds') or
   p_payload->>'providerId' is distinct from receipt then return jsonb_build_object('accepted',false,'phase',q.phase);end if;
  update private.rm015_mail set state='sent',sent_at=stamp,provider_id=receipt,lease_until=null where id=q.job_id and lease=q.lease and state='sending';
  if not found then return jsonb_build_object('accepted',false,'phase','UNKNOWN');end if;
  update private.rm015_mail_qa_scope set phase='SENT' where singleton;
  return jsonb_build_object('accepted',true,'phase','SENT','providerId',receipt);
 end if;
 if p_action='terminal' then
  if q.phase in ('FAILED','UNCERTAIN') and ((q.phase='FAILED' and j.state='failed') or (q.phase='UNCERTAIN' and j.state='uncertain')) then
   return jsonb_build_object('accepted',true,'phase',q.phase);end if;
  if q.phase not in ('CLAIMED','VERIFIED') or j.state<>'sending' or stamp>least(q.expires_at,q.lease_until+interval '90 seconds') or
   p_payload->>'state' is null or p_payload->>'state' not in ('failed','uncertain') then return jsonb_build_object('accepted',false,'phase',q.phase);end if;
  -- Once verify has succeeded, no error is definitively before transport. Always uncertain.
  next_phase:=case when q.phase='VERIFIED' or p_payload->>'state'='uncertain' then 'UNCERTAIN' else 'FAILED' end;
  update private.rm015_mail set state=lower(next_phase),lease_until=null where id=q.job_id and lease=q.lease and state='sending';
  if not found then return jsonb_build_object('accepted',false,'phase','UNKNOWN');end if;
  update private.rm015_mail_qa_scope set phase=next_phase where singleton;
  return jsonb_build_object('accepted',true,'phase',next_phase);
 end if;
 if stamp<q.armed_at or stamp>=q.expires_at or (q.phase in ('CLAIMED','VERIFIED') and stamp>=q.lease_until) then
  -- No retry/reclaim; keep scope present and require operator reconcile.
  if q.phase in ('CLAIMED','VERIFIED') and j.state='sending' and j.lease=q.lease then
   update private.rm015_mail set state='uncertain',lease_until=null where id=q.job_id and lease=q.lease and state='sending';
   update private.rm015_mail_qa_scope set phase='UNCERTAIN' where singleton; q.phase:='UNCERTAIN';
  end if;
  return case when p_action='claim' then '[]'::jsonb else jsonb_build_object('accepted',false,'phase',q.phase) end;
 end if;
 if (p_action='claim' and q.phase<>'ARMED') or (p_action='verify' and q.phase<>'CLAIMED') then
  return case when p_action='claim' then '[]'::jsonb else jsonb_build_object('accepted',false,'phase',q.phase) end;end if;
 if r.id is null or r.reservation_id is distinct from q.reservation_id or r.version is distinct from q.version or r.state<>'confirmed' or
 b.id is null or b.starts_at is distinct from q.starts_at or b.status not in ('reserved','confirmed') or r.contact->>'email' is distinct from q.recipient or
 (q.event='confirmed' and stamp>=q.starts_at) or
 (q.event='reminder' and (stamp not between q.starts_at-interval '60 minutes' and q.starts_at-interval '30 minutes' or
   exists(select 1 from private.rm015_mail recent where recent.request_id=q.request_id and recent.restaurant_id=q.restaurant_id and recent.event<>'reminder' and recent.created_at>q.starts_at-interval '60 minutes'))) or
 exists(select 1 from private.rm015_mail newer where newer.request_id=q.request_id and newer.version>q.version and newer.event<>'reminder' and newer.state<>'superseded') then
  if p_action='verify' and j.state='sending' and j.lease=q.lease then
   update private.rm015_mail set state='superseded',lease_until=null where id=q.job_id and lease=q.lease and state='sending';
   update private.rm015_mail_qa_scope set phase='FAILED' where singleton; q.phase:='FAILED';
  end if;
  return case when p_action='claim' then '[]'::jsonb else jsonb_build_object('accepted',false,'phase',q.phase) end;end if;
 if p_action='claim' then
  -- A nested transaction rolls back a freshly inserted reminder if the final guard refuses it.
  begin
  if q.event='reminder' and j.id is null then
   -- exact preallocated ID, no fallback on conflicting unique request/start or ID
   if exists(select 1 from private.rm015_mail done where done.request_id=q.request_id and done.event='reminder' and done.remind_for=q.starts_at) or
      exists(select 1 from private.rm015_mail recent where recent.request_id=q.request_id and recent.event<>'reminder' and recent.created_at>q.starts_at-interval '60 minutes') then return '[]'::jsonb;end if;
   stamp:=private.rm015_now();
   if stamp>=q.expires_at or stamp<q.armed_at or stamp not between q.starts_at-interval '60 minutes' and q.starts_at-interval '30 minutes' then return '[]'::jsonb;end if;
   insert into private.rm015_mail(id,restaurant_id,request_id,version,event,remind_for,next_at,created_at)
    values(q.job_id,q.restaurant_id,q.request_id,q.version,'reminder',q.starts_at,stamp,stamp) on conflict do nothing;
   get diagnostics inserted_count=row_count;
   if inserted_count<>1 then return '[]'::jsonb;end if;
   select * into j from private.rm015_mail where id=q.job_id and restaurant_id=q.restaurant_id and request_id=q.request_id and version=q.version and event=q.event for update;
  end if;
  select * into strict c from private.rm015_settings where restaurant_id=q.restaurant_id;
  v:=private.rm015_view(r.id)->'data';
  -- Re-sample after possible conflict wait, view and settings reads; no claim at a crossed deadline.
  stamp:=private.rm015_now();
  if stamp<q.armed_at or stamp>=q.expires_at or (q.event='confirmed' and stamp>=q.starts_at) or
     (q.event='reminder' and stamp not between q.starts_at-interval '60 minutes' and q.starts_at-interval '30 minutes') or
     j.id is null or j.state<>'queued' or j.attempts<>0 or j.next_at>stamp or j.created_at<stamp-interval '23 hours' or
     j.remind_for is distinct from (case when q.event='reminder' then q.starts_at else null::timestamptz end) or
     (q.event='reminder' and exists(select 1 from private.rm015_mail recent where recent.request_id=q.request_id and recent.restaurant_id=q.restaurant_id and recent.event<>'reminder' and recent.created_at>q.starts_at-interval '60 minutes')) then
    if inserted_count=1 then raise exception 'QA fresh reminder guard refused' using errcode='PQA01';end if;
    return '[]'::jsonb;end if;
  claimed:=gen_random_uuid();claim_deadline:=least(stamp+interval '90 seconds',q.expires_at);
  update private.rm015_mail set state='sending',lease=claimed,lease_until=claim_deadline,attempts=attempts+1 where id=q.job_id and state='queued' and attempts=0;
  if not found then
   if inserted_count=1 then raise exception 'QA fresh reminder claim refused' using errcode='PQA01';end if;
   return '[]'::jsonb;end if;
  update private.rm015_mail_qa_scope set phase='CLAIMED',lease=claimed,lease_until=claim_deadline where singleton;
  return jsonb_build_array(jsonb_build_object('id',j.id,'lease',claimed,'event',j.event,'email',r.contact->>'email','tokenCipher',r.token_cipher,'restaurant',c.slug,'restaurantName',coalesce(nullif(c.public_profile->>'name',''),(select name from public.restaurants where id=c.restaurant_id)),'restaurantProfile',jsonb_build_object('address',c.public_profile->'address','phone',c.public_profile->'phone'),'firstName',r.contact->>'firstName','record',jsonb_build_object('state',v->'state','reference',v->'reference','deadline',v->'deadline','tokenExpiresAt',v->'tokenExpiresAt','canModify',v->'canModify','canCancel',v->'canCancel',
    'draft',jsonb_build_object('party',v->'draft'->'party','date',v->'draft'->'date','time',v->'draft'->'time'),
    'booking',case when jsonb_typeof(v->'booking')='object' then jsonb_build_object('party',v->'booking'->'party','date',v->'booking'->'date','time',v->'booking'->'time') end))||jsonb_build_object('scope',q.scope_id,'tenantId',q.restaurant_id,'requestId',q.request_id,'reservationId',q.reservation_id,'version',q.version,'startsAt',q.starts_at,'expiresAt',q.expires_at,'leaseUntil',claim_deadline));
  exception when sqlstate 'PQA01' then return '[]'::jsonb;
  end;
 end if;
 -- verify once, exact scope and lease re-read, never allows second send. Last sample before status transition.
 stamp:=private.rm015_now();
 if stamp<q.armed_at or stamp>=q.expires_at or stamp>=q.lease_until or (q.event='confirmed' and stamp>=q.starts_at) or j.state<>'sending' or j.lease_until<=stamp or
 (q.event='reminder' and (stamp not between q.starts_at-interval '60 minutes' and q.starts_at-interval '30 minutes' or
   exists(select 1 from private.rm015_mail recent where recent.request_id=q.request_id and recent.restaurant_id=q.restaurant_id and recent.event<>'reminder' and recent.created_at>q.starts_at-interval '60 minutes'))) or
 j.remind_for is distinct from (case when q.event='reminder' then q.starts_at else null::timestamptz end) then return jsonb_build_object('accepted',false,'phase',q.phase);end if;
 update private.rm015_mail_qa_scope set phase='VERIFIED',verified_at=stamp where singleton;
 return jsonb_build_object('accepted',true,'phase','VERIFIED','leaseUntil',q.lease_until,'expiresAt',q.expires_at);
end$$;
revoke all on function private.lf452_worker_action(text,jsonb) from public,anon,authenticated,service_role;
create function public.rm015_mail_qa_v1(p_action text,p_payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare expected text[]; result jsonb;
begin
 if session_user<>'lfqa_worker' or current_setting('role',true) is distinct from 'none'
  or current_setting('transaction_isolation')<>'read committed'
  or nullif(current_setting('request.jwt.claim.sub',true),'') is not null
  or nullif(current_setting('request.jwt.claims',true),'') is not null
  or not exists(select from pg_roles where rolname=session_user and rolcanlogin
    and not(rolsuper or rolbypassrls or rolinherit or rolcreaterole or rolcreatedb or rolreplication))
  or exists(select from pg_auth_members where member=session_user::regrole)
  then raise exception 'QA worker authorization refused' using errcode='42501';end if;
 expected:=case p_action
  when 'protocol' then array[]::text[]
  when 'claim' then array['scope','id','tenantId','requestId','reservationId','version','event','startsAt','expiresAt','email']
  when 'verify' then array['scope','id','lease']
  when 'ack' then array['scope','id','lease','providerId']
  when 'terminal' then array['scope','id','lease','state']
 end;
 if expected is null or jsonb_typeof(p_payload) is distinct from 'object'
  or not(p_payload ?& expected) or p_payload-expected<>'{}'::jsonb
  or octet_length(p_payload::text)>4096
  then raise exception 'QA worker input refused' using errcode='42501';end if;
 result:=private.lf452_worker_action(p_action,p_payload);
 perform lf_mail_qa_operator.close_context();
 return result;
end$$;
revoke all on function public.rm015_mail_qa_v1(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.rm015_mail_qa_v1(text,jsonb) to lfqa_worker;
do $$begin perform set_config('role',current_setting('lf_mail_scope.installer'),true);end$$;
do $$declare s text;begin foreach s in array array['private','public'] loop
 if s=any(string_to_array(current_setting('lf_mail_scope.create_added'),',')) then execute format('revoke create on schema %I from rm015_public_writer',s);end if;
end loop;end$$;
