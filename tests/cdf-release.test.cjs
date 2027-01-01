'use strict';
// Poste de commande Coup de feu — contrôleur de libération (départ constaté), A1R2.
// Ticket de confirmation créé à l'OUVERTURE, usage unique, lié au contexte ; dossier relu
// dans l'instantané courant ; « Résultat à vérifier » si le contexte change pendant l'envoi.
// Responsable : chemin canonique ou quick_release_v1 (reçu propre à l'action).
// Salarié (PIN) : droits/scope serveur, jamais d'annulation.
const test = require('node:test');
const assert = require('node:assert/strict');

const load = async () => ({
  ...(await import('../ui/coupdefeu/cdf-release.mjs')),
  fx: await import('./fixtures/cdf-service-fixture.mjs'),
  ui: await import('../ui/employee/rm-employee-ui.mjs')
});
const engine = require('../reservation-engine.js');
const deferred = () => { let resolve, reject; const p = new Promise((a, b) => { resolve = a; reject = b; }); return {p, resolve, reject}; };
const seatedOn = (snapshot, n) => snapshot.reservations.find(r => r.status === 'seated' && r.tables.includes(n));
const scopeOf = (tenant, user) => JSON.stringify([tenant, user]);

/** Responsable : `env.snap` est l'instantané courant (liveSnapshot), `env.session` le jeton de session de l'hôte. */
function manager(fx, {quick = true} = {}) {
  const env = {calls: [], session: {login: 1}, snap: fx.rushSnapshot({scope: scopeOf('tenant-a', 'user-a')})};
  env.win = {
    navigator: {onLine: true}, RestoSupabaseReady: true,
    RestoNotificationContext: {role: 'fb_admin', restaurantId: 'tenant-a', userId: 'user-a'},
    RestoExpressSnapshotRestaurantId: 'tenant-a',
    RestoServiceCapabilities: quick ? {quick_release: 1} : {},
    ReservationEngine: engine,
    RestoChangeSharedStatus: async (row, status) => { env.calls.push(['status', row.id, status]); },
    ...(quick ? {RestoCommitSharedQuickRelease: async args => { env.calls.push(['quick', args]); return args.undo ? 'ver-undo' : 'ver-released-1'; }} : {})
  };
  env.as = (tenant, user) => { env.win.RestoNotificationContext = {role: 'fb_admin', restaurantId: tenant, userId: user}; env.win.RestoExpressSnapshotRestaurantId = tenant; env.snap = {...env.snap, scope: scopeOf(tenant, user)}; };
  env.setRow = (id, patch) => { env.snap = {...env.snap, reservations: env.snap.reservations.map(r => r.id === id ? {...r, ...patch} : r)}; };
  return env;
}
const controller = (createReleaseController, env, extra = {}) =>
  createReleaseController({win: env.win, read: () => env.snap, session: () => env.session, ...extra});
const release = async (c, id) => { const o = c.open(id); return o.ok ? c.confirm(o.ticket) : o; };

test('CDF libération : responsable fb_admin, quick_release_v1, reçu propre à l’action, annulation unique', async () => {
  const {createReleaseController, UNDO_UI_MS, fx} = await load();
  const env = manager(fx);
  const c = controller(createReleaseController, env, {now: () => 1_000_000});
  const row = seatedOn(env.snap, 8);
  const a = c.availability(row.id);
  assert.deepEqual([a.allowed, a.path, a.undo, a.atomic], [true, 'quick_release_v1', true, true]);
  const r = await release(c, row.id);
  assert.equal(r.ok, true);
  assert.deepEqual(env.calls[0], ['quick', {reservationId: row.id, version: row.editVersion, tableIds: row.tableIds}]);
  assert.equal(r.receipt.kind, 'quick_release_v1');
  assert.equal(r.receipt.releaseVersion, 'ver-released-1');
  assert.ok(Object.isFrozen(r.receipt));
  assert.ok(UNDO_UI_MS < 8000, 'minuterie d’affichage plus courte que le délai serveur');
  assert.equal(c.undoAvailable(r.receipt), false, 'pas d’annulation tant que l’instantané ne montre pas la libération');
  env.setRow(row.id, {status: 'released', editVersion: 'ver-released-1'});
  assert.equal(c.undoAvailable(r.receipt), true);
  const [u1, u2] = await Promise.all([c.undo(r.receipt), c.undo(r.receipt)]);
  assert.equal(u1.ok, true); assert.equal(u2.ok, false, 'double clic : une seule annulation');
  assert.deepEqual(env.calls[1], ['quick', {reservationId: row.id, version: 'ver-released-1', tableIds: row.tableIds, undo: true}]);
  assert.equal(env.calls.length, 2);
});

