import {canWrite} from '../service-sync.js?v=20261108-tables-display-rm05c1-mentions2-lf405-claim1';
// Native V3 -> Supabase reservation creation. No direct table inserts or local writes.
import {setupBookingDraft} from '../booking-draft.js?v=20261117-rm016-readonly-rm05c1-lfhold1-lfconfirm1-lfmentions1';
import {encodeBookingDetails} from '../reservation-details.js?v=20261108-tables-display';
import {supabase,loadSharedService} from '../supabase-service-bridge.js?v=20261109-twins1-rm05c1-mentions2-lf405-claim1';
import {supabaseEnvironment} from '../restomanager-env.js?v=20261109-twins1';
import '../placement-gateway.js?v=2027.4-first-seat-passage1-rm05c1-lf405-claim1';
import {guardConnectedPlacement} from '../placement-express-adapter.mjs?v=2027.4-ops051-passage1-rm05c1-rm384r2-lf405-claim1';
import {allowsExpressSimulation,passageService} from '../service-v3-express-data.mjs?v=2027.4-ops051-lf3-rm05c1-recux2-lf382-rm384r2-lf405-claim1';

function requireWrite(){
 if(navigator.onLine===false||!window.RestoSupabaseReady)throw window.RestoErrors?.business('Connexion interrompue. Votre saisie est conservée ; attendez la synchronisation avant d’enregistrer.')||Error('Connexion interrompue.');
 if(!canWrite(window.RestoServiceCapabilities))throw Object.assign(Error('Mise à jour requise.'),{code:'CAPABILITY_REQUIRED'});
}
function parisDateTime(date,time){
 const start=ReservationEngine.parisInstant(date,time);
 if(!Number.isFinite(start))throw Error('Date ou heure incorrecte pour le fuseau de Paris.');
 return new Date(start).toISOString();
}
async function saveReceptionBooking(candidate,id,{explicitTableChoice=false}={}){
 if(explicitTableChoice)throw Error('Seule l’équipe Restaurant peut choisir ou modifier une table.');
 requireWrite();
 const {supabase}=await import('../supabase-service-bridge.js?v=20261109-supabase119-rm05c1-mentions2-lf405-claim1');
 const start=parisDateTime(candidate.date,candidate.time);
 const name=String(candidate.client||'').trim()||(candidate.type==='hotel'?'Chambre '+String(candidate.hotelRoom||'').trim():'');
 if(candidate.type==='exterieur'&&(!name||/^(client[ ]+ext[eé]rieur|sans[ ]+nom|anonyme)$/i.test(name)))throw window.RestoErrors?.business('Le nom du client extérieur est obligatoire.')||Error('Nom du client extérieur obligatoire');
 const notes=encodeBookingDetails(candidate);
 const args={
  p_reservation_id:id,p_expected_version:window.ReservationEdit.requireVersion(candidate.editVersion),
  p_guest_name:name,p_hotel_room:candidate.type==='hotel'?(candidate.hotelRoom?.trim()||null):null,
  p_party_size:Number(candidate.guests),p_starts_at:start,
  p_ends_at:new Date(Date.parse(start)+candidate.duration*60000).toISOString(),
  p_notes:notes
 };
 // Reception keeps automatic table assignment unless the user explicitly
 // selected another table during an edit. This endpoint validates the same
 // version, tenant, status, capacity and conflicts as the F&B editor.
 if(explicitTableChoice){
  const snapshot=await loadSharedService();
  const byNumber=new Map(snapshot.tables.filter(t=>t.active)
   .map(t=>[Number(String(t.label).trim().replace(/^table\s*/i,'')),t.id]));
  args.p_table_ids=candidate.tables.map(number=>{
   const tableId=byNumber.get(Number(number));
   if(!tableId)throw window.RestoErrors?.business('Table non disponible. Actualisez les propositions.')||Error('Table indisponible');
   return tableId;
  });
 }
 const {data,error}=await supabase.rpc(explicitTableChoice
  ?'reception_update_reservation_with_table_v1'
  :'reception_update_reservation_v4',args);
 if(error)throw editError(error);
 const tables=TableStore.get().tables;
 candidate.tables=data.tables.map(id=>tables.find(t=>t.id===id)?.number).filter(n=>n!=null);
 return data;
}
function editError(error){
 if(error.code==='PGRST202')return Object.assign(Error('Le service de modification n’est pas encore disponible. Contactez le responsable.'),{code:error.code});
 return error;
}
window.RestoBookingDraft=setupBookingDraft(supabase,parisDateTime);
window.RestoBookingInterval=(date,time,duration)=>{
 const start=ReservationEngine.parisInstant(date,time);
 return Number.isFinite(start)?[start,start+duration*60000]:null;
};
window.RestoCreateSharedBooking=candidate=>{requireWrite();return window.RestoBookingDraft.confirm(candidate)};

