'use strict';
// LF-CDF-01 B3bR3 — vrai Manager (v3-connected.html), service fictif, activation SYNTHÉTIQUE locale uniquement.
// UX (Emma) : --tb mesuré, « À vérifier » jamais recouvert (elementFromPoint sur titre, texte, bouton après
// défilement, desktop/tablette/mobile, plein écran, clair/sombre), message de refus dans une région dédiée du
// flux (aucun recouvrement), raisons distinctes. Sécurité (Victor, arbre jetable B3B_MARQUEUR=1) : hôte.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const {chromium} = require('playwright');
const M = require('./fixtures/cdf-b3b-manager.cjs');
// RACCORD (#467) : les propositions hôte sont intégrées au dépôt ⇒ les cas « hôte » tournent toujours.
const MARKER = true;
const ART = process.env.BROWSER_ARTIFACTS || path.resolve(__dirname, '../../test-results/cdf-b3br3-probes');
fs.mkdirSync(ART, {recursive: true});
const results = []; let failures = 0;
async function check(name, fn) { try { await fn(); results.push('ok - ' + name); } catch (e) { failures++; results.push('not ok - ' + name + '\n  ' + String(e.stack || e).split('\n').slice(0, 5).join('\n  ')); } }
const only = (cond, name, fn) => cond ? check(name, fn) : (results.push('skip - ' + name + (MARKER ? ' [candidat seulement]' : ' [propositions hôte requises : arbre jetable]')), undefined);
const shot = (page, name) => page.screenshot({path: path.join(ART, name + '.png')});
const post = page => page.locator('#rmCdfManager');
const feed = page => page.locator('#rmCdfManager #cdf-feed');
const dep = (page, id) => page.locator(`#rmCdfManager button[data-cdf-depart="${id}"]:visible`).first();
const banner = page => page.locator('#rmCdfManager [data-cdf="resync-banner"]');
const ROW = n => M.uuid('8000', 200 + n);
async function openPost(page) { await M.launch(page); await feed(page).waitFor(); }
async function confirm(page, id) { await dep(page, id).click(); await page.locator('#rmCdfManager [data-cdf="sheet-confirm"]').click(); }
const SIZES = {desktop1440: {width: 1440}, tablette820: {width: 820, height: 1180}, mobile390: {width: 390}};
/** Les points centraux des éléments donnés appartiennent-ils bien à `container` (rien ne les recouvre) ? */
const uncovered = (page, container, selectors) => page.evaluate(([c, sels]) => {
  const box = document.querySelector(c), out = [];
  for (const s of sels) for (const el of box.querySelectorAll(s)) {
    const r = el.getBoundingClientRect(); if (!r.width) continue;
    const hit = document.elementFromPoint(r.left + Math.min(12, r.width / 2), r.top + r.height / 2);
    const hit2 = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(8, r.height / 2));
    if (!box.contains(hit) || !box.contains(hit2)) out.push(`${s} recouvert par ${hit?.className || hit?.tagName}/${hit2?.className || hit2?.tagName} (y=${Math.round(r.top)})`);
  }
  return out;
}, [container, selectors]);

