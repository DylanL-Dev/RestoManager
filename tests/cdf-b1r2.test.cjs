'use strict';
// LF-CDF-01 B1R2 — quatre cas reproduits en relecture B1R1 (Oscar, Victor, Emma).
// Hôte SIMULÉ : tests/fixtures/cdf-host-mock.cjs (MOCK identifié). La « preuve de resynchronisation »
// est une doublure du contrat B3 que l'hôte actuel N'EXPOSE PAS (d'où fail closed sans fournisseur).
const test = require('node:test');
const assert = require('node:assert/strict');
const {createHostMock} = require('./fixtures/cdf-host-mock.cjs');

const load = () => import('../ui/coupdefeu/cdf-host-adapter.mjs');
const rel = () => import('../ui/coupdefeu/cdf-release.mjs?v=lfcdf-r1');

async function on({provider = true, ...opts} = {}) {
  const m = await load();
  const h = createHostMock(opts);
  const clock = {wall: Date.parse('2027-01-01T19:00:00Z'), mono: 1000};
  h.win.RestoCdfB1 = 1;
  h.win.RestoLastSyncAt = 100;
  h.proof = null;
  const a = m.createManagerHostAdapter({win: h.win, readPlan: h.readPlan, enabled: true, now: () => clock.wall, monotonic: () => clock.mono,
    ...(provider ? {resyncProof: () => h.proof} : {})});
  return {m, h, a, clock};
}
/** Clé de service du contrat (identique à frameKey de cdf-release.mjs) — calculée ici pour ne pas dépendre de l'export. */
const frameOf = snap => { const sv = snap?.service; const day = snap?.capacityService?.day ?? snap?.now?.date ?? null;
  return sv ? JSON.stringify(['service', day, sv.key ?? null, sv.start ?? null, sv.end ?? null]) : JSON.stringify(['none', day]); };
const tick = (clock, ms) => { clock.wall += ms; clock.mono += ms; };
const failTransport = h => { h.win.RestoCommitSharedQuickRelease = async args => { h.calls.push(['quick', args]); throw new TypeError('Failed to fetch'); }; };
let seqN = 0;
/** Preuve au format du contrat B3 (doublure). `startedMono` par défaut : maintenant. */
const proofOf = ({h, a, m, clock}, over = {}) => ({seq: ++seqN, startedMono: clock.mono, completedMono: clock.mono,
  contextRef: h.win.RestoNotificationContext, tenant: h.win.RestoNotificationContext.restaurantId,
  actor: h.win.RestoNotificationContext.userId, frame: frameOf(a.read()), ...over});
async function uncertainThen(env) {
  failTransport(env.h);
  const r = await env.a.controller.confirm(env.a.controller.open('res-a').ticket);
  assert.equal(r.code, 'verify');
  return r;
}
const openCode = (a, id = 'res-b') => a.controller.open(id).code ?? 'opened';

// ---------- (1) preuve explicite, monotone, liée au contexte ----------
test('B1R2-1 probe : horodatage différent mais ANTÉRIEUR (100→99), même projection ⇒ refusé, 1 seul RPC', async () => {
  const env = await on(); const {h, a} = env;
  await uncertainThen(env);
  h.win.RestoLastSyncAt = 99; h.win.RestoSharedReservations = [...h.win.RestoSharedReservations];
  assert.equal(openCode(a, 'res-a'), 'resync');
  assert.equal(openCode(a), 'resync');
  assert.equal(h.calls.length, 1);
});

test('B1R2-1 aucun repli faible : horodatage postérieur, nouvelle révision, nouvelle liste, instantané frais ⇒ toujours refusé', async () => {
  const env = await on(); const {h, a} = env;
  await uncertainThen(env);
  h.win.RestoLastSyncAt = 200; h.win.RestoServiceRevision = 'rev-9'; h.win.RestoSharedReservations = [...h.win.RestoSharedReservations];
  assert.equal(openCode(a), 'resync');
});

test('B1R2-1 ancienne requête : resynchronisation démarrée AVANT la marque, appliquée après ⇒ refusée', async () => {
  const env = await on(); const {h, a, clock} = env;
  const startedBefore = clock.mono - 5;
  await uncertainThen(env);
  tick(clock, 50);
  h.proof = proofOf(env, {startedMono: startedBefore, completedMono: clock.mono});
  assert.equal(openCode(a), 'resync');
  h.proof = proofOf(env, {startedMono: clock.mono - 1, completedMono: clock.mono}); // démarrée après : acceptée
  assert.equal(openCode(a), 'opened');
  assert.equal(h.calls.length, 1, 'aucune réémission automatique');
});

