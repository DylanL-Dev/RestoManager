// LF-CDF-01 B2 — Poste de commande du POSTE SALARIÉ via la façade station (OFF), banc local
// (tests/fixtures/cdf-station-bench.html) : droits serveur réels (readServerRights), rangs ON/OFF,
// reprise, passage, départ canonique par la fiche station. Captures 1440 et mobile 390.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), http = require('node:http'), path = require('node:path');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '../..');
const out = process.env.BROWSER_ARTIFACTS || path.join(root, 'test-results/cdf-poste-commande-b2-station');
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
  await page.goto(`${base}/tests/fixtures/cdf-station-bench.html?${query}`);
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
  const departs = '#cdf-root button[data-action="employee-record"][data-key^="dep:"]';
  const records = '#cdf-root button[data-action="employee-record"][data-key^="rec:"]';
  const stationCalls = page => page.evaluate(() => window.__stationCalls.slice());
  const header = page => page.evaluate(() => document.querySelector('#cdf-root h1')?.innerText.replace(/\s+/g, ' ') ?? '');
  for (const [vp, tag] of [[undefined, '1440'], [MOBILE, 'mobile390']]) {
    await check(`(${tag}) rangs ON, rang attribué : « Mon rang », départ transmis à la fiche station (1 appel), aucune libération directe`, async () => {
      const page = await open('rank=assigned', vp);
      assert.match(await header(page), /Mon rang · Rang 1/);
      const first = page.locator(departs).first();
      const id = await first.getAttribute('data-value');
      await shot(page, `station-rang-attribue-${tag}`);
      await first.click();
      assert.deepEqual(await stationCalls(page), [['fiche', id]]);
      assert.equal(await page.locator('dialog.cdf-sheet[open]').count(), 0, 'aucune confirmation CDF : fiche station');
      assert.equal(await page.locator('#cdf-root [data-cdf-undo]').count(), 0, 'aucune annulation PIN');
      assert.deepEqual(page.errors, []);
      await page.done();
    });
    await check(`(${tag}) renfort actif : même périmètre serveur (rang du renfort) ; expiration ⇒ plus aucune action`, async () => {
      const page = await open('rank=reinforcement', vp);
      assert.match(await header(page), /Rang 3 · renfort/);
      assert.ok(await page.locator(departs).count() > 0);
      await page.evaluate(() => window.__station.setRank('none'));
      assert.equal(await page.locator(departs).count(), 0);
      assert.equal(await page.locator(records).count(), 0);
      assert.deepEqual(await stationCalls(page), []);
      await page.done();
    });
    await check(`(${tag}) rangs OFF avec work_without_rank : « Tout le service » ; reprise de son accompagnement transmise`, async () => {
      const page = await open('rank=off', vp);
      assert.match(await header(page), /Tout le service/);
      const own = page.locator('#cdf-root button[data-action="employee-record"][data-value="res-ch318"]').first();
      assert.equal(await own.count(), 1, 'reprise visible');
      await own.scrollIntoViewIfNeeded();
      await shot(page, `station-rangs-off-tout-le-service-${tag}`);
      await own.click();
      assert.deepEqual(await stationCalls(page), [['fiche', 'res-ch318']]);
      await page.done();
    });
    for (const [rank, label] of [['none', 'sans-rang'], ['off-nogrant', 'rangs-off-sans-accord'], ['legacy', 'ancien-contrat']]) {
      await check(`(${tag}) ${label} : consultation seule, aucun geste transmis`, async () => {
        const page = await open(`rank=${rank}`, vp);
        assert.equal(await page.locator(departs).count(), 0);
        assert.equal(await page.locator(records).count(), 0);
        assert.equal(await page.locator('#cdf-root button[data-action="passage"]:not([disabled]):visible').count(), 0);
        if (rank === 'none') await shot(page, `station-sans-rang-consultation-${tag}`);
        assert.deepEqual(await stationCalls(page), []);
        assert.deepEqual(page.errors, []);
        await page.done();
      });
    }
    await check(`(${tag}) droit retiré entre l’affichage et le clic : rien n’est transmis`, async () => {
      const page = await open('rank=assigned', vp);
      await page.evaluate(() => window.__station.revoke('release'));
      await page.locator(departs).first().click();
      assert.deepEqual(await stationCalls(page), []);
      await page.done();
    });
    await check(`(${tag}) passage : règle station (walkinExterior) ⇒ formulaire de la station`, async () => {
      const page = await open('rank=assigned&walkin=1', vp);
      const b = page.locator('#cdf-root button[data-action="passage"]:not([disabled]):visible').first();
      assert.equal(await b.count(), 1);
      await b.click();
      assert.deepEqual(await stationCalls(page), [['passage']]);
      const page2 = await open('rank=assigned', vp);
      assert.equal(await page2.locator('#cdf-root button[data-action="passage"]:not([disabled]):visible').count(), 0, 'sans walkinExterior');
      await page.done(); await page2.done();
    });
    await check(`(${tag}) instantané périmé : aucun geste ; drapeau absent : OFF, Coup de feu existant conservé`, async () => {
      const page = await open('rank=assigned', vp);
      await page.evaluate(() => window.__station.setFresh(false));
      const n = await page.locator(departs).count();
      if (n) await page.locator(departs).first().click();
      assert.deepEqual(await stationCalls(page), []);
      const off = await open('rank=assigned&flag=0', vp);
      assert.equal(await off.locator('[data-cdf-off]').count(), 1);
      if (tag === '1440') await shot(off, 'station-off-1440');
      await page.done(); await off.done();
    });
  }
  await browser.close(); server.close();
  console.log(results.join('\n'));
  console.log(`# pass ${results.length - failures}\n# fail ${failures}`);
  process.exitCode = failures ? 1 : 0;
});
