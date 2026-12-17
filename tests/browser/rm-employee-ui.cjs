'use strict';
// RM-RELEASE-05-EMPLOYEE-UX — composants employés sur fixture locale (aucune base, aucun réseau externe).
// Vérifie 390/768/834/1024/1280/1440, clair/sombre, navigation tactile, absence de persistance du PIN,
// absence de défilement horizontal, Disposition limitée à la tablette paysage et à l'ordinateur, axe-core.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '../..');
const out = path.resolve(process.env.BROWSER_ARTIFACTS || 'test-results/rm-employee-ui');
const TYPES = {'.html': 'text/html', '.css': 'text/css', '.mjs': 'text/javascript', '.js': 'text/javascript'};
const ALLOWED = new Set(['/tests/browser/fixtures/rm-employee-ui.html', '/ui/tokens.css', '/ui/employee/rm-employee-ui.css',
  '/ui/employee/rm-employee-ui.mjs', '/tests/fixtures/rm-employee-ui.fixtures.mjs', '/node_modules/axe-core/axe.min.js']);
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (!ALLOWED.has(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, {'content-type': TYPES[path.extname(p)] || 'application/octet-stream', 'cache-control': 'no-store'});
  res.end(fs.readFileSync(path.join(root, p)));
});
const VIEWPORTS = [[390, 844, 'phone'], [768, 1024, 'tablet-portrait'], [834, 1194, 'tablet-portrait'], [1024, 768, 'tablet-landscape'], [1280, 800, 'desktop'], [1440, 900, 'desktop']];

