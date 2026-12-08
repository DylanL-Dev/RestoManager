-- RM-RELEASE-04 — Migration consolidée du mode Coup de feu. FICHIER GÉNÉRÉ : node scripts/prepare-rm-release-04.cjs --write
-- Ne jamais exécuter sans autorisation écrite du propriétaire pour la cible nommée (DEV ou PROD).
-- Une seule transaction : toute erreur annule l'ensemble. Aucune réservation n'est supprimée ni réécrite.
--  1. B2 — moteur v4, libération renforcée, Express v1 (scripts/prepare-rm-release-03b.cjs) — DEV 20261128043616 — source sha256 c893524e9437e121a3c47ed22c131e2b15929cd132490d666cabd39cdbc366b3
--  2. Adaptation PROD — garde chambre RM-005 (espaces uniquement) et appel interne des passages groupés (sans effet sur DEV) — source sha256 0d622880aa2280120a81ff0f08d8950d905b6cac63f758e84e1fff5062737215
--  3. #292 — garde chambre robuste au NULL — DEV 20261128122725 — source sha256 ba979851760eb0ff4da5d037b3c1fbac745ad72d4fed2c1f58b79245aeeb83f2
--  4. B3 — occupants, fusions, permutations (Express v2) — DEV 20261128140716 — source sha256 1411e40714327a9084215047838eb9e8d12cbabf29f8c4b0f4f93711ecce1d0e
--  5. RM-OPS-04 — clients installés, noms des passages — DEV 20261129202347 — source sha256 05b4ca1e72e56e0722317aabc50fecd6ce566266b6cc1ade7fa1bfd753e5c1f8
--  6. RM-OPS-05.1 — contrat de placement versionné express_placement_v3, capacité express_operations (#307) — source sha256 d760350589990b65eead6a1213ad267a08ce83c455725cf9a7919e60de8ef24b
--  7. Première affectation d'une réservation sans table express_first_seat_v1, capacité express_first_seat (#308) — DEV 20261203184800 — source sha256 3df92a30d7328898a17823b37e5236e8df2e7e4b7846d055ab0e26c2649e53f5
begin;
set local lock_timeout = '3s';
set local statement_timeout = '120s';

do $rm_release_04_prerequisites$
declare
 missing text;
 unknown text;
begin
 if current_setting('server_version_num')::int < 150000 then
  raise exception 'RM-RELEASE-04 : PostgreSQL 15 ou plus requis.';
 end if;
 select string_agg(signature,', ') into missing
  from unnest(array[
   'private.rm012_sync_api()','public.service_sync_state_v1()',
   'private.lock_restaurant_mutation_v1()','private.staff_restaurant()','private.current_staff_role()',
   'public.change_reservation_status_v3(uuid,text,text)'
  ]) signature
  where to_regprocedure(signature) is null;
 if missing is not null then
  raise exception 'RM-RELEASE-04 : prérequis absents (%). Exécuter le préflight et RM-012-VERIF (#298).',missing;
 end if;
 if not exists(select 1 from pg_roles where rolname='resto_service_writer' and not rolcanlogin and not rolsuper and not rolbypassrls) then
  raise exception 'RM-RELEASE-04 : rôle resto_service_writer absent ou trop privilégié.';
 end if;
 select string_agg(k.signature||'='||coalesce(md5(p.prosrc),'absente'),', ') into unknown
  from (values
 ('public.apply_smart_placement_v3(uuid,jsonb)',array['4d7538c16784ba283ab62ead4c8a4054','18ecbde3e3b5868fdc143b853188cf96']),
 ('public.service_sync_state_v1()',array['4fff7cd8e1d7c14df367529fae939851','21f20f78cba91677b5e146d2b0dff6c1','042e6e352daefe12b250472e5bb7829a','675252cbfe284cfa54d68ef65e0f2843','e40689a84c4a4eaac9bbc5ce5eca8226','356a908756294000aefbd10f5bc57eb0']),
 ('private.confirm_reservation(text,text,integer,timestamp with time zone,timestamp with time zone,uuid[],text)',array['6d2361e6b3f99dc8ed20abbbbab58273','ee21d4447239814de0076fd0432cb686','17452a7f9a73563afb6a379cbd01227f']),
 ('private.install_walkin_v3(uuid,integer,text,text)',array['ba4169f612685c3084d7077771b0d39b']),
 ('public.install_walkin_group_v3(uuid[],integer,text,text)',array['039236fb2714af1f3def330220c742f9']),
 ('public.install_walkin_group_v4(uuid[],integer,text,text,boolean)',array['517bce2f40418ad8e15cf9bdd5ae5b2c','4f541533943175c79158f3293d846590']),
 ('private.restaurant_service_open_at_v1(uuid,timestamp with time zone)',array['591fbac1db0ea62d8a7bff1076c8b728'])
  ) k(signature,hashes)
  left join pg_proc p on p.oid=to_regprocedure(k.signature)
  where p.oid is null or not md5(p.prosrc)=any(k.hashes);
 if unknown is not null then
  raise exception 'RM-RELEASE-04 : définition(s) inconnue(s), aucun remplacement effectué : %',unknown;
 end if;
 if to_regclass('public.placement_events') is not null
  or to_regprocedure('public.express_seat_v1(text,uuid,text,uuid,jsonb)') is not null then
  raise notice 'RM-RELEASE-04 : objets Coup de feu déjà présents, réapplication idempotente.';
 end if;
end
$rm_release_04_prerequisites$;

-- ===== 1. B2 — moteur v4, libération renforcée, Express v1 (scripts/prepare-rm-release-03b.cjs) =====
set local lock_timeout = '3s';
set local statement_timeout = '60s';

do $legacy_placement_lock$
declare
 placement regprocedure := 'public.apply_smart_placement_v3(uuid,jsonb)'::regprocedure;
 previous_body text;
 next_body text;
begin
 select prosrc into strict previous_body from pg_proc where oid=placement;
 if md5(previous_body)='18ecbde3e3b5868fdc143b853188cf96' then return; end if;
 if md5(previous_body)<>'4d7538c16784ba283ab62ead4c8a4054' then
  raise exception 'La définition de la permutation v3 a changé. Réexaminer le candidat DEV.';
 end if;
 next_body:=replace(previous_body,$from$ perform pg_advisory_xact_lock(hashtextextended('smart-placement:'||v_restaurant::text,0));$from$,$to$ perform private.lock_restaurant_mutation_v1();
 perform pg_advisory_xact_lock(hashtextextended('smart-placement:'||v_restaurant::text,0));$to$);
 if md5(next_body)<>'18ecbde3e3b5868fdc143b853188cf96' then
  raise exception 'Le changement de verrou v3 ne correspond pas à la version revue.';
 end if;
 execute replace(pg_get_functiondef(placement),previous_body,next_body);
end
$legacy_placement_lock$;

-- rm-ops-engine/20261126_rm_ops_engine_v4.PROPOSAL.sql
-- =====================================================================
-- RM-OPS ENGINE — PROPOSITION SQL (GitHub #265 / #266 / #268)
-- NE PAS APPLIQUER : ni Supabase DEV ni PROD sans autorisation écrite
-- distincte du propriétaire. Testée uniquement sur PostgreSQL local isolé
-- (tests/postgres/rm-ops-engine.cjs --with-proposals) par-dessus l'export
-- DEV du 10/11/2026. Aucune donnée existante n'est modifiée.
--
-- Contenu (additif, rien n'est supprimé ni remplacé) :
--  1. public.placement_events : journal auteur des placements (lecture
--     Restaurant de l'établissement uniquement, écriture via RPC seulement).
--  2. public.apply_smart_placement_v4 : v3 DEV + occupation réelle en cas
--     d'installation anticipée/tardive, même salle par défaut, mode
--     « réaffecter sans installer », journal, codes `detail` explicites.
--  3. public.seat_with_release_v1 : « les clients précédents sont partis ? »
--     libération constatée + installation dans une seule transaction.
--  4. public.move_seated_party_v1 : déplacement physique constaté d'un
--     client déjà installé.
--  5. public.seat_reservation_v1 : installation sur la table affectée avec
--     vérification de cette table sous verrou (course entre deux pupitres).
-- La v3 reste en place : l'interface actuelle continue de fonctionner.
-- =====================================================================
create table if not exists public.placement_events(
 id bigint generated always as identity primary key,
 restaurant_id uuid not null references public.restaurants(id) on delete cascade,
 reservation_id uuid not null references public.reservations(id) on delete cascade,
 actor_id uuid not null,
 action text not null check (action in ('seat','swap_seat','reassign','release_then_seat','released_by_reuse','move_seated')),
 from_tables uuid[] not null default '{}',
 to_tables uuid[] not null default '{}',
 details jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default clock_timestamp()
);
create index if not exists placement_events_restaurant_time on public.placement_events(restaurant_id,created_at desc);
create index if not exists placement_events_reservation on public.placement_events(reservation_id);
alter table public.placement_events enable row level security;
alter table public.placement_events force row level security;
-- Convention RM-012 : les RPC d'écriture s'exécutent sous resto_service_writer (ni superutilisateur,
-- ni BYPASSRLS) ; le journal est en RLS forcée avec une politique d'ajout explicite pour ce rôle.
revoke all on public.placement_events from public,anon,authenticated,resto_service_writer;
grant select on public.placement_events to authenticated,resto_service_writer;
grant insert on public.placement_events to resto_service_writer;
drop policy if exists placement_events_read on public.placement_events;
create policy placement_events_read on public.placement_events for select to authenticated,resto_service_writer
 using(restaurant_id=(select private.staff_restaurant()) and (select private.current_staff_role())='fb_admin');
drop policy if exists placement_events_append on public.placement_events;
create policy placement_events_append on public.placement_events for insert to resto_service_writer
 with check(restaurant_id=(select private.staff_restaurant()) and actor_id=(select auth.uid()) and (select private.current_staff_role())='fb_admin');

-- Intervalle d'occupation réel d'une réservation installée maintenant.
create or replace function private.rm_ops_seat_span(p_starts timestamptz,p_ends timestamptz,p_now timestamptz)
returns tstzrange language sql immutable set search_path='' as $$
 select case when abs(extract(epoch from (p_now-p_starts)))<=12*3600
  then tstzrange(least(p_starts,p_now),greatest(p_starts,p_now)+(p_ends-p_starts),'[)')
  else tstzrange(p_starts,p_ends,'[)') end
$$;
revoke all on function private.rm_ops_seat_span(timestamptz,timestamptz,timestamptz) from public,anon,authenticated;

create or replace function public.apply_smart_placement_v4(
 p_target_reservation_id uuid,p_changes jsonb,p_seat boolean default true,p_allow_room_change boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare
 v_restaurant uuid := private.staff_restaurant();
 v_entry record;
 v_res public.reservations%rowtype;
 v_target public.reservations%rowtype;
 v_current_table uuid;
 v_table uuid;
 v_seats integer;
 v_count integer := 0;
 v_time timestamptz := clock_timestamp();
 v_span tstzrange;
 v_from_room uuid;
 v_to_room uuid;
begin
 perform private.lock_restaurant_mutation_v1();
 if (select auth.uid()) is null or private.current_staff_role() is distinct from 'fb_admin' or v_restaurant is null then
  raise exception 'Placement réservé à l’équipe du restaurant.' using errcode='42501',detail='FORBIDDEN';
 end if;
 if p_target_reservation_id is null or p_seat is null or p_allow_room_change is null or jsonb_typeof(p_changes) is distinct from 'array'
   or jsonb_array_length(p_changes) not between 1 and 8 then
  raise exception 'Réorganisation invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 if (select count(distinct (e->>'id')) from jsonb_array_elements(p_changes) e) <> jsonb_array_length(p_changes)
   or (select count(*) from jsonb_array_elements(p_changes) e where e->>'id'=p_target_reservation_id::text) <> 1 then
  raise exception 'Réservations incohérentes.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('smart-placement:'||v_restaurant::text,0));
 perform 1 from public.reservations r
  where r.restaurant_id=v_restaurant and r.id in (select (e->>'id')::uuid from jsonb_array_elements(p_changes) e)
  order by r.id for update;
 for v_table in
  select distinct tbl from (
   select (e->>'from_table')::uuid tbl from jsonb_array_elements(p_changes) e
   union all select (e->>'to_table')::uuid tbl from jsonb_array_elements(p_changes) e) q order by tbl
 loop
  if v_table is null then raise exception 'Table manquante.' using errcode='22023',detail='INVALID_INPUT'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_table::text,0));
 end loop;
 select * into v_target from public.reservations where id=p_target_reservation_id and restaurant_id=v_restaurant;
 if not found then raise exception 'Réservation introuvable dans cet établissement.' using errcode='42501',detail='FORBIDDEN'; end if;
 -- Occupation réelle de la cible : à partir de maintenant si on l'installe maintenant.
 v_span := case when p_seat then private.rm_ops_seat_span(v_target.starts_at,v_target.ends_at,v_time)
                else tstzrange(v_target.starts_at,v_target.ends_at,'[)') end;
 for v_entry in
  select x.* from jsonb_to_recordset(p_changes) as x(id uuid,from_table uuid,to_table uuid,expected_status text) order by id
 loop
  v_count := v_count + 1;
  if v_entry.id is null or v_entry.from_table is null or v_entry.to_table is null
    or v_entry.expected_status is null or v_entry.from_table=v_entry.to_table then
   raise exception 'Modification de table invalide.' using errcode='22023',detail='INVALID_INPUT';
  end if;
  select * into v_res from public.reservations where id=v_entry.id and restaurant_id=v_restaurant;
  if not found then raise exception 'Réservation introuvable dans cet établissement.' using errcode='42501',detail='FORBIDDEN'; end if;
  if v_res.status is distinct from v_entry.expected_status
     or v_res.status not in ('reserved','confirmed','late','arrived')
     or (v_entry.id<>p_target_reservation_id and v_res.status='arrived')
     or (not p_seat and v_res.status='arrived')
     or v_res.walkin_type is not null then
   raise exception 'Une réservation a changé. Actualisez avant de confirmer.' using errcode='40001',detail='STALE_VERSION';
  end if;
  select count(*),(array_agg(table_id))[1] into v_seats,v_current_table
   from public.reservation_tables where reservation_id=v_entry.id and restaurant_id=v_restaurant;
  if v_seats<>1 or v_current_table is distinct from v_entry.from_table then
   raise exception 'L’attribution a changé ou contient une fusion. Actualisez.' using errcode='40001',detail='STALE_VERSION';
  end if;
  select t.seats,t.room_id into v_seats,v_to_room from public.restaurant_tables t
   where t.id=v_entry.to_table and t.restaurant_id=v_restaurant and t.active
    and exists(select 1 from public.restaurant_rooms m where m.id=t.room_id and m.restaurant_id=v_restaurant and m.active);
  if not found or v_seats<v_res.party_size then
   raise exception 'Table désactivée ou capacité insuffisante.' using errcode='22023',detail='INVALID_INPUT';
  end if;
  -- Même salle par défaut pour les réservations déplacées par le moteur (la cible choisit librement).
  select t.room_id into v_from_room from public.restaurant_tables t where t.id=v_entry.from_table and t.restaurant_id=v_restaurant;
  if v_entry.id<>p_target_reservation_id and not p_allow_room_change and v_from_room is distinct from v_to_room then
   raise exception 'Ce déplacement change un client de salle.' using errcode='22023',detail='ROOM_CHANGE_REQUIRED';
  end if;
  if exists(select 1 from public.table_holds h
   where h.table_id=v_entry.to_table and h.expires_at>v_time
     and tstzrange(h.starts_at,h.ends_at,'[)') && case when v_entry.id=p_target_reservation_id then v_span else tstzrange(v_res.starts_at,v_res.ends_at,'[)') end) then
   raise exception 'Une table est maintenue pendant une réservation en cours.' using errcode='23P01',detail='HOLD_CONFLICT';
  end if;
  if exists(
   select 1 from public.reservations other
    join public.reservation_tables other_rt on other_rt.reservation_id=other.id
    left join lateral (select (e->>'to_table')::uuid new_table from jsonb_array_elements(p_changes) e where e->>'id'=other.id::text) moved on true
   where other.restaurant_id=v_restaurant and other.id<>v_res.id and other.status='seated'
     and coalesce(moved.new_table,other_rt.table_id)=v_entry.to_table) then
   raise exception 'Table occupée par un client installé.' using errcode='23P01',detail='TARGET_OCCUPIED';
  end if;
  if exists(
   select 1 from public.reservations other
    join public.reservation_tables other_rt on other_rt.reservation_id=other.id
    left join lateral (select (e->>'to_table')::uuid new_table from jsonb_array_elements(p_changes) e where e->>'id'=other.id::text) moved on true
   where other.restaurant_id=v_restaurant and other.id<>v_res.id
     and other.status in ('reserved','confirmed','late','arrived')
     and coalesce(moved.new_table,other_rt.table_id)=v_entry.to_table
     and tstzrange(other.starts_at,other.ends_at,'[)') &&
         case when other.id=p_target_reservation_id then v_span
              when v_entry.id=p_target_reservation_id then v_span
              else tstzrange(v_res.starts_at,v_res.ends_at,'[)') end) then
   raise exception 'Conflit de table détecté. Aucune modification enregistrée.' using errcode='23P01',detail='TABLE_CONFLICT';
  end if;
 end loop;
 if v_count<>jsonb_array_length(p_changes) then
  raise exception 'Réorganisation incomplète.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 for v_entry in select x.* from jsonb_to_recordset(p_changes) as x(id uuid,from_table uuid,to_table uuid,expected_status text)
 loop
  update public.reservation_tables set table_id=v_entry.to_table
   where restaurant_id=v_restaurant and reservation_id=v_entry.id and table_id=v_entry.from_table;
  if not found then raise exception 'Attribution modifiée entre-temps.' using errcode='40001',detail='STALE_VERSION'; end if;
  insert into public.placement_events(restaurant_id,reservation_id,actor_id,action,from_tables,to_tables,details)
  values(v_restaurant,v_entry.id,auth.uid(),
   case when v_entry.id<>p_target_reservation_id then 'reassign' when p_seat then 'swap_seat' else 'reassign' end,
   array[v_entry.from_table],array[v_entry.to_table],
   jsonb_build_object('target',p_target_reservation_id,'operation_size',v_count,'seat',p_seat));
 end loop;
 if p_seat then
  update public.reservations set status='seated',seated_at=v_time,updated_at=v_time
   where id=p_target_reservation_id and restaurant_id=v_restaurant and status in ('reserved','confirmed','late','arrived');
  if not found then raise exception 'Installation impossible, statut modifié.' using errcode='40001',detail='STALE_VERSION'; end if;
 end if;
 return jsonb_build_object('changed',v_count,'seated',p_seat,'seated_at',case when p_seat then v_time end);
end
$function$;
revoke all on function public.apply_smart_placement_v4(uuid,jsonb,boolean,boolean) from public,anon;
grant execute on function public.apply_smart_placement_v4(uuid,jsonb,boolean,boolean) to authenticated;

-- « Les clients précédents sont partis ? » : libération constatée + installation, une transaction.
create or replace function public.seat_with_release_v1(
 p_reservation_id uuid,p_expected_status text,p_table uuid,p_release_ids uuid[],p_allow_room_change boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare
 v_restaurant uuid := private.staff_restaurant();
 v_time timestamptz := clock_timestamp();
 v_target public.reservations%rowtype;
 v_current uuid;
 v_count integer;
 v_released integer := 0;
 v_id uuid;
begin
 perform private.lock_restaurant_mutation_v1();
 if (select auth.uid()) is null or private.current_staff_role() is distinct from 'fb_admin' or v_restaurant is null then
  raise exception 'Action réservée à l’équipe du restaurant.' using errcode='42501',detail='FORBIDDEN';
 end if;
 if p_reservation_id is null or p_table is null or p_expected_status is null
   or p_release_ids is null or cardinality(p_release_ids) not between 1 and 3
   or array_position(p_release_ids,null) is not null or p_reservation_id=any(p_release_ids) then
  raise exception 'Demande invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('smart-placement:'||v_restaurant::text,0));
 perform pg_advisory_xact_lock(hashtextextended(p_table::text,0));
 perform 1 from public.reservations where restaurant_id=v_restaurant and (id=p_reservation_id or id=any(p_release_ids)) order by id for update;
 select * into v_target from public.reservations where id=p_reservation_id and restaurant_id=v_restaurant;
 if not found then raise exception 'Réservation introuvable dans cet établissement.' using errcode='42501',detail='FORBIDDEN'; end if;
 if v_target.status is distinct from p_expected_status or v_target.status not in ('reserved','confirmed','late','arrived') then
  raise exception 'La réservation a changé. Actualisez.' using errcode='40001',detail='STALE_VERSION';
 end if;
 -- Chaque client à libérer doit être installé, du même établissement, et occuper exactement cette table.
 if (select count(*) from public.reservations r
      where r.id=any(p_release_ids) and r.restaurant_id=v_restaurant and r.status='seated'
        and exists(select 1 from public.reservation_tables t where t.reservation_id=r.id and t.table_id=p_table)) <> cardinality(p_release_ids) then
  raise exception 'Un client à libérer n’est plus installé à cette table.' using errcode='40001',detail='STALE_VERSION';
 end if;
 -- Aucun autre client installé ne doit rester sur la table (jamais de libération implicite).
 if exists(select 1 from public.reservations r join public.reservation_tables t on t.reservation_id=r.id
   where t.table_id=p_table and r.restaurant_id=v_restaurant and r.status='seated' and r.id<>all(p_release_ids)) then
  raise exception 'Un autre client est installé à cette table.' using errcode='23P01',detail='TARGET_OCCUPIED';
 end if;
 foreach v_id in array p_release_ids loop
  update public.reservations set status='released',released_at=v_time,updated_at=v_time
   where id=v_id and restaurant_id=v_restaurant and status='seated';
  if not found then raise exception 'Libération impossible.' using errcode='40001',detail='STALE_VERSION'; end if;
  v_released := v_released+1;
  insert into public.placement_events(restaurant_id,reservation_id,actor_id,action,from_tables,details)
  values(v_restaurant,v_id,auth.uid(),'released_by_reuse',array[p_table],jsonb_build_object('reused_for',p_reservation_id));
 end loop;
 select count(*),(array_agg(table_id))[1] into v_count,v_current from public.reservation_tables
  where reservation_id=p_reservation_id and restaurant_id=v_restaurant;
 if v_count=1 and v_current=p_table then
  if exists(select 1 from public.reservations o join public.reservation_tables t on t.reservation_id=o.id
    where t.table_id=p_table and o.id<>p_reservation_id and o.restaurant_id=v_restaurant
      and o.status in ('reserved','confirmed','late','arrived')
      and tstzrange(o.starts_at,o.ends_at,'[)') && private.rm_ops_seat_span(v_target.starts_at,v_target.ends_at,v_time)) then
   raise exception 'Conflit de table détecté.' using errcode='23P01',detail='TABLE_CONFLICT';
  end if;
  update public.reservations set status='seated',seated_at=v_time,updated_at=v_time where id=p_reservation_id;
  insert into public.placement_events(restaurant_id,reservation_id,actor_id,action,to_tables,details)
  values(v_restaurant,p_reservation_id,auth.uid(),'release_then_seat',array[p_table],jsonb_build_object('released',p_release_ids));
 elsif v_count=1 then
  perform public.apply_smart_placement_v4(p_reservation_id,
   jsonb_build_array(jsonb_build_object('id',p_reservation_id,'from_table',v_current,'to_table',p_table,'expected_status',v_target.status)),
   true,p_allow_room_change);
  -- Journal en ajout seul : un événement supplémentaire, jamais de modification d'une ligne existante.
  insert into public.placement_events(restaurant_id,reservation_id,actor_id,action,from_tables,to_tables,details)
  values(v_restaurant,p_reservation_id,auth.uid(),'release_then_seat',array[v_current],array[p_table],jsonb_build_object('released',p_release_ids));
 else
  raise exception 'Fusion : utilisez le mode complet.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 return jsonb_build_object('released',v_released,'seated_at',v_time);
end
$function$;
revoke all on function public.seat_with_release_v1(uuid,text,uuid,uuid[],boolean) from public,anon;
grant execute on function public.seat_with_release_v1(uuid,text,uuid,uuid[],boolean) to authenticated;

-- Déplacement physique constaté d'un client déjà installé (heure d'installation conservée).
create or replace function public.move_seated_party_v1(p_reservation_id uuid,p_from_table uuid,p_to_table uuid)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare
 v_restaurant uuid := private.staff_restaurant();
 v_time timestamptz := clock_timestamp();
 v_res public.reservations%rowtype;
 v_count integer;
 v_current uuid;
 v_seats integer;
 v_span tstzrange;
begin
 perform private.lock_restaurant_mutation_v1();
 if (select auth.uid()) is null or private.current_staff_role() is distinct from 'fb_admin' or v_restaurant is null then
  raise exception 'Action réservée à l’équipe du restaurant.' using errcode='42501',detail='FORBIDDEN';
 end if;
 if p_reservation_id is null or p_from_table is null or p_to_table is null or p_from_table=p_to_table then
  raise exception 'Demande invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('smart-placement:'||v_restaurant::text,0));
 perform pg_advisory_xact_lock(hashtextextended(least(p_from_table,p_to_table)::text,0));
 perform pg_advisory_xact_lock(hashtextextended(greatest(p_from_table,p_to_table)::text,0));
 select * into v_res from public.reservations where id=p_reservation_id and restaurant_id=v_restaurant for update;
 if not found then raise exception 'Réservation introuvable dans cet établissement.' using errcode='42501',detail='FORBIDDEN'; end if;
 if v_res.status<>'seated' then raise exception 'Le client n’est plus installé.' using errcode='40001',detail='STALE_VERSION'; end if;
 select count(*),(array_agg(table_id))[1] into v_count,v_current from public.reservation_tables where reservation_id=p_reservation_id;
 if v_count<>1 or v_current<>p_from_table then raise exception 'L’attribution a changé ou contient une fusion.' using errcode='40001',detail='STALE_VERSION'; end if;
 select t.seats into v_seats from public.restaurant_tables t where t.id=p_to_table and t.restaurant_id=v_restaurant and t.active
  and exists(select 1 from public.restaurant_rooms m where m.id=t.room_id and m.restaurant_id=v_restaurant and m.active);
 if not found or v_seats<v_res.party_size then raise exception 'Table désactivée ou capacité insuffisante.' using errcode='22023',detail='INVALID_INPUT'; end if;
 if exists(select 1 from public.reservations o join public.reservation_tables t on t.reservation_id=o.id
   where t.table_id=p_to_table and o.restaurant_id=v_restaurant and o.status='seated') then
  raise exception 'Table occupée par un client installé.' using errcode='23P01',detail='TARGET_OCCUPIED';
 end if;
 -- Occupation restante : de maintenant jusqu'à la fin estimée (au moins 30 min).
 v_span := tstzrange(v_time,greatest(coalesce(v_res.seated_at,v_res.starts_at)+(v_res.ends_at-v_res.starts_at),v_time+interval '30 minutes'),'[)');
 if exists(select 1 from public.table_holds h where h.table_id=p_to_table and h.expires_at>v_time and tstzrange(h.starts_at,h.ends_at,'[)') && v_span) then
  raise exception 'Une table est maintenue.' using errcode='23P01',detail='HOLD_CONFLICT';
 end if;
 if exists(select 1 from public.reservations o join public.reservation_tables t on t.reservation_id=o.id
   where t.table_id=p_to_table and o.restaurant_id=v_restaurant and o.status in ('reserved','confirmed','late','arrived')
     and tstzrange(o.starts_at,o.ends_at,'[)') && v_span) then
  raise exception 'Table prévue pour un autre client.' using errcode='23P01',detail='TABLE_CONFLICT';
 end if;
 update public.reservation_tables set table_id=p_to_table where reservation_id=p_reservation_id and table_id=p_from_table;
 insert into public.placement_events(restaurant_id,reservation_id,actor_id,action,from_tables,to_tables)
 values(v_restaurant,p_reservation_id,auth.uid(),'move_seated',array[p_from_table],array[p_to_table]);
 return jsonb_build_object('moved_at',v_time);
end
$function$;
revoke all on function public.move_seated_party_v1(uuid,uuid,uuid) from public,anon;
grant execute on function public.move_seated_party_v1(uuid,uuid,uuid) to authenticated;

-- Installation sur la table affectée, en VÉRIFIANT cette table sous verrou (course 214/215 entre deux
-- pupitres : change_reservation_status_v3 installe sur la table courante, quelle qu'elle soit).
create or replace function public.seat_reservation_v1(p_reservation_id uuid,p_expected_status text,p_table uuid)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare
 v_restaurant uuid := private.staff_restaurant();
 v_time timestamptz := clock_timestamp();
 v_res public.reservations%rowtype;
 v_count integer;
 v_current uuid;
begin
 perform private.lock_restaurant_mutation_v1();
 if (select auth.uid()) is null or private.current_staff_role() is distinct from 'fb_admin' or v_restaurant is null then
  raise exception 'Action réservée à l’équipe du restaurant.' using errcode='42501',detail='FORBIDDEN';
 end if;
 if p_reservation_id is null or p_expected_status is null or p_table is null then
  raise exception 'Demande invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('smart-placement:'||v_restaurant::text,0));
 perform pg_advisory_xact_lock(hashtextextended(p_table::text,0));
 select * into v_res from public.reservations where id=p_reservation_id and restaurant_id=v_restaurant for update;
 if not found then raise exception 'Réservation introuvable dans cet établissement.' using errcode='42501',detail='FORBIDDEN'; end if;
 if v_res.status is distinct from p_expected_status or v_res.status not in ('reserved','confirmed','late','arrived') then
  raise exception 'La réservation a changé. Actualisez.' using errcode='40001',detail='STALE_VERSION';
 end if;
 select count(*),(array_agg(table_id))[1] into v_count,v_current from public.reservation_tables
  where reservation_id=p_reservation_id and restaurant_id=v_restaurant;
 if v_count<>1 or v_current is distinct from p_table then
  raise exception 'L’attribution a changé. Actualisez.' using errcode='40001',detail='STALE_VERSION';
 end if;
 if not exists(select 1 from public.restaurant_tables t where t.id=p_table and t.restaurant_id=v_restaurant and t.active
   and exists(select 1 from public.restaurant_rooms m where m.id=t.room_id and m.restaurant_id=v_restaurant and m.active)) then
  raise exception 'Table désactivée.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 if exists(select 1 from public.reservations o join public.reservation_tables t on t.reservation_id=o.id
   where t.table_id=p_table and o.id<>p_reservation_id and o.restaurant_id=v_restaurant and o.status='seated') then
  raise exception 'Table occupée par un client installé.' using errcode='23P01',detail='TARGET_OCCUPIED';
 end if;
 if exists(select 1 from public.reservations o join public.reservation_tables t on t.reservation_id=o.id
   where t.table_id=p_table and o.id<>p_reservation_id and o.restaurant_id=v_restaurant
     and o.status in ('reserved','confirmed','late','arrived')
     and tstzrange(o.starts_at,o.ends_at,'[)') && private.rm_ops_seat_span(v_res.starts_at,v_res.ends_at,v_time)) then
  raise exception 'Table encore prévue pour un autre client.' using errcode='23P01',detail='TABLE_CONFLICT';
 end if;
 update public.reservations set status='seated',seated_at=v_time,updated_at=v_time where id=p_reservation_id;
 insert into public.placement_events(restaurant_id,reservation_id,actor_id,action,to_tables)
 values(v_restaurant,p_reservation_id,auth.uid(),'seat',array[p_table]);
 return jsonb_build_object('seated_at',v_time);
end
$function$;
revoke all on function public.seat_reservation_v1(uuid,text,uuid) from public,anon;
grant execute on function public.seat_reservation_v1(uuid,text,uuid) to authenticated;

-- Propriétaire des fonctions : resto_service_writer (comme install_walkin_group_v3 et RM-012) ;
-- l'appel imbriqué seat_with_release_v1 → apply_smart_placement_v4 s'exécute donc sous ce rôle.
do $ownership$
declare
 had_private boolean:=has_schema_privilege('resto_service_writer','private','CREATE');
 had_public boolean:=has_schema_privilege('resto_service_writer','public','CREATE');
begin
 if not had_private then grant create on schema private to resto_service_writer;end if;
 if not had_public then grant create on schema public to resto_service_writer;end if;
 alter function private.rm_ops_seat_span(timestamptz,timestamptz,timestamptz) owner to resto_service_writer;
 alter function public.apply_smart_placement_v4(uuid,jsonb,boolean,boolean) owner to resto_service_writer;
 alter function public.seat_with_release_v1(uuid,text,uuid,uuid[],boolean) owner to resto_service_writer;
 alter function public.move_seated_party_v1(uuid,uuid,uuid) owner to resto_service_writer;
 alter function public.seat_reservation_v1(uuid,text,uuid) owner to resto_service_writer;
 if not had_private then revoke create on schema private from resto_service_writer;end if;
 if not had_public then revoke create on schema public from resto_service_writer;end if;
end
$ownership$;
grant execute on function private.rm_ops_seat_span(timestamptz,timestamptz,timestamptz) to resto_service_writer;
grant execute on function public.apply_smart_placement_v4(uuid,jsonb,boolean,boolean) to resto_service_writer;

notify pgrst,'reload schema';

-- rm-ops-quick-release/quick-release-v1.PROPOSAL.sql
-- Candidate DEV, revision 2. Not a migration: authorize separately before hosted application.
-- Preserve the existing RPC contract; no permanent schema CREATE grant.
create table if not exists private.quick_release_receipts (
 reservation_id uuid primary key references public.reservations(id) on delete cascade,
 restaurant_id uuid not null,
 actor_id uuid not null,
 release_version uuid not null,
 previous_released_at timestamptz,
 table_context jsonb not null default '{}'::jsonb,
 expires_at timestamptz not null
);
alter table private.quick_release_receipts add column if not exists table_context jsonb not null default '{}'::jsonb;
create index if not exists quick_release_receipts_expiry
 on private.quick_release_receipts(restaurant_id,expires_at);
alter table private.quick_release_receipts enable row level security;
alter table private.quick_release_receipts force row level security;
revoke all on private.quick_release_receipts from public,anon,authenticated;
grant select,insert,update,delete on private.quick_release_receipts to resto_service_writer;
drop policy if exists quick_release_receipts_tenant on private.quick_release_receipts;
create policy quick_release_receipts_tenant on private.quick_release_receipts
 to resto_service_writer using (restaurant_id=private.staff_restaurant())
 with check (restaurant_id=private.staff_restaurant());

-- Keep operational evidence separate from historical closeout reports. No client names.
create table if not exists private.quick_release_audit (
 id uuid primary key default gen_random_uuid(),
 restaurant_id uuid not null,
 reservation_id uuid not null,
 actor_id uuid not null,
 action text not null check (action in ('release','undo')),
 table_ids uuid[] not null,
 previous_version uuid not null,
 next_version uuid not null,
 performed_at timestamptz not null default clock_timestamp()
);
create index if not exists quick_release_audit_venue_time
 on private.quick_release_audit(restaurant_id,performed_at);
alter table private.quick_release_audit enable row level security;
alter table private.quick_release_audit force row level security;
revoke all on private.quick_release_audit from public,anon,authenticated,resto_service_writer;
grant insert on private.quick_release_audit to resto_service_writer;
drop policy if exists quick_release_audit_append on private.quick_release_audit;
create policy quick_release_audit_append on private.quick_release_audit
 for insert to resto_service_writer
 with check (restaurant_id=private.staff_restaurant() and actor_id=auth.uid()
  and private.current_staff_role()='fb_admin');

create or replace function private.quick_release_v1(
 p_reservation_id uuid,p_expected_version uuid,p_table_ids uuid[],p_undo boolean
) returns uuid language plpgsql security definer set search_path='' as $$
declare
 venue uuid:=private.lock_restaurant_mutation_v1();
 current_row public.reservations%rowtype;
 receipt private.quick_release_receipts%rowtype;
 assigned uuid[];
 table_key uuid;
 next_version uuid;
 context_now jsonb;
begin
 if auth.uid() is null or private.current_staff_role() is distinct from 'fb_admin' then
  raise exception 'Action réservée à l’équipe en salle.' using errcode='42501';
 end if;
 select * into current_row from public.reservations
 where id=p_reservation_id and restaurant_id=venue for update;
 -- Use the same refusal for an unknown reservation or changed installation.
 if not found or current_row.edit_version is distinct from p_expected_version then
  raise exception 'Ce client n’est plus installé sur ces tables. Vérifiez le plan.' using errcode='40001';
 end if;
 select array_agg(table_id order by table_id) into assigned from public.reservation_tables
 where reservation_id=p_reservation_id and restaurant_id=venue;
 if assigned is null or assigned is distinct from array(select t from unnest(p_table_ids) as t order by t) then
  raise exception 'Ce client n’est plus installé sur ces tables. Vérifiez le plan.' using errcode='40001';
 end if;

 -- Both release and undo lock the same tables, in the same order as seating/holds.
 -- A conservative fingerprint protects new/changed reservations and active holds.
 -- Existing unchanged future bookings do not prevent undo.
 foreach table_key in array assigned loop
  perform pg_advisory_xact_lock(hashtextextended(table_key::text,0));
 end loop;
 select jsonb_build_object(
  'reservations',coalesce((
   select jsonb_agg(to_jsonb(x) order by x.id) from (
    select distinct r.id,r.edit_version
    from public.reservation_tables a join public.reservations r on r.id=a.reservation_id
    where a.restaurant_id=venue and r.restaurant_id=venue
     and a.table_id=any(assigned) and r.id<>p_reservation_id
     and r.status in ('reserved','confirmed','late','arrived','seated')
   ) x
  ),'[]'::jsonb),
  'holds',coalesce((
   select jsonb_agg(to_jsonb(x) order by x.id) from (
    select h.id,h.table_id,h.starts_at,h.ends_at,h.expires_at,h.held_by
    from public.table_holds h where h.restaurant_id=venue
     and h.table_id=any(assigned) and h.expires_at>clock_timestamp()
   ) x
  ),'[]'::jsonb)
 ) into context_now;

 if p_undo is false then
  if current_row.status<>'seated' then
   raise exception 'Ce client n’est plus installé sur ces tables. Vérifiez le plan.' using errcode='40001';
  end if;
  perform public.change_reservation_status_v3(p_reservation_id,'seated','released');
  select edit_version into strict next_version from public.reservations where id=p_reservation_id and restaurant_id=venue;
  delete from private.quick_release_receipts
  where restaurant_id=venue and expires_at<=clock_timestamp();
  insert into private.quick_release_receipts
   (reservation_id,restaurant_id,actor_id,release_version,previous_released_at,table_context,expires_at)
  values (p_reservation_id,venue,auth.uid(),next_version,current_row.released_at,context_now,clock_timestamp()+interval '8 seconds')
  on conflict (reservation_id) do update set actor_id=excluded.actor_id,release_version=excluded.release_version,
   previous_released_at=excluded.previous_released_at,table_context=excluded.table_context,expires_at=excluded.expires_at;
  insert into private.quick_release_audit(restaurant_id,reservation_id,actor_id,action,table_ids,previous_version,next_version)
  values(venue,p_reservation_id,auth.uid(),'release',assigned,p_expected_version,next_version);
  return next_version;
 end if;

 select * into receipt from private.quick_release_receipts
 where reservation_id=p_reservation_id and restaurant_id=venue and actor_id=auth.uid()
  and release_version=p_expected_version;
 if p_undo is distinct from true or current_row.status<>'released' or
    receipt.expires_at is null or receipt.expires_at<=clock_timestamp() then
  raise exception 'Annulation impossible : cette libération a expiré ou le service a changé.' using errcode='40001';
 end if;
 foreach table_key in array assigned loop
  if not exists(select 1 from public.restaurant_tables where id=table_key and restaurant_id=venue and active)
     or exists(
      select 1 from public.reservation_tables a join public.reservations r on r.id=a.reservation_id
      where a.restaurant_id=venue and r.restaurant_id=venue and a.table_id=table_key and r.id<>p_reservation_id and r.status='seated'
     ) then
   raise exception 'Annulation impossible : cette table a été réoccupée ou désactivée.' using errcode='23P01';
  end if;
 end loop;
 if receipt.table_context is distinct from context_now then
  raise exception 'Annulation impossible : les réservations ou les blocages de ces tables ont changé.' using errcode='23P01';
 end if;
 if receipt.expires_at<=clock_timestamp() then
  raise exception 'Annulation impossible : cette libération a expiré.' using errcode='40001';
 end if;
 -- Restore the original installation time and assignments. Existing reservation
 -- triggers provide the same service revision, guards and Realtime signals.
 update public.reservations set status='seated',released_at=receipt.previous_released_at,updated_at=clock_timestamp()
 where id=p_reservation_id and restaurant_id=venue returning edit_version into next_version;
 delete from private.quick_release_receipts where reservation_id=p_reservation_id and restaurant_id=venue;
 insert into private.quick_release_audit(restaurant_id,reservation_id,actor_id,action,table_ids,previous_version,next_version)
 values(venue,p_reservation_id,auth.uid(),'undo',assigned,p_expected_version,next_version);
 return next_version;
end $$;

-- Hosted postgres is not superuser. Transfer ownership with transaction-local
-- grant/revoke, preserving any pre-existing CREATE permission.
do $ownership$
declare had_create boolean:=has_schema_privilege('resto_service_writer','private','CREATE');
begin
 if not had_create then grant create on schema private to resto_service_writer; end if;
 alter function private.quick_release_v1(uuid,uuid,uuid[],boolean) owner to resto_service_writer;
 if not had_create then revoke create on schema private from resto_service_writer; end if;
end
$ownership$;
revoke all on function private.quick_release_v1(uuid,uuid,uuid[],boolean) from public,anon;
grant execute on function private.quick_release_v1(uuid,uuid,uuid[],boolean) to authenticated;

create or replace function public.quick_release_v1(
 p_reservation_id uuid,p_expected_version uuid,p_table_ids uuid[],p_undo boolean
) returns uuid language sql security invoker set search_path='' as $$
 select private.quick_release_v1($1,$2,$3,$4);
$$;
revoke all on function public.quick_release_v1(uuid,uuid,uuid[],boolean) from public,anon;
grant execute on function public.quick_release_v1(uuid,uuid,uuid[],boolean) to authenticated;

create or replace function public.service_sync_state_v1()
returns jsonb language sql security invoker set search_path='' as $$
 select jsonb_set(state,'{capabilities,quick_release}','1'::jsonb)
 from (select private.rm012_sync_api() as state) snapshot;
$$;

-- rm-ops-engine/express-service-v1.PROPOSAL.sql
-- Candidate DEV. Requires the placement v4 and hardened quick release proposals.
-- Apply only to a disposable test database until separate approval.
do $prerequisites$
begin
 if to_regprocedure('public.apply_smart_placement_v4(uuid,jsonb,boolean,boolean)') is null
 or to_regprocedure('public.seat_reservation_v1(uuid,text,uuid)') is null
 or to_regprocedure('public.quick_release_v1(uuid,uuid,uuid[],boolean)') is null then
  raise exception 'Les propositions placement v4 et libération v1 sont requises.';
 end if;
 if to_regprocedure('private.restaurant_service_open_at_v1(uuid,timestamptz)') is null
 or not coalesce(has_function_privilege('resto_service_writer',
  to_regprocedure('private.restaurant_service_open_at_v1(uuid,timestamptz)'), 'EXECUTE'),false) then
  raise exception 'Le passage doit disposer du calendrier hebdomadaire et de ses droits.';
 end if;
end
$prerequisites$;

create or replace function private.lock_express_service_v1(p_revision text)
returns uuid language plpgsql security invoker set search_path='' as $$
declare venue uuid;
begin
 if auth.uid() is null or private.current_staff_role() is distinct from 'fb_admin' then
  raise exception 'Action réservée à l’équipe du restaurant.' using errcode='42501',detail='FORBIDDEN';
 end if;
 venue:=private.lock_restaurant_mutation_v1();
 if p_revision is null or p_revision is distinct from (private.rm012_sync_api()->>'revision') then
  raise exception 'Le service a changé. Vérifiez la nouvelle proposition.' using errcode='40001',detail='STALE_VERSION';
 end if;
 return venue;
end $$;

create or replace function private.express_seat_v1(p_revision text,p_reservation_id uuid,p_expected_status text,p_table uuid,p_changes jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 venue uuid:=private.lock_express_service_v1(p_revision);
 target public.reservations%rowtype;
 moves integer;
 first_move jsonb;
 other_move jsonb;
begin
 select * into target from public.reservations where restaurant_id=venue and id=p_reservation_id for update;
 if not found then
  raise exception 'Réservation indisponible.' using errcode='42501',detail='FORBIDDEN';
 end if;
 if target.status is distinct from p_expected_status or target.walkin_type is not null then
  raise exception 'La réservation a changé.' using errcode='40001',detail='STALE_VERSION';
 end if;
 if (target.starts_at at time zone 'Europe/Paris')::date<>(clock_timestamp() at time zone 'Europe/Paris')::date then
  raise exception 'La réservation doit appartenir au service du jour.' using errcode='22023',detail='OUTSIDE_SERVICE';
 end if;
 if p_table is null or jsonb_typeof(p_changes) is distinct from 'array' then
  raise exception 'Placement invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 moves:=jsonb_array_length(p_changes);
 if moves=0 then
  perform pg_advisory_xact_lock(hashtextextended(p_table::text,0));
  if exists(select 1 from public.table_holds
   where restaurant_id=venue and table_id=p_table and expires_at>clock_timestamp()
   and tstzrange(starts_at,ends_at,'[)')&&private.rm_ops_seat_span(target.starts_at,target.ends_at,clock_timestamp())) then
   raise exception 'Cette table est maintenue.' using errcode='23P01',detail='HOLD_CONFLICT';
  end if;
  return public.seat_reservation_v1(p_reservation_id,p_expected_status,p_table);
 end if;
 first_move:=p_changes->0;
 other_move:=p_changes->1;
 if moves>2 or (first_move->>'id') is distinct from p_reservation_id::text
  or (first_move->>'expected_status') is distinct from p_expected_status
  or (first_move->>'to_table') is distinct from p_table::text
  or (moves=2 and (other_move->>'from_table') is distinct from (first_move->>'to_table')) then
  raise exception 'Permutation incohérente.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 return public.apply_smart_placement_v4(p_reservation_id,p_changes,true,false);
end $$;

create or replace function private.express_walkin_v1(p_revision text,p_table uuid,p_guests integer,p_type text,p_room text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
 venue uuid:=private.lock_express_service_v1(p_revision);
 room text:=nullif(btrim(p_room),'');
begin
 if p_guests is null or p_guests<1 or p_type is null or p_type not in ('hotel','exterieur')
 or (p_type='hotel' and room is not null and room !~ '^[0-9]{1,6}[A-Za-z]?$') then
  raise exception 'Couverts ou numéro de chambre invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 if not exists(select 1 from public.restaurant_tables t join public.restaurant_rooms m on m.id=t.room_id
  where t.id=p_table and t.restaurant_id=venue and m.restaurant_id=venue and t.active and m.active) then
  raise exception 'Table indisponible.' using errcode='42501',detail='FORBIDDEN';
 end if;
 return public.install_walkin_group_v3(array[p_table],p_guests,
  case when p_type='hotel' then coalesce(room,'Client de passage') else 'Client de passage' end,p_type);
end $$;

do $ownership$
declare had_create boolean:=has_schema_privilege('resto_service_writer','private','CREATE');
begin
 if not had_create then grant create on schema private to resto_service_writer;end if;
 alter function private.lock_express_service_v1(text) owner to resto_service_writer;
 alter function private.express_seat_v1(text,uuid,text,uuid,jsonb) owner to resto_service_writer;
 alter function private.express_walkin_v1(text,uuid,integer,text,text) owner to resto_service_writer;
 if not had_create then revoke create on schema private from resto_service_writer;end if;
end
$ownership$;

revoke all on function private.lock_express_service_v1(text) from public,anon,authenticated;
revoke all on function private.express_seat_v1(text,uuid,text,uuid,jsonb) from public,anon;
revoke all on function private.express_walkin_v1(text,uuid,integer,text,text) from public,anon;
grant execute on function private.express_seat_v1(text,uuid,text,uuid,jsonb),
 private.express_walkin_v1(text,uuid,integer,text,text) to authenticated;

create or replace function public.express_seat_v1(p_revision text,p_reservation_id uuid,p_expected_status text,p_table uuid,p_changes jsonb)
returns jsonb language sql security invoker set search_path='' as $$
 select private.express_seat_v1($1,$2,$3,$4,$5);
$$;
create or replace function public.express_walkin_v1(p_revision text,p_table uuid,p_guests integer,p_type text,p_room text)
returns uuid language sql security invoker set search_path='' as $$
 select private.express_walkin_v1($1,$2,$3,$4,$5);
$$;
revoke all on function public.express_seat_v1(text,uuid,text,uuid,jsonb),
 public.express_walkin_v1(text,uuid,integer,text,text) from public,anon;
grant execute on function public.express_seat_v1(text,uuid,text,uuid,jsonb),
 public.express_walkin_v1(text,uuid,integer,text,text) to authenticated;

-- Express callers must go through the revision-checked endpoints. The engine
-- primitives remain available to their owner and for the internal audit path.
revoke execute on function public.apply_smart_placement_v4(uuid,jsonb,boolean,boolean),
 public.seat_reservation_v1(uuid,text,uuid),public.seat_with_release_v1(uuid,text,uuid,uuid[],boolean),
 public.move_seated_party_v1(uuid,uuid,uuid) from authenticated;

create or replace function public.service_sync_state_v1()
returns jsonb language sql security invoker set search_path='' as $$
 select jsonb_set(jsonb_set(state,'{capabilities,quick_release}','1'::jsonb),
  '{capabilities,express_service}','1'::jsonb)
 from (select private.rm012_sync_api() as state) snapshot;
$$;
notify pgrst,'reload schema';

revoke all on public.placement_events from service_role;

-- ===== 2. Adaptation PROD — garde chambre RM-005 (espaces uniquement) et appel interne des passages groupés (sans effet sur DEV) =====
do $rm_release_04_prod_layout$
declare
 target regprocedure:='private.confirm_reservation(text,text,integer,timestamptz,timestamptz,uuid[],text)'::regprocedure;
 dev_layout text:=$dev$if v_room is not null and not (v_role='fb_admin' and p_notes='[RM:WALKIN_SEPARATE_OCCUPANT_V1]' and current_setting('restomanager.second_occupant_confirmed',true)='yes') and exists ($dev$;
 prod_layout text:=$prod$if v_room is not null and not (
      v_role='fb_admin'
      and p_notes='[RM:WALKIN_SEPARATE_OCCUPANT_V1]'
      and current_setting('restomanager.second_occupant_confirmed',true)='yes'
    ) and exists ($prod$;
 old_body text;
 new_body text;
begin
 select prosrc into strict old_body from pg_proc where oid=target;
 if strpos(old_body,prod_layout)=0 then return; end if;
 if length(old_body)-length(replace(old_body,prod_layout,''))<>length(prod_layout) then
  raise exception 'RM-RELEASE-04 : garde chambre PROD présente plusieurs fois. Arrêt.';
 end if;
 new_body:=replace(old_body,prod_layout,dev_layout);
 if regexp_replace(old_body,'\s+','','g')<>regexp_replace(new_body,'\s+','','g') then
  raise exception 'RM-RELEASE-04 : la normalisation de la garde chambre ne doit changer que les espaces.';
 end if;
 execute replace(pg_get_functiondef(target),old_body,new_body);
end
$rm_release_04_prod_layout$;
do $rm_release_04_prod_writer$
declare target regprocedure:='public.install_walkin_group_v4(uuid[],integer,text,text,boolean)'::regprocedure;
begin
 if not has_function_privilege('resto_service_writer',target,'execute') then
  if obj_description(target,'pg_proc') is not null then
   raise exception 'RM-RELEASE-04 : commentaire existant sur install_walkin_group_v4, droit interne non traçable. Arrêt.';
  end if;
  grant execute on function public.install_walkin_group_v4(uuid[],integer,text,text,boolean) to resto_service_writer;
  comment on function public.install_walkin_group_v4(uuid[],integer,text,text,boolean) is 'RM-RELEASE-04 : execute accordé à resto_service_writer';
 end if;
 if has_function_privilege('anon',target,'execute') then
  raise exception 'RM-RELEASE-04 : install_walkin_group_v4 ne doit pas être exécutable par anon.';
 end if;
end
$rm_release_04_prod_writer$;

-- ===== 3. #292 — garde chambre robuste au NULL =====
set local lock_timeout='3s';
set local statement_timeout='60s';
do $room_guard$
declare
 target regprocedure:='private.confirm_reservation(text,text,integer,timestamptz,timestamptz,uuid[],text)'::regprocedure;
 old_body text;
 new_body text;
 broken text:=$old$if v_room is not null and not (v_role='fb_admin' and p_notes='[RM:WALKIN_SEPARATE_OCCUPANT_V1]' and current_setting('restomanager.second_occupant_confirmed',true)='yes') and exists ($old$;
 fixed text:=$new$if v_room is not null and not coalesce(v_role='fb_admin' and p_notes='[RM:WALKIN_SEPARATE_OCCUPANT_V1]' and current_setting('restomanager.second_occupant_confirmed',true)='yes',false) and exists ($new$;
 room_old text:=$old$where lower(btrim(r.hotel_room))=lower(v_room)$old$;
 room_new text:=$new$where r.restaurant_id=private.staff_restaurant() and lower(btrim(r.hotel_room))=lower(v_room)$new$;
begin
 select prosrc into strict old_body from pg_proc where oid=target;
 if strpos(old_body,fixed)>0 and strpos(old_body,room_new)>0 then return;end if;
 -- Fail closed on a different hosted definition; review rather than rewriting an unknown function.
 if strpos(old_body,broken)=0 or strpos(old_body,room_old)=0
 or length(old_body)-length(replace(old_body,broken,''))<>length(broken)
 or length(old_body)-length(replace(old_body,room_old,''))<>length(room_old) then
  raise exception 'Définition de confirmation différente du candidat : revoir le catalogue DEV.';
 end if;
 new_body:=replace(replace(old_body,broken,fixed),room_old,room_new);
 execute replace(pg_get_functiondef(target),old_body,new_body);
end
$room_guard$;
notify pgrst,'reload schema';

-- ===== 4. B3 — occupants, fusions, permutations (Express v2) =====
set local lock_timeout='3s';
set local statement_timeout='60s';

do $prerequisites$
begin
 if to_regprocedure('private.lock_express_service_v1(text)') is null
 or to_regprocedure('public.apply_smart_placement_v4(uuid,jsonb,boolean,boolean)') is null
 or to_regprocedure('public.quick_release_v1(uuid,uuid,uuid[],boolean)') is null
 or not exists (
  select 1 from pg_proc where oid=to_regprocedure('private.confirm_reservation(text,text,integer,timestamptz,timestamptz,uuid[],text)')
   and strpos(prosrc,'and not coalesce(v_role=')>0
   and strpos(prosrc,'where r.restaurant_id=private.staff_restaurant() and lower(btrim(r.hotel_room))')>0
 ) then
  raise exception 'Le lot B2 et le correctif chambre #292 doivent déjà être actifs.';
 end if;
 if (select count(*) from pg_proc where oid in (
   to_regprocedure('private.confirm_reservation(text,text,integer,timestamptz,timestamptz,uuid[],text)'),
   to_regprocedure('public.confirm_reservation_v2(text,text,integer,timestamptz,timestamptz,uuid[],uuid,text)')
  ) and strpos(prosrc,'cardinality(p_table_ids) not between 1 and 4')>0)<>2 then
  raise exception 'Le contrôle natif des groupes de quatre tables doit déjà être actif.';
 end if;
end
$prerequisites$;

create table if not exists private.express_occupant_confirmation (
 restaurant_id uuid not null,
 actor_id uuid not null,
 token uuid not null default gen_random_uuid(),
 revision text not null,
 service_date date not null,
 room text not null,
 guests integer not null,
 tables uuid[] not null,
 conflicting_reservation uuid not null,
 expires_at timestamptz not null,
 primary key(restaurant_id,actor_id)
);
alter table private.express_occupant_confirmation enable row level security;
alter table private.express_occupant_confirmation force row level security;
revoke all on private.express_occupant_confirmation from public,anon,authenticated,service_role,resto_service_writer;
grant select,insert,update,delete on private.express_occupant_confirmation to resto_service_writer;
drop policy if exists own_confirmation on private.express_occupant_confirmation;
create policy own_confirmation on private.express_occupant_confirmation to resto_service_writer
 using(restaurant_id=private.staff_restaurant() and actor_id=auth.uid())
 with check(restaurant_id=private.staff_restaurant() and actor_id=auth.uid() and private.current_staff_role()='fb_admin');

-- Called under the venue lock. Use the native fusion graph, then check every
-- member against the entire period, including a physically occupied table.
create or replace function private.express_check_tables_v2(
 p_venue uuid,p_tables uuid[],p_guests integer,p_span tstzrange,p_now timestamptz,p_exclude uuid
) returns void language plpgsql security invoker set search_path='' as $$
declare
 table_id uuid;
 found_tables integer;
 seats integer;
begin
 if p_tables is null or cardinality(p_tables) not between 1 and 4 or array_position(p_tables,null) is not null
 or (select count(distinct t) from unnest(p_tables) t)<>cardinality(p_tables)
 or p_guests is null or p_guests<1 then
  raise exception 'Sélection de tables invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 for table_id in select t from unnest(p_tables) t order by t loop
  perform pg_advisory_xact_lock(hashtextextended(table_id::text,0));
 end loop;
 select count(*),sum(t.seats) into found_tables,seats from public.restaurant_tables t
 join public.restaurant_rooms m on m.id=t.room_id and m.restaurant_id=p_venue and m.active
 where t.id=any(p_tables) and t.restaurant_id=p_venue and t.active;
 if found_tables<>cardinality(p_tables) then
  raise exception 'Une table ou sa salle est indisponible.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 if seats<p_guests or private.check_fusion_selection(p_tables) is distinct from true then
  raise exception 'Fusion non autorisée ou capacité insuffisante.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 if exists(select 1 from public.table_holds h where h.restaurant_id=p_venue
  and h.table_id=any(p_tables) and h.expires_at>p_now and tstzrange(h.starts_at,h.ends_at,'[)')&&p_span) then
  raise exception 'Une table est maintenue.' using errcode='23P01',detail='HOLD_CONFLICT';
 end if;
 if exists(select 1 from public.reservation_tables a join public.reservations r
  on r.id=a.reservation_id and r.restaurant_id=p_venue where a.restaurant_id=p_venue
  and a.table_id=any(p_tables) and r.id is distinct from p_exclude
  and (r.status='seated' or (r.status in ('reserved','confirmed','late','arrived') and tstzrange(r.starts_at,r.ends_at,'[)')&&p_span))) then
  raise exception 'Une table est occupée ou prévue sur ce créneau.' using errcode='23P01',detail='TABLE_CONFLICT';
 end if;
end $$;

create or replace function private.express_seat_v2(
 p_revision text,p_reservation_id uuid,p_expected_status text,p_version uuid,p_tables uuid[],p_changes jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 venue uuid:=private.lock_express_service_v1(p_revision);
 target public.reservations%rowtype;
 stamp timestamptz:=clock_timestamp();
 assigned uuid[];
 moves integer;
 reachable integer;
begin
 select * into target from public.reservations where restaurant_id=venue and id=p_reservation_id for update;
 if not found then raise exception 'Réservation indisponible.' using errcode='42501',detail='FORBIDDEN'; end if;
 if target.edit_version is distinct from p_version or target.status is distinct from p_expected_status
 or target.status not in ('reserved','confirmed','late','arrived') or target.walkin_type is not null then
  raise exception 'La réservation a changé.' using errcode='40001',detail='STALE_VERSION';
 end if;
 if (target.starts_at at time zone 'Europe/Paris')::date<>(stamp at time zone 'Europe/Paris')::date
 or abs(extract(epoch from (target.starts_at-stamp)))>21600 then
  raise exception 'La réservation est hors du service.' using errcode='22023',detail='OUTSIDE_SERVICE';
 end if;
 if jsonb_typeof(p_changes) is distinct from 'array' then
  raise exception 'Placement invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 moves:=jsonb_array_length(p_changes);
 if moves=0 then
  select array_agg(a.table_id order by a.table_id) into assigned from public.reservation_tables a
   where a.restaurant_id=venue and a.reservation_id=target.id;
  if assigned is null or assigned is distinct from array(select t from unnest(p_tables) t order by t) then
   raise exception 'L’attribution prévue a changé.' using errcode='40001',detail='STALE_VERSION';
  end if;
  perform private.express_check_tables_v2(venue,assigned,target.party_size,
   private.rm_ops_seat_span(target.starts_at,target.ends_at,stamp),stamp,target.id);
  update public.reservations set status='seated',seated_at=stamp,updated_at=stamp
   where id=target.id and restaurant_id=venue;
  insert into public.placement_events(restaurant_id,reservation_id,actor_id,action,to_tables)
   values(venue,target.id,auth.uid(),'seat',assigned);
  return jsonb_build_object('seated_at',stamp);
 end if;

 if moves>8 or cardinality(p_tables) is distinct from 1
 or (p_changes->0->>'id') is distinct from target.id::text
 or (p_changes->0->>'to_table') is distinct from p_tables[1]::text then
  raise exception 'Permutation incohérente.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 -- Reachability depends on the original table *and* an overlapping interval.
 -- Moving an unrelated reservation on the same table at another time is refused.
 with recursive plan as (
  select j.*,case when r.id=target.id then private.rm_ops_seat_span(r.starts_at,r.ends_at,stamp)
   else tstzrange(r.starts_at,r.ends_at,'[)') end as span
  from jsonb_to_recordset(p_changes) j(id uuid,from_table uuid,to_table uuid,expected_status text,expected_version uuid)
  join public.reservations r on r.id=j.id and r.restaurant_id=venue
   and r.status=j.expected_status and r.edit_version=j.expected_version
 ), connected(id) as (
  select id from plan where id=target.id
  union
  select child.id from connected c join plan parent on parent.id=c.id
   join plan child on child.from_table=parent.to_table and child.span&&parent.span
 )
 select count(*) into reachable from connected;
 if reachable<>moves then
  raise exception 'Plan périmé ou déplacements indépendants de la cible.' using errcode='40001',detail='STALE_VERSION';
 end if;
 return public.apply_smart_placement_v4(target.id,p_changes,true,false);
end $$;

create or replace function private.express_walkin_v2(
 p_revision text,p_tables uuid[],p_guests integer,p_type text,p_room text,p_confirmation uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 venue uuid:=private.lock_express_service_v1(p_revision);
 stamp timestamptz:=statement_timestamp();
 local_service_date date:=(stamp at time zone 'Europe/Paris')::date;
 finish timestamptz;
 booking uuid;
 room_key text:=nullif(lower(btrim(p_room)),'');
 chosen_tables uuid[]:=array(select t from unnest(p_tables) t order by t);
 conflict_id uuid;
 conflicts integer;
 receipt uuid;
 reason text;
begin
 if p_type is null or p_type not in ('hotel','exterieur')
 or (room_key is not null and (p_type<>'hotel' or room_key !~ '^[0-9]{1,6}[a-z]?$')) then
  raise exception 'Type de client ou numéro de chambre invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 select stamp+make_interval(mins=>duration) into strict finish from public.restaurant_hours where id=1 and restaurant_id=venue for share;
 if private.restaurant_service_open_at_v1(venue,stamp) is distinct from true then
  raise exception 'Service fermé à cette heure.' using errcode='22023',detail='OUTSIDE_SERVICE';
 end if;
 perform private.express_check_tables_v2(venue,chosen_tables,p_guests,tstzrange(stamp,finish,'[)'),stamp,null);
 if p_confirmation is not null then
  select c.conflicting_reservation into conflict_id from private.express_occupant_confirmation c
  where c.restaurant_id=venue and c.actor_id=auth.uid() and c.token=p_confirmation and c.revision=p_revision
   and c.service_date=local_service_date
   and c.room=room_key and c.guests=p_guests and c.tables=chosen_tables and c.expires_at>clock_timestamp();
  if not found then
   raise exception 'Confirmation expirée ou contexte modifié.' using errcode='40001',detail='STALE_VERSION';
  end if;
 end if;

 begin
  -- Even with a receipt, the original protection is checked again before
  -- allowing one intentional exception through the historical v4 routine.
  booking:=public.install_walkin_group_v4(chosen_tables,p_guests,coalesce(room_key,'Client de passage'),p_type,false);
  if p_confirmation is not null then
   raise exception 'Le conflit de chambre a changé.' using errcode='40001',detail='STALE_VERSION';
  end if;
 exception when exclusion_violation then
  get stacked diagnostics reason=pg_exception_detail;
  if reason is distinct from 'ROOM_CONFLICT' or room_key is null or p_type<>'hotel' then raise; end if;
  select count(*),(array_agg(r.id))[1] into conflicts,receipt from public.reservations r
  where r.restaurant_id=venue and lower(btrim(r.hotel_room))=room_key
   and r.status in ('reserved','confirmed','late','arrived','seated')
   and r.starts_at<finish and r.ends_at>stamp;
  if conflicts<>1 then
   raise exception 'Le deuxième occupant ne peut plus être confirmé.' using errcode='23P01',detail='ROOM_LIMIT';
  end if;
  if p_confirmation is null then
   insert into private.express_occupant_confirmation as c(restaurant_id,actor_id,revision,service_date,room,guests,tables,conflicting_reservation,expires_at)
    values(venue,auth.uid(),p_revision,local_service_date,room_key,p_guests,chosen_tables,receipt,clock_timestamp()+interval '60 seconds')
    on conflict(restaurant_id,actor_id) do update set token=gen_random_uuid(),revision=excluded.revision,service_date=excluded.service_date,room=excluded.room,
     guests=excluded.guests,tables=excluded.tables,conflicting_reservation=excluded.conflicting_reservation,expires_at=excluded.expires_at
    returning c.token into p_confirmation;
   return jsonb_build_object('status','room_conflict','token',p_confirmation,'reservation_id',receipt,'revision',p_revision);
  end if;
  if receipt is distinct from conflict_id then
   raise exception 'Le dossier de la chambre a changé.' using errcode='40001',detail='STALE_VERSION';
  end if;
  booking:=public.install_walkin_group_v4(chosen_tables,p_guests,room_key,p_type,true);
 end;
 delete from private.express_occupant_confirmation where restaurant_id=venue and actor_id=auth.uid();
 insert into public.placement_events(restaurant_id,reservation_id,actor_id,action,to_tables,details)
 values(venue,booking,auth.uid(),'seat',chosen_tables,jsonb_build_object('walk_in',p_type,'second_occupant',conflict_id is not null));
 return jsonb_build_object('status','seated','reservation_id',booking);
end $$;

do $ownership$
declare had_create boolean:=has_schema_privilege('resto_service_writer','private','CREATE');
begin
 if not had_create then grant create on schema private to resto_service_writer; end if;
 alter function private.express_check_tables_v2(uuid,uuid[],integer,tstzrange,timestamptz,uuid) owner to resto_service_writer;
 alter function private.express_seat_v2(text,uuid,text,uuid,uuid[],jsonb) owner to resto_service_writer;
 alter function private.express_walkin_v2(text,uuid[],integer,text,text,uuid) owner to resto_service_writer;
 if not had_create then revoke create on schema private from resto_service_writer; end if;
end
$ownership$;
revoke all on function private.express_check_tables_v2(uuid,uuid[],integer,tstzrange,timestamptz,uuid)
 from public,anon,authenticated,service_role;

create or replace function public.express_seat_v2(p_revision text,p_reservation_id uuid,p_expected_status text,p_version uuid,p_tables uuid[],p_changes jsonb)
returns jsonb language sql security invoker set search_path='' as $$
 select private.express_seat_v2($1,$2,$3,$4,$5,$6);
$$;
create or replace function public.express_walkin_v2(p_revision text,p_tables uuid[],p_guests integer,p_type text,p_room text,p_confirmation uuid)
returns jsonb language sql security invoker set search_path='' as $$
 select private.express_walkin_v2($1,$2,$3,$4,$5,$6);
$$;
revoke all on function public.express_seat_v2(text,uuid,text,uuid,uuid[],jsonb),
 public.express_walkin_v2(text,uuid[],integer,text,text,uuid),
 private.express_seat_v2(text,uuid,text,uuid,uuid[],jsonb),
 private.express_walkin_v2(text,uuid[],integer,text,text,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.express_seat_v2(text,uuid,text,uuid,uuid[],jsonb),
 public.express_walkin_v2(text,uuid[],integer,text,text,uuid),
 private.express_seat_v2(text,uuid,text,uuid,uuid[],jsonb),
 private.express_walkin_v2(text,uuid[],integer,text,text,uuid)
 to authenticated;

create or replace function public.service_sync_state_v1()
returns jsonb language sql security invoker set search_path='' as $$
 select jsonb_set(jsonb_set(jsonb_set(state,'{capabilities,quick_release}','1'::jsonb),
  '{capabilities,express_service}','1'::jsonb),'{capabilities,express_service_v2}','1'::jsonb)
 from (select private.rm012_sync_api() as state) snapshot;
$$;
notify pgrst,'reload schema';

-- ===== 5. RM-OPS-04 — clients installés, noms des passages =====
set local lock_timeout = '3s';
set local statement_timeout = '60s';

do $preflight$
begin
 if to_regprocedure('private.express_walkin_v2(text,uuid[],integer,text,text,uuid)') is null
 or to_regprocedure('private.express_check_tables_v2(uuid,uuid[],integer,tstzrange,timestamptz,uuid)') is null
 or to_regprocedure('public.quick_release_v1(uuid,uuid,uuid[],boolean)') is null
 or to_regprocedure('private.lock_express_service_v1(text)') is null
 or (select rolbypassrls or rolsuper from pg_roles where rolname='resto_service_writer') is distinct from false then
  raise exception 'Contrat B3 ou rôle interne incompatible.';
 end if;
end
$preflight$;

alter table private.express_occupant_confirmation add column if not exists ops04_name text, add column if not exists ops04_named_token uuid;
create table if not exists private.express_installed_confirmation (
 restaurant_id uuid not null,
 actor_id uuid not null,
 token uuid not null,
 draft jsonb not null,
 expires_at timestamptz not null,
 primary key (restaurant_id, actor_id)
);
alter table private.express_installed_confirmation enable row level security;
alter table private.express_installed_confirmation force row level security;
revoke all on private.express_installed_confirmation from public,anon,authenticated,service_role;
grant select,insert,update,delete on private.express_installed_confirmation to resto_service_writer;
drop policy if exists express_installed_own_confirmation on private.express_installed_confirmation;
create policy express_installed_own_confirmation on private.express_installed_confirmation to resto_service_writer
 using (restaurant_id=private.staff_restaurant() and actor_id=auth.uid() and private.current_staff_role()='fb_admin')
 with check (restaurant_id=private.staff_restaurant() and actor_id=auth.uid() and private.current_staff_role()='fb_admin');

create or replace function private.express_named_walkin_v1(
 p_revision text,p_tables uuid[],p_guests integer,p_type text,p_room text,p_confirmation uuid,p_name text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 venue uuid:=private.lock_express_service_v1(p_revision);
 guest text:=nullif(btrim(p_name),'');
 result jsonb;
begin
 if length(guest)>120 then
  raise exception 'Nom trop long.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 if p_confirmation is not null and not exists (
  select 1 from private.express_occupant_confirmation c
  where c.restaurant_id=venue and c.actor_id=auth.uid() and c.token=p_confirmation and c.ops04_named_token=c.token and c.ops04_name=coalesce(guest,'')
 ) then
  raise exception 'Le nom ou la confirmation a changé.' using errcode='40001',detail='STALE_VERSION';
 end if;
 result:=private.express_walkin_v2(p_revision,p_tables,p_guests,p_type,p_room,p_confirmation);
 if result->>'status'='room_conflict' then
  update private.express_occupant_confirmation set ops04_name=coalesce(guest,''),ops04_named_token=token
   where restaurant_id=venue and actor_id=auth.uid() and token=(result->>'token')::uuid;
 elsif guest is not null then
  update public.reservations set guest_name=guest,updated_at=clock_timestamp()
   where restaurant_id=venue and id=(result->>'reservation_id')::uuid;
 end if;
 return result;
end $$;

create or replace function private.express_edit_installed_v1(
 p_revision text,p_id uuid,p_version uuid,p_name text,p_room text,p_type text,p_guests integer,
 p_destination uuid[],p_confirmation uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 venue uuid:=private.lock_express_service_v1(p_revision);
 target public.reservations%rowtype;
 hours public.restaurant_hours%rowtype;
 stamp timestamptz:=clock_timestamp();
 local_now timestamp:=stamp at time zone 'Europe/Paris';
 local_start timestamp;
 shifts jsonb;
 guest text:=nullif(btrim(p_name),'');
 room_key text:=nullif(lower(btrim(p_room)),'');
 old_room text;
 assigned uuid[];
 destination uuid[];
 table_key uuid;
 duration interval;
 conflicts integer;
 conflicting_id uuid;
 conflict_request jsonb;
 receipt uuid;
 moved boolean;
begin
 if length(guest)>120 or p_type is null or p_type not in ('hotel','exterieur')
 or p_guests is null or p_guests not between 1 and 40
 or (room_key is not null and (p_type<>'hotel' or room_key !~ '^[0-9]{1,6}[a-z]?$')) then
  raise exception 'Identité ou nombre de couverts invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 select * into target from public.reservations where restaurant_id=venue and id=p_id for update;
 if not found then raise exception 'Dossier indisponible.' using errcode='42501',detail='FORBIDDEN'; end if;
 if target.status<>'seated' or p_version is null or target.edit_version is distinct from p_version then
  raise exception 'Le dossier a changé.' using errcode='40001',detail='STALE_VERSION';
 end if;
 local_start:=target.starts_at at time zone 'Europe/Paris';
 select * into strict hours from public.restaurant_hours where restaurant_id=venue and id=1 for share;
 shifts:=case when hours.weekly_schedule is not null then
  hours.weekly_schedule->(array['monday','tuesday','wednesday','thursday','friday','saturday','sunday'])[extract(isodow from local_now)::int]
 else jsonb_build_object(
  'lunch',jsonb_build_object('enabled',hours.lunch_enabled and not (
   (extract(isodow from local_now)=6 and hours.saturday_lunch_closed) or
   (extract(isodow from local_now)=7 and hours.sunday_lunch_closed)),
   'start',hours.lunch_start,'end',hours.lunch_end),
  'dinner',jsonb_build_object('enabled',hours.dinner_enabled,'start',hours.dinner_start,'end',hours.dinner_end)) end;
 if local_start::date<>local_now::date or not exists(
  select 1 from jsonb_each(shifts) as shift(name,spec)
  where name in ('lunch','dinner') and (spec->>'enabled')::boolean
   and local_start::time between (spec->>'start')::time and (spec->>'end')::time
   and local_now::time between (spec->>'start')::time and (spec->>'end')::time
 ) then
  raise exception 'Dossier hors du service actuel.' using errcode='22023',detail='OUTSIDE_SERVICE';
 end if;

 select array_agg(a.table_id order by a.table_id) into assigned from public.reservation_tables a
  where a.restaurant_id=venue and a.reservation_id=p_id;
 destination:=case when p_destination is null then assigned else array(select t from unnest(p_destination) t order by t) end;
 moved:=destination is distinct from assigned;
 for table_key in select distinct t from unnest(assigned||destination) t where t is not null order by t loop
  perform pg_advisory_xact_lock(hashtextextended(table_key::text,0));
 end loop;
 duration:=target.ends_at-target.starts_at;
 perform private.express_check_tables_v2(venue,destination,p_guests,
  case when moved then tstzrange(stamp,greatest(stamp+interval '1 minute',coalesce(target.seated_at,target.starts_at)+duration),'[)')
       else 'empty'::tstzrange end,stamp,p_id);

 old_room:=nullif(lower(btrim(target.hotel_room)),'');
 if room_key is not null and room_key is distinct from old_room then
  perform pg_advisory_xact_lock(hashtextextended('hotel-room:'||venue::text||':'||room_key,0));
  select count(*),(array_agg(r.id))[1] into conflicts,conflicting_id
   from public.reservations r where r.restaurant_id=venue and r.id<>p_id and lower(btrim(r.hotel_room))=room_key
   and (r.status='seated' or (r.status in ('reserved','confirmed','late','arrived')
    and r.starts_at<greatest(target.ends_at,coalesce(target.seated_at,target.starts_at)+duration,stamp+interval '1 minute')
    and r.ends_at>least(target.starts_at,stamp)));
  if conflicts>1 then
   raise exception 'Deux occupants sont déjà enregistrés.' using errcode='23P01',detail='ROOM_LIMIT';
  end if;
 end if;
 if conflicts=1 then
  conflict_request:=jsonb_build_array(p_revision,p_id,p_version,guest,room_key,p_type,p_guests,destination,conflicting_id,
   (stamp at time zone 'Europe/Paris')::date);
  if p_confirmation is null then
   insert into private.express_installed_confirmation as c(restaurant_id,actor_id,token,draft,expires_at)
    values(venue,auth.uid(),gen_random_uuid(),conflict_request,clock_timestamp()+interval '60 seconds')
    on conflict(restaurant_id,actor_id) do update set token=excluded.token,draft=excluded.draft,expires_at=excluded.expires_at
    returning c.token into receipt;
   return jsonb_build_object('status','room_conflict','token',receipt,'reservation_id',conflicting_id,'revision',p_revision);
  end if;
  delete from private.express_installed_confirmation where restaurant_id=venue and actor_id=auth.uid()
   and token=p_confirmation and draft=conflict_request and expires_at>clock_timestamp();
  if not found then
   raise exception 'La confirmation a changé ou expiré.' using errcode='40001',detail='STALE_VERSION';
  end if;
 elsif p_confirmation is not null then
  raise exception 'Le conflit de chambre a changé.' using errcode='40001',detail='STALE_VERSION';
 end if;

 update public.reservations set guest_name=coalesce(guest,'Client de passage'),hotel_room=room_key,party_size=p_guests,
  walkin_type=case when target.walkin_type is not null then p_type end,
  notes=case when target.walkin_type is not null then target.notes
   else concat_ws(E'\n',nullif(regexp_replace(coalesce(target.notes,''),'(?n)^[ \t]*\[RESTOMANAGER:(HOTEL|EXTERIEUR)\][ \t\r]*$\n?','','g'),''),
    case when p_type='hotel' then '[RESTOMANAGER:HOTEL]' else '[RESTOMANAGER:EXTERIEUR]' end) end,
  updated_at=stamp
  where id=p_id and restaurant_id=venue;
 if moved then
  delete from public.reservation_tables where reservation_id=p_id and restaurant_id=venue;
  insert into public.reservation_tables(reservation_id,table_id,restaurant_id)
   select p_id,t,venue from unnest(destination) t;
 end if;
 insert into public.placement_events(restaurant_id,reservation_id,actor_id,action,from_tables,to_tables,details)
  values(venue,p_id,auth.uid(),case when moved then 'move_seated' else 'reassign' end,assigned,destination,
   jsonb_build_object('installed_edit',true,'name_changed',target.guest_name is distinct from coalesce(guest,'Client de passage'),
    'room_changed',old_room is distinct from room_key,'guests_before',target.party_size,'guests_after',p_guests,
    'second_occupant',p_confirmation is not null));
 return jsonb_build_object('status','updated','reservation_id',p_id);
end $$;

do $ownership$
declare had_create boolean:=has_schema_privilege('resto_service_writer','private','CREATE');
begin
 if not had_create then grant create on schema private to resto_service_writer; end if;
 alter function private.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text) owner to resto_service_writer;
 alter function private.express_edit_installed_v1(text,uuid,uuid,text,text,text,integer,uuid[],uuid) owner to resto_service_writer;
 if not had_create then revoke create on schema private from resto_service_writer; end if;
end
$ownership$;

create or replace function public.express_named_walkin_v1(
 p_revision text,p_tables uuid[],p_guests integer,p_type text,p_room text,p_confirmation uuid,p_name text
) returns jsonb language sql security invoker set search_path='' as $$
 select private.express_named_walkin_v1($1,$2,$3,$4,$5,$6,$7);
$$;
create or replace function public.express_edit_installed_v1(
 p_revision text,p_id uuid,p_version uuid,p_name text,p_room text,p_type text,p_guests integer,
 p_destination uuid[],p_confirmation uuid
) returns jsonb language sql security invoker set search_path='' as $$
 select private.express_edit_installed_v1($1,$2,$3,$4,$5,$6,$7,$8,$9);
$$;
revoke all on function public.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text),
 private.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text),
 public.express_edit_installed_v1(text,uuid,uuid,text,text,text,integer,uuid[],uuid),
 private.express_edit_installed_v1(text,uuid,uuid,text,text,text,integer,uuid[],uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text),
 private.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text),
 public.express_edit_installed_v1(text,uuid,uuid,text,text,text,integer,uuid[],uuid),
 private.express_edit_installed_v1(text,uuid,uuid,text,text,text,integer,uuid[],uuid)
 to authenticated;

create or replace function public.service_sync_state_v1()
returns jsonb language sql security invoker set search_path='' as $$
 select jsonb_set(jsonb_set(jsonb_set(jsonb_set(state,'{capabilities,quick_release}','1'::jsonb),
  '{capabilities,express_service}','1'::jsonb),'{capabilities,express_service_v2}','1'::jsonb),
  '{capabilities,express_installed}','1'::jsonb)
 from (select private.rm012_sync_api() as state) snapshot;
$$;
notify pgrst,'reload schema';

-- ===== 6. RM-OPS-05.1 — contrat de placement versionné express_placement_v3, capacité express_operations (#307) =====
set local lock_timeout='3s';
set local statement_timeout='60s';

do $prerequisites$
begin
 if to_regprocedure('private.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text)') is null
 or to_regprocedure('public.apply_smart_placement_v4(uuid,jsonb,boolean,boolean)') is null
 or to_regprocedure('private.express_seat_v2(text,uuid,text,uuid,uuid[],jsonb)') is null
 or strpos(pg_get_functiondef('public.service_sync_state_v1()'::regprocedure),'express_installed')=0
 or coalesce(strpos(pg_get_functiondef(to_regprocedure('public.apply_smart_placement_v3(uuid,jsonb)')),
   'private.lock_restaurant_mutation_v1()'),0)=0
 or (select rolsuper or rolbypassrls from pg_roles where rolname='resto_service_writer') is distinct from false then
  raise exception 'B3 et RM-OPS-04 doivent être actifs avant RM-OPS-05.1.';
 end if;
end
$prerequisites$;

create table if not exists private.express_placement_confirmation (
 restaurant_id uuid not null,
 actor_id uuid not null,
 token uuid not null default gen_random_uuid(),
 request jsonb not null,
 conflicting_reservation uuid not null,
 expires_at timestamptz not null,
 primary key (restaurant_id,actor_id)
);
alter table private.express_placement_confirmation enable row level security;
alter table private.express_placement_confirmation force row level security;
revoke all on private.express_placement_confirmation from public,anon,authenticated,service_role,resto_service_writer;
grant select,insert,update,delete on private.express_placement_confirmation to resto_service_writer;
drop policy if exists own_placement_confirmation on private.express_placement_confirmation;
create policy own_placement_confirmation on private.express_placement_confirmation to resto_service_writer
 using (restaurant_id=private.staff_restaurant() and actor_id=auth.uid() and private.current_staff_role()='fb_admin')
 with check (restaurant_id=private.staff_restaurant() and actor_id=auth.uid() and private.current_staff_role()='fb_admin');

create or replace function private.express_placement_v3(
 p_revision text,p_mode text,p_target uuid,p_tables uuid[],p_changes jsonb,
 p_allow_room_change boolean,p_walkin jsonb,p_confirmation uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 venue uuid:=private.lock_express_service_v1(p_revision);
 stamp timestamptz:=clock_timestamp();
 within_service tstzrange;
 target public.reservations%rowtype;
 move_count integer;
 reachable integer;
 booking_root uuid;
 live_revision text;
 receipt jsonb;
 challenge jsonb;
 conflict_id uuid;
 expected_conflict uuid;
 token uuid;
 guests integer;
 room text;
 client_type text;
 client_name text;
 draft jsonb;
begin
 if p_mode is null or p_mode not in ('seat','reassign','walk-in') or p_allow_room_change is null
 or jsonb_typeof(p_changes) is distinct from 'array' or p_tables is null
 or cardinality(p_tables) not between 1 and 4 or array_position(p_tables,null) is not null
 or cardinality(p_tables)<>(select count(distinct t) from unnest(p_tables) t) then
  raise exception 'Placement invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 move_count:=jsonb_array_length(p_changes);
 if move_count>8 or (p_mode='walk-in' and move_count not between 1 and 7)
 or (p_mode='reassign' and move_count<1)
 or (p_mode<>'walk-in' and (p_target is null or p_walkin is not null or p_confirmation is not null))
 or (p_mode='walk-in' and (p_target is not null or jsonb_typeof(p_walkin) is distinct from 'object')) then
  raise exception 'Réaffectation invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 if p_mode<>'walk-in' then
  select * into target from public.reservations where restaurant_id=venue and id=p_target for update;
  if not found then raise exception 'Réservation indisponible.' using errcode='42501',detail='FORBIDDEN'; end if;
  if target.walkin_type is not null or target.status not in ('reserved','confirmed','late','arrived')
   or (p_mode='reassign' and target.status='arrived') then
   raise exception 'Le statut de cette réservation a changé.' using errcode='40001',detail='STALE_VERSION';
  end if;
  if abs(extract(epoch from (target.starts_at-stamp)))>21600 then
   raise exception 'Réservation hors du service.' using errcode='22023',detail='OUTSIDE_SERVICE';
  end if;
  if move_count=0 then
   perform private.express_check_tables_v2(venue,p_tables,target.party_size,
    private.rm_ops_seat_span(target.starts_at,target.ends_at,stamp),stamp,target.id);
   if array(select t from unnest(p_tables) t order by t) is distinct from
     array(select a.table_id from public.reservation_tables a where a.restaurant_id=venue and a.reservation_id=p_target order by a.table_id) then
    raise exception 'L’attribution a changé.' using errcode='40001',detail='STALE_VERSION';
   end if;
   update public.reservations set status='seated',seated_at=stamp,updated_at=stamp where restaurant_id=venue and id=p_target;
   insert into public.placement_events(restaurant_id,reservation_id,actor_id,action,to_tables)
    values(venue,p_target,auth.uid(),'seat',p_tables);
   return jsonb_build_object('seated_at',stamp);
  end if;
  if cardinality(p_tables)<>1 or (p_changes->0->>'id') is distinct from p_target::text
   or (p_changes->0->>'to_table') is distinct from p_tables[1]::text then
   raise exception 'Cible de permutation invalide.' using errcode='22023',detail='INVALID_INPUT';
  end if;
  within_service:=case when p_mode='seat' then private.rm_ops_seat_span(target.starts_at,target.ends_at,stamp)
   else tstzrange(target.starts_at,target.ends_at,'[)') end;
 else
  select tstzrange(stamp,stamp+make_interval(mins=>duration),'[)') into strict within_service
   from public.restaurant_hours where id=1 and restaurant_id=venue for share;
  guests:=(p_walkin->>'guests')::integer;
  room:=nullif(lower(btrim(p_walkin->>'room')),'');
  client_type:=p_walkin->>'type';
  client_name:=nullif(btrim(p_walkin->>'name'),'');
  if guests is null or guests not between 1 and 40 or client_type is null or client_type not in ('hotel','exterieur')
   or not coalesce(private.restaurant_service_open_at_v1(venue,stamp),false) then
   raise exception 'Passage invalide ou service fermé.' using errcode='22023',detail='INVALID_INPUT';
  end if;
  draft:=jsonb_build_array(p_revision,p_tables,p_changes,p_allow_room_change,guests,client_type,room,client_name);
  if p_confirmation is not null then
   select c.conflicting_reservation into expected_conflict from private.express_placement_confirmation c
    where c.restaurant_id=venue and c.actor_id=auth.uid() and c.token=p_confirmation
      and c.request=draft and c.expires_at>stamp;
   if not found then raise exception 'Confirmation expirée ou dossier modifié.' using errcode='40001',detail='STALE_VERSION'; end if;
  end if;
 end if;

 -- Every move must still describe its actual origin, status and version.
 -- Only records reached by overlapping the target or another reached move qualify.
 with recursive plan as (
  select j.*,case when j.id=p_target then within_service else tstzrange(r.starts_at,r.ends_at,'[)') end as span
  from jsonb_to_recordset(p_changes) j(id uuid,from_table uuid,to_table uuid,expected_status text,expected_version uuid)
  join public.reservations r on r.id=j.id and r.restaurant_id=venue and r.status=j.expected_status
   and r.edit_version=j.expected_version and r.walkin_type is null
   and (r.status in ('reserved','confirmed','late') or (p_mode='seat' and j.id=p_target and r.status='arrived'))
  join public.reservation_tables a on a.restaurant_id=venue and a.reservation_id=r.id and a.table_id=j.from_table
  join public.restaurant_tables origin on origin.id=j.from_table and origin.restaurant_id=venue
  join public.restaurant_tables dest on dest.id=j.to_table and dest.restaurant_id=venue
  where (p_allow_room_change or origin.room_id=dest.room_id)
   and (p_mode<>'walk-in' or j.to_table<>all(p_tables))
 ), connected(id) as (
  select id from plan where id=p_target or (p_mode='walk-in' and from_table=any(p_tables) and span&&within_service)
  union
  select child.id from connected c join plan parent on parent.id=c.id
   join plan child on child.from_table=parent.to_table and child.span&&parent.span
 )
 select count(*),(array_agg(c.id order by c.id))[1] into reachable,booking_root from connected c;
 if reachable<>move_count then
  raise exception 'Plan périmé, non confirmé ou indépendant de la cible.' using errcode='40001',detail='STALE_VERSION';
 end if;
 if p_mode<>'walk-in' then
  return public.apply_smart_placement_v4(p_target,p_changes,p_mode='seat',p_allow_room_change);
 end if;

 -- A duplicate hotel room needs the existing distinct-occupant confirmation.
 -- The savepoint rolls back tentative moves and the underlying receipt before
 -- issuing a receipt specifically bound to this plan and this actor.
 begin
  perform public.apply_smart_placement_v4(booking_root,p_changes,false,p_allow_room_change);
  live_revision:=private.rm012_sync_api()->>'revision';
  receipt:=private.express_named_walkin_v1(live_revision,p_tables,guests,client_type,room,null,client_name);
  if receipt->>'status'='room_conflict' then
   conflict_id:=(receipt->>'reservation_id')::uuid;
   if p_confirmation is null then raise exception 'RM_OPS_05_1_OCCUPANT' using errcode='P0551'; end if;
   if conflict_id is distinct from expected_conflict then
    raise exception 'Le dossier de la chambre a changé.' using errcode='40001',detail='STALE_VERSION';
   end if;
   receipt:=private.express_named_walkin_v1(live_revision,p_tables,guests,client_type,room,(receipt->>'token')::uuid,client_name);
  elsif p_confirmation is not null then
   raise exception 'Le conflit de chambre a changé.' using errcode='40001',detail='STALE_VERSION';
  end if;
 exception when sqlstate 'P0551' then
  challenge:=jsonb_build_object('status','room_conflict','reservation_id',conflict_id,'revision',p_revision);
 end;
 if challenge is not null then
  insert into private.express_placement_confirmation as c(restaurant_id,actor_id,request,conflicting_reservation,expires_at)
   values(venue,auth.uid(),draft,conflict_id,clock_timestamp()+interval '60 seconds')
   on conflict(restaurant_id,actor_id) do update set token=gen_random_uuid(),request=excluded.request,
    conflicting_reservation=excluded.conflicting_reservation,expires_at=excluded.expires_at
   returning c.token into token;
  return challenge||jsonb_build_object('token',token);
 end if;
 delete from private.express_placement_confirmation where restaurant_id=venue and actor_id=auth.uid();
 return receipt;
end $$;

do $ownership$
declare had_create boolean:=has_schema_privilege('resto_service_writer','private','CREATE');
begin
 if not had_create then grant create on schema private to resto_service_writer; end if;
 alter function private.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid) owner to resto_service_writer;
 if not had_create then revoke create on schema private from resto_service_writer; end if;
end
$ownership$;

create or replace function public.express_placement_v3(
 p_revision text,p_mode text,p_target uuid,p_tables uuid[],p_changes jsonb,
 p_allow_room_change boolean,p_walkin jsonb,p_confirmation uuid
) returns jsonb language sql security invoker set search_path='' as $$
 select private.express_placement_v3($1,$2,$3,$4,$5,$6,$7,$8);
$$;
revoke all on function private.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid),
 public.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function private.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid),
 public.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid) to authenticated;

create or replace function public.service_sync_state_v1()
returns jsonb language sql security invoker set search_path='' as $$
 select jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(state,'{capabilities,quick_release}','1'::jsonb),
  '{capabilities,express_service}','1'::jsonb),'{capabilities,express_service_v2}','1'::jsonb),
  '{capabilities,express_installed}','1'::jsonb),'{capabilities,express_operations}','1'::jsonb)
 from (select private.rm012_sync_api() as state) snapshot;
$$;
notify pgrst,'reload schema';

-- ===== 7. Première affectation d'une réservation sans table express_first_seat_v1, capacité express_first_seat (#308) =====
set local lock_timeout='3s';
set local statement_timeout='60s';

do $prerequisites$
begin
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.service_sync_state_v1()')
  and md5(prosrc) in ('e40689a84c4a4eaac9bbc5ce5eca8226','356a908756294000aefbd10f5bc57eb0'))
 or to_regprocedure('private.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid)') is null
 or to_regprocedure('private.lock_express_service_v1(text)') is null
 or to_regprocedure('private.express_check_tables_v2(uuid,uuid[],integer,tstzrange,timestamptz,uuid)') is null
 or to_regprocedure('private.rm_ops_seat_span(timestamptz,timestamptz,timestamptz)') is null
 or (select rolsuper or rolbypassrls from pg_roles where rolname='resto_service_writer') is distinct from false then
  raise exception 'Prérequis de la première affectation non conformes. Vérifiez le préflight DEV.';
 end if;
