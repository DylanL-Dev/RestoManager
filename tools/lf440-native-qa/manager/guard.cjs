'use strict';
// Local draft for an independently approved synthetic QA run. No network or credentials.
const CANDIDATE='04fcacbb5b3addaf8773c0f6e7b38bf8dd3d594f';
const TENANT='6a750000-0000-4000-8000-000000000001';
const BACKEND='https://lykoybacslvmhtzftqsf.supabase.co';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUUID=x=>typeof x==='string'&&UUID.test(x);
const exact=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join('|')===keys.slice().sort().join('|');
const iso=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))?Date.parse(x):NaN;
const validSlot=x=>x&&Number.isFinite(iso(x.start))&&Number.isFinite(iso(x.end))&&iso(x.start)<iso(x.end);
const notes='[RESTOMANAGER:EXTERIEUR]';

function createMutationGuard(config) {
 const {candidate,tenant,run,attempt,slot,tables,now=Date.now,expiresAt,role='fb_admin',cleanupAuthorized=false}=config;
 if(candidate!==CANDIDATE||tenant!==TENANT||role!=='fb_admin'||!/^\d{1,20}$/.test(run)||!/^\d{1,8}$/.test(attempt)||
   !validSlot(slot)||!Array.isArray(tables)||!tables.length||new Set(tables).size!==tables.length||tables.some(id=>!isUUID(id))||
   !Number.isFinite(expiresAt)||expiresAt<=now()||expiresAt-now()>20*60*1000||iso(slot.start)<=now())
  throw Error('Fixture, exact candidate, role or bounded window invalid');
 const marker='LF-QA413-'+run+'-'+attempt, known=new Map(), tableSet=new Set(tables);
 let armed=false,confirmKey=null,createdId=null,aborted=false;
 const permittedTables=ids=>Array.isArray(ids)&&ids.length>0&&ids.length<=2&&new Set(ids).size===ids.length&&ids.every(id=>tableSet.has(id));
 const active=()=>!aborted&&now()<expiresAt;
 function allow({origin,method,rpc,body,authenticatedRole,verifiedTenant}) {
  if(origin!==BACKEND||method!=='POST'||authenticatedRole!==role||verifiedTenant!==TENANT||!active()||!exact(body,Object.keys(body??{})))return false;
  const {p_action:action,p_key:key}=body;
  if(rpc==='booking_draft_status_v1')return exact(body,['p_key'])&&known.has(key);
  if(rpc==='booking_draft_v3'){
   if(!isUUID(key))return false;
   if(action==='hold'){
    if(!armed||confirmKey!==null||!exact(body,['p_action','p_key','p_start','p_end','p_guests','p_tables'])||
      known.has(key)||known.size>=3||iso(body.p_start)!==iso(slot.start)||iso(body.p_end)!==iso(slot.end)||body.p_guests!==2||!permittedTables(body.p_tables))return false;
    known.set(key,{tables:[...body.p_tables],phase:'held'});return true;
   }
   if(!known.has(key))return false;
   const state=known.get(key);
   if(action==='release'){
    if(!exact(body,['p_action','p_key']))return false;
    if(state.phase==='held')state.phase='release-requested';
    return true;
   }
   if(action==='extend')return armed&&confirmKey===null&&state.phase==='held'&&exact(body,['p_action','p_key']);
   if(action==='confirm'||action==='confirm_promised'){
    const promised=action==='confirm_promised';
    if(!armed||confirmKey!==null||state.phase!=='held'||body.p_name!==marker||body.p_room!==null&&body.p_room!==''||
      body.p_notes!==notes||!exact(body,['p_action','p_key','p_name','p_room','p_notes',...(promised?['p_tables']:[])])||
      promised&&(!permittedTables(body.p_tables)||JSON.stringify(body.p_tables)!==JSON.stringify(state.tables)))return false;
    confirmKey=key;state.phase='confirm-attempted';armed=false;return true;
   }
  }
  // No UI booking edits, delete, room/rank/employee management, emails or multiplexed legacy "state".
  return false;
 }
 function arm(){if(!active()||armed||confirmKey!==null||known.size!==0)throw Error('Cannot arm');armed=true;}
 function close(){armed=false;aborted=true;}
 function confirmReceipt(row){
  if(!confirmKey||!row||row.restaurant_id!==TENANT||row.guest_name!==marker||!isUUID(row.id)||row.party_size!==2||
    iso(row.starts_at)!==iso(slot.start)||iso(row.ends_at)!==iso(slot.end)||row.hotel_room!==null&&row.hotel_room!==''||
    !['reserved','confirmed'].includes(row.status))throw Error('Receipt identity mismatch');
  if(createdId&&createdId!==row.id)throw Error('Duplicate fixture');createdId=row.id;return createdId;
 }
 // Cleanup is separately approved and never deletes; it must first verify the exact row via a real read.
 function cleanupAllowed(row,request){
  if(cleanupAuthorized!==true||now()>=expiresAt+5*60*1000||!createdId||!row||row.id!==createdId||row.restaurant_id!==TENANT||row.guest_name!==marker||row.party_size!==2||
   iso(row.starts_at)!==iso(slot.start)||iso(row.ends_at)!==iso(slot.end)||!['reserved','confirmed'].includes(row.status))return false;
  return request?.origin===BACKEND&&request?.method==='POST'&&request.authenticatedRole===role&&request.verifiedTenant===TENANT&&
   request.rpc==='cancel_reservation_v3'&&exact(request.body,['p_reservation_id'])&&request.body.p_reservation_id===createdId;
 }
 return Object.freeze({marker,allow,arm,close,confirmReceipt,cleanupAllowed,keys:()=>[...known.keys()],get confirmKey(){return confirmKey},get createdId(){return createdId}});
}
module.exports={CANDIDATE,TENANT,BACKEND,createMutationGuard};
