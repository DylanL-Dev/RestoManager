'use strict';
// LF-CDF-01 RACCORD — mini-delta de publication (Victor) :
//  1. les trois scripts partagés dont les octets ont changé (auth, booking, screens) montent d'URL ENSEMBLE dans la
//     page hôte, nouveau cache, anciens alias conservés, jamais de repli d'une nouvelle URL vers l'ancien contenu ;
//  2. ancien onglet / cache HTTP mixte (anciens auth/booking/screens) : l'ancien continue, le nouveau n'est jamais
//     servi par l'ancien ; brouillon de réservation (sessionStorage, même module) préservé ;
//  3. aucun mélange ancien/nouveau ne peut déclencher quick_release ;
//  4. révocation du contexte : RestoSharedApplied effacé AVANT la nouvelle époque (déconnexion, autre restaurant,
//     autre rôle, reconnexion de la même personne), corps #467 de setNotificationContext inchangé.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), crypto = require('node:crypto');
const ROOT = path.resolve(__dirname, '..'), read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const FILES = ['v3-connected-auth.js', 'v3-supabase-booking.js', 'service-v3-screens.js'], DIR = 'lfcdfr2/', T = '-lfcdfr2';
// Mini-delta Manager : écrans (et l'Express du Manager) sous lfcdfr3/ ; auth et booking inchangés sous lfcdfr2/.
const dirOf = f => f === 'service-v3-screens.js' ? 'lfcdfr3/' : DIR, rootOf = u => u.replace(/^lfcdfr[23]\//, '').replace(/-lfcdfr2(?:-lfcdfr3)?$/, '');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
// Octets #467 (86ff70a) des trois scripts à la RACINE : conservés pour les anciens onglets et les anciens alias.
const ROOT467 = {'v3-connected-auth.js': 'c5da43f4fb98337a47f2e052c909cc1d93cdf8fdfa09c4bc2135460ab628c0bd',
  'v3-supabase-booking.js': '8a0e61f6d013151ee01b252bf4c914edd26171a11d5a417aa742a8a30cf59c2a', 'service-v3-screens.js': '3b348b194e34daa795484503801336a85923e2b572004d948bdd9bde0f3a9d98'};
// Workers RÉELLEMENT publiés / revus, copiés à l'octet (tests/fixtures) : 86ff70a (#467) et b74384d (raccord).
const OLD_SW = {'86ff70a': ['tests/fixtures/sw-86ff70a.js', '0fd7b882fab365a2a76e33fa1b654d56e9c8260293a8ba79c13a6fee82452835'],
  '136a1a5': ['tests/fixtures/sw-136a1a5.js', 'f8908a9ad0cdb07f0de1244cc9ef980d111a3126c90d0ab4197bc7288257e116'],
  'b74384d': ['tests/fixtures/sw-b74384d.js', '43e2ec3e8b0e7d883afdd295011c6fb387d87acd5e2164755dc25915178bc9f4']};
const pageRefs = f => [...read('v3-connected.html').matchAll(/(?:src|href)="([^"]+)"/g)].map(m => m[1]).filter(u => u.startsWith(dirOf(f) + f + '?v=') || u.startsWith(f + '?v='));

test('PUBLICATION : la page charge les trois scripts sous des CHEMINS neufs (lfcdfr2/), anciens chemins = octets #467 exacts', () => {
  for (const f of FILES) {
    const refs = pageRefs(f);
    assert.equal(refs.length, f === 'v3-connected-auth.js' ? 2 : 1, f); assert.equal(new Set(refs).size, 1, f + ' : préchargement et script alignés');
    assert.ok(refs[0].startsWith(dirOf(f) + f + '?v=') && refs[0].endsWith(dirOf(f) === DIR ? T : T + '-lfcdfr3'), refs[0]);
    assert.equal(sha(fs.readFileSync(path.join(ROOT, f))), ROOT467[f], f + ' : racine inchangée depuis #467');
    // Copie : mêmes octets que la version raccordée, seuls les spécificateurs de module passent de ./ à ../ (même cible).
    const copy = read(dirOf(f) + f), specs = [...copy.matchAll(/(['"`])(\.\.?\/[^'"`]+)\1/g)].map(m => m[2]);
    assert.ok(specs.length > 0 && specs.every(x => x.startsWith('../') || x.startsWith('./service-v3-express.mjs?v=') && dirOf(f) === 'lfcdfr3/'), f + ' : imports relatifs réécrits');
    for (const x of specs) assert.ok(fs.existsSync(path.join(ROOT, dirOf(f), x.split('?')[0])), f + ' → ' + x);
  }
  // Aucun autre importeur (station, Express) ; le pont Auth reste la MÊME URL absolue (une instance du SDK).
  for (const f of ['employee-station.html', 'ui/employee/rm-employee-station.mjs', 'service-v3-express.mjs'])
    for (const s of FILES) assert.ok(!read(f).includes(s + '?v='), `${f} n’importe pas ${s}`);
  const bridge = u => new URL(u, 'http://x/' + DIR).href;
  const authBridge = read(DIR + 'v3-connected-auth.js').match(/from '(\.\.\/supabase-service-bridge\.js\?v=[^']+)'/)[1];
  assert.equal(bridge(authBridge), new URL(read('ui/coupdefeu/cdf-manager-session.mjs').match(/import\('(\.\.\/\.\.\/supabase-service-bridge\.js\?v=[^']+)'\)/)[1], 'http://x/ui/coupdefeu/').href);
  assert.ok(read(DIR + 'v3-supabase-booking.js').includes(`const RM_AUTH_BRIDGE='${authBridge}';`));
  // Écran de démarrage (rm-boot.js, inchangé) : l'échec de chargement du nouvel auth reste reconnu (message clair).
  const boot = /\/v3-connected-auth\.js(?:\?|$)/; assert.ok(boot.test('http://x/' + pageRefs('v3-connected-auth.js')[0]));
  // CSP inchangée : même origine ('self') ; manifeste de version inchangé.
  assert.match(read('v3-connected.html'), /script-src 'self'/);
});

test('PUBLICATION : nouveau SW (identifiant unique) précache les chemins neufs ET garde tous les anciens alias', () => {
  const sw = read('sw.js'), name = /^const CACHE='([^']+)';$/m.exec(sw)[1];
  assert.equal(name.split('-').filter(x => x === 'lfcdfr2').length, 1);
  for (const f of FILES) {
    const now = pageRefs(f)[0], old = rootOf(now);
    for (const u of [now, old, f]) assert.equal(sw.split(JSON.stringify(u)).length, 2, u);
  }
  assert.doesNotMatch(sw, /\.navigate\(|location\.reload|sessionStorage|localStorage|indexedDB/, 'aucun rechargement imposé, brouillon jamais touché');
});

// Modèle Cache Storage : générations multiples, clé EXACTE ; réseau par phase (ancien déploiement, neuf, coupé).
function harness(source, tabs = []) {
  const origin = 'http://localhost', caches = new Map(), on = new Map(), deleted = [], seen = []; let net = 'ancien';
  const key = x => new URL(typeof x === 'string' ? x : x.url, origin).href;
  const ctx = {URL, Response, self: {location: new URL(origin), registration: {scope: origin + '/'}, addEventListener: (n, f) => on.set(n, f), clients: {matchAll: async () => tabs}},
    caches: {open: async n => { if (!caches.has(n)) caches.set(n, new Map()); const c = caches.get(n); return {put: async (k, v) => c.set(key(k), v)}; },
      keys: async () => [...caches.keys()], delete: async n => { deleted.push(n); return caches.delete(n); },
      match: async (k, o) => o?.cacheName ? caches.get(o.cacheName)?.get(key(k)) : [...caches.values()].map(c => c.get(key(k))).find(Boolean)},
    fetch: async u => { seen.push(key(u)); if (net === 'coupé') throw Error('offline'); return {ok: true, status: 200, clone() { return this; }, source: net + ':' + new URL(key(u)).pathname}; }};
  vm.runInNewContext(source, ctx);
  const run = async (n, ev) => { let p; on.get(n)({...ev, waitUntil: x => { p = x; }, respondWith: x => { p = x; }}); return p ? await p : null; };
  return {caches, deleted, seen, run, set net(v) { net = v; },
    get: (u, mode = 'cors') => run('fetch', {request: {url: origin + '/' + u, method: 'GET', mode}})};
}
const NEW_REFS = () => FILES.map(f => pageRefs(f)[0]);
for (const [rev, [file, digest]] of Object.entries(OLD_SW)) {
  test(`RÉEL ancien SW ${rev} (octets exacts) : HTML neuf en ligne, panne avant les 3 scripts ⇒ jamais les anciens octets ; retour réseau ; ancien onglet`, async () => {
    // #468 publie déjà auth et booking (octets inchangés) : seuls les écrans changent d’URL ensuite.
    const CHANGED = () => rev === '136a1a5' ? NEW_REFS().filter(u => u.startsWith('lfcdfr3/')) : NEW_REFS();
    const src = fs.readFileSync(path.join(ROOT, file)); assert.equal(sha(src), digest, 'worker ' + rev + ' exact');
    const w = harness(src.toString('utf8'));
    await w.run('install', {});                                                            // ancien déploiement précaché
    w.net = 'neuf';
    assert.equal((await w.get('v3-connected.html', 'navigate')).source, 'neuf:/v3-connected.html', 'navigation network-first : HTML neuf');
    w.net = 'coupé';
    for (const u of CHANGED()) {
      const r = await w.get(u);
      assert.ok(!String(r?.source ?? '').startsWith('ancien'), `${rev} : ${u} servi par l’ancien contenu (${r?.source})`);
      assert.equal(r?.type, 'error', `${rev} : échec sûr (rm-boot affiche l’échec), aucun ancien octet`);
    }
    w.net = 'neuf';
    for (const u of CHANGED()) assert.equal((await w.get(u)).source, 'neuf:/' + u.split('?')[0], 'retour réseau : nouveaux octets');
    w.net = 'coupé';
    for (const u of CHANGED()) assert.equal((await w.get(u)).source, 'neuf:/' + u.split('?')[0], 'hors ligne ensuite : copie exacte de la nouvelle URL');
    for (const f of FILES) { const old = rootOf(pageRefs(f)[0]);                  // ancien onglet (#467)
      const r = await w.get(old); assert.ok(r && r.type !== 'error', `${rev} : ancien onglet servi (${old})`); }
    assert.ok(w.seen.every(u => u.startsWith('http://localhost/')), 'aucun appel hors origine (ni métier ni hébergé)');
  });
}
test('NOUVEAU SW : nouvelles URL exactes seulement (jamais la racine #467 ni la version nue) ; anciens alias = octets #467 ; brouillon et onglets préservés', async () => {
  const w = harness(read('sw.js')); w.net = 'neuf'; await w.run('install', {});
  const name = /^const CACHE='([^']+)';$/m.exec(read('sw.js'))[1], c = w.caches.get(name); w.net = 'coupé';
  for (const u of NEW_REFS()) { assert.equal((await w.get(u)).source, 'neuf:/' + u.split('?')[0]); c.delete('http://localhost/' + u); assert.equal((await w.get(u)).type, 'error', u); }
  for (const f of FILES) assert.equal((await w.get(rootOf(pageRefs(f)[0]))).source, 'neuf:/' + f, 'ancien alias : chemin racine (octets #467)');
  const child = read(DIR + 'v3-supabase-booking.js').match(/from '\.\.\/(booking-draft\.js\?v=[^']+)'/)[1];
  assert.equal(child, 'booking-draft.js?v=20261117-rm016-readonly-rm05c1-lfhold1-lfconfirm1-lfmentions1', 'même module de brouillon (même URL absolue, mêmes clés sessionStorage)');
  assert.equal(read('v3-supabase-booking.js').match(/from '\.\/(booking-draft\.js\?v=[^']+)'/)[1], child, 'ancien et nouveau booking partagent le brouillon');
  for (const [tabs, expectDeleted] of [[[{id: 'onglet-ouvert'}], []], [[], ['restomanager-shell-ancienne']]]) {
    const h = harness(read('sw.js'), tabs); h.net = 'neuf'; h.caches.set('restomanager-shell-ancienne', new Map()); h.caches.set('autre-cache', new Map());
    await h.run('install', {}); await h.run('activate', {});
    assert.deepEqual(h.deleted, expectDeleted, tabs.length ? 'onglet ouvert : aucune génération supprimée (pas de rechargement imposé)' : 'sans onglet : seule l’ancienne génération part');
  }
});

test('MÉLANGE ancien/nouveau : aucun geste ne peut déclencher quick_release', async () => {
  const {createReleaseController} = await import('../ui/coupdefeu/cdf-release.mjs?v=lfcdf-r1');
  const fx = await import('./fixtures/cdf-service-fixture.mjs'), engine = require('../reservation-engine.js');
  const LOGIN = {login: 1}, calls = [];
  const base = () => {
    const ctx = {role: 'fb_admin', restaurantId: 'tenant-a', userId: 'user-a'};
    return {navigator: {onLine: true}, RestoSupabaseReady: true, RestoNotificationContext: ctx, RestoNotificationContextEpoch: 1, RestoExpressSnapshotRestaurantId: 'tenant-a',
      RestoServiceCapabilities: {quick_release: 1}, ReservationEngine: engine, RestoBoundCommitContract: 1,
      RestoCommitSharedQuickRelease: async a => { calls.push(['non-lié', a]); return {version: 'x'}; },
      RestoCommitSharedQuickReleaseBound: async a => { calls.push(['lié', a]); return {version: 'x'}; }};
  };
  const MIX = {
    'ancien auth (sans époque) + nouveau booking': w => { delete w.RestoNotificationContextEpoch; },
    'nouvel auth + ancien booking (sans commit lié)': w => { delete w.RestoBoundCommitContract; delete w.RestoCommitSharedQuickReleaseBound; },
    'ancien auth + ancien booking': w => { delete w.RestoNotificationContextEpoch; delete w.RestoBoundCommitContract; delete w.RestoCommitSharedQuickReleaseBound; },
    'commit lié sans contrat annoncé': w => { delete w.RestoBoundCommitContract; }
  };
  for (const [why, mix] of Object.entries(MIX)) {
    const win = base(); mix(win);
    const snap = fx.rushSnapshot({scope: JSON.stringify(['tenant-a', 'user-a'])}), row = snap.reservations.find(r => r.status === 'seated');
    const c = createReleaseController({win, read: () => snap, session: () => LOGIN, requireAtomic: true, bindSession: () => ({session: '11111111-1111-4111-8111-111111111111', user: 'user-a'})});
    const o = c.open(row.id);
    assert.notEqual(o?.path, 'quick_release_v1', why); assert.equal(o?.allowed ?? false, false, why);
    if (o?.ticket) await c.confirm(o.ticket).catch(() => {});
    assert.deepEqual(calls, [], why + ' : rien envoyé');
  }
  // Page hôte : Poste jamais activé par la publication (meta absente, drapeau jamais posé par le produit).
  assert.doesNotMatch(read('v3-connected.html'), /name="rm-manager-cdf"/);
  assert.match(read(DIR + 'v3-supabase-booking.js'), /if\(!Number\.isInteger\(expectedEpoch\)\|\|window\.RestoNotificationContextEpoch!==expectedEpoch\)throw unbound\(\);/);
});

// --- Victor : marqueur effacé à la révocation du contexte ----------------------------------------------------
const AUTH = read(DIR + 'v3-connected-auth.js');
const BODY = /function setNotificationContext\(context\)\{([\s\S]*?)\n\}/.exec(AUTH)[1];
const LISTENER = AUTH.split('\n').find(l => l.startsWith("window.addEventListener('restomanager:notification-context',"));
test('RÉVOCATION : corps #467 de setNotificationContext inchangé (empreinte), écouteur séparé', () => {
  assert.equal(crypto.createHash('sha256').update(BODY).digest('hex'), '6a8028fde8cc35896c9fb8a8399c382bfaf3263d1906fdab186e98aefd6d0702', 'corps identique à #467 (86ff70a)');
  assert.ok(BODY.trimStart().startsWith('revokeDailyMenu();')); assert.ok(!BODY.includes('RestoSharedApplied'));
  assert.ok(LISTENER && /\{window\.RestoSharedApplied=null;window\.RestoNotificationContextEpoch=\+\+restoContextEpoch\}\);$/.test(LISTENER), LISTENER);
});
test('RÉVOCATION : déconnexion, autre restaurant, autre rôle (ACL), reconnexion même personne ⇒ marqueur effacé AVANT la nouvelle époque', () => {
  const listeners = [], order = [];
  const win = {addEventListener: (n, f) => n === 'restomanager:notification-context' && listeners.push(f), dispatchEvent: () => listeners.forEach(f => f())};
  let applied = null;
  Object.defineProperty(win, 'RestoSharedApplied', {get: () => applied, set: v => { order.push(['marqueur', v, win.RestoNotificationContextEpoch]); applied = v; }});
  let epoch;
  Object.defineProperty(win, 'RestoNotificationContextEpoch', {get: () => epoch, set: v => { order.push(['époque', v]); epoch = v; }});
  new Function('window', 'let restoContextEpoch=0;' + LISTENER)(win);
  const set = new Function('document', 'window', 'Event', 'revokeDailyMenu', 'context', BODY).bind(null, {getElementById: () => null}, win, class {}, () => order.push(['menu']));
  const A = Object.freeze({userId: 'u1', restaurantId: 't1', role: 'fb_admin'});
  const steps = [['connexion', A], ['déconnexion', null], ['reconnexion même personne', Object.freeze({...A})], ['autre restaurant', Object.freeze({...A, restaurantId: 't2'})],
    ['autre rôle (ACL)', Object.freeze({...A, role: 'reception'})]];
  let last = 0;
  for (const [why, ctx] of steps) {
    applied = Object.freeze({seq: 1, context: win.RestoNotificationContext, contextEpoch: epoch});      // instantané appliqué à l'ancien contexte
    order.length = 0; set(ctx);
    assert.equal(win.RestoSharedApplied, null, why);
    assert.deepEqual(order, [['menu'], ['marqueur', null, last || undefined], ['époque', last + 1]], why + ' : menu révoqué, marqueur effacé, puis époque');
    last++; assert.equal(epoch, last);
  }
});
