// RM-OPS — adaptateur d'intégration Express (#271) ↔ moteur (#270).
// Expose EXACTEMENT l'interface de la simulation Codex (`service-v3-express-simulation.mjs`)
// au-dessus de `window.RestoPlacement`, pour que l'interface remplace la simulation
// par le service réel sans changer ses gestes ni ses écrans.
// Aucune écriture hors RestoPlacement.seat / walkIn (aperçu recalculé, idempotence, STALE).

import {MINUTE,parisTime} from './service-v3-express-data.mjs?v=2027.4-ops051-lf3-rm05c1-recux2-lf382-rm384r1';

import {snapshotRoomPlacement,guardRoomPlan} from './service-rooms/placement-scope.mjs?v=rm384-placement1';
const EVENTS=['restomanager:room-state-projection','restomanager:supabase-snapshot','restomanager:connection-state','online','offline'];

export function guardConnectedPlacement(placement,enabled=()=>false){
 const blocked=async()=>{
  throw Object.assign(Error('Enregistrement indisponible dans Coup de feu.'),{code:'EXPRESS_WRITE_DISABLED'});
 };
 return Object.freeze({...placement,
  seat:plan=>enabled()?placement.seat(plan):blocked(),
  walkIn:draft=>enabled()?placement.walkIn(draft):blocked(),
  editInstalled:draft=>enabled()?placement.editInstalled(draft):blocked(),
  capabilities:()=>enabled()?placement.capabilities():{...placement.capabilities(),seat:false,swapAndSeat:false,walkIn:false,editInstalled:false,moveSeated:false,operations:false,swapWithoutSeat:false,escortHold:false},
  claim:draft=>enabled()?placement.claim(draft):blocked()});
}

// Les déplacements affichés par l'interface utilisent `client` comme libellé (« Ch. 215 »).
export function forDisplay(plan){
 if(!plan?.ok)return plan;
 return {...plan,changes:plan.changes.map(change=>({...change,client:change.label||change.client}))};
}

export function placementOptions(tables,row,preview,roomId=null){
 const entries=tables.filter(table=>roomId===null||table.roomId===roomId).map(table=>({
  table,plan:table.active===false?{ok:false,code:'INACTIVE',message:table.inactiveReason||'Table ou salle désactivée'}:preview(table)
 }));
 const home=tables.find(table=>row.tables.includes(table.number))?.roomId;
 const rank=entry=>row.capacityRevisable?entry.table.numbers.length:
  entry.table.numbers?.length>1||row.tables.includes(entry.table.number)?0:
  entry.plan.kind==='direct'?1:entry.plan.changes.some(move=>move.roomChange)?4:entry.plan.kind==='swap'?2:3;
 const primary=entries.filter(entry=>entry.plan.ok&&!(entry.plan.mode==='reassign'&&row.tables.includes(entry.table.number)))
  .sort((a,b)=>rank(a)-rank(b)||Number(b.table.roomId===home)-Number(a.table.roomId===home)||
   a.table.capacity-b.table.capacity||a.table.number-b.table.number).slice(0,2);
 return {primary,entries};
}

export function walkInOptions(snapshot,guests,preview,groups,roomId=null){
 const tables=[...snapshot.tables,...(snapshot.catalogInactive??[])];
 const keys=new Map(tables.map(table=>[String(table.number),table]));
 for(const group of groups){
  if(group.numbers.length>1)keys.set(group.numbers.join(','),{...group,number:group.numbers[0]});
 }
 const {entries}=placementOptions([...keys.values()],{tables:[]},table=>preview(table.numbers??[table.number]),roomId);
 const primary=entries.filter(entry=>entry.plan.ok)
  .sort((a,b)=>a.plan.changes.length-b.plan.changes.length||
   a.plan.changes.filter(move=>move.roomChange).length-b.plan.changes.filter(move=>move.roomChange).length||
   a.plan.targetTables.length-b.plan.targetTables.length||a.table.capacity-b.table.capacity||a.table.number-b.table.number).slice(0,2);
 return {primary,entries};
}

export function findPassageAvailability(snapshot,guests,groupsAt){
 if(!snapshot.fresh)return {status:'unavailable'};
 if(!snapshot.passageService)return {status:'closed'};
 if(!Number.isInteger(guests)||guests<1)return {status:'invalid'};
 const {clock,passageService:{end}}=snapshot;
 const current=groupsAt(clock);
 if(current===undefined)return {status:'unavailable'};
 if(current===null)return {status:'uncertain'};
 if(current.length)return {status:'now'};
 for(let at=(Math.floor(clock/MINUTE)+1)*MINUTE;at<=end;at+=MINUTE){
  const groups=groupsAt(at);
  if(groups===null)return {status:'uncertain'};
  if(groups.length)return {status:'later',...parisTime(at)};
 }
 return {status:'none'};
}

