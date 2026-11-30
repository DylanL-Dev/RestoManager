-- RM-RELEASE-04 — Désactivation du mode Coup de feu. FICHIER GÉNÉRÉ : node scripts/prepare-rm-release-04.cjs --write
-- Ne jamais exécuter sans autorisation écrite du propriétaire pour la cible nommée (DEV ou PROD).
-- Une seule transaction : toute erreur annule l'ensemble. Aucune réservation n'est supprimée ni réécrite.
--  1. RM-OPS-04 → B3 : RPC fermées, table et colonnes de confirmation conservées — source sha256 b31961f73066cd3f316fdf2899dd8186b83142a9c7dfa91b26c661e29c6f126a
--  2. B3 → B2 (express-service-v2.ROLLBACK.sql sans purge des confirmations) — source sha256 5d4af2d63c2bafb419e54764a9ffb6b60b7607d6809e7cdbb7a90b20e28f2f29
--  3. B2 → état avant Coup de feu (scripts/prepare-rm-release-03b.cjs --rollback) — source sha256 1633482ee7223ca3d17f913b8b1fd5bca03143468b096bbaf3362d7be65df287
-- Désactive le Coup de feu : capacités retirées, RPC Coup de feu fermées, verrou d'origine du placement v3.
-- Non destructif : aucune table, colonne, ligne ni réservation supprimée ; journaux et confirmations conservés.
-- Conserve volontairement le correctif #292 (garde chambre NULL et établissement) et le droit interne éventuel.
-- Pour revenir exactement aux définitions PROD d'avant le lot : RM-RELEASE-04.RESTORE.sql.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '120s';

-- ===== 1. RM-OPS-04 → B3 : RPC fermées, table et colonnes de confirmation conservées =====
revoke all on function public.express_edit_installed_v1(text,uuid,uuid,text,text,text,integer,uuid[],uuid),
 private.express_edit_installed_v1(text,uuid,uuid,text,text,text,integer,uuid[],uuid),
 public.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text),
 private.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text)
 from public,anon,authenticated,service_role;

-- ===== 2. B3 → B2 (express-service-v2.ROLLBACK.sql sans purge des confirmations) =====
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

-- ===== 3. B2 → état avant Coup de feu (scripts/prepare-rm-release-03b.cjs --rollback) =====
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

commit;
