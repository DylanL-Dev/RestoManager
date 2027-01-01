// LF-CDF-01 B1R3 — probes de relecture B1R2 (Emma, Victor, Oscar), banc local à données fictives.
// (1) dette par identité : A → B → A ; (2) démontage/remontage dans la même fenêtre ;
// (4) projection transitoire sans la ligne. Captures 1440 et mobile 390.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), http = require('node:http'), path = require('node:path');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '../..');
const out = process.env.BROWSER_ARTIFACTS || path.join(root, 'test-results/cdf-poste-commande-b1r3');
const TYPES = {'.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css'};
fs.mkdirSync(out, {recursive: true});
const server = http.createServer((req, res) => {
  const file = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, {'content-type': TYPES[path.extname(file)] || 'application/octet-stream'});
  fs.createReadStream(file).pipe(res);
});
let base, browser, failures = 0;
const results = [];
async function check(name, fn) {
  try { await fn(); results.push(`ok - ${name}`); }
  catch (error) { failures++; results.push(`not ok - ${name}\n  ${String(error.stack || error).split('\n').slice(0, 8).join('\n  ')}`); }
}
async function open(query = '', viewport = {width: 1440, height: 900}) {
  const context = await browser.newContext({viewport});
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') page.errors.push(m.text()); });
  await page.goto(`${base}/tests/fixtures/cdf-view-bench.html?${query}`);
  await page.waitForFunction(() => window.__benchReady === true);
  page.done = () => context.close();
  return page;
}
const shot = (page, name) => page.screenshot({path: path.join(out, `${name}.png`)});
/** Compte toute insertion dans la zone des messages, même retirée aussitôt. */
const watchToasts = page => page.evaluate(() => {
  window.__toastAdds = 0;
  new MutationObserver(list => { for (const m of list) window.__toastAdds += m.addedNodes.length; })
    .observe(document.querySelector('[data-cdf="toasts"]'), {childList: true});
});
const toastAdds = page => page.evaluate(() => window.__toastAdds);
const benchLog = page => page.evaluate(() => window.__benchLog.slice());
const who = page => page.evaluate(() => document.querySelector('#cdf-root .who')?.innerText.replace(/\s+/g, ' ').trim() ?? null);
const sheetOpen = page => page.evaluate(() => document.querySelector('dialog.cdf-sheet').open);
const release = page => page.evaluate(() => window.__benchRelease());


const undoAdds = page => page.evaluate(() => {
  window.__undoAdds = 0;
  new MutationObserver(list => { for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1 && (n.matches('[data-cdf-undo]') || n.querySelector?.('[data-cdf-undo]'))) window.__undoAdds++; })
    .observe(document.querySelector('[data-cdf="toasts"]'), {childList: true, subtree: true});
});
const undoCount = page => page.locator('[data-cdf="toasts"] [data-cdf-undo]').count();
const calls = page => page.evaluate(() => window.__benchCalls.map(c => c.kind));
async function releaseFirst(page) {
  await page.locator('#cdf-feed button[data-cdf-depart]').first().click();
  await page.locator('[data-cdf="sheet-confirm"]').click();
  await page.waitForFunction(() => window.__benchResults.length > 0);
}


server.listen(0, '127.0.0.1', async () => {
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({headless: true, ...(process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {})});
  const MOBILE = {width: 390, height: 844};
  const center = loc => loc.evaluate(el => el.scrollIntoView({block: 'center'}));
  const departs = page => page.locator('#cdf-root button[data-cdf-depart]').count();

  for (const [vp, tag] of [[undefined, '1440'], [MOBILE, 'mobile390']]) {
    await check(`(${tag}) A incertain → B : B sans bandeau ni dette de A ; retour A : bandeau, aucun Constater, 1 seul appel`, async () => {
      const page = await open('refresh=late&delay=50&mode=verify', vp);
      await releaseFirst(page);
      const banner = page.locator('[data-cdf="resync-banner"]');
      assert.equal(await banner.count(), 1);
      await center(banner);
      await shot(page, `a-incertain-bandeau-${tag}`);
      await page.evaluate(() => { window.__bench.switchAccount(); window.__bench.view.update(); });
      assert.equal(await banner.count(), 0, 'aucune information de A chez B');
      assert.ok(await departs(page) > 0, 'B disponible');
      await page.evaluate(() => window.scrollTo(0, 0));
      await shot(page, `b-sans-dette-a-${tag}`);
      await page.evaluate(() => window.__bench.resync());        // preuve B
      await page.evaluate(() => window.__bench.switchBack());
      assert.equal(await banner.count(), 1, 'retour A : bandeau');
      assert.equal(await departs(page), 0, 'A refuse l’ancien état');
      await center(banner);
      await shot(page, `retour-a-bandeau-${tag}`);
      assert.deepEqual(await calls(page), ['quick']);
      assert.deepEqual(page.errors, []);
      await page.done();
    });

    await check(`(${tag}) réponse connue puis démontage/remontage (même fenêtre, projection périmée) : ligne toujours verrouillée`, async () => {
      const page = await open('refresh=late&delay=50', vp);
      await releaseFirst(page);
      const id = await page.evaluate(() => window.__benchCalls[0].reservationId);
      await page.evaluate(() => window.__bench.remount());
      assert.ok(await page.locator(`[data-cdf-settling="${id}"]`).count() >= 1, 'statut visible après remontage');
      assert.equal(await page.locator(`button[data-cdf-depart="${id}"]`).count(), 0);
      assert.equal(await page.evaluate(id => window.__bench.controller.open(id).code, id), 'settling');
      await center(page.locator(`[data-cdf-settling="${id}"]`).first());
      await shot(page, `remontage-ligne-verrouillee-${tag}`);
      assert.deepEqual(await calls(page), ['quick']);
      assert.deepEqual(page.errors, []);
      await page.done();
    });

    await check(`(${tag}) réponse connue, instantané transitoire sans la ligne puis ancienne ligne : verrou conservé, aucun 2e appel`, async () => {
      const page = await open('refresh=late&delay=50', vp);
      await releaseFirst(page);
      const id = await page.evaluate(() => window.__benchCalls[0].reservationId);
      await page.evaluate(id => window.__bench.hideRow(id), id);
      // Pendant la projection partielle, une évaluation de la ligne a lieu (fiche restée ouverte, recherche, raccourci).
      assert.equal(await page.evaluate(id => window.__bench.controller.open(id).code, id), 'settling');
      await page.evaluate(() => window.__bench.showRow());
      assert.ok(await page.locator(`[data-cdf-settling="${id}"]`).count() >= 1);
      assert.equal(await page.locator(`button[data-cdf-depart="${id}"]`).count(), 0, 'aucun Constater sur l’ancienne ligne');
      await center(page.locator(`[data-cdf-settling="${id}"]`).first());
      await shot(page, `transitoire-ancienne-ligne-verrouillee-${tag}`);
      // Seule la projection canonique exacte libère.
      await page.evaluate(() => window.__bench.applyRefresh());
      assert.equal(await page.locator(`[data-cdf-settling="${id}"]`).count(), 0);
      assert.deepEqual(await calls(page), ['quick']);
      assert.deepEqual(page.errors, []);
      await page.done();
    });
  }

  await browser.close(); server.close();
  console.log(results.join('\n'));
  console.log(`# pass ${results.length - failures}\n# fail ${failures}`);
  process.exitCode = failures ? 1 : 0;
});
