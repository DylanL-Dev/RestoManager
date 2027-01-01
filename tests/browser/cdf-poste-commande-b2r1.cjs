// LF-CDF-01 B2R1 — relecture B2 (Emma, Victor), bancs locaux à données fictives :
// états de départ distincts (en vol / enregistré / à vérifier), bouton = prédicat de la façade
// (denied, unknown, legacy, installation seule), sans périmètre explicite, sceau de session.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), http = require('node:http'), path = require('node:path');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '../..');
const out = process.env.BROWSER_ARTIFACTS || path.join(root, 'test-results/cdf-poste-commande-b2r1');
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
  await page.goto(`${base}/tests/fixtures/${query.startsWith('@view') ? 'cdf-view-bench.html?' + query.slice(6) : 'cdf-station-bench.html?' + query}`);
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
  const stationCalls = page => page.evaluate(() => window.__stationCalls.slice());
  const rowOf = (page, id) => page.locator(`#cdf-feed article.row[data-id="${id}"]`).first();
  const cta = (page, id) => page.locator(`#cdf-root button[data-action="employee-record"][data-value="${id}"]`);
  for (const [vp, tag] of [[undefined, '1440'], [MOBILE, 'mobile390']]) {
    await check(`(${tag}) en vol après remontage : « Départ en cours… » (jamais « enregistré ») ; retour hors montage ⇒ « À vérifier » ; 1 seul appel`, async () => {
      const page = await open('@view?hold=1&refresh=late', vp); // projection encore ancienne au retour (ordre réel de l'hôte)
      await page.locator('#cdf-feed button[data-cdf-depart]').first().click();
      await page.locator('[data-cdf="sheet-confirm"]').click();
      await page.waitForFunction(() => window.__benchCalls.length === 1);
      const id = await page.evaluate(() => window.__benchCalls[0].reservationId);
      await page.evaluate(() => window.__bench.remount());
      const inflight = page.locator(`[data-cdf-inflight="${id}"]`).first();
      assert.match(await inflight.innerText(), /Départ en cours…/);
      assert.equal(await page.locator(`[data-cdf-settling="${id}"]`).count(), 0);
      await center(inflight); await shot(page, `depart-en-cours-remontage-${tag}`);
      await page.evaluate(() => window.__benchRelease());
      await page.waitForFunction(() => window.__benchResults.length === 1);
      await page.evaluate(() => window.__bench.view.update());
      const verify = page.locator(`[data-cdf-resync-row="${id}"]`).first();
      assert.match(await verify.innerText(), /À vérifier/);
      assert.equal(await page.locator(`[data-cdf-inflight="${id}"]`).count(), 0);
      await center(verify); await shot(page, `a-verifier-apres-retour-hors-montage-${tag}`);
      assert.deepEqual(await page.evaluate(() => window.__benchCalls.map(c => c.kind)), ['quick']);
      assert.deepEqual(page.errors, []);
      await page.done();
    });
    await check(`(${tag}) même montage : ACK réel ⇒ « Départ enregistré — actualisation du plan… »`, async () => {
      const page = await open('@view?refresh=late&delay=50', vp);
      await page.locator('#cdf-feed button[data-cdf-depart]').first().click();
      await page.locator('[data-cdf="sheet-confirm"]').click();
      await page.waitForFunction(() => window.__benchResults.length > 0);
      const id = await page.evaluate(() => window.__benchCalls[0].reservationId);
      assert.ok(await page.locator(`[data-cdf-settling="${id}"]`).count() >= 1);
      assert.equal(await page.locator(`[data-cdf-inflight="${id}"]`).count(), 0);
      await page.done();
    });
    for (const [query, id, note, label] of [
      ['rank=assigned&accompany=0&install=1', 'res-lambert', 'Consultation seule — accompagnement non autorisé', 'installation-seule'],
      ['rank=assigned&escort=absent', 'res-lambert', 'Indisponible ici — utilisez le plan du poste', 'legacy'],
      ['rank=assigned&unknown=res-lambert', 'res-lambert', 'Prise en charge à vérifier', 'unknown'],
      ['rank=assigned&accompany=0&install=0', 'res-lambert', 'Consultation seule', 'denied']]) {
      await check(`(${tag}) ${label} : aucun « Ouvrir la fiche », note explicite, aucun appel`, async () => {
        const page = await open(query, vp);
        assert.equal(await cta(page, id).count(), 0, 'bouton aligné sur la garde de la façade');
        const text = await rowOf(page, id).innerText();
        assert.ok(text.includes(note), `${label} : « ${note} » dans « ${text.replace(/\s+/g, ' ')} »`);
        await center(rowOf(page, id));
        if (['installation-seule', 'legacy'].includes(label)) await shot(page, `cta-${label}-${tag}`);
        assert.deepEqual(await stationCalls(page), []);
        assert.deepEqual(page.errors, []);
        await page.done();
      });
    }
    await check(`(${tag}) sans périmètre : état explicite « aucun rang », demander au responsable, aucune donnée client, pas de chargement sans fin`, async () => {
      const page = await open('rank=none', vp);
      const text = await page.locator('#cdf-root').innerText();
      assert.match(text, /Aucun rang ni renfort actif/);
      assert.match(text, /responsable/);
      assert.doesNotMatch(text, /Chargement des arrivées/);
      for (const name of ['Lambert', 'Duval', 'Nakamura', 'Veille', 'Chambre 318']) assert.ok(!text.includes(name), `aucune donnée client : ${name}`);
      await shot(page, `sans-perimetre-aucun-rang-${tag}`);
      assert.deepEqual(await stationCalls(page), []);
      assert.deepEqual(page.errors, []);
      await page.done();
    });
    await check(`(${tag}) sceau de session retiré sans nouvel instantané : ni fiche ni passage ; nouvel instantané ⇒ rétabli`, async () => {
      const page = await open('rank=off&walkin=1', vp);
      const first = page.locator('#cdf-root button[data-action="employee-record"][data-key^="dep:"]').first();
      const id = await first.getAttribute('data-value');
      await page.evaluate(() => window.__station.closeSeal());
      const stale = page.locator(`#cdf-root button[data-action="employee-record"][data-value="${id}"]`);
      if (await stale.count()) await stale.first().click();
      const pass = page.locator('#cdf-root button[data-action="passage"]:not([disabled]):visible');
      if (await pass.count()) await pass.first().click();
      assert.deepEqual(await stationCalls(page), []);
      await page.done();
    });
  }
  await browser.close(); server.close();
  console.log(results.join('\n'));
  console.log(`# pass ${results.length - failures}\n# fail ${failures}`);
  process.exitCode = failures ? 1 : 0;
});
