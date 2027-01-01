'use strict';
// LF-CDF-01 B2 (verrou résiduel de la façade) — probe Victor/Oscar : RPC A suspendue, démontage/remontage
// dans la même fenêtre sur l'ancienne version, nouveau contrôleur ⇒ jamais de 2e RPC avant le retour de A.
// Hôte SIMULÉ : tests/fixtures/cdf-host-mock.cjs (MOCK identifié). La preuve de resynchronisation et
// le registre injecté sont des doublures du contrat B3 (NON APPLIQUÉ) : l'hôte actuel n'expose ni l'un ni l'autre.
const test = require('node:test');
const assert = require('node:assert/strict');
const {createHostMock} = require('./fixtures/cdf-host-mock.cjs');

const load = () => import('../ui/coupdefeu/cdf-host-adapter.mjs');
const rel = () => import('../ui/coupdefeu/cdf-release.mjs?v=lfcdf-r1');

const frameOf = snap => { const sv = snap?.service; const day = snap?.capacityService?.day ?? snap?.now?.date ?? null;
  return sv ? JSON.stringify(['service', day, sv.key ?? null, sv.start ?? null, sv.end ?? null]) : JSON.stringify(['none', day]); };
const tick = (clock, ms) => { clock.wall += ms; clock.mono += ms; };
let seqN = 1000;
/** Registre minimal écrit ici, selon l'interface du contrat B3 (peek/entry/clear/lastSeq/consume) : ne dépend d'aucun export. */
function plainLedger() {
  const entries = new Map(); let last = -Infinity, writes = 0;
  return {get writes() { return writes; }, peek: id => entries.get(id) ?? null,
    entry(id) { writes++; if (!entries.has(id)) entries.set(id, {awaiting: null, rows: new Map()}); return entries.get(id); },
    clear: id => { entries.delete(id); }, lastSeq: () => last, consume: q => { if (q > last) last = q; }};
}

/** Adaptateur sur une fenêtre donnée (remontage : même `win`, même horloge). */
async function adapterOn(env, extra = {}) {
  const m = await load();
  return m.createManagerHostAdapter({win: env.h.win, readPlan: env.h.readPlan, enabled: true, now: () => env.clock.wall,
    monotonic: () => env.clock.mono, resyncProof: () => env.h.proof, ...extra});
}
async function on(opts = {}, extra = {}) {
  const h = createHostMock(opts);
  h.win.RestoCdfB1 = 1; h.win.RestoLastSyncAt = 100; h.proof = null;
  const env = {h, clock: {wall: Date.parse('2027-01-01T19:00:00Z'), mono: 1000}};
  env.a = await adapterOn(env, extra);
  return env;
}
/** Preuve au format du contrat B3, démarrée maintenant, pour le contexte COURANT. */
const proofNow = ({h, a, clock}, over = {}) => ({seq: ++seqN, startedMono: clock.mono, completedMono: clock.mono,
  contextRef: h.win.RestoNotificationContext, tenant: h.win.RestoNotificationContext.restaurantId,
  actor: h.win.RestoNotificationContext.userId, frame: frameOf(a.read()), ...over});
const code = (a, id = 'res-b') => a.controller.open(id).code ?? 'opened';
const failTransport = h => { h.win.RestoCommitSharedQuickRelease = async args => { h.calls.push(['quick', args]); throw new TypeError('Failed to fetch'); }; };
const restoreQuick = h => { h.win.RestoCommitSharedQuickRelease = async args => { h.calls.push(['quick', args]); return h.win.quickResult(args); }; };
const releaseA = async a => a.controller.confirm(a.controller.open('res-a').ticket);


