'use strict';
// RM-RECEPTION-UX-FINAL (#360) — créneaux intelligents, état général, allergies et mentions privées.
const test = require('node:test');
const assert = require('node:assert/strict');
const availability = require('../booking-availability.js');

const slotsModule = import('../ui/reception/service-slots.mjs');
const boardModule = import('../ui/reception/slot-board.mjs');
const mentionsModule = import('../ui/reception/mentions-gateway.mjs');
const flowModule = import('../ui/reception/booking-flow.mjs');
const gatewayModule = import('../ui/reception/server-gateway.mjs');

// Moteur d'horaires fictif au contrat de ReservationEngine (getShiftsForDate / isServiceOpen).
const engine = (closed = new Set()) => ({
  getShiftsForDate: date => ({
    lunch: { enabled: !closed.has(date + ':lunch'), start: '12:00', end: '13:00' },
    dinner: { enabled: true, start: '19:10', end: '20:00' },
  }),
  isServiceOpen: (date, time) => !(date === '2032-11-13' && time >= '12:00' && time <= '13:00'),
});

test('services du jour : horaires réels, fermetures du moteur, aucun service inventé', async () => {
  const { servicesForDate, serviceOf } = await slotsModule;
  const open = servicesForDate('2032-11-08', engine());
  assert.deepEqual(open.map(s => [s.key, s.label, s.enabled, s.start, s.end]), [['lunch', 'Déjeuner', true, '12:00', '13:00'], ['dinner', 'Dîner', true, '19:10', '20:00']]);
  assert.equal(servicesForDate('2032-11-08', engine(new Set(['2032-11-08:lunch'])))[0].enabled, false);
  assert.equal(servicesForDate('2032-11-13', engine())[0].enabled, false, 'Fermeture du week-end midi selon isServiceOpen');
  assert.equal(serviceOf('2032-11-08', '19:30', engine()), 'dinner');
  assert.equal(serviceOf('2032-11-08', '16:00', engine()), null);
});

test('créneaux : pas de 15 min du Restaurant, jamais passés (allowedAlternative)', async () => {
  const { serviceSlots, defaultServiceKey } = await slotsModule;
  const args = { date: '2032-11-08', engine: engine(), availability, today: '2032-11-08' };
  assert.deepEqual(serviceSlots({ ...args, service: 'lunch', now: '08:00' }), ['12:00', '12:15', '12:30', '12:45', '13:00']);
  assert.deepEqual(serviceSlots({ ...args, service: 'dinner', now: '08:00' }), ['19:15', '19:30', '19:45', '20:00']);
  assert.deepEqual(serviceSlots({ ...args, service: 'lunch', now: '12:30' }), ['12:45', '13:00']);
  assert.deepEqual(serviceSlots({ ...args, service: 'lunch', now: '13:00' }), []);
  assert.equal(defaultServiceKey({ ...args, now: '14:00' }), 'dinner', 'Après le déjeuner, le dîner est proposé');
  assert.deepEqual(serviceSlots({ ...args, date: '2032-11-08', engine: engine(new Set(['2032-11-08:lunch'])), service: 'lunch', now: '08:00' }), []);
});

test('évaluation serveur par lots de 8, états du serveur uniquement, péremption', async () => {
  const { createSlotEvaluator, serviceSummary } = await boardModule;
  const calls = [];
  let at = 1000;
  let online = true;
  const gateway = { async evaluateSlots(request, slots) { calls.push([request, slots.length]); return slots.map(s => ({ ...s, state: s.time === '12:15' ? 'available' : 'fully_booked' })); } };
  const evaluator = createSlotEvaluator({ gateway, online: () => online, clock: () => at, staleMs: 100 });
  const times = Array.from({ length: 11 }, (_, i) => '12:' + String(i * 5).padStart(2, '0')).concat(['12:15']).slice(0, 11);
  const result = await evaluator.evaluate({ date: '2032-11-08', times, guests: 4, room: '214' });
  assert.deepEqual(calls.map(([, n]) => n), [8, 3]);
  assert.deepEqual(calls[0][0], { guests: 4, room: '214' });
  assert.equal(result.slots.length, 11);
  assert.doesNotMatch(JSON.stringify(result), /remaining|capacity|seats|table/i, 'Aucune capacité déduite');
  assert.equal(evaluator.isStale(result), false);
  at = 1200;
  assert.equal(evaluator.isStale(result), true);
  at = 1000; online = false;
  assert.equal(evaluator.isStale(result), true, 'Hors connexion : à revérifier');
  await assert.rejects(evaluator.evaluate({ date: '2032-11-08', times, guests: 2 }), { code: 'OFFLINE' });
  assert.equal(serviceSummary(result.slots).state, 'open');
  assert.equal(serviceSummary(result.slots).available, 1);
  assert.equal(serviceSummary([{ time: '12:00', state: 'fully_booked' }]).label, 'Service complet.');
  assert.equal(serviceSummary([{ time: '12:00', state: 'out_of_service' }]).state, 'closed');
  assert.equal(serviceSummary([{ time: '12:00', state: 'room_conflict' }]).state, 'conflict');
  assert.equal(serviceSummary(result.slots, { stale: true }).state, 'stale');
  assert.equal(serviceSummary([]).state, 'closed');
});

