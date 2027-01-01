import test from 'node:test';
import assert from 'node:assert/strict';
import {createDirectWorkerRpc,SQL} from './rm015-mail-qa-direct.PROPOSAL.mjs';
const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const claim={p_action:'claim',p_payload:{scope:id(1),id:id(2),tenantId:id(3),requestId:id(4),reservationId:id(5),version:2,event:'confirmed',startsAt:'2032-01-01T10:00:00.000Z',expiresAt:'2032-01-01T09:00:00.000Z',email:'fictional@example.test'}};
const tuple={scope:id(1),id:id(2),lease:id(3)};
const args=[{p_action:'protocol',p_payload:{}},claim,{p_action:'verify',p_payload:tuple},{p_action:'ack',p_payload:{...tuple,providerId:'o2s-'+'a'.repeat(64)}},{p_action:'terminal',p_payload:{...tuple,state:'uncertain'}}];
function fixture({identity={rows:[{ok:true}]},result={rows:[{result:{ok:true}}]},commit={command:'COMMIT'},fail=null,endFail=false}={}){
 const log=[];let connects=0,ends=0;
 const rpc=createDirectWorkerRpc({connect:async()=>{connects++;return {query:async(sql,values)=>{log.push([sql,values]);if(fail===sql)throw Object.assign(Error('fake private detail'),{code:'42501'});return sql===SQL.identity?identity:sql===SQL.rpc?result:sql===SQL.commit?commit:{};},end:async()=>{ends++;if(endFail)throw Error('fake private detail');}}}});
 return {rpc,log,get connects(){return connects},get ends(){return ends}};
}
test('only five canonical operations, same exact payload and one transaction/connection each',async()=>{
 for(const a of args){
  const f=fixture();assert.deepEqual(await f.rpc('rm015_mail_qa_v1',a),{data:{ok:true},error:null});
  assert.deepEqual(f.log,[[SQL.begin,[]],[SQL.identity,[]],[SQL.rpc,[a.p_action,JSON.stringify(a.p_payload)]],[SQL.commit,[]]]);
  assert.equal(f.connects,1);assert.equal(f.ends,1);
 }
});
test('global, reconcile, malformed, SQL-like name/value denied before connecting',async()=>{
 const f=fixture();
 for(const [name,a] of [['rm015_mail_v1',claim],['rm015_mail_qa_v1;select 1',claim],['rm015_mail_qa_v1',{p_action:'reconcile',p_payload:tuple}],['rm015_mail_qa_v1',{...claim,p_payload:{...claim.p_payload,email:'x\n@example.test'}}],['rm015_mail_qa_v1',{...claim,p_payload:{...claim.p_payload,event:'modified'}}],['rm015_mail_qa_v1',{...claim,p_payload:{...claim.p_payload,tenantId:'x;select 1'}}]])await assert.rejects(()=>f.rpc(name,a));
 assert.equal(f.connects,0);assert.deepEqual(f.log,[]);
});
test('identity result false/invalid/multiple rows fail closed before any RPC',async()=>{
 for(const identity of [{rows:[{ok:false}]},{rows:[{ok:'t'}]},{rows:[{ok:true,role:'service_role'}]},{rows:[]},{rows:[{ok:true},{ok:true}]}]){
  const f=fixture({identity});assert.deepEqual(await f.rpc('rm015_mail_qa_v1',claim),{data:null,error:'QA_RPC_DENIED'});
  assert.deepEqual(f.log.map(x=>x[0]),[SQL.begin,SQL.identity,SQL.rollback]);assert.equal(f.ends,1);
 }
});
test('RPC error or malformed response, uncertain commit or close: no fallback/retry, sanitized result',async()=>{
 for(const opts of [{fail:SQL.rpc},{result:{rows:[]}},{fail:SQL.commit},{endFail:true}]){
  const f=fixture(opts),r=await f.rpc('rm015_mail_qa_v1',claim);assert.equal(r.data,null);assert.ok(['QA_RPC_DENIED','QA_RPC_UNAVAILABLE'].includes(r.error));
  assert.equal(f.connects,1);assert.equal(f.ends,1);assert.equal(f.log.filter(x=>x[0]===SQL.rpc).length,1);assert.ok(!JSON.stringify(r).includes('private detail'));
 }
});
test('only an explicit COMMIT command tag permits returning the worker result', async () => {
 for (const commit of [{command:'ROLLBACK'}, {}, null]) {
  const f = fixture({commit});
  assert.deepEqual(await f.rpc('rm015_mail_qa_v1', claim), {data:null,error:'QA_RPC_UNAVAILABLE'});
  assert.equal(f.log.filter(([sql]) => sql === SQL.commit).length, 1);
  assert.equal(f.ends, 1);
 }
});
test('SQL guard includes actual direct identity, all elevated attributes and no membership; fixed parameterized RPC',()=>{
 assert.match(SQL.identity,/current_user = session_user and session_user = 'lfqa_worker'/);
 assert.match(SQL.identity,/current_setting\('role',true\) = 'none'/);
 assert.match(SQL.identity,/not exists\(select from pg_catalog.pg_auth_members/);
 assert.match(SQL.identity,/rolsuper or r.rolbypassrls or r.rolinherit or r.rolcreaterole or r.rolcreatedb or r.rolreplication/);
 assert.equal(SQL.rpc,'select public.rm015_mail_qa_v1($1::text,$2::jsonb) as result');
 assert.ok(Object.values(SQL).every(s=>!/^SET ROLE|service_role|SUPABASE_SECRET_KEY|http:/i.test(s)));
});
