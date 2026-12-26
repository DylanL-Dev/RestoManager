'use strict';
// Local preparation only. Never invoke network operations without the protected QA workflow.
const assert=require('node:assert/strict');
const BACKEND='https://lykoybacslvmhtzftqsf.supabase.co';
const TENANT='6a750000-0000-4000-8000-000000000001';
const MANAGERS=new Set(['https://dev.livefloor.fr','https://restomanager-v3-supabase-integration.onrender.com']);
const STATION='https://livefloor-employee-dev.onrender.com';
const EDGE='/functions/v1/rm-employee';
const CANDIDATE='42807ace605d2ebce9a4cc41f68462e7b6a84ebe';
const HEX=/^[a-f0-9]{64}$/, UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const exact=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).sort().join(',')===keys.slice().sort().join(',');
function managerAllowed(body,scope){
 if(!body||typeof body!=='object')return false;
 switch(body.operation){
 case 'list':return exact(body,['operation'])||(exact(body,['operation','address'])&&body.address===scope.address);
 case 'create-profile':
  return exact(body,['operation','name','role','pin'])&&scope.profiles.get(body.name)?.role===body.role&&scope.profiles.get(body.name)?.pin===body.pin;
 case 'assign-rank':return exact(body,['operation','id','rank','address'])&&scope.profileIds.has(body.id)&&body.rank===scope.rank&&body.address===scope.address;
 case 'enroll':return exact(body,['operation','name'])&&scope.posts.has(body.name);
 case 'revoke-profile':return exact(body,['operation','id'])&&scope.profileIds.has(body.id);
 case 'revoke-post':return exact(body,['operation','id'])&&scope.postIds.has(body.id);
 default:return false;
 }
}
function stationAllowed(body,scope,post){
 if(!body||typeof body!=='object')return false;
 if(body.operation==='pair')return exact(body,['operation','code'])&&HEX.test(body.code)&&scope.codes.has(body.code);
 if(!HEX.test(body.post)||body.post!==post.credential)return false;
 if(body.operation==='profiles')return exact(body,['operation','post']);
 if(body.operation==='open')return exact(body,['operation','post','employee','pin'])&&scope.profileIds.has(body.employee)&&[...scope.profiles.values()].some(p=>p.id===body.employee&&p.pin===body.pin);
 if(!HEX.test(body.session)||!post.tokens.has(body.session))return false;
 return ['snapshot','close'].includes(body.operation)&&exact(body,['operation','post','session']);
}
function scopeFor(run,attempt,address,rank,pins){
 assert(/^\d{1,20}$/.test(run)&&/^\d{1,8}$/.test(attempt)&&/^\d{4}-\d{2}-\d{2}:(lunch|dinner)$/.test(address));
 assert(/^[a-z0-9_-]{1,64}$/i.test(rank)&&pins.length===2&&pins.every(p=>/^\d{4}$/.test(p))&&pins[0]!==pins[1]);
 const prefix='QA407-'+run+'-'+attempt;
 assert(prefix.length+3<=40);
 return {prefix,address,rank,profiles:new Map([[prefix+'-S',{role:'server',pin:pins[0]}],[prefix+'-H',{role:'host',pin:pins[1]}]]),profileIds:new Set(),posts:new Set([prefix+'-A',prefix+'-B']),postIds:new Set(),codes:new Set()};
}
if(require.main===module){
 const sc=scopeFor('123','1','2026-12-26:dinner','qa-rank',['0123','4567']), [name]=sc.profiles.keys(), [postName]=sc.posts;
 const uid='11111111-1111-4111-8111-111111111111', code='a'.repeat(64),credential='b'.repeat(64),token='c'.repeat(64);
 sc.profileIds.add(uid);sc.profiles.get(name).id=uid;sc.codes.add(code);sc.postIds.add(uid);
 const post={credential,tokens:new Set([token])};
 assert(managerAllowed({operation:'list'},sc));
 assert(managerAllowed({operation:'list',address:sc.address},sc));
 assert(!managerAllowed({operation:'list',address:'2026-12-25:lunch'},sc));
 assert(!managerAllowed({operation:'list',tenant:TENANT},sc));
 assert(managerAllowed({operation:'create-profile',name,role:'server',pin:'0123'},sc));
 assert(!managerAllowed({operation:'create-profile',name,role:'fb_admin',pin:'0123'},sc));
 assert(!managerAllowed({operation:'create-profile',name:'other',role:'server',pin:'0123'},sc));
 assert(!managerAllowed({operation:'create-profile',name,role:'server',pin:'9999'},sc));
 assert(managerAllowed({operation:'assign-rank',id:uid,rank:sc.rank,address:sc.address},sc));
 assert(!managerAllowed({operation:'assign-rank',id:uid,rank:'other',address:sc.address},sc));
 assert(!managerAllowed({operation:'assign-rank',id:TENANT,rank:sc.rank,address:sc.address},sc));
 assert(managerAllowed({operation:'enroll',name:postName},sc));
 assert(!managerAllowed({operation:'enroll',name:'real device'},sc));
 assert(!managerAllowed({operation:'rotate-post',id:uid},sc));
 assert(managerAllowed({operation:'revoke-post',id:uid},sc));
 assert(!managerAllowed({operation:'revoke-post',id:TENANT},sc));
 assert(stationAllowed({operation:'pair',code},sc,post));
 assert(!stationAllowed({operation:'pair',code:'d'.repeat(64)},sc,post));
 assert(stationAllowed({operation:'profiles',post:credential},sc,post));
 assert(stationAllowed({operation:'open',post:credential,employee:uid,pin:'0123'},sc,post));
 assert(!stationAllowed({operation:'open',post:credential,employee:uid,pin:'1111'},sc,post));
 assert(!stationAllowed({operation:'open',post:credential,employee:TENANT,pin:'0123'},sc,post));
 assert(stationAllowed({operation:'snapshot',post:credential,session:token},sc,post));
 assert(stationAllowed({operation:'close',post:credential,session:token},sc,post));
 assert(!stationAllowed({operation:'snapshot',post:'e'.repeat(64),session:token},sc,post));
 assert(!stationAllowed({operation:'snapshot',post:credential,session:'e'.repeat(64)},sc,post));
 assert(!stationAllowed({operation:'action',post:credential,session:token,action:'install',reservation:uid,version:uid},sc,post));
 assert(!stationAllowed({operation:'profiles',post:credential,tenant:TENANT},sc,post));
 assert(!stationAllowed({operation:'list'},sc,post));
 console.log('PASS 29 synthetic QA guard assertions, no network');
}
module.exports={BACKEND,TENANT,MANAGERS,STATION,EDGE,CANDIDATE,HEX,UUID,managerAllowed,stationAllowed,scopeFor};