const deferred = () => { let resolve, reject; const p = new Promise((a, b) => { resolve = a; reject = b; }); return {p, resolve, reject}; };
/** RPC A suspendue jusqu'à gate.resolve / gate.reject. */
function suspend(h) { const gate = deferred(); h.win.RestoCommitSharedQuickRelease = async args => { h.calls.push(['quick', args]); return gate.p; }; return gate; }
async function remount(env) { env.a.destroy(); env.h.win.RestoCdfB1 = 1; return adapterOn(env); }
const flush = () => new Promise(r => setImmediate(r));

test('B2-v probe : RPC A suspendue, destroy/remount sur ancienne version ⇒ le nouveau contrôleur ne peut ni ouvrir ni confirmer (0 2e RPC)', async () => {
  const env = await on(); const {h} = env;
  const gate = suspend(h);
  const t = env.a.controller.open('res-a');
  const first = env.a.controller.confirm(t.ticket);
  await flush();
  const b = await remount(env);
  assert.equal(b.read().reservations.find(r => r.id === 'res-a').editVersion, h.V1, 'projection encore ancienne');
  const o = b.controller.open('res-a');
  assert.equal(o.ok, false); assert.equal(o.code, 'inflight'); // B2R1 : aucun ACK ⇒ « en cours », pas « enregistré »
  assert.equal(b.controller.availability('res-a').reason, 'inflight');
  assert.equal(b.controller.settlingRow('res-a'), true); assert.equal(b.controller.inflight('res-a'), true);
  assert.equal(code(b, 'res-b'), 'opened', 'les autres lignes restent utilisables');
  assert.equal(h.calls.length, 1, 'aucun second RPC avant le retour de A');
  gate.resolve(h.V2);
  await first;
  assert.equal(h.calls.length, 1);
});

test('B2-v dette en vol : ni projection ni preuve (même postérieure) ne la résolvent', async () => {
  const env = await on(); const {h, clock} = env;
  const gate = suspend(h);
  const first = env.a.controller.confirm(env.a.controller.open('res-a').ticket);
  await flush();
  const b = await remount(env);
  tick(clock, 10);
  h.proof = proofNow({...env, a: b});                          // preuve démarrée après l'envoi, en vol
  h.win.setRow('res-a', {status: 'released', editVersion: h.V2}); // projection « exacte » avant la réponse
  assert.equal(b.controller.settlingRow('res-a'), true, 'réponse inconnue : rien ne résout');
  h.win.setRow('res-a', {status: 'seated', editVersion: h.V1});
  h.win.RestoSharedReservations = h.win.RestoSharedReservations.filter(r => r.id !== 'res-a');
  assert.equal(b.controller.settlingRow('res-a'), true, 'projection partielle : rien ne résout');
  h.win.RestoSharedReservations = createHostMock().win.RestoSharedReservations;
  assert.equal(code(b, 'res-a'), 'inflight');
  gate.resolve(h.V2); await first;
  assert.equal(h.calls.length, 1);
});

test('B2-v ACK de A reçu hors montage : état de A mis à jour (dette de ligne), rien d’annulable, nouveau montage toujours verrouillé', async () => {
  const env = await on(); const {h, clock} = env;
  const gate = suspend(h);
  const first = env.a.controller.confirm(env.a.controller.open('res-a').ticket);
  await flush();
  const b = await remount(env);
  gate.resolve(h.V2);
  const r = await first;
  assert.equal(r.ok, false); assert.equal(r.code, 'verify', 'montage détruit : réponse à vérifier, jamais un succès affichable');
  assert.equal(r.receipt, null);
  assert.equal(code(b, 'res-a'), 'resync');
  assert.equal(b.controller.settlingRow('res-a'), true);
  // Seule une preuve démarrée APRÈS la réponse résout.
  tick(clock, 5); h.proof = proofNow({...env, a: b});
  assert.equal(code(b, 'res-a'), 'opened');
  assert.equal(h.calls.length, 1, 'aucune réémission automatique');
});