end
$prerequisites$;

create or replace function private.express_first_seat_v1(
 p_revision text,p_reservation_id uuid,p_expected_status text,p_version uuid,p_table uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 venue uuid:=private.lock_express_service_v1(p_revision);
 target public.reservations%rowtype;
 stamp timestamptz:=clock_timestamp();
begin
 select * into target from public.reservations
 where restaurant_id=venue and id=p_reservation_id for update;
 if not found then
  raise exception 'Réservation indisponible.' using errcode='42501',detail='FORBIDDEN';
 end if;
 if target.edit_version is distinct from p_version or target.status is distinct from p_expected_status
 or target.status not in ('reserved','confirmed','late','arrived') or target.walkin_type is not null
 or exists(select 1 from public.reservation_tables a where a.restaurant_id=venue and a.reservation_id=target.id) then
  raise exception 'Le statut ou l’attribution de cette réservation a changé.' using errcode='40001',detail='STALE_VERSION';
 end if;
 if abs(extract(epoch from (target.starts_at-stamp)))>21600 then
  raise exception 'Réservation hors du service.' using errcode='22023',detail='OUTSIDE_SERVICE';
 end if;
 perform private.express_check_tables_v2(venue,array[p_table],target.party_size,
  private.rm_ops_seat_span(target.starts_at,target.ends_at,stamp),stamp,target.id);

 insert into public.reservation_tables(restaurant_id,reservation_id,table_id) values(venue,target.id,p_table);
 update public.reservations set status='seated',seated_at=stamp,updated_at=stamp
 where restaurant_id=venue and id=target.id;
 insert into public.placement_events(restaurant_id,reservation_id,actor_id,action,to_tables,details)
 values(venue,target.id,auth.uid(),'seat',array[p_table],jsonb_build_object('first_assignment',true));
 return jsonb_build_object('seated_at',stamp);
end $$;

do $ownership$
declare had_create boolean:=has_schema_privilege('resto_service_writer','private','CREATE');
begin
 if not had_create then grant create on schema private to resto_service_writer; end if;
 alter function private.express_first_seat_v1(text,uuid,text,uuid,uuid) owner to resto_service_writer;
 if not had_create then revoke create on schema private from resto_service_writer; end if;
end
$ownership$;

create or replace function public.express_first_seat_v1(
 p_revision text,p_reservation_id uuid,p_expected_status text,p_version uuid,p_table uuid
) returns jsonb language sql security invoker set search_path='' as $$
 select private.express_first_seat_v1($1,$2,$3,$4,$5);
$$;
revoke all on function private.express_first_seat_v1(text,uuid,text,uuid,uuid),
 public.express_first_seat_v1(text,uuid,text,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function private.express_first_seat_v1(text,uuid,text,uuid,uuid),
 public.express_first_seat_v1(text,uuid,text,uuid,uuid) to authenticated;

create or replace function public.service_sync_state_v1()
returns jsonb language sql security invoker set search_path='' as $$
 select jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(state,'{capabilities,quick_release}','1'::jsonb),
  '{capabilities,express_service}','1'::jsonb),'{capabilities,express_service_v2}','1'::jsonb),
  '{capabilities,express_installed}','1'::jsonb),'{capabilities,express_operations}','1'::jsonb),
  '{capabilities,express_first_seat}','1'::jsonb)
 from (select private.rm012_sync_api() as state) snapshot;
