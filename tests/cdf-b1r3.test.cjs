'use strict';
// LF-CDF-01 B1R3 — probes de relecture B1R2 (Emma, Victor, Oscar).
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

// ---------- (1) dette par identité logique : A → B → A ----------
test('B1R3-1 probe Emma : incertain A puis B ⇒ B ni bloqué ni informé ; retour A ⇒ refus et bandeau de A', async () => {
  const env = await on(); const {h, a} = env;
  failTransport(h);
  assert.equal((await releaseA(a)).code, 'verify');
  restoreQuick(h);
  assert.equal(a.controller.awaitingSync(), true);
  h.win.login('tenant-a', 'user-b');
  assert.equal(a.controller.awaitingSync(), false, 'aucun bandeau de A chez B');
  assert.equal(a.controller.settlingRow('res-a'), false, 'aucune information de ligne de A chez B');
  assert.equal(code(a, 'res-b'), 'opened', 'B disponible sans dette A');
  h.win.login('tenant-a', 'user-a');
  assert.equal(code(a, 'res-b'), 'resync');
  assert.equal(code(a, 'res-a'), 'resync');
  assert.equal(a.controller.awaitingSync(), true, 'retour A : explication rétablie');
  assert.equal(h.calls.length, 1);
});

test('B1R3-1 probe Victor : ACK connu A → B → preuve B valide → A ⇒ A refuse l’ancien état (aucun 2e RPC), B sans dette A', async () => {
  const env = await on(); const {h, a, clock} = env;
  assert.equal((await releaseA(a)).ok, true);
  assert.equal(code(a, 'res-a'), 'settling');
  h.win.login('tenant-a', 'user-b');
  tick(clock, 10);
  h.proof = proofNow(env);                      // preuve authentique pour B
  assert.equal(code(a, 'res-b'), 'opened');
  assert.equal(a.controller.settlingRow('res-a'), false);
  h.win.login('tenant-a', 'user-a');            // retour A, projection encore ancienne (res-a installé à V1)
  assert.equal(a.read().reservations.find(r => r.id === 'res-a').status, 'seated');
  assert.equal(code(a, 'res-a'), 'settling', 'la preuve de B ne résout pas A');
  assert.equal(h.calls.length, 1, 'jamais de second RPC sur l’ancien état');
  // Retour A : sa PROPRE preuve, démarrée après la génération (retour) et après la marque, résout.
  tick(clock, 10);
  h.proof = proofNow(env);
  assert.equal(code(a, 'res-a'), 'opened');
  assert.equal(h.calls.length, 1, 'aucune réémission automatique');
});

test('B1R3-1 retour A : preuve démarrée avant le retour, ou émise pour B (acteur), ou rejouée ⇒ refusée', async () => {
  const env = await on(); const {h, a, clock} = env;
  failTransport(h); await releaseA(a); restoreQuick(h);
  tick(clock, 5);
  const earlyA = proofNow(env);                 // démarrée après la marque mais AVANT B puis retour A
  h.win.login('tenant-a', 'user-b'); tick(clock, 5);
  const forB = proofNow(env);
  h.win.login('tenant-a', 'user-a'); tick(clock, 5);
  h.proof = {...earlyA, contextRef: h.win.RestoNotificationContext};
  assert.equal(code(a), 'resync', 'démarrée avant la génération courante');
  h.proof = {...forB, contextRef: h.win.RestoNotificationContext, seq: ++seqN, startedMono: clock.mono};
  assert.equal(code(a), 'resync', 'tenant/acteur de B');
  tick(clock, 5);
  const good = proofNow(env);
  h.proof = good; assert.equal(code(a), 'opened');
  failTransport(h); await a.controller.confirm(a.controller.open('res-b').ticket); restoreQuick(h);
  tick(clock, 5);
  h.proof = {...good, startedMono: clock.mono, completedMono: clock.mono};
  assert.equal(code(a, 'res-a'), 'resync', 'séquence déjà consommée');
});

test('B1R3-1 identité stable : objet de session renouvelé (même compte) ⇒ la dette reste', async () => {
  const env = await on(); const {h, a} = env;
  await releaseA(a);
  h.win.login('tenant-a', 'user-a');            // nouvel objet de contexte, même identité logique
  assert.equal(code(a, 'res-a'), 'settling');
  assert.equal(h.calls.length, 1);
});

test('B1R3-1 aucune donnée persistée : ni localStorage, ni sessionStorage, ni indexedDB', async () => {
  const touched = [];
  const storage = name => new Proxy({}, {get: (_, k) => (...args) => { touched.push([name, String(k), ...args]); return null; }});
  const env = await on(); const {h, a, clock} = env;
  Object.assign(h.win, {localStorage: storage('local'), sessionStorage: storage('session'), indexedDB: storage('idb')});
  failTransport(h); await releaseA(a); restoreQuick(h);
  h.win.login('tenant-a', 'user-b'); code(a); h.win.login('tenant-a', 'user-a');
  tick(clock, 5); h.proof = proofNow(env); code(a);
  assert.deepEqual(touched, []);
});

