'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../booking-availability.js');

const view = import('../ui/reception/reservations-view.mjs');
const flowModule = import('../ui/reception/booking-flow.mjs');
const notes = import('../ui/reception/notifications.mjs');
const adapterModule = import('../ui/reception/engine-adapter.mjs');

const rows = [
  { id: 'r1', type: 'hotel', client: 'Élodie Martin', hotelRoom: '214', date: '2032-11-08', time: '20:00', guests: 2, status: 'confirmed', tables: [42], rank: 'A' },
  { id: 'r2', type: 'hotel', client: 'Paul Fictif', hotelRoom: '305', date: '2032-11-08', time: '12:30', guests: 3, status: 'reserved', timeChangedByRestaurant: true },
  { id: 'r3', type: 'hotel', client: 'Anne Test', hotelRoom: '101', date: '2032-11-09', time: '19:15', guests: 4, status: 'seated' },
  { id: 'r4', type: 'external', client: 'Externe', date: '2032-11-08', time: '20:00', guests: 2, status: 'reserved' },
  { id: 'r5', type: 'hotel', client: 'Annulé', hotelRoom: '120', date: '2032-11-08', time: '21:00', guests: 2, status: 'cancelled' },
  { id: 'r6', type: 'hotel', date: '2032-11-08', time: '25:00', status: 'reserved' },
];

test('follow-up groups hotel reservations by day and service without any table data', async () => {
  const { receptionReservationsView } = await view;
  const today = receptionReservationsView(rows, { filter: 'today', today: '2032-11-08' });
  assert.equal(today.count, 3);
  assert.deepEqual(today.groups.map(g => g.service), ['Midi', 'Soir']);
  const [lunch, dinner] = today.groups;
  assert.equal(lunch.items[0].statusLabel, 'Heure modifiée par le restaurant');
  assert.deepEqual(dinner.items.map(i => i.id), ['r1', 'r5']);
  assert.equal(dinner.items[1].canEdit, false);
  assert.doesNotMatch(JSON.stringify(today), /tables|rank|"42"|Externe/);
  assert.equal(receptionReservationsView(rows, { filter: 'tomorrow', today: '2032-11-08' }).groups[0].items[0].statusLabel, 'Arrivée au restaurant');
  assert.equal(receptionReservationsView(rows, { filter: 'tomorrow', today: '2032-11-08' }).groups[0].items[0].canEdit, false);
  assert.equal(receptionReservationsView(rows, { filter: 'upcoming', today: '2032-11-09' }).count, 1);
});

test('follow-up search matches names without accents and room numbers', async () => {
  const { receptionReservationsView } = await view;
  assert.equal(receptionReservationsView(rows, { filter: 'all', query: 'elodie', today: '2032-11-08' }).count, 1);
  assert.equal(receptionReservationsView(rows, { filter: 'all', query: '305', today: '2032-11-08' }).groups[0].items[0].id, 'r2');
  assert.throws(() => receptionReservationsView(rows, { today: 'demain' }));
});

test('booking request validates guest fields and never forwards tables', async () => {
  const { receptionBookingRequest } = await flowModule;
  assert.deepEqual(Object.keys(receptionBookingRequest({}).errors).sort(), ['date', 'guests', 'room', 'time']);
  assert.ok(receptionBookingRequest({ room: '1', guests: 13, date: '2032-11-08', time: '20:00' }).ok);
  assert.match(receptionBookingRequest({ room: '1', guests: 51, date: '2032-11-08', time: '20:00' }).errors.guests, /groupe/);
  assert.ok(receptionBookingRequest({ room: '1', guests: 2, date: '2032-02-31', time: '20:00' }).errors.date);
  const ok = receptionBookingRequest({ name: ' Léa ', room: '214', guests: '2', date: '2032-11-08', time: '20:00', tables: [3], rank: 'B' });
  assert.deepEqual(ok.request, { name: 'Léa', room: '214', guests: 2, date: '2032-11-08', time: '20:00', notes: '' });
});

function fakeAdapter(script) {
  const calls = [];
  return {
    calls,
    online: () => script.online !== false,
    async check(request, { signal }) { calls.push(['check', request]); return script.check(request, signal); },
    async confirm(request) { calls.push(['confirm', request]); return script.confirm(request); },
  };
}

test('flow: unavailable slot proposes alternatives, choosing keeps input, confirm re-checks', async () => {
  const { createReceptionBookingFlow } = await flowModule;
  let taken = new Set(['2032-11-08T20:00']);
  const adapter = fakeAdapter({
    check: r => taken.has(r.date + 'T' + r.time)
      ? { verdict: { state: 'fully_booked' }, alternatives: [{ date: r.date, time: '20:30', table: 'Table 9' }] }
      : { verdict: { state: 'available' }, alternatives: [] },
    confirm: r => taken.has(r.date + 'T' + r.time)
      ? { ok: false, verdict: { state: 'fully_booked' }, alternatives: [{ date: r.date, time: '21:00' }] }
      : { ok: true, reservation: { id: 'new-1' } },
  });
  const flow = createReceptionBookingFlow({ adapter });
  let s = await flow.update({ name: 'Léa', room: '214', guests: 2, date: '2032-11-08', time: '20:00' });
  assert.equal(s.phase, 'unavailable');
  assert.deepEqual(s.view.alternatives, [{ date: '2032-11-08', time: '20:30' }]);
  assert.equal((await flow.choose({ date: '2032-11-08', time: '23:00' })).phase, 'unavailable', 'Unverified slot is ignored');
  s = await flow.choose({ date: '2032-11-08', time: '20:30' });
  assert.equal(s.phase, 'ready');
  assert.equal(s.input.room, '214');
  taken.add('2032-11-08T20:30');
  s = await flow.confirm();
  assert.equal(s.phase, 'unavailable', 'Taken from another device at confirmation');
  assert.deepEqual(s.view.alternatives, [{ date: '2032-11-08', time: '21:00' }]);
  s = await flow.choose({ date: '2032-11-08', time: '21:00' });
  s = await flow.confirm();
  assert.equal(s.phase, 'confirmed');
  assert.equal(s.reservation.id, 'new-1');
  for (const [, request] of adapter.calls) assert.deepEqual(Object.keys(request).sort(), ['date', 'guests', 'name', 'notes', 'room', 'time']);
});

