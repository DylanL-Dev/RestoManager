'use strict';
// LF-CDF-01 B1R1 — probes de relecture (Oscar, Victor, Emma) sur la façade B1 et le contrôleur.
// Hôte SIMULÉ : tests/fixtures/cdf-host-mock.cjs (MOCK identifié). Instantané par le vrai liveSnapshot.
const test = require('node:test');
const assert = require('node:assert/strict');
const {createHostMock} = require('./fixtures/cdf-host-mock.cjs');

const load = () => import('../ui/coupdefeu/cdf-host-adapter.mjs');
const rel = () => import('../ui/coupdefeu/cdf-release.mjs?v=lfcdf-r1');

async function on(opts = {}) {
  const m = await load();
  const h = createHostMock(opts);
  const clock = {wall: Date.parse('2027-01-01T19:00:00Z'), mono: 1000};
  h.win.RestoCdfB1 = 1;
  h.win.RestoLastSyncAt = 'sync-1';
  // B1R2 : preuve de resynchronisation explicite (doublure du contrat hôte B3), aucune par défaut.
  h.proof = null;
  const a = m.createManagerHostAdapter({win: h.win, readPlan: h.readPlan, enabled: true, now: () => clock.wall, monotonic: () => clock.mono,
    resyncProof: () => h.proof});
  return {m, h, a, clock};
}
/** Clé de service du contrat (identique à frameKey de cdf-release.mjs) — calculée ici pour ne pas dépendre de l'export. */
const frameOf = snap => { const sv = snap?.service; const day = snap?.capacityService?.day ?? snap?.now?.date ?? null;
  return sv ? JSON.stringify(['service', day, sv.key ?? null, sv.start ?? null, sv.end ?? null]) : JSON.stringify(['none', day]); };
const tick = (clock, ms) => { clock.wall += ms; clock.mono += ms; };
let seq = 0;
/** Resynchronisation complète : démarrée maintenant, appliquée 10 ms plus tard, preuve explicite. */
const resync = ({h, a, m, clock}) => {
  tick(clock, 10); const startedMono = clock.mono;
  h.win.RestoLastSyncAt = `sync-r${++seq}`; h.win.RestoSharedReservations = [...h.win.RestoSharedReservations];
  tick(clock, 10);
  h.proof = {seq, startedMono, completedMono: clock.mono, contextRef: h.win.RestoNotificationContext,
    tenant: h.win.RestoNotificationContext.restaurantId, actor: h.win.RestoNotificationContext.userId, frame: frameOf(a.read())};
};

// ---------- (1) OFF dynamique ----------
test('B1R1-1 probe : drapeau 0 après montage ⇒ confirmation refusée, aucun appel serveur', async () => {
  const {h, a} = await on();
  const opened = a.controller.open('res-a');
  assert.equal(opened.ok, true);
  h.win.RestoCdfB1 = 0;
  const r = await a.controller.confirm(opened.ticket);
  assert.equal(r.ok, false); assert.equal(r.code, 'context');
  assert.equal(h.calls.length, 0);
  assert.equal(a.read().loaded, false); assert.equal(a.session(), null);
  assert.equal(a.can.install, false); assert.equal(a.can.inspect, false);
  assert.equal(a.controller.open('res-a').ok, false);
});

test('B1R1-1 OFF puis ON : nouvelle génération, ancien ticket refusé, nouvelle ouverture possible', async () => {
  const {h, a} = await on();
  const s1 = a.session();
  const old = a.controller.open('res-a');
  h.win.RestoCdfB1 = 0;
  h.win.RestoCdfB1 = 1; // aucun appel entre les deux : la façade a capté les deux écritures
  assert.notEqual(a.session(), s1);
  assert.equal((await a.controller.confirm(old.ticket)).code, 'context');
  assert.equal(h.calls.length, 0);
  const fresh = a.controller.open('res-a');
  assert.equal(fresh.ok, true);
  assert.equal((await a.controller.confirm(fresh.ticket)).ok, true);
  assert.equal(h.calls.length, 1);
});

