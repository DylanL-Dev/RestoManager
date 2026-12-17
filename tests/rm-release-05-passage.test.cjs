'use strict';

const assert=require('node:assert/strict');
const test=require('node:test');
const engine=require('../smart-placement-engine.js');
const hours=require('../reservation-engine.js');
const {createPlacementGateway}=require('../placement-gateway.js');
const {service,at,date}=require('./fixtures/rm-ops-05.cjs');

async function passage({clock=at('20:30'),end='23:59',row={},numbers=[7],fresh=true,version=2,onRefresh=()=>{}}={}){
 const {createLiveAdapter}=await import('../placement-express-adapter.mjs');
 const {passageService}=await import('../service-v3-express-data.mjs');
 const fixture=service();
 assert.equal(fixture.fixture.covers,192);
 const reservations=fixture.reservations.map(item=>item.client==='Limite exacte T7'
  ?{...item,time:'19:15',...row}:row.time==='22:45'&&item.time==='23:06'&&item.tables.includes(7)
   ?{...item,status:'released'}:item);
 const tables=fixture.tables.filter(table=>numbers.includes(table.number));
 const plan=tables.filter(table=>table.active&&fixture.rooms.find(room=>room.id===table.roomId).active!==false);
 const state={...fixture,clock,now:{date,time:'20:30'},fresh,reservations,tables:plan,tablePlan:plan,
  scope:'synthetic',revision:'1',catalogInactive:tables.filter(table=>!plan.includes(table)).map(table=>({...table,active:false}))};
 state.passageService=passageService(hours,clock,()=>({dinner:{enabled:true,start:'18:00',end}}));
 const writes=[];
 const gateway=createPlacementGateway({engine,getState:()=>state,now:()=>clock,expressOnly:true,
  getRole:async()=> 'fb_admin',refresh:async()=>onRefresh(state),passageOpen:()=>Boolean(state.passageService),
  tableId:String,rpc:async(...args)=>writes.push(args),
  serverFeatures:()=>({expressService:true,expressServiceV2:version===2,expressInstalled:true,expressOperations:true})});
 return {state,adapter:createLiveAdapter({read:()=>state,source:{},placement:gateway}),writes};
}

const future=(date,time)=>({status:'later',date,time});

test('192 couverts : T7 devient compatible à 20:45, à la minute près et sans écriture',async()=>{
 for(const time of ['20:30','20:44','20:45']){
  const {state,adapter,writes}=await passage({clock:at(time)});
  assert.deepEqual(adapter.walkAvailability(state,4),time==='20:45'?{status:'now'}:future(date,'20:45'));
  assert.equal(adapter.previewWalk(state,4,[7]).ok,time==='20:45');
  assert.deepEqual(writes,[]);
 }
});

test('le service ouvert après minuit permet 00:15, un service clos à 23:59 interdit le report',async()=>{
 for(const time of ['23:50','00:14','00:15']){
  const day=time.startsWith('00')?'2032-11-09':date;
  const {state,adapter}=await passage({clock:Date.parse(`${day}T${time}:00+01:00`),end:'00:45',row:{time:'22:45'}});
  assert.deepEqual(adapter.walkAvailability(state,4),time==='00:15'?{status:'now'}:future('2032-11-09','00:15'));
 }
 const {state,adapter}=await passage({clock:at('23:50'),row:{time:'22:45'}});
 assert.deepEqual(adapter.walkAvailability(state,4),{status:'none'});
});

test('un client installé, une salle fermée ou un groupe trop grand ne donnent aucun horaire',async()=>{
 for(const [options,guests] of [[{row:{status:'seated'}},4],[{numbers:[24]},4],[{},5]]){
  const {state,adapter}=await passage(options);
  assert.deepEqual(adapter.walkAvailability(state,guests),{status:'none'});
 }
});

test('le contrat et les liens de fusion déterminent si T21 et T22 peuvent recevoir sept couverts',async()=>{
 const {state,adapter}=await passage({numbers:[21,22]});
 assert.deepEqual(adapter.walkAvailability(state,7),{status:'now'});
 assert.ok(adapter.previewWalk(state,7,[21,22]).ok);
 state.fusionLinks=[];
 assert.deepEqual(adapter.walkAvailability(state,7),{status:'none'});
 const legacy=await passage({numbers:[21,22],version:1});
 assert.deepEqual(legacy.adapter.walkAvailability(legacy.state,7),{status:'none'});
});

test('des données périmées ne donnent aucune conclusion de disponibilité',async()=>{
 const {state,adapter,writes}=await passage({fresh:false});
 assert.deepEqual(adapter.walkAvailability(state,4),{status:'unavailable'});
 assert.deepEqual(writes,[]);
});

test('une réservation déplaçable reste sur T7 et le clic doit relire la disponibilité',async()=>{
 const {state,adapter,writes}=await passage({clock:at('20:30'),numbers:[7,8]});
 assert.equal(adapter.previewWalk(state,4,[7]).ok,false);
 const plan=adapter.previewWalk(state,4,[8]);
 assert.ok(plan.ok);
 state.reservations.push({id:'collision',status:'seated',date,time:'19:00',tables:[8],guests:4,duration:90});
 await assert.rejects(adapter.walkIn({plan,guests:4,tables:[8],type:'external',scope:state.scope,revision:state.revision,contract:2}),{code:'STALE'});
 assert.deepEqual(writes,[]);
});


test('une réservation sans table sur le créneau rend la disponibilité incertaine',async()=>{
 const {state,adapter,writes}=await passage({clock:at('20:45')});
 state.reservations.push({id:'sans-table',status:'confirmed',date,time:'20:50',tables:[],guests:4,duration:90});
 assert.deepEqual(adapter.walkAvailability(state,4),{status:'uncertain'});
 assert.equal(adapter.previewWalk(state,4,[7]).ok,false);
 assert.deepEqual(writes,[]);
});


test('la fermeture du service pendant la relecture interdit l’écriture',async()=>{
 const {state,adapter,writes}=await passage({clock:at('20:45'),onRefresh:state=>{state.passageService=null;}});
 const plan=adapter.previewWalk(state,4,[7]);
 assert.ok(plan.ok);
 await assert.rejects(adapter.walkIn({plan,guests:4,tables:[7],type:'external',scope:state.scope,revision:state.revision,contract:2}),{code:'OUT_OF_SERVICE'});
 assert.deepEqual(writes,[]);
});
