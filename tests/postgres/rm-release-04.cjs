'use strict';
// RM-RELEASE-04 — consolidated Coup de feu migration on a disposable database built from the
// read-only PROD catalogue of 17/11 (same base as MAIN's RM-012 harness). Network disabled,
// fictional identities only. Never point this test at a hosted project.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {start,lit}=require('./rm012-support.cjs');
const {buildMigration,buildRollback}=require('../../scripts/prepare-rm-release-04.cjs');

const directory=path.resolve(__dirname,'../../supabase/release/rm-release-04');
const read=name=>fs.readFileSync(path.join(directory,name),'utf8');
const rows=output=>output.trim().split('\n').filter(Boolean).map(line=>line.split('|'));
const verdict=(table,step,item)=>table.find(row=>row[0]===step&&(item===undefined||row[1]===item));
const placementSignature='public.apply_smart_placement_v3(uuid,jsonb)';

(async()=>{
 const db=await start({prodLike:true});
 try{
  const migration=read('RM-RELEASE-04.MIGRATION.sql');
  const rollback=read('RM-RELEASE-04.ROLLBACK.sql');
  assert.equal(migration,buildMigration(),'MIGRATION.sql doit être régénéré (node scripts/prepare-rm-release-04.cjs --write)');
  assert.equal(rollback,buildRollback(),'ROLLBACK.sql doit être régénéré (node scripts/prepare-rm-release-04.cjs --write)');
  await db.ok("create schema if not exists supabase_migrations;create table if not exists supabase_migrations.schema_migrations(version text primary key,name text);");
  await db.ok('create role rm_quick_hosted_admin login nosuperuser createrole createdb bypassrls;grant postgres to rm_quick_hosted_admin;');
  const asAdmin=sql=>db.sql('set role rm_quick_hosted_admin;'+sql+'reset role;');
  const preflight=async()=>rows(await db.ok(read('RM-RELEASE-04.PREFLIGHT.sql')));
  const postflight=async()=>rows(await db.ok(read('RM-RELEASE-04.POSTFLIGHT.sql')));
  const placementHash=()=>db.ok(`select md5(prosrc) from pg_proc where oid=${lit(placementSignature)}::regprocedure`);
  const installed=()=>db.ok("select to_regclass('public.placement_events') is not null or to_regprocedure('public.express_seat_v1(text,uuid,text,uuid,jsonb)') is not null");
  const guardBody=()=>db.ok("select md5(prosrc) from pg_proc where oid='private.confirm_reservation(text,text,integer,timestamptz,timestamptz,uuid[],text)'::regprocedure");
  const legacyPlacement=await db.ok(`select pg_get_functiondef(${lit(placementSignature)}::regprocedure)`);
  const prodGuard=await guardBody();

  // 1. Préflight en lecture seule sur l'état PROD : GO, garde chambre à normaliser.
  const before=await preflight();
  assert.equal(verdict(before,'Z synthèse')[2],'GO',JSON.stringify(before.filter(row=>row[2]==='ARRÊT')));
  assert.match(verdict(before,'C garde chambre')[3],/PROD multiligne/);
  assert.equal(verdict(before,'B placement v3')[3],'4d7538c16784ba283ab62ead4c8a4054');
  assert.ok(before.filter(row=>row[0]==='E objets du lot').every(row=>row[2]==='OK'));
  const walkins=before.filter(row=>row[0]==='F passages RM-005');
  assert.equal(walkins.length,6);
  assert.deepEqual(walkins.filter(row=>row[2]==='OK').map(row=>row[1].split('(')[0]).sort(),['public.booking_draft_v3','public.reception_booking_v3']);
  assert.equal(await db.ok("select count(*) from pg_stat_activity where state='idle in transaction'"),'0');
  console.log('PASS préflight PROD lecture seule : GO, garde chambre multiligne détectée, objets du lot absents');

  // 2. Définition PROD inattendue : NO-GO au préflight et refus de la migration, sans aucun changement.
  await db.ok(`do $t$begin execute replace(pg_get_functiondef(${lit(placementSignature)}::regprocedure),'begin','begin -- modifiée hors dépôt'); end$t$;`);
  assert.equal(verdict(await preflight(),'Z synthèse')[2],'NO-GO');
  const refused=await asAdmin(migration);
  assert.notEqual(refused.code,0);assert.match(refused.stderr,/apply_smart_placement_v3 inconnue/);
  assert.equal(await installed(),'f');
  await db.ok(legacyPlacement);
  assert.equal(await placementHash(),'4d7538c16784ba283ab62ead4c8a4054');
  console.log('PASS définition PROD inconnue : NO-GO au préflight, migration refusée sans effet');

  // 3. Échec en fin de transaction : tout est annulé, y compris la normalisation de la garde.
  const aborted=await asAdmin(migration.replace(/\ncommit;\s*$/,"\ndo $t$begin raise exception 'RM_RELEASE_04_ABORT';end$t$;\ncommit;\n"));
  assert.notEqual(aborted.code,0);assert.match(aborted.stderr,/RM_RELEASE_04_ABORT/);
  assert.deepEqual([await installed(),await placementHash(),await guardBody()],['f','4d7538c16784ba283ab62ead4c8a4054',prodGuard]);
  console.log('PASS atomicité : échec final, aucun objet créé, placement v3 et garde PROD intacts');

  // 4. Migration réelle, deux fois, par un administrateur non superutilisateur ; postflight conforme.
  for(let attempt=0;attempt<2;attempt++){const result=await asAdmin(migration);assert.equal(result.code,0,result.stderr);}
  const after=await postflight();
  assert.equal(verdict(after,'9 synthèse')[2],'CONFORME',JSON.stringify(after.filter(row=>row[2]!=='OK')));
  assert.equal(after.filter(row=>row[0]==='1 empreintes').length,28);
  const capabilities=(await db.snapshot(1)).capabilities;
  assert.deepEqual([capabilities.quick_release,capabilities.express_service,capabilities.express_service_v2,capabilities.express_installed],[1,1,1,1]);
  assert.equal(verdict(await preflight(),'C garde chambre')[3],'déjà corrigée (#292)');
  console.log('PASS migration consolidée ×2 (non-superutilisateur) : 28 empreintes identiques à la chaîne DEV, capacités Coup de feu actives');

  // 5. Comportement sur la base PROD : B3 complet puis RM-OPS-04, puis retour B3 → B2 (modules DEV existants).
  await require('./rm-ops-express-v2.cjs')(db);
  for(let attempt=0;attempt<2;attempt++){const result=await asAdmin(migration);assert.equal(result.code,0,result.stderr);}
  assert.equal(verdict(await postflight(),'9 synthèse')[2],'CONFORME');
  console.log('PASS comportement B3 et RM-OPS-04 sur catalogue PROD, puis réinstallation conforme');

  // 6. Retour arrière consolidé, deux fois : capacités retirées, données et journaux conservés.
  const counts=()=>db.ok("select (select count(*) from public.reservations)||'/'||(select count(*) from public.reservation_tables)||'/'||(select count(*) from public.placement_events)||'/'||(select count(*) from private.quick_release_audit)||'/'||(select count(*) from private.quick_release_receipts)||'/'||(select count(*) from private.express_occupant_confirmation)||'/'||(select count(*) from private.express_installed_confirmation)");
  const structure=()=>db.ok("select count(*) from pg_attribute where attrelid in ('private.express_occupant_confirmation'::regclass,'private.express_installed_confirmation'::regclass,'public.placement_events'::regclass) and attnum>0 and not attisdropped");
  const kept=await counts(),columns=await structure();
  assert.ok(Number(kept.split('/')[2])>0,'journal de placement attendu non vide après les scénarios');
  for(let attempt=0;attempt<2;attempt++){const result=await asAdmin(rollback);assert.equal(result.code,0,result.stderr);}
  const removed=(await db.snapshot(1)).capabilities;
  assert.deepEqual([removed.quick_release,removed.express_service,removed.express_service_v2,removed.express_installed],[undefined,undefined,undefined,undefined]);
  assert.equal(await counts(),kept);
  assert.equal(await structure(),columns);
  assert.equal(await placementHash(),'4d7538c16784ba283ab62ead4c8a4054');
  for(const signature of ['public.express_seat_v1(text,uuid,text,uuid,jsonb)','public.express_walkin_v2(text,uuid[],integer,text,text,uuid)',
   'public.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text)','public.quick_release_v1(uuid,uuid,uuid[],boolean)'])
   assert.equal(await db.ok(`select to_regprocedure(${lit(signature)}) is not null and not has_function_privilege('authenticated',${lit(signature)},'execute') and not has_function_privilege('anon',${lit(signature)},'execute')`),'t',signature);
  const fallback=await db.sql(db.ctx(1,`select public.apply_smart_placement_v3(${lit('00000000-0000-4000-8000-000000000000')},'[]'::jsonb)`));
  assert.doesNotMatch(fallback.stderr,/permission denied|42501/);
  console.log('PASS retour arrière ×2 non destructif : capacités retirées, RPC fermées, mode complet v3 rétabli, réservations, journaux, confirmations et colonnes conservés');

  // 7. Réinstallation après retour arrière.
  {const result=await asAdmin(migration);assert.equal(result.code,0,result.stderr);}
  assert.equal(verdict(await postflight(),'9 synthèse')[2],'CONFORME');
  console.log('PASS réinstallation après retour arrière : postflight conforme');
 }finally{await db.stop();}
})().catch(error=>{console.error(error);process.exitCode=1;});