test('B1R1-1 OFF pendant la réponse ⇒ à vérifier sans reçu ; reçu obtenu avant OFF invalidé même après ON', async () => {
  {
    const {h, a} = await on();
    h.win.quickResult = () => { h.win.RestoCdfB1 = 0; return h.V2; };
    const r = await a.controller.confirm(a.controller.open('res-a').ticket);
    assert.equal(r.code, 'verify'); assert.equal(r.receipt, null);
  }
  const {h, a} = await on();
  const r = await a.controller.confirm(a.controller.open('res-a').ticket);
  h.win.setRow('res-a', {status: 'released', editVersion: h.V2});
  assert.equal(a.controller.undoAvailable(r.receipt), true);
  h.win.RestoCdfB1 = 0; h.win.RestoCdfB1 = 1;
  assert.equal(a.controller.undoAvailable(r.receipt), false);
  assert.equal((await a.controller.undo(r.receipt)).ok, false);
  assert.equal(h.calls.filter(c => c[1]?.undo).length, 0);
});

test('B1R1-1 OFF détecté à la lecture même si le drapeau est supprimé puis recréé', async () => {
  const {h, a} = await on();
  const old = a.controller.open('res-a');
  delete h.win.RestoCdfB1;
  assert.equal(a.session(), null);           // lecture : OFF observé ⇒ nouvelle génération
  h.win.RestoCdfB1 = 1;
  assert.equal((await a.controller.confirm(old.ticket)).code, 'context');
  assert.equal(h.calls.length, 0);
});

test('B1R1-1 destroy : le drapeau redevient une valeur simple, plus aucune capture', async () => {
  const {h, a} = await on();
  a.destroy();
  const d = Object.getOwnPropertyDescriptor(h.win, 'RestoCdfB1');
  assert.equal(d.value, 1); assert.equal(typeof d.get, 'undefined');
});

// ---------- (2) pas de réémission après résultat incertain ----------
test('B1R1-2 probe : TypeError ⇒ à vérifier ; même projection ⇒ nouvelle opération refusée, 1 seul appel RPC', async () => {
  const {h, a} = await on();
  h.win.RestoCommitSharedQuickRelease = async args => { h.calls.push(['quick', args]); throw new TypeError('Failed to fetch'); };
  const r1 = await a.controller.confirm(a.controller.open('res-a').ticket);
  assert.equal(r1.code, 'verify');
  const again = a.controller.open('res-a');
  assert.equal(again.ok, false); assert.equal(again.code, 'resync');
  assert.equal(a.controller.availability('res-a').reason, 'resync');
  assert.equal(a.controller.open('res-b').code, 'resync'); // aucune autre opération non plus
  assert.equal(h.calls.length, 1);
});

test('B1R1-2 preuve réelle (synchronisation serveur fraîche) ⇒ verrou levé, pas de verrou permanent ni de réémission auto', async () => {
  const env = await on(), {h, a} = env;
  let fail = true;
  h.win.RestoCommitSharedQuickRelease = async args => { h.calls.push(['quick', args]); if (fail) throw new TypeError('Failed to fetch'); return h.V2; };
  await a.controller.confirm(a.controller.open('res-a').ticket);
  // Données relues mais synchronisation non fraîche : toujours refusé.
  h.win.RestoSyncState = 'error'; resync(env);
  assert.equal(a.controller.open('res-a').ok, false);
  h.win.RestoSyncState = 'ok';
  assert.equal(a.controller.open('res-a').ok, true, 'preuve explicite fraîche ⇒ levée');
  assert.equal(h.calls.length, 1, 'aucune réémission automatique');
  fail = false;
  const r = await a.controller.confirm(a.controller.open('res-a').ticket); // nouveau geste explicite
  assert.equal(r.ok, true); assert.equal(h.calls.length, 2);
});

test('B1R1-2 révision seule inchangée, même liste, même horodatage ⇒ toujours refusé', async () => {
  const {h, a} = await on();
  h.win.RestoCommitSharedQuickRelease = async () => { throw new TypeError('Failed to fetch'); };
  await a.controller.confirm(a.controller.open('res-a').ticket);
  h.win.RestoServiceRevision = 'rev-2'; // sans nouvel horodatage serveur : pas une preuve
  assert.equal(a.controller.open('res-a').code, 'resync');
});

