-- Manuel propriétaire, projet DEV attesté hors psql. Ne pas exécuter comme migration.
-- Vérification par défaut. Pour écrire : -v manifest='...' -v apply=1 après approbation.
-- Tout écart annule la transaction. Aucune découverte par préfixe ni suppression générique.
\set ON_ERROR_STOP on
\if :{?apply}
\else
\set apply 0
\endif
\if :{?verify_clean}
\else
\set verify_clean 0
\endif
begin isolation level read committed;
set local lock_timeout = '3s';
set local statement_timeout = '30s';
select set_config('lf366_recipe.manifest', :'manifest', true) as input,
       set_config('lf366_recipe.apply', :'apply', true) as mode,
       set_config('lf366_recipe.verify_clean', :'verify_clean', true) as verification \gset

do $recover$
declare
  m constant jsonb := current_setting('lf366_recipe.manifest')::jsonb;
  lab constant uuid := '6a750000-0000-4000-8000-000000000001';
  apply boolean := current_setting('lf366_recipe.apply') = '1';
  verify_clean boolean := current_setting('lf366_recipe.verify_clean') = '1';
  prefix text; frame_day date; frame_key text; start_at timestamptz; stop_at timestamptz;
  manager_ids uuid[]; profile_ids uuid[]; post_ids uuid[]; reservation_ids uuid[];
  audit_ids bigint[]; action_ids bigint[]; start_flag boolean; live_flag boolean;
