import {test} from 'node:test';
import assert from 'node:assert/strict';
import {employeeHandler} from '../supabase/functions/_shared/rm-employee-gateway.mjs';
const actor='10000000-0000-4000-8000-000000000001',sid='10000000-0000-4000-8000-000000000002',emp='10000000-0000-4000-8000-000000000003';
const manager='https://dev.livefloor.fr',station='https://livefloor-employee-dev.onrender.com',other='https://restomanager-v3-supabase-integration.onrender.com';
const config={managerOrigin:other,managerOrigins:[other,manager],stationOrigin:'https://station-qa.example.com',nativeStationOrigin:station,pepper:'a'.repeat(64),project:'https://lykoybacslvmhtzftqsf.supabase.co'};
const jwt=(payload)=>'Bearer a.'+Buffer.from(JSON.stringify(payload)).toString('base64url')+'.b';
const request=(origin,body,auth=jwt({sub:actor,session_id:sid}))=>new Request('https://api.example.test/',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...(auth?{Authorization:auth}:{})},body:JSON.stringify(body)});
test('manager exact settings calls reuse verified Auth actor and session, both manager origins',async()=>{
 const calls=[];const handler=employeeHandler({config,managerId:async()=>actor,database:{workPolicy:async(...a)=>{calls.push(a);return {ok:true}}}});
 const r=await handler(request(manager,{operation:'work-policy-set-permissions',id:emp,settings:{workWithoutRank:true,allergiesAllowed:false}}));
 assert.equal(r.status,200);assert.deepEqual(calls,[[actor,sid,'set-permissions',emp,{workWithoutRank:true,allergiesAllowed:false}]]);
 const v=await handler(request(other,{operation:'work-policy-read',settings:{}}));assert.equal(v.status,200);assert.deepEqual(calls.at(-1),[actor,sid,'read',null,{}]);
});
test('unknown or unverified manager session, bad origin, extra keys and invalid scope never reach DB',async()=>{
 let count=0;const handler=employeeHandler({config,managerId:async()=>actor,database:{workPolicy:async()=>{count++;return {ok:true}}}});
 for(const req of [
  request(station,{operation:'work-policy-set-ranks',settings:{ranksEnabled:false}}),
  request('https://evil.invalid',{operation:'work-policy-read',settings:{}}),
  request(manager,{operation:'work-policy-read',settings:{}},jwt({sub:actor})),
  request(manager,{operation:'work-policy-read',settings:{}},jwt({sub:emp,session_id:sid})),
  request(manager,{operation:'work-policy-set-ranks',settings:{ranksEnabled:'false'}}),
  request(manager,{operation:'work-policy-set-ranks',settings:{ranksEnabled:false,tenant:emp}}),
  request(manager,{operation:'work-policy-set-permissions',id:emp,settings:{workWithoutRank:true,allergiesAllowed:true,role:'fb_admin'}}),
  request(manager,{operation:'work-policy-set-reinforcement',id:emp,settings:{rankId:'a',service:'2026-02-31:dinner',minutes:15}}),
  request(manager,{operation:'work-policy-clear-reinforcement',id:emp,settings:{},restaurant_id:emp})
 ])assert.ok(!(await handler(req)).ok);
 assert.equal(count,0);
});
test('private manager DB denial remains denied; no fallback on missing adapter',async()=>{
 const body={operation:'work-policy-set-reinforcement',id:emp,settings:{rankId:'rang-b',service:'2026-12-26:dinner',minutes:15}};
 const handler=employeeHandler({config,managerId:async()=>actor,database:{workPolicy:async()=>({ok:false,code:'denied'})}});
 assert.equal((await handler(request(manager,body))).status,403);
 assert.ok(!(await employeeHandler({config,managerId:async()=>actor,database:{}})(request(manager,body))).ok);
});
