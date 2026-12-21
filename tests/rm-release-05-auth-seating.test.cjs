'use strict';
const t=require('node:test');
const assert=require('node:assert/strict');
const {LAB}=require('./browser/rm-release-05-fixture-gate.cjs');
const {exerciseSeating}=require('./browser/rm-release-05-auth-seating.cjs');
const id=n=>'11111111-2222-4333-8444-'+String(n).padStart(12,'0');
function setup(){
 const fixture={id:id(2),restaurant_id:LAB,guest_name:'RM05-QA-'+id(1),status:'confirmed',seated_at:null,walkin_type:null,edit_version:id(3),party_size:4};
 const restaurant={role:'fb_admin',restaurant_id:LAB,active:true,user_id:id(4)};
 const reception={role:'reception',restaurant_id:LAB,active:true,user_id:id(5)};
 const proof={capability:true,restaurant_id:LAB,user_id:restaurant.user_id,reservation_id:fixture.id,revision:'9',proposals:[[id(6)]]};
 let writes=0,stops=0,listener=null,subscribed=false;
 const args={runId:id(1),fixture,restaurant,reception,proof,picked:[id(6)],timeoutMs:100,
   async subscribeExact(filters,fn){assert.deepEqual(filters,{id:fixture.id,restaurant_id:LAB});listener=fn;subscribed=true;return async()=>{stops++;};},
   async requestInstall(body){assert.equal(subscribed,true);assert.equal(body.p_reservation_id,fixture.id);writes++;listener({...fixture,status:'seated',seated_at:'2026-12-17T23:19:00Z'});return {seated_at:'2026-12-17T23:19:00Z'};}};
 return {args,counters:()=>[writes,stops]};
}
t('requires an authenticated Réception update from the exact fixture and closes the channel',async()=>{
 const x=setup();assert.deepEqual(await exerciseSeating(x.args),{installed:true,receptionRealtime:true});assert.deepEqual(x.counters(),[1,1]);
});
t('refuses cross-lab or shared identities before any write',async()=>{
 for(const bad of [{restaurant_id:id(900)},{user_id:id(4)}]){
  const x=setup();await assert.rejects(exerciseSeating({...x.args,reception:{...x.args.reception,...bad}}),/Réception/);assert.deepEqual(x.counters(),[0,0]);
 }
});
t('wrong event cannot be counted as success and channel closes after failed installation',async()=>{
 const x=setup();let listener;
 const subscribeExact=x.args.subscribeExact;
 x.args.subscribeExact=(scope,fn)=>subscribeExact(scope,v=>{listener=v;fn({...v,id:id(900)});});
 await assert.rejects(exerciseSeating({...x.args,timeoutMs:12}),/temps réel/);
 assert.equal(listener.status,'seated');
 assert.deepEqual(x.counters(),[1,1]);
 const y=setup();
 await assert.rejects(exerciseSeating({...y.args,requestInstall:async()=>null}),/installation/);
 assert.deepEqual(y.counters(),[0,1]);
});
