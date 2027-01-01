'use strict';
// LF-CDF-01 B3a — derniers probes façade (Victor, Emma) avant raccord. Hôte station SIMULÉ (MOCK
// identifié), contrat strict : applied {seal, scopeKey, generation} estampillé à l'application, context() vivant.
const test = require('node:test');
const assert = require('node:assert/strict');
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


const CLIENT = /res-|Fictif|table|tables|rooms|scopeLabel|Mon rang|Tout le service|emp-1|rang-/i;
/** Aucune donnée client, chambre, table, libellé ni identité dans ce qui est exposé à la vue. */
function assertBlind(s, reason) {
  assert.equal(s.locked, reason);
  assert.equal(s.fresh, false);
  assert.deepEqual([...s.reservations], []); assert.deepEqual([...s.tables], []); assert.deepEqual([...s.rooms], []);
  assert.equal(s.scopeLabel, undefined); assert.equal(s.employeeScope, undefined);
  assert.equal(s.employeeRights.defaultScope, null); assert.equal(s.employeeRights.employeeId, null);
  const {reservations, tables, rooms, employeeRights, ...rest} = s;
  assert.doesNotMatch(JSON.stringify(rest), CLIENT);
}
const noCalls = h => { assert.deepEqual(h.opened, []); assert.equal(h.passages, 0); };


/** Instantané figé (projection NON réappliquée) : applied reste celui capturé. */
const freeze = h => { const s = h.read(); h.read = () => s; return s; };

test('B3a probe Victor : applied.generation 1 ≠ context.generation 2, frais ⇒ rien affiché, rien délégué', async () => {
  const h = await station({walkinExterior: true}); const a = await make(h);
  freeze(h);
  h.host.context = () => ({seal: h.seal, scopeKey: h.scopeKey(), generation: h.gen + 1});   // l'hôte a appliqué plus récent
  assertBlind(a.read(), 'sync');
  assert.equal(a.handle('employee-record', 'res-acq'), false); assert.equal(a.handle('passage'), false); noCalls(h);
});
test('B3a égalité stricte : génération appliquée plus récente que le contexte ⇒ refus', async () => {
  const h = await station(); const a = await make(h);
  h.host.context = () => ({seal: h.seal, scopeKey: h.scopeKey(), generation: h.gen - 1});
  assertBlind(a.read(), 'sync'); assert.equal(a.handle('employee-record', 'res-acq'), false); noCalls(h);
});
test('B3a révocation PRIORITAIRE même instantané non chargé : sceau retiré pendant « chargement » ⇒ « session » + pierre tombale', async () => {
  const h = await station(); const a = await make(h);
  assert.equal(a.read().reservations.length, 4);
  const loaded = h.read;
  h.read = () => ({loaded: false, fresh: false, reservations: [], tables: [], rooms: []});
  h.seal = null;
  assert.equal(a.read().locked, 'session');
  const seal = '6f1c2f9e-0000-4000-8000-00000000seal';
  h.seal = seal; h.read = loaded;                       // même sceau revenu, même instantané
  assertBlind(a.read(), 'sync');
  assert.equal(a.handle('employee-record', 'res-acq'), false); noCalls(h);
  h.at += 1; assert.equal(a.handle('employee-record', 'res-acq'), true, 'nouvelle preuve appliquée');
});
test('B3a révocation PRIORITAIRE sur périmètre absent : sceau retiré ET scopeState none ⇒ « session »', async () => {
  const h = await station(); const a = await make(h);
  h.host.scopeState = () => 'none'; h.seal = null;
  assertBlind(a.read(), 'session');
});
test('B3a A→none→A (scopeState) sans nouvelle preuve appliquée ⇒ données et gestes refusés', async () => {
  const h = await station({walkinExterior: true}); const a = await make(h);
  freeze(h); assert.equal(a.read().reservations.length, 4);
  h.host.scopeState = () => 'none'; assertBlind(a.read(), 'scope');
  delete h.host.scopeState;
  assertBlind(a.read(), 'sync');
  assert.equal(a.handle('employee-record', 'res-acq'), false); assert.equal(a.handle('passage'), false); noCalls(h);
});
test('B3a A→none (clé vivante absente, non chargé, sans scopeState)→A ⇒ pierre tombale, refus', async () => {
  const h = await station(); const a = await make(h);
  const s = freeze(h); const key = h.scopeKey;
  h.scopeKey = () => null; h.read = () => ({loaded: false, reservations: [], tables: [], rooms: []});
  assert.equal(a.read().loaded, false, 'chargement (aucun signal explicite)');
  h.scopeKey = key; h.read = () => s;
  assertBlind(a.read(), 'sync'); assert.equal(a.handle('employee-record', 'res-acq'), false); noCalls(h);
});
test('B3a A→B→A sans nouvelle preuve ⇒ pierre tombale conservée après mismatch, refus ; y compris nouveau montage', async () => {
  const h = await station({payload: 'assigned'}); const a = await make(h);
  const s = freeze(h); const raw = h.raw;
  h.raw = {...raw, rank: {id: 'rang-2', name: 'Rang 2'}};                 // B côté serveur, projection A figée
  assertBlind(a.read(), 'sync');
  h.raw = raw;                                                              // retour A, toujours sans nouvelle preuve
  assertBlind(a.read(), 'sync');
  assert.equal(a.handle('employee-record', 'res-acq'), false);
  a.destroy(); const b = await make(h);
  assertBlind(b.read(), 'sync'); assert.equal(b.handle('employee-record', 'res-acq'), false); noCalls(h);
  h.read = () => ({...s, updatedAt: s.updatedAt + 1000, applied: {...s.applied, generation: s.applied.generation + 1}});
  h.host.context = () => ({seal: h.seal, scopeKey: h.scopeKey(), generation: s.applied.generation + 1});
  assert.equal(b.handle('employee-record', 'res-acq'), true, 'nouvelle preuve appliquée pour A');
});
test('B3a hors ligne avec EXACTEMENT le même contexte ⇒ lecture seule, données visibles, aucune pierre tombale', async () => {
  const h = await station({walkinExterior: true}); const a = await make(h);
  h.online = false;
  const s = a.read(); assert.equal(s.locked, undefined); assert.equal(s.reservations.length, 4);
  assert.equal(a.handle('employee-record', 'res-acq'), false); assert.equal(a.handle('passage'), false);
  h.online = true;
  assert.equal(a.handle('employee-record', 'res-acq'), true, 'aucune pierre tombale posée hors ligne');
});