test('B1R1-2 contrôleur générique : révision ou liste nouvelle ne suffit plus (B1R2) ; preuve explicite exigée', async () => {
  const {createReleaseController} = await rel();
  const row = {id: 'r', status: 'seated', editVersion: 'e1', tableIds: ['t1'], tables: [1]};
  let snap = {loaded: true, fresh: true, scope: JSON.stringify(['tenant-a', 'user-a']), revision: 'rv1', reservations: [row], service: null, now: {date: '2027-01-01'}};
  const calls = [];
  const win = {navigator: {onLine: true}, RestoSupabaseReady: true, RestoNotificationContext: {role: 'fb_admin', restaurantId: 'tenant-a', userId: 'user-a'},
    RestoExpressSnapshotRestaurantId: 'tenant-a', RestoServiceCapabilities: {}, ReservationEngine: {transition: () => ({valid: true})},
    RestoChangeSharedStatus: async () => { calls.push(1); throw Error('coupure'); }};
  let mono = 100, proof = null;
  const c = createReleaseController({win, read: () => snap, session: () => 's', monotonic: () => mono, resyncProof: () => proof});
  assert.equal((await c.confirm(c.open('r').ticket)).code, 'verify');
  assert.equal(c.open('r').code, 'resync');
  snap = {...snap, revision: 'rv2', reservations: [...snap.reservations]};
  assert.equal(c.open('r').code, 'resync', 'B1R2 : pas de repli faible');
  mono = 110;
  proof = {seq: 1, startedMono: 105, completedMono: 108, scope: snap.scope, session: 's', frame: frameOf(snap), tenant: 'tenant-a', actor: 'user-a'};
  assert.equal(c.open('r').ok, true);
  assert.equal(calls.length, 1);
});

test('B1R1-2 annulation incertaine ⇒ même verrou jusqu’à la preuve', async () => {
  const {h, a} = await on();
  const r = await a.controller.confirm(a.controller.open('res-a').ticket);
  h.win.setRow('res-a', {status: 'released', editVersion: h.V2});
  h.win.RestoCommitSharedQuickRelease = async args => { h.calls.push(['quick', args]); throw new TypeError('Failed to fetch'); };
  assert.equal((await a.controller.undo(r.receipt)).code, 'verify');
  assert.equal(a.controller.open('res-b').code, 'resync');
  assert.equal(h.calls.length, 2);
});

// ---------- (3) fenêtre monotone et conservatrice ----------
test('B1R1-3 probe : recul d’horloge de 60 s après 6,9 s ⇒ aucune prolongation', async () => {
  const {h, a, clock} = await on();
  const r = await a.controller.confirm(a.controller.open('res-a').ticket);
  h.win.setRow('res-a', {status: 'released', editVersion: h.V2});
  tick(clock, 6900);
  assert.equal(a.controller.undoAvailable(r.receipt), true);
  clock.wall -= 60000;
  assert.equal(a.controller.undoAvailable(r.receipt), false);
  clock.mono += 50; // même en restant dans la fenêtre monotone
  assert.equal(a.controller.undoAvailable(r.receipt), false);
});

test('B1R1-3 limite 7 s depuis la DEMANDE sur chaque horloge (murale figée ou monotone figée)', async () => {
  for (const advance of [c => { c.mono += 7000; }, c => { c.wall += 7000; }, c => { c.wall += 3500; c.mono += 7000; }]) {
    const {h, a, clock} = await on();
    let sentAt;
    h.win.quickResult = () => { sentAt = {...clock}; tick(clock, 800); return h.V2; }; // réponse reçue 0,8 s après l’envoi
    const r = await a.controller.confirm(a.controller.open('res-a').ticket);
    assert.equal(r.receipt.expiresAt - r.receipt.startedAt, 7000);
    assert.ok(r.receipt.startedAt <= sentAt.wall, 'origine = demande, pas réponse');
    h.win.setRow('res-a', {status: 'released', editVersion: h.V2});
    clock.wall = r.receipt.startedAt; clock.mono = sentAt.mono; advance(clock);
    assert.equal(a.controller.undoAvailable(r.receipt), false);
  }
});

// ---------- (4) rafraîchissement asynchrone réel ----------
test('B1R1-4 probe : réponse avec version, instantané encore « installé » ; released exact +1 s ⇒ Annuler valable', async () => {
  const env = await on(), {h, a, clock} = env;
  const r = await a.controller.confirm(a.controller.open('res-a').ticket);
  assert.ok(r.receipt);
  assert.equal(a.controller.undoAvailable(r.receipt), false, 'projection pas encore validée');
  tick(clock, 1000);
  h.win.setRow('res-a', {status: 'released', editVersion: h.V2}); resync(env);
  assert.equal(a.controller.undoAvailable(r.receipt), true);
});

