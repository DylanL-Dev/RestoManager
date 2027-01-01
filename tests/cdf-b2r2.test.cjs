'use strict';
// LF-CDF-01 B2R2 — contrat strict de preuve appliquée (Emma, Victor). Hôte station SIMULÉ (MOCK
// identifié) : instantané estampillé à l'application {seal, scopeKey, generation}, contexte vivant
// {seal, scopeKey, generation} ; droits par les VRAIES fonctions readServerRights / employeeEscortDecision.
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

// ---------- Emma : aucun affichage dès révocation ou périmètre absent ----------
test('B2R2 probe Emma : 4 lignes fraîches, puis sceau retiré ⇒ AUCUNE ligne/table/chambre/identité exposée', async () => {
  const h = await station({payload: 'off', walkinExterior: true}); const a = await make(h);
  assert.equal(a.read().reservations.length, 4);
  h.seal = null;
  assertBlind(a.read(), 'session');
  assert.equal(a.handle('employee-record', 'res-s'), false); assert.equal(a.handle('passage'), false); noCalls(h);
});
test('B2R2 sceau différent (autre profil), instantané ancien ⇒ verrouillé « session », rien d’exposé', async () => {
  const h = await station(); const a = await make(h);
  h.seal = 'b-seal-autre-profil';
  assertBlind(a.read(), 'session'); assert.equal(a.gate('res-acq').allowed, false); noCalls(h);
});
test('B2R2 probe Emma : scopeState « none » avec ANCIEN instantané chargé ⇒ « Périmètre non attribué », aucune donnée', async () => {
  const h = await station(); const a = await make(h);
  assert.equal(a.read().reservations.length, 4);
  h.host.scopeState = () => 'none';
  assertBlind(a.read(), 'scope');
  assert.equal(a.handle('employee-record', 'res-acq'), false); noCalls(h);
});
test('B2R2 périmètre vivant absent (rangs ON sans rang) ⇒ « scope », aucune donnée', async () => {
  const h = await station({payload: 'none'}); const a = await make(h);
  assertBlind(a.read(), 'scope');
});
test('B2R2 hors ligne / périmé AVEC le même sceau ≠ révocation : données affichées en lecture seule', async () => {
  const h = await station({walkinExterior: true}); const a = await make(h);
  h.online = false;
  let s = a.read(); assert.equal(s.locked, undefined); assert.equal(s.reservations.length, 4);
  assert.equal(a.handle('employee-record', 'res-acq'), false); assert.equal(a.handle('passage'), false);
  h.online = true; h.fresh = false;
  s = a.read(); assert.equal(s.locked, undefined); assert.equal(s.reservations.length, 4); assert.equal(s.fresh, false);
  assert.equal(a.handle('employee-record', 'res-acq'), false); noCalls(h);
  h.fresh = true; assert.equal(a.handle('employee-record', 'res-acq'), true, 'retour frais, même preuve : rétabli sans révocation');
});

