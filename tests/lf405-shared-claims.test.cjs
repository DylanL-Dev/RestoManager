'use strict';
const assert=require('node:assert/strict');const test=require('node:test');
const {classify,escortClaimsVerdict}=require('../placement-gateway.js');
const source=import('data:text/javascript;base64,'+require('node:fs').readFileSync(require('node:path').join(__dirname,'../service-sync.js')).toString('base64'));
const stamp='2026-12-26T11:00:00.000Z'; const a='00000000-0000-4000-8000-000000000001'; const b='00000000-0000-4000-8000-000000000002';
const before={revision:'9',capabilities:{escort_hold:1}};
const raw={revision:'9',observed_at:stamp,valid_until:'2026-12-26T11:00:05.000Z',claims:[{reservation_id:a,own:false}]};
const reservations=[{id:a,status:'confirmed'},{id:b,status:'confirmed'}];
const read=async(rawValue=raw,clock=()=>1000,rev=before)=>{
 const {readEscortClaimsProjection}=await source;
 return readEscortClaimsProjection({rpc:async(name,args)=>{assert.equal(name,'express_claims_v2');assert.deepEqual(args,{p_revision:rev.revision});return {data:rawValue,error:null}}},rev,reservations,clock);
};
test('la lecture des prises est bornée à la révision, aux dossiers autorisés et à cinq secondes',async()=>{
 const result=await read();assert.equal(result?.revision,'9');assert.deepEqual(result?.ids,[a]);assert.equal(result?.expiresAt,6000);
 const empty=await read({...raw,claims:[]});assert.deepEqual(empty?.ids,[]);
 for(const value of [{...raw,revision:'8'},{...raw,valid_until:'2026-12-26T11:00:06Z'},{...raw,valid_until:stamp},{...raw,claims:[{reservation_id:a,own:true}]},{...raw,claims:[{reservation_id:a,own:false},{reservation_id:a,own:false}]},{...raw,claims:[{reservation_id:'foreign',own:false}]}])assert.equal(await read(value),null);
 let ticks=0;assert.equal(await read(raw,()=>ticks++===0?1000:7000),null);ticks=0;assert.equal(await read(raw,()=>ticks++===0?1000:NaN),null);ticks=0;assert.equal(await read(raw,()=>ticks++===0?1000:999),null);
});
test('la consultation OFF ne lance aucun appel et le doute ON est bloquant',async()=>{
 const {readEscortClaimsProjection}=await source;
 assert.equal(await readEscortClaimsProjection({rpc:()=>assert.fail('OFF must not call')},{revision:'9',capabilities:{}},reservations,()=>1000),null);
 assert.equal(await readEscortClaimsProjection({rpc:async()=>({data:null,error:{code:'42501'}})},before,reservations,()=>1000),null);
 for(const code of ['40001','PT409']) {
  let calls=0;
  const projection=await readEscortClaimsProjection({rpc:async()=>{calls++;return {data:raw,error:{code,details:'NOT_SYNCED'}};}},before,reservations,()=>1000);
  assert.equal(projection,null);
  assert.equal(calls,1);
 }
 assert.equal(escortClaimsVerdict({revision:'9'},[a],1000),null);
 assert.equal(escortClaimsVerdict({revision:'9',escortHold:1,escortClaims:null},[a],1000),'NOT_SYNCED');
 assert.equal(escortClaimsVerdict({scope:'A',revision:'9',escortHold:1,escortClaims:{scope:'A',revision:'8',ids:[],expiresAt:6000}},[a],1000),'NOT_SYNCED');
 assert.equal(escortClaimsVerdict({scope:'A',revision:'9',escortHold:1,escortClaims:{scope:'A',revision:'9',ids:[a],expiresAt:6000}},[b,a],1000),'CLAIMED_ELSEWHERE');
 assert.equal(escortClaimsVerdict({scope:'A',revision:'9',escortHold:1,escortClaims:{scope:'A',revision:'9',ids:[a],expiresAt:6000}},[b],1000),null);
 assert.equal(escortClaimsVerdict({scope:'B',revision:'9',escortHold:1,escortClaims:{scope:'A',revision:'9',ids:[],expiresAt:6000}},[b],1000),'NOT_SYNCED');
 assert.equal(escortClaimsVerdict({revision:'9',escortHold:1,escortClaims:{revision:'9',ids:[],expiresAt:6000}},[b],1000),'NOT_SYNCED');
 assert.equal(escortClaimsVerdict({scope:'A',revision:'9',escortHold:1,escortClaims:{scope:'A',revision:'9',ids:[],expiresAt:1000}},[a],1000),'NOT_SYNCED');
 assert.equal(escortClaimsVerdict({revision:'9',escortHold:2,escortClaims:{revision:'9',ids:[],expiresAt:6000}},[a],1000),'NOT_SYNCED');
 assert.equal(classify({code:'23514',details:'CLAIMED_ELSEWHERE'}),'CLAIMED_ELSEWHERE');
});

test('la passerelle ne transmet aucun plan lorsque la cible ou la permutation est réclamée, même après aperçu',async()=>{
 const {createPlacementGateway}=require('../placement-gateway.js'),engine=require('../smart-placement-engine.js');
 const now=Date.parse('2032-11-08T18:45Z'),scope='fictif:manager',revision='9';
 const records=[{id:a,client:'Fictif A',date:'2032-11-08',time:'19:45',duration:90,status:'reserved',tables:[1],guests:2,editVersion:'A'},
  {id:b,client:'Fictif B',date:'2032-11-08',time:'19:45',duration:90,status:'reserved',tables:[2],guests:2,editVersion:'B'}];
 const state={scope,revision,reservations:records,tablePlan:[1,2].map(number=>({number,capacity:2,roomId:'main'})),escortHold:1,escortClaims:{scope,revision,ids:[],expiresAt:6000}};
 let onRefresh=()=>{},calls=0;
 const gateway=createPlacementGateway({engine,getState:()=>state,expressOnly:true,now:()=>now,monotonic:()=>1000,
  getRole:async()=> 'fb_admin',tableId:n=>'t'+n,serverFeatures:()=>({expressService:true,expressServiceV2:true,expressInstalled:true,expressOperations:true}),
  refresh:async()=>onRefresh(),rpc:async()=>{calls++;assert.fail('write forbidden')}});
 const plan=gateway.preview(a,[2]);assert.equal(plan.ok,true);assert.ok(plan.changes.some(c=>c.id===b));
 state.escortClaims.ids=[a];assert.equal(gateway.preview(a,[1]).code,'CLAIMED_ELSEWHERE');
 state.escortClaims.ids=[b];assert.equal(gateway.preview(a,[2]).code,'CLAIMED_ELSEWHERE');
 state.escortClaims.ids=[];onRefresh=()=>{state.escortClaims.ids=[b]};
 await assert.rejects(gateway.seat(plan),{code:'CLAIMED_ELSEWHERE'});
 state.escortClaims.ids=[];onRefresh=()=>{state.escortClaims.expiresAt=1000};
 await assert.rejects(gateway.seat(plan),{code:'NOT_SYNCED'});
 assert.equal(calls,0);
 state.escortHold=undefined;assert.equal(gateway.preview(a,[2]).ok,true);
});
