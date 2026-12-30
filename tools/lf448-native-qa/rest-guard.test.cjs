'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {BACKEND,TENANT}=require('./guard.cjs');
const {createRestGuard,COLLECTIONS,RECEPTION_HOURS}=require('./rest-guard.cjs');
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const actor=uid(999),evil=uid(998),res=[uid(5),uid(6)],tableIds=Array.from({length:40},(_,i)=>uid(100+i)),roomIds=[uid(300),uid(301)];
const config={authUserId:actor,role:'fb_admin',fixtureTenant:TENANT,baselineVerified:true,restaurantName:'Laboratoire fictif',fixtureReservations:res,tableIds,roomIds};
function req(path,params={},extra={}){
 let u=new URL(path,BACKEND);for(const [k,v] of Object.entries(params))u.searchParams.append(k,v);
 return {url:u.href,method:'GET',authUserId:actor,role:'fb_admin',...extra};
}
function verify(g,role='fb_admin'){
 let a=g.classify(req('/auth/v1/user',{}, {role}));assert.equal(a.type,'auth-user');
 assert(g.validateResponse(a,{id:actor,is_anonymous:false}));
 let p=g.classify(req('/rest/v1/staff_profiles',{select:'role,active,display_name,restaurant_id',user_id:'eq.'+actor},{role}));
 assert.equal(p.type,'staff-profile');
 assert(g.validateResponse(p,{role,active:true,display_name:'QA fictif',restaurant_id:TENANT}));
 assert(g.verified);
}
function collection(name,extra={}){
 const [select,order]=COLLECTIONS[name];return req('/rest/v1/'+name,{select,order,offset:0,limit:500,...extra});
}
test('configuration and origin exact, verify GoTrue and own active profile before any tenant query',()=>{
 assert.throws(()=>createRestGuard({...config,baselineVerified:false}));
 assert.throws(()=>createRestGuard({...config,fixtureTenant:evil}));
 const g=createRestGuard(config);
 assert.equal(g.classify(collection('reservations')),null);
 assert.equal(g.classify(req('/rest/v1/staff_profiles',{select:'role,active,display_name,restaurant_id',user_id:'eq.'+actor})),null);
 assert.equal(g.classify(req('/auth/v1/user',{}, {authUserId:evil})),null);
 assert.equal(g.classify(req('https://prod.invalid/auth/v1/user')),null);
 assert.equal(g.classify(req('/auth/v1/user',{x:1})),null);
 verify(g);
 assert(g.classify(collection('reservations')));
 for(const p of [{method:'POST'},{method:'DELETE'},{authUserId:evil},{role:'reception'}])assert.equal(g.classify({...collection('reservations'),...p}),null);
});
test('partial profile is not tenant proof, mismatch revokes the guard',()=>{
 const g=createRestGuard(config);
 assert(g.validateResponse(g.classify(req('/auth/v1/user')),{id:actor,is_anonymous:false}));
 const q=g.classify(req('/rest/v1/staff_profiles',{select:'role,active',user_id:'eq.'+actor}));
 assert(g.validateResponse(q,{role:'fb_admin',active:true}));assert(!g.verified);
 const p=g.classify(req('/rest/v1/staff_profiles',{select:'role,active,display_name,restaurant_id',user_id:'eq.'+actor}));
 assert(!g.validateResponse(p,{role:'fb_admin',active:true,restaurant_id:evil}));assert(!g.verified);
 assert.equal(g.classify(req('/auth/v1/user')),null);
});
test('manager exact collection shape and bounded response inventory',()=>{
 const g=createRestGuard(config);verify(g);
 for(const name of Object.keys(COLLECTIONS))assert.equal(g.classify(collection(name)).name,name);
 for(const change of [{limit:501},{offset:500},{select:'guest_name'},{restaurant_id:'eq.'+evil},{order:'id.desc'},{extra:'true'}])assert.equal(g.classify(collection('reservations',change)),null);
 const dup=new URL(collection('reservations').url);dup.searchParams.append('select','*');
 assert.equal(g.classify({...collection('reservations'),url:dup.href}),null);
 const d=g.classify(collection('reservations')),rows=res.map(id=>({id,restaurant_id:TENANT}));
 assert(g.validateResponse(d,rows,{count:2}));
 assert(!g.validateResponse(d,[...rows,{id:evil,restaurant_id:TENANT}],{count:3}));
 assert(!g.validateResponse(d,[rows[0],rows[0]],{count:2}));
 assert(!g.validateResponse(d,rows,{count:3}));
 assert(!g.validateResponse(d,rows.map(r=>({...r,restaurant_id:evil})),{count:2}));
 const t=g.classify(collection('restaurant_tables')),catalog=tableIds.map(id=>({id,restaurant_id:TENANT,room_id:roomIds[0]}));
 assert(g.validateResponse(t,catalog,{count:40}));
 assert(!g.validateResponse(t,catalog.map(x=>({...x,room_id:evil})),{count:40}));
 const h=g.classify(collection('table_holds'));
 assert(g.validateResponse(h,[],{count:0}));
 assert(!g.validateResponse(h,[{id:evil,table_id:tableIds[0],held_by:actor}],{count:1}));
});
test('reception restrictive read only: no manager rows, no unrelated columns',()=>{
 const role='reception',g=createRestGuard({...config,role});verify(g,role);
 let params={select:RECEPTION_HOURS,restaurant_id:'eq.'+TENANT};
 const q=req('/rest/v1/restaurant_hours',params,{role});
 assert.equal(g.classify(q).type,'hours-reception');
 assert.equal(g.classify({...collection('reservations'),role}),null);
 assert.equal(g.classify(req('/rest/v1/restaurant_hours',{...params,restaurant_id:'eq.'+evil},{role})),null);
 assert.equal(g.classify(req('/rest/v1/restaurant_hours',{...params,select:'*'},{role})),null);
 const d=g.classify(q),hours=Object.fromEntries(RECEPTION_HOURS.split(',').map(k=>[k,null]));
 assert(g.validateResponse(d,hours));
 assert(!g.validateResponse(d,{...hours,extra:true}));
});
test('no unrestricted tables, legacy fallbacks, RPCs or public routes; close blocks further requests',()=>{
 const g=createRestGuard(config);verify(g);
 for(const name of ['restaurant_service_changes','live_floor_history','live_floor_plans','staff_profiles','platform_reports','rpc/booking_draft_v3','guest_mentions','users'])assert.equal(g.classify(req('/rest/v1/'+name,{select:'*'})),null);
 g.close();assert.equal(g.classify(collection('reservations')),null);
});

test('ranks: exact verified manager scope, service-day and key, fixture table IDs only',()=>{
 const date='2026-12-30',g=createRestGuard({...config,rankDays:[date]});verify(g);
 const params={select:'revision,sections',restaurant_id:'eq.'+TENANT,service_day:'eq.'+date,service_key:'eq.dinner'};
 const d=g.classify(req('/rest/v1/live_floor_service_ranks',params));assert.equal(d.type,'rank-read');
 assert(g.validateResponse(d,[]));assert(g.validateResponse(d,[{revision:1,sections:[{name:'Rang fictif',tables:[tableIds[0]]}]}]));
 assert(!g.validateResponse(d,[{revision:1,sections:[{name:'Rang fictif',tables:[evil]}]}]));
 for(const patch of [{restaurant_id:'eq.'+evil},{service_day:'eq.2026-12-31'},{select:'*'},{service_key:'eq.other'}])assert.equal(g.classify(req('/rest/v1/live_floor_service_ranks',{...params,...patch})),null);
 const reception=createRestGuard({...config,role:'reception',rankDays:[date]});verify(reception,'reception');assert.equal(reception.classify(req('/rest/v1/live_floor_service_ranks',params,{role:'reception'})),null);
});
