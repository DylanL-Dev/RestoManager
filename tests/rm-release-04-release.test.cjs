'use strict';
// RM-RELEASE-04 — static guarantees of the release files (DEV CI, `npm test`). The PostgreSQL proof is
// tests/postgres/rm-release-04.cjs; the browser proof is tests/browser/rm-release-04-package.cjs.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict'),test=require('node:test');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const dir=path.join(root,'supabase/release/rm-release-04');
const read=name=>fs.readFileSync(path.join(dir,name),'utf8');
const {buildPreflight,buildMigration,buildDisable,buildRestore,known}=require('../scripts/prepare-rm-release-04.cjs');
const withoutComments=sql=>sql.replace(/--[^\n]*/g,'');
const topLevel=sql=>withoutComments(sql).replace(/\$([A-Za-z_]*)\$[\s\S]*?\$\1\$/g,'');

test('RM-RELEASE-04 : fichiers générés à jour, une seule transaction par script d\'écriture',()=>{
 for(const [name,build] of [['PREFLIGHT',buildPreflight],['MIGRATION',buildMigration],['DISABLE',buildDisable],['RESTORE',buildRestore]])
  assert.equal(read(`RM-RELEASE-04.${name}.sql`),build(),name);
 assert.equal(fs.existsSync(path.join(dir,'RM-RELEASE-04.ROLLBACK.sql')),false,'ROLLBACK remplacé par DISABLE et RESTORE');
 for(const name of ['RM-RELEASE-04.MIGRATION.sql','RM-RELEASE-04.DISABLE.sql','RM-RELEASE-04.RESTORE.sql']){
  const statements=topLevel(read(name));
  assert.equal((statements.match(/^\s*begin\s*;/gim)||[]).length,1,name);
  assert.equal((statements.match(/^\s*commit\s*;/gim)||[]).length,1,name);
  assert.match(statements,/^\s*commit\s*;\s*$/im);
  assert.doesNotMatch(statements,/^\s*rollback\s*;/im,name);
 }
});

test('RM-RELEASE-04 : définitions inconnues refusées avant toute modification',()=>{
 const migration=read('RM-RELEASE-04.MIGRATION.sql'),preflight=read('RM-RELEASE-04.PREFLIGHT.sql');
 const guard=migration.indexOf('aucun remplacement effectué');
 const firstChange=migration.search(/^\s*(create|alter|grant|revoke|comment|drop|insert|update|delete|execute)\b/im);
 assert.ok(guard>0&&guard<firstChange,'la vérification des empreintes précède la première instruction de modification');
 for(const [signature,entry] of Object.entries(known)){
  for(const hash of [entry.prod,...(entry.dev||[]),...(entry.lot||[])]){assert.ok(migration.includes(hash),signature+' '+hash);assert.ok(preflight.includes(hash),signature+' '+hash);}
 }
 // RM-005 walk-ins: verified, never replaced by the lot.
 assert.doesNotMatch(migration,/create or replace function (public|private)\.install_walkin/i);
 assert.doesNotMatch(migration,/reception_update_reservation_with_table_v1/);
});

test('RM-RELEASE-04 : désactivation et restauration non destructives et distinctes',()=>{
 const disable=topLevel(read('RM-RELEASE-04.DISABLE.sql')),restore=topLevel(read('RM-RELEASE-04.RESTORE.sql'));
 for(const [name,statements] of [['DISABLE',disable],['RESTORE',restore]]){
  // Only purge allowed (owner decision 03/12): the three temporary confirmation tables, nothing else.
  const purges=(statements.match(/\bdelete\s+from\s+[a-z_.]+/gi)||[]).map(entry=>entry.split(/\s+/).at(-1)).sort();
  assert.deepEqual(purges,['private.express_installed_confirmation','private.express_occupant_confirmation','private.express_placement_confirmation'],name);
  assert.doesNotMatch(statements,/\b(drop|truncate|update|alter\s+table)\b/i,name);
  assert.doesNotMatch(statements,/delete\s+from\s+(public\.|private\.(?!express_(placement|installed|occupant)_confirmation\b))/i,name);
  assert.match(statements,/revoke all on function[^;]*public\.express_named_walkin_v1\(/,name);
  assert.match(statements,/revoke all on function[^;]*public\.express_placement_v3\(/,name);
  assert.match(statements,/revoke all on function[^;]*public\.express_first_seat_v1\(/,name);
  assert.match(statements,/\$rm_release_04_disabled\$/,name);
  assert.match(statements,/create or replace function public\.service_sync_state_v1\(\)/,name);
 }
 assert.doesNotMatch(read('RM-RELEASE-04.DISABLE.sql'),/rm_release_04_restore/);
 assert.match(read('RM-RELEASE-04.RESTORE.sql'),/\$rm_release_04_restore\$/);
 assert.match(read('RM-RELEASE-04.RESTORE.sql'),/réintroduit le défaut PROD corrigé par #292/);
});

test('RM-RELEASE-04 : RM-012-VERIF, préflight et postflight en lecture seule',()=>{
 assert.equal(require('node:crypto').createHash('sha256').update(read('RM-012-VERIF.sql')).digest('hex'),'f070a77e24ee814c2fe601cb2f6f7c07176ca890508d96bc01763cc6207edb6b','RM-012-VERIF identique à #298');
 for(const name of ['RM-RELEASE-04.PREFLIGHT.sql','RM-RELEASE-04.POSTFLIGHT.sql','RM-012-VERIF.sql']){
  const sql=withoutComments(read(name));
  assert.match(sql,/^\s*begin transaction read only;/m,name);
  assert.match(sql,/rollback;\s*$/,name);
  assert.doesNotMatch(sql.replace(/'[^']*'/g,"''"),/\b(insert|update|delete|create|alter|drop|grant|revoke|truncate|commit|execute)\b/i,name);
 }
});

test('RM-RELEASE-04 : paquet V3/MAIN cohérent (si la référence MAIN est disponible)',t=>{
 const main=process.env.RM_RELEASE_04_MAIN||'origin/main';
 if(spawnSync('git',['rev-parse','--verify','--quiet',main+'^{commit}'],{cwd:root}).status!==0)
  return t.skip('référence '+main+' absente de ce clone (CI superficielle) : vérifiée par tests/browser/rm-release-04-package.cjs');
 const {build}=require('../scripts/build-rm-release-04-frontend.cjs');
 const out=fs.mkdtempSync(path.join(os.tmpdir(),'rm-release-04-unit-'));fs.rmSync(out,{recursive:true});
 try{
  build(['--out',out,'--main',main,'--dev','HEAD']);
  const run=spawnSync(process.execPath,['--test','tests/rm-release-04-production.test.cjs','tests/rm-release-03a-production.test.cjs','tests/rm014-production-release.test.cjs'],{cwd:out,encoding:'utf8'});
  assert.equal(run.status,0,run.stdout+run.stderr);
  assert.equal(fs.existsSync(path.join(out,'service-v3-express-simulation.mjs')),false);
 }finally{fs.rmSync(out,{recursive:true,force:true});}
});
