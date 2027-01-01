'use strict';
// LF-CDF-01 RACCORD (sur #467) — Victor : enveloppe getSession explicite (error === null, data objet) ; époque de
// contexte monotone capturée au billet et recontrôlée avant l'envoi (A→B→A ⇒ rien envoyé) et au retour.
const test = require('node:test');
const assert = require('node:assert/strict');
const load = async () => ({
  ...(await import('../ui/coupdefeu/cdf-release.mjs')),
  session: await import('../ui/coupdefeu/cdf-manager-session.mjs'),
  fx: await import('./fixtures/cdf-service-fixture.mjs')
});
const engine = require('../reservation-engine.js');
const seatedOn = (snapshot, n) => snapshot.reservations.find(r => r.status === 'seated' && r.tables.includes(n));
const S1 = '11111111-1111-4111-8111-111111111111', V1 = '33333333-3333-4333-8333-333333333333';
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const good = () => ({user: {id: 'user-a'}, access_token: `${b64({alg: 'none'})}.${b64({sub: 'user-a', session_id: S1, exp: Math.floor(Date.now() / 1000) + 3600})}.x`});
const LOGIN = {login: 1};
function env(fx, {during} = {}) {
  const e = {calls: [], auth: {session: S1, user: 'user-a'}, snap: fx.rushSnapshot({scope: JSON.stringify(['tenant-a', 'user-a'])})};
  e.ctxA = {role: 'fb_admin', restaurantId: 'tenant-a', userId: 'user-a'};
  e.win = {navigator: {onLine: true}, RestoSupabaseReady: true, RestoNotificationContext: e.ctxA, RestoNotificationContextEpoch: 1,
    RestoExpressSnapshotRestaurantId: 'tenant-a', RestoServiceCapabilities: {quick_release: 1}, ReservationEngine: engine, RestoBoundCommitContract: 1,
    RestoCommitSharedQuickRelease: async () => { throw Error('commit non lié interdit'); },
    RestoCommitSharedQuickReleaseBound: async args => { e.calls.push(args); await null; during?.(e); return {version: V1, session: args.expectedSession, actor: args.expectedUser}; }};
  return e;
}
const ctrl = (create, e) => create({win: e.win, read: () => e.snap, session: () => LOGIN, requireAtomic: true, bindSession: () => e.auth && {...e.auth}});

test('RACCORD getSession : enveloppe explicite exigée (error strictement null, data objet non tableau)', async () => {
  const {session: {readSessionId}} = await load();
  for (const r of [{data: {session: good()}}, {data: {session: good()}, error: undefined}, {data: {session: good()}, error: false},
    {data: [good()], error: null}, {data: null, error: null}])
    assert.equal(await readSessionId({getSession: async () => r}), null, JSON.stringify(Object.keys(r)));
  assert.equal(await readSessionId({getSession: async () => ({data: {session: good()}, error: null})}), S1);
});

test('RACCORD époque : A→B→A entre billet et envoi (MÊME objet de contexte restauré) ⇒ rien envoyé, aucun incertain', async () => {
  const {createReleaseController, fx} = await load();
  const e = env(fx), c = ctrl(createReleaseController, e), o = c.open(seatedOn(e.snap, 8).id);
  e.win.RestoNotificationContext = {...e.ctxA}; e.win.RestoNotificationContextEpoch = 2;          // B
  e.win.RestoNotificationContext = e.ctxA; e.win.RestoNotificationContextEpoch = 3;               // retour A (même objet)
  const r = await c.confirm(o.ticket);
  assert.equal(r.ok, false); assert.notEqual(r.code, 'verify'); assert.deepEqual(e.calls, []);
});

test('RACCORD époque transmise à l’hôte ; changée PENDANT l’envoi ⇒ « à vérifier », aucun reçu', async () => {
  const {createReleaseController, fx} = await load();
  const ok = env(fx), c1 = ctrl(createReleaseController, ok);
  await c1.confirm(c1.open(seatedOn(ok.snap, 8).id).ticket);
  assert.equal(ok.calls[0].expectedEpoch, 1);
  const e = env(fx, {during: x => { x.win.RestoNotificationContextEpoch = 2; }}), c = ctrl(createReleaseController, e);
  const r = await c.confirm(c.open(seatedOn(e.snap, 8).id).ticket);
  assert.equal(r.code, 'verify'); assert.equal(r.receipt ?? null, null); assert.equal(e.calls.length, 1);
});

test('RACCORD hôte sans époque entière (raccord auth absent) ⇒ refus « bridge », rien envoyé', async () => {
  const {createReleaseController, fx} = await load();
  for (const epoch of [undefined, '1', 1.5, null]) {
    const e = env(fx); e.win.RestoNotificationContextEpoch = epoch;
    const c = ctrl(createReleaseController, e), a = c.availability(seatedOn(e.snap, 8).id);
    assert.deepEqual([a.allowed, a.reason], [false, 'bridge'], String(epoch)); assert.deepEqual(e.calls, []);
  }
});

test('RACCORD SDK : une seule URL du pont pour l’Auth hôte, la garde Manager et le commit lié (même instance)', () => {
  const fs = require('node:fs'), path = require('node:path'), ROOT = path.resolve(__dirname, '..'), rd = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const url = rd('v3-connected-auth.js').match(/from '\.\/(supabase-service-bridge\.js\?v=[^']+)'/)[1];
  assert.ok(rd('ui/coupdefeu/cdf-manager-session.mjs').includes(`'../../${url}'`), 'garde');
  assert.ok(rd('lfcdfr2/v3-supabase-booking.js').includes(`const RM_AUTH_BRIDGE='../${url}';`), 'commit lié');
  assert.match(rd('lfcdfr2/v3-supabase-booking.js'), /await import\(RM_AUTH_BRIDGE\);pre\(\);r=await authClient\.auth\.getSession\(\)/);
});