test('CDF libération : sans capacité quick_release ⇒ chemin canonique non atomique, aucune annulation affichée', async () => {
  const {createReleaseController, fx} = await load();
  const env = manager(fx, {quick: false});
  const c = controller(createReleaseController, env);
  const row = seatedOn(env.snap, 8);
  const a = c.availability(row.id);
  assert.deepEqual([a.allowed, a.path, a.undo, a.atomic], [true, 'canonical', false, false]);
  const r = await release(c, row.id);
  assert.equal(r.ok, true); assert.equal(r.receipt, null);
  assert.deepEqual(env.calls, [['status', row.id, 'released']]);
});

test('CDF libération : reçu forgé, expiré, autre auteur ou autre établissement ⇒ pas d’annulation', async () => {
  const {createReleaseController, UNDO_UI_MS, fx} = await load();
  const env = manager(fx);
  let clock = 0;
  const c = controller(createReleaseController, env, {now: () => clock});
  const id = seatedOn(env.snap, 8).id;
  const r = await release(c, id);
  env.setRow(id, {status: 'released', editVersion: 'ver-released-1'});
  assert.equal(c.undoAvailable(Object.freeze({...r.receipt})), false, 'reçu non émis par ce contrôleur');
  // B1R2 : l'expiration ferme désormais la fenêtre de façon IRRÉVERSIBLE (relecture B1R1, cas 2) :
  // le contrôle « expiré » est déplacé en fin de test, sur un second reçu, avec le verrou en plus.
  env.win.RestoServiceCapabilities = {quick_release: 0};
  assert.equal(c.undoAvailable(r.receipt), false, 'capacité retirée');
  env.win.RestoServiceCapabilities = {quick_release: 1};
  assert.equal(c.undoAvailable(r.receipt), true, 'contrôle témoin');
  env.as('tenant-a', 'user-b');
  assert.equal(c.undoAvailable(r.receipt), false, 'autre auteur');
  env.as('tenant-b', 'user-a');
  assert.equal(c.undoAvailable(r.receipt), false, 'autre établissement');
  env.as('tenant-a', 'user-a');
  assert.equal(c.undoAvailable(r.receipt), false, 'retour au même compte : invalidation irréversible');
  assert.equal((await c.undo(r.receipt)).ok, false);
  assert.equal(env.calls.length, 1);
  const id2 = env.snap.reservations.find(x => x.status === 'seated' && x.id !== id && x.tableIds?.length).id;
  const r2 = await release(c, id2);
  env.setRow(id2, {status: 'released', editVersion: r2.receipt.releaseVersion});
  assert.equal(c.undoAvailable(r2.receipt), true, 'contrôle témoin (second reçu)');
  clock = UNDO_UI_MS; assert.equal(c.undoAvailable(r2.receipt), false, 'expiré côté affichage');
  clock = 0; assert.equal(c.undoAvailable(r2.receipt), false, 'retour d’horloge : reste fermé');
});

test('CDF libération : réponse serveur sans version ⇒ libération enregistrée mais aucune annulation', async () => {
  const {createReleaseController, fx} = await load();
  const env = manager(fx);
  env.win.RestoCommitSharedQuickRelease = async () => null;
  const r = await release(controller(createReleaseController, env), seatedOn(env.snap, 8).id);
  assert.equal(r.ok, true); assert.equal(r.receipt, null);
});

test('CDF libération : confirmation explicite obligatoire (ticket), même au-delà de la durée estimée', async () => {
  const {createReleaseController, fx} = await load();
  const env = manager(fx);
  const c = controller(createReleaseController, env);
  for (const forged of [undefined, null, {}, Object.freeze(Object.create(null))]) assert.equal((await c.confirm(forged)).code, 'unconfirmed');
  const o = c.open(seatedOn(env.snap, 8).id);
  c.cancel(o.ticket);
  assert.equal((await c.confirm(o.ticket)).code, 'unconfirmed', 'fermer la confirmation détruit le ticket');
  assert.equal(env.calls.length, 0);
});

test('CDF libération : départ constatable avant la fin estimée (aucune borne de durée)', async () => {
  const {createReleaseController, fx} = await load();
  const env = manager(fx);
  assert.equal(controller(createReleaseController, env).availability(seatedOn(env.snap, 1).id).allowed, true);
});

