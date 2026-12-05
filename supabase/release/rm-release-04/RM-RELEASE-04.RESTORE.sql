-- RM-RELEASE-04 — Restauration complète du mode Coup de feu. FICHIER GÉNÉRÉ : node scripts/prepare-rm-release-04.cjs --write
-- Ne jamais exécuter sans autorisation écrite du propriétaire pour la cible nommée (DEV ou PROD).
-- Une seule transaction : toute erreur annule l'ensemble. Aucune réservation n'est supprimée ni réécrite.
--  1. #308 → RM-OPS-05.1 : capacité express_first_seat retirée, contrat de première affectation fermé — source sha256 ce420b9d210cb6890b343da7809336b714daa578a8c4908059e6ef3f24075618
--  2. RM-OPS-05.1 → RM-OPS-04 : capacité express_operations retirée, contrat fermé, confirmations temporaires purgées — source sha256 30ab59b25f0f4548c0ad76c5b06ab1a861ee979615a9d198ff899b33ef1f0b56
--  3. RM-OPS-04 → B3 : RPC fermées, table et colonnes de confirmation conservées — source sha256 b31961f73066cd3f316fdf2899dd8186b83142a9c7dfa91b26c661e29c6f126a
--  4. B3 → B2 (express-service-v2.ROLLBACK.sql ; confirmations temporaires déjà purgées à l'étape 1) — source sha256 5d4af2d63c2bafb419e54764a9ffb6b60b7607d6809e7cdbb7a90b20e28f2f29
--  5. B2 → état avant Coup de feu (scripts/prepare-rm-release-03b.cjs --rollback) — source sha256 1633482ee7223ca3d17f913b8b1fd5bca03143468b096bbaf3362d7be65df287
--  6. Restauration exacte des objets préexistants (confirm_reservation, droit interne) et vérification des empreintes PROD — source sha256 acacf64dafeb5dd8a1f17da00e517da200e874e79a9ed726de0a8eb3cc5946e2
-- PROD uniquement. Désactivation, puis retour exact de chaque objet préexistant modifié par la migration :
-- apply_smart_placement_v3, service_sync_state_v1, private.confirm_reservation, droit interne sur install_walkin_group_v4.
-- ATTENTION : réintroduit le défaut PROD corrigé par #292 (garde chambre NULL : un fb_admin peut réserver une chambre déjà
-- occupée sur le créneau) ; le filtre explicite par établissement disparaît (la RLS forcée continue d'isoler les établissements).
-- Même preuve de désactivation côté serveur que DISABLE, puis retour exact des définitions PROD.
-- Les objets créés par le lot restent présents mais fermés (aucune suppression de données ni de structure).
begin;
set local lock_timeout = '3s';
set local statement_timeout = '120s';

-- ===== 1. #308 → RM-OPS-05.1 : capacité express_first_seat retirée, contrat de première affectation fermé =====
set local lock_timeout='3s';
set local statement_timeout='60s';
revoke all on function public.express_first_seat_v1(text,uuid,text,uuid,uuid),
 private.express_first_seat_v1(text,uuid,text,uuid,uuid)
 from public,anon,authenticated,service_role;

do $prerequisites$
begin
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.service_sync_state_v1()')
  and md5(prosrc) in ('4fff7cd8e1d7c14df367529fae939851','21f20f78cba91677b5e146d2b0dff6c1','042e6e352daefe12b250472e5bb7829a','675252cbfe284cfa54d68ef65e0f2843','e40689a84c4a4eaac9bbc5ce5eca8226','356a908756294000aefbd10f5bc57eb0')) then
  raise exception 'L’instantané a changé depuis la première affectation. Arrêt du retour arrière.';
 end if;
end
$prerequisites$;

create or replace function public.service_sync_state_v1()
returns jsonb language sql security invoker set search_path='' as $$
 select jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(state,'{capabilities,quick_release}','1'::jsonb),
  '{capabilities,express_service}','1'::jsonb),'{capabilities,express_service_v2}','1'::jsonb),
  '{capabilities,express_installed}','1'::jsonb),'{capabilities,express_operations}','1'::jsonb)
 from (select private.rm012_sync_api() as state) snapshot;
$$;
notify pgrst,'reload schema';

-- ===== 2. RM-OPS-05.1 → RM-OPS-04 : capacité express_operations retirée, contrat fermé, confirmations temporaires purgées =====
set local lock_timeout='3s';
set local statement_timeout='60s';
revoke all on function public.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid),
 private.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid)
 from public,anon,authenticated,service_role;
-- Targeted purge: temporary confirmations only (RM-OPS-05.1, RM-OPS-04 and B3), never reservations or their history.
delete from private.express_placement_confirmation;
delete from private.express_installed_confirmation;
delete from private.express_occupant_confirmation;

