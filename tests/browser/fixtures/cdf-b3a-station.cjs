'use strict';
// LF-CDF-01 B3a — banc de la VRAIE station (employee-station.html + ui/employee/rm-employee-station.mjs) sur le
// service fictif en mémoire de tests/browser/fixtures/rm-station-service.cjs (aucune donnée réelle, aucun
// réseau distant). Activation du Poste de commande UNIQUEMENT synthétique et locale (option `cdf`) : meta
// rm-employee-cdf="b2" injectée dans la réponse servie au navigateur + window.RestoCdfB2 = 1. La page du
// dépôt n'est pas modifiée. `hold` retient les modules ui/coupdefeu/ jusqu'à release().
// Versions : le vrai contrat (employee-service-v1 : edit_version, p_version uuid) transmet des UUID texte ; le
// service fictif compte en entiers. Le banc convertit à la frontière (réponse → UUID, requête → entier).
const assert = require('node:assert/strict'), http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const F = require('./rm-station-service.cjs');
const {ASSETS} = require('../../../scripts/build-rm366-station.cjs');
const root = path.resolve(__dirname, '../../..');
const CDF = fs.readdirSync(path.join(root, 'ui/coupdefeu')).map(f => 'ui/coupdefeu/' + f);
const allow = new Set([...ASSETS, ...CDF]);
const types = {'.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml'};
const CORS = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*'};
const ORIGIN = 'https://livefloor-employee-dev.onrender.com', API = 'https://lykoybacslvmhtzftqsf.supabase.co';
let local = '';
const toUuid = value => {
  if (!value || !Array.isArray(value.reservations)) return value;
  return {...value, reservations: value.reservations.map(r => ({...r, version: '00000000-0000-4000-9000-' + String(r.version).padStart(12, '0')}))};
};
const fromUuid = v => /^00000000-0000-4000-9000-\d{12}$/.test(v) ? Number(v.slice(-12)) : v;
const server = http.createServer((req, res) => {
  const file = decodeURIComponent(new URL(req.url, 'http://x').pathname).slice(1);
  if (req.method !== 'GET' || !allow.has(file)) return res.writeHead(404).end();
  res.writeHead(200, {'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store'}).end(fs.readFileSync(path.join(root, file)));
});
const listen = async () => { await new Promise(r => server.listen(0, '127.0.0.1', r)); local = 'http://127.0.0.1:' + server.address().port; };

// B3aR1 : `ui: 'v2'` sert la page avec le drapeau de présentation V2 (skin station-v2, même paquet), sinon classique.
async function open(browser, V, {width = 1440, height = 900, cdf = false, hold = false, broken = false, theme = 'light', ui = null, hash = ''} = {}) {
  const context = await browser.newContext({viewport: {width, height}, hasTouch: width < 1200, isMobile: width < 600, serviceWorkers: 'block', colorScheme: theme, reducedMotion: 'reduce', timezoneId: 'Europe/Paris'});
  const page = await context.newPage(), errors = [], files = [];
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.install({time: V.now});
  let gate = null; const held = [];
  const holdNow = () => { gate = new Promise(r => { gate.release = r; }); };
  let releaseGate; if (hold) { const p = new Promise(r => { releaseGate = r; }); gate = p; }
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === API && url.pathname === '/functions/v1/rm-employee') {
      if (route.request().method() === 'OPTIONS') return route.fulfill({status: 204, headers: CORS});
      const body = route.request().postDataJSON();
      if (typeof body.version === 'string') body.version = fromUuid(body.version);
      const value = toUuid(await V.answer(body));
      return value === null ? route.abort() : route.fulfill({status: 200, headers: {...CORS, 'content-type': 'application/json'}, body: JSON.stringify(value)});
    }
    if (url.origin !== ORIGIN) return route.abort();
    files.push(url.pathname);
    if (url.pathname.startsWith('/ui/coupdefeu/')) {
      if (broken) return route.fulfill({status: 404});
      if (gate) { held.push(url.pathname); await gate; }
    }
    const response = await route.fetch({url: local + url.pathname + url.search});
    if (url.pathname !== '/employee-station.html' || (!cdf && !ui)) return route.fulfill({response});
    const anchor = '<meta name="rm-employee-ui" content="classic">', served = `<meta name="rm-employee-ui" content="${ui || 'classic'}">`;
    const body = await response.text();
    assert.ok(body.includes(anchor));
    return route.fulfill({response, body: body.replace(anchor, served + (cdf ? '\n  <meta name="rm-employee-cdf" content="b2">' : ''))});
  });
  await context.addInitScript(([post, on]) => {
    if (post && !localStorage.getItem('restomanager.employee.post')) localStorage.setItem('restomanager.employee.post', post);
    if (on) window.RestoCdfB2 = 1;
  }, ['1'.repeat(64), cdf]);
  await page.goto(ORIGIN + '/employee-station.html' + hash);          // B3aR2 : `hash` (#rush) au chargement
  return {page, context, files, errors, held, release: () => releaseGate?.(),
    done: async () => { assert.deepEqual(errors, []); await context.unrouteAll({behavior: 'ignoreErrors'}); await context.close(); }};
}
const mode = (page, m) => page.locator(`[data-rmemp-action="mode"][data-mode="${m}"]:visible`).first().click();
module.exports = {...F, open, listen, server, mode, ORIGIN};
