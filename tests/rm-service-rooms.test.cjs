'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const reservationEngine = require('../reservation-engine.js');
const placement = require('../smart-placement-engine.js');
const policy = import('../service-rooms/policy.mjs');
const capacity = import('../service-rooms/capacity.mjs');

const venue = 'restaurant-a', otherVenue = 'restaurant-b';
const day = '2032-11-05', tomorrow = '2032-11-06', yesterday = '2032-11-04';
const minute = 60_000;
const at = (time, date = day) => reservationEngine.parisInstant(date, time);
const manager = {active:true, role:'fb_admin', restaurantId:venue};
const reception = {...manager, role:'reception'};
const owned = record => ({...record, restaurantId:venue});
const foreign = record => ({...record, restaurantId:otherVenue});
const shift = date => owned({day:date, lunch:{enabled:true,start:'12:00',end:'14:30'}, dinner:{enabled:true,start:'19:00',end:'01:30'}});
const state = (roomId, key, value, date = day) => owned({roomId, day:date, key, state:value});
const reservation = (id, tableIds, time, options = {}) => owned({id, tableIds, status:'confirmed',
 startsAt:new Date(at(time)).toISOString(), duration:60, guests:2, ...options});

function fixture() {
 return {
  restaurantId:venue, fresh:true, revision:'7', observedAt:at('12:15'), duration:60, arrivalLimitPercent:70,
  rooms:[owned({id:'salle'}), owned({id:'prestige'}), owned({id:'terrasse'}), owned({id:'annexe',active:false})],
  tables:[owned({id:'t1',number:1,roomId:'salle',capacity:4,capacityMin:2}), owned({id:'t2',number:2,roomId:'salle',capacity:2}),
   owned({id:'t3',number:3,roomId:'salle',capacity:4,active:false}), owned({id:'t4',number:4,roomId:'prestige',capacity:6}),
   owned({id:'t5',number:5,roomId:'prestige',capacity:4}), owned({id:'t6',number:6,roomId:'terrasse',capacity:8}),
   owned({id:'t7',number:7,roomId:'annexe',capacity:10})],
  shifts:[shift(yesterday), shift(day), shift(tomorrow)],
  roomStates:['lunch','dinner'].flatMap(key => [state('prestige',key,'reserve'), state('terrasse',key,'closed')]),
  reservations:[], holds:[], fusionLinks:[owned({leftTableId:'t1',rightTableId:'t2'}), owned({leftTableId:'t4',rightTableId:'t5'})]
 };
}

async function read(snapshot = fixture(), {actor = manager, stamp = at('12:15'), guests = 2} = {}) {
 return (await capacity).calculateServiceRoomCapacity({snapshot, actor, at:stamp, guests}, {reservationEngine, placement});
}

async function change(snapshot, overrides = {}) {
 return (await policy).proposeRoomState({snapshot, actor:manager, day, key:'lunch', roomId:'prestige', state:'open',
  expectedRevision:'7', ...overrides}, reservationEngine);
}

test('déjeuner : le total physique et la capacité ouverte distinguent réserve, fermeture et inactivation', async () => {
 const snapshot = fixture(), before = structuredClone(snapshot);
 const summary = await read(snapshot);
 assert.deepEqual(summary.service, {day, key:'lunch', start:at('12:00'), lastArrival:at('14:30')});
 assert.deepEqual(summary.rooms, [
  {roomId:'salle',state:'open',physicalSeats:6,openSeats:6},
  {roomId:'prestige',state:'reserve',physicalSeats:10,openSeats:0},
  {roomId:'terrasse',state:'closed',physicalSeats:8,openSeats:0},
  {roomId:'annexe',state:'closed',physicalSeats:0,openSeats:0}
 ]);
 assert.equal(summary.physicalSeats,24);
 assert.equal(summary.openSeats,6);
 assert.equal(summary.freeSeats,6);
 assert.equal(summary.sellableSeats,5);
 assert.equal(summary.canPropose,true);
 assert.deepEqual(snapshot,before);
});

