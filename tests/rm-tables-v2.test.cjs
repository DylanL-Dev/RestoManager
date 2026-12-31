'use strict';
// RM-TABLES-UX — modèle, droits et lectures de l'écran Tables V2. Données fictives, aucun réseau.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const engine = require('../reservation-engine.js');
const placement = require('../smart-placement-engine.js');
const gateway = require('../placement-gateway.js');
const fs = require('node:fs');
// reservation-details.js est un module ES servi en .js : même contenu, chargé tel quel.
const details = import('data:text/javascript;base64,' + fs.readFileSync(path.join(__dirname, '../reservation-details.js')).toString('base64'));
const load = file => import(pathToFileURL(path.join(__dirname, '..', file)).href);
const all = async () => Object.assign({}, ...await Promise.all(['access', 'model', 'sources', 'mount'].map(n => load(`ui/tables-v2/tables-${n}.mjs`))), await load('service-rooms/placement-scope.mjs'));

const DAY = '2030-01-08', at = time => Date.parse(`${DAY}T${time}:00+01:00`), iso = time => new Date(at(time)).toISOString();
const row = (id, time, tables, over = {}) => ({ id, client: 'Client ' + id, date: DAY, time, startsAt: iso(time), guests: 2, duration: 90, tables, tableIds: tables.map(n => 't' + n), status: 'confirmed', hotelRoom: '', allergies: '', ...over });
const seated = (id, time, tables, over) => row(id, time, tables, { status: 'seated', seatedAt: iso(time), ...over });
const PLAN = { rooms: [{ id: 'main', name: 'Grande salle' }, { id: 'v', name: 'Véranda' }], tables: [12, 2, 1, 10, 3].map(n => ({ id: 't' + n, number: n, capacity: 4, capacityMin: 1, roomId: 'main' })).concat([21, 22].map(n => ({ id: 't' + n, number: n, capacity: 4, capacityMin: 1, roomId: 'v' }))) };

/** Fenêtre fictive du compte Restaurant, avec les noms exacts lus par liveSnapshot(). */
function manager(reservations = [], over = {}) {
  const hours = { duration: 90, arrivalLimitPercent: 70, shifts: { lunch: { enabled: true, start: '12:00', end: '14:30' }, dinner: { enabled: true, start: '19:00', end: '21:30' } } };
  globalThis.RestoSharedHours = hours;
  return { RestoNotificationContext: { role: 'fb_admin', restaurantId: 'r', userId: 'u' }, RestoExpressSnapshotRestaurantId: 'r', RestoLiveFloorSnapshotScope: '["r","u"]', RestoSharedDataLoaded: true, RestoSyncState: 'ok', navigator: { onLine: true }, RestoSharedReservations: reservations, RestoSharedHours: hours, ReservationEngine: engine, RestoServiceRevision: '7', RestoServiceCapabilities: {}, RestoPlacementGateway: gateway, RestoSmartPlacement: placement, RestoFusionLinks: [[21, 22]], RestoDraftHolds: [], ...over };
}
/** Projection #384 attestée pour cet instantané ; `states` : état par salle, 'open' par défaut. */
const attest = (m, tables, states = {}) => {
  const context = { scope: 's', revision: '7', day: DAY, key: 'dinner', fresh: true };
  return m.createRoomPlacementScope({ enabled: true, tables, context, projection: { ...context, rooms: [...new Set(tables.map(t => t.roomId))].map(id => ({ room_id: id, state: states[id] ?? 'open', active: true })) } });
};
const view = async (source, { rooms, placement, ...options } = {}, time = '20:12') => {
  const m = await all(), snapshot = m.managerSnapshot(source, () => PLAN, { stamp: at(time), monotonic: () => 100 });
  if (snapshot?.tables && snapshot.fresh) snapshot.roomPlacement = placement === undefined ? attest(m, PLAN.tables, rooms) : placement;
  return m.buildTablesView(snapshot, m.managerAccess(source), { roomId: 'all', ...options });
};
const card = (v, n) => v.allCards.find(c => c.numbers.includes(n));
test.after(() => { delete globalThis.RestoSharedHours; });

