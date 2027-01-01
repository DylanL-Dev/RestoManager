'use strict';
// LF-CDF-01 B3b — Responsable : chemin versionné seul (requireAtomic, aucun repli canonique statut seul),
// preuve de resynchronisation RÉELLEMENT APPLIQUÉE (cdf-manager-resync.mjs), raccord hôte OFF par défaut.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const ROOT = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

const load = async () => ({
  ...(await import('../ui/coupdefeu/cdf-release.mjs')),
  resync: await import('../ui/coupdefeu/cdf-manager-resync.mjs'),
  adapter: await import('../ui/coupdefeu/cdf-host-adapter.mjs'),
  fx: await import('./fixtures/cdf-service-fixture.mjs')
});
const engine = require('../reservation-engine.js');
const scopeOf = (t, u) => JSON.stringify([t, u]);
const seatedOn = (snapshot, n) => snapshot.reservations.find(r => r.status === 'seated' && r.tables.includes(n));
function manager(fx, {quick = true} = {}) {
  const env = {calls: [], session: {login: 1}, snap: fx.rushSnapshot({scope: scopeOf('tenant-a', 'user-a')})};
  env.win = {
    navigator: {onLine: true}, RestoSupabaseReady: true,
    RestoNotificationContext: {role: 'fb_admin', restaurantId: 'tenant-a', userId: 'user-a'},
    RestoExpressSnapshotRestaurantId: 'tenant-a',
    RestoServiceCapabilities: quick ? {quick_release: 1} : {},
    ReservationEngine: engine,
    RestoChangeSharedStatus: async (row, status) => { env.calls.push(['status', row.id, status]); },
    RestoCommitSharedQuickRelease: async args => { env.calls.push(['quick', args]); return 'ver-released-1'; }
  };
  return env;
}
const ctrl = (create, env, extra = {}) => create({win: env.win, read: () => env.snap, session: () => env.session, ...extra});

test('B3b requireAtomic : sans quick_release ⇒ refus « atomic », AUCUN appel, jamais le canonique statut seul', async () => {
  const {createReleaseController, fx} = await load();
  const env = manager(fx, {quick: false});
  const c = ctrl(createReleaseController, env, {requireAtomic: true});
  const row = seatedOn(env.snap, 8);
  const a = c.availability(row.id);
  assert.deepEqual([a.allowed, a.reason, a.path ?? null], [false, 'atomic', null]);
  assert.match(a.message, /libération versionnée/);
  const o = c.open(row.id);
  assert.equal(o.ok, false);
  assert.deepEqual(env.calls, []);
  assert.equal(c.atomicOnly, true, 'garantie annoncée à l’hôte');
  assert.equal(ctrl(createReleaseController, env).atomicOnly, false);
});

test('B3b requireAtomic : quick_release annoncé ⇒ quick_release_v1 atomique avec annulation (chemin versionné)', async () => {
  const {createReleaseController, fx} = await load();
  const env = manager(fx);
  const c = ctrl(createReleaseController, env, {requireAtomic: true});
  const row = seatedOn(env.snap, 8);
  const a = c.availability(row.id);
  assert.deepEqual([a.allowed, a.path, a.atomic, a.undo], [true, 'quick_release_v1', true, true]);
  const o = c.open(row.id); const r = await c.confirm(o.ticket);
  assert.equal(r.ok, true);
  assert.deepEqual(env.calls, [['quick', {reservationId: row.id, version: row.editVersion, tableIds: row.tableIds}]]);
});

test('B3b requireAtomic : capacité retirée ENTRE ouverture et confirmation ⇒ refus, aucun repli canonique', async () => {
  const {createReleaseController, fx} = await load();
  const env = manager(fx);
  const c = ctrl(createReleaseController, env, {requireAtomic: true});
  const row = seatedOn(env.snap, 8);
  const o = c.open(row.id); assert.equal(o.ok, true);
  env.win.RestoServiceCapabilities = {};
  const r = await c.confirm(o.ticket);
  assert.equal(r.ok, false);
  assert.deepEqual(env.calls, [], 'ni quick_release_v1 ni change_reservation_status_v3');
});

test('B3b historique préservé : sans requireAtomic, le contrôleur garde son comportement A1 (canonique possible)', async () => {
  const {createReleaseController, fx} = await load();
  const env = manager(fx, {quick: false});
  const a = ctrl(createReleaseController, env).availability(seatedOn(env.snap, 8).id);
  assert.deepEqual([a.allowed, a.path, a.atomic], [true, 'canonical', false]);
});

