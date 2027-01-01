'use strict';
// LF-CDF-01 B3bR3 — durcissement avant ON (Victor) : getSession {error}, exp numérique sans coercition, abonnement
// synchrone nettoyé, « rien envoyé » seulement sur preuve explicite, réponse/version illisible ⇒ incertain,
// acteur lié au billet, au reçu et à la réponse ; raisons « session » et « bridge » distinctes.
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
const seatedOn = (snapshot, n) => snapshot.reservations.find(r => r.status === 'seated' && r.tables.includes(n));
const S1 = '11111111-1111-4111-8111-111111111111', V1 = '33333333-3333-4333-8333-333333333333';
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const tok = c => `${b64({alg: 'none'})}.${b64(c)}.x`, EXP = Math.floor(Date.now() / 1000) + 3600;
const sess = (c, user = 'user-a') => ({user: {id: user}, access_token: tok(c)});
const good = () => sess({sub: 'user-a', session_id: S1, exp: EXP});

function env(fx, {commit} = {}) {
  const e = {calls: [], auth: {session: S1, user: 'user-a'}, snap: fx.rushSnapshot({scope: JSON.stringify(['tenant-a', 'user-a'])})};
  e.win = {navigator: {onLine: true}, RestoSupabaseReady: true, RestoNotificationContext: {role: 'fb_admin', restaurantId: 'tenant-a', userId: 'user-a'},
    RestoExpressSnapshotRestaurantId: 'tenant-a', RestoServiceCapabilities: {quick_release: 1}, ReservationEngine: engine, RestoNotificationContextEpoch: 1,
    RestoCommitSharedQuickRelease: async () => { throw Error('commit non lié interdit'); }, RestoBoundCommitContract: 1,
    RestoCommitSharedQuickReleaseBound: async args => { e.calls.push(args); return commit ? commit(args) : {version: V1, session: args.expectedSession, actor: args.expectedUser}; }};
  e.c = null; return e;
}
const LOGIN = {login: 1};
const ctrl = (create, e) => create({win: e.win, read: () => e.snap, session: () => LOGIN, requireAtomic: true, bindSession: () => e.auth && {...e.auth}});

test('B3bR3 getSession : {error}, data absente, forme inattendue ou exception ⇒ aucune session (refus)', async () => {
  const {session: {readSessionId, createSessionGuard}} = await load();
  const sub = {unsubscribe() {}}, on = () => ({data: {subscription: sub}});
  for (const getSession of [async () => ({data: {session: good()}, error: {message: 'x'}}), async () => ({error: null}), async () => null,
    async () => 'x', async () => { throw Error('réseau'); }]) {
    assert.equal(await readSessionId({getSession}), null);
    assert.equal(await createSessionGuard({auth: {getSession, onAuthStateChange: on}, userId: 'user-a'}), null);
  }
  assert.equal(await readSessionId({getSession: async () => ({data: {session: good()}, error: null})}), S1);
});

test('B3bR3 exp : nombre fini seulement, aucune coercition (chaîne, booléen, Infinity, NaN refusés)', async () => {
  const {session: {sessionIdOf}} = await load();
  for (const exp of [String(EXP), true, [EXP], Infinity, null]) assert.equal(sessionIdOf(sess({sub: 'user-a', session_id: S1, exp})), null, String(exp));
  assert.equal(sessionIdOf(sess({sub: 'user-a', session_id: S1, exp: EXP})), S1);
});

test('B3bR3 abonnement : événement SYNCHRONE pendant l’abonnement ⇒ aucune garde, désabonnement effectué', async () => {
  const {session: {createSessionGuard}} = await load();
  let unsub = 0;
  const auth = {getSession: async () => ({data: {session: good()}, error: null}),
    onAuthStateChange: fn => { fn('SIGNED_IN', sess({sub: 'user-a', session_id: '22222222-2222-4222-8222-222222222222', exp: EXP})); return {data: {subscription: {unsubscribe: () => { unsub++; }}}}; }};
  let lost = 0;
  assert.equal(await createSessionGuard({auth, userId: 'user-a', onLost: () => { lost++; }}), null);
  assert.equal(unsub, 1, 'désabonné'); assert.equal(lost, 1);
});

