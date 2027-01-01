'use strict';
// LF-CDF-01 RACCORD — VRAI service worker dans Chromium (local, sans Docker ni réseau externe).
// Ancien SW ACTIF = octets exacts publiés (tests/fixtures/sw-86ff70a.js, puis sw-b74384d.js). Scénario d'Oscar/Victor :
// ancien déploiement précaché ; déploiement neuf : HTML neuf lu en ligne ; PANNE avant les trois scripts ; puis retour
// réseau et ancien onglet. Attendu : jamais les anciens octets pour les URL de la page neuve (échec sûr), octets neufs
// au retour du réseau, ancien onglet toujours servi. Aucune donnée réelle ; les octets « anciens » sont marqués.
const assert = require('node:assert/strict'), http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const {chromium} = require('playwright');
const ROOT = path.resolve(__dirname, '../..'), MARK = '/*ANCIEN-DEPLOIEMENT*/';
const THREE = ['v3-connected-auth.js', 'v3-supabase-booking.js', 'service-v3-screens.js'];
const TYPES = {'.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json'};
let phase = 'ancien', oldSw = null;
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (phase === 'panne' && p !== '/__reg.html') return req.socket.destroy();
  if (p === '/__reg.html') return res.writeHead(200, {'Content-Type': 'text/html'}).end('<!doctype html><title>sw</title>');
  if (p === '/sw.js') return res.writeHead(200, {'Content-Type': 'text/javascript', 'Cache-Control': 'no-store'}).end(fs.readFileSync(path.join(ROOT, oldSw)));
  const f = path.join(ROOT, p); if (!f.startsWith(ROOT + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return res.writeHead(404).end();
  let body = fs.readFileSync(f);
  if (phase === 'ancien' && THREE.includes(p.slice(1))) body = Buffer.concat([Buffer.from(MARK), body]);
  res.writeHead(200, {'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store'}).end(body);
});
const results = []; let failures = 0;
async function check(name, fn) { try { await fn(); results.push('ok - ' + name); } catch (e) { failures++; results.push('not ok - ' + name + '\n  ' + String(e.stack || e).split('\n').slice(0, 4).join('\n  ')); } }
(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r)); const origin = `http://localhost:${server.address().port}`;
  const browser = await chromium.launch({headless: true, ...(process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {})});
  for (const fixture of ['tests/fixtures/sw-86ff70a.js', 'tests/fixtures/sw-b74384d.js']) await check(`ancien SW réel ${path.basename(fixture)} : HTML neuf puis panne ⇒ aucun ancien octet ; retour réseau ; ancien onglet`, async () => {
    oldSw = fixture; phase = 'ancien';
    const ctx = await browser.newContext(), page = await ctx.newPage(), external = [];
    ctx.on('request', r => { if (!r.url().startsWith(origin)) external.push(r.url()); });
    await page.goto(origin + '/__reg.html');
    const state = await page.evaluate(async () => { const reg = await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready;
      const w = reg.active; if (w && w.state !== 'activated') await new Promise(r => w.addEventListener('statechange', () => w.state === 'activated' && r()));
      return reg.active ? reg.active.state : 'none'; });
    assert.equal(state, 'activated', 'ancien SW installé (précache complet)');
    await page.reload(); assert.equal(await page.evaluate(() => !!navigator.serviceWorker.controller), true, 'page contrôlée par l’ancien SW');
    phase = 'neuf';
    const html = await page.evaluate(async () => (await fetch('/v3-connected.html', {cache: 'no-store'})).text());
    const refs = THREE.map(f => [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(m => m[1]).find(u => u.replace(/^lfcdfr[23]\//, '').startsWith(f + '?v=')));
    assert.ok(refs.every(Boolean), 'trois références dans le HTML neuf');
    phase = 'panne';
    const during = await page.evaluate(async (refs) => Promise.all(refs.map(async u => { try { const r = await fetch('/' + u); return {u, status: r.status, old: (await r.text()).startsWith('/*ANCIEN-DEPLOIEMENT*/')}; } catch (e) { return {u, error: String(e.name)}; } })), refs);
    for (const d of during) { assert.ok(!d.old, `${fixture} : ancien contenu servi pour ${d.u}`); assert.ok(d.error || d.status >= 400, `${d.u} : échec sûr attendu (${JSON.stringify(d)})`); }
    phase = 'neuf';
    const back = await page.evaluate(async (refs) => Promise.all(refs.map(async u => { const r = await fetch('/' + u); return {ok: r.ok, old: (await r.text()).startsWith('/*ANCIEN-DEPLOIEMENT*/')}; })), refs);
    assert.deepEqual(back, refs.map(() => ({ok: true, old: false})), 'retour réseau : octets neufs');
    phase = 'panne';
    const oldTab = THREE.map(f => refs[THREE.indexOf(f)].replace(/^lfcdfr[23]\//, '').replace(/-lfcdfr2(?:-lfcdfr3)?$/, ''));
    const kept = await page.evaluate(async (urls) => Promise.all(urls.map(async u => { try { const r = await fetch('/' + u); return r.ok; } catch { return false; } })), oldTab);
    assert.deepEqual(kept, oldTab.map(() => true), 'ancien onglet (#467) : ses URL restent servies hors ligne');
    assert.deepEqual(external, [], 'aucune requête hors origine (ni métier ni hébergé)');
    await ctx.close();
  });
  await browser.close(); server.close();
  console.log(results.join('\n')); console.log(`# ok ${results.length - failures} · échecs ${failures}`);
  process.exitCode = failures ? 1 : 0;
})();
