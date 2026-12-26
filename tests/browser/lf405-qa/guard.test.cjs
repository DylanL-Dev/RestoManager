'use strict';
const assert=require('node:assert/strict'),test=require('node:test');
const {stationAllowed,managerClaimsAllowed}=require('./guard.cjs');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const A='a'.repeat(64),B='b'.repeat(64),token='c'.repeat(64),otherToken='d'.repeat(64);
const fixture=uuid(1),foreign=uuid(2),v1=uuid(3),v2=uuid(4);
const scope={reservations:new Set([fixture]),managerRevisions:new Set(['42']),profiles:new Map(),profileIds:new Set(),codes:new Set(),postIds:new Set()};
const post={credential:A,tokens:new Set([token]),observedVersions:new Map([[token,new Map([[fixture,v1]])]])};
const msg={operation:'action',post:A,session:token,action:'accompany',reservation:fixture,version:v1};
test('only exact fixture and version observed via this post session permits tested action',()=>{
 for(const action of ['accompany','cancel-claim','install','release'])assert.equal(stationAllowed({...msg,action},scope,post),true);
 assert.equal(stationAllowed({...msg,reservation:foreign},scope,post),false);
 assert.equal(stationAllowed({...msg,version:v2},scope,post),false);
 assert.equal(stationAllowed({...msg,session:otherToken},scope,post),false);
 assert.equal(stationAllowed({...msg,post:B},scope,post),false);
 assert.equal(stationAllowed({...msg,action:'delete'},scope,post),false);
 assert.equal(stationAllowed({...msg,tenant:uuid(99)},scope,post),false);
 assert.equal(stationAllowed(msg,{...scope,reservations:new Set()},post),false);
});
test('action cannot be used with missing proof even if UUID and token are valid',()=>{
 assert.equal(stationAllowed(msg,scope,{...post,observedVersions:new Map()}),false);
 assert.equal(stationAllowed(msg,scope,{...post,observedVersions:new Map([[otherToken,new Map([[fixture,v1]])]])}),false);
});
test('retain prior fail-closed read and close restrictions without new actions',()=>{
 assert.equal(stationAllowed({operation:'snapshot',post:A,session:token},scope,post),true);
 assert.equal(stationAllowed({operation:'close',post:A,session:token},scope,post),true);
 assert.equal(stationAllowed({operation:'snapshot',post:A,session:otherToken},scope,post),false);
 assert.equal(stationAllowed({...msg,operation:'reassignment',destination:null},scope,post),false);
});
test('claims projection is read-only exact known revision and authorized manager role',()=>{
 assert.equal(managerClaimsAllowed('express_claims_v2',{p_revision:'42'},scope,'fb_admin'),true);
 assert.equal(managerClaimsAllowed('express_claims_v2',{p_revision:'42'},scope,'reception'),false);
 assert.equal(managerClaimsAllowed('express_claims_v2',{p_revision:'43'},scope,'fb_admin'),false);
 assert.equal(managerClaimsAllowed('express_claims_v2',{p_revision:42},scope,'fb_admin'),false);
 assert.equal(managerClaimsAllowed('express_claims_v2',{p_revision:'42',tenant:uuid(99)},scope,'fb_admin'),false);
 assert.equal(managerClaimsAllowed('express_claim_v2',{p_revision:'42'},scope,'fb_admin'),false);
});
test('new recipe identity is exact LF405 candidate and isolated run prefix',()=>{
 const guard=require('./guard.cjs');
 assert.equal(guard.CANDIDATE,'459a740aa4863cdaccd85efd0fcec6d9bb966dd9');
 const s=guard.scopeFor('123','1','2026-12-26:dinner','qa-rank',['0123','4567']);
 assert.equal(s.prefix,'QA405-123-1');
 assert.deepEqual([...s.profiles.keys()],['QA405-123-1-S','QA405-123-1-S2']);
 assert.equal(s.profiles.get('QA405-123-1-S2').role,'server');
 assert.deepEqual([...s.posts],['QA405-123-1-A','QA405-123-1-B']);
 assert.equal(s.reservations.size,0);
 assert.equal(s.managerRevisions.size,0);
});
test('version must come from an actual well-scoped snapshot; drift invalidates prior versions',()=>{
 const guard=require('./guard.cjs');
 const employee=uuid(8),scope2={...scope,address:'2026-12-26:dinner',profileIds:new Set([employee])};
 const current={credential:A,tokens:new Set([token]),employeeByToken:new Map([[token,employee]]),observedVersions:new Map()};
 const snap={ok:true,escort_hold:1,service:{day:'2026-12-26',key:'dinner'},rights:{employeeId:employee},reservations:[{id:fixture,version:v1}]};
 assert.equal(guard.observeStationSnapshot(snap,scope2,current,token),true);
 assert.equal(guard.stationAllowed(msg,scope2,current),true);
 assert.equal(guard.observeStationSnapshot({...snap,reservations:[{id:fixture,version:v2}]},scope2,current,token),true);
 assert.equal(guard.stationAllowed(msg,scope2,current),false);
 assert.equal(guard.stationAllowed({...msg,version:v2},scope2,current),true);
 assert.equal(guard.observeStationSnapshot({...snap,reservations:[{id:foreign,version:v1}]},scope2,current,token),false);
 assert.equal(guard.stationAllowed({...msg,version:v2},scope2,current),false);
 assert.equal(guard.observeStationSnapshot({...snap,service:{day:'2026-12-25',key:'dinner'}},scope2,current,token),false);
 assert.equal(guard.observeStationSnapshot({...snap,escort_hold:undefined},scope2,current,token),false);
 assert.equal(guard.observeStationSnapshot({...snap,rights:{employeeId:uuid(999)}},scope2,current,token),false);
 assert.equal(guard.observeStationSnapshot({...snap,reservations:[{id:fixture,version:v1},{id:fixture,version:v2}]},scope2,current,token),false);
});
test('manager revision is captured only when exact authorized lab marker is present',()=>{
 const guard=require('./guard.cjs'),s={...scope,managerRevisions:new Set()};
 assert.equal(guard.observeManagerRevision({revision:'42',capabilities:{escort_hold:1}},s,'fb_admin'),true);
 assert.equal(guard.managerClaimsAllowed('express_claims_v2',{p_revision:'42'},s,'fb_admin'),true);
 assert.equal(guard.observeManagerRevision({revision:'43',capabilities:{escort_hold:1}},s,'fb_admin'),true);
 assert.equal(guard.managerClaimsAllowed('express_claims_v2',{p_revision:'42'},s,'fb_admin'),false);
 assert.equal(guard.observeManagerRevision({revision:'43',capabilities:{}},s,'fb_admin'),false);
 assert.equal(guard.managerClaimsAllowed('express_claims_v2',{p_revision:'43'},s,'fb_admin'),false);
 assert.equal(guard.observeManagerRevision({revision:'44',capabilities:{escort_hold:1}},s,'reception'),false);
});
