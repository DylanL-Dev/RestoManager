// #384: separate display catalog from candidates for new placement. Never
// mutate tables, reservations, plan coordinates or existing statuses. The
// server's allocation/confirmation guards remain the authoritative control.
const states=new Set(['open','reserve','closed']);
const activeBooking=new Set(['reserved','confirmed','late','arrived','seated']);
const validNumbers=n=>Array.isArray(n)&&n.length>0&&n.every(v=>Number.isSafeInteger(v)&&v>0)&&new Set(n).size===n.length;

// Host must supply trusted authenticated projection and the exact service day,
// service key, actor scope and revision to which that response belongs. In an
// employee station the projection is scoped server-side to the visible rank.
export function createRoomPlacementScope({enabled,tables=[],context,projection,roomUuidFor=table=>table.roomId}){
 if(enabled===false)return Object.freeze({enabled:false,ready:true,displayTables:tables,newTables:tables,tableState:()=>null,permitsNew:()=>true,permitsExisting:()=>true,permitsPlan:()=>true});
 const tableIndex=new Map(tables.map(t=>[t.number,t]));const roomStates=new Map();
 let ready=Boolean(enabled===true&&context?.fresh===true&&typeof context.scope==='string'&&context.scope&&typeof context.revision==='string'&&context.revision&&
  typeof context.day==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(context.day)&&['lunch','dinner'].includes(context.key)&&projection?.fresh===true&&projection.scope===context.scope&&projection.day===context.day&&projection.key===context.key&&projection.revision===context.revision&&Array.isArray(projection.rooms)&&tableIndex.size===tables.length);
 if(ready){
  for(const r of projection.rooms){if(typeof r?.room_id!=='string'||!r.room_id||roomStates.has(r.room_id)||!states.has(r.state)||typeof r.active!=='boolean'||(!r.active&&r.state!=='closed')){ready=false;break;}roomStates.set(r.room_id,r.state);}
  if(tables.some(t=>!Number.isSafeInteger(t.number)||t.number<1||(t.active!==false&&!roomStates.has(roomUuidFor(t)))))ready=false;
 }
 function tableState(number){const t=tableIndex.get(number);if(!ready||!t)return 'unknown';if(t.active===false)return 'closed';return roomStates.get(roomUuidFor(t))??'unknown';}
 function permitsNew(numbers){return ready&&validNumbers(numbers)&&numbers.every(n=>tableState(n)==='open');}
 function permitsExisting(numbers,row){
  if(permitsNew(numbers))return true;
  // Physical placement matches rm384_assert_existing_tables_v1: already
  // assigned promises/installs are retained, every NEW destination must be open.
  // Editing duration/date/covers instead uses permitsNew (the server edit guard
  // rechecks all tables). An indicative unseated assignment is never exempt.
  return ready&&activeBooking.has(row?.status)&&(row.status==='seated'||row.capacityRevisable!==true)&&validNumbers(numbers)&&validNumbers(row.tables)&&numbers.every(n=>tableIndex.has(n)&&(row.tables.includes(n)||tableState(n)==='open'));
 }
 function permitsPlan(plan,row=null,rows=[]){
  if(!plan||!permitsExisting(plan.targetTables,row)||!Array.isArray(plan.changes))return false;
  // The target may be open while another party would move into a reserve room.
  // Validate ALL destination groups against the same scope before showing it.
  return plan.changes.every(change=>{const original=rows.find(item=>String(item.id)===String(change.id));return original&&permitsExisting(change.to,original);});
 }
 return Object.freeze({enabled:enabled===true?true:null,ready,displayTables:tables,newTables:tables.filter(t=>tableState(t.number)==='open'),tableState,permitsNew,permitsExisting,permitsPlan});
}

// #395: both DEV contracts passed the protected authenticated server recipe.
// Activation is restricted to the exact HTTPS DEV manager and protected employee QA
// origins. The server still enforces role, tenant, revision and all business rules.
// Keep the two switches independent for targeted rollback; local fixtures and all
// other origins remain closed, including MAIN/V3 and lookalike domains.
const DEV_RELEASE_ORIGINS = new Set([
  'https://dev.livefloor.fr',
  'https://restomanager-v3-supabase-integration.onrender.com',
  'https://restomanager-employee-qa-dev.onrender.com'
]);
function activateDevRelease(approved) {
  return approved === true && DEV_RELEASE_ORIGINS.has(globalThis.location?.origin);
}
export const RM384_ROOM_STATE_RACCORD=activateDevRelease(true);
// Independent, privacy-sensitive contract: no probe or write outside approved DEV.
export const RM393_MENTIONS_RACCORD=activateDevRelease(true);

// Derive the projection from a verified snapshot ONLY. No dependence on DOM
// or manager selection, and no guessing that an absent RPC means inactive.
export function roomPlacementForSnapshot(source,snapshot,frame,roomUuidFor=table=>table.roomId,enabled=RM384_ROOM_STATE_RACCORD){
 const context={scope:snapshot?.scope,revision:snapshot?.revision,day:frame?.day,key:frame?.key,fresh:snapshot?.fresh===true};
 let projection=null;
 if(enabled===true)try{projection=source.RestoRoomPlacementProjection?.()??null;}catch{ /* Unavailable projection: keep plan, suppress new placements. */ }
 return createRoomPlacementScope({enabled,tables:snapshot?.tables??[],context,projection,roomUuidFor});
}
export function snapshotRoomPlacement(snapshot,enabled=RM384_ROOM_STATE_RACCORD){
 // The employee and manager snapshots must supply a server-scoped projection
 // when enabled. The absence of that field is intentionally a fail-closed state.
 const supplied=snapshot?.roomPlacement;
 if(supplied&&(enabled===false||enabled===true&&supplied.enabled===true))return supplied;
 return createRoomPlacementScope({enabled,tables:snapshot?.tables??[]});
}
export function guardRoomPlan(snapshot,plan,row=null,enabled=RM384_ROOM_STATE_RACCORD){
 if(!plan?.ok||snapshotRoomPlacement(snapshot,enabled).permitsPlan(plan,row,snapshot?.reservations??[]))return plan;
 return {ok:false,code:'ROOM_STATE_BLOCKED',message:'Disponibilité des salles à vérifier. Choisissez une salle ouverte.',changes:[]};
}

export function roomStateLabel(snapshot,roomId){
 const placement=snapshot?.roomPlacement;
 if(!placement||placement.enabled===false)return '';
 if(!placement.ready)return 'État à vérifier';
 const tables=(snapshot.tables??[]).filter(t=>t.active!==false&&t.roomId===roomId);
 const states=new Set(tables.map(t=>placement.tableState(t.number)));
 if(states.size!==1)return 'État à vérifier';
 return {open:'Ouverte',reserve:'En réserve',closed:'Fermée'}[[...states][0]]??'État à vérifier';
}