export async function cancelSharedBooking(id){
 requireWrite();
 const {supabase,requireStaff}=await import('../supabase-service-bridge.js?v=20261109-supabase119-rm05c1-mentions2-lf405-claim1');
 await requireStaff();
 const {data,error}=await supabase.rpc('cancel_reservation_v3',{p_reservation_id:id});
 if(error)throw error;
 return data;
}
window.RestoCancelSharedBooking=cancelSharedBooking;

export async function deleteCancelledSharedBooking(id){
 requireWrite();
 const {supabase,requireStaff}=await import('../supabase-service-bridge.js?v=20261109-supabase119-rm05c1-mentions2-lf405-claim1');
 const {profile}=await requireStaff();
 if(profile.role!=='fb_admin')throw Error('Suppression réservée aux administrateurs');
 const {data,error}=await supabase.rpc('delete_cancelled_reservation_v3',{p_reservation_id:id});
 if(error)throw error;
 return data;
}
window.RestoDeleteCancelledSharedBooking=deleteCancelledSharedBooking;

export async function updateSharedBooking(candidate,{explicitTableChoice=false}={}){
 requireWrite();
 if(navigator.onLine===false||!window.RestoSupabaseReady)throw Error('Connexion interrompue. Votre saisie est conservée ; attendez la synchronisation avant d’enregistrer.');
 window.ReservationEdit.requireVersion(candidate.editVersion);
 if(window.RestoReception)return saveReceptionBooking(candidate,candidate.id,{explicitTableChoice:false});
 const {supabase,requireStaff,loadSharedService}=await import('../supabase-service-bridge.js?v=20261109-supabase119-rm05c1-mentions2-lf405-claim1');
 await requireStaff();
 const snapshot=await loadSharedService();
 const byNumber=new Map(snapshot.tables.filter(t=>t.active).map(t=>[Number(String(t.label).trim().replace(/^table\s*/i,'')),t.id]));
 const ids=candidate.tables.map(n=>{const id=byNumber.get(Number(n));if(!id)throw Error('Table '+n+' introuvable. Vérifiez les tables disponibles.');return id;});
 const start=parisDateTime(candidate.date,candidate.time);
 const end=new Date(Date.parse(start)+(Number(candidate.duration)||90)*60000).toISOString();
 const {data,error}=await supabase.rpc('update_reservation_v4',{p_reservation_id:candidate.id,
  p_expected_version:candidate.editVersion,p_guest_name:candidate.client,
  p_hotel_room:candidate.type==='hotel'?(candidate.hotelRoom?.trim()||null):null,
  p_party_size:Number(candidate.guests),p_starts_at:start,p_ends_at:end,p_table_ids:ids,p_notes:encodeBookingDetails(candidate)||null});
 if(error)throw editError(error);
 return data;
}
window.RestoUpdateSharedBooking=updateSharedBooking;

export async function updateRestaurantTableShared({id,label,seats,roomId}){
 requireWrite();
 const {supabase,requireStaff}=await import('../supabase-service-bridge.js?v=20261109-supabase119-rm05c1-mentions2-lf405-claim1');
 const {profile}=await requireStaff();
 if(profile.role!=='fb_admin')throw Error('Modification réservée aux administrateurs.');
 const {data,error}=await supabase.rpc('update_restaurant_table_v3',{
  p_table_id:id,p_label:label,p_seats:Number(seats),p_room_id:roomId
 });
 if(error)throw error;
 return data;
}
window.RestoUpdateRestaurantTable=updateRestaurantTableShared;

