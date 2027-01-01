'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const os=require('node:os');
const {startNative}=require('./native-pg17-tls.cjs');
const {start}=require('/repo/tests/postgres/rm015-hotel-support.cjs');
const {pathToFileURL}=require('node:url');
const prop='/repo/supabase/proposals/lf-mail-gate-01a';
const include=f=>"\\i '"+prop+'/'+f+"'\n";
async function main(){
 assert.notEqual(process.getuid(),0);
 assert.deepEqual(Object.keys(os.networkInterfaces()),['lo']);
 const [bin,out]=process.argv.slice(2);
 assert.ok(bin&&out);
 const cluster=await startNative({bin:path.resolve(bin),output:path.resolve(out)});
 try{
  const db=await start({localCluster:cluster});
  for(const role of ['lfqa_operator','lfqa_worker']) await cluster.addLogin(role);
  await db.ok('REVOKE TEMPORARY, CREATE ON DATABASE rm012 FROM PUBLIC;');
  await db.ok('DELETE FROM private.booking_drafts_v3; DELETE FROM public.table_holds; DELETE FROM public.reservation_tables; DELETE FROM public.reservations;');
  const tenant=await db.ok("SELECT restaurant_id FROM public.staff_profiles WHERE user_id = '20000000-0000-4000-8000-000000000001'");
  assert.match(tenant,/^[a-f0-9-]{36}$/);
  await db.ok(include('baseline-v2.sql'));
  await db.ok("\\set qa_tenant '"+tenant+"'\n"+include('install.sql'));
  assert.match(await db.ok(include('audit-acl.sql')),/PASS ACL/);
  const clients=[];
  try{
   for(const role of ['lfqa_operator','lfqa_worker']){
    const c=await cluster.connect(role);clients.push(c);
    assert.deepEqual((await c.query('SELECT session_user AS u,current_user AS c,current_setting(\'role\') AS r')).rows,[{u:role,c:role,r:'none'}]);
    const r=await c.query('SELECT ssl,version,cipher FROM pg_stat_ssl WHERE pid=pg_backend_pid()');
    assert.equal(r.rows.length,1);assert.equal(r.rows[0].ssl,true);assert.match(r.rows[0].version,/^TLSv1\.[23]$/);assert.ok(r.rows[0].cipher);
    assert.equal((await c.query('BEGIN ISOLATION LEVEL READ COMMITTED')).command,'BEGIN');
    assert.equal((await c.query('ROLLBACK')).command,'ROLLBACK');
    assert.equal((await c.query('BEGIN')).command,'BEGIN'); assert.equal((await c.query('COMMIT')).command,'COMMIT');
   }
   assert.notEqual((await clients[0].query('SELECT pg_backend_pid() AS pid')).rows[0].pid,(await clients[1].query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
  }finally{for(const c of clients)await c.end();}
  console.log('PASS distinct restricted TLS identities, pg_stat_ssl and real transaction tags');
  for(const [opts,check,label] of [
   [{wrongCa:true},e=>['UNABLE_TO_VERIFY_LEAF_SIGNATURE','SELF_SIGNED_CERT_IN_CHAIN','UNABLE_TO_GET_ISSUER_CERT_LOCALLY','DEPTH_ZERO_SELF_SIGNED_CERT'].includes(e?.code),'wrong CA'],
   [{wrongSan:true},e=>e?.code==='ERR_TLS_CERT_ALTNAME_INVALID','wrong SAN'],
   [{wrongPassword:true},e=>e?.code==='28P01','wrong SCRAM password'],
   [{plaintext:true},e=>e?.code==='28000','plaintext rejected']
  ]){
   await assert.rejects(async()=>{const c=await cluster.connect('lfqa_worker',opts);await c.end()},check);
   console.log('PASS '+label);
  }
  const {createDirectWorkerRpc}=await import(pathToFileURL(prop+'/rm015-mail-qa-direct.PROPOSAL.mjs'));
  const rpc=createDirectWorkerRpc({connect:()=>cluster.connect('lfqa_worker')});
  assert.deepEqual(await rpc('rm015_mail_qa_v1',{p_action:'protocol',p_payload:{}}),{data:{version:1},error:null});
  const wrongRole=createDirectWorkerRpc({connect:()=>cluster.connect('lfqa_operator')});
  assert.deepEqual(await wrongRole('rm015_mail_qa_v1',{p_action:'protocol',p_payload:{}}),{data:null,error:'QA_RPC_DENIED'});
  console.log('PASS exact worker direct RPC over actual TLS; operator refused');
 }finally{cluster.stop()}
}
main().catch(()=>{console.error('FAIL candidate TLS laboratory (details only in private runtime)');process.exitCode=1});

