// Read a complete, tenant-authorized revision. Never publish pages separately.
const collections=[
 ['reservations','*',['starts_at','id']],
 ['reservation_tables','*',['reservation_id','table_id']],
 ['restaurant_rooms','*',['sort_order','id']],
 ['restaurant_tables','*',['id']],
 ['table_holds','id,table_id,draft_role,held_by,starts_at,ends_at,expires_at,created_at',['id']],
 ['table_fusion_links','table_a,table_b',['table_a','table_b']],
 ['restaurant_hours','*',['id']]
];
export async function readServiceState(client){
 const {data,error}=await client.rpc('service_sync_state_v1');
 if(error){
  if(!['PGRST202','42883'].includes(error.code))throw error;
  // Older schemas already expose a tenant-filtered revision. Preserve the
  // same snapshot fence for consultation, without granting any write capability.
  const legacy=await client.from('restaurant_service_changes').select('revision').maybeSingle();
  if(legacy.error)throw legacy.error;
  const revision=legacy.data?.revision??0;
  if(!(typeof revision==='string'&&/^\d+$/.test(revision))&&!(Number.isSafeInteger(revision)&&revision>=0)){
   throw Object.assign(Error('Révision du service incompatible.'),{code:'SYNC_CONTRACT'});
  }
  return {revision:String(revision),server_time:null,capabilities:{}};
 }
 if(!data||typeof data.revision!=='string'||!data.server_time)throw Object.assign(Error('État de synchronisation indisponible.'),{code:'SYNC_CONTRACT'});
 return data;
}
export function canWrite(capabilities){return capabilities?.reservation_edits===4&&capabilities?.booking_recovery===1&&capabilities?.snapshot===1}
export async function readCollection(client,name,columns,orders,pageSize=500){
 const rows=[];
 for(let offset=0;;){
  let query=client.from(name).select(columns,{count:'exact'});
  for(const column of orders)query=query.order(column,{ascending:true});
  const {data,error,count}=await query.range(offset,offset+pageSize-1);
  if(error)throw error;
  if(!Array.isArray(data))throw Object.assign(Error('Données incomplètes.'),{code:'SYNC_CONTRACT'});
  rows.push(...data);
  // PostgREST can cap each response below the requested range. A short page
  // therefore does not prove the authorized collection is complete.
  if(data.length===0||(Number.isInteger(count)&&rows.length>=count))return rows;
  offset+=data.length;
 }
}
// RM-RECEPTION-UX-FINAL-SUITE (#360) — mentions client privées (VIP, habitué, occasion) projetées
// dans l'instantané pour Restaurant, Live Floor et Coup de feu. Lecture seule, par RPC serveur
// (guest_mentions_read_v1 : établissement, rôle, fenêtre sans historique) et par lots
// d'identifiants autorisés : aucune table lue directement, aucune mention dans Realtime (seule la
// révision partagée signale un changement). Sans contrat actif ou en cas d'échec : aucun champ
// ajouté, donc aucune mention affichée (jamais de valeur supposée).
export const MENTIONS_READ_RPC='guest_mentions_read_v1';
const MENTIONS_BATCH=200;
export async function readGuestMentionsProjection(client,reservations){
 const ids=[...new Set((reservations??[]).map(r=>r?.id).filter(id=>typeof id==='string'))];
 if(!ids.length||typeof client?.rpc!=='function')return null;
 const out=new Map();
 try{
  for(let i=0;i<ids.length;i+=MENTIONS_BATCH){
   const requested=ids.slice(i,i+MENTIONS_BATCH);
   const {data,error}=await client.rpc(MENTIONS_READ_RPC,{p_ids:requested});
   if(error||!Array.isArray(data))return null;
   for(const row of data){
    if(typeof row?.id!=='string'||!requested.includes(row.id)||out.has(row.id)||!Number.isSafeInteger(row.revision)||row.revision<0)return null;
    if(row.mentions!==null&&(typeof row.mentions!=='object'||Array.isArray(row.mentions)))return null;
    out.set(row.id,{mentions:row.mentions,revision:row.revision});
   }
  }
 }catch{return null}
 return out;
}
export function projectGuestMentions(reservations,mentions){
 const hasLegacy=reservations.some(r=>Object.hasOwn(r,'guest_mentions')||Object.hasOwn(r,'guest_mentions_revision'));
 if(!(mentions instanceof Map)&&!hasLegacy)return reservations;
 return reservations.map(r=>{
  // The wildcard historical reservation read can contain an old column. It is never a fallback.
  const {guest_mentions:legacy,guest_mentions_revision:legacyRevision,...clean}=r;
  const entry=mentions instanceof Map?mentions.get(r.id):null;
  return entry?{...clean,guest_mentions:entry.mentions,guest_mentions_revision:entry.revision}:clean;
 });
}
// #405: only the authorized server can announce the capability. No local or
// simulated claim, no empty-list fallback when the read is unavailable.
export async function readEscortClaimsProjection(client,state,reservations,monotonic=()=>performance.now()){
 if(state?.capabilities?.escort_hold!==1||typeof state.revision!=='string'||!/^\d+$/.test(state.revision))return null;
 const started=monotonic();
 try{
  const {data,error}=await client.rpc('express_claims_v2',{p_revision:state.revision});
  if(error||data?.revision!==state.revision||!Array.isArray(data.claims))return null;
  const observed=Date.parse(data.observed_at),until=Date.parse(data.valid_until),ttl=until-observed,completed=monotonic();
  if(!Number.isFinite(ttl)||ttl<=0||ttl>5000||!Number.isFinite(started)||!Number.isFinite(completed)||completed<started||completed-started>=ttl)return null;
  const authorized=new Set((reservations??[]).filter(row=>['reserved','confirmed','late','arrived'].includes(row.status)).map(row=>row.id));
  const ids=new Set();
  for(const claim of data.claims){
   if(typeof claim?.reservation_id!=='string'||claim.own!==false||!authorized.has(claim.reservation_id)||ids.has(claim.reservation_id))return null;
   ids.add(claim.reservation_id);
  }
  return Object.freeze({revision:state.revision,ids:Object.freeze([...ids]),expiresAt:started+ttl});
 }catch{return null}
}
export async function readRevisionSnapshot(client,{attempts=3,pageSize=500,mentionsEnabled=false}={}){
 for(let attempt=0;attempt<attempts;attempt++){
  const before=await readServiceState(client);
  const rows=await Promise.all(collections.map(([name,columns,orders])=>readCollection(client,name,columns,orders,pageSize)));
  // Inside the same revision fence: a mention written meanwhile bumps the revision and retries.
  rows[0]=projectGuestMentions(rows[0],mentionsEnabled===true?await readGuestMentionsProjection(client,rows[0]):null);
  const escortClaims=await readEscortClaimsProjection(client,before,rows[0]);
  const after=await readServiceState(client);
  const capacityState=state=>[state.rm_release05_first_install,state.revisable_reservations,state.promised_reservations];
  if(before.revision!==after.revision||JSON.stringify(before.capabilities)!==JSON.stringify(after.capabilities)
    ||JSON.stringify(capacityState(before))!==JSON.stringify(capacityState(after)))continue;
  const [reservations,assignments,rooms,tables,holds,fusionLinks,hours]=rows;
  if(hours.length!==1)throw Object.assign(Error('Configuration du service indisponible.'),{code:'SYNC_CONTRACT'});
  return {revision:after.revision,serverTime:after.server_time,capabilities:after.capabilities,
   ...(after.capabilities?.escort_hold!==undefined?{escortClaims}:{}),
   capacityFirstInstall:after.rm_release05_first_install===true,
   revisableReservations:after.revisable_reservations,promisedReservations:after.promised_reservations,
   reservations,assignments,rooms,tables,holds,fusionLinks,hours:hours[0]};
 }
 throw Object.assign(Error('Des modifications sont en cours. Nouvelle synchronisation nécessaire.'),{code:'SYNC_BUSY'});
}
