'use strict';
// LF-CDF-01 B3bR2 — mini-protocole de session strict (preuve positive, fail closed) :
// chaque envoi (départ, annulation) lié à la session exacte du ticket/reçu, réponse liée à cette session,
// réauthentification même compte sans événement ou événement retardé ⇒ rien n'est envoyé ; réponse tardive ⇒ incertain.
// Aucune signature JWT vérifiée côté client (impossible) ; aucune garantie serveur revendiquée.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const load = async () => ({
  ...(await import('../ui/coupdefeu/cdf-release.mjs')),
  session: await import('../ui/coupdefeu/cdf-manager-session.mjs'),
  fx: await import('./fixtures/cdf-service-fixture.mjs')
});
const engine = require('../reservation-engine.js');
const scopeOf = (t, u) => JSON.stringify([t, u]);
const seatedOn = (snapshot, n) => snapshot.reservations.find(r => r.status === 'seated' && r.tables.includes(n));
const S1 = '11111111-1111-4111-8111-111111111111', S2 = '22222222-2222-4222-8222-222222222222', V1 = '33333333-3333-4333-8333-333333333333';

function env(fx, {bound = true, reply = null, during = null, unbound = null} = {}) {
  const e = {calls: [], legacy: [], session: {login: 1}, auth: {session: S1, user: 'user-a'}, snap: fx.rushSnapshot({scope: scopeOf('tenant-a', 'user-a')})};
  e.win = {
    navigator: {onLine: true}, RestoSupabaseReady: true,
    RestoNotificationContext: {role: 'fb_admin', restaurantId: 'tenant-a', userId: 'user-a'},
    RestoExpressSnapshotRestaurantId: 'tenant-a', RestoServiceCapabilities: {quick_release: 1}, ReservationEngine: engine, RestoNotificationContextEpoch: 1,
    RestoChangeSharedStatus: async (row, status) => { e.legacy.push(['status', row.id, status]); },
    RestoCommitSharedQuickRelease: async args => { e.legacy.push(['quick', args]); return 'ver-legacy'; }
  };
  if (bound) Object.assign(e.win, {RestoBoundCommitContract: 1, RestoCommitSharedQuickReleaseBound: async args => {
    if (unbound?.(args)) throw Object.assign(Error('Session non vérifiable'), {code: 'SESSION_UNBOUND', notSent: true});
    e.calls.push(args); await null; during?.(e);
    return reply ? reply(args) : {version: V1, session: args.expectedSession, actor: args.expectedUser};
  }});
  return e;
}
const ctrl = (create, e) => create({win: e.win, read: () => e.snap, session: () => e.session, requireAtomic: true,
  bindSession: () => e.auth && {...e.auth}});

test('B3bR2 hôte SANS commit lié (candidat) : refus « bridge » (B3bR3), aucun envoi, jamais le commit non lié', async () => {
  const {createReleaseController, fx} = await load();
  const e = env(fx, {bound: false}), c = ctrl(createReleaseController, e), row = seatedOn(e.snap, 8);
  const a = c.availability(row.id);
  // B3bR3 : raison distincte « bridge » (raccord hôte absent), jamais confondue avec une session invalide.
  assert.deepEqual([a.allowed, a.reason], [false, 'bridge']);
  assert.match(a.message, /raccord serveur sécurisé n’est pas encore installé/); assert.equal(c.blockReason(), 'bridge');
  assert.equal(c.open(row.id).ok, false); assert.equal(c.sessionBlocked(), true); assert.deepEqual(e.legacy, []);
});

test('B3bR2 session non prouvable (garde perdue) : refus « session », rien envoyé', async () => {
  const {createReleaseController, fx} = await load();
  const e = env(fx); e.auth = null;
  const c = ctrl(createReleaseController, e), row = seatedOn(e.snap, 8);
  assert.equal(c.availability(row.id).reason, 'session'); assert.deepEqual([e.calls, e.legacy], [[], []]);
});

