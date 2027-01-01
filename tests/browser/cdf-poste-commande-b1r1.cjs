'use strict';
// LF-CDF-01 B1R1 — relecture B1 (Emma, Oscar), banc local à données fictives.
// refresh=late : la doublure RÉPOND avec la version AVANT le rafraîchissement de l'instantané,
// comme le vrai RestoCommitSharedQuickRelease (rafraîchissement asynchrone après COMMIT).
// (4) « Annuler » apparaît seulement quand la projection exacte est validée, dans la fenêtre
//     d'origine ; jamais à 7 s+, ni sur version différente, ni après changement de compte.
// (2) après un résultat incertain : aucune nouvelle libération avant une vraie resynchronisation.
const assert = require('node:assert/strict'), fs = require('node:fs'), http = require('node:http'), path = require('node:path');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '../..');
const out = process.env.BROWSER_ARTIFACTS || path.join(root, 'test-results/cdf-poste-commande-b1r1');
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

  await check('réponse avant rafraîchissement : message sans Annuler ; projection exacte +1 s ⇒ Annuler apparaît et fonctionne', async () => {
    const page = await open('refresh=late&delay=50');
    await undoAdds(page);
    await releaseFirst(page);
    const r = await page.evaluate(() => window.__benchResults[0]);
    assert.equal(r.ok, true); assert.ok(r.receipt, 'reçu serveur présent');
    assert.equal(await page.locator('[data-cdf="toasts"] .toast').count(), 1);
    assert.equal(await undoCount(page), 0, 'pas d’Annuler tant que la projection n’est pas validée');
    await shot(page, 'annuler-avant-projection-1440');
    await page.waitForTimeout(1000);
    await page.evaluate(() => window.__bench.applyRefresh());
    assert.equal(await undoCount(page), 1, 'Annuler ajouté après la projection exacte');
    await shot(page, 'annuler-apres-projection-1440');
    await page.locator('[data-cdf="toasts"] [data-cdf-undo]').click();
    await page.waitForFunction(() => window.__benchCalls.some(c => c.kind === 'undo'));
    assert.deepEqual(await calls(page), ['quick', 'undo']);
    assert.deepEqual(page.errors, []);
    await page.done();
  });

  await check('projection arrivée après 7 s : Annuler n’apparaît jamais (aucune insertion)', async () => {
    const page = await open('refresh=late&delay=50');
    await undoAdds(page);
    await releaseFirst(page);
    await page.waitForTimeout(7200);
    await page.evaluate(() => window.__bench.applyRefresh());
    assert.equal(await page.evaluate(() => window.__undoAdds), 0);
    assert.equal(await undoCount(page), 0);
    await page.done();
  });

  await check('projection avec une autre version : Annuler n’apparaît pas', async () => {
    const page = await open('refresh=late&delay=50');
    await undoAdds(page);
    await releaseFirst(page);
    await page.evaluate(() => window.__bench.applyRefresh({editVersion: 'ver-autre'}));
    assert.equal(await page.evaluate(() => window.__undoAdds), 0);
    await page.done();
  });

  await check('changement de compte avant la projection : aucun Annuler ni message de A', async () => {
    const page = await open('refresh=late&delay=50');
    await undoAdds(page);
    await releaseFirst(page);
    await page.evaluate(() => { window.__bench.switchAccount(); window.__bench.applyRefresh(); });
    assert.equal(await page.evaluate(() => window.__undoAdds), 0);
    assert.equal(await page.locator('[data-cdf="toasts"] .toast').count(), 0, 'messages de A purgés');
    await page.done();
  });

  await check('annulation déjà visible puis instantané non frais : Annuler retiré', async () => {
    const page = await open('refresh=late&delay=50');
    await releaseFirst(page);
    await page.evaluate(() => window.__bench.applyRefresh());
    assert.equal(await undoCount(page), 1);
    await page.evaluate(() => { window.__bench.snap = {...window.__bench.snap, fresh: false}; });
    assert.equal(await undoCount(page), 0);
    await page.done();
  });

  await check('résultat incertain (transport) : aucune 2e libération avant resynchronisation ; après preuve, nouveau geste seulement', async () => {
    const page = await open('refresh=late&delay=50&mode=verify');
    await releaseFirst(page);
    assert.equal((await page.evaluate(() => window.__benchResults[0])).code, 'verify');
    assert.equal(await page.locator('[data-cdf="toasts"] .toast[data-tone="verify"]').count(), 1);
    // Même projection : l'action de départ n'est plus proposée (contrôleur : resync).
    const departs = await page.locator('#cdf-feed button[data-cdf-depart]:not([disabled])').count();
    assert.equal(departs, 0, 'aucun départ proposé avant resynchronisation');
    assert.equal(await page.evaluate(() => window.__bench.controller.availability(window.__bench.snap.reservations.find(r => r.status === 'seated').id).reason), 'resync');
    await page.waitForTimeout(200);
    assert.deepEqual(await calls(page), ['quick'], 'aucune réémission');
    await shot(page, 'incertain-resync-1440');
    // Preuve réelle : synchronisation fraîche. Rien n'est renvoyé automatiquement.
    await page.evaluate(() => window.__bench.resync());
    await page.waitForTimeout(200);
    assert.deepEqual(await calls(page), ['quick'], 'pas de réémission automatique après la preuve');
    assert.ok(await page.locator('#cdf-feed button[data-cdf-depart]:not([disabled])').count() > 0, 'départ de nouveau proposé après la preuve');
    await releaseFirst(page);
    await page.waitForFunction(() => window.__benchCalls.length === 2);
    assert.deepEqual(await calls(page), ['quick', 'quick'], 'nouveau geste explicite');
    await page.done();
  });

  await browser.close(); server.close();
  console.log(results.join('\n'));
  console.log(`# pass ${results.length - failures}\n# fail ${failures}`);
  process.exitCode = failures ? 1 : 0;
});