test('RM-TABLES-V2: states follow the existing service rules and an overdue table stays occupied', async () => {
  const v = await view(manager([seated('a', '19:00', [1]), seated('b', '18:30', [2]), row('c', '20:20', [3]), row('d', '19:45', [10]), row('e', '21:15', [12])]));
  assert.deepEqual([1, 2, 3, 10, 12, 21].map(n => card(v, n).state), ['seated', 'over', 'soon', 'late', 'later', 'free']);
  assert.equal(card(v, 2).detail, 'Fin dépassée de 12 min');
  assert.equal(card(v, 2).guest.name, 'Client b', 'la table dépassée garde son client');
  assert.equal(card(v, 1).detail, 'Reste 18 min');
  assert.equal(card(v, 12).title, 'Jusqu’à 21:15');
  assert.equal(v.totals.toCheck, 2);
  const labels = v.allCards.map(c => c.action?.label).filter(Boolean).join();
  assert.doesNotMatch(labels, /15 min|Prolonger|Libérer|Arrivé/);
});

test('RM-TABLES-V2: numeric sort, exclusive filters and search across rooms', async () => {
  const source = manager([seated('a', '19:30', [1]), row('c', '20:20', [3]), row('z', '20:30', [21], { client: 'Zoé Fictive', hotelRoom: '214' })]);
  const v = await view(source);
  assert.deepEqual(v.cards.map(c => c.numbers[0]), [1, 2, 3, 10, 12, 21, 22], 'ordre numérique, pas alphabétique');
  const count = Object.fromEntries(v.filters.map(f => [f.key, f.count]));
  assert.equal(count.all, count.free + count.expected + count.present + count.check);
  assert.deepEqual((await view(source, { filter: 'expected' })).cards.map(c => c.numbers[0]), [3]);
  assert.equal((await view(source, { sort: 'urgent' })).cards[0].numbers[0], 3);
  assert.deepEqual((await view(source, { roomId: 'main', query: 'zoe' })).cards.map(c => c.numbers[0]), [21], 'autre salle, sans accent');
  assert.deepEqual((await view(source, { roomId: 'main', query: '214' })).cards.map(c => c.numbers[0]), [21]);
  assert.equal((await view(source, { roomId: null })).roomId, 'main');
});

test('RM-TABLES-V2: a merged reservation is one card, counted once', async () => {
  const v = await view(manager([seated('f', '19:30', [22, 21], { guests: 7 })]));
  assert.deepEqual([...card(v, 21).numbers], [21, 22]);
  assert.equal(card(v, 21).seats, 8);
  assert.equal(v.filters.find(f => f.key === 'present').count, 1);
  assert.equal(v.totals.seated, 7);
  // Une des deux tables encore occupée par un autre client : deux cartes, aucune place inventée.
  const split = await view(manager([row('f', '20:20', [21, 22], { guests: 7 }), seated('x', '19:30', [22])]));
  assert.deepEqual([card(split, 21).numbers.length, card(split, 21).state, card(split, 22).guest.id], [1, 'soon', 'x']);
  assert.match(card(split, 21).detail, /avec table 22/);
});

test('RM-TABLES-V2: arrivals are grouped by time, revisable capacity never names a table', async () => {
  const v = await view(manager([row('a', '20:15', [1]), row('b', '20:15', [2], { guests: 4 }), row('c', '20:45', [3], { capacityRevisable: true }), row('d', '19:45', [10])]));
  assert.deepEqual([v.arrivals.time, v.arrivals.inMinutes, v.arrivals.covers, v.arrivals.items.length], ['20:15', 3, 6, 2]);
  assert.deepEqual(v.arrivals.later.map(a => [a.id, a.late, a.tables.length]), [['d', true, 1], ['c', false, 0]]);
  assert.equal(card(v, 3).guest, null);
  assert.equal(v.totals.waiting, 10);
});

