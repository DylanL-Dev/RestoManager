'use strict';
// LF-CDF-01 B2R1 — relecture B2 (Emma, Victor). Hôtes SIMULÉS (MOCK identifiés) :
//  • station au format réel (sessionSeal opaque, updatedAt, readServerRights / employeeEscortDecision réels) ;
//  • responsable : tests/fixtures/cdf-host-mock.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const {createHostMock} = require('./fixtures/cdf-host-mock.cjs');
const loadHost = () => import('../ui/coupdefeu/cdf-host-adapter.mjs');
const rel = () => import('../ui/coupdefeu/cdf-release.mjs?v=lfcdf-r1');
const load = () => import('../ui/coupdefeu/cdf-station-adapter.mjs');
const ui = () => import('../ui/employee/rm-employee-ui.mjs');

const PAYLOADS = {
  // Rangs ON, rang attribué.
  assigned: {workPolicy: 1, employeeId: 'emp-1', role: 'server', rank: {id: 'rang-1', name: 'Rang 1'}, scopes: ['mine'], defaultScope: 'mine'},
  // Rangs ON, renfort actif : le serveur fournit le rang du renfort (même forme que le rang attribué).
  reinforcement: {workPolicy: 1, employeeId: 'emp-1', role: 'server', rank: {id: 'rang-3', name: 'Rang 3 (renfort)'}, scopes: ['mine'], defaultScope: 'mine'},
  // Rangs ON, ni rang ni renfort (ou renfort expiré) : le serveur ne donne aucun périmètre.
  none: {workPolicy: 1, employeeId: 'emp-1', role: 'server', rank: null, scopes: [], defaultScope: null},
  // Rangs OFF, work_without_rank accordé : tout le service, sans rang.
  off: {workPolicy: 1, employeeId: 'emp-1', role: 'server', rank: null, scopes: ['all'], defaultScope: 'all'},
  // Rangs OFF sans work_without_rank : aucun périmètre.
  offNoGrant: {workPolicy: 1, employeeId: 'emp-1', role: 'server', rank: null, scopes: [], defaultScope: null},
  // Contradiction : 'all' avec un rang.
  contradiction: {workPolicy: 1, employeeId: 'emp-1', role: 'server', rank: {id: 'rang-1'}, scopes: ['all'], defaultScope: 'all'},
  // Ancien contrat (workPolicy absent).
  legacy: {employeeId: 'emp-1', role: 'server', rank: {id: 'rang-1'}, scopes: ['mine'], defaultScope: 'mine'}
};
const FULL = {release: true, accompany: true, install: true};

async function station({payload = 'assigned', can = FULL, escortHold: hold = 1, fresh = true, walkinExterior = false, openPassage = true} = {}) {
  const {readServerRights, employeeEscortDecision} = await ui();
  const escortHold = hold === 'absent' ? undefined : hold; // marqueur serveur absent (ancien contrat)
  // Fixture fidèle à la station (B2R1) : sceau opaque de session (sessionSeal, crypto.randomUUID à l'ouverture
  // PIN) et horodatage de l'instantané (updatedAt = Date.parse(snapshot.at)).
  const h = {opened: [], passages: 0, fresh, online: true, raw: {...PAYLOADS[payload], can: {...can}},
    seal: '6f1c2f9e-0000-4000-8000-00000000seal', at: Date.parse('2027-01-01T19:00:00Z')};
  const rows = [
    {id: 'res-s', status: 'seated', version: 'v-s1', table_ids: ['t9'], tables: [9], guests: 2, date: '2027-01-01', time: '19:00'},
    {id: 'res-acq', status: 'arrived', version: 'v-a1', table_ids: ['t4'], tables: [4], guests: 2, date: '2027-01-01', time: '19:30', claimed: false, own_claim: false},
    {id: 'res-own', status: 'arrived', version: 'v-o1', table_ids: ['t5'], tables: [5], guests: 3, date: '2027-01-01', time: '19:35', claimed: true, own_claim: true},
    {id: 'res-other', status: 'arrived', version: 'v-x1', table_ids: ['t6'], tables: [6], guests: 4, date: '2027-01-01', time: '19:40', claimed: true, own_claim: false}
  ];
  h.rows = rows;
  // B2R2, contrat strict simulé : l'hôte estampille l'instantané À L'APPLICATION (applied = sceau, clé de
  // périmètre, génération). Changer h.seal n'applique rien ; augmenter h.at = nouvel instantané appliqué.
  let at = h.at; delete h.at;
  h.gen = 1; h.appliedSeal = h.seal;
  Object.defineProperty(h, 'at', {enumerable: true, get: () => at,
    set(v) { if (v > at) { h.gen++; h.appliedSeal = h.seal; } at = v; }});
  h.scopeKey = () => { const rights = readServerRights(h.raw); return rights.defaultScope ? JSON.stringify(['emp-1', 'policy1', '2027-01-01', 'dinner', rights.defaultScope, rights.rankId]) : null; };
  h.read = () => {
    const rights = readServerRights(h.raw);
    return {loaded: true, fresh: h.fresh, scope: h.scopeKey(), applied: {seal: h.appliedSeal, scopeKey: h.scopeKey(), generation: h.gen},
      scopeLabel: rights.defaultScope === 'all' ? 'Tout le service' : 'Mon rang', escortHold,
      employeeRights: rights, employeeScope: {start: 1, end: 2}, reservations: h.rows, revision: 'r1', updatedAt: h.at};
  };
  h.host = {
    read: () => h.read(),
    session: () => h.seal,
    context: () => ({seal: h.seal, scopeKey: h.scopeKey(), generation: h.gen}),
    escortDecision: row => employeeEscortDecision(escortHold, row, readServerRights(h.raw), h.fresh),
    openReservation: id => { h.opened.push(id); return true; },
    walkinExterior: () => walkinExterior,
    ...(openPassage ? {openPassage: () => { h.passages++; return true; }} : {})
  };
  h.win = {navigator: {get onLine() { return h.online; }}, RestoCdfB2: 1};
  return h;
}
const make = async (h, extra = {}) => (await load()).createStationAdapter({win: h.win, station: h.host, enabled: true, ...extra});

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
  const m = await loadHost();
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
const flush = () => new Promise(r => setImmediate(r));

