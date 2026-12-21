'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../booking-availability.js');
const modulePath = '../ui/reception/availability-panel.mjs';

test('uses the existing engine verdict without exposing its table data or messages', async () => {
  const { receptionAvailabilityView } = await import(modulePath);
  const choice = { id: 'secret-table-id', label: 'Table 42' };
  const available = engine.evaluate({ choices: [choice], assess: () => ({ valid: true }) });
  assert.deepEqual(receptionAvailabilityView(available), {
    state: 'available', message: 'Créneau disponible.', alternatives: [],
  });
  const held = engine.evaluate({ choices: [choice], assess: () => ({ valid: true, held: true }) });
  assert.equal(receptionAvailabilityView(held).message, 'Créneau momentanément bloqué.');
  const room = engine.evaluate({ choices: [choice], assess: () => ({ valid: false, roomConflict: true }) });
  assert.match(receptionAvailabilityView(room).message, /chambre.*chevauche/);
});

test('preserves verified alternative order across midnight, keeping only date and time', async () => {
  const { receptionAvailabilityView } = await import(modulePath);
  const first = { date: '2032-11-09', time: '00:15', table: 'Table 8', count: 3 };
  const second = { date: '2032-11-08', time: '23:45' };
  const view = receptionAvailabilityView({ state: 'fully_booked' }, [
    first, { date: '2032-11-09', time: '25:01' }, second,
    { ...first, table: 'Table 19' }, { date: '2032-02-31', time: '19:30' },
  ]);
  assert.deepEqual(view.alternatives, [
    { date: '2032-11-09', time: '00:15' }, second,
  ]);
  assert.ok(!JSON.stringify(view).includes('Table'));
});

test('does not present stale choices when offline, pending, or in an unknown state', async () => {
  const { receptionAvailabilityView } = await import(modulePath);
  const choices = [{ date: '2032-11-09', time: '00:15' }];
  const offline = engine.evaluate({ connected: true, online: false });
  for (const result of [offline, { state: 'checking' }, { state: 'syncing' }, { state: 'error' }, { state: 'constructor' }, null]) {
    const view = receptionAvailabilityView(result, choices);
    assert.deepEqual(view.alternatives, []);
    assert.equal(typeof view.message, 'string');
  }
  assert.equal(receptionAvailabilityView(null).state, 'error');
});