$$;
notify pgrst,'reload schema';

do $rm_release_04_postconditions$
declare missing text;
begin
 select string_agg(signature,', ') into missing
  from unnest(array[
   'public.apply_smart_placement_v4(uuid,jsonb,boolean,boolean)','public.quick_release_v1(uuid,uuid,uuid[],boolean)',
   'public.express_seat_v1(text,uuid,text,uuid,jsonb)','public.express_walkin_v1(text,uuid,integer,text,text)',
   'public.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid)',
   'private.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid)',
   'public.express_first_seat_v1(text,uuid,text,uuid,uuid)','private.express_first_seat_v1(text,uuid,text,uuid,uuid)'
  ]) signature
  where to_regprocedure(signature) is null;
 if missing is not null or to_regclass('public.placement_events') is null or to_regclass('private.express_placement_confirmation') is null then
  raise exception 'RM-RELEASE-04 : installation incomplète (%).',coalesce(missing,'public.placement_events / private.express_placement_confirmation');
 end if;
 if not exists(select 1 from pg_class where oid='private.express_placement_confirmation'::regclass and relrowsecurity and relforcerowsecurity)
  or has_function_privilege('anon','public.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid)','execute') then
  raise exception 'RM-RELEASE-04 : RLS forcée ou fermeture anonyme absente sur RM-OPS-05.1.';
 end if;
 if has_function_privilege('anon','public.express_first_seat_v1(text,uuid,text,uuid,uuid)','execute')
  or has_function_privilege('service_role','public.express_first_seat_v1(text,uuid,text,uuid,uuid)','execute')
  or not exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid='private.express_first_seat_v1(text,uuid,text,uuid,uuid)'::regprocedure
   and p.prosecdef and r.rolname='resto_service_writer' and not r.rolsuper and not r.rolbypassrls) then
  raise exception 'RM-RELEASE-04 : contrat de première affectation mal protégé (#308).';
 end if;
 if has_schema_privilege('resto_service_writer','public','CREATE') or has_schema_privilege('resto_service_writer','private','CREATE') then
  raise exception 'RM-RELEASE-04 : resto_service_writer ne doit pas pouvoir créer d''objets.';
 end if;
end
$rm_release_04_postconditions$;

commit;
