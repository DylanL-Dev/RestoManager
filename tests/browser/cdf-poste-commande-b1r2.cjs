// LF-CDF-01 B1R2 — relecture B1R1 (Emma, Oscar), banc local à données fictives.
// (4) écriture connue avant projection : la ligne affiche « Départ enregistré — actualisation du plan… »,
//     aucun second « Constater » ; (1) résultat incertain : bandeau persistant, indépendant des messages,
//     tant qu'aucune preuve explicite de resynchronisation (doublure du contrat B3) n'est fournie.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), http = require('node:http'), path = require('node:path');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '../..');
const out = process.env.BROWSER_ARTIFACTS || path.join(root, 'test-results/cdf-poste-commande-b1r2');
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

  await check('réponse connue avant projection : ligne « Départ enregistré — actualisation du plan… », aucun 2e Constater, 1 seul appel', async () => {
    const page = await open('refresh=late&delay=50');
    await releaseFirst(page);
    const id = await page.evaluate(() => window.__benchCalls[0].reservationId);
    const toastText = await page.locator('[data-cdf="toasts"] .toast').first().innerText();
    assert.match(toastText, /départ enregistré — actualisation du plan/i);
    assert.ok(await page.locator(`#cdf-feed [data-cdf-settling="${id}"]`).count() >= 1, 'statut de ligne visible');
    assert.equal(await page.locator(`button[data-cdf-depart="${id}"]`).count(), 0, 'aucun Constater pour cette ligne (fil et côté)');
    assert.equal(await page.evaluate(id => window.__bench.controller.open(id).code, id), 'settling');
    await shot(page, 'depart-enregistre-actualisation-1440');
    assert.deepEqual(await calls(page), ['quick']);
    // Projection exacte : la ligne quitte les installés, le verrou disparaît.
    await page.evaluate(() => window.__bench.applyRefresh());
    assert.equal(await page.locator(`[data-cdf-settling="${id}"]`).count(), 0);
    assert.deepEqual(page.errors, []);
    await page.done();
  });

  await check('résultat incertain : bandeau persistant aria-live, conservé après fermeture du message, horodatage seul sans effet', async () => {
    const page = await open('refresh=late&delay=50&mode=verify');
    await releaseFirst(page);
    const banner = page.locator('[data-cdf="resync-banner"]');
    assert.equal(await banner.count(), 1);
    assert.equal(await banner.getAttribute('aria-live'), 'polite');
    assert.match(await banner.innerText(), /Résultat à vérifier — en attente de synchronisation/);
    await page.locator('[data-cdf="toasts"] [data-cdf-dismiss]').first().click();
    assert.equal(await page.locator('[data-cdf="toasts"] .toast').count(), 0, 'message fermé');
    assert.equal(await banner.count(), 1, 'explication toujours présente');
    await shot(page, 'incertain-lignes-message-ferme-1440');
    await banner.scrollIntoViewIfNeeded();
    await shot(page, 'incertain-bandeau-message-ferme-1440');
    await page.evaluate(() => window.__bench.touch()); // nouvel horodatage, sans preuve
    assert.equal(await page.locator('[data-cdf="resync-banner"]').count(), 1);
    assert.equal(await page.locator('#cdf-feed button[data-cdf-depart]').count(), 0);
    await page.evaluate(() => window.__bench.resync()); // preuve explicite (doublure B3)
    assert.equal(await page.locator('[data-cdf="resync-banner"]').count(), 0);
    assert.ok(await page.locator('#cdf-feed button[data-cdf-depart]').count() > 0);
    assert.deepEqual(await calls(page), ['quick'], 'aucune réémission automatique');
    await page.done();
  });

  await check('incertain puis changement de compte (B1R3) : B sans dette ni bandeau de A ; retour A : bandeau et refus conservés, preuve B sans effet', async () => {
    const page = await open('refresh=late&delay=50&mode=verify');
    await releaseFirst(page);
    const id = await page.evaluate(() => window.__benchCalls[0].reservationId);
    assert.equal(await page.locator('[data-cdf="resync-banner"]').count(), 1);
    await page.evaluate(() => { window.__bench.switchAccount(); window.__bench.view.update(); });
    // B1R3 : attente d'identité adaptée — B n'hérite ni du bandeau ni du verrou de A.
    assert.equal(await page.locator('[data-cdf="resync-banner"]').count(), 0, 'aucune information de A chez B');
    assert.ok(await page.locator('#cdf-feed button[data-cdf-depart]').count() > 0, 'B disponible sans dette A');
    await page.evaluate(() => window.__bench.resync()); // preuve émise pour B
    await page.evaluate(() => window.__bench.switchBack());
    assert.equal(await page.locator('[data-cdf="resync-banner"]').count(), 1, 'retour A : explication rétablie');
    assert.equal(await page.locator('#cdf-feed button[data-cdf-depart]').count(), 0, 'A refuse l’ancien état');
    assert.equal(await page.evaluate(id => window.__bench.controller.open(id).code, id), 'resync');
    assert.deepEqual(await calls(page), ['quick'], 'un seul appel, aucune réémission');
    await page.done();
  });

  await browser.close(); server.close();
  console.log(results.join('\n'));
  console.log(`# pass ${results.length - failures}\n# fail ${failures}`);
  process.exitCode = failures ? 1 : 0;
});
