// LF-CDF-01 B2 — verrou résiduel de la façade (Victor/Oscar) : réponse A suspendue, démontage/remontage
// dans la même fenêtre sur l'ancienne version ⇒ aucun 2e envoi ; le retour de A n'affiche rien sur le
// nouveau montage. Banc local à données fictives. Captures 1440 et mobile 390.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), http = require('node:http'), path = require('node:path');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '../..');
const out = process.env.BROWSER_ARTIFACTS || path.join(root, 'test-results/cdf-poste-commande-b2-vol');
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
  for (const [vp, tag] of [[undefined, '1440'], [MOBILE, 'mobile390']]) {
    for (const outcome of ['ack', 'refus', 'inconnu']) {
      await check(`(${tag}) réponse A suspendue → remontage → ${outcome} : 0 second envoi, rien affiché par A sur le nouveau montage`, async () => {
        const page = await open(`hold=1${outcome === 'inconnu' ? '&mode=verify&refresh=late' : outcome === 'refus' ? '&mode=fail&failcode=40001' : ''}`, vp);
        await page.locator('#cdf-feed button[data-cdf-depart]').first().click();
        await page.locator('[data-cdf="sheet-confirm"]').click();
        await page.waitForFunction(() => window.__benchCalls.length === 1);
        const id = await page.evaluate(() => window.__benchCalls[0].reservationId);
        await page.evaluate(() => window.__bench.remount());
        assert.equal(await page.locator(`button[data-cdf-depart="${id}"]`).count(), 0, 'aucun Constater pendant le vol');
        // B2R1 : aucun ACK ⇒ « Départ en cours… » (et non « enregistré »).
        assert.ok(await page.locator(`[data-cdf-inflight="${id}"]`).count() >= 1, 'statut visible sur le nouveau montage');
        assert.equal(await page.locator(`[data-cdf-settling="${id}"]`).count(), 0, 'jamais « enregistré » sans ACK');
        assert.equal(await page.evaluate(id => window.__bench.controller.open(id).code, id), 'inflight');
        if (outcome === 'ack') { await center(page.locator(`[data-cdf-inflight="${id}"]`).first()); await shot(page, `vol-remontage-ligne-verrouillee-${tag}`); }
        await page.evaluate(() => window.__bench.resync());          // preuve pendant le vol : sans effet
        assert.equal(await page.evaluate(id => window.__bench.controller.open(id).code, id), 'inflight');
        await page.evaluate(() => window.__benchRelease());
        await page.waitForFunction(() => window.__benchResults.length === 1);
        await page.evaluate(() => window.__bench.view.update());
        assert.equal(await page.locator('[data-cdf="toasts"] .toast').count(), 0, 'le retour de A n’affiche rien ici');
        const after = await page.evaluate(id => window.__bench.controller.open(id).code ?? 'opened', id);
        if (outcome === 'refus') assert.equal(after, 'opened', 'refus sûr : seul le verrou exact est levé');
        else assert.notEqual(after, 'opened', 'ack ou inconnu : verrou conservé');
        assert.deepEqual(await calls(page), ['quick']);
        assert.deepEqual(page.errors, []);
        await page.done();
      });
    }
  }
  await browser.close(); server.close();
  console.log(results.join('\n'));
  console.log(`# pass ${results.length - failures}\n# fail ${failures}`);
  process.exitCode = failures ? 1 : 0;
});