// --- Preuve de resynchronisation appliquée -------------------------------------------------------------
const rawSnap = (over = {}) => ({revision: '42', syncSequence: 7,
  reservations: [{id: 'r1', status: 'seated', edit_version: 'v1'}, {id: 'r2', status: 'departed', edit_version: 'v2'}],
  assignments: [{reservation_id: 'r1', table_id: 't1'}, {reservation_id: 'r1', table_id: 't2'}, {reservation_id: 'r2', table_id: 't3'}], ...over});
const published = () => [{id: 'r1', status: 'seated', editVersion: 'v1', tableIds: ['t1', 't2']}, {id: 'r2', status: 'released', editVersion: 'v2', tableIds: ['t3']}];
/** B3bR1 : doublure de l'hôte AVEC la proposition de marqueur d'application (contrat 1, époque de contexte). */
function applyWithMarker(win, s, appliedMono) {
  win.RestoServiceRevision = s.revision; win.RestoSharedReservations = published();
  win.__applications = (win.__applications ?? 0) + 1;
  win.RestoSharedApplied = Object.freeze({seq: win.__applications, snapshot: s, syncSequence: s.syncSequence, revision: String(s.revision),
    context: win.RestoNotificationContext, contextEpoch: win.RestoNotificationContextEpoch, appliedMono});
}
function host({apply = true, snap = rawSnap(), onRead = null} = {}) {
  const ctx = {restaurantId: 'tenant-a', userId: 'user-a', role: 'fb_admin'};
  const win = {navigator: {onLine: true}, RestoNotificationContext: ctx, RestoSharedDataLoaded: true, RestoServiceRevision: 'old', RestoSharedReservations: [], reads: 0,
    RestoSharedApplicationContract: 1, RestoNotificationContextEpoch: 1};
  let mono = 100; const monotonic = () => ++mono;
  win.RestoRefreshSharedService = async () => {
    win.reads++; await null; onRead?.(win);
    const s = typeof snap === 'function' ? snap() : snap;
    if (apply) applyWithMarker(win, s, monotonic());
    return s;
  };
  return {win, ctx, monotonic};
}

test('B3b publishedEquals : égalité exacte révision + statut (departed→released) + editVersion + tables ; sinon faux', async () => {
  const {resync: {publishedEquals}} = await load();
  const win = {navigator: {onLine: true}, RestoSharedDataLoaded: true, RestoServiceRevision: '42', RestoSharedReservations: published()};
  assert.equal(publishedEquals(win, rawSnap()), true);
  const bad = [
    [{RestoServiceRevision: '41'}, null], [{RestoSharedDataLoaded: false}, null], [{navigator: {onLine: false}}, null],
    [null, {reservations: rawSnap().reservations.map(r => r.id === 'r1' ? {...r, edit_version: 'v0'} : r)}],
    [null, {reservations: rawSnap().reservations.map(r => r.id === 'r1' ? {...r, status: 'released'} : r)}],
    [null, {assignments: rawSnap().assignments.slice(1)}],
    [null, {reservations: [...rawSnap().reservations, {id: 'r3', status: 'seated', edit_version: 'v3'}]}],
    [null, {revision: undefined}]
  ];
  for (const [w, s] of bad) assert.equal(publishedEquals({...win, ...(w || {})}, rawSnap(s || {})), false, JSON.stringify([w, s]));
  assert.equal(publishedEquals(win, null), false);
});

test('B3b preuve : émise seulement si l’hôte a PUBLIÉ la lecture démarrée après la marque ; seq croissant', async () => {
  const {resync: {createManagerResync}} = await load();
  const h = host();
  const r = createManagerResync({win: h.win, frameOf: () => 'F', monotonic: h.monotonic});
  assert.equal(r.proof(), null);
  assert.equal(await r.request(), true);
  const p1 = r.proof();
  assert.equal(p1.seq, 1); assert.ok(p1.completedMono >= p1.startedMono);
  assert.equal(p1.contextRef, h.ctx); assert.equal(p1.tenant, 'tenant-a'); assert.equal(p1.actor, 'user-a'); assert.equal(p1.frame, 'F');
  assert.ok(Object.isFrozen(p1));
  assert.equal(await r.request(), true); assert.equal(r.proof().seq, 2);
});