test('ouverture explicite de Prestige au dîner sans effet sur le déjeuner ni application automatique', async () => {
 const snapshot = fixture(), before = structuredClone(snapshot);
 const result = await change(snapshot,{key:'dinner'});
 assert.deepEqual(result,{ok:true,change:{restaurantId:venue,day,key:'dinner',roomId:'prestige',previous:'reserve',state:'open',expectedRevision:'7'}});
 assert.deepEqual(snapshot,before);
 snapshot.roomStates = snapshot.roomStates.map(row => row.roomId === 'prestige' && row.key === 'dinner' ? {...row,state:result.change.state} : row);
 const dinner = await read(snapshot,{stamp:at('20:00'),guests:10});
 assert.equal(dinner.service.key,'dinner');
 assert.equal(dinner.openSeats,16);
 assert.equal(dinner.freeSeats,16);
 assert.deepEqual(dinner.groups.map(group => group.numbers),[[4,5]]);
 assert.equal(dinner.canPropose,true);
 assert.equal((await read(snapshot)).openSeats,6);
 assert.deepEqual(await change(snapshot,{key:'dinner'}),{ok:true,change:null});
});

test('dîner après minuit : état de la veille, limite exacte et seuil de l’heure de Paris', async () => {
 const snapshot = fixture();
 snapshot.roomStates.push(state('terrasse','dinner','open',tomorrow),state('prestige','dinner','open',tomorrow));
 snapshot.reservations.push(reservation('apres-minuit',['t2'],'00:25',{
  startsAt:new Date(at('00:25',tomorrow)).toISOString(), guests:2
 }));
 const summary = await read(snapshot,{stamp:at('00:30',tomorrow)});
 assert.deepEqual(summary.service,{day,key:'dinner',start:at('19:00'),lastArrival:at('01:30',tomorrow)});
 assert.equal(summary.openSeats,6);
 assert.equal(summary.freeSeats,4);
 assert.deepEqual(summary.arrivalPressure,{start:at('00:00',tomorrow),end:at('01:00',tomorrow),percent:70,covers:2,limit:5,remaining:3});
 assert.equal((await read(snapshot,{stamp:at('01:30',tomorrow)+59_000})).service.key,'dinner');
 assert.deepEqual(await read(snapshot,{stamp:at('01:31',tomorrow)}),{ok:false,code:'OUTSIDE_SERVICE'});
});

test('jour précédent et horaires propres à l’établissement requis, hors service et service désactivé explicites', async () => {
 const snapshot = fixture();
 assert.deepEqual(await read(snapshot,{stamp:at('17:00')}),{ok:false,code:'OUTSIDE_SERVICE'});
 snapshot.shifts[1].lunch = {enabled:false};
 assert.deepEqual(await read(snapshot),{ok:false,code:'OUTSIDE_SERVICE'});
 assert.deepEqual(await change(snapshot),{ok:false,code:'OUTSIDE_SERVICE'});
 snapshot.shifts = [shift(tomorrow),foreign(shift(day))];
 assert.deepEqual(await read(snapshot,{stamp:at('00:30',tomorrow)}),{ok:false,code:'SCHEDULE_UNAVAILABLE'});
});

test('occupation non libérée, affectations qui chevauchent et blocages actifs retirent les tables une seule fois', async () => {
 const snapshot = fixture();
 snapshot.reservations.push(reservation('installe-veille',['t1'],'19:00',{
  status:'seated', startsAt:new Date(at('19:00',yesterday)).toISOString(), seatedAt:new Date(at('19:05',yesterday)).toISOString()
 }),reservation('confirme-futur',['t2'],'12:45'),reservation('promis-fusion',['t1','t2'],'13:00',{capacityPromised:true}));
 snapshot.holds.push(owned({tableId:'t2',start:at('12:30'),end:at('13:00'),expiry:at('12:20')}));
 assert.equal((await read(snapshot)).freeSeats,0);
 snapshot.reservations[0].status = 'released';
 assert.equal((await read(snapshot)).freeSeats,0);
 snapshot.reservations[2].status = 'cancelled';
 assert.equal((await read(snapshot)).freeSeats,4);
 snapshot.reservations[1].status = 'no_show';
 assert.equal((await read(snapshot)).freeSeats,4);
 snapshot.observedAt = at('12:20');
 assert.equal((await read(snapshot)).freeSeats,6);
});

test('bornes demi-ouvertes pour occupation, attribution et maintien, sans confondre durée et heure de service', async () => {
 const snapshot = fixture();
 snapshot.reservations.push(reservation('sortie',['t1'],'11:15'), reservation('suivante',['t2'],'13:15'));
 snapshot.holds.push(owned({tableId:'t2',start:at('11:30'),end:at('12:15'),expiry:at('12:30')}));
 assert.equal((await read(snapshot)).freeSeats,6);
 const atClosing = await read(snapshot,{stamp:at('14:30')});
 assert.equal(atClosing.arrivalPressure.end,at('14:30')+minute);
});

