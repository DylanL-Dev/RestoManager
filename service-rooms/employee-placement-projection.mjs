import {createRoomPlacementScope,RM384_ROOM_STATE_RACCORD} from './placement-scope.mjs?v=rm384-placement1';

// A station's snapshot was already authorized by the employee gateway. Do not
// call the manager's RPC or reconstruct room state from a full catalog here.
export function employeeRoomPlacement(value,tables,enabled=RM384_ROOM_STATE_RACCORD){
 const scope=value?.rights?.employeeId&&value.rights?.rank?.id?JSON.stringify([value.rights.employeeId,value.rights.rank.id]):null;
 const revision=typeof value?.at==='string'&&Number.isFinite(Date.parse(value.at))?value.at:null;
 const context={scope,day:value?.service?.day,key:value?.service?.key,revision,fresh:!!scope&&!!revision&&value?.ok===true};
 const raw=value?.room_states;
 const visible=new Set(tables.map(t=>t.roomId));
 const exact=raw&&raw.day===context.day&&raw.key===context.key&&raw.observedAt===revision&&Array.isArray(raw.rooms)&&raw.rooms.every(r=>visible.has(r?.room_id));
 const projection=exact?{...context,rooms:raw.rooms}:null;
 return createRoomPlacementScope({enabled,tables,context,projection});
}