export function createLiveAdapter({read,placement=globalThis.RestoPlacement,source=globalThis}={}){
 if(typeof read!=='function')throw Error('Adaptateur Express : fonction de lecture requise.');
 if(!placement||typeof placement.preview!=='function')throw Error('Adaptateur Express : RestoPlacement indisponible.');
 const listeners=new Set();
 const checked=(snapshot,plan,id=null)=>guardRoomPlan(snapshot,plan,snapshot.reservations?.find(row=>String(row.id)===String(id))??null);
 const blocked=()=>Promise.reject(Object.assign(Error('Disponibilité des salles à vérifier.'),{code:'ROOM_STATE_BLOCKED'}));
 const notify=()=>{for(const listener of listeners)listener()};
 for(const name of EVENTS)source.addEventListener?.(name,notify);
 return {
  live:true,
  read,
  subscribe(listener){listeners.add(listener);return ()=>listeners.delete(listener)},
  close(){listeners.clear();for(const name of EVENTS)source.removeEventListener?.(name,notify)},
  capabilities:()=>placement.capabilities(),
  // LF-OPS-P0 : prise en charge serveur. claimOf → {own,holder} | null (libre) | undefined (inconnu).
  claimOf(id){
   if(!placement.capabilities().escortHold||typeof placement.claims!=='function')return undefined;
   const rows=placement.claims();
   if(!rows){void placement.loadClaims?.().then(value=>{if(value)notify();});return undefined;}
   return rows.get(String(id))??null;
  },
  claim(draft){return typeof placement.claim==='function'?placement.claim(draft):Promise.reject(Object.assign(Error('Prise en charge indisponible.'),{code:'CAPABILITY_REQUIRED'}))},
  // Même signature que previewPlacement(snapshot, reservationId, number) de la simulation.
  preview(snapshot,reservationId,number,options={}){
   return forDisplay(checked(snapshot,placement.preview(String(reservationId),[].concat(number).map(Number),options),reservationId));
  },
  // Même forme que suggestions(snapshot,row) : {primary:[{table,plan}], entries:[{table,plan}]}.
  suggestions(snapshot,row,roomId=null,options={}){
   const tables=snapshot.tables||[];
   if(row.capacityRevisable){
    const groups=globalThis.RestoSmartPlacement.fusionGroups(snapshotRoomPlacement(snapshot).newTables,snapshot.fusionLinks,row.guests)
     .filter(group=>group.numbers.length<=3);
    const candidates=groups.map(group=>({...group,number:group.numbers[0]}));
    const {primary}=placementOptions(candidates,{...row,tables:[]},
     table=>forDisplay(checked(snapshot,placement.preview(String(row.id),table.numbers,options),row.id)),roomId);
    return {primary,entries:[]};
   }
   if(placement.capabilities().operations){
    const members=row.tables.map(number=>tables.find(t=>t.number===number));
    const candidates=[...tables,...(snapshot.catalogInactive??[])];
    if(members.length>1&&members.every(Boolean))candidates.push({...members[0],numbers:row.tables,capacity:members.reduce((sum,t)=>sum+t.capacity,0)});
    return placementOptions(candidates,row,table=>forDisplay(checked(snapshot,placement.preview(String(row.id),table.numbers??[table.number],options),row.id)),roomId);
   }
   const versioned=placement.capabilities().version===2;
   if(versioned&&row.tables.length>1){
    const members=row.tables.map(number=>tables.find(t=>t.number===number));
    if(members.some(t=>!t)||roomId&&members[0].roomId!==roomId)return {primary:[],entries:[],message:'Vérifiez les tables de la fusion déjà affectée.'};
    const table={...members[0],numbers:row.tables,capacity:members.reduce((sum,t)=>sum+t.capacity,0)};
    const plan=forDisplay(checked(snapshot,placement.preview(String(row.id),row.tables),row.id));
    const entry={table,plan};
    return plan.ok?{primary:[entry],entries:[entry]}:{primary:[],entries:[entry],message:plan.message};
   }
   const entries=[...tables,...(snapshot.catalogInactive??[])].filter(table=>roomId===null||table.roomId===roomId)
    .map(table=>({table,plan:table.active===false?{ok:false,code:'INACTIVE',message:table.inactiveReason}:forDisplay(checked(snapshot,placement.preview(String(row.id),[table.number],{budget:200}),row.id))}));
   if(!entries.length)return {primary:[],entries};
   const ranked=placement.suggest(String(row.id),versioned?{limit:2,roomId}:{limit:Math.max(2,tables.length)});
   if(!ranked?.ok)return {primary:[],entries,message:ranked?.message};
   const byNumber=new Map(entries.map(entry=>[entry.table.number,entry]));
   const choices=ranked.choices.filter(choice=>choice.targetTables.length===1)
    .map(choice=>byNumber.get(choice.targetTables[0])).filter(Boolean);
   if(versioned)for(const entry of choices){
    if(!entry.plan.ok)entry.plan=forDisplay(checked(snapshot,placement.preview(String(row.id),[entry.table.number],{budget:300}),row.id));
   }
   const home=tables.find(table=>row.tables?.length===1&&row.tables[0]===table.number)?.roomId;
   if(home&&roomId===null)choices.sort((a,b)=>Number(b.table.roomId===home)-Number(a.table.roomId===home));
   return {primary:choices.filter(entry=>entry.plan.ok).slice(0,2),entries};
  },
  seat(plan){const snapshot=read();return snapshotRoomPlacement(snapshot).enabled===false||checked(snapshot,plan,plan?.reservationId)?.ok?placement.seat(plan):blocked()},
  editInstalled(draft){const snapshot=read(),row=snapshot.reservations?.find(r=>String(r.id)===String(draft?.id));return !draft?.destination||snapshotRoomPlacement(snapshot).permitsExisting(draft.destination,row)?placement.editInstalled(draft):blocked()},
  moveInstalled(snapshot,row,guests){
   return placement.moveInstalledGroups(row.id,guests).filter(group=>snapshotRoomPlacement(snapshot).permitsExisting(group.numbers,row)).map(group=>({...group,number:group.numbers[0]}));
  },
  walkOptions(snapshot,guests,roomId){
   if(!Number.isInteger(guests)||guests<1)return {primary:[],entries:[]};
   const groups=placement.capabilities().version===2?globalThis.RestoSmartPlacement.fusionGroups(snapshotRoomPlacement(snapshot).newTables,snapshot.fusionLinks,guests):[];
   return walkInOptions(snapshot,guests,numbers=>forDisplay(checked(snapshot,placement.preview(null,numbers,{mode:'walk-in',guests,directOnly:true}))),groups,roomId);
  },
  previewWalk(snapshot,guests,numbers){
   return checked(snapshot,placement.preview(null,numbers,{mode:'walk-in',guests,directOnly:true}));
  },
  walkAvailability(snapshot,guests){
   const rooms=snapshotRoomPlacement(snapshot);
   if(!rooms.ready)return {status:'unavailable'};
   const groupsAt=placement.passageGroups(guests);
   if(rooms.enabled===false)return findPassageAvailability(snapshot,guests,groupsAt);
   return findPassageAvailability(snapshot,guests,at=>{const groups=groupsAt(at);return Array.isArray(groups)?groups.filter(group=>rooms.permitsNew(group.numbers)):groups;});
  },
  // Même forme que suggestWalkIn(snapshot,guests) : les objets table de l'instantané affiché.
  suggestWalkIn(snapshot,guests){
   if(placement.capabilities().version===2)return placement.walkInGroups(Number(guests))
    .filter(group=>snapshotRoomPlacement(snapshot).permitsNew(group.numbers)).map(group=>({...group,number:group.numbers[0]}));
   const allowed=new Set(placement.walkInTables(Number(guests)).map(table=>table.number));
   return (snapshot.tables||[]).filter(table=>allowed.has(table.number)&&snapshotRoomPlacement(snapshot).permitsNew([table.number]))
    .sort((a,b)=>a.capacity-b.capacity||a.number-b.number);
  },
  // Brouillon de la simulation : {guests, table, type:'external'|'hotel', room}.
  walkIn(draft){
   if(!snapshotRoomPlacement(read()).permitsNew(draft?.tables??[Number(draft?.table)]))return blocked();
   const hotel=draft?.type==='hotel';
   return placement.walkIn({guests:Number(draft?.guests),tables:draft.tables??[Number(draft?.table)],
    type:hotel?'hotel':'exterieur',name:hotel?String(draft?.room||'').trim():'',
    guestName:draft.name,contract:draft.contract,revision:draft.revision,scope:draft.scope,confirmation:draft.confirmation,plan:draft.plan});
  }
 };
}
