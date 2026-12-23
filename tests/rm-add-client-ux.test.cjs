'use strict';
// RM-ADD-CLIENT-UX — modèle de l'écran « Ajouter un client » (Restaurant), sans DOM.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const load = () => import(pathToFileURL(path.join(__dirname, '../ui/add-client/add-client-model.mjs')).href);

test('RM-ADD-CLIENT-UX: slot states come from the adapter, rush wins over limited, nothing is invented', async () => {
  const { slotView } = await load();
  assert.deepEqual(slotView({ time: '20:00', state: 'available' }, '20:00'), { time: '20:00', key: 'available', label: 'Disponible', tone: 'ok', pickable: true, selected: true });
  assert.equal(slotView({ time: '20:15', state: 'available', limited: true }).label, 'Limité');
  assert.equal(slotView({ time: '20:30', state: 'available', limited: true, rush: true }).label, 'Affluence');
  // Les indications ne rendent jamais réservable un créneau complet ou fermé.
  for (const state of ['full', 'fully_booked', 'closed', 'out_of_service', 'unknown', 'error', 'bogus', undefined]) {
    const v = slotView({ time: '19:45', state, rush: true }, '19:45');
    assert.equal(v.pickable, false, String(state));
    assert.equal(v.selected, false, String(state));
  }
  assert.equal(slotView({ time: '21:00', state: 'stale' }).label, 'À revérifier');
});

test('RM-ADD-CLIENT-UX: changing day, service or guests clears the chosen time', async () => {
  const { createState, reduce } = await load();
  let s = createState({ today: '2026-12-23' });
  s = reduce(s, { type: 'time', value: '20:45' });
  assert.equal(s.time, '20:45');
  for (const action of [{ type: 'date', value: '2026-12-24' }, { type: 'service', value: 'lunch' }, { type: 'guests', value: 6 }]) {
    const next = reduce(reduce(s, { type: 'time', value: '20:45' }), action);
    assert.equal(next.time, null, action.type);
  }
  assert.equal(reduce(s, { type: 'guests', value: 0 }), s);
  assert.equal(reduce(s, { type: 'guests', value: 51 }), s);
  assert.equal(reduce(s, { type: 'date', value: '23/12/2026' }), s);
  assert.equal(reduce(s, { type: 'field', field: 'time', value: 'x' }), s, 'only known text fields');
});

test('RM-ADD-CLIENT-UX: one alert at most, only for rush, with the nearest calm alternative', async () => {
  const { alertFor, slotView } = await load();
  const views = [['20:00', 'available'], ['20:15', 'full'], ['20:30', 'available', true], ['20:45', 'available', true], ['21:00', 'available']]
    .map(([time, state, rush]) => slotView({ time, state, rush }, '20:30'));
  assert.deepEqual(alertFor(views, '20:30'), { text: 'Beaucoup d’arrivées vers 20:30. La réservation reste possible.', alternative: '21:00' });
  assert.equal(alertFor(views, '20:00'), null);
  assert.equal(alertFor(views, null), null);
  const onlyBefore = views.slice(0, 4);
  assert.equal(alertFor(onlyBefore, '20:30').alternative, '20:00');
});

test('RM-ADD-CLIENT-UX: phone list keeps the chosen time visible', async () => {
  const { visibleSlots, slotView } = await load();
  const views = Array.from({ length: 12 }, (_, i) => slotView({ time: '2' + (i < 4 ? '0' : '1') + ':' + String((i % 4) * 15).padStart(2, '0'), state: 'available' }, '21:45'));
  const { shown, hidden } = visibleSlots(views, { limit: 9 });
  assert.equal(shown.length, 9);
  assert.equal(hidden, 3);
  assert.ok(shown.some(v => v.time === '21:45'));
  assert.equal(visibleSlots(views, { showAll: true }).shown.length, 12);
});

test('RM-ADD-CLIENT-UX: request keeps allergies apart, never carries a table, and validates like the Reception', async () => {
  const { buildRequest, createState, reduce } = await load();
  let s = createState({ today: '2026-12-23', guests: 4 });
  assert.deepEqual(Object.keys(buildRequest(s).errors).sort(), ['room', 'time']);
  s = reduce(s, { type: 'field', field: 'room', value: '225' });
  s = reduce(s, { type: 'time', value: '20:45' });
  s = reduce(s, { type: 'field', field: 'allergies', value: 'Arachides\nlactose' });
  s = reduce(s, { type: 'field', field: 'notes', value: 'Anniversaire' });
  s = reduce(s, { type: 'mentions', value: { vip: true, occasion: 'birthday', birthDate: '1990-01-01' } });
  const out = buildRequest(s, { selected: { pickable: true } });
  assert.equal(out.ok, true);
  assert.deepEqual(out.request, { kind: 'hotel', name: '', guests: 4, date: '2026-12-23', time: '20:45', notes: 'Anniversaire', room: '225', allergies: 'Arachides, lactose' });
  assert.equal('table' in out.request, false);
  assert.equal('mentions' in out.request, false, 'mentions only when the private contract is active');
  const withMentions = buildRequest(s, { selected: { pickable: true }, mentionsEnabled: true }).request.mentions;
  assert.deepEqual({ ...withMentions }, { vip: true, regular: false, occasion: 'birthday', occasionNote: '' });
  assert.equal(buildRequest(s, { selected: { pickable: false } }).errors.time, 'Ce créneau n’est plus réservable : choisissez-en un autre.');
  const ext = reduce(reduce(s, { type: 'kind', value: 'exterior' }), { type: 'field', field: 'room', value: '' });
  assert.equal(buildRequest(ext).ok, true);
  assert.equal('room' in buildRequest(ext).request, false);
  const long = reduce(s, { type: 'field', field: 'notes', value: 'x'.repeat(430) });
  assert.match(buildRequest(long).errors.notes, /conserver l’allergie/);
});

test('RM-ADD-CLIENT-UX: recap and quick days read in French', async () => {
  const { createState, reduce, recap, quickDays, infoSummary } = await load();
  assert.deepEqual(quickDays('2026-12-23').map(d => d.top), ['Aujourd’hui', 'Demain', 'Vendredi']);
  let s = reduce(createState({ today: '2026-12-23', guests: 4 }), { type: 'time', value: '20:45' });
  s = reduce(s, { type: 'mentions', value: { vip: true, occasion: 'wedding' } });
  const r = recap(s, { tableLabel: 'Table 6' });
  assert.equal(r.main, 'mer. 23 · 20:45 · 4 couverts');
  assert.equal(r.sub, 'Client hôtel · Table 6 gardée pendant la saisie · VIP · Anniversaire de mariage');
  assert.equal(r.rows.find(x => x.k === 'Mentions').v, 'VIP · Anniversaire de mariage');
  assert.equal(infoSummary(createState({ today: '2026-12-23' })), 'Allergies, demandes, VIP, occasion');
});