(async () => {
  await M.listen();
  const browser = await chromium.launch({headless: true, ...(process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {})});

  // --- Candidat -------------------------------------------------------------------------------------------
  for (const [label, size] of Object.entries(SIZES)) await check(`(${label}) R0 hôte sans commit lié (simulé) : raison « raccord absent » (pas « session »), bandeau jamais recouvert ; --tb = hauteur réelle de la barre collante (0 sinon)`, async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true, ...size, noBound: true}), page = s.page;
    await openPost(page);
    const b = page.locator('#rmCdfManager [data-cdf="session-banner"]');
    assert.equal(await b.getAttribute('data-reason'), 'bridge');
    assert.match(await b.innerText(), /raccord serveur sécurisé/); assert.doesNotMatch(await b.innerText(), /session/i);
    assert.deepEqual(await uncovered(page, '#rmCdfManager [data-cdf="session-banner"]', ['b', 'p']), []);
    const [tb, sticky, h] = await page.evaluate(() => { const t = document.querySelector('#rmCdfManager [data-cdf="toolbar"]'), r = document.querySelector('#rmCdfManager');
      return [r.style.getPropertyValue('--tb'), getComputedStyle(t).position, t.offsetHeight]; });
    assert.equal(tb, sticky === 'sticky' ? `${h}px` : '0px', `--tb=${tb} (${sticky}, ${h})`);
    assert.equal(S.calls.length, 0); await s.done();
  });
  for (const w of [1440, 390]) await check(`(${w}) R1 session illisible : message dans une région DÉDIÉE du flux (non fixe), jamais recouvert, ne recouvre rien ; raison « session »`, async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true, width: w, sid: ''}), page = s.page;
    await M.launch(page); const n = page.locator('#rmCdfNotice'); await n.waitFor();
    assert.equal(await n.getAttribute('data-reason'), 'session'); assert.equal(await n.getAttribute('role'), 'alert');
    assert.match(await n.innerText(), /session de connexion ne peut pas être vérifiée/);
    assert.equal(await n.evaluate(e => getComputedStyle(e).position), 'static');
    await n.scrollIntoViewIfNeeded();
    const clash = await page.evaluate(() => {
      const r = document.getElementById('rmCdfNotice').getBoundingClientRect(), bad = [];
      for (const [x, y] of [[r.left + 6, r.top + 6], [r.right - 6, r.top + 6], [r.left + 6, r.bottom - 6], [r.right - 6, r.bottom - 6], [(r.left + r.right) / 2, (r.top + r.bottom) / 2]]) {
        const e = document.elementFromPoint(x, y); if (e && !document.getElementById('rmCdfNotice').contains(e)) bad.push(e.className || e.tagName); }
      for (const e of document.querySelectorAll('body *')) { if (e.id === 'rmCdfNotice' || e.closest('#rmCdfNotice') || e.contains(document.getElementById('rmCdfNotice'))) continue;
        const q = e.getBoundingClientRect(), st = getComputedStyle(e);
        if (!q.width || st.visibility === 'hidden' || !/Ctrl|⌘/.test(e.textContent || '') || e.children.length > 3) continue;
        if (q.left < r.right && q.right > r.left && q.top < r.bottom && q.bottom > r.top) bad.push('astuce ' + (e.className || e.tagName)); }
      return bad; });
    assert.deepEqual(clash, []);
    assert.equal(await post(page).count(), 0); assert.equal(S.calls.length, 0);
    await shot(page, `b3br3-session-illisible-${w}`); await s.done();
  });
  await check('R2 module indisponible : raison « fonction non chargée », distincte de la session', async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true, broken: true}), page = s.page;
    await M.launch(page); const n = page.locator('#rmCdfNotice'); await n.waitFor();
    assert.equal(await n.getAttribute('data-reason'), 'unavailable'); assert.match(await n.innerText(), /n’a pas pu être chargée/);
    assert.doesNotMatch(await n.innerText(), /session/); await s.done();
  });

  // --- Arbre jetable (propositions hôte) -------------------------------------------------------------------
  const cases = [...Object.entries(SIZES).flatMap(([l, sz]) => ['light', 'dark'].map(t => [l, sz, t, false])), ['desktop1440-pleinecran', SIZES.desktop1440, 'dark', true], ['desktop1440-pleinecran', SIZES.desktop1440, 'light', true]];
  for (const [label, size, theme, full] of cases) await only(MARKER, `(${label}, ${theme === 'dark' ? 'sombre' : 'clair'}) R3 « À vérifier » après défilement : titre, texte et bouton jamais recouverts (elementFromPoint)`, async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true, ...size, theme}), page = s.page;
    await openPost(page);
    if (full) await page.locator('#rmCdfManager [data-cdf="fs"]').click();
    S.mode = 'network'; await confirm(page, ROW(1)); await banner(page).waitFor(); S.mode = 'ok';
    await page.locator('#rmCdfManager [data-cdf="toasts"] button').first().click().catch(() => {});
    for (const dy of [600, 2500]) {
      await page.mouse.move(size.width / 2, 500); await page.mouse.wheel(0, dy); await page.waitForTimeout(250);
      assert.deepEqual(await uncovered(page, '#rmCdfManager [data-cdf="resync-banner"]', ['b', 'p', 'button']), [], `défilement ${dy}`);
    }
    await shot(page, `b3br3-a-verifier-${label}-${theme}`); await s.done();
  });
  const hostCase = (name, prep, expect) => only(MARKER, name, async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true}), page = s.page;
    await openPost(page); await dep(page, ROW(1)).click(); await prep(page, S);
    await page.locator('#rmCdfManager [data-cdf="sheet-confirm"]').click(); await page.waitForTimeout(700);
    await expect(page, S); await s.done();
  });
  const nothingSent = async (page, S) => { assert.equal(S.calls.length, 0, 'aucun appel'); assert.deepEqual(S.bearers ?? [], []); assert.equal(await banner(page).count(), 0, 'pas « à vérifier »'); };
  const uncertainNoReceipt = async (page, S) => { assert.equal(S.calls.length, 1); await banner(page).waitFor();
    assert.equal(await page.locator('#rmCdfManager [data-cdf-undo]').count(), 0, 'aucun « Annuler »'); };
  await hostCase('R4 hôte : getSession renvoie {error} ⇒ rien envoyé, aucun incertain',
    page => page.evaluate(() => { window.__b3bSessionHook = async () => ({data: {session: null}, error: {message: 'refresh failed'}}); }), nothingSent);
  await hostCase('R5 hôte : contexte remplacé PENDANT getSession (sans événement) ⇒ recontrôle avant fetch, rien envoyé',
    page => page.evaluate(() => { window.__b3bSessionHook = async () => { window.RestoNotificationContext = {...window.RestoNotificationContext}; return null; }; }), nothingSent);
  await hostCase('R6 hôte : capacité quick_release retirée PENDANT getSession ⇒ rien envoyé',
    page => page.evaluate(() => { window.__b3bSessionHook = async () => { window.RestoServiceCapabilities = {...window.RestoServiceCapabilities, quick_release: 0}; return null; }; }), nothingSent);
  await hostCase('R7 hôte : HTTP 500 corps non JSON ⇒ « à vérifier », aucun reçu', (page, S) => { S.restOverride = {status: 500, body: '<html>oops'}; }, uncertainNoReceipt);
  await hostCase('R8 hôte : HTTP 200 version non-UUID ⇒ « à vérifier », aucun reçu', (page, S) => { S.restOverride = {status: 200, body: '"ver-1"'}; }, uncertainNoReceipt);
  await hostCase('R9 hôte : HTTP 400 JSON sans code ⇒ « à vérifier » (jamais un refus supposé)', (page, S) => { S.restOverride = {status: 400, body: '{"message":"x"}'}; }, uncertainNoReceipt);
  await hostCase('R10 hôte : HTTP 409 JSON code 40001 ⇒ refus définitif (ni incertain ni nouvel essai)', (page, S) => { S.restOverride = {status: 409, body: '{"code":"40001","message":"Ce client n’est plus installé sur ces tables."}'}; },
    async (page, S) => { assert.equal(S.calls.length, 1); assert.equal(await banner(page).count(), 0); });

  await browser.close(); M.server.close();
  console.log(results.join('\n'));
  const n = k => results.filter(r => r.startsWith(k)).length;
  console.log(`# ok ${n('ok - ')} · échecs ${failures} · skip ${n('skip - ')}`);
  process.exitCode = failures ? 1 : 0;
})();