test('flow: room conflict, offline, late answers and server refusal', async () => {
  const { createReceptionBookingFlow } = await flowModule;
  const pending = [];
  const script = { check: () => new Promise(resolve => pending.push(resolve)), confirm: () => { throw { code: '42501' }; } };
  const flow = createReceptionBookingFlow({ adapter: fakeAdapter(script) });
  const first = flow.update({ room: '214', guests: 2, date: '2032-11-08', time: '20:00' });
  const second = flow.update({ time: '20:15' });
  pending[1]({ verdict: { state: 'room_conflict' }, alternatives: [{ date: '2032-11-08', time: '21:00' }] });
  assert.equal((await second).phase, 'unavailable');
  pending[0]({ verdict: { state: 'available' } });
  await first;
  assert.equal(flow.state.view.state, 'room_conflict', 'A late answer for an older input is ignored');
  assert.match(flow.state.view.message, /chambre/);

  script.check = () => ({ verdict: { state: 'available' } });
  assert.equal((await flow.update({ time: '19:00' })).phase, 'ready');
  script.online = false;
  const offline = await flow.confirm();
  assert.equal(offline.phase, 'offline', 'No write is queued offline');
  script.online = true;
  await flow.update({ time: '19:00' });
  const denied = await flow.confirm();
  assert.equal(denied.phase, 'denied');
  assert.match(denied.message, /refusée par le serveur/);
});

test('engine adapter reuses the existing verdicts and never returns past or table data', async () => {
  const { createEngineReceptionAdapter } = await adapterModule;
  const free = new Set(['19:30', '21:00', '21:30']);
  const evaluateSlot = (request, date, time) => engine.evaluate({
    choices: [{ value: 'secret', label: 'Table 7' }],
    assess: () => ({ valid: free.has(time) }),
  });
  const adapter = createEngineReceptionAdapter({
    availability: engine, evaluateSlot, today: () => '2032-11-08', now: () => '19:45',
    confirmReservation: async () => ({ ok: false }),
  });
  const result = await adapter.check({ date: '2032-11-08', time: '20:30', guests: 2 });
  assert.equal(result.verdict.state, 'fully_booked');
  assert.deepEqual(result.alternatives, [{ date: '2032-11-08', time: '21:00' }, { date: '2032-11-08', time: '21:30' }]);
  assert.doesNotMatch(JSON.stringify(result), /Table|secret/);
  const refused = await adapter.confirm({ date: '2032-11-08', time: '21:00', guests: 2 });
  assert.equal(refused.ok, false);
  assert.equal(refused.verdict.state, 'fully_booked');
  assert.throws(() => createEngineReceptionAdapter({ availability: {} }));
});

test('notifications keep only the five essential kinds, unread first, no table data', async () => {
  const { receptionNotifications } = await notes;
  const now = Date.parse('2032-11-08T18:00:00Z');
  const { items, unread } = receptionNotifications([
    { id: 'n1', kind: 'created', createdAt: '2032-11-08T10:00:00Z', readAt: '2032-11-08T10:05:00Z', reservation: { hotelRoom: '214', guests: 2, date: '2032-11-08', time: '20:00' } },
    { id: 'n2', kind: 'time_changed', createdAt: '2032-11-08T17:00:00Z', reservation: { hotelRoom: '305', guests: 3, date: '2032-11-08', time: '13:00', previousTime: '12:30', tables: [4] } },
    { id: 'n3', kind: 'table_moved', createdAt: '2032-11-08T17:30:00Z', reservation: { tables: [4] } },
    { id: 'n4', kind: 'rush', createdAt: '2032-11-08T17:30:00Z' },
    { id: 'n5', kind: 'cancelled', createdAt: '2032-10-01T17:30:00Z' },
    { id: 'n6', kind: 'service_full', createdAt: '2032-11-08T16:00:00Z', date: '2032-11-08', service: 'Soir' },
    { id: 'n7', kind: 'arrived', createdAt: '2032-11-08T17:10:00Z', reservation: { client: 'Anne Test', guests: 4 } },
  ], { now });
  assert.deepEqual(items.map(i => i.id), ['n7', 'n2', 'n6', 'n1']);
  assert.equal(unread, 3);
  assert.equal(items[1].body, 'Chambre 305 · 3 couverts · 12:30 → 08/11 13:00.');
  assert.doesNotMatch(JSON.stringify(items), /[Tt]able|rang|fusion|Live Floor|Coup de feu/);
});