test('RM-TABLES-V2: claims are shown only when attested, never with a name on the shared account', async () => {
  const rows = [row('a', '20:15', [1]), row('b', '20:15', [2])], claims = { revision: '7', scope: '["r","u"]', ids: ['a'], expiresAt: 5000 };
  const on = await view(manager(rows, { RestoServiceCapabilities: { escort_hold: 1 }, RestoEscortClaims: claims }));
  assert.equal(card(on, 1).guest.claim.label, 'Un autre poste accompagne');
  assert.equal(card(on, 1).action, null, 'pas d’action sur une prise en charge étrangère');
  assert.equal(card(on, 2).action.id, 'accompany');
  for (const bad of [null, { ...claims, revision: '6' }, { ...claims, expiresAt: 50 }, { ...claims, scope: 'x' }]) {
    const v = await view(manager(rows, { RestoServiceCapabilities: { escort_hold: 1 }, RestoEscortClaims: bad }));
    assert.deepEqual([card(v, 1).guest.claim.state, card(v, 2).guest.claim.state, card(v, 2).action], ['unknown', 'unknown', null]);
  }
  const off = await view(manager(rows));
  assert.deepEqual([card(off, 1).guest.claim.state, card(off, 1).guest.claim.label, card(off, 1).action], ['off', '', null]);
});

test('RM-TABLES-V2: allergies first, mentions only from the private projection', async () => {
  const v = await view(manager([row('a', '20:15', [1], { allergies: 'Noix', guestMentions: { v: 1, vip: true, regular: false, occasion: null } }), row('b', '20:15', [2], { vip: true })]));
  assert.deepEqual(card(v, 1).guest.badges.map(b => b.key), ['allergy', 'vip']);
  assert.equal(card(v, 2).guest.badges.length, 0);
});

test('RM-TABLES-V2: stale, missing and foreign data', async () => {
  const m = await all(), rows = [row('a', '20:15', [1])];
  const offline = await view(manager(rows, { navigator: { onLine: false } }));
  assert.deepEqual([offline.status, offline.fresh, offline.capacity, offline.arrivals.items[0].action], ['ready', false, null, null]);
  assert.equal((await view(manager(rows, { RestoSharedDataLoaded: false }))).status, 'loading');
  assert.equal((await view(manager(rows, { RestoSharedDataLoaded: false, RestoSyncState: 'error' }))).status, 'error');
  assert.equal((await view(manager(rows, { RestoExpressSnapshotRestaurantId: 'autre' }))).status, 'loading', 'données d’un autre établissement');
  assert.equal((await view(manager(rows, { RestoReception: true }))).status, 'denied');
  assert.equal(m.managerAccess(manager(rows, { RestoNotificationContext: { role: 'reception', restaurantId: 'r', userId: 'u' } })).kind, 'none');
});

/** Salles attestées : Grande salle ouverte (20 places), Véranda en réserve (8 places). */
async function rooms(source, basis = { status: 'ready', openSeats: 20, physicalSeats: 28 }, stamp = at('20:12')) {
  const m = await all(), context = { scope: 's', revision: '7', day: DAY, key: 'dinner', fresh: true };
  const projection = { ...context, rooms: [{ room_id: 'main', state: 'open', active: true }, { room_id: 'v', state: 'reserve', active: true }] };
  Object.assign(source, { RestoArrivalBasis: { request: () => basis }, RestoRoomPlacementProjection: () => projection });
  const snapshot = m.managerSnapshot(source, () => PLAN, { stamp });
  snapshot.roomPlacement = m.createRoomPlacementScope({ enabled: true, tables: PLAN.tables, context, projection });
  return { m, snapshot, capacity: m.managerCapacity(source, snapshot, stamp) };
}