test('capacité sans table : estimation inconnue à l’heure concernée, même avec attribution indicative', async () => {
 const snapshot = fixture();
 snapshot.reservations.push(reservation('a-repartir',['t4'],'12:20',{capacityRevisable:true}));
 let summary = await read(snapshot);
 assert.equal(summary.code,'ASSIGNMENT_UNRESOLVED');
 assert.equal(summary.freeSeats,null);
 assert.equal(summary.sellableSeats,null);
 assert.equal(summary.canPropose,null);
 assert.equal((await read(snapshot,{stamp:at('13:20')})).freeSeats,6);
 snapshot.reservations[0] = reservation('affectation-incomplete',['t1','autre-table'],'12:20');
 assert.equal((await read(snapshot)).code,'ASSIGNMENT_UNRESOLVED');
 snapshot.reservations[0].startsAt = 'invalid';
 assert.equal((await read(snapshot)).code,'RESERVATION_UNRESOLVED');
});

test('fusion dédupliquée et limitée aux salles ouvertes, avec minimum individuel repris du moteur', async () => {
 const snapshot = fixture();
 snapshot.fusionLinks.push(owned({leftTableId:'t2',rightTableId:'t1'}), owned({leftTableId:'t1',rightTableId:'t4'}));
 const one = await read(snapshot,{guests:1});
 assert.equal(one.freeSeats,6);
 assert.ok(!one.groups.some(group => group.numbers.length === 1 && group.numbers[0] === 1));
 const six = await read(snapshot,{guests:6});
 assert.deepEqual(six.groups.map(group => group.numbers),[[1,2]]);
 assert.equal(six.compatible,true);
 assert.equal(six.canPropose,false);
 assert.equal((await read(snapshot,{guests:7})).compatible,false);
});

test('seuil partagé sans valeur locale de secours, capacité nulle lorsque toutes les salles sont exclues', async () => {
 const snapshot = fixture();
 snapshot.arrivalLimitPercent = null;
 let summary = await read(snapshot);
 assert.equal(summary.freeSeats,6);
 assert.equal(summary.arrivalPressure,null);
 assert.equal(summary.sellableSeats,null);
 assert.equal(summary.canPropose,null);
 snapshot.roomStates.push(state('salle','lunch','closed'));
 summary = await read(snapshot);
 assert.equal(summary.openSeats,0);
 assert.equal(summary.sellableSeats,0);
 assert.equal(summary.canPropose,false);
 snapshot.arrivalLimitPercent = 70;
 assert.equal((await read(snapshot)).arrivalPressure.limit,0);
});

test('calcul de charge aligné sur l’heure du service et l’heure réelle d’installation', async () => {
 const snapshot = fixture();
 snapshot.shifts[1].lunch.start = '12:20';
 snapshot.reservations.push(reservation('installe-avant',['t1'],'12:40',{
  status:'seated',seatedAt:new Date(at('11:58')).toISOString(),guests:4
 }),reservation('attendu',['t2'],'12:45',{guests:2}));
 const summary = await read(snapshot,{stamp:at('12:30')});
 assert.deepEqual(summary.arrivalPressure,{start:at('12:20'),end:at('13:20'),percent:70,covers:2,limit:5,remaining:3});
 assert.equal(summary.freeSeats,0);
});

test('dossiers existants en réserve : aucun changement sur le dossier et aucune capacité Prestige proposée', async () => {
 const snapshot = fixture();
 snapshot.reservations.push(reservation('prestige-promis',['t4'],'12:20',{capacityPromised:true}));
 const before = structuredClone(snapshot);
 const summary = await read(snapshot);
 assert.equal(summary.freeSeats,6);
 assert.equal(summary.arrivalPressure.covers,2);
 assert.equal(summary.sellableSeats,3);
 assert.ok(!summary.groups.some(group => group.roomId === 'prestige'));
 const opened = await change(snapshot);
 assert.equal(opened.change.state,'open');
 assert.deepEqual(snapshot,before);
 snapshot.roomStates[0].state = 'open';
 assert.equal((await read(snapshot)).freeSeats,10,'la table promise reste indisponible après ouverture');
});

