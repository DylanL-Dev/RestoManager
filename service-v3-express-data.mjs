import {roomPlacementForSnapshot,RM384_ROOM_STATE_RACCORD,roomStateLabel} from './service-rooms/placement-scope.mjs?v=rm384-placement2';
const parisClock=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
export const PRESENCE_MINUTES=20;
export const MINUTE=60_000;
export const PASSAGE_MAX_GUESTS=40;
const waitingStatuses=new Set(['reserved','confirmed','late','arrived']);
const simulationHosts=new Set(['restomanager-v3-supabase-integration.onrender.com','localhost','127.0.0.1']);

export function allowsExpressSimulation(source){
 const channel=source.document?.querySelector('meta[name="restomanager-channel"]')?.content;
 return channel==='dev'&&(simulationHosts.has(source.location?.hostname)||source.location?.origin==='https://dev.livefloor.fr');
}

export function parisTime(stamp){
 const parts=Object.fromEntries(parisClock.formatToParts(stamp).map(({type,value})=>[type,value]));
 return {date:`${parts.year}-${parts.month}-${parts.day}`,time:`${parts.hour}:${parts.minute}`};
}

export function minute(date,time){return Date.parse(`${date}T${time}:00Z`)/60000;}
export function isWaiting(row){return waitingStatuses.has(row.status);}
export function normalize(value){return String(value??'').trim().normalize('NFD').replace(/\p{Diacritic}/gu,'').toLocaleLowerCase('fr-FR');}

export function currentService(shifts,now){
 const enabled=Object.values(shifts??{}).filter(shift=>shift.enabled&&shift.end>=now.time).sort((a,b)=>a.start.localeCompare(b.start));
 return enabled[0]??null;
}

function addDay(date, days) {
 return new Date(Date.parse(date + 'T12:00Z') + days * 86_400_000).toISOString().slice(0, 10);
}

function configuredWindows(engine,date,shiftsFor) {
 return [-1, 0].flatMap(offset => {
  const day = addDay(date, offset);
  return Object.entries(shiftsFor(day) ?? {}).filter(([, shift]) => shift.enabled && shift.start && shift.end)
   .map(([key, shift]) => {
    const start = engine.parisInstant(day, shift.start);
    const end = engine.parisInstant(shift.end < shift.start ? addDay(day, 1) : day, shift.end);
    return {day, key, start, end};
   }).filter(({start,end}) => Number.isFinite(start) && end >= start);
 }).sort((a,b) => a.start - b.start);
}

export function serviceFrame(engine, stamp, shiftsFor = date => engine.getShiftsForDate(date)) {
 const {date} = parisTime(stamp);
 const windows = configuredWindows(engine,date,shiftsFor);
 const chosen = windows.find(({start,end}) => start <= stamp && stamp <= end) ??
  windows.find(({day,start}) => day === date && stamp < start);
 const day = chosen?.day ?? date;
 const origin = engine.parisInstant(day, '00:00');
 const now = Math.floor((stamp - origin) / MINUTE);
 const s = chosen ? (chosen.start - origin) / MINUTE : now;
 const e = chosen ? (chosen.end - origin) / MINUTE : now;
 return {day, key:chosen?.key ?? null, origin, now, s, e, min:s - 30, max:e + 90,
  name:chosen?.key === 'lunch' ? 'Déjeuner' : chosen?.key === 'dinner' ? 'Dîner' : 'Hors service'};
}

// The shift bounds are the permitted arrival times. The engine independently
// protects the full meal interval, including reservations in later services.
export function passageService(engine,stamp,shiftsFor=date=>engine.getShiftsForDate(date)){
 const frame=serviceFrame(engine,Math.floor(stamp/MINUTE)*MINUTE,date=>Object.fromEntries(
  Object.entries(shiftsFor(date)??{}).map(([key,shift])=>[key,{...shift,
   enabled:shift.enabled&&!engine.closedWeekendLunch(date,shift.start)}])
 ));
 return frame.key&&frame.now>=frame.s?{end:frame.origin+frame.e*MINUTE}:null;
}

