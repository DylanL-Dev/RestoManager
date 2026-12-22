'use strict';
// RM-RECEPTION-370-SERVER — raccord client des RPC Réception (sans réseau, RPC simulées).
const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../booking-availability.js');
const { parisInstant } = require('../reservation-engine.js');

const gatewayModule = import('../ui/reception/server-gateway.mjs');
const flowModule = import('../ui/reception/booking-flow.mjs');

function fakeRpc(handlers) {
  const calls = [];
  const rpc = async (name, args) => {
    calls.push([name, args]);
    const handler = handlers[name];
    if (!handler) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
    try { return { data: await handler(args), error: null }; } catch (error) { return { data: null, error }; }
  };
  return { rpc, calls };
}
const iso = (date, time) => new Date(parisInstant(date, time)).toISOString();

test('availability: one server call for the slot and the engine candidates, Paris instants, no table data', async () => {
  const { createReceptionServerGateway, createReceptionServerAdapter } = await gatewayModule;
  const free = new Set([iso('2032-11-08', '21:00'), iso('2032-11-08', '21:30'), iso('2032-11-08', '19:30')]);
  const { rpc, calls } = fakeRpc({
    reception_availability_v1: ({ p_starts }) => p_starts.map(start => ({ start, state: free.has(start) ? 'available' : 'fully_booked', tables: ['secret'] })),
  });
  const gateway = createReceptionServerGateway({ rpc, parisInstant, duration: () => 105 });
  const adapter = createReceptionServerAdapter({ gateway, availability: engine, today: () => '2032-11-08', now: () => '19:45' });
  const result = await adapter.check({ name: '', room: '214', guests: 2, date: '2032-11-08', time: '20:30', notes: '' });
  assert.equal(calls.length, 1, 'One round-trip');
  const [name, args] = calls[0];
  assert.equal(name, 'reception_availability_v1');
  assert.equal(args.p_duration_minutes, 105);
  assert.equal(args.p_room, '214');
  // 20:30 then engine offsets −60/−30/+30/+60/+90 ; 19:30 is already past at 19:45 → never asked.
  assert.deepEqual(args.p_starts, ['20:30', '20:00', '21:00', '21:30', '22:00'].map(t => iso('2032-11-08', t)));
  assert.equal(args.p_starts[0], '2032-11-08T19:30:00.000Z', 'Europe/Paris winter offset');
  assert.deepEqual(result, { verdict: { state: 'fully_booked' }, alternatives: [{ date: '2032-11-08', time: '21:00' }, { date: '2032-11-08', time: '21:30' }] });
  assert.doesNotMatch(JSON.stringify(result), /secret|table/i);
});

test('confirm: server revalidation, idempotent key on retry, server refusal recomputes alternatives', async () => {
  const { createReceptionServerGateway, createReceptionServerAdapter } = await gatewayModule;
  const { createReceptionBookingFlow } = await flowModule;
  let full = false;
  let lost = true;
  const booked = new Map();
  const { rpc, calls } = fakeRpc({
    reception_availability_v1: ({ p_starts }) => p_starts.map((start, i) => ({ start, state: full && i === 0 ? 'room_conflict' : 'available' })),
    reception_confirm_booking_v1: args => {
      if (full) return { ok: false, state: 'room_conflict' };
      if (!booked.has(args.p_key)) booked.set(args.p_key, { id: 'res-' + booked.size, time: '20:30' });
      if (lost) { lost = false; throw { code: '08006', message: 'connection lost' }; }
      return { ok: true, reservation: booked.get(args.p_key) };
    },
  });
  let n = 0;
  const gateway = createReceptionServerGateway({ rpc, parisInstant, key: () => 'key-' + ++n });
  const flow = createReceptionBookingFlow({ adapter: createReceptionServerAdapter({ gateway, availability: engine, today: () => '2032-11-08', now: () => '12:00' }) });
  await flow.update({ name: 'Léa', room: '214', guests: 2, date: '2032-11-08', time: '20:30' });
  assert.equal(flow.state.phase, 'ready');
  assert.equal((await flow.confirm()).phase, 'retry', 'Network loss: nothing claimed');
  const checks = calls.filter(([name]) => name === 'reception_availability_v1').length;
  await flow.update({ time: '21:00' });
  const done = await flow.confirm();
  assert.equal(done.phase, 'confirmed');
  assert.equal(booked.size, 1, 'Retry reuses the key: a single reservation');
  assert.equal(calls.filter(([name]) => name === 'reception_availability_v1').length, checks,
    'Retry must not mistake its own committed reservation for a competing hold');
  const keys = calls.filter(([name]) => name === 'reception_confirm_booking_v1').map(([, a]) => a.p_key);
  assert.deepEqual(keys, ['key-1', 'key-1']);
  const sent = calls.find(([name]) => name === 'reception_confirm_booking_v1')[1];
  assert.deepEqual(Object.keys(sent).sort(), ['p_duration_minutes', 'p_guests', 'p_key', 'p_name', 'p_notes', 'p_room', 'p_start']);

  full = true;
  await flow.update({ time: '21:00' });
  full = false;
  await flow.update({ time: '21:00' });
  full = true;
  const refused = await flow.confirm();
  assert.equal(refused.phase, 'unavailable');
  assert.equal(refused.view.state, 'room_conflict');
  assert.ok(refused.view.alternatives.length > 0);
  assert.notEqual(calls.filter(([name]) => name === 'reception_confirm_booking_v1').at(-1)[1].p_key, 'key-1', 'New booking, new key');
});

test('server refusal of rights and missing migration are surfaced, never retried as success', async () => {
  const { createReceptionServerGateway, createReceptionServerAdapter } = await gatewayModule;
  const { createReceptionBookingFlow } = await flowModule;
  const { rpc } = fakeRpc({
    reception_availability_v1: () => { throw { code: '42501', details: 'FORBIDDEN', message: 'Accès réservé' }; },
    reception_reservations_v1: () => [{ id: 'r1', type: 'hotel', date: '2032-11-08', time: '20:00', status: 'reserved' }],
  });
  const gateway = createReceptionServerGateway({ rpc, parisInstant });
  const flow = createReceptionBookingFlow({ adapter: createReceptionServerAdapter({ gateway, availability: engine, today: () => '2032-11-08', now: () => '12:00' }) });
  const denied = await flow.update({ room: '214', guests: 2, date: '2032-11-08', time: '20:30' });
  assert.equal(denied.phase, 'denied');
  await assert.rejects(gateway.notifications(), error => error.code === 'RECEPTION_SERVER_MISSING');
  assert.equal((await gateway.reservations()).length, 1);
  assert.equal(await gateway.markRead([]), 0);
  assert.throws(() => createReceptionServerGateway({ rpc }), TypeError);
});
