'use strict';
// LF-CDF-01 B2 — façade Poste de commande du POSTE SALARIÉ, locale et OFF.
// Hôte station SIMULÉ (MOCK identifié) au format de l'objet que la station passe déjà à Express
// (rm-employee-station.mjs openRush) ; droits et accompagnement calculés par les VRAIES fonctions
// readServerRights et employeeEscortDecision (ui/employee/rm-employee-ui.mjs, non modifié).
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

// ---------- OFF ----------
test('B2-s OFF : enabled≠true, drapeau absent/≠1, Réception Hôtel ⇒ aucune façade', async () => {
  const m = await load(); const h = await station();
  assert.equal(m.createStationAdapter({win: h.win, station: h.host}), null);
  assert.equal(m.createStationAdapter({win: h.win, station: h.host, enabled: 'true'}), null);
  assert.equal(m.createStationAdapter({win: {...h.win, RestoCdfB2: 0}, station: h.host, enabled: true}), null);
  assert.equal(m.createStationAdapter({win: {navigator: {onLine: true}}, station: h.host, enabled: true}), null);
  assert.equal(m.createStationAdapter({win: {...h.win, RestoReception: {}}, station: h.host, enabled: true}), null, 'Réception Hôtel : jamais');
  assert.equal(m.createStationAdapter({win: h.win, station: {read: h.host.read}, enabled: true}), null, 'hôte incomplet');
});
test('B2-s OFF dynamique : drapeau retiré après montage ⇒ inerte pour toujours, même si remis', async () => {
  const h = await station(); const a = await make(h);
  assert.equal(a.handle('employee-record', 'res-s'), true);
  h.win.RestoCdfB2 = 0;
  assert.equal(a.handle('employee-record', 'res-s'), false);
  h.win.RestoCdfB2 = 1;
  assert.equal(a.handle('employee-record', 'res-s'), false, 'aucun retour silencieux');
  assert.equal(a.read().loaded, false);
  assert.deepEqual(h.opened, ['res-s']);
});

