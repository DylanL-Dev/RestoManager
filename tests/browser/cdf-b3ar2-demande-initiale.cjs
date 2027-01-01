'use strict';
// LF-CDF-01 B3aR2 — demande initiale de Coup de feu (#rush au chargement, déverrouillage PIN) face au premier
// VRAI instantané : sans périmètre (preuve non autorisée) ⇒ demande annulée ; périmètre encore inconnu
// (service indisponible) ⇒ demande conservée. Vraie station, skin V2 ET classique, service fictif, OFF par défaut.
// Usage : CHROMIUM_PATH=/opt/pw-browsers/chromium node tests/browser/cdf-b3ar2-demande-initiale.cjs
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const {chromium} = require('playwright');
const B = require('./fixtures/cdf-b3a-station.cjs');
const ART = process.env.BROWSER_ARTIFACTS || path.resolve(__dirname, '../../test-results/cdf-b3ar2-demande-initiale');
fs.mkdirSync(ART, {recursive: true});
const results = []; let failures = 0;
async function check(name, fn) { try { await fn(); results.push('ok - ' + name); } catch (e) { failures++; results.push('not ok - ' + name + '\n  ' + String(e.stack || e).split('\n').slice(0, 4).join('\n  ')); } }
const shot = (page, name) => page.screenshot({path: path.join(ART, name + '.png')});
const VIEW = {1440: {width: 1440, height: 900}, 390: {width: 390, height: 844}};
const tick = async (page, n = 1) => { for (let i = 0; i < n; i++) { await page.clock.runFor(3100); await page.waitForTimeout(150); } };
const cdf = page => page.locator('.rmemp-cdf').count();
const express = page => page.locator('#rmExpress:visible').count();
const opened = async page => (await cdf(page)) + (await express(page));
const writes = V => V.calls.filter(c => c[0] === 'action');
const noScope = page => page.getByText(/périmètre de service reste à définir/).waitFor();
const uiOf = ui => ui === 'v2' ? 'v2' : null;

(async () => {
  await B.listen();
  const browser = await chromium.launch({headless: true, ...(process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {})});
  for (const [ui, w] of [['v2', 1440], ['v2', 390], ['classic', 1440], ['classic', 390]]) await check(`(${ui} ${w}) ON chargement #rush, 1er instantané SANS périmètre puis rang attribué ⇒ rien ne s’ouvre sans geste ; nouveau geste ⇒ ouvert`, async () => {
    const V = B.venue(); V.ranks = false;
    const s = await B.open(browser, V, {...VIEW[w], ui: uiOf(ui), cdf: true, hash: '#rush'}), page = s.page;
    await B.login(page, 'Léa'); await noScope(page);
    V.ranks = true; V.wholeService.lea = false; await tick(page, 4);             // le responsable attribue le rang A
    assert.equal(await opened(page), 0, 'demande initiale annulée par la preuve sans périmètre');
    assert.deepEqual(s.files.filter(f => f.startsWith('/ui/coupdefeu/')), [], 'aucun import CDF sans geste');
    await shot(page, `b3ar2-${ui}-rang-attribue-sans-geste-${w}`);
    await B.mode(page, 'floor'); await B.mode(page, 'rush');                  // vrai geste
    if (ui === 'classic' && !(await cdf(page))) await page.locator('[data-rmemp-action="open-rush"]').click().catch(() => {});
    await page.locator('.rmemp-cdf #cdf-feed').waitFor();
    assert.equal(await cdf(page), 1); assert.deepEqual(writes(V), []);
    await s.done();
  });
  for (const ui of ['v2', 'classic']) await check(`(${ui}) ON déverrouillage PIN en mode Coup de feu, périmètre retiré pendant le verrou puis rendu ⇒ aucune réouverture sans geste`, async () => {
    const V = B.venue(), s = await B.open(browser, V, {ui: uiOf(ui), cdf: true}), page = s.page;
    await B.login(page, 'Léa'); await B.mode(page, 'rush'); await page.locator('.rmemp-cdf #cdf-feed').waitFor();
    await page.locator('[data-rmemp-action="lock"]').first().click().catch(async () => { await page.keyboard.press('Alt+KeyV'); });
    await page.locator('[data-rmemp-action="pin-digit"]').first().waitFor();
    V.ranks = false; await B.pin(page); await noScope(page);
    V.ranks = true; await tick(page, 4);
    assert.equal(await opened(page), 0);
    await s.done();
  });
  for (const ui of ['v2']) await check(`(${ui}) ON reprise PRÉSERVÉE : déverrouillage PIN avec périmètre valide ⇒ Poste de commande rouvert`, async () => {
    const V = B.venue(), s = await B.open(browser, V, {ui: uiOf(ui), cdf: true}), page = s.page;
    await B.login(page, 'Léa'); await B.mode(page, 'rush'); await page.locator('.rmemp-cdf #cdf-feed').waitFor();
    await page.keyboard.press('Alt+KeyV'); await page.locator('[data-rmemp-action="pin-digit"]').first().waitFor();
    assert.equal(await cdf(page), 0, 'verrou : fermé');
    await B.pin(page); await page.locator('.rmemp-cdf #cdf-feed').waitFor();
    await s.done();
  });
  await check('(v2) ON périmètre ENCORE INCONNU (1er instantané indisponible) puis rang valide ⇒ demande conservée : reprise au chargement #rush', async () => {
    const V = B.venue(), orig = V.answer.bind(V); let failOnce = true;
    V.answer = async body => (body.operation === 'snapshot' && failOnce) ? (failOnce = false, null) : orig(body);
    const s = await B.open(browser, V, {ui: 'v2', cdf: true, hash: '#rush'}), page = s.page;
    await B.login(page, 'Léa');
    await page.getByText(/Synchronisation interrompue/).waitFor();
    assert.equal(await opened(page), 0);
    await tick(page, 2); await page.locator('.rmemp-cdf #cdf-feed').waitFor();
    await s.done();
  });
  await check('(v2) OFF historique : chargement #rush avec périmètre valide ⇒ Express ouvert comme avant, aucun import CDF', async () => {
    const V = B.venue(), s = await B.open(browser, V, {ui: 'v2', hash: '#rush'}), page = s.page;
    await B.login(page, 'Léa'); await page.locator('#rmExpress').waitFor();
    assert.deepEqual(s.files.filter(f => f.startsWith('/ui/coupdefeu/')), []);
    await s.done();
  });
  await check('(v2) OFF : chargement #rush, 1er instantané sans périmètre puis rang ⇒ refus sûr, Express non ouvert sans geste', async () => {
    const V = B.venue(); V.ranks = false;
    const s = await B.open(browser, V, {ui: 'v2', hash: '#rush'}), page = s.page;
    await B.login(page, 'Léa'); await noScope(page);
    V.ranks = true; await tick(page, 4);
    assert.equal(await express(page), 0);
    await B.mode(page, 'rush'); await page.locator('#rmExpress').waitFor();   // geste : parcours existant
    await s.done();
  });
  await check('(classic) OFF historique : chargement #rush avec périmètre valide ⇒ aucune ouverture automatique (bouton)', async () => {
    const V = B.venue(), s = await B.open(browser, V, {hash: '#rush'}), page = s.page;
    await B.login(page, 'Léa'); await page.locator('[data-rmemp-action="open-rush"]').waitFor();
    await tick(page, 2); assert.equal(await express(page), 0);
    await s.done();
  });
  await browser.close(); B.server.close();
  console.log(results.join('\n'));
  console.log(`# pass ${results.length - failures}\n# fail ${failures}`);
  process.exitCode = failures ? 1 : 0;
})();