test('B3b preuve refusée : réponse ignorée par l’hôte (plus ancienne), session changée, service changé, erreur, hors ligne', async () => {
  const {resync: {createManagerResync}} = await load();
  const ignored = host({apply: false});
  const r1 = createManagerResync({win: ignored.win, frameOf: () => 'F', monotonic: ignored.monotonic});
  assert.equal(await r1.request(), false); assert.equal(r1.proof(), null);

  const swapped = host({onRead: w => { w.RestoNotificationContext = {...w.RestoNotificationContext}; }});
  const r2 = createManagerResync({win: swapped.win, frameOf: () => 'F', monotonic: swapped.monotonic});
  assert.equal(await r2.request(), false);

  let frame = 'F';
  const moved = host({onRead: () => { frame = 'G'; }});
  const r3 = createManagerResync({win: moved.win, frameOf: () => frame, monotonic: moved.monotonic});
  assert.equal(await r3.request(), false);

  const failing = host(); failing.win.RestoRefreshSharedService = async () => { throw Error('réseau'); };
  const r4 = createManagerResync({win: failing.win, frameOf: () => 'F', monotonic: failing.monotonic});
  assert.equal(await r4.request(), false);

  const offline = host({onRead: w => { w.navigator.onLine = false; }});
  const r5 = createManagerResync({win: offline.win, frameOf: () => 'F', monotonic: offline.monotonic});
  assert.equal(await r5.request(), false);
});

test('B3b preuve : une seule lecture à la fois (double geste), aucune relance automatique, destroy ⇒ plus de preuve', async () => {
  const {resync: {createManagerResync}} = await load();
  const h = host();
  const r = createManagerResync({win: h.win, frameOf: () => 'F', monotonic: h.monotonic});
  const [a, b] = await Promise.all([r.request(), r.request()]);
  assert.equal(a, true); assert.equal(b, true); assert.equal(h.win.reads, 1);
  await new Promise(res => setTimeout(res, 20));
  assert.equal(h.win.reads, 1, 'aucun minuteur, aucune relance');
  r.destroy(); assert.equal(r.proof(), null);
  assert.equal(await r.request(), false); assert.equal(h.win.reads, 1);
});

test('B3b contrôleur : « À vérifier » levé par une preuve appliquée postérieure, jamais par une preuve antérieure', async () => {
  const {createReleaseController, fx, resync: {createManagerResync}, frameKey} = await load();
  const env = manager(fx);
  let t = 1000; const monotonic = () => ++t;
  const h = {win: env.win};
  env.win.RestoSharedDataLoaded = true; env.win.RestoSharedApplicationContract = 1; env.win.RestoNotificationContextEpoch = 1;
  env.win.RestoRefreshSharedService = async () => { const s = rawSnap(); applyWithMarker(env.win, s, monotonic()); return s; };
  const rs = createManagerResync({win: h.win, frameOf: () => frameKey(env.snap), monotonic});
  assert.equal(await rs.request(), true);                                     // preuve ANTÉRIEURE au départ
  const mapped = () => { const p = rs.proof(); return p && {seq: p.seq, startedMono: p.startedMono, completedMono: p.completedMono,
    tenant: p.tenant, actor: p.actor, scope: env.snap.scope, session: env.session, frame: p.frame}; };
  env.win.RestoCommitSharedQuickRelease = async () => { throw Object.assign(Error('Failed to fetch'), {name: 'TypeError'}); };
  const c = ctrl(createReleaseController, env, {requireAtomic: true, monotonic, resyncProof: mapped});
  const row = seatedOn(env.snap, 8);
  const o = c.open(row.id); const r = await c.confirm(o.ticket);
  assert.equal(r.ok, false);
  assert.equal(c.awaitingSync(), true, 'résultat incertain ⇒ à vérifier');
  assert.equal(c.awaitingSync(), true, 'la preuve antérieure ne lève pas');
  assert.equal(await rs.request(), true);
  assert.equal(c.awaitingSync(), false, 'preuve appliquée postérieure ⇒ levée');
});

test('B3b adaptateur : preuve d’un autre objet de session ou d’un autre acteur rejetée', async () => {
  const {adapter: {createManagerHostAdapter}} = await load();
  const src = fs.readFileSync(path.join(ROOT, 'ui/coupdefeu/cdf-host-adapter.mjs'), 'utf8');
  assert.match(src, /p\.contextRef !== win\.RestoNotificationContext \|\| p\.tenant !== auth\.tenant \|\| p\.actor !== auth\.actor/);
  assert.equal(typeof createManagerHostAdapter, 'function');
  assert.match(src, /requireAtomic: requireAtomic === true/);
});

