const {test}=require('node:test');const assert=require('node:assert/strict');
const A='38400000-0000-4000-8000-000000000011',B='38400000-0000-4000-8000-000000000012';
const day='2026-12-30';
const data=(revision='10',state='open')=>({revision,capacity:{physical_seats:18,open_seats:state==='open'?18:8},rooms:[{room_id:A,state,active:true},{room_id:B,state:'open',active:true}]});
const modulePromise=import('../ui/service-rooms/room-manager.mjs');
test('unauthorized or missing server contract fails closed without fake counts',async()=>{
 const {createRoomManager}=await modulePromise;let can=false;const calls=[];const m=createRoomManager({authorized:()=>can,rpc:async(name,args)=>{calls.push([name,args]);return {error:{code:'PGRST202'}}}});
 await m.select(day,'dinner'); assert.equal(m.snapshot().status,'forbidden');assert.equal(calls.length,0);assert.equal(m.snapshot().data,null);
 can=true;await m.select(day,'dinner');assert.equal(m.snapshot().status,'unavailable');assert.equal(m.snapshot().data,null);await m.change(A,'reserve');assert.equal(calls.length,1);
});
test('read uses date/service; write uses exact shared revision and refreshes authoritative result',async()=>{
 const {createRoomManager}=await modulePromise;const calls=[];let current=data();let pending;const m=createRoomManager({authorized:()=>true,rpc:async(name,args)=>{calls.push([name,args]);if(name.endsWith('set_room_state_v1'))return new Promise(resolve=>{pending=()=>{current=data('11','reserve');resolve({data:{state:'reserve',revision:'11',changed:true}})}});return {data:current}}});
 await m.select(day,'dinner');assert.equal(m.snapshot().data.capacity.openSeats,18);
 const write=m.change(A,'reserve');await Promise.resolve();assert.equal(m.snapshot().status,'saving');assert.equal(m.snapshot().data.rooms[0].state,'open');assert.equal(await m.change(B,'closed'),false);assert.equal(await m.select('2026-12-31','lunch'),false);pending();assert.equal(await write,true);
 assert.deepEqual(calls[1],['rm384_set_room_state_v1',{p_day:day,p_key:'dinner',p_room:A,p_state:'reserve',p_expected_revision:'10'}]);assert.equal(m.snapshot().data.capacity.openSeats,8);assert.equal(m.snapshot().data.rooms[0].state,'reserve');assert.equal(m.snapshot().data.revision,'11');assert.equal(calls.length,3);
});
test('stale/conflicting write never changes data optimistically and refreshes without retry',async()=>{
 const {createRoomManager}=await modulePromise;const calls=[];let current=data();const m=createRoomManager({authorized:()=>true,rpc:async(name,args)=>{calls.push(name);if(name.endsWith('set_room_state_v1')){current=data('12');return {error:{code:'23P01',details:'ROOM_COMMITMENTS'}}}return {data:current}}});await m.select(day,'dinner');assert.equal(await m.change(A,'closed'),false);assert.match(m.snapshot().notice,/engagement/i);assert.equal(m.snapshot().data.rooms[0].state,'open');assert.equal(m.snapshot().data.revision,'12');assert.equal(calls.filter(n=>n.includes('set_room_state')).length,1);
});
test('late response for another day and revoked role cannot replace current state',async()=>{
 const {createRoomManager}=await modulePromise;let can=true;let old;const m=createRoomManager({authorized:()=>can,rpc:async(name,args)=>args.p_day===day?new Promise(r=>{old=r}):{data:data('20','reserve')}});const a=m.select(day,'dinner');await Promise.resolve();await m.select('2026-12-31','lunch');old({data:data('10')});await a;assert.equal(m.snapshot().day,'2026-12-31');assert.equal(m.snapshot().data.revision,'20');can=false;m.invalidate();assert.equal(m.snapshot().data,null);assert.equal(m.snapshot().status,'forbidden');
});
test('malformed capacity, inactive room or invalid date rejected; offline mutation disabled',async()=>{
 const {createRoomManager}=await modulePromise;let online=true,valid=false;let calls=0;const m=createRoomManager({authorized:()=>true,online:()=>online,rpc:async()=>{calls++;return {data:valid?{...data(),rooms:[{room_id:A,state:'closed',active:false}]}:{...data(),capacity:{open_seats:80,physical_seats:18}}}}});
 assert.equal(await m.select('2026-02-31','dinner'),false);assert.equal(calls,0);await m.select(day,'dinner');assert.equal(m.snapshot().data,null);valid=true;await m.select(day,'dinner');assert.equal(await m.change(A,'open'),false);online=false;m.invalidate();assert.equal(m.snapshot().status,'offline');assert.equal(m.snapshot().data,null);assert.equal(await m.change(A,'open'),false);
});
test('disconnect during mutation retains single-write lock until original request settles',async()=>{
 const {createRoomManager}=await modulePromise;let online=true,release;let writes=0;const m=createRoomManager({authorized:()=>true,online:()=>online,rpc:async(name)=>{if(name.includes('set_room_state')){writes++;return new Promise(r=>{release=r});}return {data:data()}}});await m.select(day,'dinner');const first=m.change(A,'reserve');await Promise.resolve();online=false;m.invalidate();assert.equal(m.snapshot().status,'offline');online=true;assert.equal(await m.select(day,'dinner'),false);assert.equal(await m.change(B,'closed'),false);release({data:{state:'reserve',revision:'11',changed:true}});assert.equal(await first,false);assert.equal(writes,1);await m.select(day,'dinner');assert.equal(m.snapshot().status,'ready');
});