// ---------- (2) démontage / remontage dans la même fenêtre ----------
test('B1R3-2 probe : ACK connu, destroy puis remount sur projection périmée ⇒ verrou conservé, 1 seul RPC', async () => {
  const env = await on(); const {h} = env;
  assert.equal((await releaseA(env.a)).ok, true);
  env.a.destroy();
  h.win.RestoCdfB1 = 1;
  const b = await adapterOn(env);
  assert.equal(code(b, 'res-a'), 'settling', 'le nouveau montage ne perd pas le verrou');
  assert.equal(h.calls.length, 1);
});

test('B1R3-2 incertain, remount ⇒ fail closed ; preuve antérieure au remontage refusée ; nouvelle preuve réelle acceptée', async () => {
  const env = await on(); const {h, clock} = env;
  failTransport(h); await releaseA(env.a); restoreQuick(h);
  tick(clock, 5);
  const before = proofNow(env);                  // démarrée après la marque mais AVANT le remontage
  env.a.destroy(); h.win.RestoCdfB1 = 1; tick(clock, 5);
  const b = await adapterOn(env);
  assert.equal(code(b), 'resync');
  h.proof = {...before, contextRef: h.win.RestoNotificationContext};
  assert.equal(code(b), 'resync', 'preuve démarrée avant le nouveau montage');
  tick(clock, 5); h.proof = proofNow({...env, a: b});
  assert.equal(code(b), 'opened');
  assert.equal(h.calls.length, 1);
});

test('B1R3-2 registre injecté par l’hôte (contrat B3) : utilisé, et partagé entre montages', async () => {
  const ledger = plainLedger();
  const env = await on({}, {ledger}); const {h} = env;
  await releaseA(env.a);
  // Autre fenêtre (rechargement simulé) mais même registre hôte : dette retrouvée.
  const h2 = createHostMock(); h2.win.RestoCdfB1 = 1;
  const env2 = {h: h2, clock: env.clock};
  const c = await adapterOn(env2, {ledger});
  assert.equal(code(c, 'res-a'), 'settling');
  assert.equal(h.calls.length + h2.calls.length, 1);
  assert.ok(ledger.writes >= 1, 'le registre injecté a reçu la dette');
});

test('B1R3-2 mountManagerPosteCommande transmet resyncProof, ledger et monotonic', async () => {
  const m = await load();
  const h = createHostMock(); h.win.RestoCdfB1 = 1; h.proof = null;
  const clock = {wall: Date.parse('2027-01-01T19:00:00Z'), mono: 1000};
  let captured = null;
  const mountView = (root, opts) => { captured = opts; return {invalidate() {}, update() {}, destroy() {}}; };
  const ledger = plainLedger();
  const mounted = m.mountManagerPosteCommande({}, {win: h.win, readPlan: h.readPlan, enabled: true, mountView,
    now: () => clock.wall, monotonic: () => clock.mono, resyncProof: () => h.proof, ledger});
  failTransport(h);
  await captured.controller.confirm(captured.controller.open('res-a').ticket);
  restoreQuick(h);
  assert.equal(captured.controller.open('res-b').code, 'resync');
  tick(clock, 5);
  h.proof = proofNow({h, a: mounted.adapter, clock});
  assert.equal(captured.controller.open('res-b').ok, true, 'la preuve passée au montage est bien lue');
  assert.ok(ledger.writes >= 1, 'le registre passé au montage est utilisé');
  mounted.destroy();
});

