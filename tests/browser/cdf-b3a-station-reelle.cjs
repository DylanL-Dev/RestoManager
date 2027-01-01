'use strict';
// LF-CDF-01 B3a — VRAIE station (employee-station.html, rm-employee-station.mjs) sur service fictif en mémoire.
// OFF par défaut (page du dépôt inchangée) ; ON seulement par activation synthétique locale du banc.
// Usage : CHROMIUM_PATH=/opt/pw-browsers/chromium node tests/browser/cdf-b3a-station-reelle.cjs
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const {chromium} = require('playwright');
const B = require('./fixtures/cdf-b3a-station.cjs');
const ART = process.env.BROWSER_ARTIFACTS || path.resolve(__dirname, '../../test-results/cdf-b3a-station-reelle');
fs.mkdirSync(ART, {recursive: true});
const results = []; let failures = 0;
async function check(name, fn) { try { await fn(); results.push('ok - ' + name); } catch (e) { failures++; results.push('not ok - ' + name + '\n  ' + String(e.stack || e).split('\n').slice(0, 4).join('\n  ')); } }
const shot = (page, name) => page.screenshot({path: path.join(ART, name + '.png')});
const MOBILE = {width: 390, height: 844};
const cdfFiles = s => s.files.filter(f => f.startsWith('/ui/coupdefeu/'));
const names = (V, rank) => V.rows.filter(r => r.status !== 'gone' && r.tables.every(t => rank === null || V.tables.find(x => x.id === t)?.rank === rank)).map(r => r.name);
const ALL = V => V.rows.map(r => r.name);
const word = n => new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?!\\d)');
const writes = V => V.calls.filter(c => c[0] === 'action').map(c => c[1] + ':' + c[2]);
const bodyText = page => page.evaluate(() => document.body.innerText);
async function cdfMounted(page) { await page.locator('.rmemp-cdf #cdf-feed').first().waitFor(); }
const tick = async (page, ms = 3500) => { await page.clock.runFor(ms); await page.waitForTimeout(150); };

