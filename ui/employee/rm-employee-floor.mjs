import {mountLiveFloor} from '../../rm-livefloor.js';
import {floorReservations,MINUTE,PRESENCE_MINUTES} from '../../rm-livefloor-data.mjs';
import {parisTime} from '../../service-v3-express-data.mjs?v=2027.4-ops051-passage1-rm05c1';

export function createEmployeeFloor({read,exit,openReservation}) {
  const name = key=>key === 'dinner' ? 'Dîner' : 'Déjeuner';
  return mountLiveFloor({
    employee:true,
    scope:()=>read()?.rights.employeeId ?? null,
    restaurant:()=>false,
    serviceActions:()=>Boolean(read()?.rights?.can?.accompany),
    service:record=>Boolean(record.reservationId && openReservation(record.reservationId)),
    read:()=>{
      const snapshot = read();
      return snapshot ? {...snapshot,fresh:true,scope:snapshot.rights.employeeId,revision:JSON.stringify(snapshot.reservations.map(row=>[row.id,row.version,row.claimed,row.own_claim]))} : null;
    },
    published:()=>read()?.plan,
    reservations:(snapshot,frame)=>snapshot ? floorReservations(snapshot.reservations,frame,{
      scheduledStart:row=>Date.parse(row.starts_at)
    },90) : [],
    frame:()=>{
      const value = read();
      const origin = Date.parse(value.service.from);
      const end = (Date.parse(value.service.to)-origin)/MINUTE;
      const now = Math.floor((Date.parse(value.at)-origin)/MINUTE);
      return {day:value.service.day,key:value.service.key,origin,now,s:0,e:end,min:0,max:end,name:name(value.service.key)};
    },
    minute:MINUTE,
    presence:PRESENCE_MINUTES,
    time:stamp=>parisTime(new Date(stamp)).time,
    theme:value=>{document.documentElement.dataset.theme = value;},
    placement:()=>({options:[]}),
    walk:()=>[],
    exit
  });
}