test('CDF libération : hors ligne, synchronisation non prête ou données périmées ⇒ refus sans appel', async () => {
  const {createReleaseController, fx} = await load();
  for (const patch of [e => { e.win.navigator.onLine = false; }, e => { e.win.RestoSupabaseReady = false; }, e => { e.snap = {...e.snap, fresh: false}; }]) {
    const env = manager(fx); patch(env);
    const c = controller(createReleaseController, env);
    const id = seatedOn(env.snap, 8).id;
    assert.equal(c.availability(id).reason, 'offline');
    assert.equal((await release(c, id)).code, 'offline');
    assert.equal(env.calls.length, 0);
  }
  // Passage hors ligne entre l'ouverture et la confirmation.
  const env = manager(fx), c = controller(createReleaseController, env);
  const o = c.open(seatedOn(env.snap, 8).id);
  env.win.navigator.onLine = false;
  assert.equal((await c.confirm(o.ticket)).code, 'offline');
  assert.equal(env.calls.length, 0);
});

test('CDF libération : double clic ⇒ un seul appel ; aucun succès annoncé avant la réponse serveur', async () => {
  const {createReleaseController, fx} = await load();
  const env = manager(fx);
  const gate = deferred();
  env.win.RestoCommitSharedQuickRelease = async args => { env.calls.push(['quick', args]); return gate.p; };
  const c = controller(createReleaseController, env);
  const id = seatedOn(env.snap, 8).id;
  const o = c.open(id);
  let settled = false;
  const first = c.confirm(o.ticket).then(r => { settled = true; return r; });
  assert.equal((await c.confirm(o.ticket)).code, 'unconfirmed', 'ticket déjà consommé');
  assert.equal((await release(c, id)).code, 'pending', 'second ticket pendant l’envoi');
  await new Promise(r => setTimeout(r, 5));
  assert.equal(settled, false, 'pas d’optimisme');
  gate.resolve('ver-x');
  assert.equal((await first).ok, true);
  assert.equal(env.calls.length, 1);
});

test('CDF libération : deux postes — l’autre poste a déjà libéré ⇒ refus serveur relayé, pas de succès', async () => {
  const {createReleaseController, fx} = await load();
  const env = manager(fx);
  env.win.RestoCommitSharedQuickRelease = async () => { throw Object.assign(Error('Ce client n’est plus installé sur ces tables. Vérifiez le plan.'), {code: '40001'}); };
  const r = await release(controller(createReleaseController, env), seatedOn(env.snap, 8).id);
  assert.equal(r.ok, false); assert.equal(r.code, 'server'); assert.match(r.message, /plus installé/);
});

test('CDF libération : même réservation mais version, statut ou révision changés ⇒ refus local avant écriture', async () => {
  const {createReleaseController, fx} = await load();
  for (const change of [e => e.setRow(e.id, {editVersion: 'newer'}), e => e.setRow(e.id, {status: 'released'}), e => { e.snap = {...e.snap, revision: 'rev-2'}; }]) {
    const env = manager(fx); env.id = seatedOn(env.snap, 8).id;
    const c = controller(createReleaseController, env);
    const o = c.open(env.id);
    change(env);
    assert.equal((await c.confirm(o.ticket)).code, 'changed');
    assert.equal(env.calls.length, 0);
  }
});

test('CDF libération : table fusionnée ⇒ toutes ses tables envoyées ; tables modifiées ⇒ refus', async () => {
  const {createReleaseController, fx} = await load();
  const env = manager(fx);
  const fused = {...seatedOn(env.snap, 8), id: 'res-fused', tables: [23, 24], tableIds: ['00000000-0000-4000-8000-000000001023', '00000000-0000-4000-8000-000000001024']};
  env.snap = {...env.snap, reservations: [...env.snap.reservations, fused]};
  assert.equal((await release(controller(createReleaseController, env), 'res-fused')).ok, true);
  assert.deepEqual(env.calls[0][1].tableIds, fused.tableIds);
  const env2 = manager(fx);
  env2.snap = {...env2.snap, reservations: [...env2.snap.reservations, fused]};
  const c = controller(createReleaseController, env2), o = c.open('res-fused');
  env2.setRow('res-fused', {tables: [23], tableIds: [fused.tableIds[0]]});
  assert.equal((await c.confirm(o.ticket)).code, 'changed');
  const env3 = manager(fx);
  env3.snap = {...env3.snap, reservations: [...env3.snap.reservations, fused]};
  const c3 = controller(createReleaseController, env3), o3 = c3.open('res-fused');
  env3.setRow('res-fused', {tableIds: [fused.tableIds[0], '00000000-0000-4000-8000-000000009999']});
  assert.equal((await c3.confirm(o3.ticket)).code, 'changed', 'UUID de table exact, pas seulement le numéro');
  assert.equal(env2.calls.length + env3.calls.length, 0);
});

test('CDF libération : occupant installé la veille ⇒ libérable', async () => {
  const {createReleaseController, fx} = await load();
  const env = manager(fx);
  assert.equal((await release(controller(createReleaseController, env), 'res-yesterday')).ok, true);
});