create or replace function public.service_sync_state_v1()
returns jsonb language sql security invoker set search_path='' as $$
 select jsonb_set(jsonb_set(jsonb_set(jsonb_set(state,'{capabilities,quick_release}','1'::jsonb),
  '{capabilities,express_service}','1'::jsonb),'{capabilities,express_service_v2}','1'::jsonb),
  '{capabilities,express_installed}','1'::jsonb)
 from (select private.rm012_sync_api() as state) snapshot;
$$;
notify pgrst,'reload schema';

-- ===== 3. RM-OPS-04 → B3 : RPC fermées, table et colonnes de confirmation conservées =====
revoke all on function public.express_edit_installed_v1(text,uuid,uuid,text,text,text,integer,uuid[],uuid),
 private.express_edit_installed_v1(text,uuid,uuid,text,text,text,integer,uuid[],uuid),
 public.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text),
 private.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text)
 from public,anon,authenticated,service_role;

-- ===== 4. B3 → B2 (express-service-v2.ROLLBACK.sql ; confirmations temporaires déjà purgées à l'étape 1) =====
set local lock_timeout='3s';
set local statement_timeout='60s';
revoke all on function public.express_seat_v2(text,uuid,text,uuid,uuid[],jsonb),
 public.express_walkin_v2(text,uuid[],integer,text,text,uuid),
 private.express_seat_v2(text,uuid,text,uuid,uuid[],jsonb),
 private.express_walkin_v2(text,uuid[],integer,text,text,uuid)
 from public,anon,authenticated,service_role;
create or replace function public.service_sync_state_v1()
returns jsonb language sql security invoker set search_path='' as $$
 select jsonb_set(jsonb_set(state,'{capabilities,quick_release}','1'::jsonb),
  '{capabilities,express_service}','1'::jsonb)
 from (select private.rm012_sync_api() as state) snapshot;
$$;
notify pgrst,'reload schema';

-- ===== 5. B2 → état avant Coup de feu (scripts/prepare-rm-release-03b.cjs --rollback) =====
set local lock_timeout = '3s';
set local statement_timeout = '60s';

revoke all on function public.express_seat_v1(text,uuid,text,uuid,jsonb),
 public.express_walkin_v1(text,uuid,integer,text,text),
 public.quick_release_v1(uuid,uuid,uuid[],boolean),
 private.express_seat_v1(text,uuid,text,uuid,jsonb),
 private.express_walkin_v1(text,uuid,integer,text,text),
 private.quick_release_v1(uuid,uuid,uuid[],boolean) from public,anon,authenticated,service_role;

create or replace function public.service_sync_state_v1()
returns jsonb language sql security invoker set search_path='' as $$select private.rm012_sync_api()$$;

do $legacy_placement_lock$
declare
 placement regprocedure := 'public.apply_smart_placement_v3(uuid,jsonb)'::regprocedure;
 previous_body text;
 next_body text;
begin
 select prosrc into strict previous_body from pg_proc where oid=placement;
 if md5(previous_body)='4d7538c16784ba283ab62ead4c8a4054' then return; end if;
 if md5(previous_body)<>'18ecbde3e3b5868fdc143b853188cf96' then
  raise exception 'La définition de la permutation v3 a changé. Réexaminer le candidat DEV.';
 end if;
 next_body:=replace(previous_body,$from$ perform private.lock_restaurant_mutation_v1();
 perform pg_advisory_xact_lock(hashtextextended('smart-placement:'||v_restaurant::text,0));$from$,$to$ perform pg_advisory_xact_lock(hashtextextended('smart-placement:'||v_restaurant::text,0));$to$);
 if md5(next_body)<>'4d7538c16784ba283ab62ead4c8a4054' then
  raise exception 'Le changement de verrou v3 ne correspond pas à la version revue.';
 end if;
 execute replace(pg_get_functiondef(placement),previous_body,next_body);
end
$legacy_placement_lock$;

notify pgrst,'reload schema';

-- ===== 6. Restauration exacte des objets préexistants (confirm_reservation, droit interne) et vérification des empreintes PROD =====
do $rm_release_04_restore$
declare
 target regprocedure:='private.confirm_reservation(text,text,integer,timestamptz,timestamptz,uuid[],text)'::regprocedure;
 group4 regprocedure:='public.install_walkin_group_v4(uuid[],integer,text,text,boolean)'::regprocedure;
 broken text:=$old$if v_room is not null and not (v_role='fb_admin' and p_notes='[RM:WALKIN_SEPARATE_OCCUPANT_V1]' and current_setting('restomanager.second_occupant_confirmed',true)='yes') and exists ($old$;
 fixed text:=$new$if v_room is not null and not coalesce(v_role='fb_admin' and p_notes='[RM:WALKIN_SEPARATE_OCCUPANT_V1]' and current_setting('restomanager.second_occupant_confirmed',true)='yes',false) and exists ($new$;
 room_old text:=$old$where lower(btrim(r.hotel_room))=lower(v_room)$old$;
 room_new text:=$new$where r.restaurant_id=private.staff_restaurant() and lower(btrim(r.hotel_room))=lower(v_room)$new$;
 dev_layout text:=$dev$if v_room is not null and not (v_role='fb_admin' and p_notes='[RM:WALKIN_SEPARATE_OCCUPANT_V1]' and current_setting('restomanager.second_occupant_confirmed',true)='yes') and exists ($dev$;
 prod_layout text:=$prod$if v_room is not null and not (
      v_role='fb_admin'
      and p_notes='[RM:WALKIN_SEPARATE_OCCUPANT_V1]'
      and current_setting('restomanager.second_occupant_confirmed',true)='yes'
    ) and exists ($prod$;
 old_body text;
 new_body text;
 drift text;
begin
 select prosrc into strict old_body from pg_proc where oid=target;
 if md5(old_body) not in ('6d2361e6b3f99dc8ed20abbbbab58273','ee21d4447239814de0076fd0432cb686','17452a7f9a73563afb6a379cbd01227f') then
  raise exception 'RM-RELEASE-04 : confirm_reservation inconnue (%), restauration refusée.',md5(old_body);
 end if;
 new_body:=old_body;
 if strpos(new_body,fixed)>0 then
  if length(new_body)-length(replace(new_body,fixed,''))<>length(fixed) or length(new_body)-length(replace(new_body,room_new,''))<>length(room_new) then
   raise exception 'RM-RELEASE-04 : correctif #292 présent plusieurs fois, restauration refusée.';
  end if;
  new_body:=replace(replace(new_body,fixed,broken),room_new,room_old);
 end if;
 if strpos(new_body,dev_layout)>0 then new_body:=replace(new_body,dev_layout,prod_layout); end if;
 if md5(new_body)<>'6d2361e6b3f99dc8ed20abbbbab58273' then
  raise exception 'RM-RELEASE-04 : restauration de confirm_reservation non conforme (%).',md5(new_body);
 end if;
 if new_body<>old_body then execute replace(pg_get_functiondef(target),old_body,new_body); end if;
 if obj_description(group4,'pg_proc')='RM-RELEASE-04 : execute accordé à resto_service_writer' then
  revoke execute on function public.install_walkin_group_v4(uuid[],integer,text,text,boolean) from resto_service_writer;
  comment on function public.install_walkin_group_v4(uuid[],integer,text,text,boolean) is null;
 end if;
 select string_agg(k.signature||'='||coalesce(md5(p.prosrc),'absente'),', ') into drift
  from (values
 ('public.apply_smart_placement_v3(uuid,jsonb)','4d7538c16784ba283ab62ead4c8a4054'),
 ('public.service_sync_state_v1()','4fff7cd8e1d7c14df367529fae939851'),
 ('private.confirm_reservation(text,text,integer,timestamp with time zone,timestamp with time zone,uuid[],text)','6d2361e6b3f99dc8ed20abbbbab58273'),
 ('private.install_walkin_v3(uuid,integer,text,text)','ba4169f612685c3084d7077771b0d39b'),
 ('public.install_walkin_group_v3(uuid[],integer,text,text)','039236fb2714af1f3def330220c742f9'),
 ('public.install_walkin_group_v4(uuid[],integer,text,text,boolean)','517bce2f40418ad8e15cf9bdd5ae5b2c'),
 ('private.restaurant_service_open_at_v1(uuid,timestamp with time zone)','591fbac1db0ea62d8a7bff1076c8b728')
  ) k(signature,hash)
  left join pg_proc p on p.oid=to_regprocedure(k.signature)
  where p.oid is null or md5(p.prosrc)<>k.hash;
 if drift is not null then
  raise exception 'RM-RELEASE-04 : objets non revenus à leur définition PROD : %',drift;
 end if;
end
$rm_release_04_restore$;

-- ===== Preuve : désactivation effective côté serveur =====
do $rm_release_04_disabled$
declare body text;open_rpc text;left_rows bigint;
begin
 select prosrc into strict body from pg_proc where oid='public.service_sync_state_v1()'::regprocedure;
 if body ~ '(express_service|express_service_v2|express_installed|express_operations|express_first_seat|quick_release)' then
  raise exception 'RM-RELEASE-04 : capacité Coup de feu encore annoncée par service_sync_state_v1.';
 end if;
 select string_agg(p.oid::regprocedure::text||'/'||r.role,', ') into open_rpc
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  cross join (values ('anon'),('authenticated'),('service_role')) r(role)
  where n.nspname in ('public','private') and p.proname like 'express\_%'
    and has_function_privilege(r.role,p.oid,'execute');
 if open_rpc is not null then raise exception 'RM-RELEASE-04 : entrée Coup de feu encore exécutable : %',open_rpc; end if;
 select (select count(*) from private.express_placement_confirmation)+(select count(*) from private.express_installed_confirmation)
  +(select count(*) from private.express_occupant_confirmation) into left_rows;
 if left_rows<>0 then raise exception 'RM-RELEASE-04 : confirmations temporaires non purgées (%).',left_rows; end if;
end
$rm_release_04_disabled$;

commit;
