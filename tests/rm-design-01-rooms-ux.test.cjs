'use strict';
// RM-DESIGN-01-ROOMS-UX — Gestion → Salles model, confirmations and arrival basis raccord. Fictitious data only.
const assert = require('node:assert/strict');
const {test} = require('node:test');
const reservationEngine = require('../reservation-engine.js');
const placement = require('../smart-placement-engine.js');
const model = import('../ui/service-rooms/rooms-board-model.mjs');
const board = import('../ui/service-rooms/rooms-board.mjs');
const basis = import('../ui/service-rooms/arrival-basis.mjs');
const capacity = import('../service-rooms/capacity.mjs');

const A = '38400000-0000-4000-8000-0000000000a1', B = '38400000-0000-4000-8000-0000000000b2', X = '38400000-0000-4000-8000-0000000000f9';
const plan = () => ({rooms:[{id:'main',name:'Salle à configurer'},{id:'r2',name:'Prestige'},{id:'r3',name:'Terrasse'}],
 tables:[{id:1,roomId:'main',capacity:4},{id:2,roomId:'main',capacity:2},{id:3,roomId:'r2',capacity:6},{id:4,roomId:'r2',capacity:4,active:false}]});
const ids = new Map([['main',A],['r2',B]]);
const ready = (rooms, physical = 12, open = 6) => ({status:'ready', day:'2026-12-30', key:'dinner', notice:'',
 data:{revision:'3', capacity:{physicalSeats:physical, openSeats:open}, rooms}});
const all = {changeState:true, rename:true, remove:true, online:true};

test('cards: name, active tables and real seats, server state; totals only from the server', async () => {
 const {roomsBoardModel, roomMeta} = await model;
 const m = roomsBoardModel({plan:plan(), roomIds:ids, view:ready([{id:A,state:'open',active:true},{id:B,state:'reserve',active:true}]), rights:all});
 assert.deepEqual(m.totals, {physical:12, open:6});
 const [main, prestige, terrasse] = m.cards;
 assert.equal(main.name, 'Salle principale');
 assert.equal(roomMeta(main), '2 tables · 6 places');
 assert.equal(roomMeta(prestige), '1 table · 6 places', 'inactive table excluded');
 assert.equal(roomMeta(terrasse), '0 table · 0 place', 'French singular for zero');
 assert.equal(prestige.state, 'reserve');
 assert.equal(terrasse.state, 'unknown', 'no server UUID → never invented');
 assert.equal(terrasse.canChange, false);
 assert.equal(main.canChange && prestige.canChange, true);
});

test('zero and unknown capacity stay explicit; loading/offline/forbidden keep no totals', async () => {
 const {roomsBoardModel} = await model;
 const closed = roomsBoardModel({plan:plan(), roomIds:ids, view:ready([{id:A,state:'closed',active:true},{id:B,state:'closed',active:true}], 12, 0), rights:all});
 assert.deepEqual(closed.totals, {physical:12, open:0});
 for (const status of ['loading','offline','forbidden','unavailable','error','idle']) {
  const m = roomsBoardModel({plan:plan(), roomIds:ids, view:{status, day:'2026-12-30', key:'dinner', data:null, notice:''}, rights:all});
  assert.equal(m.totals, null, status);
  assert.ok(m.cards.every(card => !card.canChange && card.state === (status === 'loading' ? 'pending' : 'unknown')), status);
 }
});

test('rights: rename/delete only when granted and online; delete blocked for main room or rooms with tables', async () => {
 const {roomsBoardModel} = await model;
 const view = ready([{id:A,state:'open',active:true},{id:B,state:'open',active:true}]);
 const m = roomsBoardModel({plan:plan(), roomIds:ids, view, rights:all});
 assert.equal(m.cards[0].canDelete, false); assert.match(m.cards[0].deleteBlocked, /principale/);
 assert.equal(m.cards[1].canDelete, false); assert.match(m.cards[1].deleteBlocked, /tables/);
 assert.equal(m.cards[2].canDelete, true);
 for (const rights of [{}, {...all, online:false}, {...all, rename:false, remove:false}]) {
  const r = roomsBoardModel({plan:plan(), roomIds:ids, view, rights});
  assert.ok(r.cards.every(card => !card.canDelete && (rights.rename && rights.online ? card.canRename : !card.canRename)));
 }
 assert.ok(roomsBoardModel({plan:plan(), roomIds:ids, view, rights:{...all, changeState:false}}).cards.every(card => !card.canChange));
 const saving = roomsBoardModel({plan:plan(), roomIds:ids, view:{...view, status:'saving'}, rights:all});
 assert.ok(saving.cards.every(card => !card.canChange && !card.canRename && !card.canDelete), 'single write at a time');
});

