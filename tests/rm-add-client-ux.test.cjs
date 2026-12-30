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
  // États du moteur existant : jamais réservables, avec leur vraie raison.
  assert.deepEqual(['room_conflict', 'incompatible_capacity', 'temporary_hold'].map(state => slotView({ time: '20:00', state })).map(v => [v.label, v.pickable]), [['Chambre prise', false], ['Trop grand', false], ['En cours', false]]);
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

const OK = { ok: true, key: 'available' };
const type = (reduce, s, fields) => Object.entries(fields).reduce((acc, [field, value]) => reduce(acc, { type: 'field', field, value }), s);

test('RM-ADD-CLIENT-UX: request keeps allergies apart, never carries a table, and applies the Restaurant limits', async () => {
  const { buildRequest, createState, reduce, LIMITS } = await load();
  let s = createState({ today: '2026-12-23', guests: 4 });
  assert.deepEqual(Object.keys(buildRequest(s).errors).sort(), ['room', 'time']);
  s = reduce(type(reduce, s, { room: ' 225a ', allergies: 'Arachides\nlactose', notes: 'Anniversaire' }), { type: 'time', value: '20:45' });
  s = reduce(s, { type: 'mentions', value: { vip: true, occasion: 'birthday', birthDate: '1990-01-01' } });
  const out = buildRequest(s, { verdict: OK });
  assert.deepEqual(out.request, { kind: 'hotel', name: '', guests: 4, date: '2026-12-23', service: 'dinner', time: '20:45', notes: 'Anniversaire', room: '225A', allergies: 'Arachides, lactose' });
  const withMentions = buildRequest(s, { verdict: OK, mentionsEnabled: true }).request.mentions;
  assert.deepEqual({ ...withMentions }, { vip: true, regular: false, occasion: 'birthday', occasionNote: '' });
  const ext = type(reduce, reduce(s, { type: 'kind', value: 'exterior' }), { room: '' });
  assert.match(buildRequest(ext, { verdict: OK }).errors.name, /client extérieur/);
  assert.match(buildRequest(type(reduce, ext, { name: 'Client extérieur' }), { verdict: OK }).errors.name, /client extérieur/);
  const named = buildRequest(type(reduce, ext, { name: 'Exemple' }), { verdict: OK });
  assert.equal(named.ok, true);
  assert.equal('room' in named.request, false);
  assert.match(buildRequest(type(reduce, s, { room: 'Suite 4' }), { verdict: OK }).errors.room, /invalide/);
  // À la limite : transmis entier. Un caractère de plus : refusé, jamais coupé.
  for (const field of ['allergies', 'notes', 'name']) {
    const exact = 'x'.repeat(LIMITS[field]);
    assert.equal(buildRequest(type(reduce, s, { [field]: exact }), { verdict: OK }).request[field], exact, field);
    const over = buildRequest(type(reduce, s, { [field]: exact + 'x' }), { verdict: OK });
    assert.equal(over.ok, false, field);
    assert.match(over.errors[field], new RegExp(String(LIMITS[field] + 1)), field);
  }
  assert.deepEqual([LIMITS.allergies, LIMITS.notes], [500, 1000], 'bornes du formulaire Restaurant');
});

