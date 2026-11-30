'use strict';

const assert=require('node:assert/strict');
const fs=require('node:fs');
const engine=require('../smart-placement-engine.js');
const classic=require('../reservation-engine.js');
const {availability}=require('../service-v3-table-pressure.js');
const {service,simulationState,holds,date,clock,at}=require('./fixtures/rm-ops-05.cjs');

async function audit(){
 const {simulationSnapshot,suggestWalkIn,previewWalk,previewPlacement,suggestions}=await import('../service-v3-express-simulation.mjs');
 const {belongsToService}=await import('../service-v3-express-data.mjs');
 const {createLiveAdapter}=await import('../placement-express-adapter.mjs');
 const state=service(),snapshot=simulationSnapshot(simulationState(state));
 assert.equal(snapshot.reservations.filter(row=>belongsToService(snapshot,row)).reduce((covers,row)=>covers+row.guests,0),192);
 assert.equal(snapshot.reservations.filter(row=>row.time==='20:00').length,5);
 const active=state.tables.filter(t=>t.active&&state.rooms.find(r=>r.id===t.roomId).active!==false);
 const input={reservations:state.reservations,now:clock,duration:90,holds,tablePlan:active,fusionLinks:state.fusionLinks,guests:1};
 const offered=engine.walkInTables(input).map(t=>t.number);
 const simulated=suggestWalkIn(snapshot,1).filter(group=>group.numbers.length===1).map(group=>group.number);
 const expected=[7,8,10,14,16,18,21,22];
 for(const candidates of [offered,simulated])assert.deepEqual([...candidates].sort((a,b)=>a-b),expected);
 const reasons={
  1:'Réservation à 20:00',2:'Réservations à 20:00 et 21:15, chevauchement de 15 min',
  3:'Réservation à 20:00',4:'Installé à 18:10, aucun départ déclaré',
  5:'Passage installé à 18:55',6:'Réservation à 21:15 dans la fenêtre du passage 20:00–21:30',
  7:'Réservation à 21:30, exactement à la fin de la fenêtre',
  8:'Client précédent libéré explicitement',9:'Maintien actif à 20:00',
  10:'Maintien expiré à 19:59',11:'Fusion prévue T11/T12 à 20:40',12:'Fusion prévue T11/T12 à 20:40',
  13:'Réservation en retard depuis 19:10',14:'Aucun blocage sur le créneau',
  15:'Client arrivé à 19:55, réservation en cours',16:'Aucun blocage, capacité de 2',
  17:'Réservation à 20:00',18:'Aucun blocage sur le créneau',
  19:'Réservation à 20:00',20:'Réservation à 20:45 dans la fenêtre du passage',
  21:'Aucun blocage, membre de la fusion T21/T22',22:'Aucun blocage, membre de la fusion T21/T22',
  23:'Table désactivée',24:'Salle fermée'
 };
 const rows=state.tables.map(table=>{
  const n=table.number,listed=expected.includes(n);
  const classicFree=active.includes(table)&&availability({date,time:'20:00',tables:[table],...input}).remaining===1;
  assert.equal(classicFree,listed,'Classic availability T'+n);
  const activeTable=active.includes(table);
  const operational=activeTable?engine.preview({...input,mode:'walk-in',targetTables:[n],allowRoomChange:true}):{ok:false,code:'INACTIVE'};
  if(activeTable){
   const simulatedPlan=previewWalk(snapshot,1,[n]);
   assert.deepEqual([simulatedPlan.ok,simulatedPlan.code,simulatedPlan.changes],[operational.ok,operational.code,operational.changes],'Simulation T'+n);
  }
  return {table:n,room:table.roomId,capacity:table.capacity,placement:offered.includes(n),
   simulation:simulated.includes(n),classic:classicFree,reason:reasons[n],walkInOperations:operational.ok?
    {status:operational.changes.length?'reassignable':'direct',moves:operational.changes.map(move=>[move.from,move.to])}:
    {status:'blocked',code:operational.code}};
 });
 assert.equal(engine.walkInTables({...input,guests:3}).some(t=>t.number===16),false);
 const fusion=engine.walkInGroups({...input,guests:7});
 assert.ok(fusion.some(group=>group.numbers.join(',')==='21,22'));
 assert.ok(!fusion.some(group=>group.numbers.includes(11)||group.numbers.includes(12)));
 assert.deepEqual(suggestWalkIn(snapshot,7).map(group=>group.numbers),fusion.map(group=>group.numbers));
 const [first,second,priority,waiting]=state.reservations;
 assert.equal(classic.overlaps(first,second),true);
 assert.equal(classic.overlaps({...first,duration:75},second),false);
 const compare=n=>engine.preview({...input,guests:undefined,reservationId:priority.id,targetTables:[n]});
 const engineInput={...input,guests:undefined};
 const express=createLiveAdapter({read:()=>snapshot,source:{},placement:{
  capabilities:()=>({version:2,operations:true}),
  preview:(reservationId,targetTables,options)=>engine.preview({...engineInput,reservationId,targetTables,...options}),
  suggest:(reservationId,options)=>engine.suggest({...engineInput,reservationId,...options})
 }});
 const livePlans=express.suggestions({...snapshot,tables:active},priority,null,{allowRoomChange:true});
 const simulationPlans=suggestions(snapshot,priority,null,{allowRoomChange:true});
 const status=(plans,n)=>{
  const entry=plans.entries.find(entry=>entry.table.number===n);
  if(!entry)return {code:'INACTIVE'};
  if(!entry.plan.ok)return {code:entry.plan.code,detail:entry.plan.detail,message:entry.plan.message};
  return {code:entry.plan.kind,primary:plans.primary.includes(entry),changes:entry.plan.changes.map(move=>[move.from,move.to])};
 };
 for(const row of rows){
  row.reservation501={engine:status(livePlans,row.table),simulation:status(simulationPlans,row.table)};
  assert.equal(row.reservation501.engine.code,row.reservation501.simulation.code,'Placement T'+row.table);
 }
 express.close();
 assert.equal(compare(4).code,'TARGET_OCCUPIED');
 assert.equal(previewPlacement(snapshot,priority.id,4).code,'TARGET_OCCUPIED');
 assert.equal(compare(5).code,'TARGET_OCCUPIED');
 const plan=previewPlacement(snapshot,priority.id,3);
 assert.deepEqual(plan.changes.map(move=>[move.id,move.status,move.to]),[[waiting.id,'reserved',[1]]]);
 assert.ok(compare(3).ok);
 assert.equal(engine.preview({...input,guests:undefined,reservationId:first.id,targetTables:[2]}).code,'NO_SAFE_PLAN');
 assert.equal(engine.preview({...input,guests:undefined,reservationId:second.id,targetTables:[2]}).code,'NO_SAFE_PLAN');
 assert.equal(engine.walkInTables({...input,now:at('19:45')}).some(t=>t.number===6),true);
 assert.equal(engine.walkInTables({...input,duration:75}).some(t=>t.number===6),true);
 assert.equal(engine.walkInTables({...input,now:at('20:01')}).some(t=>t.number===6),false);
 const previousDay={id:'previous',date:'2032-11-07',time:'23:30',duration:90,status:'reserved',tables:[6]};
 const afterMidnight=Date.parse('2032-11-08T00:15:00+01:00');
 const table6=active.find(t=>t.number===6);
 assert.equal(engine.walkInTables({...input,now:afterMidnight,tablePlan:[table6],reservations:[previousDay]}).length,0);
 assert.equal(availability({date,time:'00:15',guests:1,now:afterMidnight,tables:[table6],reservations:[previousDay]}).remaining,0);
 return {time:snapshot.now,fixture:state.fixture,rows,expected};
}

audit().then(results=>{
 const data=JSON.stringify(results,null,2);
 if(process.argv[2])fs.writeFileSync(process.argv[2],data+'\n');
 console.log(data);
}).catch(error=>{console.error(error);process.exitCode=1;});