test('B1R2-1 séquence : non strictement croissante, rejouée ou non entière ⇒ refusée', async () => {
  const env = await on(); const {h, a, clock} = env;
  h.proof = proofOf(env, {seq: 50});
  tick(clock, 5);
  await uncertainThen(env);       // marque : seq connue = 50
  tick(clock, 5);
  for (const seq of [50, 49, 50.5, '51', null]) {
    h.proof = proofOf(env, {seq, startedMono: clock.mono - 1});
    assert.equal(openCode(a), 'resync', String(seq));
  }
  h.proof = proofOf(env, {seq: 51, startedMono: clock.mono - 1});
  assert.equal(openCode(a), 'opened');
  // Seconde incertitude : la même preuve (seq 51) ne resservira jamais.
  tick(clock, 5);
  await uncertainThen({...env, a});
  assert.equal(openCode(a), 'resync');
});

test('B1R2-1 preuve liée : autre session, tenant, acteur, service ; non terminée ou terminée dans le futur ⇒ refusée', async () => {
  const bad = [
    env => ({contextRef: {...env.h.win.RestoNotificationContext}}),
    () => ({tenant: 'tenant-b'}),
    () => ({actor: 'user-b'}),
    () => ({frame: JSON.stringify(['service', '2027-01-01', 'lunch', '12:00', '14:30'])}),
    env => ({completedMono: env.clock.mono + 100}),
    env => ({startedMono: env.clock.mono - 1, completedMono: env.clock.mono - 2}),
    () => ({completedMono: NaN})
  ];
  for (const over of bad) {
    const env = await on(); const {h, a, clock} = env;
    await uncertainThen(env);
    tick(clock, 10);
    h.proof = proofOf(env, {startedMono: clock.mono - 5, ...over(env)});
    assert.equal(openCode(a), 'resync', String(over));
  }
});

test('B1R2-1 génération : preuve démarrée après la marque mais avant une reconnexion (même compte) ⇒ refusée', async () => {
  const env = await on(); const {h, a, clock} = env;
  await uncertainThen(env);
  tick(clock, 5); const started = clock.mono;
  tick(clock, 5); h.win.login('tenant-a', 'user-a'); a.read(); a.controller.availability('res-b');
  tick(clock, 5);
  h.proof = proofOf(env, {startedMono: started});
  assert.equal(openCode(a), 'resync');
  h.proof = proofOf(env, {startedMono: clock.mono - 1});
  assert.equal(openCode(a), 'opened');
});

test('B1R2-1 sans fournisseur de preuve (hôte actuel) : fail closed, même après synchronisations fraîches', async () => {
  const env = await on({provider: false}); const {h, a, clock} = env;
  await uncertainThen(env);
  for (let i = 0; i < 3; i++) { tick(clock, 1000); h.win.RestoLastSyncAt += 1000; h.win.RestoSharedReservations = [...h.win.RestoSharedReservations]; }
  assert.equal(openCode(a), 'resync');
  assert.equal(h.calls.length, 1);
  assert.equal(a.controller.awaitingSync(), true);
});

test('B1R2-1 horloge monotone indisponible : fail closed', async () => {
  const {createReleaseController} = await rel();
  const h = createHostMock(); let proof = null;
  const snap = () => ({loaded: true, fresh: true, scope: JSON.stringify(['tenant-a', 'user-a']), revision: 'r', service: null, now: {date: '2027-01-01'},
    reservations: h.win.RestoSharedReservations});
  h.win.RestoCommitSharedQuickRelease = async () => { throw new TypeError('x'); };
  const c = createReleaseController({win: h.win, read: snap, session: () => 's', monotonic: () => NaN, resyncProof: () => proof});
  assert.equal((await c.confirm(c.open('res-a').ticket)).code, 'verify');
  proof = {seq: 1, startedMono: 1, completedMono: 1, scope: snap().scope, session: 's', frame: JSON.stringify(['none', '2027-01-01']), tenant: 'tenant-a', actor: 'user-a'};
  assert.equal(c.open('res-b').code, 'resync');
});