test('B1R1-4 projection tardive (7 s+), version différente, table réoccupée, révocation, reconnexion ⇒ jamais d’Annuler', async () => {
  const cases = [
    (h, c) => { tick(c, 7100); h.win.setRow('res-a', {status: 'released', editVersion: h.V2}); },
    h => h.win.setRow('res-a', {status: 'released', editVersion: '33333333-3333-4333-8333-333333333333'}),
    h => { h.win.setRow('res-a', {status: 'released', editVersion: h.V2}); h.win.setRow('res-b', {tables: [14], tableIds: [h.T14]}); },
    h => { h.win.setRow('res-a', {status: 'released', editVersion: h.V2}); h.win.RestoNotificationContext = {role: 'server', restaurantId: 'tenant-a', userId: 'user-a'}; },
    h => { h.win.login('tenant-a', 'user-a'); h.win.setRow('res-a', {status: 'released', editVersion: h.V2}); },
    h => { h.win.setRow('res-a', {status: 'released', editVersion: h.V2}); h.win.RestoSyncState = 'error'; }
  ];
  for (const mutate of cases) {
    const {h, a, clock} = await on();
    const r = await a.controller.confirm(a.controller.open('res-a').ticket);
    mutate(h, clock);
    assert.equal(a.controller.undoAvailable(r.receipt), false, String(mutate));
  }
});

// ---------- (5) UUID strict côté Responsable ----------
test('B1R1-5 façade Responsable : version non UUID ⇒ libérée sans reçu (générique conservé ailleurs)', async () => {
  const {h, a} = await on();
  for (const v of ['ver-released-1', 'not-a-uuid', '11111111111141118111111111111111']) {
    const x = await on();
    x.h.win.quickResult = () => v;
    const r = await x.a.controller.confirm(x.a.controller.open('res-a').ticket);
    assert.equal(r.ok, true); assert.equal(r.receipt, null, v);
  }
  assert.ok((await a.controller.confirm(a.controller.open('res-a').ticket)).receipt, 'UUID serveur ⇒ reçu');
  void h;
  // Le contrôleur générique (fixtures historiques) accepte toujours une chaîne non vide.
  const {createReleaseController} = await rel();
  assert.equal(typeof createReleaseController, 'function');
});

test('B1R1 aucun minuteur créé par la façade ni par le contrôleur (départ manuel, pas d’extension)', async () => {
  const saved = {st: global.setTimeout, si: global.setInterval};
  let timers = 0;
  global.setTimeout = (...x) => { timers++; return saved.st(...x); };
  global.setInterval = (...x) => { timers++; return saved.si(...x); };
  try {
    const {h, a} = await on();
    h.win.RestoCdfB1 = 0; h.win.RestoCdfB1 = 1;
    const r = await a.controller.confirm(a.controller.open('res-a').ticket);
    a.controller.undoAvailable(r.receipt);
    assert.equal(timers, 0);
  } finally { global.setTimeout = saved.st; global.setInterval = saved.si; }
});

// ---------- API d'affichage (nouvelle en B1R1) ----------
test('B1R1-3/4 undoRemainingMs : restant depuis la demande, 0 si recul, projection non validée ou hors fenêtre', async () => {
  const {h, a, clock} = await on();
  const {isServerUuid} = await load();
  assert.equal(isServerUuid(h.V2), true); assert.equal(isServerUuid('ver-released-1'), false);
  const r = await a.controller.confirm(a.controller.open('res-a').ticket);
  assert.equal(a.controller.undoRemainingMs(r.receipt), 0, 'projection pas encore validée');
  tick(clock, 1000);
  h.win.setRow('res-a', {status: 'released', editVersion: h.V2});
  assert.equal(a.controller.undoRemainingMs(r.receipt), 6000);
  tick(clock, 5900);
  assert.equal(a.controller.undoRemainingMs(r.receipt), 100);
  clock.wall -= 60000;
  assert.equal(a.controller.undoRemainingMs(r.receipt), 0);
});
