'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createMutationGuard,CANDIDATE,TENANT,BACKEND}=require('./guard.cjs');
const a='00000000-0000-4000-8000-000000000001',b='00000000-0000-4000-8000-000000000002',outsider='00000000-0000-4000-8000-000000000003',key='00000000-0000-4000-8000-000000000004',key2='00000000-0000-4000-8000-000000000005';
const start='2026-12-29T18:00:00.000Z',end='2026-12-29T19:30:00.000Z';
const clock=Date.parse('2026-12-28T21:05:00Z');
const config={candidate:CANDIDATE,tenant:TENANT,run:'123',attempt:'1',slot:{start,end},tables:[a,b],now:()=>clock,expiresAt:clock+600000};
const create=(changes={})=>createMutationGuard({...config,...changes});
const request=(rpc,body,extra={})=>({origin:BACKEND,method:'POST',authenticatedRole:'fb_admin',verifiedTenant:TENANT,rpc,body,...extra});
const hold=(k=key,changes={})=>({p_action:'hold',p_key:k,p_start:start,p_end:end,p_guests:2,p_tables:[a],...changes});
const confirm=(guard,k=key,changes={})=>({p_action:'confirm',p_key:k,p_name:guard.marker,p_room:null,p_notes:'[RESTOMANAGER:EXTERIEUR]',...changes});
test('reject wrong candidate, tenant, role, day, unbounded and invalid fixture',()=>{
 for(const bad of [{candidate:'wrong'},{tenant:outsider},{role:'reception'},{run:'abc'},{tables:[a,a]},{tables:['not-a-uuid']},{slot:{start:end,end:start}},{expiresAt:clock},{expiresAt:clock+3600000},{slot:{start:'2026-12-28T19:00:00Z',end}}])assert.throws(()=>create(bad));
});
test('closed by default, excludes other origin/tenant/roles and unexpected operations',()=>{
 const g=create();assert.equal(g.allow(request('booking_draft_v3',hold())),false);g.arm();
 for(const x of [{origin:'https://prod.invalid'},{method:'GET'},{verifiedTenant:outsider},{authenticatedRole:'reception'}])assert.equal(g.allow(request('booking_draft_v3',hold(),x)),false);
 for(const rpc of ['rm015_staff_v1','rm384_set_room_state_v1','update_reservation_v4','delete_cancelled_reservation_v3','guest_mentions_write_v1','anything'])assert.equal(g.allow(request(rpc,hold())),false);
});
test('hold exact slot, covers, allowed table and exact keys; tracked receipts only',()=>{
 const g=create();g.arm();
 for(const changes of [{p_start:'2026-12-29T20:00:00Z'},{p_end:start},{p_guests:3},{p_tables:[outsider]},{p_tables:[a,a]},{p_tables:[]},{extra:true},{p_key:'bad'}])assert.equal(g.allow(request('booking_draft_v3',hold(key,changes))),false);
 assert.equal(g.allow(request('booking_draft_v3',hold())),true);
 assert.equal(g.allow(request('booking_draft_v3',hold())),false);
 assert.equal(g.allow(request('booking_draft_status_v1',{p_key:key})),true);
 assert.equal(g.allow(request('booking_draft_status_v1',{p_key:key2})),false);
 assert.equal(g.allow(request('booking_draft_v3',{p_action:'release',p_key:key2})),false);
 assert.equal(g.allow(request('booking_draft_v3',{p_action:'release',p_key:key})),true);
 assert.equal(g.allow(request('booking_draft_v3',confirm(g))),false);
});
test('only one confirm and no guest data besides marker; receipt can no longer be replayed as a new booking',()=>{
 const g=create();g.arm();assert.equal(g.allow(request('booking_draft_v3',hold())),true);
 for(const changes of [{p_name:'Other',},{p_room:'999'},{p_notes:'Private notes'},{extra:'x'},{p_action:'confirm_promised',p_tables:[b]},{p_action:'confirm_promised',p_tables:[outsider]}])assert.equal(g.allow(request('booking_draft_v3',confirm(g,key,changes))),false);
 assert.equal(g.allow(request('booking_draft_v3',confirm(g))),true);
 assert.equal(g.allow(request('booking_draft_v3',confirm(g))),false);
 assert.equal(g.allow(request('booking_draft_v3',hold(key2))),false);
 assert.equal(g.allow(request('booking_draft_status_v1',{p_key:key})),true);
 assert.equal(g.confirmKey,key);
});
test('readback receipt strictly checks exact identity; cancellation only and never delete',()=>{
 const g=create({cleanupAuthorized:true});g.arm();g.allow(request('booking_draft_v3',hold()));g.allow(request('booking_draft_v3',confirm(g)));
 const row={id:b,restaurant_id:TENANT,guest_name:g.marker,party_size:2,starts_at:start,ends_at:end,hotel_room:null,status:'confirmed'};
 for(const changes of [{id:'bad'},{restaurant_id:outsider},{guest_name:'wrong'},{hotel_room:'999'},{party_size:3},{starts_at:end},{status:'seated'}])assert.throws(()=>g.confirmReceipt({...row,...changes}));
 assert.equal(g.confirmReceipt(row),b);assert.throws(()=>g.confirmReceipt({...row,id:outsider}));
 assert.equal(g.cleanupAllowed(row,request('cancel_reservation_v3',{p_reservation_id:b})),true);
 assert.equal(g.cleanupAllowed({...row,guest_name:'another'},request('cancel_reservation_v3',{p_reservation_id:b})),false);
 assert.equal(g.cleanupAllowed(row,request('cancel_reservation_v3',{p_reservation_id:outsider})),false);
 assert.equal(g.cleanupAllowed(row,request('delete_cancelled_reservation_v3',{p_reservation_id:b})),false);
 const denied=create();denied.arm();denied.allow(request('booking_draft_v3',hold()));denied.allow(request('booking_draft_v3',confirm(denied)));denied.confirmReceipt(row);
 assert.equal(denied.cleanupAllowed(row,request('cancel_reservation_v3',{p_reservation_id:b})),false);
});
test('expiry and manual stop fail closed',()=>{
 let time=clock;const g=create({now:()=>time});g.arm();time=clock+600000;
 assert.equal(g.allow(request('booking_draft_v3',hold())),false);assert.throws(()=>g.arm());
 const h=create();h.arm();h.close();assert.equal(h.allow(request('booking_draft_v3',hold())),false);
});