// ---------- Victor : sceau de session lié à la projection ----------
test('B2R1 probe Victor : sceau présent, frais, rangs OFF « all » ; sceau retiré sans nouvel instantané ⇒ fiche et passage refusés (0 appel)', async () => {
  const h = await station({payload: 'off', walkinExterior: true}); const a = await make(h);
  assert.equal(a.allowed('employee-record', 'res-s'), true);
  assert.equal(a.allowed('passage'), true);
  h.seal = null;                                   // fermeture de session côté station, projection inchangée
  assert.equal(a.handle('employee-record', 'res-s'), false);
  assert.equal(a.handle('passage'), false);
  assert.deepEqual(h.opened, []); assert.equal(h.passages, 0);
  assert.equal(a.read().fresh, false, 'affiché comme non frais');
});
test('B2R1 sceau changé sans nouvel instantané ⇒ fail closed ; projection strictement plus récente ⇒ rétabli', async () => {
  const h = await station(); const a = await make(h);
  assert.equal(a.allowed('employee-record', 'res-s'), true);
  h.seal = 'autre-sceau-ouvert-par-un-autre-profil';
  assert.equal(a.handle('employee-record', 'res-s'), false);
  h.at += 0; assert.equal(a.handle('employee-record', 'res-s'), false, 'même instantané');
  h.at += 1000;
  assert.equal(a.handle('employee-record', 'res-s'), true, 'nouvel instantané portant ce sceau');
  assert.deepEqual(h.opened, ['res-s']);
});
test('B2R1 sceau retiré puis remis à l’identique sans instantané frais ⇒ toujours refusé', async () => {
  const h = await station(); const a = await make(h);
  const seal = h.seal; a.read();
  h.seal = null; a.read();
  h.seal = seal;
  assert.equal(a.handle('employee-record', 'res-s'), false);
  h.at += 1; assert.equal(a.handle('employee-record', 'res-s'), true);
});
test('B2R1 sceau vide, non chaîne ou horodatage absent ⇒ aucune action', async () => {
  for (const [seal, at] of [['', 1], [42, 1], [{}, 1], ['ok', undefined], ['ok', NaN]]) {
    const h = await station(); h.seal = seal; h.at = at; const a = await make(h);
    assert.equal(a.handle('employee-record', 'res-s'), false, JSON.stringify([seal, at]));
    assert.deepEqual(h.opened, []);
  }
});
test('B2R1 contexte affiché lié au sceau : changer de sceau invalide le ticket ouvert', async () => {
  const h = await station(); const a = await make(h);
  const before = a.read().scope;
  const t = a.controller.open('res-s'); assert.equal(t.ok, true);
  h.seal = 'nouveau'; h.at += 1000;
  assert.notEqual(a.read().scope, before);
  assert.equal((await a.controller.confirm(t.ticket)).ok, false);
});