export function belongsToService(snapshot,row){
 if(snapshot.employeeScope){
  const instant=Date.parse(row.starts_at);
  return instant>=snapshot.employeeScope.start&&instant<snapshot.employeeScope.end;
 }
 if((row.capacityRevisable||row.capacityPromised)&&snapshot.capacityService!==undefined){
  const window=snapshot.capacityService;
  if(!window)return false;
  const {start,end,stamp,duration,engine}=window;
  const scheduled=engine.scheduledStart(row);
  return scheduled>=start&&scheduled<=end
   && stamp<=Math.max(end,scheduled+Math.min(row.duration,duration)*MINUTE);
 }
 return Boolean(row.date===snapshot.now.date&&snapshot.service&&row.time>=snapshot.service.start&&row.time<=snapshot.service.end);
}

export function findArrivals(snapshot,query='',otherDates=false){
 const words=normalize(query).split(/\s+/).filter(Boolean);
 return snapshot.reservations.filter(row=>{
  if(!isWaiting(row))return false;
  if(!belongsToService(snapshot,row)&&(!otherDates||!words.length))return false;
  const label=normalize(`${row.hotelRoom??''} ${row.client??''} ${row.time}`);
  return words.every(word=>label.includes(word));
 }).sort((a,b)=>a.date.localeCompare(b.date)||a.time.localeCompare(b.time));
}

export function serviceArrivals(snapshot){
 const groups={arrived:[],late:[],imminent:[],upcoming:[],seated:[]};
 const rows=snapshot.reservations.filter(row=>belongsToService(snapshot,row)&&(isWaiting(row)||row.status==='seated'))
  .sort((a,b)=>a.time.localeCompare(b.time));
 for(const row of rows){
  const minutes=-elapsedMinutes(snapshot,row);
  const group=row.status==='arrived'||row.status==='seated'?row.status:
   row.status==='late'||minutes<0?'late':minutes<=15?'imminent':'upcoming';
  groups[group].push({row,minutes});
 }
 return groups;
}

export function findServiceRecords(snapshot,query,otherDates=false){
 const words=normalize(query).replace(/\b(?:table\s*|t)(\d+)\b/g,'t$1').split(/\s+/).filter(Boolean);
 if(!words.length)return [];
 const matchesTable=(word,number)=>word===String(number)||word==='t'+number;
 const rooms=new Map(snapshot.rooms.map(room=>[room.id,room]));
 const tables=snapshot.tables.filter(table=>table.active!==false&&rooms.has(table.roomId)&&rooms.get(table.roomId).active!==false);
 const records=snapshot.reservations.filter(row=>{
  if(!isWaiting(row)&&row.status!=='seated')return false;
  if(!otherDates&&!belongsToService(snapshot,row))return false;
  const guest=normalize(row.client);
  const room=normalize(row.hotelRoom);
  return words.every(word=>!row.capacityRevisable&&row.tables.some(number=>matchesTable(word,number))||
   (!/^t\d+$/.test(word)&&(guest.includes(word)||room===word||row.time===word)));
 }).sort((a,b)=>a.date.localeCompare(b.date)||a.time.localeCompare(b.time));
 const matchingTables=tables.filter(table=>words.length===1&&matchesTable(words[0],table.number));
 return [...records.map(row=>({row})),...matchingTables.map(table=>({table}))];
}

export function elapsedMinutes(snapshot,row){
 if(row.status==='seated'&&row.seatedAt&&Number.isFinite(Date.parse(row.seatedAt))){
  const seated=parisTime(Date.parse(row.seatedAt));
  return minute(snapshot.now.date,snapshot.now.time)-minute(seated.date,seated.time);
 }
 return minute(snapshot.now.date,snapshot.now.time)-minute(row.date,row.time);
}

export function tableStatus(snapshot,number){
 const attached=snapshot.reservations.filter(row=>row.tables.includes(number));
 const seated=attached.find(row=>row.status==='seated');
 if(seated)return elapsedMinutes(snapshot,seated)>=seated.duration
  ?{kind:'departure',label:'Départ à vérifier'}:{kind:'occupied',label:'Installé déclaré'};
 const waiting=attached.filter(isWaiting).filter(row=>row.date<=snapshot.now.date&&elapsedMinutes(snapshot,row)<row.duration)
  .sort((a,b)=>a.date.localeCompare(b.date)||a.time.localeCompare(b.time))[0];
 if(waiting?.capacityRevisable)return {kind:'planned',label:'Capacité réservée'};
 if(waiting)return elapsedMinutes(snapshot,waiting)>=PRESENCE_MINUTES
  ?{kind:'check',label:'Présence à vérifier'}:{kind:'planned',label:`Prévue · ${waiting.time}`};
 return {kind:'unknown',label:'Aucun client enregistré'};
}

