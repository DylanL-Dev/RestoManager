'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const ui=import('../ui/employee/rm-employee-ui.mjs');
const row={id:'synthetic-1',status:'confirmed',claimed:false,own_claim:false};
const rights={canAccompany:true,canInstall:true};
test('la reprise de la prise propre ne redemande ni nouvelle preuve ni renouvellement',async()=>{
 const {employeeEscortDecision}=await ui;
 assert.equal(employeeEscortDecision(1,{...row,claimed:true,own_claim:true},rights,true),'resume');
 assert.equal(employeeEscortDecision(1,row,rights,true),'acquire');
 assert.equal(employeeEscortDecision(1,{...row,claimed:true,own_claim:false},rights,true),'other');
});
test('état non vérifié ou droits absents : aucune nouvelle action',async()=>{
 const {employeeEscortDecision}=await ui;
 for(const r of [{...row,claimed:'false'}, {...row,own_claim:null},{...row,claimed:false,own_claim:true}])assert.equal(employeeEscortDecision(1,r,rights,true),'unknown');
 assert.equal(employeeEscortDecision(1,row,rights,false),'unknown');
 assert.equal(employeeEscortDecision(2,row,rights,true),'unknown');
 assert.equal(employeeEscortDecision(1,row,{canAccompany:false},true),'denied');
 assert.equal(employeeEscortDecision(1,{...row,claimed:true,own_claim:true},{canAccompany:false},true),'denied');
 assert.equal(employeeEscortDecision(undefined,{...row,own_claim:null},rights,false),'legacy');
});
test('actions d’installation et annulation strictement réservées à la prise propre',async()=>{
 const {employeeEscortActionAllowed}=await ui;
 const own={...row,claimed:true,own_claim:true};
 assert.equal(employeeEscortActionAllowed(1,'accompany',row,rights,true),true);
 assert.equal(employeeEscortActionAllowed(1,'accompany',own,rights,true),false);
 for(const op of ['install','cancel-claim','reassignment']){
  assert.equal(employeeEscortActionAllowed(1,op,own,rights,true),true);
  assert.equal(employeeEscortActionAllowed(1,op,row,rights,true),false);
  assert.equal(employeeEscortActionAllowed(1,op,own,rights,false),false);
 }
 assert.equal(employeeEscortActionAllowed(1,'install',own,{canAccompany:true,canInstall:false},true),false);
});
test('le bouton de reprise est distinct, prise étrangère et état inconnu ne proposent aucun accompagnement',async()=>{
 const {renderArrivalCard}=await ui;
 const a={id:row.id,name:'Test fictif',pax:2,time:'20:00',state:'expected'};
 assert.match(renderArrivalCard({...a,escortDecision:'resume'},rights),/Reprendre l’accompagnement/);
 assert.doesNotMatch(renderArrivalCard({...a,escortDecision:'resume'},rights),/data-rmemp-action="accompany"/);
 for(const state of ['other','unknown','denied'])assert.doesNotMatch(renderArrivalCard({...a,escortDecision:state},rights),/data-rmemp-action="(?:accompany|resume-accompany)"/);
 assert.match(renderArrivalCard({...a,escortDecision:'acquire'},rights),/Je l’accompagne/);
 assert.match(renderArrivalCard(a,rights),/Il est là/);
});
