// LF-CDF-01 B2R2 — contrat strict de preuve appliquée, banc station local (données fictives) :
// aucun client/chambre/table/identité dès sceau absent ou différent, ou périmètre absent ; hors ligne ≠
// révocation ; remontage sans rebinding ; horodatage régressif ; A→B périmé ; contraste AA.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), http = require('node:http'), path = require('node:path');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '../..');
const out = process.env.BROWSER_ARTIFACTS || path.join(root, 'test-results/cdf-poste-commande-b2r2');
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
  const calls = page => page.evaluate(() => window.__stationCalls.slice());
  const FICTIF = ['Lambert', 'Duval', 'Nakamura', 'Veille', 'Chambre 318', 'Ch. 214', 'Table 3', 'Jules', 'JB', 'Mon rang', 'Tout le service', 'Hors service', 'couv.', 'Salle principale'];
  /** Rien du service n'est visible, la notice est présente, aucun bouton d'action. */
  async function assertBlind(page, reason, title) {
    const root = page.locator('#cdf-root');
    const text = await root.innerText();
    for (const w of FICTIF) assert.ok(!text.includes(w), `aucune donnée visible : « ${w} »`);
    assert.equal(await page.locator(`[data-cdf-locked="${reason}"]`).count(), 1);
    assert.match(text, new RegExp(title));
    assert.equal(await page.locator('#cdf-root [data-action], #cdf-root [data-cdf-depart], #cdf-root .kpi, #cdf-root article.row').count(), 0);
    const attrs = await page.evaluate(() => [...document.querySelectorAll('#cdf-root [data-value], #cdf-root [data-id]')].length);
    assert.equal(attrs, 0, 'aucun identifiant dans le DOM');
  }
  /** Contraste WCAG du texte visible (≥ 4,5:1) sur son fond opaque. */
  const contrast = (page, sel) => page.evaluate(sel => {
    const rgb = c => (c.match(/[\d.]+/g) || []).map(Number);
    const lum = ([r, g, b]) => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }; return .2126 * f(r) + .7152 * f(g) + .0722 * f(b); };
    const bgOf = el => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c.length >= 3 && (c[3] ?? 1) > .9) return c; } return [255, 255, 255]; };
    return [...document.querySelectorAll(sel)].filter(e => e.offsetParent && e.textContent.trim()).map(e => {
      const a = lum(rgb(getComputedStyle(e).color)), b = lum(bgOf(e));
      return {t: e.textContent.trim().slice(0, 30), r: Math.round(((Math.max(a, b) + .05) / (Math.min(a, b) + .05)) * 100) / 100};
    });
  }, sel);
  for (const [vp, tag] of [[undefined, '1440'], [MOBILE, 'mobile390']]) {
    await check(`(${tag}) probe Emma : 4+ lignes, sceau retiré ⇒ « Session fermée », AUCUNE donnée ni identité, 0 appel ; retour ⇒ seulement après nouvel instantané`, async () => {
      const page = await open('rank=off&walkin=1', vp);
      assert.ok(await page.locator('#cdf-feed article.row').count() >= 4);
      await page.evaluate(() => window.__station.closeSeal());
      await assertBlind(page, 'session', 'Session fermée');
      await shot(page, `verrou-session-fermee-${tag}`);
      await page.evaluate(() => window.__station.restoreSeal());
      await assertBlind(page, 'sync', 'Actualisation nécessaire');
      await page.evaluate(() => window.__station.snapshot());
      assert.ok(await page.locator('#cdf-feed article.row').count() >= 4, 'nouvel instantané appliqué : rétabli');
      assert.deepEqual(await calls(page), []); assert.deepEqual(page.errors, []);
      await page.done();
    });
    await check(`(${tag}) probe Emma : scopeState « none » avec ancien instantané chargé ⇒ « Périmètre non attribué », sans « Hors service » ni compteurs`, async () => {
      const page = await open('rank=assigned', vp);
      await page.evaluate(() => window.__station.scopeNone());
      await assertBlind(page, 'scope', 'Périmètre non attribué');
      for (const r of await contrast(page, '#cdf-root .cmd .locked b, #cdf-root .cmd .locked p, #cdf-root .cmd h1 span'))
        assert.ok(r.r >= 4.5, `contraste ${r.r} < 4,5 : « ${r.t} »`);
      await shot(page, `verrou-perimetre-non-attribue-${tag}`);
      assert.deepEqual(await calls(page), []); assert.deepEqual(page.errors, []);
      await page.done();
    });
    await check(`(${tag}) rangs ON sans rang (aucun instantané) ⇒ « Périmètre non attribué », aucune donnée`, async () => {
      const page = await open('rank=none', vp);
      await assertBlind(page, 'scope', 'Périmètre non attribué');
      await page.done();
    });
    await check(`(${tag}) hors ligne / périmé avec le même sceau ≠ révocation : données visibles en lecture seule, aucun appel`, async () => {
      const page = await open('rank=assigned&walkin=1', vp);
      await page.evaluate(() => window.__station.setFresh(false));
      assert.equal(await page.locator('[data-cdf-locked]').count(), 0);
      assert.ok(await page.locator('#cdf-feed article.row').count() >= 4);
      const live = page.locator('#cdf-root button[data-action]:not([disabled]):visible');
      for (let i = 0; i < await live.count(); i++) await live.nth(i).click({trial: false}).catch(() => {});
      assert.deepEqual(await calls(page), []);
      await shot(page, `perime-meme-sceau-lecture-seule-${tag}`);
      await page.done();
    });
    await check(`(${tag}) probe Victor : remontage + nouveau sceau sur instantané ancien ⇒ verrouillé, fiche et passage impossibles (0 appel)`, async () => {
      const page = await open('rank=off&walkin=1', vp);
      await page.evaluate(() => { window.__station.openSeal(); window.__station.remount(); });
      await assertBlind(page, 'session', 'Session fermée');
      const direct = await page.evaluate(() => [window.__station.mounted.adapter?.handle?.('employee-record', 'res-lambert') ?? null]);
      assert.notEqual(direct[0], true);
      assert.deepEqual(await calls(page), []);
      await page.evaluate(() => window.__station.snapshot());
      await page.locator('#cdf-root button[data-action="passage"]:visible').first().click();
      assert.deepEqual(await calls(page), [['passage']], 'instantané appliqué sous ce sceau : passage possible');
      await page.done();
    });
    await check(`(${tag}) horodatage régressif ⇒ « Actualisation nécessaire », y compris après remontage`, async () => {
      const page = await open('rank=assigned', vp);
      await page.evaluate(() => window.__station.regress());
      await assertBlind(page, 'sync', 'Actualisation nécessaire');
      await page.evaluate(() => window.__station.remount());
      await assertBlind(page, 'sync', 'Actualisation nécessaire');
      assert.deepEqual(await calls(page), []);
      await page.done();
    });
    await check(`(${tag}) A→B : autre rang côté serveur, projection non réappliquée, remontage ⇒ verrouillé, 0 appel`, async () => {
      const page = await open('rank=assigned', vp);
      await page.evaluate(() => { window.__station.staleRank('reinforcement'); window.__station.remount(); });
      await assertBlind(page, 'sync', 'Actualisation nécessaire');
      await shot(page, `verrou-a-b-projection-perimee-${tag}`);
      assert.deepEqual(await calls(page), []);
      await page.done();
    });
    for (const theme of ['clair', 'sombre']) await check(`(${tag}) contraste AA (thème ${theme}) : sous-titres du bandeau, indicateurs, notices et écran verrouillé`, async () => {
      const q = theme === 'sombre' ? '&theme=dark' : '';
      let page = await open('rank=assigned' + q, vp);
      let bad = (await contrast(page, '#cdf-root .cmd h1 span:not(.big), #cdf-root .kpi span, #cdf-root .next .lbl, #cdf-root .next .meta, #cdf-root .lane .sub, #cdf-root .banner p, #cdf-root .banner b')).filter(r => r.r < 4.5);
      assert.deepEqual(bad, []);
      // Notes de verrouillage (dans le bandeau sombre et dans les listes) : périmé et installation seule.
      await page.evaluate(() => window.__station.setFresh(false));
      bad = (await contrast(page, '#cdf-root .lock-note, #cdf-root .scope-note, #cdf-root .next .empty, #cdf-root .banner p, #cdf-root .banner b')).filter(r => r.r < 4.5);
      assert.deepEqual(bad, [], 'état périmé');
      await page.done();
      page = await open('rank=assigned&accompany=0&install=1' + q, vp);
      bad = (await contrast(page, '#cdf-root .lock-note')).filter(r => r.r < 4.5);
      assert.deepEqual(bad, [], 'installation seule');
      await page.evaluate(() => window.__station.scopeNone());
      bad = (await contrast(page, '#cdf-root .cmd .locked b, #cdf-root .cmd .locked p, #cdf-root .cmd h1 span, #cdf-root .sync .txt')).filter(r => r.r < 4.5);
      assert.deepEqual(bad, []);
      await page.done();
    });
  }
  await browser.close(); server.close();
  console.log(results.join('\n'));
  console.log(`# pass ${results.length - failures}\n# fail ${failures}`);
  process.exitCode = failures ? 1 : 0;
});
