const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {join}=require('node:path');
const dir=join(__dirname,'../supabase/proposals/rm-reception-391');
const read=f=>fs.readFileSync(join(dir,'reception-booking-v2.'+f),'utf8');
const specs=['reception_availability_v2','reception_confirm_booking_v2','reception_reservations_v3','reception_exterior_command_v1'];
test('unarmed install exposes no new RPC; activation and rollback change schema atomically',()=>{
 const install=read('PROPOSAL.sql'),arm=read('ARM.PROPOSAL.sql'),rollback=read('ROLLBACK.sql');
 for(const name of specs){
  assert.match(install,new RegExp('create function private\\.'+name+'\\('));
  assert.doesNotMatch(install,new RegExp('create function public\\.'+name+'\\('));
  assert.match(arm,new RegExp('alter function private\\.'+name+'\\([^;]*set schema public','i'));
  assert.match(rollback,new RegExp('alter function public\\.'+name+'\\([^;]*set schema private','i'));
 }
 assert.match(arm,/begin;[\s\S]*grant execute[\s\S]*commit;/i);
 assert.match(rollback,/begin;[\s\S]*revoke execute[\s\S]*commit;/i);
 assert.doesNotMatch(arm,/alter function private\.reception_reservations_v2\([^;]*set schema public/i);
});
test('new client negotiates a distinct endpoint absent from old cached UI',async()=>{
 const {TYPED_RPC}=await import('../ui/reception-desk/desk-booking.mjs');
 assert.equal(TYPED_RPC.reservations,'reception_reservations_v3');
});
