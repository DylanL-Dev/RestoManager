-- LF-OPS-P0 (#404) — « Je l’accompagne » partagé entre Coup de feu du Restaurant et postes PIN.
-- PROPOSITION NON APPLIQUÉE. Aucune exécution sur un projet hébergé (DEV, V3, PROD) sans
-- autorisation distincte de Dylan, après intégration de #395 et préflight du catalogue DEV.
-- Ce fichier n’active rien : la capacité `express_escort_hold` n’est PAS ajoutée à
-- service_sync_state_v1 ; l’interface reste donc sans bouton tant que l’activation n’est pas décidée.
--
-- Principes
-- * Un seul verrou métier : la table existante employee_isolation_private.employee_claims
--   (clé primaire reservation_id = exclusivité atomique). Aucune nouvelle table, aucune RPC
--   technique exposée aux postes PIN, aucun jeton partagé.
-- * Titulaire = session PIN (token_hash, contrat existant) OU Restaurant partagé
--   (auth.uid() + identifiant d’appareil), jamais les deux.
-- * La prise en charge ne change ni le statut ni la version de la réservation :
--   réservation confirmée → prise en charge → installation → installé → libération,
--   sans étape « Arrivé » imposée.
-- * Une garde unique sur public.reservations refuse toute installation (quel que soit le
--   chemin : express_seat_v2, express_placement_v3, first_seat, rm_release05_install,
--   act du poste PIN) pendant qu’une autre identité tient une prise en charge vivante.
-- * Double installation : déjà impossible par edit_version + statut sous verrou de ligne ;
--   la garde ajoute le refus de concurrence entre identités.

begin;
set local lock_timeout='3s';
set local statement_timeout='60s';

do $prerequisites$
begin
 if to_regclass('employee_isolation_private.employee_claims') is null
 or to_regclass('employee_isolation_private.employee_sessions') is null
 or to_regprocedure('private.lock_express_service_v1(text)') is null
 or to_regprocedure('private.rm012_sync_api()') is null
 or to_regprocedure('private.staff_restaurant()') is null
 or to_regprocedure('private.current_staff_role()') is null
 or to_regprocedure('employee_isolation_private.act(bytea,bytea,text,uuid,uuid)') is null
 or to_regclass('public.restaurant_service_changes') is null then
  raise exception 'Préflight LF-OPS-P0 : contrat employé ou Coup de feu v2 absent.';
 end if;
end
$prerequisites$;

-- 1. Titulaire « Restaurant partagé » sur la table existante.
alter table employee_isolation_private.employee_claims
 alter column token_hash drop not null,
 add column staff_user uuid,
 add column staff_device uuid,
 add column claimed_at timestamptz not null default clock_timestamp(),
 add constraint employee_claims_one_holder check (
  (token_hash is not null and staff_user is null and staff_device is null)
  or (token_hash is null and staff_user is not null and staff_device is not null));

-- 2. Prise en charge vivante (même définition de vie que act pour les postes PIN).
create function employee_isolation_private.live_claim_v1(p_reservation uuid,p_at timestamptz)
returns table(kind text,token_hash bytea,staff_user uuid,staff_device uuid,expires_at timestamptz)
language sql stable security definer set search_path='' as $$
 select case when c.token_hash is null then 'staff' else 'post' end,c.token_hash,c.staff_user,c.staff_device,c.expires_at
 from employee_isolation_private.employee_claims c
 left join employee_isolation_private.employee_sessions s on s.token_hash=c.token_hash
 left join employee_isolation_private.employee_profiles e on e.id=s.employee_id
 where c.reservation_id=p_reservation and c.expires_at>p_at
  and (c.token_hash is null or (s.revoked_at is null and s.expires_at>p_at and e.revoked_at is null))
$$;

-- 3. Exclusivité : une prise en charge vivante n’est jamais réécrite par une autre identité.
--    act (poste PIN) écrit « on conflict do update » : la garde lève check_violation,
--    que act traduit déjà en {"ok":false,"code":"conflict"}.
create function employee_isolation_private.claims_exclusive_v1()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if old.expires_at>clock_timestamp()
 and (old.token_hash is distinct from new.token_hash or old.staff_user is distinct from new.staff_user
  or old.staff_device is distinct from new.staff_device)
 and exists(select from employee_isolation_private.live_claim_v1(old.reservation_id,clock_timestamp())) then
  raise exception 'Un autre poste accompagne ce client.' using errcode='23514',detail='CLAIMED_ELSEWHERE';
 end if;
 return new;
end $$;
create trigger employee_claims_exclusive_v1 before update on employee_isolation_private.employee_claims
 for each row execute function employee_isolation_private.claims_exclusive_v1();

-- 4. Synchronisation : toute prise en charge (PIN ou partagée) avance la révision du service.
--    Aucun contenu dans Realtime : les postes relisent la liste autorisée par RPC.
create function employee_isolation_private.claims_revision_v1()
returns trigger language plpgsql security definer set search_path='' as $$
declare venue uuid;
begin
 select r.restaurant_id into venue from public.reservations r
  where r.id=coalesce(new.reservation_id,old.reservation_id);
 if venue is not null then
  insert into public.restaurant_service_changes(restaurant_id) values(venue)
  on conflict(restaurant_id) do update set revision=public.restaurant_service_changes.revision+1;
 end if;
 return null;
end $$;
create trigger employee_claims_revision_v1 after insert or update or delete on employee_isolation_private.employee_claims
 for each row execute function employee_isolation_private.claims_revision_v1();

-- 5. Garde d’installation unique + libération de la prise en charge quand le dossier quitte l’attente.
--    auth.uid() est nul pour la passerelle employé (aucun JWT) et défini pour le Restaurant partagé.
create function employee_isolation_private.reservation_claim_guard_v1()
returns trigger language plpgsql security definer set search_path='' as $$
declare holder record;actor uuid:=auth.uid();
begin
 if new.status='seated' and old.status is distinct from 'seated' then
  select * into holder from employee_isolation_private.live_claim_v1(new.id,clock_timestamp()) limit 1;
  if found and ((holder.kind='post' and actor is not null)
   or (holder.kind='staff' and (actor is null or holder.staff_user is distinct from actor))) then
   raise exception 'Un autre poste accompagne ce client.' using errcode='23514',detail='CLAIMED_ELSEWHERE';
  end if;
 end if;
 return new;
end $$;
create trigger reservation_claim_guard_v1 before update of status on public.reservations
 for each row execute function employee_isolation_private.reservation_claim_guard_v1();

create function employee_isolation_private.reservation_claim_cleanup_v1()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.status not in ('reserved','confirmed','late','arrived') then
  delete from employee_isolation_private.employee_claims where reservation_id=new.id;
 end if;
 return null;
end $$;
create trigger reservation_claim_cleanup_v1 after update of status on public.reservations
 for each row execute function employee_isolation_private.reservation_claim_cleanup_v1();

-- 6. Contrat Restaurant partagé : prendre / annuler. Même verrou restaurant + révision que
--    les installations (lock_express_service_v1 : fb_admin uniquement, tenant = staff_restaurant).
create function private.express_claim_v1(p_revision text,p_reservation_id uuid,p_version uuid,p_action text,p_device uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 venue uuid:=private.lock_express_service_v1(p_revision);
 target public.reservations%rowtype;
 stamp timestamptz:=clock_timestamp();
 holder record;
 expiry timestamptz;
begin
 if p_action is null or p_action not in ('accompany','cancel-claim') or p_device is null or p_version is null then
  raise exception 'Demande invalide.' using errcode='22023',detail='INVALID_INPUT';
 end if;
 select * into target from public.reservations where restaurant_id=venue and id=p_reservation_id for update;
 if not found then raise exception 'Réservation indisponible.' using errcode='42501',detail='FORBIDDEN'; end if;
 if target.edit_version is distinct from p_version then
  raise exception 'La réservation a changé.' using errcode='40001',detail='STALE_VERSION';
 end if;
 if p_action='cancel-claim' then
  delete from employee_isolation_private.employee_claims
   where reservation_id=target.id and token_hash is null and staff_user=auth.uid() and staff_device=p_device;
  return jsonb_build_object('reservation_id',target.id,'status','released');
 end if;
 if target.status not in ('reserved','confirmed','late','arrived') or target.walkin_type is not null then
  raise exception 'La réservation a changé.' using errcode='40001',detail='STALE_VERSION';
 end if;
 if (target.starts_at at time zone 'Europe/Paris')::date<>(stamp at time zone 'Europe/Paris')::date
 or abs(extract(epoch from (target.starts_at-stamp)))>21600 then
  raise exception 'La réservation est hors du service.' using errcode='22023',detail='OUTSIDE_SERVICE';
 end if;
 select * into holder from employee_isolation_private.live_claim_v1(target.id,stamp) limit 1;
 if found and not (holder.kind='staff' and holder.staff_user=auth.uid() and holder.staff_device=p_device) then
  raise exception 'Un autre poste accompagne ce client.' using errcode='23514',detail='CLAIMED_ELSEWHERE';
 end if;
 -- 3 minutes, renouvelées par un nouvel appui du titulaire ; libérée à l’installation.
 expiry:=stamp+interval '3 minutes';
 insert into employee_isolation_private.employee_claims(reservation_id,token_hash,staff_user,staff_device,expires_at,claimed_at)
  values(target.id,null,auth.uid(),p_device,expiry,stamp)
  on conflict(reservation_id) do update set token_hash=null,staff_user=excluded.staff_user,
   staff_device=excluded.staff_device,expires_at=excluded.expires_at,claimed_at=excluded.claimed_at;
 return jsonb_build_object('reservation_id',target.id,'status','claimed','expires_at',expiry);
end $$;

-- 7. Lecture : prises en charge vivantes du service, sans nom ni poste (titulaire = 'post' | 'staff').
create function private.express_claims_v1(p_revision text,p_device uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare venue uuid;stamp timestamptz:=clock_timestamp();
begin
 if auth.uid() is null or private.current_staff_role() is distinct from 'fb_admin' then
  raise exception 'Action réservée à l’équipe du restaurant.' using errcode='42501',detail='FORBIDDEN';
 end if;
 venue:=private.staff_restaurant();
 return jsonb_build_object('revision',private.rm012_sync_api()->>'revision','claims',coalesce((
  select jsonb_agg(jsonb_build_object('reservation_id',r.id,'holder',l.kind,
   'own',(l.kind='staff' and l.staff_user=auth.uid() and l.staff_device=p_device)))
  from public.reservations r
  cross join lateral employee_isolation_private.live_claim_v1(r.id,stamp) l
  where r.restaurant_id=venue and r.status in ('reserved','confirmed','late','arrived')
   and abs(extract(epoch from (r.starts_at-stamp)))<=21600),'[]'::jsonb));
end $$;

create function public.express_claim_v1(p_revision text,p_reservation_id uuid,p_version uuid,p_action text,p_device uuid)
returns jsonb language sql security invoker set search_path='' as $$ select private.express_claim_v1($1,$2,$3,$4,$5) $$;
create function public.express_claims_v1(p_revision text,p_device uuid)
returns jsonb language sql stable security invoker set search_path='' as $$ select private.express_claims_v1($1,$2) $$;

revoke all on function employee_isolation_private.live_claim_v1(uuid,timestamptz),
 employee_isolation_private.claims_exclusive_v1(),employee_isolation_private.claims_revision_v1(),
 employee_isolation_private.reservation_claim_guard_v1(),employee_isolation_private.reservation_claim_cleanup_v1()
 from public,anon,authenticated,service_role,rm_employee_isolation_service;
revoke all on function private.express_claim_v1(text,uuid,uuid,text,uuid),private.express_claims_v1(text,uuid),
 public.express_claim_v1(text,uuid,uuid,text,uuid),public.express_claims_v1(text,uuid)
 from public,anon,authenticated,service_role;
grant execute on function private.express_claim_v1(text,uuid,uuid,text,uuid),private.express_claims_v1(text,uuid),
 public.express_claim_v1(text,uuid,uuid,text,uuid),public.express_claims_v1(text,uuid)
 to authenticated;

-- ACTIVATION (hors de ce fichier, autorisation distincte) : ajouter 'express_escort_hold',1 aux
-- capacités de service_sync_state_v1 dans la version intégrée après #395, puis recette à deux postes.
commit;
