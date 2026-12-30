'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {BACKEND,TENANT}=require('./guard.cjs'),{createReadPolicy}=require('./read-policy.cjs');
const id='00000000-0000-4000-8000-000000000001',unknown='00000000-0000-4000-8000-000000000002',from='2026-12-29T10:00:00Z',to='2026-12-29T23:59:00Z',start='2026-12-29T18:00:00Z';
const config={serviceDays:['2026-12-28','2026-12-29'],slotWindows:[{from,to}],reservationIds:[id]};
const request=(rpc,body={},extra={})=>({origin:BACKEND,method:'POST',verifiedTenant:TENANT,authenticatedRole:'fb_admin',rpc,body,...extra});
const recep={authenticatedRole:'reception'};
test('exact roles, tenant and origin only; reads cannot be arbitrary POST',()=>{
 const p=createReadPolicy(config);
 assert.equal(p.classify(request('service_sync_state_v1')),'read');
 for(const bad of [{origin:'https://prod.invalid'},{verifiedTenant:unknown},{authenticatedRole:'server'},{method:'GET'}])assert.equal(p.classify(request('service_sync_state_v1',{},bad)),'deny');
 for(const rpc of ['rm384_set_room_state_v1','booking_draft_v3','guest_mentions_write_v1','reception_mark_notifications_read_v1','cancel_reservation_v3','anything'])assert.equal(p.classify(request(rpc)),'deny');
});
test('date, service, slots and role scoped',()=>{
 const p=createReadPolicy(config);
 assert.equal(p.classify(request('rm384_room_states_v1',{p_day:'2026-12-29',p_key:'dinner'})),'read');
 assert.equal(p.classify(request('rm384_room_states_v1',{p_day:'2026-12-29',p_key:'dinner'},recep)),'deny');
 assert.equal(p.classify(request('rm384_room_states_v1',{p_day:'2026-12-30',p_key:'dinner'})),'deny');
 assert.equal(p.classify(request('rm384_room_states_v1',{p_day:'2026-12-29',p_key:'night'})),'deny');
 assert.equal(p.classify(request('rm384_reception_slot_capacity_v1',{p_starts:[start]},recep)),'read');
 for(const payload of [{p_starts:[]},{p_starts:['2026-12-30T18:00:00Z']},{p_starts:Array(9).fill(start)},{p_starts:[start],extra:true}])assert.equal(p.classify(request('rm384_reception_slot_capacity_v1',payload,recep)),'deny');
});
test('reception listing and notification reads only; unknown mention receipt forbidden',()=>{
 const p=createReadPolicy(config);
 assert.equal(p.classify(request('reception_reservations_v1',{p_from:'2026-12-28',p_days:62},recep)),'read');
 assert.equal(p.classify(request('reception_reservations_v1',{p_from:'2026-12-28',p_days:63},recep)),'deny');
 assert.equal(p.classify(request('reception_reservations_v1',{p_from:null,p_days:62},recep)),'read');
 assert.equal(p.classify(request('reception_reservations_v1',{p_from:null,p_days:61},recep)),'deny');
 assert.equal(p.classify(request('reception_reservations_v1',{p_from:null,p_days:62})),'deny');
 assert.equal(p.classify(request('reception_notifications_v1',{},recep)),'read');
 assert.equal(p.classify(request('reception_notifications_v1')),'deny');
 assert.equal(p.classify(request('guest_mentions_read_v1',{p_ids:[id]})),'read');
 assert.equal(p.classify(request('guest_mentions_read_v1',{p_ids:[unknown]})),'deny');
 p.addFixtureReceipt(unknown);assert.equal(p.classify(request('guest_mentions_read_v1',{p_ids:[unknown]})),'read');
});
test('legacy web state never permitted; rollback probe explicitly identified, disabled by default',()=>{
 const p=createReadPolicy(config),q=createReadPolicy({...config,allowReceptionProbe:true});
 const legacy={p_action:'state',p_payload:{}};
 assert.equal(p.classify(request('rm015_staff_v1',legacy,recep)),'suppress-legacy');
 assert.equal(p.classify(request('rm015_staff_v1',legacy)),'deny');
 assert.equal(p.classify(request('rm015_staff_v1',{p_action:'state',p_payload:{extra:1}},recep)),'deny');
 const probe={p_guests:2,p_room:null,p_starts:[start],p_duration_minutes:90};
 assert.equal(p.classify(request('reception_availability_v1',probe,recep)),'deny');
 assert.equal(q.classify(request('reception_availability_v1',probe,recep)),'rollback-probe');
 for(const changes of [{p_room:'999'},{p_guests:3},{p_duration_minutes:600},{p_starts:['2026-12-29T23:50:00Z']}])assert.equal(q.classify(request('reception_availability_v1',{...probe,...changes},recep)),'deny');
});
