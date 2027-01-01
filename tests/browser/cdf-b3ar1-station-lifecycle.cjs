'use strict';
// LF-CDF-01 B3aR1 — cycle de vie du Coup de feu dans la VRAIE station, skin V2 ET classique, service fictif.
// OFF par défaut (page du dépôt inchangée) ; ON seulement par activation synthétique locale du banc.
// Usage : CHROMIUM_PATH=/opt/pw-browsers/chromium node tests/browser/cdf-b3ar1-station-lifecycle.cjs
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const {chromium} = require('playwright');
const B = require('./fixtures/cdf-b3a-station.cjs');
const ART = process.env.BROWSER_ARTIFACTS || path.resolve(__dirname, '../../test-results/cdf-b3ar1-station-lifecycle');
fs.mkdirSync(ART, {recursive: true});
const results = []; let failures = 0;
async function check(name, fn) { try { await fn(); results.push('ok - ' + name); } catch (e) { failures++; results.push('not ok - ' + name + '\n  ' + String(e.stack || e).split('\n').slice(0, 4).join('\n  ')); } }
const shot = (page, name) => page.screenshot({path: path.join(ART, name + '.png')});
const VIEW = {1440: {width: 1440, height: 900}, 390: {width: 390, height: 844}};
const word = n => new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?!\\d)');
const rowsOf = (V, rank) => V.rows.filter(r => r.tables.every(t => V.tables.find(x => x.id === t)?.rank === rank)).map(r => r.name);
const writes = V => V.calls.filter(c => c[0] === 'action').map(c => c[1] + ':' + c[2]);
const cdfImports = s => s.files.filter(f => f.startsWith('/ui/coupdefeu/') && f.endsWith('.mjs')).length;
const tick = async (page, n = 1) => { for (let i = 0; i < n; i++) { await page.clock.runFor(3100); await page.waitForTimeout(120); } };
const mounted = page => page.locator('.rmemp-cdf #cdf-feed').first().waitFor();
const hostCount = page => page.locator('.rmemp-cdf').count();
const uiMode = (page, ui) => ui === 'v2'
  ? page.locator('.stn2-app').first().getAttribute('data-mode')
  : page.locator('[data-rmemp-action="mode"][aria-current="page"]').first().getAttribute('data-mode');
async function start(browser, ui, opts = {}, prep) {
  const V = B.venue(); prep?.(V);
  const s = await B.open(browser, V, {...VIEW[1440], ui, ...opts});
  await B.login(s.page, opts.who || 'Léa');
  return {V, s, page: s.page};
}

