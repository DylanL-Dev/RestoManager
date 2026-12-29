-- DEV proposal. Apply after exterior-v1. No rollout, profile grant or fixture.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

do $preflight$
declare primitive oid := to_regprocedure('employee_isolation_private.lf366_walkin_manager_resolve(uuid,uuid,uuid,text)');
begin
 if current_user<>'postgres' or primitive is null
 or not exists(select from pg_proc where oid=primitive and proowner='postgres'::regrole and not prosecdef)
 or exists(select from unnest(array['anon','authenticated','service_role','resto_service_writer',
   'rm_employee_gateway_login','rm_employee_isolation_service']) r(role)
   where has_function_privilege(r.role,primitive,'EXECUTE'))
 or exists(select from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
   where p.oid=primitive and acl.grantee=0 and acl.privilege_type='EXECUTE') then
  raise exception 'LF366 Passage : primitive propriétaire privée requise';
 end if;
end $preflight$;

-- The audit survives the manager rollback. Reuse only the exact owner-only
-- table, with its journal intact. Never repair a drifted catalogue in place.
do $journal$
declare
 journal oid;
 relation pg_class;
 columns jsonb;
 constraints text[];
begin
 if to_regclass('employee_isolation_private.lf366_walkin_manager_audit') is null then
  create table employee_isolation_private.lf366_walkin_manager_audit (
   restaurant_id uuid not null,
   post_id uuid not null,
   command_id uuid not null,
   actor_id uuid not null,
   observed_phase text not null check (observed_phase in ('prepared','installed','cancelled')),
   recorded_at timestamptz not null,
   primary key (restaurant_id,command_id)
  );
  alter table employee_isolation_private.lf366_walkin_manager_audit enable row level security;
  revoke all on employee_isolation_private.lf366_walkin_manager_audit
   from public,anon,authenticated,service_role,resto_service_writer,rm_employee_gateway_login,rm_employee_isolation_service;
 end if;
 journal:=to_regclass('employee_isolation_private.lf366_walkin_manager_audit');
 if not exists(select from pg_class where oid=journal and relkind='r') then
  raise exception 'LF366 audit Responsable : table ordinaire requise';
 end if;
 lock table only employee_isolation_private.lf366_walkin_manager_audit in access exclusive mode;
 select * into relation from pg_class where oid=journal;
 if to_regclass('employee_isolation_private.lf366_walkin_manager_audit') is distinct from journal::regclass
  or relation.relowner is distinct from 'postgres'::regrole::oid or relation.relpersistence is distinct from 'p'
  or not relation.relrowsecurity or relation.relforcerowsecurity or relation.relispartition
  or exists(select from pg_inherits where inhrelid=journal or inhparent=journal)
  or exists(select from pg_policy where polrelid=journal)
  or exists(select from pg_trigger where tgrelid=journal)
  or exists(select from pg_rewrite where ev_class=journal)
  or array(select item::text from unnest(coalesce(relation.relacl,acldefault('r',relation.relowner))) item order by item::text)
     is distinct from array(select item::text from unnest(acldefault('r','postgres'::regrole::oid)) item order by item::text)
  or exists(select from pg_attribute where attrelid=journal and attnum>0 and attacl is not null) then
  raise exception 'LF366 audit Responsable : propriétaire, RLS ou ACL inattendus';
 end if;
 select jsonb_agg(jsonb_build_array(attname,atttypid::regtype::text,
   attnotnull and not attisdropped and not atthasdef and attidentity='' and attgenerated='' and atttypmod=-1
   and attcollation=case when atttypid='text'::regtype then 'pg_catalog."default"'::regcollation::oid else 0 end)
   order by attnum)
 into columns from pg_attribute where attrelid=journal and attnum>0;
 select array_agg(pg_get_constraintdef(oid,true) order by contype) into constraints
 from pg_constraint where conrelid=journal and convalidated and not condeferrable and conislocal;
 if columns is distinct from
  '[["restaurant_id","uuid",true],["post_id","uuid",true],["command_id","uuid",true],["actor_id","uuid",true],["observed_phase","text",true],["recorded_at","timestamp with time zone",true]]'::jsonb
  or constraints is distinct from array[
   'CHECK (observed_phase = ANY (ARRAY[''prepared''::text, ''installed''::text, ''cancelled''::text]))',
   'PRIMARY KEY (restaurant_id, command_id)']
  or (select count(*) from pg_constraint where conrelid=journal)<>2
  or (select count(*) from pg_index where indrelid=journal)<>1
  or not exists(select from pg_index where indrelid=journal and indisprimary and indisunique
   and indisvalid and indisready and indislive and indpred is null and indexprs is null) then
  raise exception 'LF366 audit Responsable : structure inattendue';
 end if;
end $journal$;
create index lf366_walkin_pending_for_manager
 on employee_isolation_private.lf366_walkin_attempts(restaurant_id,prepared_at,command_id) where acknowledged_at is null;

-- Shared by the two SECURITY DEFINER wrappers; no direct gateway execution.
-- The venue comes solely from the verified manager and is locked before the
-- live role, module and auth.session records are rechecked.
create function employee_isolation_private.lf366_walkin_manager_venue(p_actor uuid,p_auth_session uuid)
returns uuid language plpgsql volatile set search_path = '' as $venue$
declare venue uuid;
begin
 if p_actor is null or p_auth_session is null then return null; end if;
 venue:=employee_isolation_private.manager_venue(p_actor);
 if venue is null then return null; end if;
 perform pg_advisory_xact_lock(hashtextextended('restaurant-mutation-v1:'||venue::text,0));
 perform 1 from public.staff_profiles where user_id=p_actor and restaurant_id=venue and active and role='fb_admin' for share;
 if not found then return null; end if;
 perform 1 from employee_isolation_private.employee_module where restaurant_id=venue and enabled for share;
 if not found or employee_isolation_private.manager_venue(p_actor) is distinct from venue then return null; end if;
 perform 1 from auth.sessions where id=p_auth_session and user_id=p_actor
  and (not_after is null or not_after>clock_timestamp()) for share;
 if not found then return null; end if;
 return venue;
