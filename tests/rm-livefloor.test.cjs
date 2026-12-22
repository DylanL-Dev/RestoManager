'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const engine = require('../reservation-engine.js');
const read = import('../rm-livefloor-data.mjs');

function source(overrides = {}) {
 return {
  RestoNotificationContext:{role:'fb_admin', restaurantId:'venue-a', userId:'user-a'},
  RestoLiveFloorSnapshotScope:'["venue-a","user-a"]',
  RestoSharedDataLoaded:true, RestoExpressSnapshotRestaurantId:'venue-a', RestoSyncState:'readonly',
  RestoServiceRevision:'3', navigator:{onLine:true}, location:{hostname:'localhost'},
  document:{querySelector:()=>({content:'dev'})},
  RestoSharedRoomIds:new Map([['main','room-a']]),
  RestoSharedReservations:[{id:'booking-a',tableIds:['table-id-a'],tables:[4]}], ...overrides
 };
}

test('Live Floor autorise Restaurant et Réception sur DEV, avec gestion réservée au Restaurant', async () => {
 const {liveFloorScope,canManageLiveFloor,readFloorSnapshot} = await read;
 assert.equal(liveFloorScope(source()),'["venue-a","user-a"]');
 const reception=source({RestoReception:true,RestoNotificationContext:{role:'reception',restaurantId:'venue-a',userId:'user-a'}});
 assert.equal(liveFloorScope(reception),'["venue-a","user-a"]');
 assert.equal(canManageLiveFloor(reception),false);
 assert.equal(canManageLiveFloor(source()),true);
 const rejected = [
  source({RestoNotificationContext:null}), source({RestoReception:true}),
  source({RestoNotificationContext:{role:'unknown',restaurantId:'venue-a',userId:'user-a'}}),
  source({RestoNotificationContext:{role:'fb_admin',restaurantId:'venue-a'}}),
  source({location:{hostname:'resto.github.io'}}), source({document:{querySelector:()=>({content:'main'})}})
 ];
 for (const candidate of rejected) {
  assert.equal(liveFloorScope(candidate),null);
  assert.equal(readFloorSnapshot(candidate, {tables:[],rooms:[]}),null);
 }
});

test('Les UUID survivent à la renumérotation et la révision reste liée au compte', async () => {
 const {readFloorSnapshot} = await read;
 const plan = {rooms:[{id:'main',name:'Salle'}],tables:[{id:'table-id-a',number:9,roomId:'main'}]};
 const snapshot = readFloorSnapshot(source(),plan);
 assert.deepEqual(snapshot.reservations[0].tables,[9]);
 assert.equal(snapshot.tables[0].id,'table-id-a');
 assert.equal(snapshot.tables[0].roomId,'room-a');
 assert.equal(snapshot.fresh,true);
 assert.equal(readFloorSnapshot(source({navigator:{onLine:false}}),plan).fresh,false);
 assert.equal(readFloorSnapshot(source({RestoExpressSnapshotRestaurantId:'venue-b'}),plan),null);
 assert.equal(readFloorSnapshot(source({RestoLiveFloorSnapshotScope:'["venue-a","user-b"]'}),plan),null);
});

test('La fenêtre traverse minuit et préserve le statut Arrivé et les installés de la veille', async () => {
 const {serviceFrame,floorReservations} = await read;
 const frame = serviceFrame(engine, Date.parse('2032-11-08T23:15:00Z'),
  ()=>({dinner:{enabled:true,start:'19:00',end:'01:00'}}));
 assert.deepEqual([frame.day,frame.key,frame.now,frame.e],['2032-11-08','dinner',1455,1500]);
 const rows = floorReservations([
  {id:'seated',status:'seated',tables:[9],date:'2032-11-07',time:'19:00',seatedAt:'2032-11-07T18:05:00Z'},
  {id:'assigned',status:'arrived',tables:[4],date:'2032-11-09',time:'00:08',duration:45,notes:'vip'},
  {id:'unassigned',status:'arrived',tables:[],date:'2032-11-09',time:'00:09',guestMentions:{v:1,vip:true,regular:false,occasion:null}},
  {id:'terminal',status:'released',tables:[9],date:'2032-11-08',time:'20:00'}
 ],frame,engine,60);
 assert.deepEqual(rows.map(row=>[row.rid,row.status,row.present,row.mentions.vip,row.dur]), [
  ['seated','seated',false,false,60], ['assigned','booked',true,false,45], ['unassigned','waiting',true,true,60]
 ]);
 assert.ok(rows[0].seatedAt<0);
});

test('Les deux occurrences automnales restent distinctes et une heure inexistante est exclue', async () => {
 const {serviceFrame,floorReservations} = await read;
 const frame = serviceFrame(engine,Date.parse('2026-10-25T01:35Z'),
  ()=>({dinner:{enabled:true,start:'00:00',end:'04:00'}}));
 const base = {status:'confirmed',date:'2026-10-25',time:'02:30',tables:[1]};
 const [a,b] = floorReservations([
  {...base,id:'a',startsAt:'2026-10-25T00:30Z'},
  {...base,id:'b',startsAt:'2026-10-25T01:30Z'}
 ],frame,engine,60);
 assert.equal(b.time-a.time,60);
 const spring = serviceFrame(engine,Date.parse('2026-03-29T01:30Z'),
  ()=>({dinner:{enabled:true,start:'00:00',end:'04:00'}}));
 assert.deepEqual(floorReservations([{...base,date:'2026-03-29'}],spring,engine,60),[]);
});

test('Un aperçu refuse les déplacements des clients installés, arrivés ou inconnus', async () => {
 const {safeFloorPlan} = await read;
 const plan = {ok:true,changes:[{id:'conflict'}]};
 for (const row of [{status:'seated'},{status:'arrived'},{status:'booked',present:true},null]) {
  assert.equal(safeFloorPlan(plan,row?[{id:'conflict',...row}]:[]),false);
 }
 assert.equal(safeFloorPlan(plan,[{id:'conflict',status:'confirmed'}]),true);
 assert.equal(safeFloorPlan({ok:false,changes:[]},[]),false);
});