test('CDF libération : changement d’établissement/utilisateur pendant l’appel ⇒ « Résultat à vérifier », ni reçu ni succès', async () => {
  const {createReleaseController, fx} = await load();
  const env = manager(fx);
  const gate = deferred();
  env.win.RestoCommitSharedQuickRelease = async () => gate.p;
  const c = controller(createReleaseController, env);
  const pending = release(c, seatedOn(env.snap, 8).id);
  env.as('tenant-b', 'user-a');
  gate.resolve('ver-1');
  const r = await pending;
  assert.equal(r.ok, false); assert.equal(r.code, 'verify'); assert.equal(r.receipt, null);
  assert.match(r.message, /Résultat à vérifier/);
});

test('CDF libération : Réception, rôle non fb_admin, snapshot d’un autre établissement ou sans session ⇒ refus', async () => {
  const {createReleaseController, fx} = await load();
  const cases = [e => { e.win.RestoReception = {}; }, e => { e.win.RestoNotificationContext.role = 'reception'; },
    e => { e.win.RestoNotificationContext.role = 'Responsable'; }, e => { e.win.RestoExpressSnapshotRestaurantId = 'tenant-b'; },
    e => { e.snap = {...e.snap, scope: scopeOf('tenant-a', 'user-z')}; }, e => { e.session = null; }];
  for (const patch of cases) {
    const env = manager(fx); patch(env);
    const c = controller(createReleaseController, env);
    const id = seatedOn(env.snap, 8).id;
    assert.equal(c.availability(id).allowed, false);
    assert.equal((await release(c, id)).code, 'forbidden');
    assert.equal(env.calls.length, 0);
  }
});

// ---------- Victor : liaison au contexte ----------
test('CDF R2-1 : confirmation ouverte par Alice, Bob connecté avant le geste ⇒ aucun appel, aucun reçu', async () => {
  const {createReleaseController, fx} = await load();
  const env = manager(fx);
  const c = controller(createReleaseController, env);
  const o = c.open(seatedOn(env.snap, 8).id);
  assert.equal(o.ok, true);
  env.as('tenant-a', 'user-b');
  const r = await c.confirm(o.ticket);
  assert.equal(r.ok, false); assert.equal(r.code, 'context'); assert.equal(r.receipt, null);
  env.as('tenant-a', 'user-a');
  assert.equal((await c.confirm(o.ticket)).code, 'unconfirmed', 'ticket consommé, aucun nouvel essai');
  const o2 = c.open(seatedOn(env.snap, 8).id);
  assert.equal((await c.confirm(o2.ticket)).ok, true, 'contrôle témoin : un nouveau ticket d’Alice fonctionne');
  assert.equal(env.calls.length, 1);
  // Même compte mais nouvelle session (déconnexion/reconnexion) entre ouverture et geste.
  const env2 = manager(fx), c2 = controller(createReleaseController, env2), o3 = c2.open(seatedOn(env2.snap, 8).id);
  env2.session = {login: 2};
  assert.equal((await c2.confirm(o3.ticket)).code, 'context');
  // Changement de service entre ouverture et geste.
  const env3 = manager(fx), c3 = controller(createReleaseController, env3), o4 = c3.open(seatedOn(env3.snap, 8).id);
  env3.snap = {...env3.snap, service: {...env3.snap.service, key: 'lunch', start: '12:00', end: '15:00'}};
  assert.equal((await c3.confirm(o4.ticket)).code, 'context');
  // Remontage signalé par l'hôte.
  const env4 = manager(fx), c4 = controller(createReleaseController, env4), o5 = c4.open(seatedOn(env4.snap, 8).id);
  c4.invalidate();
  assert.equal((await c4.confirm(o5.ticket)).code, 'context');
  assert.equal(env2.calls.length + env3.calls.length + env4.calls.length, 0);
});

