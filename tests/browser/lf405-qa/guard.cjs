'use strict';
// Local test-harness guard, not an authorization or server permission change.
// Never use on a live tenant. Caller must verify candidate, synthetic identity
// and actual server observations. No secrets or real customer data are stored.
const old=require('./qa407-guard.cjs');
const exact=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).sort().join(',')===keys.slice().sort().join(',');
const ACTIONS=new Set(['accompany','cancel-claim','install','release']);
function stationAllowed(body,scope,post){
 if(body?.operation!=='action')return old.stationAllowed(body,scope,post);
 return !!(exact(body,['operation','post','session','action','reservation','version'])&&
   old.HEX.test(body.post)&&body.post===post?.credential&&old.HEX.test(body.session)&&post.tokens?.has(body.session)&&
   ACTIONS.has(body.action)&&old.UUID.test(body.reservation)&&scope.reservations?.has(body.reservation)&&
   old.UUID.test(body.version)&&post.observedVersions?.get(body.session)?.get(body.reservation)===body.version);
}
function managerClaimsAllowed(name,body,scope,role){
 return !!(role==='fb_admin'&&name==='express_claims_v2'&&exact(body,['p_revision'])&&
   typeof body.p_revision==='string'&&/^\d+$/.test(body.p_revision)&&scope.managerRevisions?.has(body.p_revision));
}
const CANDIDATE='459a740aa4863cdaccd85efd0fcec6d9bb966dd9';
function scopeFor(run,attempt,address,rank,pins){
 const inherited=old.scopeFor(run,attempt,address,rank,pins);
 const prefix=inherited.prefix.replace(/^QA407-/,'QA405-');
 const renamed=name=>name.replace(/^QA407-/,'QA405-');
 return {...inherited,prefix,profiles:new Map([...inherited.profiles].map(([key,value])=>[renamed(key).replace(/-H$/,'-S2'),{...value,role:'server'}])),
  posts:new Set([...inherited.posts].map(renamed)),reservations:new Set(),managerRevisions:new Set()};
}
function observeStationSnapshot(value,scope,post,token){
 post.observedVersions?.delete(token);
 if(!old.HEX.test(token)||!post.tokens?.has(token)||!post.observedVersions||
  value?.ok!==true||value.escort_hold!==1||value.service?.day+':'+value.service?.key!==scope.address||
  !old.UUID.test(value.rights?.employeeId)||!scope.profileIds?.has(value.rights.employeeId)||
  post.employeeByToken?.get(token)!==value.rights.employeeId||!Array.isArray(value.reservations))return false;
 const versions=new Map();
 for(const row of value.reservations){
  if(!old.UUID.test(row?.id)||!scope.reservations?.has(row.id)||!old.UUID.test(row?.version)||versions.has(row.id))return false;
  versions.set(row.id,row.version);
 }
 post.observedVersions.set(token,versions);
 return true;
}
function observeManagerRevision(value,scope,role){
 scope.managerRevisions?.clear();
 if(role!=='fb_admin'||value?.capabilities?.escort_hold!==1||typeof value.revision!=='string'||
  !/^\d+$/.test(value.revision)||!scope.managerRevisions)return false;
 scope.managerRevisions.add(value.revision);
 return true;
}
module.exports={...old,CANDIDATE,scopeFor,stationAllowed,managerClaimsAllowed,observeStationSnapshot,observeManagerRevision};
