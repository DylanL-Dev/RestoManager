'use strict';
// RM-ADD-CLIENT-UX — adaptateur Restaurant avec les vrais moteurs (ReservationEngine,
// RestoAvailability, RestoSlotCapacity, portée des salles #384). Données fictives, aucun réseau.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const engine = require('../reservation-engine.js');
const availability = require('../booking-availability.js');
const slotCapacity = require('../service-v3-slot-capacity.js');
const load = file => import(pathToFileURL(path.join(__dirname, '..', file)).href);

const DATE = '2030-01-08'; // mardi
const TABLES = [{ id: 'a', number: 1, capacity: 2, roomId: 'r1' }, { id: 'b', number: 2, capacity: 4, roomId: 'r1' }, { id: 'c', number: 3, capacity: 6, roomId: 'r2' }];
const booked = (n, time, over = {}) => ({ id: 'x' + n + time, type: 'exterieur', client: 'Fictif', date: DATE, time, guests: 2, duration: 90, tables: [n], status: 'confirmed', ...over });
const query = (over = {}) => ({ kind: 'hotel', room: '225', name: '', date: DATE, service: 'dinner', guests: 2, times: ['20:00'], ...over });
const request = (over = {}) => ({ kind: 'hotel', room: '225', name: '', date: DATE, service: 'dinner', time: '20:00', guests: 2, notes: '', ...over });

async function setup(over = {}) {
  const { createRestaurantAdapter } = await load('ui/add-client/add-client-adapter.mjs');
  const { createRoomPlacementScope } = await load('service-rooms/placement-scope.mjs');
  const s = { owner: 'compte-1', releases: 0, refreshes: 0, reservations: [], access: 'ready', revision: 1, recovery: null, creates: [], states: { r1: 'open', r2: 'open' }, held: [], load: { blocked: false, current: 0, limit: 20 }, confirm: true, ...over };
  // ReservationEngine lit le plan partagé par ces globales, comme dans la page.
  globalThis.TableStore = { get: () => ({ tables: TABLES }) };
  globalThis.RestoSharedReservations = s.reservations;
  const ports = {
    engine, availability, slotCapacity,
    rush: { evaluate: () => s.load, confirm: async () => (typeof s.confirm === 'function' ? s.confirm() : s.confirm) },
    owner: () => s.owner, access: () => s.access, revision: () => s.revision, tables: () => TABLES, reservations: () => engine.normalizeReservations(s.reservations),
    paris: () => ({ date: '2030-01-08', time: '19:10' }),
    rooms: s.rooms ?? (async ({ date, service }) => {
      const context = { scope: 's', revision: '1', day: date, key: service, fresh: true };
      return createRoomPlacementScope({ enabled: true, tables: TABLES, context, projection: s.states && { ...context, rooms: Object.entries(s.states).map(([room_id, state]) => ({ room_id, state, active: true })) } });
    }),
    bridge: {
      interval: (d, t, m) => { const at = engine.parisInstant(d, t); return [at, at + m * 60000]; },
      occupied: numbers => s.held.filter(n => numbers.includes(n)).map(number => ({ number })),
      recoveryState: () => s.recovery, selected: () => s.selected ?? null, held: () => s.pinned ?? null, release: async () => { s.releases++; },
      hold: async () => s.pinned ?? [1], create: async booking => { s.creates.push(booking); return s.create?.(booking); },
    },
    refresh: async () => { s.refreshes++; },
    ...(s.mentions ? { mentions: s.mentions } : {}),
  };
  return { s, adapter: createRestaurantAdapter(ports) };
}
const stateOf = async (over, q) => (await (await setup(over)).adapter.evaluateSlots(query(q)))[0];

test.after(() => { delete globalThis.TableStore; delete globalThis.RestoSharedReservations; });

test('RM-ADD-CLIENT adapter: services and times come from ReservationEngine, never in the past', async () => {
  const { adapter } = await setup();
  assert.deepEqual(adapter.services(DATE).map(s => s.key), ['lunch', 'dinner']);
  assert.deepEqual(adapter.slotTimes(DATE, 'dinner').slice(0, 2), ['19:15', '19:30']);
  assert.deepEqual(adapter.slotTimes(DATE, 'lunch'), [], 'déjeuner déjà passé');
  assert.deepEqual(adapter.slotTimes('2030-01-07', 'dinner'), []);
});

