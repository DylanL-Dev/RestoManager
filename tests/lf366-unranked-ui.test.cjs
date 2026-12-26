'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const p=import('../service-rooms/employee-placement-projection.mjs');const ui=import('../ui/employee/rm-employee-ui.mjs');
const at='2026-12-30T20:01:00+00:00', tables=[{number:1,roomId:'a'},{number:2,roomId:'b'}];
const value={ok:true,at,rights:{employeeId:'fixture-server',role:'server',rank:null,scopes:['all'],defaultScope:'all',can:{accompany:true,install:true}},service:{day:'2026-12-30',key:'dinner'},room_states:{day:'2026-12-30',key:'dinner',observedAt:at,rooms:[{room_id:'a',state:'open',active:true},{room_id:'b',state:'reserve',active:true}]}};
test('la vue autorisée sans rang fonctionne sans fabriquer un rang ou un droit',async()=>{
 const {employeeWorkScopeKey,employeeRoomPlacement}=await p;const {readServerRights}=await ui;
 const rights=readServerRights(value.rights);assert.equal(rights.rankId,null);assert.equal(rights.defaultScope,'all');
 assert.ok(employeeWorkScopeKey(value));const placement=employeeRoomPlacement(value,tables,true);assert.equal(placement.ready,true);assert.deepEqual(placement.newTables,[tables[0]]);assert.equal(placement.permitsNew([2]),false);
});
test('absence de rang seule ne donne aucun périmètre, données non fiables bloquées',async()=>{
 const {employeeWorkScopeKey,employeeRoomPlacement}=await p;
 for(const rights of [{employeeId:'fixture-server',role:'server',rank:null},{employeeId:'fixture-server',role:'server',rank:null,scopes:['mine'],defaultScope:'mine',can:{install:true}},{employeeId:'fixture-server',defaultScope:'all',scopes:[]},{employeeId:'fixture-server',defaultScope:'all',scopes:['all'],rank:{id:''}}]){
  const no={...value,rights};assert.equal(employeeWorkScopeKey(no),null);assert.equal(employeeRoomPlacement(no,tables,true).ready,false);
 }
 assert.equal(employeeRoomPlacement({...value,room_states:null},tables,true).ready,false);
 const ranked={...value,rights:{employeeId:'fixture-server',rank:{id:'rank1'},scopes:['mine'],defaultScope:'mine'}};
 assert.equal(employeeWorkScopeKey(ranked),JSON.stringify(['fixture-server','rank1']));
});
test('contrat facultatif : accès explicitement déclarés, sans repli sur le rôle ou le rang',async()=>{
 const {readServerRights,employeeOperationAllowed}=await ui;
 const raw={employeeId:'fixture-server',role:'server',rank:null,workPolicy:1,scopes:['all'],defaultScope:'all',can:{accompany:true,install:true,release:true,reassign:true,allergies:false}};
 const rights=readServerRights(raw);
 assert.equal(rights.canRelease,true);assert.equal(rights.canReassign,true);assert.equal(rights.canViewAllergies,false);
 for(const op of ['accompany','install','release','reassignment','cancel-claim'])assert.equal(employeeOperationAllowed(rights,op),true);
 const restricted=readServerRights({...raw,can:{accompany:true,install:true,release:false,reassign:false,allergies:true}});
 assert.equal(employeeOperationAllowed(restricted,'release'),false);assert.equal(employeeOperationAllowed(restricted,'reassignment'),false);
 assert.equal(restricted.canViewAllergies,true);
 const invalid=readServerRights({...raw,defaultScope:'unknown'});
 assert.equal(invalid.defaultScope,null);assert.equal(invalid.canAccompany,false);assert.equal(invalid.canRelease,false);
 assert.equal(employeeOperationAllowed(readServerRights({...raw,workPolicy:2}),'install'),false);
});
test('historique rang existant inchangé, absence de rang ne donne pas une nouvelle action',async()=>{
 const {readServerRights,employeeOperationAllowed}=await ui;
 const ranked=readServerRights({employeeId:'fixture-server',rank:{id:'r-a'},scopes:['mine'],defaultScope:'mine',can:{accompany:true,install:true}});
 assert.equal(ranked.canRelease,true);assert.equal(ranked.canReassign,true);
 const host=readServerRights({employeeId:'fixture-host',rank:{id:'all'},scopes:['all'],defaultScope:'all',can:{accompany:true,install:true}});
 assert.equal(host.canRelease,true);assert.equal(host.canReassign,false);
 const no=readServerRights({employeeId:'fixture-server',rank:null,scopes:['all'],defaultScope:'all',can:{accompany:true,install:true}});
 assert.equal(employeeOperationAllowed(no,'release'),false);assert.equal(employeeOperationAllowed(no,'reassignment'),false);
});
test('identité de périmètre invalide les panneaux au changement de service, rang et droits',async()=>{
 const {employeeWorkScopeKey}=await p;
 const policy={...value,rights:{...value.rights,workPolicy:1,can:{accompany:true,install:true,release:true,reassign:true,allergies:false}}};
 const key=employeeWorkScopeKey(policy);assert.ok(key);
 assert.notEqual(employeeWorkScopeKey({...policy,service:{...policy.service,day:'2026-12-31'}}),key);
 assert.notEqual(employeeWorkScopeKey({...policy,rights:{...policy.rights,can:{...policy.rights.can,release:false}}}),key);
 assert.notEqual(employeeWorkScopeKey({...policy,rights:{...policy.rights,rank:{id:'r-b'},scopes:['mine'],defaultScope:'mine'}}),key);
 assert.equal(employeeWorkScopeKey({...policy,rights:{...policy.rights,defaultScope:'invalid'}}),null);
 assert.equal(employeeWorkScopeKey({...policy,rights:{...policy.rights,workPolicy:2}}),null);
});