(async () => {
  await B.listen();
  const browser = await chromium.launch({headless: true, ...(process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {})});
  for (const [vp, tag] of [[{}, '1440'], [MOBILE, 'mobile390']]) {
    await check(`(${tag}) OFF (page du dépôt) : Coup de feu Express historique, ZÉRO requête ui/coupdefeu/`, async () => {
      const V = B.venue(), s = await B.open(browser, V, vp);
      await B.login(s.page, 'Léa'); await B.mode(s.page, 'rush');
      await s.page.locator('#rmExpress').waitFor();
      assert.equal(await s.page.locator('.rmemp-cdf').count(), 0);
      assert.deepEqual(cdfFiles(s), []);
      await s.done();
    });
    await check(`(${tag}) ON rangs ON, rang attribué : uniquement le rang A, fiche par CTA`, async () => {
      const V = B.venue(), s = await B.open(browser, V, {...vp, cdf: true});
      await B.login(s.page, 'Léa'); await B.mode(s.page, 'rush'); await cdfMounted(s.page);
      const text = await s.page.locator('.rmemp-cdf').innerText();
      assert.ok(names(V, 'a').some(n => word(n).test(text)), 'rang A affiché');
      for (const n of ALL(V).filter(n => !names(V, 'a').includes(n))) assert.ok(!word(n).test(text), 'hors rang : ' + n);
      assert.match(text, /Mon rang/);
      assert.equal(await s.page.locator('#rmExpress').count(), 0, 'Express non monté');
      await shot(s.page, `station-reelle-rang-attribue-${tag}`);
      await s.done();
    });
  }
  await check('ON renfort : Hugo (rang B) renforce A ⇒ périmètre du renfort (A)', async () => {
    const V = B.venue(); V.reinforce.hugo = 'a';
    const s = await B.open(browser, V, {cdf: true});
    await B.login(s.page, 'Hugo'); await B.mode(s.page, 'rush'); await cdfMounted(s.page);
    const text = await s.page.locator('.rmemp-cdf #cdf-feed').innerText();
    assert.ok(names(V, 'a').some(n => text.includes(n)));
    for (const n of names(V, 'b')) assert.ok(!word(n).test(text), 'rang B propre non affiché pendant le renfort : ' + n);
    await s.done();
  });
  await check('ON rangs OFF avec work_without_rank : tout le service', async () => {
    const V = B.venue(); V.ranks = false; V.wholeService.lea = true;
    const s = await B.open(browser, V, {cdf: true});
    await B.login(s.page, 'Léa'); await B.mode(s.page, 'rush'); await cdfMounted(s.page);
    assert.match(await s.page.locator('.rmemp-cdf').innerText(), /Tout le service/);
    await s.done();
  });
  for (const [vp, tag] of [[{}, '1440'], [MOBILE, 'mobile390']]) await check(`(${tag}) ON rangs OFF SANS work_without_rank : aucun montage, aucune donnée client, aucun CTA, aucun import`, async () => {
    const V = B.venue(); V.ranks = false;
    const s = await B.open(browser, V, {...vp, cdf: true});
    await B.login(s.page, 'Léa');
    const tab = s.page.locator('[data-rmemp-action="mode"][data-mode="rush"]');
    if (await tab.count()) await tab.first().click();             // la station n'offre pas l'onglet sans périmètre
    await s.page.evaluate(() => { location.hash = '#rush'; }); await s.page.waitForTimeout(400);
    assert.equal(await s.page.locator('.rmemp-cdf').count(), 0);
    const text = await bodyText(s.page);
    for (const n of ALL(V)) assert.ok(!word(n).test(text), 'aucune donnée : ' + n);
    assert.equal(await s.page.locator('[data-action="employee-record"], [data-cdf-depart]').count(), 0);
    assert.deepEqual(cdfFiles(s), []);
    await shot(s.page, `station-reelle-sans-perimetre-${tag}`);
    await s.done();
  });
  await check('ON périmètre retiré pendant le service (vrai rafraîchissement) ⇒ Poste fermé, purge, aucune donnée', async () => {
    const V = B.venue(), s = await B.open(browser, V, {cdf: true});
    await B.login(s.page, 'Léa'); await B.mode(s.page, 'rush'); await cdfMounted(s.page);
    V.ranks = false;                                              // le responsable retire le périmètre
    await tick(s.page);
    assert.equal(await s.page.locator('.rmemp-cdf').count(), 0);
    const text = await bodyText(s.page);
    for (const n of ALL(V)) assert.ok(!text.includes(n), 'purge : ' + n);
    await s.done();
  });
  await check('ON double demande pendant l’import (deux gestes, même génération) ⇒ UN seul montage, pas d’Express', async () => {
    const V = B.venue(), s = await B.open(browser, V, {cdf: true, hold: true});
    await B.login(s.page, 'Léa');
    await B.mode(s.page, 'rush'); await B.mode(s.page, 'rush');
    await s.page.waitForTimeout(300); s.release(); await cdfMounted(s.page); await s.page.waitForTimeout(300);
    assert.equal(await s.page.locator('.rmemp-cdf').count(), 1);
    assert.equal(await s.page.locator('#rmExpress').count(), 0);
    await s.done();
  });
  await check('ON session verrouillée pendant l’import ⇒ rien monté, aucun repli Express, aucune donnée', async () => {
    const V = B.venue(), s = await B.open(browser, V, {cdf: true, hold: true});
    await B.login(s.page, 'Léa'); await B.mode(s.page, 'rush'); await s.page.waitForTimeout(200);
    await s.page.locator('[data-rmemp-action="lock"]').first().click();
    await s.page.waitForTimeout(200); s.release(); await s.page.waitForTimeout(600);
    assert.equal(await s.page.locator('.rmemp-cdf').count(), 0);
    assert.equal(s.files.some(f => f.includes('service-v3-express.mjs')), false, 'aucun import Express');
    const text = await bodyText(s.page);
    for (const n of ALL(V)) assert.ok(!text.includes(n), n);
    await s.done();
  });
  await check('ON périmètre changé par un vrai rafraîchissement (même génération) pendant l’import ⇒ abandon sans repli ; nouveau geste sous B ⇒ B', async () => {
    const V = B.venue(), s = await B.open(browser, V, {cdf: true, hold: true});
    await B.login(s.page, 'Léa'); await B.mode(s.page, 'rush'); await s.page.waitForTimeout(200);
    V.reinforce.lea = 'b';                                        // rang B côté serveur
    await tick(s.page);                                           // rafraîchissement réel (génération inchangée)
    s.release(); await s.page.waitForTimeout(600);
    assert.equal(await s.page.locator('.rmemp-cdf').count(), 0, 'intention A périmée : rien');
    assert.equal(s.files.some(f => f.includes('service-v3-express.mjs')), false, 'aucun repli Express');
    await B.mode(s.page, 'floor'); await B.mode(s.page, 'rush'); await cdfMounted(s.page);   // nouveau geste sous B
    const text = await s.page.locator('.rmemp-cdf #cdf-feed').innerText();
    assert.ok(names(V, 'b').some(n => text.includes(n)), 'B affiché après nouveau geste');
    for (const n of names(V, 'a')) assert.ok(!word(n).test(text), 'A absent : ' + n);
    await s.done();
  });
  for (const [vp, tag] of [[{}, '1440'], [MOBILE, 'mobile390']]) await check(`(${tag}) ON départ par la FICHE EXISTANTE de la station (version exacte), aucun undo, aucun nouvel essai`, async () => {
    const V = B.venue(), s = await B.open(browser, V, {...vp, cdf: true});
    await B.login(s.page, 'Léa'); await B.mode(s.page, 'rush'); await cdfMounted(s.page);
    const dep = s.page.locator('.rmemp-cdf button[data-action="employee-record"][data-key^="dep:"]:visible').first();
    const id = await dep.getAttribute('data-value');
    const before = V.rows.find(r => r.id === id); assert.equal(before.status, 'seated'); const version = before.version;
    await dep.click();
    assert.equal(await s.page.locator('.rmemp-cdf').count(), 0, 'Poste fermé, fiche de la station');
    const confirm = s.page.locator(`[data-rmemp-action="release"][data-id="${id}"]`);
    await confirm.waitFor(); await confirm.evaluate(e => e.scrollIntoView({block: 'center'}));
    await shot(s.page, `station-reelle-fiche-depart-${tag}`);
    await confirm.click(); await s.page.waitForTimeout(400);
    assert.deepEqual(writes(V), ['release:lea'], 'un seul envoi, par la fiche');
    assert.equal(V.rows.find(r => r.id === id).status, 'gone'); assert.equal(V.rows.find(r => r.id === id).version, version + 1);
    assert.equal(await s.page.locator('[data-rmemp-action*="undo"], [data-cdf-undo]').count(), 0, 'aucun undo (PIN ou autre)');
    await tick(s.page, 4000);
    assert.deepEqual(writes(V), ['release:lea'], 'aucun nouvel essai');
    await s.done();
  });
  await check('ON résultat ambigu du départ (réseau coupé) ⇒ un seul envoi, aucun repli, aucun nouvel essai, rien libéré', async () => {
    const V = B.venue(), s = await B.open(browser, V, {cdf: true});
    await B.login(s.page, 'Léa'); await B.mode(s.page, 'rush'); await cdfMounted(s.page);
    const dep = s.page.locator('.rmemp-cdf button[data-action="employee-record"][data-key^="dep:"]:visible').first();
    const id = await dep.getAttribute('data-value');
    await dep.click();
    const confirm = s.page.locator(`[data-rmemp-action="release"][data-id="${id}"]`); await confirm.waitFor();
    V.down = true; await confirm.click(); await s.page.waitForTimeout(400);
    await tick(s.page, 4000);
    assert.equal(V.calls.filter(c => c[0] === 'action' && c[1] === 'release').length, 1);
    assert.equal(V.rows.find(r => r.id === id).status, 'seated');
    assert.equal(await s.page.locator('.rmemp-cdf').count(), 0, 'pas de réouverture automatique');
    await s.done();
  });
  await browser.close(); B.server.close();
  console.log(results.join('\n'));
  console.log(`# pass ${results.length - failures}\n# fail ${failures}`);
  process.exitCode = failures ? 1 : 0;
})();
