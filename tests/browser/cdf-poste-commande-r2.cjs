'use strict';
// LF-CDF-01 A2R2 — relecture A2R1 (Victor/Oscar/Emma), banc local à données fictives.
// (1) contexte affiché ≠ contexte courant (changement silencieux, sans update) : aucune action
//     transmise, aucun message même transitoire, purge puis affichage du nouveau contexte ;
//     confirmation et annulation en attente idem ; nouvelle confirmation B intacte ; changement
//     de droits du même compte ; mode sans rang autorisé.
// (2) recherche « Veille » (installé depuis la veille).  (3) installation datée.
const assert = require('node:assert/strict'), fs = require('node:fs'), http = require('node:http'), path = require('node:path');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '../..');
const out = process.env.BROWSER_ARTIFACTS || path.join(root, 'test-results/cdf-poste-commande-r2');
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

server.listen(0, '127.0.0.1', async () => {
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({headless: true, ...(process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {})});

  // ---------- (1) Contexte affiché vs contexte courant ----------
  for (const [label, sel] of [
    ['Passage', '[data-cdf="side"] [data-action="passage"]'],
    ['table (inspect-table, même numéro)', '[data-cdf="side"] [data-action="inspect-table"]'],
    ['fiche (select)', '#cdf-feed [data-action="select"][data-value="res-lambert"]']]) {
    await check(`changement de compte silencieux A→B puis clic ${label} : non transmis, aucun message, B affiché`, async () => {
      const page = await open();
      const withQuery = !sel.includes('inspect-table'); // la recherche filtre les tables libres
      if (withQuery) await page.locator('[data-cdf="q"]').fill('a');
      await watchToasts(page);
      const value = await page.locator(sel).first().getAttribute('data-value');
      await page.evaluate(() => window.__bench.switchAccount());
      await page.locator(sel).first().click();
      assert.deepEqual(await benchLog(page), [], 'rien n’atteint le gestionnaire délégué');
      assert.equal(await toastAdds(page), 0, 'aucun message, même transitoire');
      assert.equal(await who(page), null, 'identité de A retirée');
      if (withQuery) assert.equal(await page.locator('[data-cdf="q"]').inputValue(), '', 'recherche de A purgée');
      // Écran B actif : le même bouton est de nouveau transmis normalement.
      await page.locator(sel.replace(/\[data-value="[^"]+"\]/, '') + (value ? `[data-value="${value}"]` : '')).first().click();
      assert.equal((await benchLog(page)).length, 1, 'B : action transmise après actualisation');
      assert.deepEqual(page.errors, []);
      await page.done();
    });
  }

  await check('salarié : changement de périmètre silencieux puis fiche : non transmis, aucun message', async () => {
    const page = await open('role=employee');
    await watchToasts(page);
    await page.evaluate(() => window.__bench.switchAccount());
    await page.locator('#cdf-feed [data-action="employee-record"]').first().click();
    assert.deepEqual(await benchLog(page), []);
    assert.equal(await toastAdds(page), 0);
    await page.done();
  });

  await check('même compte, droits modifiés (silencieux) : non transmis, aucun message, identité conservée', async () => {
    const page = await open('role=employee');
    await watchToasts(page);
    await page.evaluate(() => window.__bench.setRights({accompany: false, install: false}));
    await page.locator('#cdf-feed [data-action="employee-record"]').first().click();
    assert.deepEqual(await benchLog(page), []);
    assert.equal(await toastAdds(page), 0);
    assert.match(await who(page), /Jules B\./, 'même personne : identité gardée');
    assert.equal(await page.locator('#cdf-feed .row[data-c="arrived"] [data-action="employee-record"]').count(), 0, 'B affiché sans l’action retirée');
    await page.done();
  });

  await check('mode sans rang (defaultScope « all », rank null) : action autorisée et transmise', async () => {
    const page = await open('role=employee');
    assert.equal(await page.evaluate(() => [window.__bench.snap.employeeRights.rankId, window.__bench.snap.employeeRights.defaultScope].join('|')), '|all');
    await page.locator('#cdf-feed .row[data-c="arrived"] [data-action="employee-record"]').first().click();
    assert.match((await benchLog(page))[0] ?? '', /employee-record/);
    await page.done();
  });

  await check('confirmation en attente, lecture passée à B sans update : aucun message, fermeture propre, B affiché', async () => {
    const page = await open('hold=1&noupdate=1');
    await page.locator('#cdf-feed button[data-cdf-depart]').first().click();
    await page.locator('[data-cdf="sheet-confirm"]').click();
    await page.waitForFunction(() => window.__benchCalls.length === 1);
    await watchToasts(page);
    await page.evaluate(() => window.__bench.switchAccount());
    await release(page); await page.waitForTimeout(250);
    assert.equal(await toastAdds(page), 0, 'aucun message de A, même transitoire');
    assert.equal(await sheetOpen(page), false);
    assert.equal(await who(page), null);
    assert.equal(await page.evaluate(() => window.__benchResults[0].code), 'verify');
    assert.deepEqual(page.errors, []);
    await page.done();
  });

  await check('annulation en attente, lecture passée à B sans update : aucun message, messages de A retirés', async () => {
    const page = await open('hold=1&noupdate=1');
    await page.locator('#cdf-feed button[data-cdf-depart]').first().click();
    await page.locator('[data-cdf="sheet-confirm"]').click();
    await page.waitForFunction(() => window.__benchCalls.length === 1);
    await release(page);
    await page.waitForSelector('.toast [data-cdf-undo]');
    await page.locator('.toast [data-cdf-undo]').click();
    await page.waitForFunction(() => window.__benchCalls.length === 2);
    await watchToasts(page);
    await page.evaluate(() => window.__bench.switchAccount());
    await release(page); await page.waitForTimeout(250);
    assert.equal(await toastAdds(page), 0);
    assert.equal(await page.locator('.toast').count(), 0, 'reçu de A retiré');
    assert.equal(await who(page), null);
    await page.done();
  });

  await check('A en attente, B actualisé puis nouvelle confirmation B : B intacte, aucun message de A', async () => {
    const page = await open('hold=1');
    await page.locator('#cdf-feed button[data-cdf-depart]').first().click();
    await page.locator('[data-cdf="sheet-confirm"]').click();
    await page.waitForFunction(() => window.__benchCalls.length === 1);
    await page.evaluate(() => { window.__bench.switchAccount(); window.__bench.view.update(); });
    await page.locator('#cdf-feed button[data-cdf-depart]').nth(1).click();
    await page.waitForSelector('dialog.cdf-sheet[open]');
    const title = await page.locator('#cdf-sh-title').innerText();
    await watchToasts(page);
    await release(page); await page.waitForTimeout(250);
    assert.equal(await sheetOpen(page), true);
    assert.equal(await page.locator('#cdf-sh-title').innerText(), title);
    // Révision changée par la réponse de A : B peut devenir « à revérifier » (règle A2), mais
    // elle n'est ni fermée ni remplacée par un message de A.
    assert.equal(await toastAdds(page), 0);
    await page.done();
  });

  // ---------- (2) Recherche des installés ----------
  await check('recherche « Veille » et « Veille T14 » : client installé depuis la veille trouvé (fil et à vérifier)', async () => {
    const page = await open();
    for (const q of ['Veille', 'Veille T14']) {
      await page.locator('[data-cdf="q"]').fill(q);
      assert.equal(await page.locator('#cdf-feed .row[data-id="res-yesterday"]').count(), 1, q);
      assert.match(await page.locator('[data-cdf="side"] .card').first().innerText(), /Table 14/);
    }
    await shot(page, 'recherche-veille-1440');
    await page.done();
  });

  // ---------- (3) Installation datée ----------
  await check('installation la veille : « Installé le 30 déc. à 23:20 » en liste, compact et confirmation ; même jour « Installé à »', async () => {
    const page = await open();
    const row = page.locator('#cdf-feed .row[data-id="res-yesterday"]');
    assert.match(await row.locator('.time').innerText(), /23:20[\s\S]*installé le 30 déc\./);
    assert.match(await row.getAttribute('aria-label'), /Installé le 30 déc\. à 23:20/);
    const same = page.locator('#cdf-feed .row[data-c="seated"]').first();
    assert.match(await same.getAttribute('aria-label'), /Installé à \d\d:\d\d/);
    assert.doesNotMatch(await same.locator('.time').innerText(), /installé le/);
    await row.locator('button[data-cdf-depart]').click();
    assert.match(await page.locator('dialog.cdf-sheet').innerText(), /installé le 30 déc\. à 23:20/);
    await shot(page, 'depart-veille-date-1440');
    await page.keyboard.press('Escape');
    await page.locator('[data-cdf-view="compact"]').click();
    assert.match(await page.locator('table.ctable tr:has-text("Veille")').innerText(), /installé le 30 déc\./);
    await page.locator('table.ctable tr:has-text("Veille")').scrollIntoViewIfNeeded();
    await shot(page, 'compact-veille-date-1440');
    await page.done();
  });

  await check('heure d’installation absente : aucune heure inventée (ni liste, ni confirmation)', async () => {
    const page = await open();
    const id = await page.evaluate(() => {
      const b = window.__bench, r = b.snap.reservations.find(x => x.status === 'seated' && x.id !== 'res-yesterday');
      b.snap = {...b.snap, reservations: b.snap.reservations.map(x => x.id === r.id ? {...x, seatedAt: null} : x)};
      return r.id;
    });
    const row = page.locator(`#cdf-feed .row[data-id="${id}"]`);
    const text = await row.innerText(), label = await row.getAttribute('aria-label');
    assert.doesNotMatch(text, /installé à|installé le|^installé$/m);
    assert.match(label, /heure d’installation inconnue/);
    await row.locator('button[data-cdf-depart]').click();
    assert.doesNotMatch(await page.locator('dialog.cdf-sheet .sh-h').innerText(), /installé/);
    await page.done();
  });

  await browser.close(); server.close();
  console.log(results.join('\n'));
  console.log(`# pass ${results.length - failures}\n# fail ${failures}`);
  process.exitCode = failures ? 1 : 0;
});
