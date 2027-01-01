'use strict';
// LF-CDF-01 B1 — façade Responsable sur le vrai hôte Express (local, OFF).
// Hôte SIMULÉ : tests/fixtures/cdf-host-mock.cjs (MOCK identifié). L'instantané passe par le vrai
// liveSnapshot() de service-v3-express-data.mjs et les écritures par le vrai contrôleur A1R3.
const test = require('node:test');
const assert = require('node:assert/strict');
const {createHostMock} = require('./fixtures/cdf-host-mock.cjs');

const load = () => import('../ui/coupdefeu/cdf-host-adapter.mjs');
const rel = () => import('../ui/coupdefeu/cdf-release.mjs?v=lfcdf-r1');

async function on(opts = {}, clock = {t: Date.parse('2027-01-01T19:00:00Z')}) {
  const m = await load();
  const h = createHostMock(opts);
  h.win.RestoCdfB1 = 1;
  const a = m.createManagerHostAdapter({win: h.win, readPlan: h.readPlan, enabled: true, now: () => clock.t});
  return {m, h, a, clock};
}
const releasedAt = (h, id, version) => h.win.setRow(id, {status: 'released', editVersion: version});

test('B1 OFF : sans enabled:true ET drapeau RestoCdfB1===1, aucune façade ni écouteur', async () => {
  const m = await load();
  for (const [enabled, flag] of [[false, 1], [true, undefined], [true, 0], ['true', 1], [1, 1]]) {
    const h = createHostMock();
    if (flag !== undefined) h.win.RestoCdfB1 = flag;
    assert.equal(m.createManagerHostAdapter({win: h.win, readPlan: h.readPlan, enabled}), null, `${enabled}/${flag}`);
    assert.equal(h.win.listenerCount(), 0);
  }
  const h = createHostMock();
  let mounted = 0;
  assert.equal(m.mountManagerPosteCommande({}, {win: h.win, readPlan: h.readPlan, mountView: () => { mounted++; }}), null);
  assert.equal(mounted, 0);
});

test('B1 autorité : seul fb_admin serveur, même tenant que l’instantané, hors Réception', async () => {
  const m = await load();
  const cases = [
    h => { h.win.RestoNotificationContext.role = 'server'; },
    h => { h.win.RestoNotificationContext.role = 'manager'; },
    h => { h.win.RestoReception = true; },
    h => { h.win.RestoExpressSnapshotRestaurantId = 'tenant-b'; },
    h => { h.win.RestoNotificationContext.userId = ''; },
    h => { h.win.RestoNotificationContext = null; }
  ];
  for (const mutate of cases) {
    const h = createHostMock(); h.win.RestoCdfB1 = 1; mutate(h);
    assert.equal(m.createManagerHostAdapter({win: h.win, readPlan: h.readPlan, enabled: true}), null);
  }
});

test('B1 lecture : vrai liveSnapshot (scope, fresh, révision, lignes canoniques) ; révocation ⇒ vide', async () => {
  const {h, a} = await on();
  const s = a.read();
  assert.equal(s.loaded, true); assert.equal(s.fresh, true);
  assert.equal(s.scope, JSON.stringify(['tenant-a', 'user-a']));
  assert.equal(s.revision, 'rev-1');
  assert.deepEqual(s.reservations.find(r => r.id === 'res-a').tableIds, [h.T14]);
  h.win.RestoNotificationContext = {role: 'server', restaurantId: 'tenant-a', userId: 'user-a'};
  const e = a.read();
  assert.equal(e.loaded, false); assert.equal(e.scope, null); assert.equal(e.reservations.length, 0);
  assert.equal(a.session(), null);
  assert.equal(a.controller.open('res-a').ok, false);
});

test('B1 session : nouvel objet de contexte (même compte) ⇒ nouveau jeton, ticket ouvert refusé', async () => {
  const {h, a} = await on();
  const s1 = a.session();
  const opened = a.controller.open('res-a');
  assert.equal(opened.ok, true);
  h.win.login('tenant-a', 'user-a');
  assert.notEqual(a.session(), s1);
  const r = await a.controller.confirm(opened.ticket);
  assert.equal(r.ok, false); assert.equal(r.code, 'context');
  assert.equal(h.calls.length, 0);
});

test('B1 événement de contexte : écouteurs avertis (contextChanged) et génération invalidée', async () => {
  const {h, a} = await on();
  const seen = [];
  a.subscribe(d => seen.push(d.contextChanged));
  const opened = a.controller.open('res-a');
  h.win.dispatch('restomanager:supabase-snapshot');
  h.win.dispatch('restomanager:notification-context');
  assert.deepEqual(seen, [false, true]);
  const r = await a.controller.confirm(opened.ticket);
  assert.equal(r.code, 'context'); assert.equal(h.calls.length, 0);
});