test('RM-TABLES-V2: physical, open, free and bookable seats stay distinct and come from the engine', async () => {
  const source = manager([seated('a', '19:30', [1]), row('b', '20:30', [2], { guests: 4 })]);
  const { m, snapshot, capacity } = await rooms(source);
  // 20 ouvertes ; tables 1 et 2 prises pendant le repas → 12 ; seuil 70 % de 20 = 14, 4 couverts attendus à 20 h → 10.
  assert.deepEqual(capacity, { physicalSeats: 28, openSeats: 20, freeSeats: 12, bookableSeats: 10 });
  const v = m.buildTablesView({ ...snapshot, capacity }, m.managerAccess(source), { roomId: 'all' });
  assert.deepEqual([card(v, 21).state, card(v, 21).action, v.rooms[1].state], ['reserve', null, 'reserve']);
  assert.equal(v.filters.find(f => f.key === 'free').count, 4, '3, 10, 12 et « libre jusqu’à » pour la 2 ; la réserve ne compte pas');
});

test('RM-TABLES-V2: any uncertainty about capacity is shown as unknown', async () => {
  const none = { physicalSeats: null, openSeats: null, freeSeats: null, bookableSeats: null };
  assert.deepEqual((await rooms(manager(), { status: 'unknown' })).capacity, none);
  assert.deepEqual((await rooms(manager(), undefined, at('16:00'))).capacity.freeSeats, null, 'hors service');
  assert.deepEqual((await rooms(manager(), { status: 'ready', openSeats: 24, physicalSeats: 28 })).capacity, { physicalSeats: 28, openSeats: 24, freeSeats: null, bookableSeats: null }, 'serveur et moteur en désaccord');
  assert.equal((await rooms(manager([row('b', '20:30', [])]))).capacity.freeSeats, null, 'réservation sans table');
  assert.deepEqual((await view(manager())).capacity, none, 'aucune projection : aucune valeur');
});

const RIGHTS = { workPolicy: 1, employeeId: 'e1', displayName: 'Noé', roleLabel: 'Serveur', rank: { id: 'b', name: 'Rang B' }, scopes: ['mine'], defaultScope: 'mine', can: { accompany: true, install: true, release: true, allergies: true } };
const payload = (rights = RIGHTS, over = {}) => ({
  ok: true, at: iso('20:12'), escort_hold: 1, service: { day: DAY, key: 'dinner', from: iso('19:00'), to: iso('21:30') }, rights,
  tables: [{ id: 'x5', label: 'Table 5', room_id: 'main', room_name: 'Grande salle', seats: 4 }, { id: 'x6', label: 'Table 6', room_id: 'main', room_name: 'Grande salle', seats: 2 }],
  reservations: [{ id: 'a', status: 'confirmed', guest_name: 'Client a', party_size: 2, hotel_room: null, starts_at: iso('20:15'), ends_at: iso('21:45'), table_ids: ['x5'], service_notes: 'Fenêtre\nALLERGIES À VÉRIFIER : Noix', claimed: false, own_claim: false }], ...over,
});
const employee = async (p, { placement, rooms, ...options } = {}) => {
  const m = await all(), access = m.employeeAccess(p?.rights), snapshot = m.employeeSnapshot(p, access, { decodeDetails: (await details).decodeBookingDetails, fresh: true, ...options });
  if (snapshot?.tables) snapshot.roomPlacement = placement === undefined ? attest(m, snapshot.tables, rooms) : placement;
  return { access, v: m.buildTablesView(snapshot, access, { roomId: 'all' }) };
};

test('RM-TABLES-V2: ranks ON gives the projected rank, ranks OFF needs an explicit whole-service scope', async () => {
  const on = await employee(payload());
  assert.deepEqual([on.access.scope, on.access.rank.name, on.v.status, on.v.showsCapacity], ['mine', 'Rang B', 'ready', false]);
  // Renfort : le serveur projette le rang de renfort à la place du rang habituel.
  assert.equal((await employee(payload({ ...RIGHTS, rank: { id: 'c', name: 'Rang C' } }))).access.rank.name, 'Rang C');
  const off = await employee(payload({ ...RIGHTS, rank: null, scopes: ['all'], defaultScope: 'all' }));
  assert.deepEqual([off.access.scope, off.access.rank, off.v.status], ['all', null, 'ready']);
  // Identité connue, aucun périmètre : connecté, sans table ni refus de connexion.
  for (const rights of [{ ...RIGHTS, rank: null, scopes: [], defaultScope: null }, { ...RIGHTS, rank: null }, { ...RIGHTS, scopes: ['all'], defaultScope: 'all' }, { ...RIGHTS, scopes: ['mine'], defaultScope: 'all', rank: null }, { ...RIGHTS, workPolicy: 2 }, { ...RIGHTS, workPolicy: undefined }]) {
    const none = await employee(payload(rights));
    assert.deepEqual([none.access.kind, none.access.name, none.access.scope, none.v.status, none.access.allergies, none.access.can.install], ['employee', 'Noé', null, 'no-scope', false, false]);
  }
  assert.equal((await employee(payload({}))).v.status, 'denied');
});