test('CDF R2-3 : déconnexion puis retour du même compte, ou déjeuner→dîner ⇒ annulation perdue définitivement', async () => {
  const {createReleaseController, fx} = await load();
  const prepare = async () => {
    const env = manager(fx), c = controller(createReleaseController, env, {now: () => 0});
    const id = seatedOn(env.snap, 8).id, r = await release(c, id);
    env.setRow(id, {status: 'released', editVersion: 'ver-released-1'});
    assert.equal(c.undoAvailable(r.receipt), true, 'témoin');
    return {env, c, r};
  };
  { // Déconnexion observée puis retour, même jeton de session.
    const {env, c, r} = await prepare();
    const ctx = env.win.RestoNotificationContext;
    env.win.RestoNotificationContext = null;
    assert.equal(c.undoAvailable(r.receipt), false);
    env.win.RestoNotificationContext = {...ctx};
    assert.equal(c.undoAvailable(r.receipt), false);
    assert.equal((await c.undo(r.receipt)).ok, false);
    assert.equal(env.calls.length, 1);
  }
  { // Reconnexion non observée : le jeton de session change.
    const {env, c, r} = await prepare();
    env.session = {login: 2};
    assert.equal(c.undoAvailable(r.receipt), false);
    env.session = env.session; assert.equal(c.undoAvailable(r.receipt), false);
  }
  { // Déjeuner → dîner, puis retour au même cadre.
    const {env, c, r} = await prepare();
    const service = env.snap.service;
    env.snap = {...env.snap, service: {...service, key: 'lunch'}};
    assert.equal(c.undoAvailable(r.receipt), false);
    env.snap = {...env.snap, service};
    assert.equal(c.undoAvailable(r.receipt), false);
  }
  { // Remontage / fermeture signalés par l'hôte.
    const {c, r} = await prepare();
    c.invalidate();
    assert.equal(c.undoAvailable(r.receipt), false);
  }
  { // Table de nouveau occupée par un autre dossier.
    const {env, c, r} = await prepare();
    env.setRow(r.receipt.reservationId, {status: 'seated'});
    assert.equal(c.undoAvailable(r.receipt), false);
  }
});

// ---------- Salarié (passerelle PIN) ----------
function employeeSetup(fx, ui, rightsPayload, {release = true} = {}) {
  const env = {calls: [], token: {station: 1}};
  const scopeFor = payload => {
    const r = ui.readServerRights(payload);
    return r.defaultScope ? JSON.stringify(['e1', 'policy1', '2026-12-31', 'dinner', r.defaultScope, payload.rank?.id ?? null, r.canRelease]) : null;
  };
  // Format réel du poste (version / table_ids), voir toStationRow plus bas.
  env.snapFor = payload => {
    const base = fx.rushSnapshot();
    return {...base, reservations: base.reservations.map(toStationRow), scope: scopeFor(payload), employeeRights: ui.readServerRights(payload),
      employeeScope: {start: 1, end: 2}};
  };
  env.snap = env.snapFor(rightsPayload);
  env.employee = {
    read: () => env.snap, session: () => env.token,
    openReservation: id => { env.calls.push(['open', id]); return true; },
    ...(release ? {release: async args => { env.calls.push(['release', args]); return {ok: true}; }} : {})
  };
  env.win = {navigator: {onLine: true}};
  return env;
}
const policyRights = (scope, extra = {}) => ({workPolicy: 1, employeeId: 'e1', role: 'server', rank: scope === 'mine' ? {id: 'rank-b', name: 'B'} : null,
  scopes: scope ? [scope] : [], defaultScope: scope, can: {accompany: Boolean(scope), install: Boolean(scope), release: Boolean(scope), ...extra}});
const employeeController = (createReleaseController, env) => createReleaseController({win: env.win, employee: env.employee});

test('CDF libération salarié : rangs OFF + sans rang autorisé ⇒ libération sur place, jamais d’annulation', async () => {
  const {createReleaseController, fx, ui} = await load();
  const env = employeeSetup(fx, ui, policyRights('all'));
  const c = employeeController(createReleaseController, env);
  const row = seatedOn(env.snap, 8);
  const a = c.availability(row.id);
  assert.deepEqual([a.allowed, a.path, a.undo], [true, 'employee', false]);
  const r = await release(c, row.id);
  assert.equal(r.ok, true); assert.equal(r.receipt, null);
  assert.deepEqual(env.calls, [['release', {reservationId: row.id, version: row.version, tableIds: row.table_ids}]]);
  assert.equal(c.undoAvailable({kind: 'quick_release_v1'}), false);
});

test('CDF libération salarié : rang attribué ou renfort valide ⇒ autorisé ; sans release ⇒ refus', async () => {
  const {createReleaseController, fx, ui} = await load();
  const ok = employeeSetup(fx, ui, policyRights('mine'));
  assert.equal(employeeController(createReleaseController, ok).availability(seatedOn(ok.snap, 8).id).allowed, true);
  const no = employeeSetup(fx, ui, policyRights('mine', {release: false}));
  const c = employeeController(createReleaseController, no);
  const id = seatedOn(no.snap, 8).id;
  assert.equal(c.availability(id).reason, 'forbidden');
  assert.equal((await release(c, id)).code, 'forbidden');
  assert.equal(no.calls.length, 0);
});