test('isolation: server room absent from the venue catalog is shown unnamed and inert; inactive room not changeable', async () => {
 const {roomsBoardModel} = await model;
 const m = roomsBoardModel({plan:plan(), roomIds:ids, view:ready([{id:A,state:'open',active:true},{id:B,state:'closed',active:false},{id:X,state:'open',active:true}]), rights:all});
 const foreign = m.cards.find(card => card.uuid === X);
 assert.equal(foreign.name, 'Salle non identifiée');
 assert.equal(foreign.canChange || foreign.canRename || foreign.canDelete, false);
 assert.equal(m.cards[1].canChange, false);
 assert.equal(roomsBoardModel({plan:null, roomIds:new Map(), view:ready([]), rights:all}).cards.length, 0);
 // Raccord: a deactivated (deleted) server room missing from the catalog is not shown as « Salle non identifiée ».
 const Y = '38400000-0000-4000-8000-0000000000d4';
 const gone = roomsBoardModel({plan:plan(), roomIds:ids, view:ready([{id:A,state:'open',active:true},{id:Y,state:'closed',active:false}]), rights:all});
 assert.equal(gone.cards.some(card => card.uuid === Y), false);
});

test('sensitive confirmations: reserve and close confirmed with date/service, reopening is not', async () => {
 const {confirmationFor} = await board;
 const reserve = confirmationFor('Prestige', 'reserve', '2026-12-30', 'dinner');
 assert.match(reserve.message, /« Prestige » en réserve pour le dîner du 30\/12\/2026/);
 assert.match(reserve.message, /engag|maintiens/);
 const close = confirmationFor('Prestige', 'closed', '2026-12-30', 'lunch');
 assert.equal(close.danger, true); assert.match(close.message, /déjeuner du 30\/12\/2026/); assert.match(close.message, /refuse/);
 assert.equal(confirmationFor('Prestige', 'open', '2026-12-30', 'dinner'), null);
});

test('arrival limit on open capacity: 100 physical / 60 open / 70 % → 42; zero → 0; unknown → null', async () => {
 const {arrivalLimit} = await basis;
 assert.equal(arrivalLimit({status:'ready', openSeats:60, physicalSeats:100}, 70), 42);
 assert.equal(arrivalLimit({status:'ready', openSeats:0, physicalSeats:100}, 70), 0, 'no Math.max(1, …)');
 assert.equal(arrivalLimit({status:'ready', openSeats:7}, 70), 5, 'rounded up');
 assert.equal(arrivalLimit({status:'unknown'}, 70), null);
 for (const p of [null, 35, 72, 95]) assert.equal(arrivalLimit({status:'ready', openSeats:60}, p), null);
});

test('arrival limit matches the read-only capacity.mjs engine for the same open seats', async () => {
 const {arrivalLimit} = await basis, {calculateServiceRoomCapacity} = await capacity;
 const venue = 'restaurant-a', day = '2032-11-05', at = t => reservationEngine.parisInstant(day, t), own = r => ({...r, restaurantId:venue});
 const shift = date => own({day:date, lunch:{enabled:true,start:'12:00',end:'14:30'}, dinner:{enabled:true,start:'19:00',end:'01:30'}});
 for (const states of [[], ['prestige'], ['prestige','salle']]) {
  const snapshot = {restaurantId:venue, fresh:true, revision:'7', observedAt:at('12:15'), duration:60, arrivalLimitPercent:70,
   rooms:[own({id:'salle'}), own({id:'prestige'})],
   tables:[own({id:'t1',number:1,roomId:'salle',capacity:4}), own({id:'t2',number:2,roomId:'salle',capacity:3}), own({id:'t4',number:4,roomId:'prestige',capacity:6})],
   shifts:['2032-11-04', day, '2032-11-06'].map(shift), roomStates:states.map(roomId => own({roomId, day, key:'lunch', state:'closed'})),
   reservations:[], holds:[], fusionLinks:[]};
  const summary = calculateServiceRoomCapacity({snapshot, actor:{active:true, role:'fb_admin', restaurantId:venue}, at:at('12:15'), guests:2}, {reservationEngine, placement});
  assert.equal(summary.ok, true);
  assert.equal(arrivalLimit({status:'ready', openSeats:summary.openSeats}, 70), summary.arrivalPressure.limit, String(states));
 }
});

