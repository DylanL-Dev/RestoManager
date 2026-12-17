'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {assemble}=require('./rm-release-05-staging-package.cjs');
const root=path.resolve(process.argv[2]||'.');
const expected='013896dcb096430dd4804e6af5d9c191a65862b4';
const proposal=path.join(root,'supabase/proposals/rm-release-05-capacity');
const read=name=>fs.readFileSync(path.join(proposal,name),'utf8');

async function run(){
 assert.equal(process.env.GITHUB_ACTIONS,'true');
 assert.equal(process.env.GITHUB_REPOSITORY,'DylanL-Dev/RestoManager');
 assert.equal(process.env.GITHUB_REF,'refs/heads/alfred/rm05-isolated-qa-preflight');
 assert.equal(execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),expected);
 assert.equal(execFileSync('git',['-C',root,'status','--porcelain','--untracked-files=no'],{encoding:'utf8'}).trim(),'');
 const {start}=require(path.join(root,'tests/postgres/rm015-hotel-support.cjs'));
 const db=await start();
 try{
  await db.ok(fs.readFileSync(path.join(root,'supabase/proposals/rm-ops-engine/20261126_rm_ops_engine_v4.PROPOSAL.sql'),'utf8'));
  const defs=()=>db.ok(`select pg_get_functiondef(name::regprocedure) from unnest(array[
    'public.booking_draft_v3(uuid,text,timestamptz,timestamptz,integer,uuid[],text,text,text)',
    'private.rm015_commit(uuid,jsonb)','private.rm012_sync_api()']) name`);
  const count=()=>db.ok('select count(*) from public.reservations');
  const absent=()=>db.ok("select to_regclass('private.rm_release05_qa_control') is null and to_regclass('private.rm_release05_capacity_commitments') is null and to_regprocedure('public.rm_release05_install_v1(text,uuid,uuid,uuid[])') is null");
  const baseline=await defs(), n=await count();
  const sql=assemble(read);
  // Failure at the end must undo the earlier DDL, not just the final step.
  const failed=await db.sql(sql.replace(/\ncommit;\n$/,"\ndo $$ begin raise exception 'RM05 forced staging failure'; end $$;\ncommit;\n"));
  assert.notEqual(failed.code,0);
  assert.match(failed.stderr,/RM05 forced staging failure/);
  assert.equal(await absent(),'t');
  assert.equal(await defs(),baseline);
  assert.equal(await count(),n);
  console.log('PASS : une erreur finale annule toutes les modifications de schéma du paquet');
  await db.ok(sql);
  assert.equal(await db.ok('select count(*) from private.rm_release05_qa_control'),'0');
  assert.equal(await db.ok('select count(*) from private.rm_release05_capacity_commitments'),'0');
  assert.equal(await count(),n);
  console.log('PASS : paquet complet installé, installation métier désactivée et réservations intactes');
  for(const name of ['first-installation-v1','channels-v1','capacity-v1'])await db.ok(read(name+'.ROLLBACK.sql'));
  assert.equal(await absent(),'t');
  assert.equal(await defs(),baseline);
  assert.equal(await count(),n);
  console.log('PASS : retour arrière et restitution exacte des fonctions');
 }finally{await db.stop();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