// ---------- Emma : prédicat unique du bouton ----------
test('B2R1 CTA = garde : refusé et note explicite pour denied, unknown, legacy, installation seule, autre poste', async () => {
  const cases = [
    [{can: {release: true, install: true}}, 'res-acq', 'Consultation seule — accompagnement non autorisé'],
    [{can: {release: true}}, 'res-acq', 'Consultation seule'],
    [{escortHold: 'absent'}, 'res-acq', 'Indisponible ici — utilisez le plan du poste'],
    [{}, 'res-other', 'Un autre poste accompagne']
  ];
  for (const [opts, id, note] of cases) {
    const h = await station(opts); const a = await make(h);
    const g = a.gate(id);
    assert.equal(g.allowed, false, note); assert.equal(g.note, note);
    assert.equal(a.handle('employee-record', id), false);
    assert.deepEqual(h.opened, []);
  }
  const h = await station(); const a = await make(h);
  h.rows = h.rows.map(r => r.id === 'res-acq' ? {...r, claimed: undefined} : r);
  assert.deepEqual({...a.gate('res-acq')}, {allowed: false, note: 'Prise en charge à vérifier'});
});
test('B2R1 CTA et garde ne divergent jamais (toutes lignes × tous profils)', async () => {
  const payloads = ['assigned', 'reinforcement', 'none', 'off', 'offNoGrant', 'contradiction', 'legacy'];
  const cans = [FULL, {release: true}, {accompany: true}, {install: true}, {}];
  for (const payload of payloads) for (const can of cans) for (const escortHold of [1, 'absent']) {
    const h = await station({payload, can, escortHold}); const a = await make(h);
    for (const row of h.rows) assert.equal(a.gate(row.id).allowed, a.allowed('employee-record', row.id), `${payload} ${JSON.stringify(can)} ${escortHold} ${row.id}`);
    const r = a.read().employeeRights, base = (await ui()).readServerRights(h.raw);
    if (r?.defaultScope) for (const k of ['canRelease', 'canAccompany', 'canInstall']) assert.equal(r[k], base[k], 'aucune extension');
  }
});

// ---------- Emma : pas de chargement sans fin sans périmètre ----------
test('B2R1 sans périmètre (scopeState « none ») : état explicite, AUCUNE donnée client ; sans scopeState : chargement', async () => {
  const h = await station({payload: 'none'});
  h.read = () => ({scope: null, loaded: false, fresh: false, rooms: [], tables: [], reservations: [], now: {date: '2027-01-01', time: '20:04'}});
  h.host.scopeState = () => 'none';
  const a = await make(h);
  const s = a.read();
  assert.equal(s.loaded, true); assert.equal(s.employeeRights.defaultScope, null); assert.deepEqual([...s.reservations], []);
  assert.doesNotMatch(JSON.stringify(s), /Fictif|res-|guest|client/i);
  assert.equal(a.controller.availability('res-s').reason, 'scope');
  delete h.host.scopeState;
  const b = await make(h);
  assert.equal(b.read().loaded, false);
});

// ---------- Emma : trois états de départ distincts ----------
test('B2R1 états : en vol (aucun ACK) ≠ enregistré (ACK réel) ≠ à vérifier (inconnu) ; refus certain rouvre ; jamais de 2e RPC', async () => {
  const env = await on(); const {h} = env;
  const gate = deferred();
  h.win.RestoCommitSharedQuickRelease = async args => { h.calls.push(['quick', args]); return gate.p; };
  const first = env.a.controller.confirm(env.a.controller.open('res-a').ticket);
  await flush();
  assert.equal(env.a.controller.availability('res-a').reason, 'pending', 'même montage : envoi en cours');
  const b = await adapterOn(env);                        // second montage, même fenêtre
  assert.equal(b.controller.availability('res-a').reason, 'inflight');
  assert.equal(b.controller.inflight('res-a'), true);
  gate.resolve(h.V2); await first;
  assert.equal(env.a.controller.inflight('res-a'), false);
  assert.equal(env.a.controller.availability('res-a').reason, 'settling', 'ACK réel, projection attendue');
  assert.equal(h.calls.length, 1);
  // inconnu
  const env2 = await on(); const h2 = env2.h;
  h2.win.RestoCommitSharedQuickRelease = async args => { h2.calls.push(['quick', args]); throw new TypeError('Failed to fetch'); };
  await env2.a.controller.confirm(env2.a.controller.open('res-a').ticket);
  assert.equal(env2.a.controller.availability('res-a').reason, 'resync');
  // refus certain
  const env3 = await on(); const h3 = env3.h;
  h3.win.RestoCommitSharedQuickRelease = async args => { h3.calls.push(['quick', args]); throw Object.assign(Error('refus'), {code: '40001'}); };
  await env3.a.controller.confirm(env3.a.controller.open('res-a').ticket);
  assert.equal(env3.a.controller.availability('res-a').allowed, true, 'refus certain : ligne rouverte');
  assert.equal(h2.calls.length + h3.calls.length, 2);
});