begin
  if current_user <> 'postgres' or m->>'tenant' is distinct from lab::text or
     m->>'candidate' is distinct from 'b15cc6a072ce07b0539def16f9ab53331610e421' or
     m->>'integration' is distinct from '99a195273938c55ad8d7f51d6fc76768577cea05' or
     coalesce(m->>'run','') !~ '^[1-9][0-9]{0,19}$' or coalesce(m->>'attempt','') !~ '^[1-9][0-9]{0,7}$' or
     coalesce(m->>'address','') !~ '^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}:(lunch|dinner)$' or
     m->>'baseline' is distinct from 'inactive-empty-v1' or
     m->>'confirm' is distinct from 'QA366/'||(m->>'run')||'/'||(m->>'attempt') or
     jsonb_typeof(m->'lf405Before') is distinct from 'boolean' or
     coalesce(m->>'archiveSha256','') !~ '^[a-f0-9]{64}$' or
     current_setting('lf366_recipe.apply') not in ('0','1') or
     current_setting('lf366_recipe.verify_clean') not in ('0','1') or (apply and verify_clean) then
    raise exception 'LF366: manifeste exact du laboratoire requis';
  end if;
  prefix := 'QA366-'||(m->>'run')||'-'||(m->>'attempt');
  frame_day := split_part(m->>'address',':',1)::date;
  frame_key := split_part(m->>'address',':',2);
  start_at := (m->>'startedAt')::timestamptz;
  stop_at := (m->>'stoppedAt')::timestamptz;
  start_flag := (m->>'lf405Before')::boolean;
  if start_at is null or stop_at is null or stop_at <= start_at or stop_at > clock_timestamp() or
     stop_at - start_at > interval '2 hours' then raise exception 'LF366: fenêtre exacte de tentative requise'; end if;
  if not exists (select from private.rm_release05_qa_control where restaurant_id=lab and enabled) then
    raise exception 'LF366: contrôle laboratoire DEV absent';
  end if;
  if jsonb_typeof(m->'profiles') is distinct from 'object' or jsonb_typeof(m->'posts') is distinct from 'object' or
     jsonb_typeof(m->'reservations') is distinct from 'object' or jsonb_typeof(m->'managerIds') is distinct from 'array' or
     jsonb_typeof(m->'workAuditIds') is distinct from 'array' or jsonb_typeof(m->'employeeActionIds') is distinct from 'array' or
     (m->'profiles') - array['A','B','H'] <> '{}'::jsonb or
     (m->'posts') - array['P1','P2'] <> '{}'::jsonb or
     (m->'reservations') - array['RA','RB','RC'] <> '{}'::jsonb then
    raise exception 'LF366: inventaire exact requis';
  end if;
  select array(select v::uuid from jsonb_each_text(m->'profiles') f(k,v)),
         array(select v::uuid from jsonb_each_text(m->'posts') f(k,v)),
         array(select v::uuid from jsonb_each_text(m->'reservations') f(k,v)),
         array(select v::uuid from jsonb_array_elements_text(m->'managerIds') f(v)),
         array(select v::bigint from jsonb_array_elements_text(m->'workAuditIds') f(v)),
         array(select v::bigint from jsonb_array_elements_text(m->'employeeActionIds') f(v))
  into profile_ids,post_ids,reservation_ids,manager_ids,audit_ids,action_ids;
  if cardinality(manager_ids) not between 1 and 2 or
     (select count(distinct v) from unnest(profile_ids||post_ids||reservation_ids||manager_ids) v)
       <> cardinality(profile_ids||post_ids||reservation_ids||manager_ids) or
     lab = any(profile_ids||post_ids||reservation_ids||manager_ids) or
     (select count(distinct v) from unnest(audit_ids) v where v>0) <> cardinality(audit_ids) or
     (select count(distinct v) from unnest(action_ids) v where v>0) <> cardinality(action_ids) then
    raise exception 'LF366: identifiants absents, invalides ou dupliqués';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('restaurant-mutation-v1:'||lab::text,0));
  select enabled into strict live_flag from employee_isolation_private.lf405_lab where laboratory_id=lab;
  if live_flag is distinct from start_flag then
    raise exception 'LF366: le marqueur #405 diffère de son état initial';
  end if;
  if exists (select from unnest(manager_ids) f(actor_id) where not exists (
      select from public.staff_profiles where user_id=f.actor_id and restaurant_id=lab and role='fb_admin' and active)) then
    raise exception 'LF366: propriétaire de tentative hors laboratoire';
  end if;
  if exists (select from employee_isolation_private.employee_profiles p where p.restaurant_id=lab and
      ((p.id=any(profile_ids) or p.display_name in (prefix||'-A',prefix||'-B',prefix||'-H') or p.revoked_at is null) and
       not exists (select from jsonb_each_text(m->'profiles') f(k,v)
       where p.id=f.v::uuid and p.display_name=prefix||'-'||f.k and p.revoked_at is not null
         and p.role=case when f.k='H' then 'host' else 'server' end))) or
     exists (select from employee_isolation_private.employee_post_identities p where p.restaurant_id=lab and
      ((p.auth_user=any(post_ids) or p.label in (prefix||'-P1',prefix||'-P2') or p.revoked_at is null) and
       not exists (select from jsonb_each_text(m->'posts') f(k,v)
       where p.auth_user=f.v::uuid and p.label=prefix||'-'||f.k and p.revoked_at is not null and p.post_origin='native'
         and p.native_issued_at between start_at and stop_at and p.pair_hash is null))) or
     exists (select from public.reservations r where r.restaurant_id=lab and
      (r.id=any(reservation_ids) or r.guest_name in (prefix||'-RA',prefix||'-RB',prefix||'-RC')) and
      not exists (select from jsonb_each_text(m->'reservations') f(k,v)
       where r.id=f.v::uuid and r.guest_name=prefix||'-'||f.k and r.status='cancelled' and r.hotel_room is null
         and r.party_size=2 and r.walkin_type is null and r.ends_at-r.starts_at=interval '90 minutes'
         and employee_isolation_private.lf405_booking_in_service(lab, frame_day, frame_key, r.starts_at))) or
     exists (select from employee_isolation_private.employee_rank_assignments a where a.restaurant_id=lab and a.employee_id=any(profile_ids)
             and (a.service_day,a.service_key) is distinct from (frame_day,frame_key)) then
    raise exception 'LF366: inventaire non concordant ou profils/postes/dossiers à fermer';
  end if;
  if exists (select from employee_isolation_private.employee_sessions s where s.restaurant_id=lab) or
     exists (select from employee_isolation_private.employee_claims c join public.reservations r on r.id=c.reservation_id
             where r.restaurant_id=lab) or
     exists (select from employee_isolation_private.lf405_context where restaurant_id=lab) then
    raise exception 'LF366: vider les sessions, prises et contextes via le contrat protégé';
  end if;
  if exists (select from employee_isolation_private.lf366_work_permissions where restaurant_id=lab and
             (employee_id <> all(profile_ids) or reinforcement_until is not null)) or
     exists (select from employee_isolation_private.lf366_work_policy where restaurant_id=lab and
             updated_at not between start_at and stop_at) or
     exists (select from employee_isolation_private.lf366_work_audit a where a.restaurant_id=lab and
             (a.id <> all(audit_ids) or a.actor_id <> all(manager_ids) or
             (a.employee_id is not null and a.employee_id <> all(profile_ids)) or a.recorded_at not between start_at and stop_at)) or
     exists (select from employee_isolation_private.employee_actions a where a.restaurant_id=lab and
             (a.id=any(action_ids) or a.recorded_at between start_at and stop_at) and
             (a.id <> all(action_ids) or a.employee_id <> all(profile_ids) or a.post_id <> all(post_ids) or
             a.reservation_id <> all(reservation_ids) or a.recorded_at not between start_at and stop_at)) then
    raise exception 'LF366: droits, renfort ou audit hors inventaire';
  end if;
  if verify_clean then
    if exists (select from employee_isolation_private.lf366_work_policy where restaurant_id=lab) or
       exists (select from employee_isolation_private.lf366_work_permissions where restaurant_id=lab) or
       exists (select from employee_isolation_private.lf366_work_audit where restaurant_id=lab) or
       exists (select from employee_isolation_private.employee_actions where restaurant_id=lab and id=any(action_ids)) or
       exists (select from employee_isolation_private.employee_profiles where restaurant_id=lab and id=any(profile_ids)) or
       exists (select from employee_isolation_private.employee_post_identities where restaurant_id=lab and auth_user=any(post_ids)) or
       exists (select from public.reservations where restaurant_id=lab and id=any(reservation_ids)) then
      raise exception 'LF366: postflight non vide';
    end if;
    raise notice 'LF366: postflight indépendant 0 et marqueur #405 initial';
    return;
  end if;
  if not apply then raise notice 'LF366: garde validée, transaction en lecture de contrôle'; return; end if;

  delete from employee_isolation_private.employee_actions where restaurant_id=lab and id=any(action_ids);
  delete from employee_isolation_private.lf366_work_audit where restaurant_id=lab and id=any(audit_ids);
  delete from employee_isolation_private.lf366_work_permissions where restaurant_id=lab and employee_id=any(profile_ids);
  delete from employee_isolation_private.employee_profiles where restaurant_id=lab and id=any(profile_ids);
  delete from employee_isolation_private.employee_post_identities where restaurant_id=lab and auth_user=any(post_ids);
  delete from public.reservations where restaurant_id=lab and id=any(reservation_ids);
  delete from employee_isolation_private.lf366_work_policy where restaurant_id=lab;
  if found then perform employee_isolation_private.lf405_bump_revision(lab); end if;
  if exists (select from employee_isolation_private.lf366_work_audit where restaurant_id=lab) or
     exists (select from employee_isolation_private.lf366_work_permissions where restaurant_id=lab) or
     exists (select from employee_isolation_private.lf366_work_policy where restaurant_id=lab) then
    raise exception 'LF366: empreinte de sortie inattendue';
  end if;
  raise notice 'LF366: inventaire fictif nettoyé, vérifier le postflight indépendant';
end
$recover$;
\if :apply
commit;
\else
rollback;
\endif