test('RM-TABLES-V2: ranks OFF reads the open rooms through the #412 projection', async () => {
  const m = await all(), { employeeRoomPlacement } = await load('service-rooms/employee-placement-projection.mjs');
  const off = payload({ ...RIGHTS, rank: null, scopes: ['all'], defaultScope: 'all' });
  off.room_states = { day: DAY, key: 'dinner', observedAt: off.at, rooms: [{ room_id: 'main', state: 'open', active: true }] };
  const scope = employeeRoomPlacement(off, [{ number: 5, roomId: 'main' }], true);
  assert.deepEqual([scope.ready, scope.tableState(5)], [true, 'open']);
  // Une seule version de la projection : celle que le service worker #412 met en cache.
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), pin = /employee-placement-projection\.mjs\?v=[\w.-]+/g;
  const [canonical] = read('sw.js').match(pin);
  for (const f of ['ui/tables-v2/tables-sources.mjs', 'ui/tables-v2/tables-mount.mjs']) assert.deepEqual(read(f).match(pin), [canonical], f);
  assert.equal(typeof m.mountEmployeeTables, 'function');
});

test('RM-TABLES-V2: a forbidden allergy never reaches the view', async () => {
  const yes = await employee(payload());
  assert.equal(card(yes.v, 5).guest.badges[0].detail, 'Noix');
  for (const rights of [{ ...RIGHTS, can: { ...RIGHTS.can, allergies: false } }, { ...RIGHTS, can: {} }]) {
    const no = await employee(payload(rights));
    assert.equal(no.v.status, 'ready');
    assert.equal(no.v.allergiesHidden, true);
    assert.doesNotMatch(JSON.stringify(no.v), /Noix|ALLERGIE|Fenêtre/);
  }
});

test('RM-TABLES-V2: employee claims, first name only when attested and allowed', async () => {
  const claimed = (over, options) => { const p = payload(); Object.assign(p.reservations[0], over); return employee(p, options).then(r => card(r.v, 5)); };
  assert.equal((await claimed({})).action.id, 'accompany');
  assert.equal((await claimed({ claimed: true, own_claim: true })).action.id, 'install');
  const other = await claimed({ claimed: true, claimed_by: 'Sam' });
  assert.deepEqual([other.guest.claim.label, other.action], ['Un autre poste accompagne', null], 'un champ non contractuel est ignoré');
  assert.equal((await claimed({ claimed: true }, { firstNameOf: () => 'Sam' })).guest.claim.label, 'Sam accompagne');
  assert.equal((await claimed({ claimed: undefined })).guest.claim.state, 'unknown');
  assert.equal((await claimed({ own_claim: true })).guest.claim.state, 'unknown', 'réponse contradictoire');
  // Fraîcheur perdue : plus aucun dossier, pas seulement plus d'action.
  const old = (await employee(payload(), { fresh: false })).v;
  assert.deepEqual({ ...old }, { status: 'waiting' })
  const p = payload(RIGHTS, { escort_hold: 2 });
  assert.equal(card((await employee(p)).v, 5).guest.claim.state, 'unknown');
  assert.equal((await employee(payload(RIGHTS, { tables: null }))).v.status, 'error');
});

