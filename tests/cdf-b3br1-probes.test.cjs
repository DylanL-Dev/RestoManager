'use strict';
// LF-CDF-01 B3bR1 — probes exacts de revue (Node) :
//  1. remontage : séquence de preuve monotone fenêtre/registre ⇒ la 1re lecture suffisante lève la nouvelle dette ;
//  2. marqueur d'application exact (identité de la lecture, séquence, époque de contexte, session) ; sans
//     contrat hôte : refus ; réponse ignorée au contenu identique, A→B→A, autre application ⇒ aucune preuve ;
//  4. garde de session (même utilisateur, nouveau session_id).
//  3. (navigation pendant import) et le raccord : contrôles de source ; comportement prouvé en navigateur.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const engine = require('../reservation-engine.js');

const load = async () => ({
  ...(await import('../ui/coupdefeu/cdf-release.mjs?v=lfcdf-r1')),
  resync: await import('../ui/coupdefeu/cdf-manager-resync.mjs'),
  session: await import('../ui/coupdefeu/cdf-manager-session.mjs').catch(() => ({})),
  fx: await import('./fixtures/cdf-service-fixture.mjs')
});
const scopeOf = (t, u) => JSON.stringify([t, u]);
const seatedOn = (snapshot, n) => snapshot.reservations.find(r => r.status === 'seated' && r.tables.includes(n));
const rawSnap = () => ({revision: '42', syncSequence: 7, reservations: [{id: 'r1', status: 'seated', edit_version: 'v1'}],
  assignments: [{reservation_id: 'r1', table_id: 't1'}]});
const published = () => [{id: 'r1', status: 'seated', editVersion: 'v1', tableIds: ['t1']}];

/** Fenêtre hôte AVEC le contrat de marqueur (proposition appliquée), événements réels. */
function hostWin({contract = true} = {}) {
  const win = new EventTarget();
  let mono = 100;
  Object.assign(win, {navigator: {onLine: true}, RestoSharedDataLoaded: true, RestoServiceRevision: 'old', RestoSharedReservations: [],
    RestoNotificationContext: {restaurantId: 'tenant-a', userId: 'user-a', role: 'fb_admin'}, RestoNotificationContextEpoch: 1,
    reads: 0, applications: 0, monotonic: () => ++mono, onRead: null, apply: true});
  if (contract) win.RestoSharedApplicationContract = 1;
  win.publish = s => {
    win.RestoServiceRevision = s.revision; win.RestoSharedReservations = published();
    if (contract) win.RestoSharedApplied = Object.freeze({seq: ++win.applications, snapshot: s, syncSequence: s.syncSequence, revision: String(s.revision),
      context: win.RestoNotificationContext, contextEpoch: win.RestoNotificationContextEpoch, appliedMono: win.monotonic()});
  };
  win.RestoRefreshSharedService = async () => { win.reads++; const s = rawSnap(); await null; await win.onRead?.(win); if (win.apply) win.publish(s); return s; };
  return win;
}

// --- 1. Remontage -------------------------------------------------------------------------------------
test('P1 remontage : dette levée au 1er montage, puis NOUVEAU montage (nouvelle instance) + nouvelle dette ⇒ la 1re resync suffit', async () => {
  const {createReleaseController, frameKey, sharedLedger, fx, resync: {createManagerResync}} = await load();
  const win = hostWin();
  const snap = fx.rushSnapshot({scope: scopeOf('tenant-a', 'user-a')});
  Object.assign(win, {RestoSupabaseReady: true, RestoExpressSnapshotRestaurantId: 'tenant-a', RestoServiceCapabilities: {quick_release: 1},
    ReservationEngine: engine, RestoCommitSharedQuickRelease: async () => { throw Object.assign(Error('Failed to fetch'), {name: 'TypeError'}); }});
  const session = {login: 1};
  function mount() {
    const rs = createManagerResync({win, frameOf: () => frameKey(snap), monotonic: win.monotonic});
    const proof = () => { const p = rs.proof(); return p && {seq: p.seq, startedMono: p.startedMono, completedMono: p.completedMono,
      tenant: p.tenant, actor: p.actor, scope: snap.scope, session, frame: p.frame}; };
    const c = createReleaseController({win, read: () => snap, session: () => session, monotonic: win.monotonic, requireAtomic: true, resyncProof: proof});
    return {rs, c};
  }
  const a = mount();
  const r1 = seatedOn(snap, 8);
  await a.c.confirm(a.c.open(r1.id).ticket);
  assert.equal(a.c.awaitingSync(), true);
  assert.equal(await a.rs.request(), true); assert.equal(a.c.awaitingSync(), false, '1er montage : levée');
  assert.equal(sharedLedger(win).lastSeq(), a.rs.proof().seq);
  const seqA = a.rs.proof().seq;
  a.rs.destroy(); a.c.invalidate();
  const b = mount();                                                            // remontage : nouvelle instance
  const r2 = seatedOn(snap, 8);
  await b.c.confirm(b.c.open(r2.id).ticket);
  assert.equal(b.c.awaitingSync(), true, 'nouvelle dette');
  assert.equal(await b.rs.request(), true);
  assert.ok(b.rs.proof().seq > seqA, 'séquence fenêtre monotone');
  assert.equal(b.c.awaitingSync(), false, 'remontage : la PREMIÈRE lecture suffisante lève la dette');
  assert.equal(win.reads, 2);
});