// ---------- Victor : pas de rebinding par remontage ----------
test('B2R2 probe Victor : remontage avec NOUVEAU sceau sur instantané ancien inchangé ⇒ fiche et passage refusés (0 appel)', async () => {
  const h = await station({payload: 'off', walkinExterior: true}); const a = await make(h);
  assert.equal(a.allowed('employee-record', 'res-s'), true);
  a.destroy();
  h.seal = 'nouveau-sceau-apres-pin';                // instantané NON réappliqué
  const b = await make(h);
  assertBlind(b.read(), 'session');
  assert.equal(b.handle('employee-record', 'res-s'), false); assert.equal(b.handle('passage'), false); noCalls(h);
  h.at += 1000;                                      // l'hôte applique un instantané sous ce sceau
  assert.equal(b.handle('employee-record', 'res-s'), true);
});
test('B2R2 révocation puis restauration du même sceau, y compris après remontage ⇒ refus jusqu’à une génération plus récente', async () => {
  const h = await station(); const a = await make(h);
  const seal = h.seal; a.read();
  h.seal = null; a.read(); a.destroy();
  h.seal = seal;
  const b = await make(h);
  assertBlind(b.read(), 'sync');
  assert.equal(b.handle('employee-record', 'res-s'), false); noCalls(h);
  h.at += 1; assert.equal(b.handle('employee-record', 'res-s'), true);
});
test('B2R2 génération ou horodatage régressif ⇒ verrouillé « sync », y compris pour un nouveau montage', async () => {
  const h = await station(); const a = await make(h);
  h.at += 1000; assert.equal(a.read().locked, undefined);             // génération 2 acceptée
  const current = h.read();
  h.read = () => ({...current, updatedAt: current.updatedAt - 1});   // même génération, horodatage plus ancien
  assertBlind(a.read(), 'sync');
  h.read = () => ({...current, applied: {...current.applied, generation: 1}}); // génération plus ancienne
  assertBlind(a.read(), 'sync');
  a.destroy(); const b = await make(h);
  assertBlind(b.read(), 'sync');
  assert.equal(b.handle('employee-record', 'res-s'), false); noCalls(h);
  h.read = () => current; assert.equal(b.read().locked, undefined, 'l’instantané le plus récent reste affichable');
});
test('B2R2 A→B remontage sur projection périmée : clé de périmètre vivante ≠ clé appliquée ⇒ « sync », 0 appel', async () => {
  const h = await station({payload: 'assigned'}); const a = await make(h);
  const stale = h.read(); a.destroy();
  h.raw = {...h.raw, rank: {id: 'rang-2', name: 'Rang 2'}};          // B : autre rang, sans nouvel instantané
  h.read = () => ({...stale, employeeRights: stale.employeeRights});
  const b = await make(h);
  assertBlind(b.read(), 'sync');
  assert.equal(b.handle('employee-record', 'res-acq'), false); noCalls(h);
});
test('B2R2 contrat strict : preuve absente, contexte absent, génération future ou non entière ⇒ verrouillé, 0 appel', async () => {
  const variants = [
    h => { const r = h.read; h.read = () => { const {applied, ...s} = r(); return s; }; },
    h => { delete h.host.context; },
    h => { h.host.context = () => ({seal: h.seal, scopeKey: h.scopeKey(), generation: 0}); },
    h => { const r = h.read; h.read = () => { const s = r(); return {...s, applied: {...s.applied, generation: 1.5}}; }; },
    h => { const r = h.read; h.read = () => { const s = r(); return {...s, applied: {...s.applied, scopeKey: null}}; }; },
    h => { h.host.context = () => { throw new Error('hôte'); }; }
  ];
  for (const [i, v] of variants.entries()) {
    const h = await station({walkinExterior: true}); v(h); const a = await make(h);
    const s = a.read();
    assert.ok(s.locked, `variante ${i}`); assert.deepEqual([...s.reservations], []);
    assert.equal(a.handle('employee-record', 'res-acq'), false); assert.equal(a.handle('passage'), false); noCalls(h);
  }
});
test('B2R2 aucune délégation en état verrouillé (gestionnaire de montage) ; aucun stockage ni minuterie', async () => {
  const m = await load();
  const h = await station({walkinExterior: true});
  const touched = [];
  h.win = new Proxy(h.win, {get(t, k) { if (['localStorage', 'sessionStorage', 'indexedDB', 'setTimeout', 'setInterval'].includes(k)) touched.push(k); return t[k]; }});
  let listener = null, viewOpts = null;
  const root = {addEventListener: (t, f) => { listener = f; }, removeEventListener() {}, contains: () => true};
  const mountView = (r, o) => { viewOpts = o; return {update() {}, invalidate() {}, destroy() {}}; };
  const mounted = m.mountStationPosteCommande(root, {win: h.win, station: h.host, enabled: true, mountView});
  const click = (action, value) => listener({target: {closest: () => ({dataset: {action, value}, disabled: false})}, preventDefault() {}, stopPropagation() {}});
  click('employee-record', 'res-acq'); assert.deepEqual(h.opened, ['res-acq'], 'témoin : lié, le geste passe');
  h.opened.length = 0;
  h.seal = null;
  assert.equal(viewOpts.read().locked, 'session');
  for (const [action, value] of [['employee-record', 'res-s'], ['employee-record', 'res-acq'], ['passage', '']]) click(action, value);
  noCalls(h);
  mounted.destroy();
  assert.deepEqual(touched, []);
});