test('arrival basis reader: exact date/service server value, unknown on error/offline/role change, late answers discarded', async () => {
 const {createArrivalBasisReader} = await basis;
 let allowed = true, online = true, scope = 'venue-a', revision = 'r1', release;
 const calls = [];
 const reader = createArrivalBasisReader({authorized:() => allowed, online:() => online, scope:() => scope, revision:() => revision,
  rpc:async (name, args) => { calls.push([name, args]); if (args.p_key === 'lunch') return {error:{code:'PGRST202'}};
   if (args.p_day === '2026-12-31') return new Promise(r => { release = r; });
   return {data:{revision:'9', capacity:{physical_seats:100, open_seats:60}, rooms:[]}}; }});
 const dinner = await reader.load('2026-12-30', 'dinner');
 assert.deepEqual([dinner.status, dinner.openSeats, dinner.physicalSeats], ['ready', 60, 100]);
 assert.deepEqual(calls[0], ['rm384_room_states_v1', {p_day:'2026-12-30', p_key:'dinner'}]);
 assert.equal(reader.peek('2026-12-30', 'dinner').openSeats, 60);
 assert.equal((await reader.load('2026-12-30', 'lunch')).status, 'unknown');
 assert.equal((await reader.load('2026-02-31x', 'dinner')).status, 'unknown');
 revision = 'r2';
 assert.equal(reader.peek('2026-12-30', 'dinner').status, 'unknown', 'new service revision invalidates');
 const late = reader.load('2026-12-31', 'dinner'); await Promise.resolve(); scope = 'venue-b';
 release({data:{revision:'1', capacity:{physical_seats:10, open_seats:10}, rooms:[]}});
 assert.equal((await late).status, 'unknown', 'venue changed during request');
 scope = 'venue-a'; await reader.load('2026-12-30', 'dinner');
 online = false; assert.equal(reader.peek('2026-12-30', 'dinner').status, 'unknown');
 online = true; allowed = false; assert.equal(reader.peek('2026-12-30', 'dinner').status, 'unknown');
 const before = calls.length; assert.equal((await reader.load('2026-12-30', 'dinner')).status, 'unknown'); assert.equal(calls.length, before, 'no RPC without role');
 for (const bad of [{data:{revision:'1', capacity:{physical_seats:10, open_seats:11}, rooms:[]}}, {data:null}, null]) {
  allowed = true; reader.clear();
  const r = createArrivalBasisReader({authorized:() => true, scope:() => 's', revision:() => 'r', rpc:async () => bad});
  assert.equal((await r.load('2026-12-30', 'dinner')).status, 'unknown');
 }
});

test('host gate: disabled or non-manager host never mounts nor calls RPC', async () => {
 const {connectRoomsBoardHost} = await import('../ui/service-rooms/room-manager-host.mjs');
 assert.equal(await connectRoomsBoardHost({source:{}, root:{}, rpc:() => assert.fail('rpc'), identity:{}, enabled:false}), null);
 assert.equal(await connectRoomsBoardHost({source:{}, root:null, rpc:() => assert.fail('rpc'), identity:{}, enabled:true}), null);
});

test('arrival basis clear(): an answer started before clear never repopulates the cache nor drops the new in-flight request', async () => {
 const {createArrivalBasisReader} = await basis;
 const releases = [], calls = [], changes = [];
 const reader = createArrivalBasisReader({authorized:() => true, scope:() => 'venue-a', revision:() => 'r1', onChange:b => changes.push(b.status),
  rpc:async (name, args) => { calls.push(args); return new Promise(r => releases.push(r)); }});
 const old = reader.load('2026-12-30', 'dinner');
 assert.equal(reader.generation, 0);
 reader.clear();                                   // same revision, e.g. snapshot event between two posts
 assert.equal(reader.generation, 1);
 const fresh = reader.load('2026-12-30', 'dinner'); // new generation → new in-flight request
 assert.equal(calls.length, 2, 'clear() releases the old pending identity');
 assert.equal(reader.load('2026-12-30', 'dinner'), fresh, 'concurrent callers share the new request');
 releases[0]({data:{revision:'1', capacity:{physical_seats:100, open_seats:100}, rooms:[]}});
 assert.equal((await old).status, 'unknown', 'obsolete answer discarded');
 assert.equal(reader.peek('2026-12-30', 'dinner').status, 'unknown', 'cache not repopulated by the obsolete answer');
 assert.equal(reader.load('2026-12-30', 'dinner'), fresh, 'the obsolete finally did not delete the new in-flight request');
 assert.equal(calls.length, 2);
 releases[1]({data:{revision:'2', capacity:{physical_seats:100, open_seats:0}, rooms:[]}});
 const value = await fresh;
 assert.deepEqual([value.status, value.openSeats], ['ready', 0], 'zero real open seats stays zero');
 assert.equal(reader.peek('2026-12-30', 'dinner').openSeats, 0);
 assert.deepEqual(changes, ['ready'], 'only the current generation repaints');
});

