import './smart-placement-engine.js?v=2027.4-minuit3-passage1-rm05c1';
import {findPassageAvailability,forDisplay,placementOptions,walkInOptions} from './placement-express-adapter.mjs?v=2027.4-ops051-passage1-rm05c1-rm384r2-lf405-claim1';
import {allowsExpressSimulation,belongsToService,isWaiting,minute,normalize,parisTime,passageService} from './service-v3-express-data.mjs?v=2027.4-ops051-lf3-rm05c1-recux2-lf382-rm384r2-lf405-claim1';

const date='2032-11-08';
const initialClock=Date.parse(`${date}T18:44:00Z`);
const coversFor=number=>[18,19,20].includes(number)?6:2;
const timeFor=minuteOfDay=>`${String(Math.floor(minuteOfDay/60)).padStart(2,'0')}:${String(minuteOfDay%60).padStart(2,'0')}`;

export function makeSimulation(){
 const tables=Array.from({length:21},(_,i)=>({number:i+1,capacity:coversFor(i+1),roomId:i<11||i===20?'main':'salon'}));
 const rooms=[{id:'main',name:'Salle principale'},{id:'salon',name:'Salon'},{id:'verriere',name:'Verrière'}];
 const assigned=tables.filter(({number})=>![16,17].includes(number));
 const groups=[1080,1185,1290,1395].flatMap((start,wave)=>assigned.map(({number,capacity},index)=>{
  const hotelRoom=wave===1&&number===21?'214':wave===1&&number===4?'215':String(300+wave*30+number);
  const client=hotelRoom==='214'?'Dupont':hotelRoom==='215'?'Martin':`Groupe fictif ${wave+1}-${number}`;
  const time=wave===1&&[21,4].includes(number)?'19:48':timeFor(start+index%15);
  const walkIn=wave<3&&number>=6&&number<=10;
  const status=wave===0?(number===12?'seated':number===11?'reserved':'released'):'reserved';
  return {id:hotelRoom,hotelRoom,client,date,time,duration:90,tables:[number],guests:capacity,walkIn,status,
   allergies:hotelRoom==='214'?'Arachide':'',seatedAt:status==='seated'?`${date}T17:05:00Z`:null};
 }));
 const reservations=groups.filter(row=>!row.walkIn);
 return {revision:0,clock:initialClock,rooms,tables,reservations,holds:[],duration:90,threshold:70,
  fixture:{groups:groups.length,covers:groups.reduce((sum,row)=>sum+row.guests,0),unreportedWalkInCovers:groups.filter(row=>row.walkIn).reduce((sum,row)=>sum+row.guests,0)}};
}

const engine=globalThis.RestoSmartPlacement;
const activeTable=(snapshot,table)=>!!table&&table.active!==false&&snapshot.rooms.some(room=>room.id===table.roomId&&room.active!==false);
const catalogTable=(snapshot,table)=>activeTable(snapshot,table)?table:{...table,active:false,
 inactiveReason:table.active===false?'Table désactivée':'Salle désactivée'};
const refusal=(code,message)=>({ok:false,code,message});
const failure=(code,message)=>Object.assign(Error(message),{code});
const sameTables=(actual,expected)=>Array.isArray(expected)&&actual.length>0&&
 actual.length===expected.length&&actual.every(number=>expected.includes(number));