export function serviceIndicators(snapshot){
 const next=serviceArrivals(snapshot).imminent;
 const roomsToCheck=new Set(snapshot.reservations.filter(row=>
  (row.status==='seated'&&elapsedMinutes(snapshot,row)>=row.duration)||
  (isWaiting(row)&&row.date===snapshot.now.date&&elapsedMinutes(snapshot,row)>=PRESENCE_MINUTES))
  .map(row=>row.id));
 return {covers:next.reduce((sum,{row})=>sum+row.guests,0),groups:next.length,toCheck:roomsToCheck.size};
}

export function roomViews(snapshot){
 return snapshot.rooms.filter(room=>room.active!==false).map(room=>{
  const tables=snapshot.tables.filter(table=>table.roomId===room.id&&table.active!==false)
   .map(table=>({table,state:tableStatus(snapshot,table.number)}));
  const configured=tables.length+(snapshot.inactiveTables??[]).filter(table=>table.roomId===room.id).length;
  const counts={configured,active:tables.length,planned:0,installed:0,departures:0};
  for(const {state} of tables){
   if(['planned','check'].includes(state.kind))counts.planned++;
   if(['occupied','departure'].includes(state.kind))counts.installed++;
   if(state.kind==='departure')counts.departures++;
  }
  const serviceRoomState=roomStateLabel(snapshot,room.id);
  return {...room,tables,counts,...(serviceRoomState?{serviceRoomState}:{})};
 });
}

export function assignedRoom(snapshot,row){
 if(row.capacityRevisable)return null;
 const rooms=new Set(row.tables.map(number=>snapshot.tables.find(table=>table.number===number)?.roomId));
 return rooms.size===1?[...rooms][0]??null:null;
}

export function liveSnapshot(source,readPlan,stamp=Date.now()){
 const now=parisTime(stamp);
 const context=source.RestoNotificationContext;
 const loaded=Boolean(context?.role==='fb_admin'&&!source.RestoReception&&context.restaurantId&&
  context.restaurantId===source.RestoExpressSnapshotRestaurantId&&source.RestoSharedDataLoaded===true);
 const fresh=loaded&&source.navigator.onLine!==false&&['ok','readonly'].includes(source.RestoSyncState);
 const reservations=loaded?source.RestoSharedReservations:[];
 const {rooms,tables}=loaded?readPlan():{rooms:[],tables:[]};
 const roomKeys=new Map(rooms.map(room=>[source.RestoSharedRoomIds?.get(room.id),room.id]));
 const inactiveTables=loaded?(source.RestoInactiveRestaurantTables??[])
  .map(table=>({roomId:roomKeys.get(table.room_id)})):[];
 const service=loaded?currentService(source.ReservationEngine?.getShiftsForDate(now.date),now):null;
 const engine=source.ReservationEngine;
 const duration=Number(source.RestoSharedHours?.duration)||90;
 const capacityService=loaded&&engine&&source.RestoServiceCapabilities?.rm_release05_first_install===1
  ?configuredWindows(engine,now.date,date=>engine.getShiftsForDate(date))
   .filter(window=>window.start<=stamp).at(-1)??null:undefined;
 if(capacityService)Object.assign(capacityService,{stamp,duration,engine});
 const charge=fresh&&service&&tables.length?source.RestoRush?.evaluate({date:now.date,time:now.time,guests:0},reservations):null;
 const snapshot={now,service,capacityService,reservations,tables,rooms,inactiveTables,loaded,fresh,updatedAt:loaded?source.RestoLastSyncAt??null:null,
  catalogInactive:loaded?source.RestoUnavailablePlacementTables??[]:[],fusionLinks:loaded?source.RestoFusionLinks??[]:[],
  revision:loaded?source.RestoServiceRevision??null:null,
  ...(loaded&&source.RestoServiceCapabilities?.escort_hold!==undefined?{escortHold:source.RestoServiceCapabilities.escort_hold,escortClaims:source.RestoEscortClaims}:{}),
  scope:loaded?JSON.stringify([context.restaurantId,context.userId]):null,
  charge:charge?.limit?charge:null};
 const frame=RM384_ROOM_STATE_RACCORD&&loaded&&engine?serviceFrame(engine,stamp):null;
 snapshot.roomPlacement=roomPlacementForSnapshot(source,snapshot,frame,table=>source.RestoSharedRoomIds?.get(table.roomId));
 return snapshot;
}
