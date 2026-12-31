'use strict';
// Local pure policy. No network, credentials, actual records or hosted workflow.
// Exact candidate source: supabase-service-bridge.js, service-sync.js,
// v3-connected-auth.js, ui/reception/connected.mjs and service-v3-fb-alerts.js.
const {BACKEND,TENANT}=require('./guard.cjs');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId=x=>typeof x==='string'&&UUID.test(x);
const COLLECTIONS={
 reservations:['*','starts_at.asc,id.asc'],
 reservation_tables:['*','reservation_id.asc,table_id.asc'],
 restaurant_rooms:['*','sort_order.asc,id.asc'],
 restaurant_tables:['*','id.asc'],
 table_holds:['id,table_id,draft_role,held_by,starts_at,ends_at,expires_at,created_at','id.asc'],
 table_fusion_links:['table_a,table_b','table_a.asc,table_b.asc'],
 restaurant_hours:['*','id.asc']
};
const RECEPTION_HOURS='duration,weekly_schedule,lunch_enabled,lunch_start,lunch_end,dinner_enabled,dinner_start,dinner_end,arrival_limit_percent';
const ALERTS={
 fb_reservation_alerts:['id,reservation_id,guest_name,hotel_room,party_size,starts_at,created_at,read_at','80'],
 reservation_change_alerts:['id,reservation_id,event_type,guest_name,hotel_room,party_size,starts_at,previous_guest_name,previous_hotel_room,previous_party_size,previous_starts_at,changed_fields,created_at,read_at','100']
};
const allowedColumns=new Set(['role,active,display_name,restaurant_id','role,active','role,display_name,active']);
const uniqueIds=(a,max)=>Array.isArray(a)&&a.length<=max&&a.every(isId)&&new Set(a).size===a.length;
const exact=(u,dict)=>u.searchParams.size===Object.keys(dict).length&&Object.entries(dict).every(([k,v])=>u.searchParams.getAll(k).length===1&&u.searchParams.get(k)===v);
const eq=x=>'eq.'+x;
function createRestGuard(config){
 const {authUserId,role,fixtureTenant,baselineVerified,restaurantName,fixtureReservations,tableIds,roomIds,holdIds=[],rankDays=[]}=config;
 if(fixtureTenant!==TENANT||baselineVerified!==true||!isId(authUserId)||!['fb_admin','reception'].includes(role)||
   typeof restaurantName!=='string'||!restaurantName||!uniqueIds(fixtureReservations,40)||!uniqueIds(tableIds,40)||tableIds.length!==40||
   !uniqueIds(roomIds,2)||roomIds.length!==2||!uniqueIds(holdIds,12))throw Error('Missing independently verified laboratory inventory');
 if(!Array.isArray(rankDays)||rankDays.length>2||rankDays.some(v=>!/^\d{4}-\d{2}-\d{2}$/.test(v)))throw Error("Invalid rank window");
 const res=new Set(fixtureReservations),tables=new Set(tableIds),rooms=new Set(roomIds),holds=new Set(holdIds);
 let authSeen=false,verified=false,revoked=false;
 // The caller must bind request identity to the exact authenticated browser context,
 // not infer it from URL/query or from a user-controlled header.
 function classify(req){
  if(revoked||req.method!=='GET'||req.authUserId!==authUserId||req.role!==role)return null;
  let u;try{u=new URL(req.url)}catch{return null}
  if(u.origin!==BACKEND||u.username||u.password||u.hash)return null;
  if(u.pathname==='/auth/v1/user'&&!u.search)return {type:'auth-user'};
  if(!u.pathname.startsWith('/rest/v1/'))return null;
  const name=u.pathname.slice('/rest/v1/'.length),select=u.searchParams.get('select');
  // Staff verification itself is allowed only after GoTrue supplied the actor ID.
  if(authSeen&&name==='staff_profiles'&&allowedColumns.has(select)&&exact(u,{select,user_id:eq(authUserId)}))return {type:'staff-profile',select};
  if(!verified)return null;
  if(name==='restaurants'&&exact(u,{select:'name',id:eq(TENANT)}))return {type:'restaurant'};
  if(role==='reception'&&name==='restaurant_hours'&&exact(u,{select:RECEPTION_HOURS,restaurant_id:eq(TENANT)}))return {type:'hours-reception'};
  if(role==='fb_admin'&&name==='live_floor_service_ranks')for(const day of rankDays)for(const key of ['lunch','dinner'])if(exact(u,{select:'revision,sections',restaurant_id:eq(TENANT),service_day:eq(day),service_key:eq(key)}))return {type:'rank-read'};
  // The actual manager collection code selects unfiltered server-RLS scoped data.
  // Never rewrite request/response data or allow a wildcard route: check exact URL
  // and inventory before network; validate every response before handing to UI.
  if(role==='fb_admin'&&Object.hasOwn(COLLECTIONS,name)){
   const [columns,order]=COLLECTIONS[name];
   if(exact(u,{select:columns,order,offset:'0',limit:'500'}))return {type:'collection',name};
  }
  if(role==='fb_admin'&&Object.hasOwn(ALERTS,name)){
   const [columns,limit]=ALERTS[name];
   if(exact(u,{select:columns,restaurant_id:eq(TENANT),order:'created_at.desc',limit}))return {type:'alerts',name};
  }
  // Old-schema fallback, plan/history/admin queries and arbitrary collection pages
  // are not required for this targeted test. Abort rather than broadening policy.
  return null;
 }
 function validateResponse(decision,data,{count=null}={}){
  if(revoked||!decision)return false;
  const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
  if(decision.type==='auth-user') {
   const ok=object(data)&&data.id===authUserId&&data.is_anonymous!==true;
   if(!ok){verified=false;revoked=true}else authSeen=true;
   return ok;
  }
  if(decision.type==='staff-profile'){
   if(!authSeen)return false;
   // Partial login profile is never enough to verify tenant.
   const ok=object(data)&&data.active===true&&data.role===role;
   if(!ok||Object.hasOwn(data??{},'restaurant_id')&&data.restaurant_id!==TENANT){verified=false;revoked=true;return false}
   if(decision.select==='role,active,display_name,restaurant_id'){
    if(data.restaurant_id!==TENANT){verified=false;revoked=true;return false}
    verified=true;
   }
   return true;
  }
  if(!verified)return false;
  if(decision.type==='restaurant')return object(data)&&data.name===restaurantName;
  if(decision.type==='hours-reception')return object(data)&&Object.keys(data).sort().join(',')===RECEPTION_HOURS.split(',').sort().join(',');
  if(decision.type==='rank-read'){
   const rows=Array.isArray(data)?data:data===null?[]:[data];if(rows.length>1)return false;
   return rows.every(row=>object(row)&&Object.keys(row).sort().join(',')==='revision,sections'&&(/^\d+$/.test(String(row.revision)))&&Array.isArray(row.sections)&&row.sections.length<=40&&row.sections.every(section=>object(section)&&typeof section.name==='string'&&section.name.length<=100&&Array.isArray(section.tables)&&section.tables.length<=40&&section.tables.every(id=>tables.has(id))));
  }
  if(!Array.isArray(data)||data.some(row=>!object(row)||Object.hasOwn(row,'restaurant_id')&&row.restaurant_id!==TENANT))return false;
  if(decision.type==='alerts')return data.length<=Number(ALERTS[decision.name][1])&&data.every(row=>res.has(row.reservation_id));
  if(decision.type!=='collection'||!Number.isInteger(count)||count!==data.length)return false;
  switch(decision.name){
   case 'reservations': return data.length===res.size&&new Set(data.map(r=>r.id)).size===res.size&&data.every(r=>r.restaurant_id===TENANT&&res.has(r.id));
   case 'reservation_tables': return data.length<=160&&data.every(r=>res.has(r.reservation_id)&&tables.has(r.table_id));
   case 'restaurant_rooms': return data.length===rooms.size&&new Set(data.map(r=>r.id)).size===rooms.size&&data.every(r=>r.restaurant_id===TENANT&&rooms.has(r.id));
   case 'restaurant_tables': return data.length===tables.size&&new Set(data.map(r=>r.id)).size===tables.size&&data.every(r=>r.restaurant_id===TENANT&&tables.has(r.id)&&rooms.has(r.room_id));
   case 'table_holds': return data.length<=holds.size&&data.every(r=>holds.has(r.id)&&tables.has(r.table_id)&&r.held_by===authUserId);
   case 'table_fusion_links': return data.length<=80&&data.every(r=>tables.has(r.table_a)&&tables.has(r.table_b));
   case 'restaurant_hours': return data.length===1&&data[0].restaurant_id===TENANT&&data[0].id===1;
   default:return false;
  }
 }
 return Object.freeze({classify,validateResponse,addVerifiedFixture(id){if(revoked||!verified||!isId(id)||res.has(id))throw Error('Invalid verified receipt');res.add(id)},close(){verified=false;revoked=true},get verified(){return verified&&!revoked}});
}
module.exports={createRestGuard,COLLECTIONS,RECEPTION_HOURS,ALERTS};
