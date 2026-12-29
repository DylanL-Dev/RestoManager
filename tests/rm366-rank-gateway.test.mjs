import test from 'node:test';
import assert from 'node:assert/strict';
import {employeeHandler} from '../supabase/functions/_shared/rm-employee-gateway.mjs';
const manager='https://dev.livefloor.fr',legacy='https://restomanager-employee-qa-dev.onrender.com',actor='a0000000-0000-4000-8000-000000000001',id='a0000000-0000-4000-8000-000000000002',date='2026-12-30:dinner';
const config={managerOrigin:manager,managerOrigins:[manager],stationOrigin:legacy,pepper:'0'.repeat(64)};
const call=(h,body,origin=manager,jwt=true)=>h(new Request('https://dev.example.invalid/functions/v1/rm-employee',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...(jwt?{Authorization:'Bearer a.b.c'}:{})},body:JSON.stringify(body)}));
test('explicit selected day/service reaches existing manager list contract',async()=>{const calls=[];const h=employeeHandler({config,managerId:async()=>actor,database:{manage:async(...a)=>{calls.push(a);return{ok:true,posts:[]}}}});assert.equal((await call(h,{operation:'list',address:date})).status,200);assert.equal(calls[0][5],date);assert.equal((await call(h,{operation:'list'})).status,200);assert.equal(calls[1][5],null);});
test('bad calendar and wrong service rejected before DB',async()=>{let calls=0;const h=employeeHandler({config,managerId:async()=>actor,database:{manage:async()=>{calls++;return{ok:true}}}});for(const address of ['2026-02-31:dinner','2026-13-01:dinner','0000-01-01:lunch','2026-12-30:all','2026-12-30:lunch:evil','2026-12-30',' 2026-12-30:lunch','x','2026-2-01:dinner',{},1]){assert.equal((await call(h,{operation:'list',address})).status,400,address);assert.equal((await call(h,{operation:'assign-rank',id,rank:'rang-a',address})).status,400,address);}assert.equal(calls,0);});
test('rank assignment keeps exact requested day/service and rank; other operation ignores address',async()=>{const calls=[];const h=employeeHandler({config,managerId:async()=>actor,database:{manage:async(...a)=>{calls.push(a);return{ok:true}}}});assert.equal((await call(h,{operation:'assign-rank',id,rank:'rang-a',address:date})).status,200);assert.deepEqual([calls[0][4],calls[0][5]],['rang-a',date]);assert.equal((await call(h,{operation:'rename-profile',id,name:'Fictif',address:date})).status,200);assert.equal(calls[1][5],null);});
test('manager auth remains mandatory; station cannot request rank plans',async()=>{let calls=0;const h=employeeHandler({config,managerId:async()=>actor,database:{manage:async()=>{calls++;return {ok:true}}}});assert.equal((await call(h,{operation:'list',address:date},manager,false)).status,403);assert.equal((await call(h,{operation:'list',address:date},legacy,false)).status,403);assert.equal(calls,0);});

test('PIN Passage sends one exterior table on the authenticated private action path',async()=>{
 const post='1'.repeat(64),session='2'.repeat(64),native='https://livefloor-employee-dev.onrender.com';
 const payload={operation:'walkin-exterior',post,session,command:actor,table:id,service:date,guests:3,contract:2};
 const calls=[];
 let failure;
 const h=employeeHandler({config:{...config,nativeStationOrigin:native},managerId:async()=>assert.fail('no manager authentication'),database:{action:async(...args)=>{
  calls.push(args);
  if(failure)throw failure;
  if(args[2].startsWith('walkin-exterior:'))return {ok:true,outcome:'installed',command:actor,employee:id,autoAck:true};
  if(args[2].startsWith('walkin-prepare:'))return {ok:true,outcome:'prepared'};
  if(args[2]==='walkin-reconcile')return {ok:true,outcome:'installed',command:actor};
  return {ok:true};
 }}});
 for(const invalid of [{...payload,guests:51},{...payload,guests:'3'},{...payload,type:'hotel'},{...payload,tables:[id]},{...payload,confirmation:actor},{...payload,service:'2026-02-31:lunch'}]){
  assert.equal((await call(h,invalid,native,false)).status,400);
 }
 assert.equal((await call(h,payload,native,true)).status,403);
 assert.equal((await call(h,payload,native+'.example.invalid',false)).status,404);
 const stale=await call(h,{...payload,contract:undefined},native,false);
 assert.equal(stale.status,409);
 assert.deepEqual(await stale.json(),{ok:false,code:'upgrade'});
 for(const invalid of [{operation:'walkin-reconcile',post,session,command:actor},
  {operation:'walkin-ack',post,session}, {operation:'walkin-ack',post,session,command:actor,table:id}]){
  assert.equal((await call(h,invalid,native,false)).status,400);
 }
 assert.equal(calls.length,0);
 const success=await call(h,payload,native,false);
 assert.equal(success.status,200);
 const installed=await success.json();
 assert.deepEqual(installed,{ok:true,outcome:'installed',command:actor,employee:id,proof:installed.proof});
 assert.match(installed.proof,/^[a-f0-9]{64}$/);
 assert.deepEqual(calls[0].slice(2),[`walkin-exterior:${date}:3`,id,actor]);
 assert.ok(calls[0][0]!==post&&calls[0][1]!==session);
 failure={code:'PT409',detail:'ROOM_UNAVAILABLE'};
 const conflict=await call(h,payload,native,false);
 assert.equal(conflict.status,409);
 assert.deepEqual(await conflict.json(),{ok:false,code:'conflict',detail:'ROOM_UNAVAILABLE'});
 failure={code:'40001'};
 assert.equal((await call(h,payload,native,false)).status,503);
 assert.equal(calls.length,3,'serialization does not trigger a retry in the gateway');
 failure=null;
 assert.equal((await call(h,{...payload,operation:'walkin-prepare'},native,false)).status,200);
 assert.deepEqual(calls[3].slice(2),[`walkin-prepare:${date}:3`,id,actor]);
 assert.equal((await call(h,{operation:'walkin-reconcile',post,session},native,false)).status,200);
 assert.deepEqual(calls[4].slice(2),['walkin-reconcile',null,null]);
 assert.equal((await call(h,{operation:'walkin-ack',post,session,command:actor},native,false)).status,200);
 assert.deepEqual(calls[5].slice(2),['walkin-ack',null,actor]);
 const automatic={operation:'walkin-auto-ack',post,session,command:actor,employee:id,proof:installed.proof};
 for(const altered of [{session:'3'.repeat(64)},{post:'3'.repeat(64)},{employee:actor},{command:id},{proof:'a'.repeat(64)}]){
  assert.equal((await call(h,{...automatic,...altered},native,false)).status,403);
 }
 assert.equal(calls.length,6,'unverified proof never reaches the database');
 assert.deepEqual(await (await call(h,automatic,native,false)).json(),{ok:true});
 assert.deepEqual(calls[6].slice(2),['walkin-auto-ack:'+id,null,actor]);
});
