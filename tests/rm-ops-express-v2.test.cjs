'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const engine=require('../smart-placement-engine.js');
const {createPlacementGateway}=require('../placement-gateway.js');

const date='2032-11-08',now=Date.parse(date+'T18:45Z');
const room='main',uuid=n=>'40000000-0000-4000-8000-'+String(n).padStart(12,'0');
const row=(i,guests)=>({id:String(i),client:'Client fictif '+i,date,time:'19:45',duration:90,
 status:'reserved',tables:[i],guests,editVersion:'version-'+i});
const table=(n,capacity=2,roomId=room)=>({number:n,capacity,roomId});
const chain=n=>({
 reservations:Array.from({length:n},(_,i)=>row(i+1,2+i*2)),
 tablePlan:Array.from({length:n+1},(_,i)=>table(i+1,2+i*2)),now,fusionLinks:[]
});

test('première affectation : zéro, une ou deux tables libres et compatibles',()=>{
 const target={...row(1,2),tables:[]};
 const input={reservationId:target.id,now,fusionLinks:[[6,8]],reservations:[target],
  tablePlan:[table(6),table(8),table(9,4),table(10,1),{...table(11),active:false},
   {...table(12,4),capacityMin:3}]};
 const hold={number:8,start:now,end:now+60000,expiry:now+60000};
 const seated={...row(2,2),tables:[6],status:'seated',date:'2032-11-07'};
 const future={...row(3,2),tables:[9],time:'21:00'};
 for(const [reservations,holds,expected] of [
  [[target,seated,future],[hold],[]],
  [[target,seated,future],[],[8]],
  [[target,future],[],[6,8]],
  [[target],[],[6,8]]
 ]){
  const {choices}=engine.suggest({...input,reservations,holds});
  assert.deepEqual(choices.map(plan=>plan.targetTables[0]),expected);
  assert.ok(choices.every(plan=>plan.firstAssignment&&plan.kind==='direct'&&plan.changes.length===0));
 }
 assert.equal(engine.preview({...input,targetTables:[6,8]}).code,'FUSION_UNSUPPORTED');
 assert.equal(engine.preview({...input,targetTables:[6],mode:'reassign'}).ok,false);
 assert.equal(engine.preview({...input,targetTables:[9],reservations:[target,future]}).code,'NO_SAFE_PLAN');
 assert.equal(engine.preview({...input,targetTables:[6],reservations:[{...target,status:'seated'}]}).code,'ALREADY_SEATED');
});

test('première affectation : passerelle explicite, versionnée, sans repli ni double envoi',async()=>{
 const target={...row(1,2),tables:[]};
 const state={scope:'restaurant:équipe',revision:'7',reservations:[target],tablePlan:[table(6),table(8)]};
 let enabled=false,role='fb_admin';
 const calls=[];
 const g=createPlacementGateway({engine,expressOnly:true,getState:()=>state,tableId:uuid,now:()=>now,
  getRole:async()=>role,serverFeatures:()=>({expressService:true,expressServiceV2:true,expressInstalled:true,
   expressOperations:true,expressFirstSeat:enabled}),refresh:async()=>{},
  rpc:async(name,args)=>{
   calls.push([name,args]);
   Object.assign(target,{tables:[6],status:'seated'});
   return {seated_at:new Date(now).toISOString()};
  }});
 assert.equal(g.preview('1',[6]).code,'CAPABILITY_REQUIRED');
 enabled=true;
 const plan=g.preview('1',[6]);
 assert.equal(plan.firstAssignment,true);
 role='reception';
 await assert.rejects(g.seat(plan),{code:'FORBIDDEN'});
 role='fb_admin';
 target.editVersion='nouvelle-version';
 await assert.rejects(g.seat(plan),{code:'STALE'});
 const fresh=g.preview('1',[6]);
 enabled=false;
 await assert.rejects(g.seat(fresh),{code:'CAPABILITY_REQUIRED'});
 assert.deepEqual(calls,[]);
 enabled=true;
 const results=await Promise.all([g.seat(fresh),g.seat(fresh)]);
 assert.ok(results.every(result=>result.verified));
 assert.deepEqual(calls,[['express_first_seat_v1',{p_revision:'7',p_reservation_id:'1',p_expected_status:'reserved',
  p_version:'nouvelle-version',p_table:uuid(6)}]]);
});

test('B3 solveur : chaînes jusqu’à huit dossiers, avec graphe connecté et refus des clients protégés',()=>{
 for(let size=3;size<=8;size++){
  const state=chain(size);
  const result=engine.preview({...state,reservationId:'1',targetTables:[2]});
  assert.equal(result.ok,true);
  assert.equal(result.changes.length,size-1);
  assert.deepEqual(result.changes.map(move=>[move.from[0],move.to[0]]),
   Array.from({length:size-1},(_,i)=>[i+2,i+3]));
  state.reservations[1].status='arrived';
  assert.equal(engine.preview({...state,reservationId:'1',targetTables:[2]}).detail.reason,'protected');
  state.reservations[1].status='seated';
  assert.equal(engine.preview({...state,reservationId:'1',targetTables:[2]}).code,'TARGET_OCCUPIED');
 }
});