test('arrival basis reload after clear and sign-out (stop): no cache, no RPC, late answers inert', async () => {
 const {createArrivalBasisReader, arrivalLimit} = await basis;
 let release; const calls = [];
 const reader = createArrivalBasisReader({authorized:() => true, scope:() => 'venue-a', revision:() => 'r1',
  rpc:async (name, args) => { calls.push(args); if (calls.length === 2) return new Promise(r => { release = r; }); return {data:{revision:'1', capacity:{physical_seats:80, open_seats:50}, rooms:[]}}; }});
 assert.equal((await reader.load('2026-12-30', 'dinner')).openSeats, 50);
 reader.clear();
 assert.equal(reader.peek('2026-12-30', 'dinner').status, 'unknown', 'clear empties the cache');
 const pending = reader.load('2026-12-30', 'dinner');
 reader.stop();                                     // sign-out while a request is in flight
 release({data:{revision:'2', capacity:{physical_seats:80, open_seats:80}, rooms:[]}});
 assert.equal((await pending).status, 'unknown');
 assert.equal(reader.peek('2026-12-30', 'dinner').status, 'unknown');
 const before = calls.length;
 assert.equal((await reader.load('2026-12-30', 'dinner')).status, 'unknown');
 assert.equal(reader.request('2026-12-30', 'dinner').status, 'unknown');
 assert.equal(calls.length, before, 'no RPC after sign-out');
 assert.equal(arrivalLimit(reader.peek('2026-12-30', 'dinner'), 70), null, 'unknown is never an available limit');
});

test('arrival basis Reception: aggregated slot capacity only, never the manager room RPC', async () => {
 const {createArrivalBasisReader} = await basis;
 const calls = [], observed = new Date('2026-12-30T18:00:00Z').toISOString();
 let row = {start:'2026-12-30T18:00:00.000Z', status:'known', openSeats:42, freeSeats:30, observedAt:observed};
 const reader = createArrivalBasisReader({mode:'reception', authorized:() => true, scope:() => 'venue-a', revision:() => 'r1',
  now:() => Date.parse(observed), instant:(day, key, time) => day === '2026-12-30' && key === 'dinner' ? '2026-12-30T18:00:00.000Z' : null,
  rpc:async (name, args) => { calls.push([name, args]); return {data:[row]}; }});
 const value = await reader.load('2026-12-30', 'dinner', '19:00');
 assert.deepEqual([value.status, value.openSeats, value.source], ['ready', 42, 'reception']);
 assert.deepEqual(calls, [['rm384_reception_slot_capacity_v1', {p_starts:['2026-12-30T18:00:00.000Z']}]]);
 assert.ok(calls.every(([name]) => name !== 'rm384_room_states_v1'));
 for (const bad of [{...row, status:'unknown'}, {...row, freeSeats:50}, {...row, openSeats:null}, {...row, start:'2026-12-30T19:00:00.000Z'}]) {
  row = bad; reader.clear();
  assert.equal((await reader.load('2026-12-30', 'dinner', '19:00')).status, 'unknown', JSON.stringify(bad));
 }
 row = {start:'2026-12-30T18:00:00.000Z', status:'known', openSeats:0, freeSeats:0, observedAt:observed}; reader.clear();
 assert.equal((await reader.load('2026-12-30', 'dinner')).openSeats, 0, 'zero stays zero');
 assert.equal((await reader.load('2026-12-31', 'dinner')).status, 'unknown', 'no instant → unknown, no call');
 assert.throws(() => createArrivalBasisReader({mode:'reception', authorized:() => true, scope:() => 's', revision:() => 'r', rpc:async () => ({})}), /instant/);
});

test('arrival basis request(): repaint after a refused answer does not loop on the RPC; clear() allows a new try', async () => {
 const {createArrivalBasisReader} = await basis;
 let t = 1000, calls = 0, changes = 0;
 const reader = createArrivalBasisReader({authorized:() => true, scope:() => 's', revision:() => 'r', now:() => t, onChange:() => { changes += 1; },
  rpc:async () => { calls += 1; return {error:{code:'42501'}}; }});
 assert.equal(reader.request('2026-12-30', 'dinner').status, 'unknown');
 await new Promise(r => setTimeout(r, 0));
 assert.equal(calls, 1); assert.equal(changes, 1);
 for (let i = 0; i < 5; i++) reader.request('2026-12-30', 'dinner');
 await new Promise(r => setTimeout(r, 0));
 assert.equal(calls, 1, 'no RPC loop while unknown');
 t += 15_000; reader.request('2026-12-30', 'dinner'); await new Promise(r => setTimeout(r, 0));
 assert.equal(calls, 2, 'retried after the delay');
 reader.clear(); reader.request('2026-12-30', 'dinner'); await new Promise(r => setTimeout(r, 0));
 assert.equal(calls, 3, 'clear() lets the next repaint ask again');
});