// ---------- (2) fenêtre d'annulation verrouillée ----------
test('B1R2-2 probe : 6,9 s ⇒ oui ; −60 s ⇒ non ; remise immédiate ⇒ reste NON (verrou)', async () => {
  const {h, a, clock} = await on();
  const r = await a.controller.confirm(a.controller.open('res-a').ticket);
  h.win.setRow('res-a', {status: 'released', editVersion: h.V2});
  tick(clock, 6900);
  assert.equal(a.controller.undoAvailable(r.receipt), true);
  clock.wall -= 60000;
  assert.equal(a.controller.undoAvailable(r.receipt), false);
  clock.wall += 60000;
  assert.equal(a.controller.undoAvailable(r.receipt), false);
  assert.equal(a.controller.undoRemainingMs(r.receipt), 0);
  assert.equal((await a.controller.undo(r.receipt)).ok, false);
  assert.equal(h.calls.filter(c => c[1]?.undo).length, 0);
});

test('B1R2-2 deux horloges : recul monotone, saut mural avant, expiration puis retour ⇒ fermeture irréversible', async () => {
  for (const [label, step, back] of [
    ['recul monotone', c => { c.mono -= 1; }, c => { c.mono += 1; }],
    ['saut mural +10 s', c => { c.wall += 10000; }, c => { c.wall -= 10000; }],
    ['expiration 7 s', c => tick(c, 7000), c => { c.wall -= 7000; c.mono -= 7000; }]
  ]) {
    const {h, a, clock} = await on();
    const r = await a.controller.confirm(a.controller.open('res-a').ticket);
    h.win.setRow('res-a', {status: 'released', editVersion: h.V2});
    tick(clock, 1000);
    assert.equal(a.controller.undoAvailable(r.receipt), true, label);
    step(clock);
    assert.equal(a.controller.undoAvailable(r.receipt), false, label);
    back(clock);
    assert.equal(a.controller.undoAvailable(r.receipt), false, `${label} : après retour`);
  }
});

// ---------- (3) salarié : même contrat d'incertitude ----------
function employeeEnv({throwWith = null} = {}) {
  const row = {id: 'res-e', status: 'seated', version: 'ev1', table_ids: ['t9'], tables: [9], guests: 2, date: '2027-01-01', time: '19:00'};
  const snap = {loaded: true, fresh: true, scope: JSON.stringify(['emp-1', 'policy1', '2027-01-01', 'dinner', 'all', null]),
    employeeRights: {defaultScope: 'all', canRelease: true}, employeeScope: {start: 1, end: 2}, reservations: [row], revision: 'r1'};
  const calls = [];
  const employee = {read: () => snap, session: () => 'pin-session-1',
    release: async args => { calls.push(args); if (throwWith) throw throwWith; return {ok: true}; }};
  return {snap, calls, employee, row};
}
test('B1R2-3 salarié : TypeError contexte intact ⇒ à vérifier (pas « server »), 2e geste refusé, 1 seul appel, aucun reçu', async () => {
  const {createReleaseController} = await rel();
  for (const err of [new TypeError('Failed to fetch'), Error('inconnue'), Object.assign(Error('x'), {code: 'XX999'})]) {
    const env = employeeEnv({throwWith: err});
    const c = createReleaseController({win: {navigator: {onLine: true}}, employee: env.employee});
    const r = await c.confirm(c.open('res-e').ticket);
    assert.equal(r.code, 'verify', String(err)); assert.equal(r.receipt, null);
    assert.equal(c.open('res-e').code, 'resync');
    assert.equal(env.calls.length, 1);
  }
});
test('B1R2-3 salarié : refus codé (42501) ⇒ refus ; succès ⇒ aucun reçu ni annulation PIN, ligne verrouillée', async () => {
  const {createReleaseController} = await rel();
  {
    const env = employeeEnv({throwWith: Object.assign(Error('Droit retiré.'), {code: '42501'})});
    const c = createReleaseController({win: {navigator: {onLine: true}}, employee: env.employee});
    assert.equal((await c.confirm(c.open('res-e').ticket)).code, 'server');
  }
  const env = employeeEnv();
  const c = createReleaseController({win: {navigator: {onLine: true}}, employee: env.employee});
  const r = await c.confirm(c.open('res-e').ticket);
  assert.equal(r.ok, true); assert.equal(r.receipt, null);
  assert.equal(c.undoAvailable(r.receipt), false);
  assert.equal(c.open('res-e').code, 'settling');
  assert.equal(env.calls.length, 1);
});