test('B3bR3 « rien envoyé » seulement sur preuve explicite : SESSION_UNBOUND sans notSent ⇒ « à vérifier » (pas un refus)', async () => {
  const {createReleaseController, fx} = await load();
  const e = env(fx, {commit: () => { throw Object.assign(Error('?'), {code: 'SESSION_UNBOUND'}); }});
  const c = ctrl(createReleaseController, e), r = await c.confirm(c.open(seatedOn(e.snap, 8).id).ticket);
  assert.equal(r.code, 'verify'); assert.equal(r.receipt ?? null, null); assert.equal(c.awaitingSync(), true);
});

test('B3bR3 réponse : version non-UUID, JSON illisible, acteur différent ⇒ « à vérifier », aucun reçu', async () => {
  const {createReleaseController, fx} = await load();
  const replies = [a => ({version: 'pas-un-uuid', session: a.expectedSession, actor: a.expectedUser}),
    a => ({version: V1, session: a.expectedSession, actor: 'user-b'}), a => ({version: V1, session: a.expectedSession}),
    () => { throw Object.assign(Error('Réponse illisible'), {code: ''}); }, () => { throw new SyntaxError('JSON'); }];
  for (const commit of replies) {
    const e = env(fx, {commit}), c = ctrl(createReleaseController, e), r = await c.confirm(c.open(seatedOn(e.snap, 8).id).ticket);
    assert.equal(r.code, 'verify', String(commit)); assert.equal(r.receipt ?? null, null); assert.equal(e.calls.length, 1);
  }
});

test('B3bR3 acteur lié au billet : même session, autre utilisateur au moment de l’envoi ⇒ rien envoyé', async () => {
  const {createReleaseController, fx} = await load();
  const e = env(fx), c = ctrl(createReleaseController, e), o = c.open(seatedOn(e.snap, 8).id);
  e.auth = {session: S1, user: 'user-b'};
  const r = await c.confirm(o.ticket);
  assert.equal(r.ok, false); assert.notEqual(r.code, 'verify'); assert.deepEqual(e.calls, []);
});

test('B3bR3 contexte, restaurant et rôle capturés transmis à l’hôte pour recontrôle après ses attentes', async () => {
  const {createReleaseController, fx} = await load();
  const e = env(fx), ctx = e.win.RestoNotificationContext, c = ctrl(createReleaseController, e);
  await c.confirm(c.open(seatedOn(e.snap, 8).id).ticket);
  assert.equal(e.calls[0].expectedContext, ctx); assert.equal(e.calls[0].expectedTenant, 'tenant-a'); assert.equal(e.calls[0].expectedRole, 'fb_admin');
});

test('B3bR3 raccord : message dans une région dédiée du flux (jamais position:fixed), raisons distinctes, lecture via readSessionId', () => {
  const s = fs.readFileSync(path.join(ROOT, 'lfcdfr3/service-v3-express.mjs'), 'utf8');
  const block = s.slice(s.indexOf('LF-CDF-01 B3b'), s.indexOf("launch.addEventListener('click',()=>openFromLaunch(launchOpener()));"));
  const notice = block.slice(block.indexOf('function cdfNotice('), block.indexOf('const CDF_SESSION_REFUSED='));
  assert.ok(notice.length > 50); assert.doesNotMatch(notice, /position:fixed|setTimeout/);
  assert.match(block, /const beside=launch\.isConnected&&launch\.offsetParent!==null;/);
  assert.match(block, /insertAdjacentElement\(beside\?'afterend':'afterbegin',box\)/);
  assert.match(block, /reason==='session'\?CDF_SESSION_REFUSED:reason==='changed'\?CDF_CHANGED:CDF_UNAVAILABLE/);
  assert.match(block, /sid0=await sessionModule\.readSessionId\(auth\)/);
  const view = fs.readFileSync(path.join(ROOT, 'ui/coupdefeu/cdf-view.mjs'), 'utf8');
  assert.match(view, /root\.style\.setProperty\('--tb', `\$\{sticky \? toolbarEl\.offsetHeight : 0\}px`\)/);
});