test('B1 quick_release_v1 : id, version et UUID canoniques au geste ; reçu exact, UI 7 s ≤ serveur 8 s', async () => {
  const {h, a, clock} = await on();
  const {UNDO_UI_MS, SERVER_UNDO_MS} = await rel();
  assert.ok(UNDO_UI_MS <= SERVER_UNDO_MS);
  const opened = a.controller.open('res-a');
  assert.equal(opened.path, 'quick_release_v1'); assert.equal(opened.atomic, true);
  const r = await a.controller.confirm(opened.ticket);
  assert.equal(r.ok, true);
  assert.deepEqual(h.calls, [['quick', {reservationId: 'res-a', version: h.V1, tableIds: [h.T14]}]]);
  assert.equal(r.receipt.releaseVersion, h.V2);
  assert.equal(r.receipt.tenant, 'tenant-a'); assert.equal(r.receipt.actor, 'user-a');
  assert.equal(r.receipt.expiresAt - r.receipt.startedAt, 7000);
  releasedAt(h, 'res-a', h.V2);
  assert.equal(a.controller.undoAvailable(r.receipt), true);
  clock.t += 7000;
  assert.equal(a.controller.undoAvailable(r.receipt), false);
});

test('B1 aucun reçu synthétique : null, vide, même version, capacité retirée pendant l’envoi', async () => {
  const variants = [
    h => { h.win.quickResult = () => null; },
    h => { h.win.quickResult = () => ''; },
    h => { h.win.quickResult = args => args.version; },
    h => { h.win.quickResult = () => { h.win.RestoServiceCapabilities = {}; return h.V2; }; }
  ];
  for (const v of variants) {
    const {h, a} = await on();
    v(h);
    const r = await a.controller.confirm(a.controller.open('res-a').ticket);
    assert.equal(r.ok, true); assert.equal(r.receipt, null);
    assert.equal(a.controller.undoAvailable(r.receipt), false);
    assert.equal((await a.controller.undo(r.receipt)).ok, false);
    assert.equal(h.calls.filter(c => c[1]?.undo).length, 0);
  }
});

test('B1 chemin canonique sans quick_release : RestoChangeSharedStatus seated→released, non atomique, sans Annuler', async () => {
  const {h, a} = await on({quick: false});
  const opened = a.controller.open('res-a');
  assert.equal(opened.path, 'canonical'); assert.equal(opened.atomic, false); assert.equal(opened.undo, false);
  const r = await a.controller.confirm(opened.ticket);
  assert.equal(r.ok, true); assert.equal(r.receipt, null);
  assert.deepEqual(h.calls, [['status', 'res-a', 'released']]);
});

test('B1 résultat incertain (réseau, erreur sans code) ⇒ à vérifier, un seul appel, aucun reçu ; refus codé ⇒ refus', async () => {
  for (const err of [new TypeError('Failed to fetch'), Error('coupure'), Object.assign(Error('x'), {code: ''})]) {
    const {h, a} = await on();
    h.win.RestoCommitSharedQuickRelease = async args => { h.calls.push(['quick', args]); throw err; };
    const r = await a.controller.confirm(a.controller.open('res-a').ticket);
    assert.equal(r.code, 'verify'); assert.equal(r.receipt, null); assert.equal(h.calls.length, 1);
  }
  const {h, a} = await on();
  h.win.RestoCommitSharedQuickRelease = async () => { throw Object.assign(Error('Action réservée.'), {code: '42501'}); };
  const r = await a.controller.confirm(a.controller.open('res-a').ticket);
  assert.equal(r.code, 'server'); assert.match(r.message, /réservée/);
});

test('B1 revalidation au geste : version, UUID, statut, révision, fraîcheur, en ligne, révocation', async () => {
  const mutations = [
    [h => h.win.setRow('res-a', {editVersion: 'autre'}), 'changed'],
    [h => h.win.setRow('res-a', {tableIds: ['aaaaaaaa-0000-4000-8000-000000000099']}), 'changed'],
    [h => h.win.setRow('res-a', {status: 'released'}), 'changed'],
    [h => { h.win.RestoServiceRevision = 'rev-2'; }, 'changed'],
    [h => { h.win.RestoSyncState = 'error'; }, 'offline'],
    [h => { h.win.navigator.onLine = false; }, 'offline'],
    [h => { h.win.RestoSupabaseReady = false; }, 'offline'],
    [h => { h.win.RestoNotificationContext = {role: 'server', restaurantId: 'tenant-a', userId: 'user-a'}; }, 'context'],
    [h => h.win.login('tenant-b', 'user-a'), 'context']
  ];
  for (const [mutate, code] of mutations) {
    const {h, a} = await on();
    const opened = a.controller.open('res-a');
    mutate(h);
    const r = await a.controller.confirm(opened.ticket);
    assert.equal(r.ok, false); assert.equal(r.code, code, String(mutate));
    assert.equal(h.calls.length, 0);
  }
});

