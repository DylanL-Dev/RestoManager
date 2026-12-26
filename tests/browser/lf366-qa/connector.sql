-- Template pour connecteur SQL DEV propriétaire. Bruit nul sur les autres tenants.
-- Le rendu local remplace les deux littéraux QA366_INPUT. Brut, le fichier refuse toute opération.
begin isolation level read committed;
set local search_path = '';
set local lock_timeout = '3s';
set local statement_timeout = '30s';

do $qa366$
declare
 m constant jsonb := $QA366_INPUT${}$QA366_INPUT$::jsonb;
 lab constant uuid := '6a750000-0000-4000-8000-000000000001';
 phase text := m->>'phase';
 prefix text; now_at timestamptz; armed_at timestamptz; stopped_at timestamptz;
 frame record; section_a jsonb; section_b jsonb; rank_a text; rank_b text;
 expected_tables uuid[]; fixture_ids uuid[]; profile_ids uuid[]; post_ids uuid[]; manager_ids uuid[];
 work_audit_ids bigint[]; ids uuid[];
begin
 if current_user <> 'postgres' or m->>'tenant' is distinct from lab::text or
    m->>'backend' is distinct from 'https://lykoybacslvmhtzftqsf.supabase.co' or
    m->>'candidate' is distinct from 'b15cc6a072ce07b0539def16f9ab53331610e421' or
    m->>'integration' is distinct from '99a195273938c55ad8d7f51d6fc76768577cea05' or
    coalesce(m->>'productSha','') !~ '^[a-f0-9]{40}$' or
    coalesce(m->>'run','') !~ '^[1-9][0-9]{0,19}$' or coalesce(m->>'attempt','') !~ '^[1-9][0-9]{0,7}$' or
    coalesce(m->>'address','') !~ '^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}:(lunch|dinner)$' or
    coalesce(phase,'') not in ('inactive','arm','disarm','clean','postflight','archive-for-physical-rollback') or
    m->>'confirm' is distinct from 'QA366/'||(m->>'run')||'/'||(m->>'attempt')||'/'||phase or
    not exists (select from private.rm_release05_qa_control where restaurant_id=lab and enabled) or
    not exists (select from employee_isolation_private.lf405_lab where laboratory_id=lab and enabled) then
   raise exception 'LF366: projet, propriétaire, témoin #405 et confirmation de phase requis';
 end if;
 if to_regprocedure('employee_isolation_private.lf366_manage_work_v1(uuid,uuid,text,uuid,jsonb)') is null or
    not exists (select from employee_isolation_private.employee_module where restaurant_id=lab and enabled and autonomous_enroll_per_hour>=2) then
   raise exception 'LF366: catalogue inactif et module de poste synthétique requis';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('restaurant-mutation-v1:'||lab::text,0));
 now_at := clock_timestamp();
 prefix := 'QA366-'||(m->>'run')||'-'||(m->>'attempt');
 if m->'tables' is null or (m->'tables') - array['TA','TA2','TB','TC'] <> '{}'::jsonb or
    m->'reservations' is null or (m->'reservations') - array['RA','RB','RC'] <> '{}'::jsonb or
    coalesce(jsonb_typeof(m->'ranks'),'') <> 'array' or jsonb_array_length(m->'ranks') <> 2 then
   raise exception 'LF366: inventaire du service requis';
 end if;
 expected_tables := array[(m#>>'{tables,TA}')::uuid,(m#>>'{tables,TA2}')::uuid,(m#>>'{tables,TB}')::uuid,(m#>>'{tables,TC}')::uuid];
 fixture_ids := array[(m#>>'{reservations,RA}')::uuid,(m#>>'{reservations,RB}')::uuid,(m#>>'{reservations,RC}')::uuid];
 ids := expected_tables||fixture_ids;
 if (select count(distinct x) from unnest(ids) as i(x))<>7 or lab=any(ids) then raise exception 'LF366: UUID uniques requis'; end if;
 rank_a := m#>>'{ranks,0}'; rank_b := m#>>'{ranks,1}';
 if coalesce(rank_a,'') !~ '^[A-Za-z0-9_-]{1,64}$' or coalesce(rank_b,'') !~ '^[A-Za-z0-9_-]{1,64}$' or rank_a=rank_b then
   raise exception 'LF366: deux rangs réels distincts requis';
 end if;
 if exists (select from employee_isolation_private.employee_sessions where restaurant_id=lab) or
    exists (select from employee_isolation_private.employee_claims c join public.reservations r on r.id=c.reservation_id where r.restaurant_id=lab) or
    exists (select from employee_isolation_private.lf405_context where restaurant_id=lab) or
    exists (select from employee_isolation_private.employee_profiles where restaurant_id=lab and revoked_at is null) or
    exists (select from employee_isolation_private.employee_post_identities where restaurant_id=lab and revoked_at is null) then
   raise exception 'LF366: fermer les sessions, prises et identités natives du laboratoire';
 end if;
 if phase in ('inactive','arm') then
   if exists (select from employee_isolation_private.lf366_work_policy where restaurant_id=lab) or
      exists (select from employee_isolation_private.lf366_work_permissions where restaurant_id=lab) then
     raise exception 'LF366: politique déjà armée';
   end if;
   select * into strict frame from employee_isolation_private.service_at(lab,now_at);
   if frame.service_day::text||':'||frame.service_key is distinct from m->>'address' or
      frame.starts_at is distinct from (m->>'start')::timestamptz or frame.ends_at is distinct from (m->>'end')::timestamptz or
      frame.ends_at-now_at < interval '6 minutes' or not exists (
        select from private.rm384_shift_window_v1(lab,frame.service_day,frame.service_key) shift
        where now_at between shift.starts_at and shift.last_arrival - interval '6 minutes') or
      exists (select from public.service_closures where restaurant_id=lab and service_date=frame.service_day) then
     raise exception 'LF366: service courant, ouvert et assez long';
   end if;
   select s into strict section_a from employee_isolation_private.rank_sections(lab,frame.service_day,frame.service_key) s where s->>'id'=rank_a;
   select s into strict section_b from employee_isolation_private.rank_sections(lab,frame.service_day,frame.service_key) s where s->>'id'=rank_b;
   if (section_a->'tables') is null or jsonb_array_length(section_a->'tables')<>2 or
      not ((section_a->'tables') ?& array[expected_tables[1]::text,expected_tables[2]::text]) or
      (section_b->'tables') is null or jsonb_array_length(section_b->'tables')<>1 or not ((section_b->'tables') ? expected_tables[3]::text) or
      (select count(*) from employee_isolation_private.scoped_tables(lab,employee_isolation_private.venue_section(lab)))<>4 or
      exists (select from employee_isolation_private.scoped_tables(lab,employee_isolation_private.venue_section(lab)) t where t.id<>all(expected_tables)) or
      not exists (select from public.live_floor_plans where restaurant_id=lab and published is not null) then
     raise exception 'LF366: tables des rangs et plan publié doivent correspondre à la matrice';
   end if;
   if (select count(*) from public.reservations r where r.restaurant_id=lab and r.id=any(fixture_ids))<>3 or
      exists (select from public.reservations r where r.restaurant_id=lab and
              employee_isolation_private.lf405_booking_in_service(lab,frame.service_day,frame.service_key,r.starts_at) and r.id<>all(fixture_ids)) then
     raise exception 'LF366: seuls les trois dossiers exacts dans le service';
   end if;
   if exists (select from unnest(fixture_ids,array['RA','RB','RC'],array[expected_tables[1],expected_tables[3],expected_tables[4]]) f(id,label,tid)
      join public.reservations r on r.restaurant_id=lab and r.id=f.id where
      r.guest_name is distinct from prefix||'-'||f.label or r.status<>'confirmed' or r.hotel_room is not null or r.walkin_type is not null or
      r.party_size<>2 or r.ends_at-r.starts_at<>interval '90 minutes' or
      not employee_isolation_private.lf405_booking_in_service(lab,frame.service_day,frame.service_key,r.starts_at) or
      (f.label='RA' and r.notes is distinct from prefix||'-RA-NOTE'||chr(10)||'ALLERGIES À VÉRIFIER : '||prefix||'-RA-SANTE') or
      (select array_agg(t.table_id) from public.reservation_tables t where t.restaurant_id=lab and t.reservation_id=f.id)
         is distinct from array[f.tid]) then
     raise exception 'LF366: noms, horaires, notes et affectations exacts requis';
   end if;
   if phase='arm' then
     insert into employee_isolation_private.lf366_work_policy(restaurant_id,ranks_enabled,updated_at) values(lab,false,now_at);
     perform employee_isolation_private.lf405_bump_revision(lab);
   end if;
   return;
 end if;

 armed_at := (m->>'armedAt')::timestamptz;
 stopped_at := (m->>'stoppedAt')::timestamptz;
 if armed_at is null or stopped_at is null or stopped_at<=armed_at or stopped_at>now_at or stopped_at-armed_at>interval '2 hours' or
    jsonb_typeof(m->'profiles') is distinct from 'object' or jsonb_typeof(m->'posts') is distinct from 'object' or
    (m->'profiles') - array['A','B','H'] <> '{}'::jsonb or (m->'posts') - array['P1','P2'] <> '{}'::jsonb or
    jsonb_typeof(m->'managerIds') is distinct from 'array' then raise exception 'LF366: reçu et inventaire de fin requis'; end if;
 select array(select x::uuid from jsonb_each_text(m->'profiles') p(k,x)),
        array(select x::uuid from jsonb_each_text(m->'posts') p(k,x)),
        array(select x::uuid from jsonb_array_elements_text(m->'managerIds') p(x)) into profile_ids,post_ids,manager_ids;
 ids := fixture_ids||expected_tables||profile_ids||post_ids||manager_ids;
 if cardinality(manager_ids) not between 1 and 2 or lab=any(ids) or
    (select count(distinct x) from unnest(ids) i(x))<>cardinality(ids) or
    exists (select from unnest(manager_ids) f(actor) where not exists(select from public.staff_profiles s where s.restaurant_id=lab and s.user_id=f.actor and s.active and s.role='fb_admin')) then
   raise exception 'LF366: IDs exacts et propriétaire de tentative requis';
 end if;
 if exists(select from employee_isolation_private.employee_profiles p where p.restaurant_id=lab and
      (p.id=any(profile_ids) or p.display_name in (prefix||'-A',prefix||'-B',prefix||'-H')) and
      not exists(select from jsonb_each_text(m->'profiles') f(k,x) where p.id=f.x::uuid and p.display_name=prefix||'-'||f.k and p.revoked_at between armed_at and stopped_at and p.role=case when f.k='H' then 'host' else 'server' end)) or
    exists(select from employee_isolation_private.employee_post_identities p where p.restaurant_id=lab and
      (p.auth_user=any(post_ids) or p.label in (prefix||'-P1',prefix||'-P2')) and
      not exists(select from jsonb_each_text(m->'posts') f(k,x) where p.auth_user=f.x::uuid and p.label=prefix||'-'||f.k and p.revoked_at between armed_at and stopped_at and p.native_issued_at between armed_at and stopped_at and p.post_origin='native' and p.pair_hash is null)) or
    exists(select from public.reservations r where r.restaurant_id=lab and
      (r.id=any(fixture_ids) or r.guest_name in (prefix||'-RA',prefix||'-RB',prefix||'-RC')) and
      not exists(select from jsonb_each_text(m->'reservations') f(k,x) where r.id=f.x::uuid and r.guest_name=prefix||'-'||f.k and
        r.starts_at >= (m->>'start')::timestamptz and r.starts_at < (m->>'end')::timestamptz and r.ends_at-r.starts_at=interval '90 minutes' and
        r.party_size=2 and r.hotel_room is null and r.walkin_type is null and
        (phase='disarm' or r.status in ('cancelled','released')))) or
    exists(select from employee_isolation_private.lf366_work_permissions where restaurant_id=lab and employee_id<>all(profile_ids)) or
    exists(select from employee_isolation_private.lf366_work_policy where restaurant_id=lab and updated_at not between armed_at and stopped_at) then
   raise exception 'LF366: noms, identités terminées, état et édition exacte de tentative';
 end if;
 if phase='disarm' then
   if (select count(*) from public.reservations r where r.restaurant_id=lab and r.id=any(fixture_ids))<>3 then
     raise exception 'LF366: dossier manquant avant désarmement, retrouver l’inventaire exact';
   end if;
   delete from employee_isolation_private.lf366_work_permissions where restaurant_id=lab and employee_id=any(profile_ids);
   delete from employee_isolation_private.lf366_work_policy where restaurant_id=lab;
   if found then perform employee_isolation_private.lf405_bump_revision(lab); end if;
   return;
 end if;
 if exists (select from employee_isolation_private.lf366_work_policy where restaurant_id=lab) or
    exists (select from employee_isolation_private.lf366_work_permissions where restaurant_id=lab) then
   raise exception 'LF366: désarmement distinct requis avant nettoyage';
 end if;
 if phase='clean' then
   delete from employee_isolation_private.employee_profiles where restaurant_id=lab and id=any(profile_ids);
   delete from employee_isolation_private.employee_post_identities where restaurant_id=lab and auth_user=any(post_ids);
   delete from public.reservations where restaurant_id=lab and id=any(fixture_ids);
   return;
 end if;
 if exists(select from employee_isolation_private.employee_profiles where restaurant_id=lab and id=any(profile_ids)) or
    exists(select from employee_isolation_private.employee_post_identities where restaurant_id=lab and auth_user=any(post_ids)) or
    exists(select from public.reservations where restaurant_id=lab and id=any(fixture_ids)) then
   raise exception 'LF366: postflight encore occupé';
 end if;
 if phase='archive-for-physical-rollback' then
   if coalesce(m->>'archiveSha256','') !~ '^[a-f0-9]{64}$' or jsonb_typeof(m->'workAuditIds') is distinct from 'array' then
     raise exception 'LF366: archive et IDs exacts requis';
   end if;
   select array(select x::bigint from jsonb_array_elements_text(m->'workAuditIds') f(x)) into work_audit_ids;
   lock table employee_isolation_private.lf366_work_audit in share row exclusive mode;
   if (select count(distinct x) from unnest(work_audit_ids) f(x) where x>0)<>cardinality(work_audit_ids) or
      (select count(*) from employee_isolation_private.lf366_work_audit)<>cardinality(work_audit_ids) or
      exists(select from employee_isolation_private.lf366_work_audit a where a.restaurant_id<>lab or a.id<>all(work_audit_ids) or
        a.actor_id<>all(manager_ids) or (a.employee_id is not null and a.employee_id<>all(profile_ids)) or a.recorded_at not between armed_at and stopped_at) then
     raise exception 'LF366: audit historique ou étranger, rollback physique refusé';
   end if;
   delete from employee_isolation_private.lf366_work_audit where restaurant_id=lab and id=any(work_audit_ids);
 end if;
end $qa366$;
commit;

with request as (select $QA366_INPUT${}$QA366_INPUT$::jsonb as m),
 lab as (select restaurant_id from private.rm_release05_qa_control where enabled and restaurant_id='6a750000-0000-4000-8000-000000000001'::uuid)
select m->>'phase' as phase,m->>'run' as run,m->>'attempt' as attempt,lab.restaurant_id as tenant,clock_timestamp() as observed_at,
 p.ranks_enabled,p.updated_at as policy_updated_at,
 (select count(*) from employee_isolation_private.lf366_work_audit a where a.restaurant_id=lab.restaurant_id) as work_audit_count,
 (select count(*) from employee_isolation_private.employee_actions a where a.restaurant_id=lab.restaurant_id) as employee_action_count
from request cross join lab left join employee_isolation_private.lf366_work_policy p using(restaurant_id);