export async function createRestaurantTableShared({label,seats,roomId}){
 requireWrite();
 const {supabase,requireStaff}=await import('../supabase-service-bridge.js?v=20261109-supabase119-rm05c1-mentions2-lf405-claim1');
 const {profile}=await requireStaff();
 if(profile.role!=='fb_admin')throw Error('Action réservée aux administrateurs.');
 const {data,error}=await supabase.rpc('create_restaurant_table_v3',{p_label:label,p_seats:Number(seats),p_room_id:roomId});
 if(error)throw error;
 return data;
}
export async function setRestaurantTableActiveShared(id,active){
 requireWrite();
 const {supabase,requireStaff}=await import('../supabase-service-bridge.js?v=20261109-supabase119-rm05c1-mentions2-lf405-claim1');
 const {profile}=await requireStaff();
 if(profile.role!=='fb_admin')throw Error('Action réservée aux administrateurs.');
 const {data,error}=await supabase.rpc('set_restaurant_table_active_v3',{p_table_id:id,p_active:active});
 if(error)throw error;
 return data;
}

async function roomAdminClient(){
 requireWrite();
 const {requireStaff}=await import('../supabase-service-bridge.js?v=20261109-supabase119-rm05c1-mentions2-lf405-claim1');
 const {profile}=await requireStaff();
 if(profile.role!=='fb_admin')throw window.RestoErrors?.business('Seul le compte Restaurant peut gérer les salles.')||Error('Accès refusé.');
 return profile;
}
export async function createRestaurantRoomShared(name){
 const profile=await roomAdminClient();
 const label=String(name||'').trim();
 if(!label||label.length>60)throw window.RestoErrors?.business('Indiquez un nom de salle de 1 à 60 caractères.')||Error('Nom invalide.');
 const {data:existing,error:readError}=await supabase.from('restaurant_rooms').select('name,sort_order').eq('restaurant_id',profile.restaurant_id).eq('active',true);
 if(readError)throw readError;
 if((existing||[]).some(r=>r.name.trim().toLocaleLowerCase('fr')===label.toLocaleLowerCase('fr')))
  throw window.RestoErrors?.business('Cette salle existe déjà.')||Error('Salle existante.');
 const order=Math.max(0,...(existing||[]).map(r=>Number(r.sort_order)||0))+1;
 const {data,error}=await supabase.from('restaurant_rooms').insert({restaurant_id:profile.restaurant_id,name:label,active:true,sort_order:order}).select('id,name').single();
 if(error)throw error;
 return data;
}
export async function renameRestaurantRoomShared(id,name){
 const profile=await roomAdminClient();
 const label=String(name||'').trim();
 if(!id)throw window.RestoErrors?.business('Salle introuvable.')||Error('Salle introuvable.');
 if(!label||label.length>60)throw window.RestoErrors?.business('Indiquez un nom de salle de 1 à 60 caractères.')||Error('Nom invalide.');
 const {data:rooms,error:readError}=await supabase.from('restaurant_rooms').select('id,name').eq('restaurant_id',profile.restaurant_id).eq('active',true);
 if(readError)throw readError;
 const current=(rooms||[]).find(room=>room.id===id);
 if(!current)throw window.RestoErrors?.business('Cette salle n’est plus disponible. Actualisez la liste.')||Error('Salle introuvable.');
 if((rooms||[]).some(room=>room.id!==id&&room.name.trim().toLocaleLowerCase('fr')===label.toLocaleLowerCase('fr')))
  throw window.RestoErrors?.business('Une autre salle porte déjà ce nom.')||Error('Salle existante.');
 if(current.name===label)return {id,name:label};
 // The row identity and table assignments stay unchanged; only the label is updated.
 const {data,error}=await supabase.from('restaurant_rooms').update({name:label}).eq('restaurant_id',profile.restaurant_id).eq('id',id).eq('active',true).select('id,name').single();
 if(error)throw error;
 return data;
}
window.RestoRenameRestaurantRoom=renameRestaurantRoomShared;