test('CDF libération salarié : rangs ON sans attribution ni renfort (scope nul) ⇒ refus, message d’attente', async () => {
  const {createReleaseController, fx, ui} = await load();
  const s = employeeSetup(fx, ui, policyRights(null));
  const a = employeeController(createReleaseController, s).availability(seatedOn(s.snap, 8).id);
  assert.equal(a.allowed, false); assert.equal(a.reason, 'scope'); assert.match(a.message, /responsable|renfort/i);
  // Droit déclaré mais contrat contradictoire (rang absent en « mine ») : aucun droit fabriqué.
  const bad = employeeSetup(fx, ui, {...policyRights('mine'), rank: null});
  assert.equal(employeeController(createReleaseController, bad).availability(seatedOn(bad.snap, 8).id).allowed, false);
});

test('CDF libération salarié : renfort expiré/révoqué pendant la confirmation ⇒ annulé avant appel', async () => {
  const {createReleaseController, fx, ui} = await load();
  const s = employeeSetup(fx, ui, policyRights('mine'));
  const c = employeeController(createReleaseController, s);
  const o = c.open(seatedOn(s.snap, 8).id);
  s.snap = s.snapFor(policyRights(null));
  assert.equal((await c.confirm(o.ticket)).code, 'context');
  // Retour au même rang après révocation : le ticket reste perdu.
  const s2 = employeeSetup(fx, ui, policyRights('mine'));
  const c2 = employeeController(createReleaseController, s2), o2 = c2.open(seatedOn(s2.snap, 8).id);
  const before = s2.snap;
  s2.snap = s2.snapFor(policyRights(null)); c2.availability('x');
  s2.snap = before;
  assert.equal((await c2.confirm(o2.ticket)).code, 'context');
  assert.equal(s.calls.length + s2.calls.length, 0);
});

test('CDF R2-2 : PIN — lecture courante même scope mais fresh:false et sans dossier ⇒ aucun appel', async () => {
  const {createReleaseController, fx, ui} = await load();
  const s = employeeSetup(fx, ui, policyRights('all'));
  const c = employeeController(createReleaseController, s);
  const o = c.open(seatedOn(s.snap, 8).id);
  assert.equal(o.ok, true);
  s.snap = {...s.snap, fresh: false, reservations: []};
  const r = await c.confirm(o.ticket);
  assert.equal(r.ok, false); assert.equal(r.code, 'offline');
  s.snap = {...s.snap, fresh: true};
  const o2 = c.open(seatedOn(s.snapFor(policyRights('all')), 8).id);
  assert.equal(o2.ok, false, 'dossier absent de la lecture courante : rien à confirmer');
  // Même scope, frais, mais droit release retiré sans changement de clé (contrat incomplet) ⇒ refus.
  const s3 = employeeSetup(fx, ui, policyRights('all'));
  const c3 = employeeController(createReleaseController, s3), o3 = c3.open(seatedOn(s3.snap, 8).id);
  s3.snap = {...s3.snap, employeeRights: {...s3.snap.employeeRights, canRelease: false}};
  assert.equal((await c3.confirm(o3.ticket)).code, 'forbidden');
  assert.equal(s.calls.length + s3.calls.length, 0);
});

test('CDF R2-4 : PIN — pendant l’appel, même scope mais fresh:false/canRelease:false ⇒ « Résultat à vérifier »', async () => {
  const {createReleaseController, fx, ui} = await load();
  for (const after of [s => ({...s, fresh: false}), s => ({...s, employeeRights: {...s.employeeRights, canRelease: false}}),
    s => ({...s, scope: null}), () => null]) {
    const s = employeeSetup(fx, ui, policyRights('all'));
    s.employee.release = async args => { s.calls.push(args); s.snap = after(s.snap); return {ok: true}; };
    const r = await release(employeeController(createReleaseController, s), seatedOn(s.snap, 8).id);
    assert.equal(r.ok, false); assert.equal(r.code, 'verify'); assert.equal(r.receipt, null);
    assert.equal(s.calls.length, 1, 'un seul appel, aucun nouvel essai automatique');
  }
  // Session du poste changée pendant l'appel.
  const s = employeeSetup(fx, ui, policyRights('all'));
  s.employee.release = async () => { s.token = {station: 2}; return {ok: true}; };
  assert.equal((await release(employeeController(createReleaseController, s), seatedOn(s.snap, 8).id)).code, 'verify');
});

test('CDF libération salarié : poste sans fonction de libération ou sans sceau de session ⇒ chemin existant (fiche du poste)', async () => {
  const {createReleaseController, fx, ui} = await load();
  const s = employeeSetup(fx, ui, policyRights('all'), {release: false});
  const c = employeeController(createReleaseController, s);
  const id = seatedOn(s.snap, 8).id;
  const a = c.availability(id);
  assert.deepEqual([a.allowed, a.path, a.undo], [true, 'employee-handoff', false]);
  assert.equal((await release(c, id)).code, 'handoff');
  const s2 = employeeSetup(fx, ui, policyRights('all'));
  delete s2.employee.session;
  assert.equal(employeeController(createReleaseController, s2).availability(id).path, 'employee-handoff');
  assert.equal(s2.calls.length, 0);
});