test('RM-ADD-CLIENT adapter: engine verdicts are passed through', async () => {
  assert.equal((await stateOf()).state, 'available');
  assert.equal((await stateOf({}, { guests: 12 })).state, 'incompatible_capacity');
  assert.equal((await stateOf({ reservations: [1, 2, 3].map(n => booked(n, '19:30')) })).state, 'fully_booked');
  assert.equal((await stateOf({ reservations: [booked(3, '19:30', { type: 'hotel', hotelRoom: '225' })] })).state, 'room_conflict');
  assert.equal((await stateOf({ reservations: [booked(3, '19:30', { type: 'hotel', hotelRoom: '225' })] }, { room: '226' })).state, 'available');
  assert.equal((await stateOf({ held: [1, 2, 3] })).state, 'temporary_hold');
  assert.equal((await stateOf({}, { times: ['19:00'] })).state, 'closed', 'heure passée');
  assert.equal((await stateOf({}, { times: ['16:00'] })).state, 'closed');
});

test('RM-ADD-CLIENT adapter: only attested open rooms count, unknown rooms are never available', async () => {
  assert.equal((await stateOf({ states: { r1: 'open', r2: 'reserve' } }, { guests: 6 })).state, 'incompatible_capacity');
  assert.equal((await stateOf({ states: { r1: 'closed', r2: 'closed' } })).state, 'incompatible_capacity');
  assert.equal((await stateOf({ states: null })).state, 'unknown');
  assert.equal((await stateOf({ rooms: async () => null })).state, 'unknown');
  // « Limité » suit RestoSlotCapacity sur les seules tables ouvertes : 4 places restantes ici.
  const few = { reservations: [booked(1, '20:00')] };
  assert.equal((await stateOf({ ...few, states: { r1: 'open', r2: 'reserve' } })).limited, true);
  assert.equal((await stateOf(few)).limited, undefined);
});

test('RM-ADD-CLIENT adapter: RestoRush counts only when its verdict is valid', async () => {
  assert.equal((await stateOf({ load: { blocked: true, current: 19, limit: 20 } })).rush, true);
  for (const load of [{ blocked: true, invalid: true, reason: 'capacity_pending' }, { blocked: true, invalid: true, reason: 'shared_limit_pending' }, undefined, {}]) {
    const { adapter, s } = await setup({ load });
    if (load === undefined) s.load = undefined;
    const [slot] = await adapter.evaluateSlots(query());
    assert.deepEqual(slot, { time: '20:00', state: 'stale' }, 'pas d’affluence inventée, créneau à revérifier');
    const result = await adapter.submit(request());
    assert.equal(result.ok, false);
    assert.match(result.message, /Seuil d’arrivées/);
    assert.equal(s.creates.length, 0);
  }
});

test('RM-ADD-CLIENT adapter: offline, foreign role and moving snapshots are refused', async () => {
  for (const access of ['OFFLINE', 'FORBIDDEN', 'NOT_SYNCED']) {
    const { adapter, s } = await setup({ access });
    await assert.rejects(adapter.evaluateSlots(query()), { code: access });
    assert.notEqual(adapter.blocked(), '');
    assert.equal((await adapter.submit(request())).ok, false);
    assert.equal(s.creates.length, 0);
  }
  let moving; moving = await setup({ rooms: async () => { moving.s.revision++; return { ready: true, enabled: false, permitsNew: () => true }; } });
  await assert.rejects(moving.adapter.evaluateSlots(query()), { code: 'NOT_SYNCED' });
});