test('B2-v refus certain de A (hors montage) : ne lève QUE le verrou exact de cette ligne', async () => {
  const env = await on(); const {h} = env;
  assert.equal((await env.a.controller.confirm(env.a.controller.open('res-b').ticket)).ok, true); // tombstone res-b
  const gate = suspend(h);
  const first = env.a.controller.confirm(env.a.controller.open('res-a').ticket);
  await flush();
  const b = await remount(env);
  assert.equal(code(b, 'res-a'), 'inflight');
  gate.reject(Object.assign(Error('Ce client n’est plus installé sur ces tables.'), {code: '40001'}));
  const r = await first;
  assert.equal(r.ok, false);
  assert.equal(b.controller.settlingRow('res-a'), false, 'refus sûr : l’entrée exacte est retirée');
  assert.equal(b.controller.settlingRow('res-b'), true, 'les autres dettes restent');
  assert.equal(h.calls.length, 2);
});

test('B2-v refus certain dans le même montage ⇒ verrou exact retiré ; résultat inconnu ⇒ dette + attente de preuve', async () => {
  {
    const env = await on(); const {h, a} = env;
    h.win.RestoCommitSharedQuickRelease = async args => { h.calls.push(['quick', args]); throw Object.assign(Error('refus'), {code: '42501'}); };
    const r = await a.controller.confirm(a.controller.open('res-a').ticket);
    assert.equal(r.code, 'server');
    assert.equal(a.controller.settlingRow('res-a'), false);
    assert.equal(a.controller.awaitingSync(), false);
  }
  {
    const env = await on(); const {h, a} = env;
    const gate = suspend(h);
    const first = a.controller.confirm(a.controller.open('res-a').ticket);
    await flush();
    gate.reject(new TypeError('Failed to fetch'));
    assert.equal((await first).code, 'verify');
    assert.equal(a.controller.settlingRow('res-a'), true);
    assert.equal(a.controller.awaitingSync(), true);
    assert.equal(h.calls.length, 1);
  }
});

test('B2-v salarié : dette en vol inscrite avant l’appel, second contrôleur (même fenêtre) refuse', async () => {
  const {createReleaseController} = await rel();
  const row = {id: 'res-e', status: 'seated', version: 'ev1', table_ids: ['t9'], tables: [9], guests: 2, date: '2027-01-01', time: '19:00'};
  const snap = {loaded: true, fresh: true, scope: JSON.stringify(['emp-1', 'policy1', '2027-01-01', 'dinner', 'all', null]),
    employeeRights: {defaultScope: 'all', canRelease: true, employeeId: 'emp-1'}, employeeScope: {start: 1, end: 2}, reservations: [row], revision: 'r1'};
  const gate = deferred(), calls = [];
  const employee = {read: () => snap, session: () => 'pin-session-1', release: async args => { calls.push(args); return gate.p; }};
  const win = {navigator: {onLine: true}};
  const c1 = createReleaseController({win, employee});
  const first = c1.confirm(c1.open('res-e').ticket);
  await flush();
  c1.invalidate();
  const c2 = createReleaseController({win, employee});
  assert.equal(c2.open('res-e').code, 'inflight');
  assert.equal(calls.length, 1);
  gate.resolve({ok: true}); await first;
  assert.equal(calls.length, 1);
});

test('B2-v aucune donnée persistée pendant le vol, aucun minuteur', async () => {
  const touched = []; let timers = 0;
  const storage = name => new Proxy({}, {get: (_, k) => (...args) => { touched.push([name, String(k), ...args]); return null; }});
  const env = await on(); const {h} = env;
  Object.assign(h.win, {localStorage: storage('local'), sessionStorage: storage('session'), indexedDB: storage('idb'),
    setTimeout: () => { timers++; return 0; }, setInterval: () => { timers++; return 0; }});
  const gate = suspend(h);
  const first = env.a.controller.confirm(env.a.controller.open('res-a').ticket);
  await flush();
  const b = await remount(env); code(b, 'res-a');
  gate.resolve(h.V2); await first;
  assert.deepEqual(touched, []); assert.equal(timers, 0);
});