test('CDF libération salarié : refus serveur relayé, aucun reçu même si quick_release existe côté fenêtre', async () => {
  const {createReleaseController, fx, ui} = await load();
  const s = employeeSetup(fx, ui, policyRights('all'));
  s.employee.release = async () => ({ok: false, code: 'conflict'});
  Object.assign(s.win, {RestoServiceCapabilities: {quick_release: 1}, RestoCommitSharedQuickRelease: async () => 'v'});
  const r = await release(employeeController(createReleaseController, s), seatedOn(s.snap, 8).id);
  assert.equal(r.ok, false); assert.equal(r.receipt, null); assert.match(r.message, /changé|indisponible/);
});

// ---------- A1R3 (revue Victor) ----------
// Format réel du poste salarié (rm-employee-station.mjs model(), L234–257) : `...row` du serveur
// conserve `version` et `table_ids` (UUID), `tables` = numéros d'affichage ; ni editVersion ni tableIds.
function toStationRow(r) {
  if (r.table_ids) return r;
  const {editVersion, tableIds, ...rest} = r;
  return {...rest, version: editVersion, table_ids: [...tableIds]};
}
function stationSetup(fx, ui, rightsPayload) {
  const env = employeeSetup(fx, ui, rightsPayload);
  env.snap = {...env.snap, reservations: env.snap.reservations.map(toStationRow)};
  env.setRow = (id, patch) => { env.snap = {...env.snap, reservations: env.snap.reservations.map(r => r.id === id ? {...r, ...patch} : r)}; };
  return env;
}

test('CDF R3-1 : PIN format réel — version/table_ids canoniques transmis, sans jeton de session', async () => {
  const {createReleaseController, fx, ui} = await load();
  const s = stationSetup(fx, ui, policyRights('all'));
  const row = seatedOn(s.snap, 8);
  assert.equal(row.editVersion, undefined); assert.equal(row.tableIds, undefined);
  const r = await release(employeeController(createReleaseController, s), row.id);
  assert.equal(r.ok, true);
  assert.deepEqual(s.calls, [['release', {reservationId: row.id, version: row.version, tableIds: row.table_ids}]]);
  assert.ok(!JSON.stringify(r).includes('station'), 'aucun jeton exposé dans le résultat');
});

test('CDF R3-1 : PIN format réel — version v1→v2 entre ouverture et geste ⇒ refus sans appel', async () => {
  const {createReleaseController, fx, ui} = await load();
  const s = stationSetup(fx, ui, policyRights('all'));
  const c = employeeController(createReleaseController, s);
  const row = seatedOn(s.snap, 8);
  const o = c.open(row.id);
  assert.equal(o.ok, true);
  s.setRow(row.id, {version: 'v2'});
  assert.equal((await c.confirm(o.ticket)).code, 'changed');
  const s2 = stationSetup(fx, ui, policyRights('all'));
  const c2 = employeeController(createReleaseController, s2), o2 = c2.open(row.id);
  s2.setRow(row.id, {table_ids: [row.table_ids[0].replace(/\d$/, '9')]});
  assert.equal((await c2.confirm(o2.ticket)).code, 'changed', 'UUID de table changé, même numéro');
  assert.equal(s.calls.length + s2.calls.length, 0);
});

test('CDF R3-1 : identité absente ou incohérente ⇒ refus (fail closed), pas de déduction depuis les numéros', async () => {
  const {createReleaseController, fx, ui} = await load();
  const bad = [
    r => ({...r, version: undefined}), r => ({...r, version: ''}),
    r => ({...r, editVersion: 'autre'}), r => ({...r, tableIds: ['00000000-0000-4000-8000-00000000dead']}),
    r => ({...r, table_ids: []}), r => ({...r, table_ids: undefined}),
    r => ({...r, table_ids: [...r.table_ids, '00000000-0000-4000-8000-000000002000']}),
    r => ({...r, table_ids: [r.table_ids[0], r.table_ids[0]], tables: [8, 8]})
  ];
  for (const corrupt of bad) {
    const s = stationSetup(fx, ui, policyRights('all'));
    const id = seatedOn(s.snap, 8).id;
    s.snap = {...s.snap, reservations: s.snap.reservations.map(r => r.id === id ? corrupt(r) : r)};
    const c = employeeController(createReleaseController, s);
    assert.equal(c.availability(id).allowed, false);
    assert.equal((await release(c, id)).ok, false);
    assert.equal(s.calls.length, 0);
  }
  // Responsable : editVersion obligatoire, version brute incohérente refusée.
  for (const corrupt of [r => ({...r, editVersion: undefined}), r => ({...r, version: 'autre'})]) {
    const env = manager(fx);
    const id = seatedOn(env.snap, 8).id;
    env.setRow(id, corrupt(seatedOn(env.snap, 8)));
    const c = controller(createReleaseController, env);
    assert.equal(c.availability(id).allowed, false);
    assert.equal(env.calls.length, 0);
  }
});