export async function deactivateRestaurantRoomShared(id){
 const profile=await roomAdminClient();
 if(!id)throw Error('Salle introuvable.');
 const {data:tables,error:tableError}=await supabase.from('restaurant_tables').select('id').eq('restaurant_id',profile.restaurant_id).eq('room_id',id).limit(1);
 if(tableError)throw tableError;
 if(tables?.length)throw window.RestoErrors?.business('Cette salle contient des tables, même désactivées. Déplacez-les avant de désactiver la salle.')||Error('Salle non vide.');
 const {data,error}=await supabase.from('restaurant_rooms').update({active:false}).eq('restaurant_id',profile.restaurant_id).eq('id',id).eq('active',true).select('id').single();
 if(error)throw error;
 return data;
}
window.RestoCreateRestaurantRoom=createRestaurantRoomShared;
window.RestoDeactivateRestaurantRoom=deactivateRestaurantRoomShared;

window.RestoCreateRestaurantTable=createRestaurantTableShared;
window.RestoSetRestaurantTableActive=setRestaurantTableActiveShared;

window.RestoApplySmartPlacement=async function(reservationId,plan){
 requireWrite();
 if(!window.RestoSupabaseReady||window.RestoReception)throw Error('Compte Restaurant connecté requis.');
 if(!plan?.ok||!plan.changes?.length)throw Error('Aucune réorganisation à confirmer.');
 const {supabase,requireStaff}=await import('../supabase-service-bridge.js?v=20261109-supabase119-rm05c1-mentions2-lf405-claim1');
 const {profile}=await requireStaff();
 if(profile.role!=='fb_admin')throw Error('Action réservée à l’équipe du restaurant.');
 const tableIds=window.RestoSmartPlacementTableIds;
 if(!(tableIds instanceof Map))throw Error('Plan de salle non synchronisé.');
 const p_changes=plan.changes.map(item=>{
  if(item.from.length!==1||item.to.length!==1)throw Error('Les fusions ne sont pas encore prises en charge.');
  const from_table=tableIds.get(Number(item.from[0])),to_table=tableIds.get(Number(item.to[0]));
  if(!from_table||!to_table)throw Error('Une table est introuvable. Actualisez le plan de salle.');
  return {id:item.id,from_table,to_table,expected_status:item.status};
 });
 const guarded=window.RestoServiceCapabilities?.express_operations===1;
 const {data,error}=guarded?await supabase.rpc('express_placement_v3',{
  p_revision:window.RestoServiceRevision,p_mode:'seat',p_target:reservationId,p_tables:[p_changes[0].to_table],
  p_changes:p_changes.map((move,index)=>({...move,expected_version:plan.changes[index].editVersion})),
  p_allow_room_change:false,p_walkin:null,p_confirmation:null
 }):await supabase.rpc('apply_smart_placement_v3',{p_target_reservation_id:reservationId,p_changes});
 if(error)throw error;
 await window.RestoRefreshSharedService?.();
 return data;
};
// The versioned Express contract is offered only on an authorized DEV snapshot.
if(window.RestoPlacementGateway&&window.RestoSmartPlacement){
 const expressService=()=>allowsExpressSimulation(window)&&window.RestoServiceCapabilities?.express_service===1;
 const placement=window.RestoPlacementGateway.createPlacementGateway({
  expressOnly:true,
  engine:window.RestoSmartPlacement,
  getState:()=>{
   const context=window.RestoNotificationContext;
   if(context?.role!=='fb_admin'||window.RestoReception||!context.restaurantId||!context.userId||
    context.restaurantId!==window.RestoExpressSnapshotRestaurantId||!window.RestoSharedDataLoaded||
    !['ok','readonly'].includes(window.RestoSyncState))return null;
   return {reservations:window.RestoSharedReservations,tablePlan:TableStore.get().tables,
    scope:JSON.stringify([context.restaurantId,context.userId]),revision:window.RestoServiceRevision,fusionLinks:window.RestoFusionLinks,
    escortHold:window.RestoServiceCapabilities?.escort_hold,escortClaims:window.RestoEscortClaims,
    holds:window.RestoDraftHolds||[],duration:Number(window.RestoSharedHours?.duration)||90};
  },
  tableId:number=>window.RestoSmartPlacementTableIds instanceof Map?window.RestoSmartPlacementTableIds.get(number):null,
  isOnline:()=>navigator.onLine!==false,
  passageOpen:stamp=>Boolean(passageService(ReservationEngine,stamp)),
  serverFeatures:()=>({expressService:expressService(),expressServiceV2:expressService()&&window.RestoServiceCapabilities?.express_service_v2===1,
   expressInstalled:expressService()&&window.RestoServiceCapabilities?.express_installed===1,
   expressOperations:expressService()&&window.RestoServiceCapabilities?.express_operations===1,
   expressFirstSeat:window.RestoServiceCapabilities?.express_first_seat===1,
   capacityFirstInstall:window.RestoServiceCapabilities?.rm_release05_first_install===1}),
  requireWrite,
  getRole:async()=>{
   if(window.RestoReception)return 'reception';
   const {requireStaff}=await import('../supabase-service-bridge.js?v=20261109-supabase119-rm05c1-mentions2-lf405-claim1');
   return (await requireStaff())?.profile?.role||null;
  },
  refresh:async()=>{if(typeof window.RestoRefreshSharedService!=='function')throw Error('refresh unavailable');await window.RestoRefreshSharedService()},
  rpc:async(name,args)=>{
   const {supabase}=await import('../supabase-service-bridge.js?v=20261109-supabase119-rm05c1-mentions2-lf405-claim1');
   const {data,error}=await supabase.rpc(name,args);
   if(error)throw error;
   return data;
  }
 });
 window.RestoPlacement=guardConnectedPlacement(placement,expressService);
 window.dispatchEvent(new Event('restomanager:placement-ready'));
}
window.RestoChangeSharedStatus=async function(reservation,status){
 requireWrite();
 if(!window.RestoSupabaseReady)throw Error('Connexion en cours. Réessayez dans un instant.');
 const {supabase}=await import('../supabase-service-bridge.js?v=20261109-supabase119-rm05c1-mentions2-lf405-claim1');
 const guarded=status==='seated'&&window.RestoServiceCapabilities?.express_operations===1;
 if(status==='seated'&&window.RestoServiceCapabilities?.escort_hold!==undefined&&!guarded)throw Object.assign(Error('Placement protégé indisponible.'),{code:'CAPABILITY_REQUIRED'});
 if(guarded){
  if(window.RestoServiceCapabilities?.escort_hold!==undefined){
   await window.RestoRefreshSharedService();requireWrite();
   const context=window.RestoNotificationContext;
   const code=window.RestoPlacementGateway.escortClaimsVerdict({escortHold:window.RestoServiceCapabilities?.escort_hold,
    escortClaims:window.RestoEscortClaims,revision:window.RestoServiceRevision,scope:JSON.stringify([context?.restaurantId,context?.userId])},[reservation.id],performance.now());
   if(code)throw new window.RestoEngineError(code);
  }
  const current=window.RestoSharedReservations.find(row=>row.id===reservation.id);
  if(current?.editVersion!==reservation.editVersion||current?.status!==reservation.status||
   !current?.tableIds?.length)throw Error('La réservation a changé. Vérifiez la table avant d’installer.');
  const {error}=await supabase.rpc('express_placement_v3',{p_revision:window.RestoServiceRevision,p_mode:'seat',
   p_target:current.id,p_tables:current.tableIds,p_changes:[],p_allow_room_change:false,p_walkin:null,p_confirmation:null});
  if(error){
   if(String(error.details||error.detail||'')==='CLAIMED_ELSEWHERE'){
    await window.RestoRefreshSharedService().catch(()=>{});throw new window.RestoEngineError('CLAIMED_ELSEWHERE');
   }
   throw error;
  }
  await window.RestoRefreshSharedService();
  return;
 }
 const {error}=await supabase.rpc('change_reservation_status_v3',{
  p_reservation_id:reservation.id,p_expected:reservation.status,p_status:status
 });
 if(error)throw error;
 await window.RestoRefreshSharedService();
};