test('RM-ADD-CLIENT adapter: submit revalidates, saves once and keeps long allergies whole', async () => {
  let finish; const { adapter, s } = await setup({ create: () => new Promise(r => { finish = r; }) });
  const allergies = 'x'.repeat(500);
  const first = adapter.submit(request({ allergies })), second = adapter.submit(request({ allergies }));
  assert.equal(first, second, 'double appel : même promesse');
  while (!finish) await new Promise(setImmediate);
  finish();
  assert.equal((await first).ok, true);
  assert.equal(s.creates.length, 1);
  assert.equal(s.creates[0].allergies, allergies);
  assert.deepEqual([s.creates[0].client, s.creates[0].hotelRoom, s.creates[0].type, s.creates[0].tables], ['Chambre 225', '225', 'hotel', [1]]);
  // Complet entre l'affichage et l'envoi : refus, aucune création.
  s.reservations.push(...[1, 2, 3].map(n => booked(n, '20:00')));
  const late = await adapter.submit(request());
  assert.match(late.message, /réservées/);
  assert.equal(s.creates.length, 1);
});

test('RM-ADD-CLIENT adapter: heavy arrivals need the existing confirmation', async () => {
  const load = { blocked: true, current: 19, limit: 20, range: '20:00 – 21:00' };
  const no = await setup({ load, confirm: false });
  assert.equal((await no.adapter.submit(request())).ok, false);
  assert.equal(no.s.creates.length, 0);
  const other = await setup({ load, confirm: { suggestedTime: '20:30' } });
  assert.equal((await other.adapter.submit(request())).suggestedTime, '20:30');
  assert.equal(other.s.creates.length, 0);
  const yes = await setup({ load });
  assert.equal((await yes.adapter.submit(request())).ok, true);
  assert.equal(yes.s.creates[0].rushOverride.range, '20:00 – 21:00');
  const changed = await setup({ load, confirm: () => { changed.s.load = { ...load, current: 25 }; return true; } });
  assert.match((await changed.adapter.submit(request())).message, /situation a changé/);
  assert.equal(changed.s.creates.length, 0);
});

test('RM-ADD-CLIENT adapter: a booking never resumes under another account', async () => {
  const load = { blocked: true, current: 19, limit: 20, range: '20:00 – 21:00' };
  // Compte changé pendant la confirmation d'affluence, nouvel instantané prêt, compteurs identiques.
  const swap = await setup({ load, confirm: () => { swap.s.owner = 'compte-2'; swap.s.revision++; return true; } });
  assert.equal((await swap.adapter.submit(request())).ok, false);
  assert.equal(swap.s.creates.length, 0);
  // Même compte, révision actualisée : autorisé.
  const same = await setup({ load, confirm: () => { same.s.revision++; return true; } });
  assert.equal((await same.adapter.submit(request())).ok, true);
  // Changé pendant la lecture des salles.
  let moved; moved = await setup({ rooms: async () => { moved.s.owner = 'compte-2'; return { ready: true, enabled: false, permitsNew: () => true }; } });
  assert.equal((await moved.adapter.submit(request())).ok, false);
  assert.equal(moved.s.creates.length, 0);
  // Changé pendant la création : ni actualisation ni mentions sous l'autre compte.
  const writes = [], mentions = { available: true, write: async id => writes.push(id) };
  const late = await setup({ mentions, create: () => { late.s.owner = 'compte-2'; return { id: 'x' }; } });
  await late.adapter.submit(request({ mentions: { vip: true } }));
  assert.deepEqual([late.s.refreshes, writes.length], [0, 0]);
  // Le maintien de l'ancien compte n'est ni montré ni libéré par le nouveau : il expire côté serveur.
  late.s.pinned = [1];
  assert.equal(late.adapter.isHeld(query()), false);
  await late.adapter.releaseTable();
  assert.equal(late.s.releases, 0);
  assert.notEqual(late.adapter.blocked(), '');
});

test('RM-ADD-CLIENT adapter: an unresolved confirmation blocks a new one', async () => {
  const { adapter, s } = await setup({ recovery: 'confirming' });
  assert.match(adapter.blocked(), /reste à vérifier/);
  assert.equal((await adapter.submit(request())).ok, false);
  s.recovery = 'committed';
  assert.match(adapter.blocked(), /déjà été enregistrée/);
  assert.equal(s.creates.length, 0);
});