test('CDF R3-2 : responsable — réponse reçue mais post-lecture périmée/hors ligne ⇒ « Résultat à vérifier », sans reçu', async () => {
  const {createReleaseController, fx} = await load();
  for (const after of [e => { e.snap = {...e.snap, fresh: false}; }, e => { e.win.navigator.onLine = false; }, e => { e.win.RestoSupabaseReady = false; }]) {
    for (const quick of [true, false]) {
      const env = manager(fx, {quick});
      if (quick) env.win.RestoCommitSharedQuickRelease = async args => { env.calls.push(['quick', args]); after(env); return 'ver-released-1'; };
      else env.win.RestoChangeSharedStatus = async row => { env.calls.push(['status', row.id]); after(env); };
      const r = await release(controller(createReleaseController, env), seatedOn(env.snap, 8).id);
      assert.equal(r.ok, false); assert.equal(r.code, 'verify'); assert.equal(r.receipt, null);
      assert.equal(r.mutation, 'acknowledged', 'le serveur a répondu : écriture connue, écran non vérifié');
      assert.equal(env.calls.length, 1, 'aucun nouvel essai');
    }
  }
  // Exception pendant l'envoi puis contexte changé : écriture inconnue.
  const env = manager(fx);
  env.win.RestoCommitSharedQuickRelease = async () => { env.as('tenant-b', 'user-a'); throw Error('réseau'); };
  const r = await release(controller(createReleaseController, env), seatedOn(env.snap, 8).id);
  assert.equal(r.code, 'verify'); assert.equal(r.mutation, 'unknown');
});

test('CDF R3-3 : annulation — version exacte du reçu et occupation courante exigées', async () => {
  const {createReleaseController, fx} = await load();
  const prepare = async () => {
    const env = manager(fx), c = controller(createReleaseController, env, {now: () => 0});
    const row = seatedOn(env.snap, 8), r = await release(c, row.id);
    return {env, c, r, row};
  };
  { const {env, c, r, row} = await prepare();
    env.setRow(row.id, {status: 'released', editVersion: 'ver-999'});
    assert.equal(c.undoAvailable(r.receipt), false, 'ligne libérée mais version différente du reçu');
    assert.equal((await c.undo(r.receipt)).ok, false); assert.equal(env.calls.length, 1); }
  { const {env, c, r, row} = await prepare();
    env.setRow(row.id, {status: 'released', editVersion: 'ver-released-1'});
    assert.equal(c.undoAvailable(r.receipt), true, 'témoin');
    const intruder = {...row, id: 'res-intrus', status: 'seated', editVersion: 'vx'};
    env.snap = {...env.snap, reservations: [...env.snap.reservations, intruder]};
    assert.equal(c.undoAvailable(r.receipt), false, 'table de nouveau occupée visible');
    assert.equal((await c.undo(r.receipt)).ok, false); assert.equal(env.calls.length, 1); }
  { const {env, c, r, row} = await prepare();
    env.setRow(row.id, {status: 'released', editVersion: 'ver-released-1', tableIds: [row.tableIds[0].replace(/\d$/, '7')]});
    assert.equal(c.undoAvailable(r.receipt), false, 'UUID de table différent'); }
});

test('CDF R3-1 (repro Victor) : version brute v1→v2, editVersion absent ⇒ jamais d’appel avec v2', async () => {
  const {createReleaseController, fx, ui} = await load();
  const s = employeeSetup(fx, ui, policyRights('all'));
  const id = seatedOn(s.snap, 8).id;
  s.snap = {...s.snap, reservations: s.snap.reservations.map(r => {
    if (r.id !== id) return r;
    const {editVersion, ...rest} = r; return {...rest, version: 'v1'};
  })};
  const c = employeeController(createReleaseController, s);
  const o = c.open(id);
  s.snap = {...s.snap, reservations: s.snap.reservations.map(r => r.id === id ? {...r, version: 'v2'} : r)};
  if (o.ok) await c.confirm(o.ticket);
  assert.deepEqual(s.calls, [], 'aucun appel (ni v1 ni v2)');
});