test('B3bR2 envoi : session ET utilisateur attendus transmis, commit lié seul (jamais le commit non lié)', async () => {
  const {createReleaseController, fx} = await load();
  const e = env(fx), c = ctrl(createReleaseController, e), row = seatedOn(e.snap, 8);
  const r = await c.confirm(c.open(row.id).ticket);
  assert.equal(r.ok, true);
  assert.deepEqual(e.calls, [{reservationId: row.id, version: row.editVersion, tableIds: row.tableIds, expectedSession: S1, expectedUser: 'user-a',
    expectedContext: e.win.RestoNotificationContext, expectedEpoch: 1, expectedTenant: 'tenant-a', expectedRole: 'fb_admin'}]);
  assert.deepEqual(e.legacy, []);
});

test('B3bR2 réauth même compte ENTRE ouverture et confirmation : rien envoyé (session ≠ ticket), aucun incertain', async () => {
  const {createReleaseController, fx} = await load();
  const e = env(fx), c = ctrl(createReleaseController, e), row = seatedOn(e.snap, 8);
  const o = c.open(row.id); e.auth = {session: S2, user: 'user-a'};
  const r = await c.confirm(o.ticket);
  assert.equal(r.ok, false); assert.notEqual(r.code, 'verify'); assert.deepEqual(e.calls, []);
});

test('B3bR2 réauth SANS événement (garde encore sur l’ancienne session) : l’hôte détecte le bearer différent ⇒ rien envoyé, refus « session »', async () => {
  const {createReleaseController, fx} = await load();
  const e = env(fx, {unbound: () => true}), c = ctrl(createReleaseController, e), row = seatedOn(e.snap, 8);
  const r = await c.confirm(c.open(row.id).ticket);
  assert.deepEqual([r.ok, r.code], [false, 'session']); assert.equal(r.receipt ?? null, null); assert.deepEqual(e.calls, []);
  assert.equal(c.awaitingSync(), false, 'rien envoyé ⇒ pas d’incertain');
});

test('B3bR2 réponse d’une AUTRE session ou réponse non liée : « à vérifier », aucun reçu', async () => {
  const {createReleaseController, fx} = await load();
  for (const reply of [() => ({version: V1, session: S2, actor: 'user-a'}), () => 'ver-nu', () => null]) {
    const e = env(fx, {reply}), c = ctrl(createReleaseController, e), row = seatedOn(e.snap, 8);
    const r = await c.confirm(c.open(row.id).ticket);
    assert.equal(r.ok, false); assert.equal(r.code, 'verify'); assert.equal(r.receipt ?? null, null);
    assert.equal(e.calls.length, 1); assert.equal(c.awaitingSync(), true);
  }
});

test('B3bR2 envoi en attente puis session changée avant la réponse TARDIVE : « à vérifier », aucun reçu', async () => {
  const {createReleaseController, fx} = await load();
  const e = env(fx, {during: x => { x.auth = {session: S2, user: 'user-a'}; }}), c = ctrl(createReleaseController, e), row = seatedOn(e.snap, 8);
  const r = await c.confirm(c.open(row.id).ticket);
  assert.equal(r.code, 'verify'); assert.equal(r.receipt ?? null, null); assert.equal(e.calls.length, 1);
});

test('B3bR2 annulation : reçu lié à la session ; session changée ⇒ AUCUN envoi ; session exacte : voir S6 navigateur', async () => {
  const {createReleaseController, fx} = await load();
  const e = env(fx), c = ctrl(createReleaseController, e), row = seatedOn(e.snap, 8);
  const r = await c.confirm(c.open(row.id).ticket);
  assert.ok(r.receipt, 'reçu');
  e.auth = {session: S2, user: 'user-a'};
  assert.equal(c.undoAvailable?.(r.receipt) ?? false, false);
  const u = await c.undo(r.receipt); assert.equal(u.ok, false); assert.equal(e.calls.filter(x => x.undo).length, 0);
  // Annulation positive (projection exacte requise) : vrai Manager, probe S6 (même bearer transmis).
});