// --- Raccord hôte : OFF, périmètre, aucun fichier partagé ---------------------------------------------
test('B3b raccord Express : OFF sauf meta rm-manager-cdf="b3" ET RestoCdfB1===1, fb_admin ; requireAtomic ; aucun statut seul', () => {
  const s = read('lfcdfr3/service-v3-express.mjs');
  const block = s.slice(s.indexOf('LF-CDF-01 B3b'), s.indexOf("launch.addEventListener('click',()=>openFromLaunch(launchOpener()));"));
  assert.match(block, /meta\[name="rm-manager-cdf"\]'\)\?\.content==='b3'&&window\.RestoCdfB1===1&&canOpen\(\)/);
  assert.match(block, /!employee&&/);
  assert.match(block, /requireAtomic:true/);
  assert.match(block, /mounted\.adapter\.controller\.atomicOnly!==true\|\|mounted\.adapter\.controller\.sessionBound!==true\)\)\{mounted\.destroy\(\);mounted=null;\}/, 'contrôleur sans garantie ⇒ rien monté');
  assert.match(block, /resyncProof:resync\.proof,\.\.\.\(resync\.available\(\)\?\{onResync:\(\)=>resync\.request\(\)\}:\{\}\),/);
  assert.doesNotMatch(block, /RestoChangeSharedStatus|change_reservation_status|setInterval|setTimeout|RestoCdfB1\s*=[^=]/);
  assert.doesNotMatch(read('v3-connected.html'), /rm-manager-cdf/, 'la page ne pose pas la meta');
});

// RACCORD : base = #467 publié (86ff70a). Liste EXACTE des fichiers partagés que le raccord a le droit de changer ;
// tout autre fichier partagé, ou tout fichier backend (supabase/), fait échouer. Mise à jour commit par commit.
const RACCORD_SHARED = Object.freeze([
  // Lots déjà revus (bancs A/B, raccord station B3aR2) :
  'tests/fixtures/cdf-station-bench.html', 'tests/fixtures/cdf-view-bench.html', 'ui/employee/rm-employee-session.mjs', 'ui/employee/rm-employee-station.mjs',
  // Raccord hôte (2/3) : les trois scripts partagés restent aux octets #467 ; le code raccordé vit sous lfcdfr2/ (chemins neufs).
  // Cache et URL (3/3) :
  'employee-station.html', 'scripts/build-rm366-station.cjs', 'sw.js',
  // Mini-delta publication : montée des URL des trois scripts partagés (page hôte).
  'v3-connected.html',
  // Filtrage statique DEV : deux outils de construction explicitement ajoutés, jamais publiés.
  'scripts/build-manager-dev.cjs', 'scripts/manager-dev-assets.json'
]);
test('B3b périmètre (raccord) : fichiers partagés changés depuis #467 = liste exacte, backend jamais', () => {
  const base = process.env.B3B_BASE || '86ff70a3f61b3f5cb338fa0405d7193a3b9ff1bc';
  let changed;
  try { changed = execFileSync('git', ['diff', '--name-only', base, '--'], {cwd: ROOT, encoding: 'utf8'}).split('\n').filter(Boolean); }
  catch { return; }                                                             // archive hors dépôt : vérifié par le manifeste
  const locked = f => /\.html$/.test(f) || /^sw\.js$|^package(-lock)?\.json$|^scripts\/|^supabase\/|^v3-connected|^service-v3-screens\.js$|^v3-supabase-booking\.js$|^service-sync\.js$|^supabase-service-bridge\.js$|^ui\/employee\//.test(f);
  assert.deepEqual(changed.filter(locked).sort(), [...RACCORD_SHARED].sort());
  assert.deepEqual(changed.filter(f => /^supabase\//.test(f)), [], 'aucun SQL ni Edge');
  const buildOnly = ['scripts/build-manager-dev.cjs', 'scripts/manager-dev-assets.json', 'tests/manager-dev-build/build-manager-dev.test.cjs'];
  const added = execFileSync('git', ['diff', '--diff-filter=A', '--name-only', base, '--'], {cwd: ROOT, encoding: 'utf8'}).split('\n').filter(Boolean);
  assert.deepEqual(added.filter(f => buildOnly.includes(f)).sort(), buildOnly.slice().sort(), 'outils uniquement ajoutés');
  const assets = JSON.parse(read('scripts/manager-dev-assets.json')).files.map(x => x.file);
  assert.deepEqual(assets.filter(f => /^(?:scripts|tests)\//.test(f)), [], 'aucun outil ni test publié');
});
