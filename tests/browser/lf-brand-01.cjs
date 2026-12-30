'use strict';
// LF-BRAND-01 (#394) : logo LiveFloor sur la vraie page de connexion et dans le vrai en-tête, données fictives.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { chromium } = require('playwright'), fixture = require('./rm013a-management.cjs');
const out = path.resolve(process.env.BROWSER_ARTIFACTS || 'test-results/lf-brand-01'), sizes = [[320, 640], [390, 844], [844, 390], [834, 1112], [1440, 900]];
/** Mesure le logo visible : chargé, entier, non déformé, au moins 110 px, nommé une seule fois, sur le bon fond. */
const measure = (page, selector) => page.evaluate(sel => {
  const box = [...document.querySelectorAll(sel)].filter(n => n.getClientRects().length), [root] = box, img = root.querySelector('img'), r = img.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  const others = [...document.querySelectorAll('header.top>.headerQuickActions, main h1')].filter(n => n.getClientRects().length).map(n => n.getBoundingClientRect());
  const parts = getComputedStyle(root.closest('header.top, .story, .login-shell')).backgroundColor.match(/[\d.]+/g).map(Number);
  return { count: box.length, loaded: img.complete && img.naturalWidth > 0, file: img.currentSrc.split('/').pop(), width: r.width, ratio: +(r.width / r.height).toFixed(2), inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0, shown: root.contains(hit), overlap: others.some(o => o.left < r.right && o.right > r.left && o.top < r.bottom && o.bottom > r.top), alt: img.alt, name: root.querySelector('strong').textContent, overflow: document.documentElement.scrollWidth - innerWidth, bg: parts, tag: (n => n.scrollWidth <= n.clientWidth + 1)(root.querySelector('small')) };
}, selector);
function verify(m, name, dark) {
  assert.deepEqual([m.count, m.loaded, m.inside, m.shown, m.overlap, m.alt, m.name, m.tag], [1, true, true, true, false, '', 'LiveFloor', true], name + ' ' + JSON.stringify(m));
  assert.ok(m.width >= 110, name + ' taille minimale ' + m.width); assert.ok(Math.abs(m.ratio - 1141 / 256) < .06, name + ' proportions ' + m.ratio); assert.ok(m.overflow <= 1, name + ' débordement');
  assert.equal(m.file, `livefloor-horizontal-couleur-fond-${dark ? 'sombre' : 'clair'}.svg`, name);
}
(async () => {
  let browser; fs.mkdirSync(out, { recursive: true }); await new Promise(r => fixture.server.listen(0, '127.0.0.1', r)); const origin = 'http://127.0.0.1:' + fixture.server.address().port;
  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
    for (const theme of ['light', 'dark']) {
      const context = await browser.newContext({ colorScheme: theme, reducedMotion: 'reduce' }); await context.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
      const page = await context.newPage(), missing = []; page.on('response', r => { if (r.status() >= 400) missing.push(r.url()); });
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height }); await page.goto(origin + '/login.html'); const m = await measure(page, '.lfBrand');
        verify(m, `connexion ${width} ${theme}`, theme === 'dark' || width > 820); assert.equal(await page.title(), 'Connexion · LiveFloor'); assert.equal(await page.locator('#username').isVisible(), true);
        await page.screenshot({ path: path.join(out, `connexion-${width}-${theme}.png`) });
      }
      assert.deepEqual(missing, [], 'Aucun fichier manquant'); await context.close();
      for (const role of ['fb_admin', 'reception']) {
        const v = await fixture.open(browser, origin, 1440, role, { colorScheme: theme, search:'?tables=historique&reception=historique' }); await v.page.evaluate(t => { document.documentElement.dataset.theme = t; window.RestoScreens.show('tables'); }, theme);
        for (const [width, height] of sizes) { await v.page.setViewportSize({ width, height }); await v.page.waitForTimeout(120); verify(await measure(v.page, 'header.top>.brand'), `en-tête ${role} ${width} ${theme}`, true); if (role === 'fb_admin') await v.page.screenshot({ path: path.join(out, `entete-${width}-${theme}.png`) }); }
        const link = v.page.getByRole('link', { name: /LiveFloor/ }).first(); assert.match(await link.getAttribute('href'), /^v3-connected\.html#tables$/); assert.ok((await link.boundingBox()).height >= 40);
        assert.deepEqual(v.errors, []); await v.context.close();
      }
      console.log('PASS LF-BRAND-01 connexion et en-tête, 320 à 1440 px, ' + theme);
    }
    const page = await browser.newPage(); await page.goto(origin + '/login.html');
    const icons = await page.evaluate(async () => { const m = await (await fetch('manifest.json')).json(), r = []; for (const i of m.icons) { const img = new Image(); img.src = i.src; await img.decode(); const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'); x.drawImage(img, 0, 0, 64, 64); r.push([i.purpose, img.naturalWidth === img.naturalHeight, [...x.getImageData(1, 1, 1, 1).data], [...x.getImageData(42, 22, 1, 1).data].slice(0, 3)]); } return r; });
    for (const [purpose, square, corner, table] of icons) { assert.equal(square, true); if (purpose === 'maskable') assert.deepEqual(corner, [11, 42, 35, 255], 'Fond plein pour le découpage Android'); assert.ok(table[1] > 200 && table[0] < 90, purpose + ' table menthe ' + table); }
    console.log('PASS LF-BRAND-01 icônes installables');
  } finally { await browser?.close(); fixture.server.closeAllConnections(); await new Promise(r => fixture.server.close(r)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