test('RM-TABLES-V2: without an attested room projection no table is free and nothing can be placed', async () => {
  const m = await all(), context = { scope: 's', revision: '7', day: DAY, key: 'dinner', fresh: true }, open = [{ room_id: 'main', state: 'open', active: true }, { room_id: 'v', state: 'open', active: true }];
  const scope = (over, projection) => m.createRoomPlacementScope({ enabled: true, tables: PLAN.tables, context, projection: projection === null ? null : { ...context, rooms: open, ...projection }, ...over });
  const rows = [seated('a', '19:30', [1]), seated('b', '18:30', [2]), row('c', '20:20', [3]), row('d', '19:45', [10]), row('e', '21:15', [12])];
  const claims = { RestoServiceCapabilities: { escort_hold: 1 }, RestoEscortClaims: { revision: '7', scope: '["r","u"]', ids: [], expiresAt: 5000 } };
  const cases = { absente: null, 'désactivée (origine non autorisée)': scope({ enabled: false }), 'pas encore reçue': scope({}, null), 'révision périmée': scope({}, { revision: '6' }), 'autre service': scope({}, { key: 'lunch' }), 'autre portée': scope({}, { scope: 'x' }), 'salle manquante': scope({}, { rooms: open.slice(0, 1) }), 'état inconnu': scope({}, { rooms: [{ ...open[0], state: 'ouverte' }, open[1]] }) };
  for (const [name, placement] of Object.entries(cases)) {
    const v = await view(manager(rows, claims), { placement });
    assert.deepEqual([1, 2, 3, 10, 12, 21].map(n => card(v, n).state), ['seated', 'over', 'soon', 'late', 'unknown', 'unknown'], name);
    assert.deepEqual([card(v, 21).status, card(v, 21).title, card(v, 12).detail], ['État à vérifier', 'Non confirmée', 'Attendus à 21:15 : Client e, 2 pers.'], name);
    assert.deepEqual([v.filters.find(f => f.key === 'free').count, v.roomsUnverified, v.rooms.map(r => r.state).join()], [0, true, 'unknown,unknown'], name);
    // Occupation toujours visible et vérifiable ; ni passage, ni accompagnement, ni installation.
    assert.deepEqual([...new Set([...v.allCards, ...v.arrivals.items, ...v.arrivals.later].map(c => c.action?.id).filter(Boolean))], ['check-departure'], name);
    assert.doesNotMatch(JSON.stringify(v.allCards), /"Libre"|"Disponible"/, name);
  }
  const ok = await view(manager(rows, claims)); assert.deepEqual([card(ok, 21).state, card(ok, 12).state, card(ok, 3).action.id, ok.roomsUnverified], ['free', 'later', 'accompany', false]);
  for (const placement of [null, scope({ enabled: false })]) { const { v } = await employee(payload(), { placement }); assert.deepEqual([card(v, 5).state, card(v, 5).action, card(v, 6).state], ['soon', null, 'unknown']); }
});

test('RM-TABLES-V2: open, reserve and closed stay distinct, promises remain visible in rooms that are not open', async () => {
  const rows = [seated('a', '19:30', [21]), row('e', '21:15', [22])];
  for (const [state, label, title] of [['reserve', 'En réserve', 'Salle en réserve'], ['closed', 'Fermée', 'Salle fermée']]) {
    const v = await view(manager(rows), { rooms: { v: state } });
    assert.deepEqual([card(v, 21).state, card(v, 22).status, card(v, 22).title, card(v, 22).detail, card(v, 1).state], ['seated', label, title, 'Attendus à 21:15 : Client e, 2 pers.', 'free']);
    assert.equal(v.filters.find(f => f.key === 'free').count, 5, 'une table promise plus tard dans une salle non ouverte n’est pas libre');
  }
  // Client déjà promis dans une salle en réserve attestée : le geste existant reste possible.
  const { v } = await employee(payload(), { rooms: { main: 'reserve' } }); assert.deepEqual([card(v, 5).action.id, card(v, 6).state], ['accompany', 'reserve']);
  // Fusion sur deux salles : l'état le moins favorable l'emporte.
  assert.equal(card(await view(manager([row('f', '21:15', [12, 21])]), { rooms: { v: 'closed' } }), 12).state, 'closed');
});