test('RM-ADD-CLIENT-UX: no request without a fresh, exact and favourable verdict', async () => {
  const { buildRequest, contextKey, createState, reduce, verdictFor, VERDICT_MAX_AGE } = await load();
  const s = reduce(type(reduce, createState({ today: '2026-12-23' }), { room: '225' }), { type: 'time', value: '20:00' });
  const evaluation = (over = {}) => ({ status: 'ready', key: contextKey(s), at: 1000, slots: [{ time: '20:00', state: 'available' }], ...over });
  assert.deepEqual(verdictFor(evaluation(), s, 1000), OK);
  assert.equal(verdictFor(evaluation({ slots: [{ time: '20:00', state: 'available', rush: true }] }), s, 1000).key, 'rush');
  const bad = {
    absent: [null, 'missing'], loading: [evaluation({ status: 'loading' }), 'missing'], malformed: [evaluation({ slots: 'x' }), 'missing'],
    otherTime: [evaluation({ slots: [{ time: '20:15', state: 'available' }] }), 'missing'],
    twice: [evaluation({ slots: [{ time: '20:00', state: 'available' }, { time: '20:00', state: 'full' }] }), 'missing'],
    unknown: [evaluation({ slots: [{ time: '20:00', state: 'bogus' }] }), 'missing'], error: [evaluation({ slots: [{ time: '20:00', state: 'error' }] }), 'missing'],
    stale: [evaluation({ slots: [{ time: '20:00', state: 'stale' }] }), 'stale'], future: [evaluation({ at: 2000 }), 'stale'], old: [evaluation({ at: 1000 - VERDICT_MAX_AGE - 1 }), 'stale'],
    noDate: [evaluation({ at: undefined }), 'stale'], full: [evaluation({ slots: [{ time: '20:00', state: 'fully_booked' }] }), 'refused'],
  };
  for (const [name, [value, reason]] of Object.entries(bad)) {
    const verdict = verdictFor(value, s, 1000);
    assert.deepEqual(verdict, { ok: false, reason }, name);
    assert.equal(buildRequest(s, { verdict }).ok, false, name);
  }
  assert.equal(buildRequest(s).ok, false, 'verdict oublié par l’appelant');
  // Autre chambre ou autre type : l'heure reste affichée, le verdict ne vaut plus.
  const moved = type(reduce, s, { room: '226' });
  assert.equal(moved.time, '20:00');
  assert.equal(verdictFor(evaluation(), moved, 1000).reason, 'stale');
  assert.equal(verdictFor(evaluation(), reduce(s, { type: 'kind', value: 'exterior' }), 1000).reason, 'stale');
  assert.equal(verdictFor(evaluation(), type(reduce, s, { notes: 'près de la fenêtre' }), 1000).ok, true, 'une note ne change pas la disponibilité');
});

test('RM-ADD-CLIENT-UX: a restored draft keeps every field but no verdict', async () => {
  const { createState } = await load();
  const draft = { kind: 'exterior', name: 'Exemple', room: '', date: '2026-12-24', time: '20:15', guests: 12, service: 'dinner', allergies: 'Noix', notes: 'Terrasse', mentions: { vip: true } };
  const s = createState({ today: '2026-12-23', ...draft });
  for (const key of ['kind', 'name', 'date', 'time', 'guests', 'allergies', 'notes']) assert.equal(s[key], draft[key], key);
  assert.equal(s.mentions.vip, true);
  const old = createState({ today: '2026-12-23', ...draft, date: '2026-12-01' });
  assert.deepEqual([old.date, old.time], ['2026-12-23', null], 'jour passé : aujourd’hui, heure à choisir');
  assert.equal(createState({ today: '2026-12-23', guests: 80 }).guests, 2);
});

test('RM-ADD-CLIENT-UX: recap and quick days read in French', async () => {
  const { createState, reduce, recap, quickDays, infoSummary } = await load();
  assert.deepEqual(quickDays('2026-12-23').map(d => d.top), ['Aujourd’hui', 'Demain', 'Vendredi']);
  let s = reduce(createState({ today: '2026-12-23', guests: 4 }), { type: 'time', value: '20:45' });
  s = reduce(s, { type: 'mentions', value: { vip: true, occasion: 'wedding' } });
  assert.match(recap(s, { tableLabel: 'Table 6' }).sub, /Table 6 proposée/, 'sans preuve, la table n’est pas dite gardée');
  const r = recap(s, { tableLabel: 'Table 6', tableHeld: true });
  assert.equal(r.main, 'mer. 23 · 20:45 · 4 couverts');
  assert.equal(r.sub, 'Client hôtel · Table 6 maintenue · VIP · Anniversaire de mariage');
  assert.equal(r.rows.find(x => x.k === 'VIP, habitué, occasion').v, 'VIP · Anniversaire de mariage');
  assert.equal(infoSummary(createState({ today: '2026-12-23' })), 'Allergies, demandes, VIP, occasion');
});

test('recap distinguishes disabled, not entered and selected but unconfirmed mentions',async()=>{
 const {createState,reduce,recap}=await load();
 const state=createState({today:'2026-12-23'});
 const label='VIP, habitué, occasion';
 assert.equal(recap(state,{mentionsEnabled:false}).rows.some(x=>x.k===label),false);
 assert.equal(recap(state,{mentionsEnabled:true}).rows.find(x=>x.k===label).v,'Non renseigné');
 const chosen=reduce(state,{type:'mentions',value:{vip:true}});
 assert.equal(recap(chosen,{mentionsEnabled:false}).rows.find(x=>x.k===label).v,'VIP · à vérifier');
});