test('RM-ADD-CLIENT adapter: a table is held only on proof; mentions never pretend to be saved', async () => {
  const { adapter, s } = await setup();
  assert.equal((await adapter.holdTable(query())).label, 'Table 1 · 2 places');
  assert.equal(adapter.isHeld(query()), false);
  s.pinned = [2];
  assert.equal(adapter.isHeld(query()), true);
  s.access = 'OFFLINE';
  assert.equal(adapter.isHeld(query()), false);
  assert.equal(adapter.mentions.available, false);
  assert.ok(adapter.mentions.reason);
  const writes = [];
  const mentions = { available: true, write: async (id, value) => writes.push([id, value]) };
  const noId = await setup({ mentions });
  const result = await noId.adapter.submit(request({ mentions: { vip: true } }));
  assert.equal(result.ok, true);
  assert.match(result.notice, /sans les mentions/);
  assert.equal(writes.length, 0);
  const withId = await setup({ mentions, create: () => ({ id: 'server-id' }) });
  assert.equal((await withId.adapter.submit(request({ mentions: { vip: true } }))).notice, undefined);
  assert.deepEqual(writes, [['server-id', { vip: true }]]);
});

test('RM-ADD-CLIENT mount: flag off by default, mounts nothing, legacy escape wins', async () => {
  const { addClientEnabled, mountAddClientScreen, promiseInactive, restaurantAccess, RM_ADD_CLIENT_DEFAULT } = await load('ui/add-client/add-client-mount.mjs');
  const at = href => ({ location: { href } });
  assert.equal(RM_ADD_CLIENT_DEFAULT, false);
  assert.equal(addClientEnabled(at('https://x.test/')), false);
  assert.equal(addClientEnabled(at('https://x.test/?ajout=nouveau')), false, 'aucune activation par l’URL');
  assert.equal(addClientEnabled(at('https://x.test/'), { approved: true }), true);
  assert.equal(addClientEnabled(at('https://x.test/?ajout=historique'), { approved: true }), false);
  assert.equal(mountAddClientScreen({}, { body: {} }), null);
  const source = { navigator: { onLine: true }, RestoNotificationContext: { role: 'fb_admin', restaurantId: 'r', userId: 'u' }, RestoSharedDataLoaded: true, RestoSupabaseReady: true, RestoSyncState: 'ok', RestoLiveFloorSnapshotScope: '["r","u"]', RestoExpressSnapshotRestaurantId: 'r', RestoSharedReservations: [] };
  assert.equal(restaurantAccess(source), 'ready');
  // « Promettre les tables » : seul un « inactif » attesté autorise le nouvel écran.
  const caps = { booking_recovery: 1 };
  assert.equal(promiseInactive({ ...source, RestoServiceCapabilities: caps }), true);
  for (const [name, over] of Object.entries({ active: { RestoServiceCapabilities: { ...caps, rm_release05_first_install: 1 } }, malformed: { RestoServiceCapabilities: { ...caps, rm_release05_first_install: null } }, absent: {}, empty: { RestoServiceCapabilities: {} }, notLoaded: { RestoServiceCapabilities: caps, RestoSharedDataLoaded: false } })) {
    assert.equal(promiseInactive({ ...source, ...over }), false, name);
    assert.equal(mountAddClientScreen({ ...source, ...over }, { enabled: true, body: {} }), null, name);
  }
  assert.equal(restaurantAccess({ ...source, RestoSyncState: 'readonly' }), 'NOT_SYNCED');
  assert.equal(restaurantAccess({ ...source, RestoLiveFloorSnapshotScope: '["autre","u"]' }), 'NOT_SYNCED');
  assert.equal(restaurantAccess({ ...source, RestoExpressSnapshotRestaurantId: 'autre' }), 'NOT_SYNCED');
  assert.equal(restaurantAccess({ ...source, RestoReception: true }), 'FORBIDDEN');
  assert.equal(restaurantAccess({ ...source, RestoNotificationContext: { role: 'reception', restaurantId: 'r', userId: 'u' } }), 'FORBIDDEN');
});