test('B1 après réponse : contexte passé à B ⇒ à vérifier, aucun reçu de A', async () => {
  const {h, a} = await on();
  h.win.quickResult = () => { h.win.login('tenant-b', 'user-b'); return h.V2; };
  const r = await a.controller.confirm(a.controller.open('res-a').ticket);
  assert.equal(r.code, 'verify'); assert.equal(r.receipt, null);
});

test('B1 annulation : reçu de A refusé après reconnexion, même si retour au même compte', async () => {
  const {h, a} = await on();
  const r = await a.controller.confirm(a.controller.open('res-a').ticket);
  releasedAt(h, 'res-a', h.V2);
  assert.equal(a.controller.undoAvailable(r.receipt), true);
  h.win.login('tenant-b', 'user-a');
  h.win.login('tenant-a', 'user-a');
  assert.equal(a.controller.undoAvailable(r.receipt), false);
  assert.equal((await a.controller.undo(r.receipt)).code, 'expired');
});

test('B1 capacités can.* relues à chaque accès (pas de valeur figée)', async () => {
  const {h, a} = await on();
  assert.equal(a.can.install, true); assert.equal(a.can.walkIn, true);
  h.win.RestoSupabaseReady = false;
  assert.equal(a.can.install, false);
  h.win.RestoSupabaseReady = true;
  h.win.RestoPlacement = {capabilities: () => ({seat: false, walkIn: false})};
  assert.equal(a.can.install, false); assert.equal(a.can.walkIn, false);
  h.win.RestoPlacement = {capabilities: () => { throw Error('x'); }};
  assert.equal(a.can.install, false);
});

test('B1 accompagnement : verdict hôte ; projection annoncée sans passerelle ⇒ bloqué', async () => {
  const {h, a} = await on();
  const row = {id: 'res-w', status: 'arrived'};
  assert.equal(a.claimOf(row), null);
  h.win.RestoServiceCapabilities = {quick_release: 1, escort_hold: 1};
  assert.equal(a.claimOf(row), 'other');
  h.win.RestoPlacementGateway = {escortClaimsVerdict: (s, ids) => ids.includes('res-w') ? 'CLAIMED_ELSEWHERE' : null};
  assert.equal(a.claimOf(row), 'other');
  assert.equal(a.claimOf({id: 'res-z', status: 'arrived'}), null);
});

test('B1 départ manuel seulement : aucun minuteur créé par la façade ni par la confirmation', async () => {
  const saved = {st: global.setTimeout, si: global.setInterval};
  let timers = 0;
  global.setTimeout = (...x) => { timers++; return saved.st(...x); };
  global.setInterval = (...x) => { timers++; return saved.si(...x); };
  try {
    const {h, a} = await on();
    a.read(); a.controller.availability('res-a');
    await a.controller.confirm(a.controller.open('res-a').ticket);
    assert.equal(timers, 0);
    assert.equal(h.calls.length, 1);
  } finally { global.setTimeout = saved.st; global.setInterval = saved.si; }
});

test('B1 montage : vue injectée, contexte ⇒ invalidate puis update ; destroy retire tous les écouteurs', async () => {
  const m = await load();
  const h = createHostMock(); h.win.RestoCdfB1 = 1;
  const log = [];
  const view = {update: () => log.push('update'), invalidate: o => log.push(['invalidate', o.identity]), destroy: () => log.push('destroy')};
  let opts;
  const mounted = m.mountManagerPosteCommande({}, {win: h.win, readPlan: h.readPlan, enabled: true, mountView: (root, o) => { opts = o; return view; }});
  assert.ok(mounted);
  assert.equal(opts.employee, false);
  assert.equal(opts.controller, mounted.adapter.controller);
  h.win.dispatch('online');
  h.win.dispatch('restomanager:notification-context');
  assert.deepEqual(log, ['update', ['invalidate', null], 'update']);
  mounted.destroy();
  assert.equal(h.win.listenerCount(), 0);
  assert.equal(mounted.adapter.session(), null);
});