// ---------- droits : rangs ON / OFF ----------
test('B2-s rangs ON : rang attribué ou renfort actif ⇒ départ transmis à la fiche station (1 appel), reprise et accompagnement', async () => {
  for (const payload of ['assigned', 'reinforcement']) {
    const h = await station({payload}); const a = await make(h);
    assert.equal(a.read().employeeRights.defaultScope, 'mine');
    assert.equal(a.controller.availability('res-s').path, 'employee-handoff', 'aucune libération directe');
    assert.equal(a.handle('employee-record', 'res-s'), true);
    assert.equal(a.handle('employee-record', 'res-own'), true, 'reprise (own_claim serveur)');
    assert.equal(a.handle('employee-record', 'res-acq'), true, 'accompagner (libre)');
    assert.equal(a.handle('employee-record', 'res-other'), false, 'un autre poste accompagne');
    assert.deepEqual(h.opened, ['res-s', 'res-own', 'res-acq'], payload);
  }
});
test('B2-s rangs ON sans rang ni renfort (ou renfort expiré) ⇒ aucun périmètre, aucune action', async () => {
  const h = await station({payload: 'none'}); const a = await make(h);
  assert.equal(a.read().employeeRights.defaultScope, null);
  assert.equal(a.controller.availability('res-s').reason, 'scope');
  for (const id of ['res-s', 'res-own', 'res-acq']) assert.equal(a.handle('employee-record', id), false);
  // Renfort qui expire pendant le service : le serveur retire le rang au prochain instantané.
  const h2 = await station({payload: 'reinforcement'}); const b = await make(h2);
  assert.equal(b.allowed('employee-record', 'res-s'), true);
  h2.raw = {...PAYLOADS.none, can: FULL};
  assert.equal(b.handle('employee-record', 'res-s'), false);
  assert.deepEqual([...h.opened, ...h2.opened], []);
});
test('B2-s rangs OFF : defaultScope « all » vrai (work_without_rank) ⇒ autorisé ; sans accord ou contradiction ⇒ refus', async () => {
  { const h = await station({payload: 'off'}); const a = await make(h);
    assert.equal(a.read().employeeRights.defaultScope, 'all');
    assert.equal(a.handle('employee-record', 'res-s'), true); }
  for (const payload of ['offNoGrant', 'contradiction']) {
    const h = await station({payload}); const a = await make(h);
    assert.equal(a.read().employeeRights.defaultScope, null, payload);
    assert.equal(a.handle('employee-record', 'res-s'), false, payload);
    assert.deepEqual(h.opened, []);
  }
});
test('B2-s ancien contrat (workPolicy absent) ⇒ consultation seule dans le Poste de commande', async () => {
  const h = await station({payload: 'legacy'}); const a = await make(h);
  const r = a.read().employeeRights;
  assert.equal(r.defaultScope, null); assert.equal(r.canRelease, false); assert.equal(r.readOnly, true);
  assert.equal(a.handle('employee-record', 'res-s'), false);
  assert.deepEqual(h.opened, []);
});
test('B2-s droits par geste : can.release faux ⇒ pas de départ ; can.accompany faux ⇒ ni reprise ni accompagnement', async () => {
  { const h = await station({can: {accompany: true, install: true}}); const a = await make(h);
    assert.equal(a.handle('employee-record', 'res-s'), false);
    assert.equal(a.handle('employee-record', 'res-acq'), true); }
  { const h = await station({can: {release: true}}); const a = await make(h);
    assert.equal(a.handle('employee-record', 'res-own'), false);
    assert.equal(a.handle('employee-record', 'res-acq'), false);
    assert.equal(a.handle('employee-record', 'res-s'), true); }
});
test('B2-s aucune extension : la façade n’ajoute aucun droit absent du serveur', async () => {
  const h = await station({payload: 'assigned', can: {release: true}}); const a = await make(h);
  const r = a.read().employeeRights, base = (await ui()).readServerRights(h.raw);
  for (const k of ['canRelease', 'canAccompany', 'canInstall', 'canReassign', 'canViewAllergies', 'canEditLayout', 'defaultScope', 'rankId'])
    assert.equal(r[k], base[k], k);
  assert.equal(r.canWalkIn, false);
});

// ---------- accompagnement / fraîcheur ----------
test('B2-s accompagnement : marqueur absent (legacy) ou incertain ⇒ refus ; instantané périmé ou hors ligne ⇒ refus', async () => {
  { const h = await station({escortHold: 'absent'}); const a = await make(h);
    assert.equal(a.handle('employee-record', 'res-acq'), false, 'legacy non accepté ici'); }
  { const h = await station(); const a = await make(h);
    h.rows = h.rows.map(r => r.id === 'res-acq' ? {...r, claimed: undefined} : r);
    assert.equal(a.handle('employee-record', 'res-acq'), false, 'accompagnement illisible'); }
  { const h = await station(); const a = await make(h);
    h.fresh = false; assert.equal(a.handle('employee-record', 'res-s'), false, 'périmé');
    h.fresh = true; h.online = false; assert.equal(a.handle('employee-record', 'res-s'), false, 'hors ligne');
    assert.deepEqual(h.opened, []); }
});

// ---------- passages ----------
test('B2-s passage : règle station (can.walkinExterior brut) + openPassage exposé (B3) ; sinon indisponible', async () => {
  { const h = await station({walkinExterior: true}); const a = await make(h);
    assert.equal(a.read().employeeRights.canWalkIn, true);
    assert.equal(a.handle('passage'), true); assert.equal(h.passages, 1); }
  { const h = await station({walkinExterior: false}); const a = await make(h);
    assert.equal(a.read().employeeRights.canWalkIn, false); assert.equal(a.handle('passage'), false); }
  { const h = await station({walkinExterior: true, openPassage: false}); const a = await make(h);
    assert.equal(a.read().employeeRights.canWalkIn, false, 'hôte actuel : aucun point d’entrée ⇒ fail closed'); }
  { const h = await station({walkinExterior: true, payload: 'none'}); const a = await make(h);
    assert.equal(a.handle('passage'), false, 'sans périmètre'); }
});