// ---------- (3) salarié : résultat inconnu explicite ----------
function employeeEnv(resolveWith) {
  const row = {id: 'res-e', status: 'seated', version: 'ev1', table_ids: ['t9'], tables: [9], guests: 2, date: '2027-01-01', time: '19:00'};
  const snap = {loaded: true, fresh: true, scope: JSON.stringify(['emp-1', 'policy1', '2027-01-01', 'dinner', 'all', null]),
    employeeRights: {defaultScope: 'all', canRelease: true}, employeeScope: {start: 1, end: 2}, reservations: [row], revision: 'r1'};
  const calls = [];
  return {calls, employee: {read: () => snap, session: () => 'pin-session-1', release: async args => { calls.push(args); return resolveWith; }}};
}
test('B1R3-3 probe : release résout {ok:false, code:"unknown"} sans exception ⇒ à vérifier, 2e geste refusé, 1 seul appel', async () => {
  const {createReleaseController} = await rel();
  for (const result of [{ok: false, code: 'unknown'}, {ok: false}, {ok: false, code: 'unavailable'}, {ok: false, code: 'XX'}, undefined, null, {}]) {
    const env = employeeEnv(result);
    const c = createReleaseController({win: {navigator: {onLine: true}}, employee: env.employee});
    const r = await c.confirm(c.open('res-e').ticket);
    assert.equal(r.code, 'verify', JSON.stringify(result)); assert.equal(r.receipt, null);
    assert.equal(c.undoAvailable(r.receipt), false, 'jamais d’annulation PIN');
    assert.equal(c.open('res-e').code, 'resync');
    assert.equal(env.calls.length, 1, 'aucun nouvel essai');
  }
});
test('B1R3-3 refus certains relevés dans le code (conflict, denied, disabled) ⇒ refus, pas de verrou d’incertitude', async () => {
  const mod = await rel(); const {createReleaseController} = mod;
  for (const refusal of ['conflict', 'denied', 'disabled']) {
    const env = employeeEnv({ok: false, code: refusal});
    const c = createReleaseController({win: {navigator: {onLine: true}}, employee: env.employee});
    const r = await c.confirm(c.open('res-e').ticket);
    assert.equal(r.code, 'server', refusal);
    assert.notEqual(c.open('res-e').code, 'resync');
    assert.equal(env.calls.length, 1);
  }
  assert.deepEqual([...(mod.EMPLOYEE_REFUSALS ?? [])], ['conflict', 'denied', 'disabled'], 'liste exportée, relevée dans le code station');
});

// ---------- (4) Oscar : projection transitoire partielle ----------
test('B1R3-4 probe Oscar : ACK connu, instantané transitoire SANS res-a (filtré / vide), puis ancienne ligne ⇒ verrou conservé, 1 seul RPC', async () => {
  for (const partial of [rows => rows.filter(r => r.id !== 'res-a'), () => []]) {
    const env = await on(); const {h, a} = env;
    assert.equal((await releaseA(a)).ok, true);
    const full = h.win.RestoSharedReservations;
    h.win.RestoSharedReservations = partial(full);
    assert.equal(code(a, 'res-a'), 'settling', 'absence de ligne : pas une preuve');
    assert.equal(a.controller.settlingRow('res-a'), true);
    h.win.RestoSharedReservations = full;         // l'ancienne ligne (V1, installée) réapparaît
    assert.equal(code(a, 'res-a'), 'settling');
    assert.equal(h.calls.length, 1);
  }
});

test('B1R3-4 seule la projection canonique exacte résout : released à la version renvoyée, instantané frais', async () => {
  const env = await on(); const {h, a} = env;
  await releaseA(a);                              // version renvoyée : V2
  h.win.setRow('res-a', {status: 'released', editVersion: '33333333-3333-4333-8333-333333333333'});
  assert.equal(code(a, 'res-a'), 'settling', 'released à une autre version : non canonique');
  h.win.setRow('res-a', {status: 'seated', editVersion: '44444444-4444-4444-8444-444444444444'});
  assert.equal(code(a, 'res-a'), 'settling', 'autre version installée : non');
  h.win.RestoSyncState = 'error';                 // instantané non frais
  h.win.setRow('res-a', {status: 'released', editVersion: h.V2});
  assert.equal(a.controller.settlingRow('res-a'), true, 'projection exacte mais non fraîche : non');
  h.win.RestoSyncState = 'ok';
  assert.equal(a.controller.settlingRow('res-a'), false, 'released exact, frais ⇒ résolu');
  assert.equal(code(a, 'res-a'), 'changed');
  assert.equal(h.calls.length, 1);
});

test('B1R3-4 tombstone levé par une preuve démarrée après le geste ; preuve antérieure refusée', async () => {
  const env = await on(); const {h, a, clock} = env;
  const early = proofNow(env);
  tick(clock, 5);
  await releaseA(a);
  h.proof = {...early, seq: ++seqN};
  assert.equal(code(a, 'res-a'), 'settling', 'preuve démarrée avant le geste');
  tick(clock, 5); h.proof = proofNow(env);
  assert.equal(code(a, 'res-a'), 'opened');
  assert.equal(h.calls.length, 1);
});

test('B1R3 aucune libération automatique, aucun minuteur, aucune extension de droit', async () => {
  const env = await on(); const {h, a, clock} = env;
  let timers = 0;
  h.win.setTimeout = () => { timers++; return 0; }; h.win.setInterval = () => { timers++; return 0; };
  failTransport(h); await releaseA(a); restoreQuick(h);
  h.win.login('tenant-a', 'user-b'); code(a); h.win.login('tenant-a', 'user-a');
  tick(clock, 5); h.proof = proofNow(env); code(a);
  h.win.login('tenant-a', 'user-s', 'server');
  assert.equal(a.controller.open('res-b').ok, false, 'rôle non responsable : aucune autorité');
  assert.equal(timers, 0);
  assert.equal(h.calls.length, 1);
});
