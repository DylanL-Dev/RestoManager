'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const engine=require('../smart-placement-engine.js');
const {availability}=require('../service-v3-table-pressure.js');
const date='2032-11-08',now=Date.parse(date+'T19:00:00Z');
const room=(number,roomId='main',capacity=4)=>({number,roomId,capacity});
const booking=(id,tables,extra={})=>({id,client:id,date,time:'20:00',guests:2,duration:90,status:'reserved',tables,...extra});
const input={now,tablePlan:[room(2),room(6),room(8,'other'),room(9,'other')],fusionLinks:[[8,9]],
 reservations:[booking('A',[2]),booking('B',[6],{time:'20:30'})]};

test('la permutation de préparation utilise le créneau prévu et protège les installés',()=>{
 const plan=engine.preview({...input,mode:'reassign',reservationId:'A',targetTables:[6]});
 assert.equal(plan.mode,'reassign');
 assert.equal(plan.kind,'swap');
 assert.deepEqual(plan.changes.map(move=>[move.id,move.to]),[['B',[2]]]);
 const protectedInput={...input,reservations:[input.reservations[0],{...input.reservations[1],status:'seated'}]};
 assert.equal(engine.preview({...protectedInput,mode:'reassign',reservationId:'A',targetTables:[6]}).code,'TARGET_OCCUPIED');
});

test('déplace une réservation pour un passage seulement avec un plan complet',()=>{
 const data={...input,reservations:[input.reservations[1]],guests:1};
 const plan=engine.preview({...data,mode:'walk-in',targetTables:[6]});
 assert.deepEqual(plan.changes.map(move=>[move.id,move.to]),[['B',[2]]]);
 assert.equal(engine.preview({...data,mode:'walk-in',targetTables:[8,9],guests:7}).kind,'direct');
 assert.equal(engine.preview({...data,mode:'walk-in',targetTables:[6],tablePlan:[room(6)]}).code,'NO_SAFE_PLAN');
 assert.equal(engine.preview({...data,mode:'walk-in',targetTables:[6],tablePlan:[room(6),room(8,'other')]}).code,'ROOM_CHANGE_REQUIRED');
 assert.equal(engine.preview({...data,mode:'walk-in',targetTables:[6],tablePlan:[room(6),room(8,'other')],allowRoomChange:true}).changes[0].roomChange,true);
});

test('privilégie une seule réaffectation quand une table compatible est libre',()=>{
 const data={...input,tablePlan:[room(2),room(6),room(8),room(9)],guests:1,
  reservations:[booking('A',[2]),booking('B',[6],{time:'20:30'}),booking('C',[9])]};
 const plan=engine.preview({...data,mode:'walk-in',targetTables:[6]});
 assert.deepEqual(plan.changes.map(move=>[move.id,move.to]),[['B',[8]]]);
});

test('déplacement volontaire sur la fenêtre résiduelle et disponibilité classique à minuit',()=>{
 const seated=booking('P',[2],{time:'19:00',status:'seated',seatedAt:date+'T17:55:00Z'});
 const data={...input,guests:1,reservations:[seated,booking('F',[6],{time:'20:45'})]};
 assert.equal(engine.moveInstalledGroups(data,'P').some(group=>group.numbers.includes(6)),true);
 assert.equal(engine.walkInGroups(data).some(group=>group.numbers.includes(6)),false);
 const previous=booking('Veille',[6],{date:'2032-11-07',time:'23:30'});
 assert.equal(availability({date,time:'00:15',tables:[room(6)],reservations:[previous]}).remaining,0);
});