(async () => {
  await B.listen();
  const browser = await chromium.launch({headless: true, ...(process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {})});
  for (const ui of ['v2', 'classic']) for (const w of [1440, 390]) await check(`(${ui} ${w}) ON : rafraîchissements réels ⇒ update seul (même hôte, aucun import, aucune écriture) ; A→B ⇒ fermé, JAMAIS rouvert sans geste`, async () => {
    const {V, s, page} = await start(browser, ui, {cdf: true, ...VIEW[w]});
    await B.mode(page, 'rush'); await mounted(page);
    const rushOpenAtMount = await page.evaluate(() => document.body.classList.contains('stn2-rush'));
    await page.evaluate(() => { document.querySelector('.rmemp-cdf').dataset.probe = 'premier'; });
    const imports = cdfImports(s);
    await tick(page, 3);
    assert.equal(await page.locator('.rmemp-cdf[data-probe="premier"]').count(), 1, 'même hôte : aucun remontage');
    assert.equal(await hostCount(page), 1); assert.equal(cdfImports(s), imports, 'aucun nouvel import'); assert.deepEqual(writes(V), []);
    V.reinforce.lea = 'b'; await tick(page);                                   // le responsable déplace Léa (A→B)
    await tick(page, 4);
    assert.equal(await hostCount(page), 0, 'fermé et aucune réouverture sans geste'); assert.equal(await page.locator('#rmExpress:visible').count(), 0, 'aucun Express');
    assert.equal(cdfImports(s), imports, 'aucun remontage'); assert.deepEqual(writes(V), [], 'aucune écriture');
    if (ui === 'v2') {
      assert.equal(await uiMode(page, ui), 'floor', 'V2 : retour au Live Floor');
      assert.equal(await page.evaluate(() => document.body.classList.contains('stn2-rush')), false, 'skin.rushOpen faux après fermeture');
      assert.equal(rushOpenAtMount, true, 'skin.rushOpen vrai pendant le montage');
    }
    await shot(page, `b3ar1-${ui}-apres-A-vers-B-${w}`);
    await s.done();
  });
  for (const ui of ['v2', 'classic']) for (const [label, there, back] of [
    ['A→B→A', V => { V.reinforce.lea = 'b'; }, V => { delete V.reinforce.lea; }],
    ['A→aucun→A', V => { V.ranks = false; }, V => { V.ranks = true; }]
  ]) await check(`(${ui}) ON ${label} pendant l’import (même session, même génération) ⇒ 0 montage, 0 repli ; nouveau geste ⇒ A`, async () => {
    const {V, s, page} = await start(browser, ui, {cdf: true, hold: true});
    await B.mode(page, 'rush'); await page.waitForTimeout(150);
    there(V); await tick(page); back(V); await tick(page);                  // retour IDENTIQUE à A
    s.release(); await page.waitForTimeout(500); await tick(page, 3);
    assert.equal(await hostCount(page), 0, 'ancienne demande rejetée');
    assert.equal(s.files.some(f => f.includes('service-v3-express.mjs')), false, 'aucun repli Express');
    if (ui === 'v2') assert.equal(await uiMode(page, ui), 'floor', 'V2 : aucun mode Coup de feu orphelin');
    await B.mode(page, 'floor'); await B.mode(page, 'rush'); await mounted(page);             // vrai nouveau geste
    const text = await page.locator('.rmemp-cdf #cdf-feed').innerText();
    assert.ok(rowsOf(V, 'a').some(n => word(n).test(text)));
    assert.equal(await hostCount(page), 1); assert.deepEqual(writes(V), []);
    await s.done();
  });
  for (const ui of ['v2', 'classic']) await check(`(${ui}) ON deux gestes sous A pendant l’import, puis A→B ⇒ aucune ouverture ; nouveau geste sous B ⇒ B seul`, async () => {
    const {V, s, page} = await start(browser, ui, {cdf: true, hold: true});
    await B.mode(page, 'rush');
    if (ui === 'classic') await page.locator('[data-rmemp-action="open-rush"]').click(); else await B.mode(page, 'rush');
    await page.waitForTimeout(150);
    V.reinforce.lea = 'b'; await tick(page);
    s.release(); await page.waitForTimeout(500); await tick(page, 2);
    assert.equal(await hostCount(page), 0, 'intentions A périmées : rien');
    await B.mode(page, 'floor'); await B.mode(page, 'rush'); await mounted(page);
    const text = await page.locator('.rmemp-cdf #cdf-feed').innerText();
    assert.ok(rowsOf(V, 'b').some(n => word(n).test(text)), 'B affiché');
    for (const n of rowsOf(V, 'a')) assert.ok(!word(n).test(text), 'A absent : ' + n);
    await tick(page, 2); assert.equal(await hostCount(page), 1); assert.deepEqual(writes(V), []);
    await s.done();
  });
  await check('(v2) ON nouveau geste B PENDANT l’import A (après A→B) ⇒ le geste B n’est pas annulé : B monté une fois', async () => {
    const {V, s, page} = await start(browser, 'v2', {cdf: true, hold: true});
    await B.mode(page, 'rush'); await page.waitForTimeout(150);
    V.reinforce.lea = 'b'; await tick(page);                                   // A abandonnée ⇒ Live Floor
    await B.mode(page, 'rush');                                              // vrai geste B, imports encore retenus
    s.release(); await mounted(page); await tick(page, 2);
    assert.equal(await hostCount(page), 1);
    const text = await page.locator('.rmemp-cdf #cdf-feed').innerText();
    assert.ok(rowsOf(V, 'b').some(n => word(n).test(text)), 'B affiché');
    await s.done();
  });
  await check('(v2) OFF historique : Express ouvert au geste ; A→B ⇒ fermé, Live Floor, aucune réouverture, aucun import CDF', async () => {
    const {V, s, page} = await start(browser, 'v2');
    await B.mode(page, 'rush'); await page.locator('#rmExpress').waitFor();
    V.reinforce.lea = 'b'; await tick(page);
    assert.equal(await page.locator('#rmExpress:visible').count(), 0); assert.equal(await uiMode(page, 'v2'), 'floor');
    await tick(page, 3);
    assert.equal(await page.locator('#rmExpress:visible').count(), 0, 'aucune réouverture');
    assert.deepEqual(s.files.filter(f => f.startsWith('/ui/coupdefeu/')), []); assert.deepEqual(writes(V), []);
    await s.done();
  });
  await check('(v2) OFF historique : verrouillage puis PIN ⇒ Coup de feu repris (parcours existant inchangé)', async () => {
    const {s, page} = await start(browser, 'v2');
    await B.mode(page, 'rush'); await page.locator('#rmExpress').waitFor();
    await page.keyboard.press('Alt+KeyV'); await page.getByText('Poste verrouillé').waitFor();
    await B.pin(page); await page.locator('#rmExpress').waitFor();
    await s.done();
  });
  for (const w of [1440, 390]) await check(`(v2 ${w}) ON départ par la fiche existante (version exacte) : un seul envoi, aucun undo, aucune réouverture`, async () => {
    const {V, s, page} = await start(browser, 'v2', {cdf: true, ...VIEW[w]});
    await B.mode(page, 'rush'); await mounted(page);
    const dep = page.locator('.rmemp-cdf button[data-action="employee-record"][data-key^="dep:"]:visible').first();
    const id = await dep.getAttribute('data-value'); const version = V.rows.find(r => r.id === id).version;
    await dep.click();
    assert.equal(await hostCount(page), 0);
    const confirm = page.locator(`[data-rmemp-action="release"][data-id="${id}"]:visible`).first(); await confirm.waitFor();
    await shot(page, `b3ar1-v2-fiche-depart-${w}`);
    await confirm.click(); await page.waitForTimeout(400); await tick(page, 3);
    assert.deepEqual(writes(V), ['release:lea']);
    assert.equal(V.rows.find(r => r.id === id).version, version + 1);
    assert.equal(await hostCount(page), 0, 'aucune réouverture'); assert.equal(await page.locator('[data-cdf-undo], [data-rmemp-action*="undo"]').count(), 0);
    await s.done();
  });
  for (const ui of ['classic', 'v2']) for (const w of [1440, 390]) await check(`(${ui} ${w}) marque visible : LiveFloor, aucun « RestoManager » ni logo « RM » (écran profils, PIN, sans périmètre)`, async () => {
    const V = B.venue(); V.ranks = false;
    const s = await B.open(browser, V, {...VIEW[w], ui: ui === 'v2' ? 'v2' : null});
    const page = s.page;
    const visible = () => page.evaluate(() => document.body.innerText);
    const brand = async where => { const t = await visible(); assert.doesNotMatch(t, /RestoManager/, where); assert.doesNotMatch(t, /(^|\s)RM(\s|$)/, where); assert.match(t, /LiveFloor|Live\s*Floor/, where); };
    await page.getByRole('button', {name: /Léa/}).first().waitFor(); await brand('profils');
    await shot(page, `b3ar1-${ui}-marque-profils-${w}`);
    await page.getByRole('button', {name: /Léa/}).first().click(); await page.locator('[data-rmemp-action="pin-digit"]').first().waitFor(); await brand('PIN');
    await B.pin(page); await page.getByText(/périmètre de service reste à définir/).waitFor(); await brand('sans périmètre');
    await shot(page, `b3ar1-${ui}-sans-perimetre-${w}`);
    await s.done();
  });
  await browser.close(); B.server.close();
  console.log(results.join('\n'));
  console.log(`# pass ${results.length - failures}\n# fail ${failures}`);
  process.exitCode = failures ? 1 : 0;
})();