test('RM-TABLES-V2: flag off by default and the Reception is never mounted', async () => {
  const m = await all(), url = q => ({ location: { href: 'https://x.test/' + q } });
  assert.equal(m.RM_TABLES_V2_DEFAULT, false);
  assert.deepEqual([m.tablesV2Enabled(url('')), m.tablesV2Enabled(url('?tables=v2')), m.tablesV2Enabled(url(''), { approved: true }), m.tablesV2Enabled(url('?tables=historique'), { approved: true })], [false, false, true, false]);
  assert.equal(m.mountManagerTables(manager(), { container: {}, plan: () => PLAN }), null);
  assert.equal(m.mountManagerTables(manager([], { RestoReception: true }), { enabled: true, container: {}, plan: () => PLAN }), null);
  assert.equal(m.mountEmployeeTables({ RestoReception: true }, { enabled: true, container: {}, decodeDetails() {}, session: () => ({ payload: payload() }) }), null);
  for (const rights of [null, { ...RIGHTS, workPolicy: undefined }, { ...RIGHTS, rank: null, scopes: [], defaultScope: null }]) {
    assert.equal(m.mountEmployeeTables({}, { enabled: true, container: {}, decodeDetails() {}, session: () => rights && { fresh: true, payload: payload(rights) } }), null, 'l’interface actuelle reste en place');
  }
});

test('RM-TABLES-V2 raccord: manager ships DESK and station stays OFF, exact versions are cached, the employee post stays self-contained', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), html = read('v3-connected.html'), station = read('employee-station.html'), worker = read('sw.js');
  assert.match(html, /<meta name="restomanager-tables-v2" content="desk">/); assert.match(station, /<meta name="rm-employee-tables-v2" content="off">/);
  assert.equal(html.split('ui/tables-v2/').length, 3, 'deux points d’entrée, un seul actif selon la balise'); assert.match(worker, /-rmsec0304b-[\w-]*rmtv1-/);
  const { ASSETS } = require('../scripts/build-rm366-station.cjs'), seen = new Set();
  const walk = (file, ref, keep) => {
    if (seen.has(ref + keep)) return; seen.add(ref + keep);
    assert.ok(keep === 'sw' ? worker.includes(JSON.stringify(ref)) : ASSETS.includes(file), keep + ' : ' + ref);
    if (!file.endsWith('.mjs')) return;
    for (const [, value] of read(file).matchAll(/(?:from |import\(|new URL\()'(\.{1,2}\/[^']+)'/g)) {
      const next = path.posix.join(path.posix.dirname(file), value), name = next.split('?')[0];
      if (keep === 'poste' && name.endsWith('tables-connect.mjs')) continue; // page Responsable seulement
      walk(name, next, keep);
    }
  };
  walk('ui/tables-v2/tables-entry.mjs', html.match(/ui\/tables-v2\/tables-entry\.mjs\?v=[\w-]+/)[0], 'sw');
  walk('ui/tables-v2/desk-entry.mjs', html.match(/ui\/tables-v2\/desk-entry\.mjs\?v=[\w-]+/)[0], 'sw');
  assert.ok(worker.includes('"ui/tables-v2/desk.css?v=lf414desk5-lf454fs1"'));
  walk('ui/tables-v2/tables-station.mjs', 'ui/tables-v2/tables-station.mjs?v=rmtv1', 'poste');
  assert.ok(seen.size > 20);
  // Le poste ne transmet jamais son jeton à l'écran, et le détruit avant de vider sa racine.
  const post = read('ui/employee/rm-employee-station.mjs');
  assert.match(post, /generation:sessionSeal/); assert.doesNotMatch(post, /generation:session[,}]/);
  assert.ok(post.slice(post.indexOf('function hideFloor()'), post.indexOf('function clearSnapshot()')).includes('tables?.close();')); assert.match(post, /function clearSnapshot\(\) \{\s*hideFloor\(\);/);
});