test('fermer ou mettre en réserve signale les affectations, les installés et les blocages, sans écriture', async () => {
 const snapshot = fixture();
 snapshot.reservations.push(reservation('a',['t1'],'12:00',{status:'seated'}),
  reservation('b',['t2'],'13:30',{status:'arrived'}),reservation('c',[],'14:00'),reservation('d',['t4'],'13:30'));
 snapshot.holds.push(owned({tableId:'t1',start:at('13:00'),end:at('14:00'),expiry:at('12:30')}));
 const before = structuredClone(snapshot);
 for (const state of ['closed','reserve']) {
  assert.deepEqual(await change(snapshot,{roomId:'salle',state}),{ok:false, code:'ROOM_COMMITMENTS', held:true,
   conflicts:[{id:'a',reason:'occupied'},{id:'b',reason:'assigned'},{id:'c',reason:'assignment-unresolved'}]});
 }
 assert.deepEqual(snapshot,before);
 snapshot.reservations.splice(0,3);
 snapshot.holds.length = 0;
 assert.equal((await change(snapshot,{roomId:'salle',state:'reserve'})).change.state,'reserve');
});

test('Restaurant et Réception lisent les mêmes résultats, écriture réservée au responsable Restaurant', async () => {
 const snapshot = fixture();
 assert.deepEqual(await read(snapshot,{actor:reception}),await read(snapshot));
 assert.deepEqual(await change(snapshot,{actor:reception}),{ok:false,code:'FORBIDDEN'});
 for (const actor of [null,{...manager,active:false},{...manager,role:'server'},{...manager,role:'host'}]) {
  assert.deepEqual(await read(snapshot,{actor}),{ok:false,code:'FORBIDDEN'});
  assert.deepEqual(await change(snapshot,{actor}),{ok:false,code:'FORBIDDEN'});
 }
 assert.deepEqual(await change(snapshot,{expectedRevision:'6'}),{ok:false,code:'STALE'});
 assert.deepEqual(await change(snapshot,{roomId:'annexe'}),{ok:false,code:'ROOM_UNAVAILABLE'});
 assert.deepEqual(await change(snapshot,{state:'temporary'}),{ok:false,code:'INVALID_CHANGE'});
 snapshot.fresh = false;
 assert.deepEqual(await read(snapshot),{ok:false,code:'STALE'});
});

test('isolation : salles, dates, références, réservations, maintiens et fusions étrangers ne se projettent pas', async () => {
 const snapshot = fixture(), reference = await read(snapshot);
 snapshot.rooms.push(foreign({id:'salle'}),foreign({id:'salle-b'}));
 snapshot.tables.push(foreign({id:'t1',number:1,roomId:'salle',capacity:100}),foreign({id:'t-b',number:42,roomId:'salle-b',capacity:100}));
 snapshot.roomStates.push(foreign(state('prestige','lunch','open')));
 snapshot.shifts.push(foreign({...shift(day),lunch:{enabled:false}}));
 snapshot.reservations.push(foreign(reservation('etranger',['t1'],'12:30')), foreign(reservation('etranger-sans-table',[],'12:30')));
 snapshot.holds.push(foreign({tableId:'t2',start:at('12:00'),end:at('13:00'),expiry:at('12:45')}));
 snapshot.fusionLinks.push(foreign({leftTableId:'t1',rightTableId:'t2'}),owned({leftTableId:'t1',rightTableId:'t-b'}));
 assert.deepEqual(await read(snapshot),reference);
 snapshot.fusionLinks.shift();
 assert.equal((await read(snapshot,{guests:6})).compatible,false);
 assert.deepEqual(await change(snapshot,{roomId:'salle-b'}),{ok:false,code:'ROOM_UNAVAILABLE'});
 const actor = {...manager,restaurantId:otherVenue};
 assert.deepEqual(await read(snapshot,{actor}),{ok:false,code:'SCOPE_MISMATCH'});
 assert.deepEqual(await change(snapshot,{actor}),{ok:false,code:'SCOPE_MISMATCH'});
 snapshot.reservations.push({id:'sans-etablissement'});
 assert.deepEqual(await read(snapshot),{ok:false,code:'INVALID_DATA'});
});

test('les doubles numéros dans le même établissement et les états ambigus ferment le calcul', async () => {
 const numbers = fixture();
 numbers.tables.push(owned({id:'t1bis',number:1,roomId:'prestige',capacity:2}));
 assert.deepEqual(await read(numbers),{ok:false,code:'INVALID_DATA'});
 const states = fixture();
 states.roomStates.push(state('prestige','lunch','open'));
 assert.deepEqual(await read(states),{ok:false,code:'INVALID_DATA'});
});