function placementInput(snapshot){
 const wallClock=minute(snapshot.now.date,snapshot.now.time),clock=Math.floor(snapshot.clock/60000)*60000;
 const fromWall=value=>clock+(value-wallClock)*60000;
 return {reservations:snapshot.reservations,now:snapshot.clock,duration:snapshot.duration,
  tablePlan:snapshot.tables.filter(table=>activeTable(snapshot,table)),fusionLinks:snapshot.fusionLinks??[],
  holds:(snapshot.holds??[]).map(hold=>hold.expiry!==undefined?hold:{
   number:hold.number,start:fromWall(hold.start),end:fromWall(hold.end),expiry:snapshot.clock+60000})};
}
export function previewPlacement(snapshot,reservationId,numbers,options={}){
 const row=snapshot.reservations.find(item=>item.id===reservationId);
 if(!row||!belongsToService(snapshot,row))return refusal('NOT_FOUND','Ce dossier est hors du service.');
 const targetTables=[].concat(numbers);
 if(targetTables.some(number=>!activeTable(snapshot,snapshot.tables.find(table=>table.number===number))))
  return refusal('INACTIVE','Table ou salle désactivée.');
 return forDisplay(engine.preview({...placementInput(snapshot),reservationId,targetTables,...options}));
}
export function suggestions(snapshot,row,roomId=null,options={}){
 const candidates=snapshot.tables.map(table=>catalogTable(snapshot,table));
 const members=row.tables.map(number=>candidates.find(t=>t.number===number));
 if(members.length>1&&members.every(Boolean))candidates.push({...members[0],numbers:row.tables,capacity:members.reduce((sum,t)=>sum+t.capacity,0)});
 const result=placementOptions(candidates,row,table=>previewPlacement(snapshot,row.id,table.numbers??table.number,options),roomId);
 // Preserve the familiar training choice in the built-in exercise.
 const training=row.id==='214'&&result.entries.find(entry=>entry.table.number===4&&entry.plan.ok);
 if(training&&result.primary.length===2&&!result.primary.includes(training))result.primary[1]=training;
 return result;
}
export function previewWalk(snapshot,guests,numbers){
 return engine.preview({...placementInput(snapshot),mode:'walk-in',guests,targetTables:numbers,directOnly:true});
}
function walkOptions(snapshot,guests,roomId=null){
 if(!Number.isInteger(guests)||guests<1)return {primary:[],entries:[]};
 const data=placementInput(snapshot);
 const tables=snapshot.tables.map(table=>catalogTable(snapshot,table));
 return walkInOptions({...snapshot,tables},guests,numbers=>forDisplay(previewWalk(snapshot,guests,numbers)),
  engine.fusionGroups(data.tablePlan,data.fusionLinks,guests),roomId);
}
export function suggestWalkIn(snapshot,guests){
 return engine.walkInGroups({...placementInput(snapshot),guests}).map(group=>({...group,number:group.numbers[0]}));
}
const moveInstalled=(snapshot,row,guests)=>engine.moveInstalledGroups({...placementInput(snapshot),guests},row.id)
 .map(group=>({...group,number:group.numbers[0]}));

const simulationService={start:'18:00',end:'23:59'};
export function simulationSnapshot(state){
 const now=parisTime(state.clock),start=minute(now.date,now.time.slice(0,2)+':00');
 const counted=state.reservations.filter(row=>{
  if(!isWaiting(row)&&row.status!=='seated')return false;
  const time=row.seatedAt?parisTime(Date.parse(row.seatedAt)):row;
  const at=minute(time.date,time.time);
  return at>=start&&at<start+60;
 }).reduce((sum,row)=>sum+row.guests,0);
 const capacity=state.tables.filter(table=>activeTable(state,table)).reduce((sum,table)=>sum+table.capacity,0);
 const limit=Math.ceil(capacity*state.threshold/100);
 return {...state,now,service:simulationService,
  passageService:passageService(globalThis.ReservationEngine,state.clock,()=>({dinner:{...simulationService,enabled:true}})),loaded:true,fresh:true,updatedAt:state.clock,
  charge:limit?{current:counted,limit,blocked:counted>limit}:null};
}