// LF-CDF-01 (raccord) : commit quick_release_v1 LIÉ à une session et un acteur exacts. Appelé UNIQUEMENT par le Poste
// Manager, OFF par défaut (meta rm-manager-cdf absente) ; le serveur doit aussi annoncer quick_release === 1.
// Jeton lu et corrélé (session_id UUID, sub, exp numérique fini ; signature NON vérifiée : impossible côté client),
// contexte/acteur/restaurant/rôle capturés RECONTRÔLÉS après chaque attente et juste avant l'envoi, puis ce même
// jeton envoyé dans la requête. Pré-envoi ⇒ SESSION_UNBOUND + notSent:true (preuve explicite). Réponse HTTP
// illisible, code absent ou version non-UUID ⇒ erreur non définitive (le client affiche « à vérifier »).
const RM_UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const rmClaims=token=>{try{const p=String(token).split('.')[1];const c=JSON.parse(atob(p.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(p.length/4)*4,'=')));return c&&typeof c==='object'?c:null;}catch{return null;}};
// Client Auth de l'hôte : MÊME URL que v3-connected-auth.js et la garde Manager ⇒ même instance du SDK (une seule
// session, un seul renouvellement). Les autres appels de ce fichier gardent leur client historique (inchangés).
const RM_AUTH_BRIDGE='../supabase-service-bridge.js?v=20261117-rm012-rm05c1-mentions2-lf405-claim1';
window.RestoBoundCommitContract=1;
window.RestoCommitSharedQuickReleaseBound=async({reservationId,version,tableIds,undo=false,expectedSession,expectedUser,expectedContext,expectedEpoch,expectedTenant,expectedRole})=>{
 const unbound=()=>Object.assign(Error('Session non vérifiable : rien n’a été envoyé.'),{code:'SESSION_UNBOUND',notSent:true});
 const pre=()=>{
  try{requireWrite();}catch{throw unbound();}
  const c=window.RestoNotificationContext;
  // Époque de contexte monotone (v3-connected-auth.js) : A→B→A ⇒ rien n'est envoyé.
  if(!Number.isInteger(expectedEpoch)||window.RestoNotificationContextEpoch!==expectedEpoch)throw unbound();
  if(window.RestoServiceCapabilities?.quick_release!==1||!expectedContext||c!==expectedContext||c.userId!==expectedUser||
   c.restaurantId!==expectedTenant||c.role!==expectedRole||expectedRole!=='fb_admin')throw unbound();
 };
 pre();
 let r;try{const {supabase:authClient}=await import(RM_AUTH_BRIDGE);pre();r=await authClient.auth.getSession();}catch{throw unbound();}
 if(!r||typeof r!=='object'||r.error!==null||!r.data||typeof r.data!=='object'||Array.isArray(r.data))throw unbound();
 const session=r.data.session,token=session?.access_token,c=rmClaims(token);
 if(!c||typeof expectedSession!=='string'||!RM_UUID.test(expectedSession)||c.session_id!==expectedSession||c.sub!==expectedUser||
  session?.user?.id!==expectedUser||typeof c.exp!=='number'||!Number.isFinite(c.exp)||!(c.exp*1000>Date.now()+5000))throw unbound();
 pre();                                   // recontrôle après l'attente, juste avant l'envoi
 const response=await fetch(`${supabaseEnvironment.url}/rest/v1/rpc/quick_release_v1`,{method:'POST',
  headers:{apikey:supabaseEnvironment.publishableKey,Authorization:`Bearer ${token}`,'Content-Type':'application/json',Accept:'application/json'},
  body:JSON.stringify({p_reservation_id:reservationId,p_expected_version:version,p_table_ids:tableIds,p_undo:undo})});
 let body,readable=true;try{body=await response.json();}catch{readable=false;}
 void window.RestoRefreshSharedService().catch(()=>{});
 if(!response.ok){
  const code=readable&&body&&typeof body==='object'&&typeof body.code==='string'?body.code:'';
  throw Object.assign(Error(code&&typeof body.message==='string'?body.message:'Réponse serveur illisible.'),{code,status:response.status});
 }
 if(!readable||typeof body!=='string'||!RM_UUID.test(body))throw Object.assign(Error('Réponse serveur illisible.'),{code:'SESSION_REPLY'});
 return {version:body,session:expectedSession,actor:expectedUser};
};

window.RestoCommitSharedQuickRelease=async({reservationId,version,tableIds,undo=false})=>{
 requireWrite();
 if(window.RestoServiceCapabilities?.quick_release!==1)throw Error('Libération sur place indisponible.');
 const {data,error}=await supabase.rpc('quick_release_v1',{
  p_reservation_id:reservationId,p_expected_version:version,p_table_ids:tableIds,p_undo:undo
 });
 if(error){
  void window.RestoRefreshSharedService().catch(()=>{});
  throw error;
 }
 // The RPC has committed. A connection failure during refresh must not turn
 // the committed release into a failed release or prevent its cancellation.
 void window.RestoRefreshSharedService().catch(()=>{});
 return data;
};
