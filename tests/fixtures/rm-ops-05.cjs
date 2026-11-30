'use strict';

const date='2032-11-08',clock=Date.parse(date+'T20:00:00+01:00');
const at=time=>Date.parse(date+'T'+time+':00+01:00');
const utc=(time,duration=0)=>new Date(at(time)+duration*60000).toISOString();
const wallMinute=time=>Math.floor(at(time)/60000)+60;
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');

function service(){
 const rooms=[
  {id:'main',name:'Salle principale'},{id:'salon',name:'Salon'},
  {id:'terrasse',name:'Terrasse'},{id:'closed',name:'Salle fermée',active:false}
 ];
 const tables=Array.from({length:24},(_,index)=>{
  const number=index+1;
  return {number,roomId:number<=8?'main':number<=16?'salon':number<24?'terrasse':'closed',
   capacity:number===16?2:4,active:number!==23};
 });
 const reservations=[];
 function add(client,time,tables,{guests=4,status='reserved',seatedAt=null,walkIn=false,hotelRoom=''}={}){
  reservations.push({id:id(3000+reservations.length),client,date,time,tables,guests,status,seatedAt,walkIn,hotelRoom,duration:90});
 }
 add('T2 premier fictif','20:00',[2]);
 add('T2 second fictif','21:15',[2]);
 add('Prioritaire fictif','20:00',[1],{hotelRoom:'501'});
 add('Permutation fictive','20:00',[3],{hotelRoom:'503'});
 add('Retard fictif','19:10',[13],{status:'late'});
 add('Arrivé fictif','19:55',[15],{status:'arrived'});
 add('Installé en retard fictif','18:10',[4],{status:'seated',seatedAt:utc('18:10')});
 add('Passage installé fictif','19:00',[5],{status:'seated',seatedAt:utc('18:55'),walkIn:true,guests:1});
 add('Réservation future T6','21:15',[6]);
 add('Limite exacte T7','21:30',[7]);
 add('Départ déclaré T8','18:45',[8],{status:'released'});
 add('Fusion prévue fictive','20:40',[11,12],{guests:7});
 add('Arrivée simultanée A','20:00',[17]);
 add('Arrivée simultanée B','20:00',[19]);
 add('Destination après départ fictif','20:45',[20]);
 let covers=reservations.reduce((sum,row)=>sum+row.guests,0);
 for(const hour of ['18','23']){
  for(const table of tables.filter(t=>t.active&&t.number<24)){
   if(covers>=192)break;
   const guests=Math.min(table.capacity,192-covers);
   const time=hour+':'+String(table.number-1).padStart(2,'0');
   add('Vague fictive '+time+' · T'+table.number,time,[table.number],{guests,status:hour==='18'?'released':'reserved'});
   covers+=guests;
  }
 }
 return {clock,duration:90,threshold:70,rooms,tables,reservations,holds:[],fusionLinks:[[10,11],[11,12],[21,22]],
  revision:0,fixture:{covers,groups:reservations.length}};
}

const holds=[
 {number:9,start:at('19:55'),end:at('20:25'),expiry:at('20:10')},
 {number:10,start:at('19:55'),end:at('20:25'),expiry:at('19:59')}
];
function simulationState(state){
 return {...state,holds:holds.filter(hold=>hold.expiry>state.clock).map(hold=>({
  number:hold.number,start:wallMinute('19:55'),end:wallMinute('20:25')}))};
}
function connectedSnapshot(state,tenant,sequence){
 const roomIds=new Map(state.rooms.map((room,index)=>[room.id,id(index+1)]));
 const owned=row=>({...row,restaurant_id:tenant});
 return {
  revision:String(state.revision),syncSequence:sequence,
  capabilities:{reservation_edits:4,booking_recovery:1,snapshot:1,express_service:1,express_service_v2:1,express_installed:1},
  rooms:state.rooms.map(room=>owned({id:roomIds.get(room.id),name:room.name,active:room.active!==false})),
  tables:state.tables.map(table=>owned({id:id(100+table.number),label:'Table '+table.number,active:table.active,seats:table.capacity,room_id:roomIds.get(table.roomId)})),
  reservations:state.reservations.map(row=>owned({id:row.id,guest_name:row.client,hotel_room:row.hotelRoom,
   party_size:row.guests,status:row.status,notes:'',edit_version:id(8000+Number(row.id.slice(-4))),
   walkin_type:row.walkIn?'exterieur':null,seated_at:row.seatedAt,starts_at:utc(row.time),ends_at:utc(row.time,row.duration)})),
  assignments:state.reservations.flatMap(row=>row.tables.map(number=>owned({reservation_id:row.id,table_id:id(100+number)}))),
  hours:owned({lunch_enabled:true,lunch_start:'12:00:00',lunch_end:'14:30:00',
   dinner_enabled:true,dinner_start:'18:00:00',dinner_end:'23:59:00',duration:90,arrival_limit_percent:70}),
  holds:holds.map((hold,index)=>owned({id:id(5000+index),table_id:id(100+hold.number),
   starts_at:new Date(hold.start).toISOString(),ends_at:new Date(hold.end).toISOString(),expires_at:new Date(hold.expiry).toISOString(),held_by:id(11)})),
  serviceClosures:[],fusionLinks:state.fusionLinks.map(([a,b])=>owned({table_a:id(100+a),table_b:id(100+b)}))
 };
}

module.exports={service,simulationState,connectedSnapshot,holds,date,clock,at};