test('B3bR2 garde de session stricte : session_id UUID, sub = utilisateur, exp futur ; souscription réelle exigée ; expiration ⇒ clé nulle', async () => {
  const {session: {sessionIdOf, createSessionGuard}} = await load();
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const tok = c => `${b64({alg: 'none'})}.${b64(c)}.x`, exp = Math.floor(Date.now() / 1000) + 3600;
  const sess = (c, user = 'user-a') => ({user: {id: user}, access_token: tok(c)});
  assert.equal(sessionIdOf(sess({sub: 'user-a', session_id: S1, exp})), S1);
  for (const c of [{sub: 'user-a', session_id: 'abc', exp}, {sub: 'user-b', session_id: S1, exp}, {sub: 'user-a', session_id: S1},
    {sub: 'user-a', session_id: S1, exp: Math.floor(Date.now() / 1000) - 1}, {sub: 'user-a', exp}])
    assert.equal(sessionIdOf(sess(c)), null, JSON.stringify(c));
  const mk = (subscription, e = exp) => ({getSession: async () => ({data: {session: sess({sub: 'user-a', session_id: S1, exp: e})}, error: null}),
    onAuthStateChange: () => ({data: {subscription}})});
  assert.equal(await createSessionGuard({auth: mk(null), userId: 'user-a', onLost() {}}), null, 'sans souscription');
  assert.equal(await createSessionGuard({auth: mk({}), userId: 'user-a', onLost() {}}), null, 'souscription sans unsubscribe');
  const g = await createSessionGuard({auth: mk({unsubscribe() {}}, Math.floor(Date.now() / 1000) + 1), userId: 'user-a', onLost() {}});
  assert.equal(g.key(), S1);
  await new Promise(r => setTimeout(r, 1100));
  assert.equal(g.key(), null, 'jeton expiré sans rafraîchissement notifié'); assert.equal(g.valid(), false);
});

test('B3bR2 raccord : bindSession câblé sur la garde, montage refusé sans sessionBound ; refus signalé ; aucune minuterie ; OFF inchangé', () => {
  const src = fs.readFileSync(path.join(ROOT, 'lfcdfr3/service-v3-express.mjs'), 'utf8');
  const block = src.slice(src.indexOf('LF-CDF-01 B3b'), src.indexOf("launch.addEventListener('click',()=>openFromLaunch(launchOpener()));"));
  assert.match(block, /bindSession:\(\)=>guard\.valid\(\)\?\{session:guard\.key\(\),user:c\.ctx\.userId\}:null/);
  assert.match(block, /controller\.sessionBound!==true/);
  assert.match(block, /if\(!sid0\)\{cdfNotice\('session'\);return;\}/);
  assert.doesNotMatch(block, /setTimeout|setInterval|supabase-service-bridge/);
  // RACCORD : l'hôte définit le commit lié (booking) et le marqueur (auth) ; seul le contrôleur CDF l'appelle.
  const rd = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
  assert.equal(rd('lfcdfr2/v3-supabase-booking.js').match(/window\.RestoCommitSharedQuickReleaseBound=/g)?.length, 1);
  assert.match(rd('lfcdfr2/v3-connected-auth.js'), /window\.RestoSharedApplied=Object\.freeze\(/);
  const callers = require('node:child_process').execFileSync('git', ['grep', '-l', 'RestoCommitSharedQuickReleaseBound', '--', '*.js', '*.mjs', '*.html'], {cwd: ROOT, encoding: 'utf8'}).split('\n').filter(Boolean).sort();
  assert.deepEqual(callers, ['lfcdfr2/v3-supabase-booking.js', 'ui/coupdefeu/cdf-release.mjs']);
});