test('B3 fusions : seuls les groupes connexes et disponibles de la même salle sont proposés',()=>{
 const state={reservations:[],tablePlan:[table(1),table(2),table(3),table(4),table(5),table(6,2,'salon')],
  fusionLinks:[[1,2],[2,3],[3,4],[4,6]],now};
 for(const guests of [4,6,8]){
  const count=guests/2;
  const options=engine.walkInGroups({...state,guests});
  assert.ok(options.some(g=>g.numbers.length===count));
  assert.ok(options.every(g=>!g.numbers.includes(5)&&!g.numbers.includes(6)));
 }
 assert.equal(engine.canWalkInGroup({...state,guests:4},[1,3]),false);
 assert.equal(engine.canWalkInGroup({...state,guests:4},[1,2]),true);
 assert.equal(engine.canWalkInGroup({...state,guests:4,holds:[{number:2,start:now,end:now+60000,expiry:now+60000}]},[1,2]),false);
 const target={...row(1,4),tables:[1,2]},input={...state,reservationId:'1',targetTables:[1,2],reservations:[target]};
 assert.equal(engine.preview(input).ok,true);
 assert.equal(engine.preview({...input,fusionLinks:[]}).ok,false);
 assert.equal(engine.preview({...input,targetTables:[3,4]}).ok,false);
});

test('B3 passerelle : la chaîne v2 transmet toutes les versions et refuse une révision ou capacité changée',async()=>{
 const state={...chain(3),scope:'restaurant:équipe',revision:'7'};
 let versioned=true,refreshes=0;
 const calls=[];
 const g=createPlacementGateway({engine,expressOnly:true,getState:()=>state,tableId:uuid,now:()=>now,
  getRole:async()=> 'fb_admin',serverFeatures:()=>({expressService:true,expressServiceV2:versioned}),
  refresh:async()=>{refreshes++},
  rpc:async(name,args)=>{
   calls.push([name,args]);
   state.reservations.forEach((r,i)=>{r.tables=[i+2];if(i===0)r.status='seated';});
   return {seated_at:new Date(now).toISOString()};
  }});
 const p=g.preview('1',[2]);
 state.revision='8';
 await assert.rejects(g.seat(p),{code:'STALE'});
 const fresh=g.preview('1',[2]);
 versioned=false;
 await assert.rejects(g.seat(fresh),{code:'STALE'});
 assert.equal(calls.length,0);
 versioned=true;
 const results=await Promise.all([g.seat(g.preview('1',[2])),g.seat(g.preview('1',[2]))]);
 assert.ok(results.every(r=>r.verified));
 assert.equal(calls.length,1);
 assert.equal(calls[0][0],'express_seat_v2');
 assert.deepEqual(calls[0][1].p_changes.map(c=>c.expected_version),['version-1','version-2','version-3']);
 assert.ok(refreshes>=4);
});

test('B3 passage : une réponse incertaine est relue sans réémission et un reçu ne bascule pas en v1',async()=>{
 const state={scope:'restaurant:équipe',revision:'1',reservations:[],tablePlan:[table(1),table(2)],fusionLinks:[[1,2]]};
 let versioned=true,refreshes=0,writes=0;
 const g=createPlacementGateway({engine,expressOnly:true,getState:()=>state,tableId:uuid,now:()=>now,
  getRole:async()=> 'fb_admin',serverFeatures:()=>({expressService:true,expressServiceV2:versioned}),
  refresh:async()=>{refreshes++;},
  rpc:async(name,args)=>{
   assert.equal(name,'express_walkin_v2');assert.equal(args.p_room,'237a');
   assert.deepEqual(args.p_tables,[uuid(1),uuid(2)]);
   writes++;
   if(args.p_confirmation)throw TypeError('Failed to fetch');
   return {status:'room_conflict',token:'jeton-fictif',reservation_id:'réservation-fictive',revision:'1'};
  }});
 const draft={contract:2,revision:state.revision,scope:state.scope,tables:[1,2],type:'hotel',guests:4,name:' 237A '};
 const reply=await g.walkIn(draft);
 assert.equal(reply.roomConflict,true);
 const confirm={...draft,confirmation:reply.token};
 await assert.rejects(g.walkIn(confirm),{code:'RESULT_UNKNOWN'});
 assert.equal(writes,2);assert.equal(refreshes,3);
 versioned=false;
 await assert.rejects(g.walkIn(confirm),{code:'CAPABILITY_REQUIRED'});
 assert.equal(writes,2);
});

