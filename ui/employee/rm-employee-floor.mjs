import {employeeWorkScopeKey} from '../../service-rooms/employee-placement-projection.mjs?v=rm384-placement2-lf366-policy1';
import {readServerRights} from './rm-employee-ui.mjs?v=sess2-rm364-lf405-claim1-lf366-policy1';
import {roomStateLabel} from '../../service-rooms/placement-scope.mjs?v=rm384-placement2';
import {mountLiveFloor} from '../../rm-livefloor.js?v=2027.5-lf19-passage1-rm05b1-occ1-focus1-lf382-rm384r2-lf405-claim1-lf366-policy1-lf454ux1-lf440future1-lf454fs1-lffiche1';
import {floorReservations,MINUTE,PRESENCE_MINUTES} from '../../rm-livefloor-data.mjs?v=2027.5-lf11-passage1-rm05c1-lf382-rm384r2-lf405-claim1';
import {parisTime} from '../../service-v3-express-data.mjs?v=2027.4-ops051-lf3-rm05c1-recux2-lf382-rm384r2-lf405-claim1';

export function createEmployeeFloor({read,exit,openReservation,openWalkin}) {
  const name = key=>key === 'dinner' ? 'Dîner' : 'Déjeuner';
  const scope=snapshot=>snapshot?.rights?.workPolicy===undefined?snapshot?.rights?.employeeId??null:employeeWorkScopeKey(snapshot);
  return mountLiveFloor({
    employee:true,roomStateLabel,
    scope:()=>scope(read()),
    serviceScopeLabel:()=>read()?.rights?.defaultScope==='all'?'Tout le service':'Mon rang',
    restaurant:()=>false,
    serviceActions:()=>{const r=readServerRights(read()?.rights);return r.canAccompany||(r.workPolicy!==undefined&&r.canRelease);},
    service:record=>Boolean(record.reservationId && openReservation(record.reservationId)),
    employeeWalkin:openWalkin,
    read:()=>{
      const snapshot = read();
      return snapshot ? {...snapshot,fresh:snapshot.fresh !== false,scope:scope(snapshot),
        roomRevision:JSON.stringify(snapshot.tables.map(table=>snapshot.roomPlacement?.tableState(table.number))),
        revision:JSON.stringify(snapshot.reservations.map(row=>[row.id,row.version,row.claimed,row.own_claim]))} : null;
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