end $venue$;

-- Keep the receipt itself private. Check the complete binding, not just existence.
create function employee_isolation_private.lf366_walkin_manager_receipt(
 p_attempt employee_isolation_private.lf366_walkin_attempts
) returns text language sql stable set search_path = '' as $receipt$
 select coalesce((select case when (r.post_id,r.employee_id,r.service_day,r.service_key,r.table_id,r.guests)
   is not distinct from (p_attempt.post_id,p_attempt.employee_id,p_attempt.service_day,p_attempt.service_key,p_attempt.table_id,p_attempt.guests)
   then 'confirmed' else 'inconsistent' end
  from employee_isolation_private.lf366_walkin_receipts r
  where (r.restaurant_id,r.command_id)=(p_attempt.restaurant_id,p_attempt.command_id)), 'absent')
$receipt$;

create function employee_isolation_private.lf366_walkin_manager_read_v1(p_actor uuid,p_auth_session uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $read$
declare venue uuid:=employee_isolation_private.lf366_walkin_manager_venue(p_actor,p_auth_session);
begin
 if venue is null then raise exception 'Accès refusé.' using errcode='42501'; end if;
 return (
  with pending as materialized (
   select a as attempt,row_number() over(order by a.prepared_at,a.command_id) as position
   from employee_isolation_private.lf366_walkin_attempts a
   where a.restaurant_id=venue and a.acknowledged_at is null
   order by a.prepared_at,a.command_id limit 21
  )
  select jsonb_build_object('ok',true,'hasMore',count(*)>20,'attempts',coalesce(
   jsonb_agg(jsonb_build_object('post',(p.attempt).post_id,'postLabel',
    case when char_length(btrim(i.label)) between 1 and 40 and btrim(i.label) !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then btrim(i.label) else 'Poste sans nom' end,
    'command',(p.attempt).command_id,
    'phase',(p.attempt).phase,'receipt',employee_isolation_private.lf366_walkin_manager_receipt(p.attempt))
    order by p.position) filter (where p.position<=20),'[]'::jsonb))
  from pending p left join employee_isolation_private.employee_post_identities i
   on (i.restaurant_id,i.auth_user)=(venue,(p.attempt).post_id)
 );
end $read$;

create function employee_isolation_private.lf366_walkin_manager_finish_v1(
 p_actor uuid,p_auth_session uuid,p_post uuid,p_command uuid,p_phase text
) returns jsonb language plpgsql volatile security definer set search_path = '' as $finish$
declare venue uuid:=employee_isolation_private.lf366_walkin_manager_venue(p_actor,p_auth_session);
 attempt employee_isolation_private.lf366_walkin_attempts;
 receipt text;
begin
 if venue is null then raise exception 'Accès refusé.' using errcode='42501'; end if;
 if p_post is null or p_command is null or p_phase is null or p_phase not in ('prepared','installed','cancelled') then
  raise exception 'Demande invalide.' using errcode='22023';
 end if;
 -- A replay by the same manager after a lost response returns only the verdict.
 if exists(select from employee_isolation_private.lf366_walkin_manager_audit x
  where (x.restaurant_id,x.post_id,x.command_id,x.actor_id,x.observed_phase)
    =(venue,p_post,p_command,p_actor,p_phase)) then return '{"ok":true}'; end if;
 select * into attempt from employee_isolation_private.lf366_walkin_attempts a
  where (a.restaurant_id,a.post_id,a.command_id,a.phase)=(venue,p_post,p_command,p_phase)
    and a.acknowledged_at is null;
 if not found then raise exception 'Demande à relire.' using errcode='PT409',detail='COMMAND_CHANGED'; end if;
 receipt:=employee_isolation_private.lf366_walkin_manager_receipt(attempt);
 if receipt is distinct from (case when p_phase='installed' then 'confirmed' else 'absent' end) then
  raise exception 'Reçu incohérent.' using errcode='PT409',detail='RECEIPT_MISMATCH';
 end if;
 perform employee_isolation_private.lf366_walkin_manager_resolve(venue,p_post,p_command,p_phase);
 insert into employee_isolation_private.lf366_walkin_manager_audit
  (restaurant_id,post_id,command_id,actor_id,observed_phase,recorded_at)
 values(venue,p_post,p_command,p_actor,p_phase,clock_timestamp());
 return '{"ok":true}';
end $finish$;

revoke all on function employee_isolation_private.lf366_walkin_manager_venue(uuid,uuid),
 employee_isolation_private.lf366_walkin_manager_receipt(employee_isolation_private.lf366_walkin_attempts),
 employee_isolation_private.lf366_walkin_manager_read_v1(uuid,uuid),
 employee_isolation_private.lf366_walkin_manager_finish_v1(uuid,uuid,uuid,uuid,text)
 from public,anon,authenticated,service_role,resto_service_writer,rm_employee_gateway_login,rm_employee_isolation_service;
grant execute on function employee_isolation_private.lf366_walkin_manager_read_v1(uuid,uuid),
 employee_isolation_private.lf366_walkin_manager_finish_v1(uuid,uuid,uuid,uuid,text)
 to rm_employee_isolation_service;
commit;