export function createSimulation(source=window,scope='demo'){
 if(!allowsExpressSimulation(typeof window==='undefined'?source:window))throw Error('La simulation Coup de feu est réservée à DEV.');
 const key=`restomanager-express-fiction-v1:${scope}`;
 const fallback=makeSimulation();
 let state=fallback;
 let shared=false;
 let closed=false;
 let lastRelease=null;
 try{shared=typeof source.navigator.locks?.request==='function'&&!!source.localStorage;}catch{}
 const listeners=new Set();
 function read(){
  if(shared){
   try{const saved=JSON.parse(source.localStorage.getItem(key));if(saved)state=saved;}
   catch{shared=false;}
  }
  return simulationSnapshot(state);
 }
 function notify(){for(const listener of listeners)listener();}
 function sync(event){if(event.key===key)notify();}
 source.addEventListener('storage',sync);
 function write(next){
  if(shared){try{source.localStorage.setItem(key,JSON.stringify(next));}
   catch{shared=false;}}
  state=next;notify();
 }
 if(shared){
  // The presentation layer reads the fictional snapshot as soon as the plan opens.
  // Seed it under the same lock as writes so a late tab cannot replace live simulation state.
  void source.navigator.locks.request(key,()=>{
   if(closed||!shared)return;
   try{if(source.localStorage.getItem(key)===null)write(state);}
   catch{shared=false;}
  }).catch(()=>{shared=false;});
 }
 function update(apply){
  function perform(){
   if(closed)throw failure('CONTEXT_CHANGED','La simulation appartient à un autre contexte de service.');
   if(source.navigator.onLine===false)throw failure('OFFLINE','Simulation en consultation : connexion interrompue.');
   const {reservations,value}=apply(read());
   if(reservations)write({...state,reservations,revision:state.revision+1});
   return value;
  }
  return shared?source.navigator.locks.request(key,perform):Promise.resolve().then(perform);
 }
 return {read,subscribe(listener){listeners.add(listener);return ()=>listeners.delete(listener);},
  close(){closed=true;listeners.clear();source.removeEventListener('storage',sync);},
  preview:previewPlacement,suggestions,suggestWalkIn,walkOptions,previewWalk,moveInstalled,
  walkAvailability(snapshot,guests){
   const data=placementInput(snapshot);
   return findPassageAvailability(snapshot,guests,now=>engine.walkInGroups({...data,guests,now,protectUnassigned:true}));
  },
  release({reservationId,tables,revision}){
   return update(snapshot=>{
    const previous=snapshot.reservations.find(row=>row.id===reservationId);
    if((revision!==undefined&&revision!==snapshot.revision)||previous?.status!=='seated'||!sameTables(previous.tables,tables)){
     return {value:refusal('STALE','Ce client n’est plus installé sur ces tables. Vérifiez le plan.')};
    }
    const releaseRevision=snapshot.revision+1;
    lastRelease={previous,releaseRevision,expiresAt:Date.now()+8000};
    return {
     reservations:snapshot.reservations.map(row=>row===previous?{...row,status:'released',releaseRevision}:row),
     value:{ok:true}
    };
   });
  },
  undo({reservationId,tables}){
   return update(snapshot=>{
    const original=lastRelease?.previous;
    const current=snapshot.reservations.find(row=>row.id===reservationId);
    if(!original||original.id!==reservationId||Date.now()>=lastRelease.expiresAt||
       !sameTables(original.tables,tables)||current?.status!=='released'||
       current.releaseRevision!==lastRelease.releaseRevision||!sameTables(current.tables,tables)){
     return {value:refusal('STALE','Annulation impossible : cette libération a expiré ou le service a changé.')};
    }
    if(snapshot.reservations.some(row=>row.id!==reservationId&&row.status==='seated'&&row.tables.some(number=>tables.includes(number)))){
     return {value:refusal('TARGET_OCCUPIED','Annulation impossible : cette table a été réoccupée.')};
    }
    lastRelease=null;
    return {reservations:snapshot.reservations.map(row=>row===current?original:row),value:{ok:true}};
   });
  },
  seat(plan){return update(snapshot=>{
   const row=snapshot.reservations.find(item=>item.id===plan.reservationId);
   if(plan.mode!=='reassign'&&row?.status==='seated'&&sameTables(row.tables,plan.targetTables)){
    return {value:{ok:true,reservationId:row.id,targetTables:row.tables,seatedAt:row.seatedAt,changes:[],alreadyApplied:true}};
   }
   const current=previewPlacement(snapshot,plan.reservationId,plan.targetTables,{mode:plan.mode,allowRoomChange:true});
   if(!current.ok||current.fingerprint!==plan.fingerprint||JSON.stringify(current.changes)!==JSON.stringify(plan.changes))throw failure('STALE','Le service a changé. Vérifiez les nouvelles propositions.');
   const seatedAt=current.mode==='reassign'?null:new Date(snapshot.clock).toISOString();
   const reservations=snapshot.reservations.map(item=>{
    if(item.id===current.reservationId)return {...item,tables:current.targetTables,...(seatedAt?{status:'seated',seatedAt}:{})};
    const move=current.changes.find(change=>change.id===item.id);
    return move?{...item,tables:move.to}:item;
   });
   return {reservations,value:{ok:true,reservationId:current.reservationId,targetTables:current.targetTables,seatedAt,changes:current.changes,alreadyApplied:false}};
  });},
  editInstalled(draft){return update(snapshot=>{
   const current=snapshot.reservations.find(row=>row.id===draft.id&&row.status==='seated');
   if(!current||snapshot.revision!==draft.revision)throw failure('STALE','Le dossier a changé. Rouvrez la fiche.');
   const tables=draft.destination??current.tables;
   const members=tables.map(number=>snapshot.tables.find(table=>table.number===number));
   if(members.some(table=>!activeTable(snapshot,table))||
      members.reduce((sum,table)=>sum+table.capacity,0)<draft.guests)throw Error('Capacité ou table invalide.');
   if(draft.destination&&!moveInstalled(snapshot,current,draft.guests).some(group=>sameTables(group.numbers,tables)))
    throw Error('Une table est occupée ou prévue sur ce créneau.');
   const hotelRoom=draft.type==='hotel'?normalize(draft.room):'';
   if(hotelRoom&&!/^[0-9]{1,6}[a-z]?$/.test(hotelRoom))throw Error('Numéro de chambre invalide.');
   if(hotelRoom&&hotelRoom!==normalize(current.hotelRoom)&&snapshot.reservations.some(row=>row.id!==current.id&&normalize(row.hotelRoom)===hotelRoom&&
      (row.status==='seated'||isWaiting(row)&&row.date===snapshot.now.date)))throw Error('Une réservation utilise déjà cette chambre.');
   const amended={...current,client:draft.name.trim()||'Client de passage',type:draft.type,hotelRoom,guests:draft.guests,tables};
   return {reservations:snapshot.reservations.map(row=>row===current?amended:row),value:{ok:true,verified:true}};
  });},
  walkIn(draft){return update(snapshot=>{
   if(snapshot.revision!==draft.revision)throw failure('STALE','Le service a changé. Vérifiez les nouvelles propositions.');
   const tables=draft.tables??[draft.table];
   if(!snapshot.passageService)throw failure('OUT_OF_SERVICE','Le service est fermé.');
   const plan=previewWalk(snapshot,draft.guests,tables);
   if(!plan.ok||JSON.stringify(plan.changes)!==JSON.stringify(draft.plan?.changes??[]))
    throw failure('STALE','Les tables du passage ont changé. Vérifiez la proposition.');
   const changes=new Map(plan.changes.map(move=>[move.id,move.to]));
   const hotelRoom=draft.type==='hotel'?draft.room.trim():'';
   if(hotelRoom&&snapshot.reservations.some(row=>normalize(row.hotelRoom)===normalize(hotelRoom)&&
      (row.status==='seated'||isWaiting(row)&&row.date===snapshot.now.date)))throw Error('Une réservation utilise déjà cette chambre. Vérifiez le dossier.');
   return {reservations:[...snapshot.reservations.map(row=>changes.has(row.id)?{...row,tables:changes.get(row.id)}:row),{id:`passage-${snapshot.revision+1}`,client:draft.name?.trim()||(hotelRoom?`Chambre ${hotelRoom}`:'Client extérieur'),hotelRoom,type:draft.type==='hotel'?'hotel':'exterieur',
    date:snapshot.now.date,time:snapshot.now.time,duration:snapshot.duration,guests:draft.guests,tables,walkIn:true,
    status:'seated',seatedAt:new Date(snapshot.clock).toISOString()}]};
  });}
 };
}