(async () => {
  let browser; const results = [];
  try {
    fs.mkdirSync(out, {recursive: true});
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({args: ['--no-sandbox'], ...(process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {})});
    for (const [width, height, layout] of VIEWPORTS) for (const theme of ['light', 'dark']) {
      const touch = width < 1280;
      const ctx = await browser.newContext({viewport: {width, height}, hasTouch: touch, isMobile: width < 600, colorScheme: theme, deviceScaleFactor: 1});
      await ctx.route(u => !u.href.startsWith(origin), r => r.abort());
      const page = await ctx.newPage(); const errors = [];
      page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
      const tap = sel => touch ? page.locator(sel).first().tap() : page.locator(sel).first().click();

      // 1. Responsable : coquille Service, Disposition selon le support.
      await page.goto(`${origin}/tests/browser/fixtures/rm-employee-ui.html?role=manager&theme=${theme}`);
      await page.waitForSelector('html[data-ready="true"]', {state: 'attached'});
      assert.equal(await page.getAttribute('.rmemp-service', 'data-layout'), layout, `${width} layout`);
      assert.equal(await page.locator('[data-rmemp-action="disposition"]').count(), layout === 'tablet-landscape' || layout === 'desktop' ? 1 : 0, `${width} disposition`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(overflow <= 0, `${width} ${theme} défilement horizontal ${overflow}px`);
      // Le volet et le plan restent dans l'écran.
      const boxes = await page.evaluate(() => ['.rmemp-plan', '.rmemp-side', '.rmemp-top'].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return {s, r: r.right, b: r.bottom, h: r.height}; }));
      for (const b of boxes) { assert.ok(b.r <= width + 0.5 && b.b <= height + 0.5 && b.h > 40, `${width} ${b.s} ${JSON.stringify(b)}`); }
      if (touch) {
        const small = await page.evaluate(() => [...document.querySelectorAll('.rmemp button')].filter(b => b.offsetParent && b.getBoundingClientRect().height < 44).map(b => b.textContent.trim() || b.getAttribute('aria-label')));
        assert.deepEqual(small, [], `${width} cibles < 44 px`);
      }
      await page.addScriptTag({url: '/node_modules/axe-core/axe.min.js'});
      const axe = await page.evaluate(async () => (await axe.run(document, {runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa']})).violations.filter(v => ['serious', 'critical'].includes(v.impact)).map(v => v.id + ':' + v.nodes.length));
      assert.deepEqual(axe, [], `${width} ${theme} axe service`);
      await page.screenshot({path: path.join(out, `service-${width}-${theme}.png`)});

      // 2. Serveur·se : Mon rang / Tout, Je l'accompagne, changement, Installer — au toucher.
      await page.goto(`${origin}/tests/browser/fixtures/rm-employee-ui.html?role=server&theme=${theme}`);
      await page.waitForSelector('html[data-ready="true"]', {state: 'attached'});
      assert.equal(await page.getAttribute('[data-scope="mine"][aria-pressed]', 'aria-pressed'), 'true');
      assert.equal(await page.locator('.rmemp-arr').count(), 3);
      await tap('.rmemp-more');
      assert.equal(await page.locator('.rmemp-arr').count(), 5);
      await tap('[data-rmemp-action="scope"][data-scope="mine"]');
      await tap('[data-rmemp-action="accompany"][data-arrival-id="a1"]');
      await page.waitForSelector('text=Installer à T9');
      await tap('[role="radio"][data-table-id="t14"]');
      await page.waitForSelector('text=Installer à T14');
      await page.locator('[role="radio"][data-table-id="t14"]').focus();
      await page.keyboard.press('ArrowDown');
      await page.waitForSelector('text=Installer à T9');
      await tap('[data-rmemp-action="install"]');
      assert.deepEqual(await page.evaluate(() => window.__rmempEvents), ['install:a1:t9']);
      assert.equal(await page.locator('.rmemp-arr').count(), 2);

      // 3. Changer d'utilisateur : profil puis PIN au toucher ; rien n'est persisté.
      await tap('[data-rmemp-action="switch-user"]');
      await tap('[data-profile-id="emp-hugo"]');
      for (const d of '1357') await tap(`[data-digit="${d}"]`);
      await page.waitForSelector('.rmemp-pin-msg[role="alert"]');
      assert.equal(await page.locator('.rmemp-dot[data-on="true"]').count(), 0, 'PIN effacé après refus');
      await page.addScriptTag({url: '/node_modules/axe-core/axe.min.js'});
      const axePin = await page.evaluate(async () => (await axe.run(document.querySelector('.fx-dialog'), {runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa']})).violations.filter(v => ['serious', 'critical'].includes(v.impact)).map(v => v.id));
      assert.deepEqual(axePin, [], `${width} ${theme} axe PIN`);
      if (width === 390 || width === 1024) await page.screenshot({path: path.join(out, `pin-${width}-${theme}.png`)});
      for (const d of '246') await tap(`[data-digit="${d}"]`);
      const leak = await page.evaluate(async () => {
        const dbs = indexedDB.databases ? await indexedDB.databases() : [];
        const pin = document.querySelector('.rmemp-pin').cloneNode(true); pin.querySelector('.rmemp-keys').remove();
        return {local: localStorage.length, session: sessionStorage.length, cookie: document.cookie, dbs: dbs.length, inputs: document.querySelectorAll('input').length,
          filled: document.querySelectorAll('.rmemp-dot[data-on="true"]').length, digitsInDom: /2\D*4\D*6/.test(pin.outerHTML)};
      });
      assert.deepEqual(leak, {local: 0, session: 0, cookie: '', dbs: 0, inputs: 0, filled: 3, digitsInDom: false}, `${width} persistance PIN`);
      await tap('[data-digit="8"]');
      await page.waitForSelector('.fx-dialog', {state: 'detached'});
      assert.ok((await page.evaluate(() => window.__rmempEvents)).includes('switched:emp-hugo'));
      // Annulation au clavier physique : Échap ferme sans rien garder.
      await tap('[data-rmemp-action="switch-user"]');
      await tap('[data-profile-id="emp-lea"]');
      await page.keyboard.press('5'); await page.keyboard.press('Escape');
      await page.waitForSelector('.fx-dialog', {state: 'detached'});

      // 4. Réception : consultation seule, aucun bouton d'action.
      await page.goto(`${origin}/tests/browser/fixtures/rm-employee-ui.html?role=reception&theme=${theme}`);
      await page.waitForSelector('html[data-ready="true"]', {state: 'attached'});
      assert.equal(await page.locator('[data-rmemp-action="accompany"], [data-rmemp-action="walk-in"], [data-rmemp-action="install"], [data-rmemp-action="disposition"], .rmemp-scope').count(), 0);
      assert.equal(await page.locator('text=Consultation · Réception hôtel').count(), 1);

      assert.deepEqual(errors, [], `${width} ${theme} erreurs console`);
      results.push(`${width}×${height} ${theme} ${layout}`);
      await ctx.close();
    }
    console.log(JSON.stringify({ok: true, checks: results.length, results}, null, 1));
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { await browser?.close(); server.close(); }
})();
