'use strict';
// LF-CDF-01 MINI-DELTA MANAGER — transition RÉELLE #468 (136a1a5, lu dans Git) → ce dépôt : vrai service worker, vraie
// page Manager, service fictif en mémoire, aucun réseau externe. Usage : CHROMIUM_PATH=… node tests/browser/cdf-mini-delta-sw.cjs
const assert = require('node:assert/strict'), fs = require('node:fs'), http = require('node:http'), path = require('node:path'), {createHash} = require('node:crypto'), {execFileSync} = require('node:child_process');
const {chromium} = require('playwright'), M = require('./fixtures/cdf-b3b-manager.cjs');
const ROOT = path.resolve(__dirname, '../..'), BASE = '136a1a524d199e2a0e8738a69831ec0ee4d8184e', memo = new Map();
const sha = b => createHash('sha256').update(b).digest('hex');
const tracked = new Set(execFileSync('git', ['ls-tree', '-r', '--name-only', BASE], {cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26}).split('\n'));
const old = f => { if (!memo.has(f)) memo.set(f, tracked.has(f) ? execFileSync('git', ['show', `${BASE}:${f}`], {cwd: ROOT, maxBuffer: 1 << 28}) : null); return memo.get(f); };
const now = f => { try { return fs.readFileSync(path.join(ROOT, f)); } catch { return null; } };
const TYPES = {'.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json'};
let phase = 'ancien', bridge = '';
const server = http.createServer((req, res) => {
  if (phase === 'panne') return req.socket.destroy();
  const url = new URL(req.url, 'http://x'), f = decodeURIComponent(url.pathname).slice(1);
  let body = f === 'supabase-service-bridge.js' ? bridge : phase === 'ancien' ? old(f) : now(f);
  if (!body) return res.writeHead(404).end();
  if (f === 'v3-connected.html' && url.searchParams.has('poste')) body = String(body).replace('<meta name="restomanager-channel"', '<meta name="rm-manager-cdf" content="b3">\n<meta name="restomanager-channel"');
  res.writeHead(200, {'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache'}).end(body);
});
const results = []; let failures = 0;
const check = async (name, fn) => { try { await fn(); results.push('ok - ' + name); } catch (e) { failures++; results.push('not ok - ' + name + '\n  ' + String(e.stack || e).split('\n').slice(0, 6).join('\n  ')); } };
(async () => {
  await M.listen(); bridge = await (await fetch(`http://127.0.0.1:${M.server.address().port}/supabase-service-bridge.js`)).text();
  await new Promise(r => server.listen(0, '127.0.0.1', r)); const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({headless: true, ...(process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {})});
  const context = await browser.newContext({viewport: {width: 1440, height: 900}, timezoneId: 'Europe/Paris', reducedMotion: 'reduce'}), external = [], S = M.service(), at = S.snapshotAt;
  S.snapshotAt = rows => { const v = at(rows); Object.assign(v.capabilities, {express_service: 1, express_service_v2: 1}); return v; };
  context.on('request', r => { if (!r.url().startsWith(origin) && !/^(?:data|blob):/.test(r.url())) external.push(r.url()); });
  await context.addInitScript(([tenant, t]) => { window.__b3bRole = 'fb_admin'; window.__b3bTenant = tenant; window.__b3bSid = 'session-fictive-1'; if (location.search.includes('poste')) window.RestoCdfB1 = 1;
    const Real = Date, off = t - Real.now(); window.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + off); } static now() { return Real.now() + off; } }; }, [M.TENANT, M.NOW.getTime()]);
  const tab = async query => { const page = await context.newPage(), got = []; page.on('response', r => got.push(new URL(r.url()).pathname.slice(1)));
    await page.exposeFunction('__b3bSnapshot', async () => S.snapshot()); await page.exposeFunction('__b3bRelease', a => S.release(a, page, 'fb_admin')); await page.exposeFunction('__b3bWrite', () => {});
    await page.goto(origin + '/v3-connected.html?tables=historique' + query); await ready(page); return {page, got}; };
  const ready = async page => { await page.waitForFunction(() => window.RestoSharedDataLoaded === true && !!window.RestoPlacement && !document.querySelector('.sidebar .rmExpressLaunch')?.hidden && !!document.querySelector('.sidebar .rmExpressLaunch'), null, {timeout: 20000});
    const w = page.locator('#restoTourWelcome'); if (await w.isVisible() && await w.getAttribute('inert') === null) await page.getByRole('button', {name: 'Plus tard', exact: true}).click(); };
  const digest = (page, u) => page.evaluate(async u => { try { const r = await fetch(u); if (!r.ok) return 'http ' + r.status; const h = await crypto.subtle.digest('SHA-256', await r.arrayBuffer()); return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, '0')).join(''); } catch { return 'échec réseau'; } }, '/' + u);
  const ref = (body, f) => new RegExp(`["'](?:\\.{1,2}/)?((?:lfcdfr[23]/)?${f.replace(/\./g, '\\.')}\\?v=[\\w.-]+)["']`).exec(String(body))[1];
  const oldScreens = ref(old('v3-connected.html'), 'service-v3-screens.js'), oldExpress = ref(old('lfcdfr2/service-v3-screens.js'), 'service-v3-express.mjs');
  const newScreens = ref(now('v3-connected.html'), 'service-v3-screens.js'), newExpress = 'lfcdfr3/' + ref(now('lfcdfr3/service-v3-screens.js'), 'service-v3-express.mjs');
  let A;
  await check('ancien onglet #468 : vrai SW actif et contrôlant', async () => {
    A = await tab(''); await A.page.evaluate(async () => { await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready; });
    await A.page.reload(); await ready(A.page); assert.equal(await A.page.evaluate(() => !!navigator.serviceWorker.controller), true);
    await A.page.evaluate(() => { window.__vivant = 1; sessionStorage.setItem('brouillon-fictif', 'saisie en cours'); });
  });
  await check('mise à jour : nouveau SW installé EN ATTENTE, onglet non rechargé, brouillon et ancien cache conservés', async () => {
    phase = 'neuf';
    await A.page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); await r.update(); const w = r.installing || r.waiting; if (w && w.state === 'installing') await new Promise(k => w.addEventListener('statechange', k, {once: true})); if (!r.waiting) throw Error('pas de SW en attente'); });
    assert.equal(await A.page.evaluate(() => window.__vivant), 1, 'aucun rechargement'); assert.equal(await A.page.evaluate(() => sessionStorage.getItem('brouillon-fictif')), 'saisie en cours');
    assert.equal(await A.page.evaluate(async () => (await caches.keys()).filter(k => k.startsWith('restomanager-shell-')).length), 2);
  });
  let B;
  await check('nouvel onglet sous l’ANCIEN SW : modules neufs seulement, aucun mélange, geste Installer fonctionnel', async () => {
    B = await tab('&poste=1');
    for (const u of [newScreens, newExpress]) assert.ok(B.got.includes(u.split('?')[0]), u);
    for (const u of ['service-v3-express.mjs', 'service-v3-screens.js', 'lfcdfr2/service-v3-screens.js']) assert.ok(!B.got.includes(u), 'ancien module chargé : ' + u);
    await M.launch(B.page); await B.page.locator('#rmCdfManager button[data-action="select"]:visible').first().click();
    await B.page.locator('#rmExpress').waitFor(); assert.match(await B.page.locator('#rmExpress [data-booking] h2').innerText(), /Client Fictif Quatre/); assert.equal(S.writes, 0);
  });
  await check('hors ligne : chaque URL rend ses octets exacts (anciennes = #468, neuves = mini-delta)', async () => {
    phase = 'panne';
    assert.equal(await digest(A.page, oldScreens), sha(old('lfcdfr2/service-v3-screens.js'))); assert.equal(await digest(A.page, oldExpress), sha(old('service-v3-express.mjs')));
    assert.equal(await digest(B.page, newScreens), sha(now('lfcdfr3/service-v3-screens.js'))); assert.equal(await digest(B.page, newExpress), sha(now('lfcdfr3/service-v3-express.mjs')));
  });
  await check('ancien onglet toujours utilisable après la mise à jour : Express historique s’ouvre', async () => {
    phase = 'neuf'; assert.equal(await A.page.evaluate(() => window.__vivant), 1); await A.page.bringToFront(); await M.launch(A.page); await A.page.locator('#rmExpress').waitFor();
    assert.equal(await A.page.evaluate(() => sessionStorage.getItem('brouillon-fictif')), 'saisie en cours');
  });
  await check('aucune requête hors origine', async () => assert.deepEqual(external, []));
  await browser.close(); server.close(); M.server.close();
  console.log(results.join('\n')); console.log(`# pass ${results.length - failures}\n# fail ${failures}`); process.exitCode = failures ? 1 : 0;
})().catch(e => { console.error(e); process.exit(1); });
