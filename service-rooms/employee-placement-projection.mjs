import {createRoomPlacementScope} from './placement-scope.mjs?v=rm384-placement2';

// A station's snapshot was already authorized by the employee gateway. Do not
// call the manager's RPC or reconstruct room state from a full catalog here.
// A rankless service scope is valid ONLY when the server explicitly projects
// all/defaultScope with a null rank. Never infer it from a missing assignment or role.
export function employeeWorkScopeKey(value){
 const rights=value?.rights;
 if(typeof rights?.employeeId!=='string'||!rights.employeeId)return null;
 const rank=rights.rank;
 if(rights.workPolicy!==undefined){
  if(rights.workPolicy!==1||!Array.isArray(rights.scopes)||!rights.scopes.includes(rights.defaultScope)||
     typeof value?.service?.day!=='string'||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value.service.day)||
     !['lunch','dinner'].includes(value?.service?.key))return null;
  const rankId=typeof rank?.id==='string'&&rank.id?rank.id:null;
  if(!((rights.defaultScope==='all'&&rank===null)||(rights.defaultScope==='mine'&&rankId)))return null;
  const bits=['accompany','install','release','reassign','allergies'].map(k=>rights.can?.[k]===true);
  return JSON.stringify([rights.employeeId,'policy1',value.service.day,value.service.key,rights.defaultScope,rankId,...bits]);
 }
 if(typeof rank?.id==='string'&&rank.id)return JSON.stringify([rights.employeeId,rank.id]);
 if(rank===null&&rights.defaultScope==='all'&&Array.isArray(rights.scopes)&&rights.scopes.includes('all'))
  return JSON.stringify([rights.employeeId,'service','without-rank']);
 return null;
}
// This is already a scoped PIN snapshot. Manager release flags are unrelated.
export function employeeRoomPlacement(value,tables,enabled=true){
 const scope=employeeWorkScopeKey(value);
 const revision=typeof value?.at==='string'&&Number.isFinite(Date.parse(value.at))?value.at:null;
 const context={scope,day:value?.service?.day,key:value?.service?.key,revision,fresh:!!scope&&!!revision&&value?.ok===true&&value.fresh!==false};
 const raw=value?.room_states;
 const visible=new Set(tables.map(t=>t.roomId));
 const exact=raw&&raw.day===context.day&&raw.key===context.key&&raw.observedAt===revision&&Array.isArray(raw.rooms)&&raw.rooms.every(r=>visible.has(r?.room_id));
 const projection=exact?{...context,rooms:raw.rooms}:null;
 return createRoomPlacementScope({enabled,tables,context,projection});
}