test('P1 séquence : toujours > lastSeq du registre (même consommé par un autre module), strictement croissante', async () => {
  const {sharedLedger, resync: {createManagerResync}} = await load();
  const win = hostWin();
  sharedLedger(win).consume(40);
  const r = createManagerResync({win, frameOf: () => 'F', monotonic: win.monotonic});
  assert.equal(await r.request(), true); assert.equal(r.proof().seq, 41);
  const r2 = createManagerResync({win, frameOf: () => 'F', monotonic: win.monotonic});
  assert.equal(await r2.request(), true); assert.equal(r2.proof().seq, 42);
});

// --- 2. Marqueur d'application ------------------------------------------------------------------------
test('P2 hôte SANS contrat de marqueur (hôte actuel) : available() faux, request() faux, AUCUNE lecture lancée', async () => {
  const {resync: {createManagerResync}} = await load();
  const win = hostWin({contract: false});
  const r = createManagerResync({win, frameOf: () => 'F', monotonic: win.monotonic});
  assert.equal(r.available(), false);
  assert.equal(await r.request(), false); assert.equal(r.proof(), null); assert.equal(win.reads, 0);
});

test('P2 réponse IGNORÉE par l’hôte alors que l’affichage égale déjà son contenu : aucune preuve (compteur d’application 0)', async () => {
  const {resync: {createManagerResync, publishedEquals}} = await load();
  const win = hostWin();
  win.RestoServiceRevision = '42'; win.RestoSharedReservations = published();  // projection identique déjà affichée
  win.apply = false;
  assert.equal(publishedEquals(win, rawSnap()), true, 'l’égalité seule serait trompeuse');
  const r = createManagerResync({win, frameOf: () => 'F', monotonic: win.monotonic});
  assert.equal(await r.request(), false); assert.equal(r.proof(), null); assert.equal(win.applications, 0);
});

test('P2 A→B→A PENDANT l’attente (même objet A restauré) : aucune preuve — par événement local OU par époque hôte', async () => {
  const {resync: {createManagerResync}} = await load();
  const byEvent = hostWin();
  byEvent.onRead = w => { const A = w.RestoNotificationContext; w.RestoNotificationContext = {...A, userId: 'b'}; w.dispatchEvent(new Event('restomanager:notification-context'));
    w.RestoNotificationContext = A; w.dispatchEvent(new Event('restomanager:notification-context')); };
  const r1 = createManagerResync({win: byEvent, frameOf: () => 'F', monotonic: byEvent.monotonic});
  assert.equal(await r1.request(), false);
  const byEpoch = hostWin();
  byEpoch.onRead = w => { w.RestoNotificationContextEpoch += 2; };             // hôte (proposition) : deux publications
  const r2 = createManagerResync({win: byEpoch, frameOf: () => 'F', monotonic: byEpoch.monotonic});
  assert.equal(await r2.request(), false);
});

test('P2 marqueur d’une AUTRE application (poussée appliquée après la lecture), marqueur antérieur, session changée ⇒ aucune preuve', async () => {
  const {resync: {createManagerResync}} = await load();
  const other = hostWin();
  other.RestoRefreshSharedService = async () => { const s = rawSnap(); await null; other.publish(s); other.publish({...rawSnap(), syncSequence: 8}); return s; };
  assert.equal(await createManagerResync({win: other, frameOf: () => 'F', monotonic: other.monotonic}).request(), false);
  const stale = hostWin();
  stale.RestoRefreshSharedService = async () => { const s = rawSnap(); stale.publish(s); const m = stale.RestoSharedApplied; stale.RestoSharedApplied = Object.freeze({...m, appliedMono: 0}); return s; };
  assert.equal(await createManagerResync({win: stale, frameOf: () => 'F', monotonic: stale.monotonic}).request(), false);
  const sess = hostWin(); let key = 's1';
  sess.onRead = () => { key = 's2'; };
  assert.equal(await createManagerResync({win: sess, frameOf: () => 'F', session: () => key, monotonic: sess.monotonic}).request(), false);
  const ok = hostWin();
  assert.equal(await createManagerResync({win: ok, frameOf: () => 'F', session: () => 's1', monotonic: ok.monotonic}).request(), true, 'témoin : application exacte ⇒ preuve');
});

