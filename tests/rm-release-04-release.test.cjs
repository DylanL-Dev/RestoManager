'use strict';
// RM-RELEASE-04 — static guarantees of the release files (DEV CI, `npm test`). The PostgreSQL proof is
// tests/postgres/rm-release-04.cjs; the browser proof is tests/browser/rm-release-04-package.cjs.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict'),test=require('node:test');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const dir=path.join(root,'supabase/release/rm-release-04');
const read=name=>fs.readFileSync(path.join(dir,name),'utf8');
const {buildMigration,buildRollback}=require('../scripts/prepare-rm-release-04.cjs');
const withoutComments=sql=>sql.replace(/--[^\n]*/g,'');
const topLevel=sql=>withoutComments(sql).replace(/\$([A-Za-z_]*)\$[\s\S]*?\$\1\$/g,'');

test('RM-RELEASE-04 : migration et retour arrière générés à jour, une seule transaction',()=>{
 assert.equal(read('RM-RELEASE-04.MIGRATION.sql'),buildMigration());
 assert.equal(read('RM-RELEASE-04.ROLLBACK.sql'),buildRollback());
 for(const name of ['RM-RELEASE-04.MIGRATION.sql','RM-RELEASE-04.ROLLBACK.sql']){
  const statements=topLevel(read(name));
  assert.equal((statements.match(/^\s*begin\s*;/gim)||[]).length,1,name);
  assert.equal((statements.match(/^\s*commit\s*;/gim)||[]).length,1,name);
  assert.match(statements,/^\s*commit\s*;\s*$/im);
  assert.doesNotMatch(statements,/^\s*rollback\s*;/im,name);
 }
 const migration=read('RM-RELEASE-04.MIGRATION.sql');
 assert.ok(migration.indexOf('rm_release_04_prerequisites')<migration.indexOf('20261113153000')||migration.indexOf('rm_release_04_prerequisites')<migration.indexOf('===== 1.'));
 assert.ok(migration.lastIndexOf('rm_release_04_postconditions')>migration.lastIndexOf('===== '));
 assert.match(migration,/apply_smart_placement_v3 inconnue/);
});

test('RM-RELEASE-04 : retour arrière non destructif',()=>{
 const statements=topLevel(read('RM-RELEASE-04.ROLLBACK.sql'));
 assert.doesNotMatch(statements,/\b(drop|truncate|delete\s+from|alter\s+table)\b/i);
 assert.match(statements,/revoke all on function[^;]*public\.express_named_walkin_v1\(/);
 assert.match(statements,/create or replace function public\.service_sync_state_v1\(\)/);
});

test('RM-RELEASE-04 : préflight et postflight en lecture seule',()=>{
 for(const name of ['RM-RELEASE-04.PREFLIGHT.sql','RM-RELEASE-04.POSTFLIGHT.sql']){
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
