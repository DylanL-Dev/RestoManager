const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const body=fs.readFileSync(path.resolve(__dirname,'../supabase/migrations/20261118190351_rm015_secure_public_booking.sql'),'utf8').match(/create or replace function private\.rm015_slot\([\s\S]*?end \$\$;/)[0];
test('portal adapter replaces only capacity and ranked candidates in the original writer',async()=>{
 const {buildPortalRoomRaccord}=await import('../service-rooms/portal-raccord.mjs');
 const result=buildPortalRoomRaccord(body);
 assert.match(result,/rm384_open_capacity_v1\(p_restaurant,p_date,p_service\)/);
 assert.match(result,/rm384_ranked_new_booking_sets_v1\(p_restaurant,p_ignore,null,p_party,start_at,finish\)/);
 assert.match(result,/private\.rm015_requests q where q\.restaurant_id=p_restaurant/);
 assert.match(result,/private\.booking_drafts_v3 d where d\.restaurant_id=p_restaurant/);
 assert.match(result,/r\.status='seated'/);
 assert.match(result,/reason','closed'/);
 assert.match(result,/security invoker set search_path=''/);
 assert.throws(()=>buildPortalRoomRaccord(body.replace('sum(t.seats)','sum(t.seats+1)')),/drift/);
 assert.throws(()=>buildPortalRoomRaccord(result),/drift/);
});