// --- 4. Garde de session ------------------------------------------------------------------------------
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
// B3bR2 : jetons cohérents (session_id UUID, sub = utilisateur, exp futur) ; les libellés courts sont convertis.
const U = x => x && !/^[0-9a-f-]{36}$/.test(x) ? `00000000-0000-4000-8000-${Buffer.from(x).toString('hex').padStart(12, '0').slice(-12)}` : x;
const sess = (sid, user = 'user-a', exp = Math.floor(Date.now() / 1000) + 3600) => ({user: {id: user}, access_token: `${b64({alg: 'none'})}.${b64(sid ? {sub: user, session_id: U(sid), exp} : {sub: user, exp})}.x`});
function fakeAuth(initial) {
  const listeners = new Set(); let current = initial;
  return {listeners, getSession: async () => ({data: {session: current}, error: null}),
    onAuthStateChange(fn) { listeners.add(fn); return {data: {subscription: {unsubscribe: () => listeners.delete(fn)}}}; },
    emit(event, next) { current = next; for (const fn of [...listeners]) fn(event, next); }};
}
test('P4 session : session_id lu du jeton ; illisible, autre utilisateur ou client incomplet ⇒ aucune garde (rien monté)', async () => {
  const {session: {sessionIdOf, createSessionGuard}} = await load();
  assert.equal(sessionIdOf(sess('abc')), U('abc')); assert.equal(sessionIdOf(sess(null)), null); assert.equal(sessionIdOf({access_token: 'x'}), null);
  assert.equal(await createSessionGuard({auth: fakeAuth(sess(null)), userId: 'user-a'}), null);
  assert.equal(await createSessionGuard({auth: fakeAuth(sess('s1', 'user-b')), userId: 'user-a'}), null);
  assert.equal(await createSessionGuard({auth: {getSession: async () => ({data: {session: sess('s1')}, error: null})}, userId: 'user-a'}), null);
});
test('P4 session : même utilisateur NOUVEAU session_id ⇒ onLost une fois ; jeton rafraîchi (même id) ⇒ rien ; SIGNED_OUT ⇒ onLost ; destroy désabonne', async () => {
  const {session: {createSessionGuard}} = await load();
  const auth = fakeAuth(sess('s1')); let lost = 0;
  const g = await createSessionGuard({auth, userId: 'user-a', onLost: () => lost++});
  assert.equal(g.key(), U('s1'));
  auth.emit('TOKEN_REFRESHED', sess('s1')); assert.equal(lost, 0); assert.equal(g.valid(), true);
  auth.emit('SIGNED_IN', sess('s2')); assert.equal(lost, 1); assert.equal(g.key(), null);
  auth.emit('SIGNED_IN', sess('s3')); assert.equal(lost, 1, 'une seule fois');
  const auth2 = fakeAuth(sess('s1')); let lost2 = 0;
  await createSessionGuard({auth: auth2, userId: 'user-a', onLost: () => lost2++});
  auth2.emit('SIGNED_OUT', null); assert.equal(lost2, 1);
  const auth3 = fakeAuth(sess('s1'));
  const g3 = await createSessionGuard({auth: auth3, userId: 'user-a'}); g3.destroy(); assert.equal(auth3.listeners.size, 0);
});

// --- 3. Raccord : navigation pendant l'import, session du geste, Échap, resync seulement avec marqueur ----
test('P3/P4 raccord : geste annulé par navigation ou contexte pendant l’import ; session lue au geste ; Échap respecte les fenêtres ; resync seulement si marqueur', () => {
  const s = fs.readFileSync(path.join(ROOT, 'lfcdfr3/service-v3-express.mjs'), 'utf8');
  const block = s.slice(s.indexOf('LF-CDF-01 B3b'), s.indexOf("launch.addEventListener('click',()=>openFromLaunch(launchOpener()));"));
  assert.match(block, /window\.addEventListener\('restomanager:screen',\(\)=>\{cdfScreenEpoch\+\+;cdfClose\(\);[^}]*\}\)/);
  assert.match(block, /c\.screen===cdfScreenEpoch&&c\.context===cdfContextEpoch/);
  // RACCORD : l'ancienne assertion comparait -1 < n (toujours vraie) ; elle exige désormais la présence de la lecture.
  assert.ok(block.includes('sid0=await sessionModule.readSessionId(auth)'));
  assert.ok(block.indexOf('sid0=await sessionModule.readSessionId(auth)') < block.indexOf("import('../ui/coupdefeu/cdf-host-adapter.mjs"), 'session lue avant les imports');
  assert.doesNotMatch(s, /supabase-service-bridge/, 'aucune référence au pont dans un fichier du paquet station');
  assert.match(block, /guard\.key\(\)!==sid0/);
  assert.match(block, /cdfPost\.host\.querySelector\('dialog\[open\]'\)/);
  assert.match(block, /\.\.\.\(resync\.available\(\)\?\{onResync:/);
  assert.match(block, /requireAtomic:true/);
  assert.match(block, /atomicOnly!==true/);
  assert.doesNotMatch(block, /RestoChangeSharedStatus|setInterval|setTimeout/);
});
