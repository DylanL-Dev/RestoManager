'use strict';
// Local draft for the exact DEV candidate. No network, tokens, or credentials.
const {BACKEND,TENANT}=require('./guard.cjs');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const day=/^\d{4}-\d{2}-\d{2}$/;
const keys=(body,expected)=>body!==null&&typeof body==='object'&&!Array.isArray(body)&&Object.keys(body).sort().join('|')===expected.slice().sort().join('|');
const stamp=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))?Date.parse(x):NaN;
const validDate=d=>typeof d==='string'&&day.test(d)&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
function createReadPolicy({serviceDays,slotWindows,reservationIds=[],allowReceptionProbe=false}){
 if(!Array.isArray(serviceDays)||!serviceDays.length||serviceDays.length>2||serviceDays.some(d=>!validDate(d))||
    !Array.isArray(slotWindows)||!slotWindows.length||slotWindows.length>4||
    slotWindows.some(w=>!Number.isFinite(stamp(w.from))||!Number.isFinite(stamp(w.to))||stamp(w.from)>=stamp(w.to)||stamp(w.to)-stamp(w.from)>86400000)||
    !Array.isArray(reservationIds)||reservationIds.some(id=>!UUID.test(id)))throw Error('Invalid read scope');
 const ids=new Set(reservationIds),days=new Set(serviceDays);
 const within=(t,duration=0)=>slotWindows.some(w=>stamp(t)>=stamp(w.from)&&stamp(t)+duration*60000<=stamp(w.to));
 const slots=(x,duration=0)=>Array.isArray(x)&&x.length>=1&&x.length<=8&&x.every(t=>within(t,duration));
 const knownIds=x=>Array.isArray(x)&&x.length<=100&&x.every(id=>typeof id==='string'&&UUID.test(id)&&ids.has(id));
 function classify(req){
  const {origin,method,rpc,body,authenticatedRole:role,verifiedTenant:tenant}=req;
  if(origin!==BACKEND||method!=='POST'||tenant!==TENANT||!['fb_admin','reception'].includes(role))return 'deny';
  // This background mux "state" is not read-only, even for an empty payload.
  if(rpc==='rm015_staff_v1')return role==='reception'&&keys(body,['p_action','p_payload'])&&body.p_action==='state'&&keys(body.p_payload,[])?'suppress-legacy':'deny';
  if(rpc==='service_sync_state_v1')return keys(body,[])?'read':'deny';
  if(rpc==='rm384_room_states_v1')return role==='fb_admin'&&keys(body,['p_day','p_key'])&&days.has(body.p_day)&&['lunch','dinner'].includes(body.p_key)?'read':'deny';
  if(rpc==='rm384_reception_slot_capacity_v1')return keys(body,['p_starts'])&&slots(body.p_starts)?'read':'deny';
  if(rpc==='reception_notifications_v1')return role==='reception'&&keys(body,[])?'read':'deny';
  if(rpc==='reception_reservations_v1')return role==='reception'&&keys(body,['p_from','p_days'])&&((days.has(body.p_from)&&Number.isInteger(body.p_days)&&body.p_days>=1&&body.p_days<=62)||(body.p_from===null&&body.p_days===62))?'read':'deny';
  if(rpc==='guest_mentions_read_v1')return keys(body,['p_ids'])&&knownIds(body.p_ids)?'read':'deny';
  if(rpc==='express_claims_v2')return role==='fb_admin'&&keys(body,['p_revision'])&&typeof body.p_revision==='string'&&body.p_revision.length>=1&&body.p_revision.length<=80?'read':'deny';
  // Unlike reads this function runs hold+confirm in rollback-only subtransactions;
  // authorize separately, only outside/hotel-null for the synthetic two-cover test.
  if(rpc==='reception_availability_v1')return allowReceptionProbe===true&&role==='reception'&&keys(body,['p_guests','p_room','p_starts','p_duration_minutes'])&&
   body.p_guests===2&&(body.p_room===null||body.p_room==='')&&Number.isInteger(body.p_duration_minutes)&&body.p_duration_minutes>=15&&body.p_duration_minutes<=360&&slots(body.p_starts,body.p_duration_minutes)?'rollback-probe':'deny';
  return 'deny';
 }
 return Object.freeze({classify,addFixtureReceipt(id){if(!UUID.test(id))throw Error('Invalid fixture receipt');ids.add(id);}});
}
module.exports={createReadPolicy};