test('allergies : champ distinct des consignes, transmis par le contrat existant, jamais tronqué', async () => {
  const { receptionBookingRequest } = await flowModule;
  const base = { room: '214', guests: 2, date: '2032-11-08', time: '20:00' };
  assert.deepEqual(receptionBookingRequest({ ...base, notes: 'Fenêtre', allergies: ' Arachide\nGluten ' }).request,
    { name: '', ...base, notes: 'Fenêtre', allergies: 'Arachide, Gluten' });
  assert.equal(Object.hasOwn(receptionBookingRequest(base).request, 'allergies'), false);
  assert.match(receptionBookingRequest({ ...base, notes: 'x'.repeat(430), allergies: 'Noix fictive' }).errors.notes, /allergie/);
  const { createReceptionServerGateway } = await gatewayModule;
  // reservation-details.js est un module ES servi tel quel au navigateur : chargé ici sans copie.
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '../reservation-details.js'), 'utf8');
  const { encodeBookingDetails } = await import('data:text/javascript,' + encodeURIComponent(source));
  const sent = [];
  const gateway = createReceptionServerGateway({
    rpc: (name, args) => { sent.push(args); return Promise.resolve({ data: { ok: true, reservation: { id: 'r1' } } }); },
    parisInstant: () => Date.UTC(2032, 10, 8, 19), key: () => 'k-1',
    encodeNotes: request => encodeBookingDetails({ notes: request.notes, allergies: request.allergies }),
  });
  await gateway.confirm({ name: 'Léa', room: '214', guests: 2, date: '2032-11-08', time: '20:00', notes: 'Fenêtre', allergies: 'Arachide' });
  assert.equal(sent[0].p_notes, 'Fenêtre\nALLERGIES À VÉRIFIER : Arachide');
  assert.doesNotMatch(JSON.stringify(sent[0]), /table|rank|fusion|restaurant_id/);
});

test('mentions : aucune persistance simulée tant que les RPC privées ne sont pas activées', async () => {
  const { createMentionsGateway } = await mentionsModule;
  const calls = [];
  const gateway = createMentionsGateway({ rpc: (name, args) => { calls.push(name); return Promise.resolve({ error: { code: 'PGRST202' } }); } });
  assert.equal(gateway.available, null);
  await assert.rejects(gateway.load(['r1']), { code: 'MENTIONS_NOT_PERSISTED' });
  assert.equal(gateway.available, false);
  await assert.rejects(gateway.write('r1', null, { vip: true }, 0), { code: 'MENTIONS_NOT_PERSISTED' });
  assert.deepEqual(gateway.entry('r1'), { revision: 0, mentions: { vip: false, regular: false, occasion: null, occasionNote: '' }, known: false });
  assert.deepEqual(calls, ['guest_mentions_read_v1'], 'Aucune écriture tentée sans contrat actif');
});

test('mentions : lecture, création, modification, suppression versionnées et refus concurrent', async () => {
  const { createMentionsGateway } = await mentionsModule;
  const server = new Map();
  const sent = [];
  const rpc = (name, args) => {
    sent.push([name, args]);
    if (name === 'guest_mentions_read_v1') return Promise.resolve({ data: args.p_ids.map(id => ({ id, revision: server.get(id)?.revision ?? 0, mentions: server.get(id)?.mentions ?? null })) });
    const current = server.get(args.p_id)?.revision ?? 0;
    if (current !== args.p_revision) return Promise.resolve({ error: { code: 'RM001' } });
    if (args.p_mentions === null) { server.delete(args.p_id); return Promise.resolve({ data: { id: args.p_id, revision: 0, mentions: null } }); }
    server.set(args.p_id, { revision: current + 1, mentions: args.p_mentions });
    return Promise.resolve({ data: { id: args.p_id, revision: current + 1, mentions: args.p_mentions } });
  };
  const a = createMentionsGateway({ rpc });
  const b = createMentionsGateway({ rpc });
  await a.load(['r1']);
  await b.load(['r1']);
  assert.equal(a.available, true);
  assert.deepEqual(await a.write('r1', null, { vip: true, regular: true }, 0), { changed: true, revision: 1 });
  assert.deepEqual(sent.at(-1)[1], { p_id: 'r1', p_revision: 0, p_mentions: { v: 1, vip: true, regular: true, occasion: null } });
  await assert.rejects(b.write('r1', null, { occasion: 'birthday' }, 0), { code: 'RM001' }, 'Second poste : révision périmée, rien écrasé');
  await b.load(['r1']);
  assert.equal(b.entry('r1').mentions.vip, true, 'Après actualisation, le second poste voit VIP + Habitué');
  assert.equal((await b.write('r1', b.entry('r1').mentions, { occasion: 'other', occasionNote: 'Fiançailles fictives', birthdate: '2000-01-01' }, 1)).revision, 2);
  assert.deepEqual(server.get('r1').mentions, { v: 1, vip: false, regular: false, occasion: 'other', occasion_note: 'Fiançailles fictives' });
  assert.deepEqual(await b.write('r1', b.entry('r1').mentions, b.entry('r1').mentions, 2), { changed: false, revision: 2 });
  assert.equal((await b.write('r1', null, {}, 2)).revision, 0, 'Suppression : contrat null');
  assert.equal(server.has('r1'), false);
});