test('RM-OPS-04 édition : capacité, contexte et version exigés, échec réseau relu sans réécriture',async()=>{
 const current={...row(1,2),status:'seated'};
 const state={scope:'établissement-a',revision:'1',reservations:[current],tablePlan:[table(1),table(2)]};
 let capable=false,role='fb_admin',refreshes=0,writes=0;
 const gateway=createPlacementGateway({engine,expressOnly:true,getState:()=>state,tableId:uuid,now:()=>now,
  getRole:async()=>role,serverFeatures:()=>({expressService:true,expressServiceV2:true,expressInstalled:capable}),
  refresh:async()=>{refreshes++},
  rpc:async(name,args)=>{
   writes++;
   assert.equal(name,'express_edit_installed_v1');
   assert.equal(args.p_version,current.editVersion);
   assert.deepEqual(args.p_destination,[uuid(2)]);
   throw TypeError('Failed to fetch');
  }});
 const request={id:'1',scope:state.scope,revision:state.revision,version:current.editVersion,
  name:'Camille Fictive',type:'exterieur',room:'',guests:2,destination:[2]};
 await assert.rejects(gateway.editInstalled(request),{code:'CAPABILITY_REQUIRED'});
 capable=true;
 role='reception';
 await assert.rejects(gateway.editInstalled(request),{code:'FORBIDDEN'});
 role='fb_admin';
 await assert.rejects(gateway.editInstalled({...request,scope:'établissement-b'}),{code:'NOT_SYNCED'});
 await assert.rejects(gateway.editInstalled({...request,version:'ancienne'}),{code:'STALE'});
 assert.equal(writes,0);
 await assert.rejects(gateway.editInstalled(request),{code:'RESULT_UNKNOWN'});
 assert.equal(writes,1);
 assert.equal(refreshes,3);
});

test('un dossier confirmé avec preuve interne peut choisir une autre fusion libre sans déplacer un dossier existant',()=>{
 const target={...row(1,4),status:'confirmed',capacityRevisable:true};
 const state={reservationId:target.id,now,
  reservations:[target,{...row(2,2),tables:[7]}],
  tablePlan:[table(1,4),table(5),table(6),table(7)],fusionLinks:[[5,6],[6,7]]};
 const fusion=engine.preview({...state,targetTables:[5,6]});
 assert.equal(fusion.firstAssignment,true);
 assert.deepEqual(fusion.changes,[]);
 assert.equal(engine.preview({...state,targetTables:[6,7]}).ok,false);
 assert.equal(engine.preview({...state,fusionLinks:[],targetTables:[5,6]}).ok,false);
 assert.equal(engine.preview({...state,targetTables:[1]}).firstAssignment,true);
});

test('la passerelle transmet la fusion choisie avec la révision et la version du dossier confirmé',async()=>{
 const target={...row(1,4),status:'confirmed',capacityRevisable:true};
 const state={scope:'restaurant:équipe',revision:'7',reservations:[target],
  tablePlan:[table(1,4),table(5),table(6)],fusionLinks:[[5,6]]};
 const calls=[];
 let enabled=false;
 const gateway=createPlacementGateway({engine,expressOnly:true,getState:()=>state,tableId:uuid,now:()=>now,
  getRole:async()=>'fb_admin',serverFeatures:()=>({expressService:true,expressServiceV2:true,capacityFirstInstall:enabled}),
  refresh:async()=>{},rpc:async(name,args)=>{
   calls.push([name,args]);Object.assign(target,{tables:[5,6],status:'seated',capacityRevisable:false});
   return {seated_at:new Date(now).toISOString()};
  }});
 assert.equal(gateway.preview(target.id,[5,6]).code,'CAPABILITY_REQUIRED');
 enabled=true;
 const stale=gateway.preview(target.id,[5,6]);
 state.revision='8';
 await assert.rejects(gateway.seat(stale),{code:'STALE'});
 assert.deepEqual(calls,[]);
 const fresh=gateway.preview(target.id,[5,6]);
 assert.equal((await gateway.seat(fresh)).verified,true);
 assert.deepEqual(calls,[['rm_release05_install_v1',{p_revision:'8',p_reservation_id:'1',p_version:'version-1',
  p_tables:[uuid(5),uuid(6)]}]]);
});

test('une promesse explicite interdit les autres propositions et le déplacement indirect',()=>{
 const target={...row(1,2),status:'confirmed',capacityPromised:true};
 const state={now,reservations:[target,row(2,2)],tablePlan:[table(1),table(2),table(3)],fusionLinks:[]};
 assert.equal(engine.preview({...state,reservationId:'1',targetTables:[1]}).ok,true);
 assert.equal(engine.preview({...state,reservationId:'1',targetTables:[3]}).code,'PROMISED_TABLE');
 assert.equal(engine.preview({...state,reservationId:'2',targetTables:[1]}).ok,false);
});