// ---------- départ canonique, sans libération auto, sans nouvel essai, sans annulation PIN ----------
test('B2-s départ : aucune libération par la façade ; confirm() refuse (fiche station) ; aucun reçu ni annulation PIN', async () => {
  const h = await station(); const a = await make(h);
  const t = a.controller.open('res-s');
  assert.equal(t.ok, true);
  const r = await a.controller.confirm(t.ticket);
  assert.equal(r.ok, false); assert.equal(r.code, 'handoff');
  assert.equal(a.controller.undoAvailable(r.receipt), false);
  assert.deepEqual(h.opened, [], 'rien transmis sans geste explicite');
});
test('B2-s un geste = un appel ; refus de la station ⇒ pas de nouvel essai ; aucun minuteur', async () => {
  const h = await station(); let timers = 0;
  h.win.setTimeout = () => { timers++; }; h.win.setInterval = () => { timers++; };
  h.host.openReservation = id => { h.opened.push(id); return false; };
  const a = await make(h);
  assert.equal(a.handle('employee-record', 'res-s'), false);
  assert.deepEqual(h.opened, ['res-s']);
  assert.equal(timers, 0);
});
test('B2-s changement de profil / périmètre (A→B) ⇒ ancien ticket invalide ; droits relus au geste', async () => {
  const h = await station(); const a = await make(h);
  const t = a.controller.open('res-s');
  h.raw = {...PAYLOADS.off, employeeId: 'emp-2', can: FULL};
  assert.equal((await a.controller.confirm(t.ticket)).ok, false);
  assert.equal(a.handle('employee-record', 'res-s'), true, 'nouveau profil : ses propres droits serveur');
  h.raw = {...PAYLOADS.off, employeeId: 'emp-2', can: {accompany: true}};
  assert.equal(a.handle('employee-record', 'res-s'), false, 'révocation relue au geste');
});
test('B2-s montage : gestionnaire transmet seulement après la garde ; destroy retire tout', async () => {
  const m = await load(); const h = await station();
  const listeners = new Map();
  const root = {addEventListener: (n, f) => listeners.set(n, f), removeEventListener: n => listeners.delete(n), contains: () => true};
  let captured = null;
  const mountView = (r, opts) => { captured = opts; return {update() {}, invalidate() {}, destroy() {}}; };
  const mounted = m.mountStationPosteCommande(root, {win: h.win, station: h.host, enabled: true, mountView});
  assert.equal(captured.employee, true); assert.deepEqual(captured.can, {});
  const click = (action, value) => listeners.get('click')({target: {closest: () => ({dataset: {action, value}, disabled: false})}});
  click('employee-record', 'res-s'); click('employee-record', 'res-other'); click('inspect-table', '9'); click('passage');
  assert.deepEqual(h.opened, ['res-s']);
  assert.equal(h.passages, 0);
  mounted.destroy();
  assert.equal(listeners.has('click'), false);
  assert.equal(m.mountStationPosteCommande(root, {win: h.win, station: h.host, enabled: false, mountView}), null);
});
test('B2-s aucune donnée persistée', async () => {
  const touched = [];
  const storage = name => new Proxy({}, {get: (_, k) => (...args) => { touched.push([name, String(k), ...args]); return null; }});
  const h = await station(); Object.assign(h.win, {localStorage: storage('l'), sessionStorage: storage('s'), indexedDB: storage('i')});
  const a = await make(h);
  a.handle('employee-record', 'res-s'); a.controller.open('res-s'); a.read();
  assert.deepEqual(touched, []);
});