// ---------- (4) écriture connue avant projection : verrou de ligne ----------
test('B1R2-4 probe : réponse connue, projection encore « installé » ⇒ 2e confirmation impossible, 1 seul RPC', async () => {
  const {h, a} = await on();
  const t1 = a.controller.open('res-a');
  const r1 = await a.controller.confirm(t1.ticket);
  assert.equal(r1.ok, true);
  assert.equal(a.read().reservations.find(r => r.id === 'res-a').status, 'seated', 'projection pas encore arrivée');
  const t2 = a.controller.open('res-a');
  assert.equal(t2.ok, false); assert.equal(t2.code, 'settling');
  assert.equal(a.controller.availability('res-a').reason, 'settling');
  assert.equal(openCode(a, 'res-b'), 'opened', 'les autres lignes restent utilisables');
  assert.equal(h.calls.length, 1);
  assert.equal(a.controller.settlingRow('res-a'), true);
});

test('B1R2-4 verrou levé par la projection released/version exacte, ou par une preuve (B1R3 : autre version seule ne suffit plus) ; jamais sur l’état ancien', async () => {
  {
    const {h, a} = await on();
    await a.controller.confirm(a.controller.open('res-a').ticket);
    h.win.setRow('res-a', {status: 'released', editVersion: h.V2});
    assert.equal(openCode(a, 'res-a'), 'changed', 'plus installé');
  }
  {
    // B1R3 (Oscar) : une autre version « installée » n'est pas une preuve ; seule une preuve démarrée après lève le verrou.
    const env = await on(); const {h, a, clock} = env;
    await a.controller.confirm(a.controller.open('res-a').ticket);
    h.win.setRow('res-a', {status: 'seated', editVersion: '44444444-4444-4444-8444-444444444444'});
    assert.equal(openCode(a, 'res-a'), 'settling', 'autre version installée : verrou conservé');
    tick(clock, 10);
    h.proof = proofOf(env, {startedMono: clock.mono - 5});
    assert.equal(openCode(a, 'res-a'), 'opened', 'preuve démarrée après le geste ⇒ nouvel état serveur');
    assert.equal(h.calls.length, 1);
  }
  {
    const {h, a} = await on({quick: false});
    const r = await a.controller.confirm(a.controller.open('res-a').ticket); // chemin canonique, sans version renvoyée
    assert.equal(r.ok, true);
    assert.equal(openCode(a, 'res-a'), 'settling');
    assert.equal(h.calls.length, 1);
  }
});

test('B1R2-4 rechargement des droits / révocation puis retour : la ligne reste verrouillée jusqu’à la projection', async () => {
  const {h, a} = await on();
  await a.controller.confirm(a.controller.open('res-a').ticket);
  h.win.RestoNotificationContext = {role: 'server', restaurantId: 'tenant-a', userId: 'user-a'};
  assert.equal(a.controller.open('res-a').ok, false);
  h.win.login('tenant-a', 'user-a');
  assert.equal(openCode(a, 'res-a'), 'settling');
  assert.equal(h.calls.length, 1);
});

test('B1R2-4 incertain acquitté (contexte changé pendant l’attente) ⇒ ligne verrouillée et attente de preuve', async () => {
  const env = await on(); const {h, a, clock} = env;
  h.win.quickResult = () => { h.win.RestoSyncState = 'error'; return h.V2; };
  const r = await a.controller.confirm(a.controller.open('res-a').ticket);
  assert.equal(r.code, 'verify'); assert.equal(r.mutation, 'acknowledged');
  h.win.RestoSyncState = 'ok';
  assert.equal(openCode(a, 'res-a'), 'resync');
  tick(clock, 10);
  h.proof = proofOf(env, {startedMono: clock.mono - 5});
  assert.equal(openCode(a, 'res-a'), 'opened', 'preuve explicite ⇒ état résolu');
  assert.equal(h.calls.length, 1);
});

test('B1R2 aucune libération automatique, aucun minuteur, aucune réémission', async () => {
  const saved = {st: global.setTimeout, si: global.setInterval};
  let timers = 0;
  global.setTimeout = (...x) => { timers++; return saved.st(...x); };
  global.setInterval = (...x) => { timers++; return saved.si(...x); };
  try {
    const env = await on(); const {h, a, clock} = env;
    await uncertainThen(env);
    tick(clock, 10); h.proof = proofOf(env, {startedMono: clock.mono - 5});
    a.controller.availability('res-a');
    assert.equal(timers, 0); assert.equal(h.calls.length, 1);
  } finally { global.setTimeout = saved.st; global.setInterval = saved.si; }
});
