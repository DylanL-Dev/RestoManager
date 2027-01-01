'use strict';
// LF-CDF-01 B3b — Poste de commande dans le VRAI Manager (v3-connected.html, Express du dépôt), service fictif.
// OFF par défaut (page du dépôt inchangée) ; ON seulement par activation synthétique locale du banc.
// Départ : quick_release_v1 seul (CAS edit_version) ; jamais le canonique statut seul. Preuve de
// resynchronisation réellement appliquée exigée après un résultat incertain. Undo : reçu exact, UI 7 s.
// Usage : CHROMIUM_PATH=/opt/pw-browsers/chromium node tests/browser/cdf-b3b-manager.cjs
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const {chromium} = require('playwright');
const M = require('./fixtures/cdf-b3b-manager.cjs');
// B3B_MARQUEUR=1 : arbre jetable où la proposition hôte (marqueur d'application) est appliquée.
const MARKER = process.env.B3B_MARQUEUR === '1';
const ART = process.env.BROWSER_ARTIFACTS || path.resolve(__dirname, '../../test-results/cdf-b3b-manager');
fs.mkdirSync(ART, {recursive: true});
const results = []; let failures = 0;
async function check(name, fn) { try { await fn(); results.push('ok - ' + name); } catch (e) { failures++; results.push('not ok - ' + name + '\n  ' + String(e.stack || e).split('\n').slice(0, 5).join('\n  ')); } }
// B3bR2 : sans les propositions hôte (commit lié à la session), le candidat REFUSE tout départ (fail closed) ;
// les tests qui exigent un départ ne tournent qu'en arbre jetable (B3B_MARQUEUR=1) et sont comptés « skip » ici.
const checkHost = (name, fn) => MARKER ? check(name, fn) : (results.push('skip - ' + name + ' [propositions hôte requises : vérifié en arbre jetable]'), undefined);
const shot = (page, name) => page.screenshot({path: path.join(ART, name + '.png')});
const W = {1440: {width: 1440}, 390: {width: 390}};
const post = page => page.locator('#rmCdfManager');
const feed = page => page.locator('#rmCdfManager #cdf-feed');
const dep = (page, id) => page.locator(`#rmCdfManager button[data-cdf-depart="${id}"]:visible`).first();
const cdfFiles = s => s.files.filter(f => f.startsWith('/ui/coupdefeu/'));
const releases = S => S.calls.filter(c => !c.p_undo);
const undos = S => S.calls.filter(c => c.p_undo);
const ROW = n => M.uuid('8000', 200 + n);
async function openPost(page) { await M.launch(page); await feed(page).waitFor(); }
async function confirm(page, id) {
  await dep(page, id).click();
  await page.locator('#rmCdfManager [data-cdf="sheet-confirm"]').click();
}
const toast = page => page.locator('#rmCdfManager [data-cdf="toasts"] .toast').last();
const undoBtn = page => page.locator('#rmCdfManager [data-cdf="toasts"] [data-cdf-undo]');
const banner = page => page.locator('#rmCdfManager [data-cdf="resync-banner"]');

(async () => {
  await M.listen();
  const browser = await chromium.launch({headless: true, ...(process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {})});
  for (const w of [1440, 390]) await check(`(${w}) OFF (page du dépôt) : « Mode Coup de feu » ouvre l’Express historique, ZÉRO requête ui/coupdefeu/`, async () => {
    const S = M.service(), s = await M.open(browser, S, W[w]);
    await M.launch(s.page); await s.page.locator('#rmExpress').waitFor();
    assert.equal(await post(s.page).count(), 0); assert.deepEqual(cdfFiles(s), []);
    await s.done();
  });
  for (const w of [1440, 390]) await checkHost(`(${w}) ON Responsable fb_admin : Poste de commande (maquette) au geste, aucun Express, départs manuels proposés`, async () => {
    const S = M.service(), s = await M.open(browser, S, {...W[w], cdf: true});
    await openPost(s.page);
    assert.equal(await s.page.locator('#rmExpress:visible').count(), 0);
    assert.ok(await s.page.locator('#rmCdfManager button[data-cdf-depart]').count() >= 1, 'départs manuels');
    assert.equal(S.calls.length, 0, 'aucun départ automatique');
    await shot(s.page, `b3b-manager-poste-${w}`);
    await s.done();
  });
  await check('ON rôle non Responsable (Réception) : aucun Poste, aucun import CDF (rôles conservés)', async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true, role: 'reception'});
    assert.equal(await s.page.getByRole('button', {name: 'Mode Coup de feu', exact: true}).count(), 0);
    assert.equal(await post(s.page).count(), 0); assert.deepEqual(cdfFiles(s), []);
    await s.done();
  });
  for (const w of [1440, 390]) await checkHost(`(${w}) ON départ versionné : 1 appel quick_release_v1 (version + tables exactes), reçu, « Annuler » seulement sur projection exacte, undo avec la version renvoyée`, async () => {
    const S = M.service(), s = await M.open(browser, S, {...W[w], cdf: true}), page = s.page;
    await openPost(page);
    const before = S.rows.find(r => r.n === 1).version;
    await confirm(page, ROW(1));
    await toast(page).waitFor();
    assert.equal(releases(S).length, 1);
    assert.equal(releases(S)[0].p_expected_version, before); assert.deepEqual(releases(S)[0].p_table_ids, [M.uuid('8000', 101)]);
    await undoBtn(page).waitFor();                                           // projection exacte publiée par l'hôte
    await shot(page, `b3b-manager-annuler-${w}`);
    const returned = S.rows.find(r => r.n === 1).version;
    await undoBtn(page).click();
    for (let t = 0; t < 30 && undos(S).length < 1; t++) await page.waitForTimeout(100);   // aller-retour exposeFunction borné (3 s)
    assert.equal(undos(S).length, 1, 'appel d’annulation — message affiché : ' + await post(page).locator('[data-cdf="toasts"]').innerText().catch(() => '?'));
    assert.equal(undos(S)[0].p_expected_version, returned, 'reçu exact');
    assert.equal(S.rows.find(r => r.n === 1).status, 'seated');
    assert.deepEqual(s.writes, [], 'aucune autre écriture (pas de statut seul)');
    await s.done();
  });
  await checkHost('ON fenêtre d’annulation : « Annuler » retiré à 7 s (UI), aucun appel d’annulation', async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true}), page = s.page;
    await openPost(page); await confirm(page, ROW(2)); await undoBtn(page).waitFor();
    await page.waitForTimeout(7300);                                          // temps réel : fenêtre UI de 7 s
    assert.equal(await undoBtn(page).count(), 0); assert.equal(undos(S).length, 0);
    await s.done();
  });
  await check('ON quick_release NON annoncé par le serveur : départ refusé (fail closed), AUCUN appel, aucun repli statut seul', async () => {
    const S = M.service({quick: false}), s = await M.open(browser, S, {fakeClock: true, cdf: true}), page = s.page;
    await openPost(page);
    // Aucun bouton de départ actionnable (le contrôleur refuse « atomic ») ; lignes installées toujours visibles.
    assert.equal(await page.locator('#rmCdfManager button[data-cdf-depart]:not([disabled])').count(), 0);
    assert.match(await post(page).innerText(), /Client Fictif Un/);
    await page.clock.runFor(31000); await page.waitForTimeout(200);
    assert.equal(S.calls.length, 0); assert.deepEqual(s.writes, [], 'change_reservation_status_v3 jamais appelé');
    await shot(page, 'b3b-manager-sans-chemin-versionne-1440');
    await s.done();
  });
  await checkHost('ON deux appareils sur la même table (A puis B avec version périmée) : un seul départ serveur, B refusé sans nouvel essai', async () => {
    const S = M.service(), a = await M.open(browser, S, {fakeClock: true, cdf: true}), b = await M.open(browser, S, {fakeClock: true, cdf: true, width: 390});
    await openPost(a.page); await openPost(b.page);
    await dep(b.page, ROW(3)).click();                                       // B ouvre la confirmation (version v)
    await confirm(a.page, ROW(3)); await toast(a.page).waitFor();            // A libère (version v → v')
    await b.page.locator('#rmCdfManager [data-cdf="sheet-confirm"]').click(); await b.page.waitForTimeout(400);
    assert.equal(releases(S).length, 2, 'deux demandes'); assert.equal(S.writes, 1, 'un seul départ serveur');
    assert.match(await post(b.page).innerText(), /plus installé|changé/i);
    await b.page.clock.runFor(4000); assert.equal(releases(S).length, 2, 'aucun nouvel essai');
    await a.done(); await b.done();
  });
  await checkHost('ON ligne périmée (version changée ailleurs, sans poussée) : refus serveur 40001, un seul appel, aucun nouvel essai', async () => {
    const S = M.service(), s = await M.open(browser, S, {fakeClock: true, cdf: true}), page = s.page;
    await openPost(page);
    S.rows.find(r => r.n === 2).version = M.uuid('9000', 777);              // modifiée par un autre poste
    await confirm(page, ROW(2)); await page.waitForTimeout(400);
    assert.equal(releases(S).length, 1); assert.equal(S.writes, 0);
    await page.clock.runFor(4000); assert.equal(releases(S).length, 1);
    await s.done();
  });
  await checkHost(`ON réponse perdue (incertain) : « À vérifier », aucun départ ni undo ; ${MARKER ? 'resync REFUSÉE (réponse ignorée, même contenu ignoré) puis APPLIQUÉE (marqueur) ⇒ levée' : 'SANS marqueur d’application hôte : resync refusée (aucun bouton, aucune preuve)'}`, async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true}), page = s.page;
    await openPost(page);
    S.mode = 'network'; await confirm(page, ROW(1)); await banner(page).waitFor();
    S.mode = 'ok';
    assert.equal(await dep(page, ROW(2)).isEnabled().catch(() => false), false, 'aucun nouveau départ');
    await shot(page, 'b3b-manager-a-verifier-1440');
    if (!MARKER) {
      assert.equal(await page.evaluate(() => window.RestoSharedApplicationContract), undefined, 'hôte actuel : aucun marqueur');
      assert.equal(await banner(page).locator('[data-cdf="resync"]').count(), 0, 'aucune resynchronisation offerte sans marqueur');
      await M.push(page); await page.waitForTimeout(300);
      assert.equal(await banner(page).count(), 1); assert.equal(releases(S).length, 1); assert.equal(undos(S).length, 0);
      return s.done();
    }
    S.regress = true; const seq0 = S.seq;
    await banner(page).locator('[data-cdf="resync"]').click(); await page.waitForTimeout(400);
    assert.equal(await banner(page).count(), 1, 'réponse ignorée : aucune preuve');
    S.regress = false; S.regressSame = true;
    await banner(page).locator('[data-cdf="resync"]').click(); await page.waitForTimeout(400);
    assert.equal(await banner(page).count(), 1, 'réponse ignorée au contenu identique : aucune preuve');
    S.regressSame = false;
    await banner(page).locator('[data-cdf="resync"]').click(); await banner(page).waitFor({state: 'detached'});
    assert.ok(S.seq > seq0);
    assert.equal(await dep(page, ROW(2)).isEnabled(), true, 'preuve appliquée : départs rétablis');
    assert.equal(releases(S).length, 1, 'aucune réémission'); assert.equal(undos(S).length, 0);
    await s.done();
  });
  await checkHost('ON poussée temps réel seule (sans geste) : jamais une preuve, « À vérifier » conservé', async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true}), page = s.page;
    await openPost(page);
    S.mode = 'network'; await confirm(page, ROW(1)); await banner(page).waitFor(); S.mode = 'ok';
    await M.push(page); await page.waitForTimeout(300); await M.push(page); await page.waitForTimeout(300);
    assert.equal(await banner(page).count(), 1);
    await s.done();
  });
  await check('ON révocation / changement de compte (nouveau contexte serveur) : Poste fermé, aucune réouverture sans geste', async () => {
    const S = M.service(), s = await M.open(browser, S, {fakeClock: true, cdf: true}), page = s.page;
    await openPost(page);
    await page.evaluate(() => { window.RestoNotificationContext = Object.freeze({...window.RestoNotificationContext}); dispatchEvent(new Event('restomanager:notification-context')); });
    await page.waitForTimeout(200);
    assert.equal(await post(page).count(), 0);
    await page.clock.runFor(31000); await page.waitForTimeout(200);
    assert.equal(await post(page).count(), 0); assert.equal(await page.locator('#rmExpress:visible').count(), 0);
    await s.done();
  });
  await checkHost('ON rechargement complet après un départ : projection serveur « libérée », aucun double départ', async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true}), page = s.page;
    await openPost(page); await confirm(page, ROW(1)); await toast(page).waitFor();
    await page.reload(); await page.waitForFunction(() => window.RestoSharedDataLoaded === true && !!window.RestoPlacement);
    const welcome = page.locator('#restoTourWelcome');
    if (await welcome.isVisible() && await welcome.getAttribute('inert') === null) await page.getByRole('button', {name: 'Plus tard', exact: true}).click();
    await openPost(page);
    assert.equal(await page.locator(`#rmCdfManager button[data-cdf-depart="${ROW(1)}"]`).count(), 0, 'plus de départ sur la ligne libérée');
    assert.equal(releases(S).length, 1); assert.equal(S.writes, 1);
    await s.done();
  });
  await check('ON double geste pendant l’import : UN seul Poste monté', async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true, hold: true}), page = s.page;
    await M.launch(page); await M.launch(page).catch(() => {});
    await page.waitForTimeout(200); s.release(); await feed(page).waitFor(); await page.waitForTimeout(300);
    assert.equal(await post(page).count(), 1);
    await s.done();
  });
  await check('ON contexte changé pendant l’import : rien monté, aucun Express', async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true, hold: true}), page = s.page;
    await M.launch(page); await page.waitForTimeout(200);
    await page.evaluate(() => { window.RestoNotificationContext = Object.freeze({...window.RestoNotificationContext}); dispatchEvent(new Event('restomanager:notification-context')); });
    s.release(); await page.waitForTimeout(600);
    assert.equal(await post(page).count(), 0); assert.equal(await page.locator('#rmExpress:visible').count(), 0);
    await s.done();
  });
  await check('ON module indisponible : rien n’est ouvert (aucun repli Express ni statut seul)', async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true, broken: true}), page = s.page;
    await M.launch(page); await page.waitForTimeout(600);
    assert.equal(await post(page).count(), 0); assert.equal(await page.locator('#rmExpress:visible').count(), 0);
    await s.done();
  });
  await check('ON contrôleur ancien resté en cache (sans garantie atomicOnly) : rien monté, aucun Express, aucun appel', async () => {
    const stale = require('node:child_process').execFileSync('git', ['show', 'a1281c839f880cf63ae62cb44e5a49adfc36f30d:ui/coupdefeu/cdf-release.mjs'], {cwd: path.resolve(__dirname, '../..'), encoding: 'utf8'});
    assert.doesNotMatch(stale, /atomicOnly/);
    const S = M.service({quick: false}), s = await M.open(browser, S, {cdf: true, staleRelease: stale}), page = s.page;
    await M.launch(page); await page.waitForTimeout(800);
    assert.equal(await post(page).count(), 0); assert.equal(await page.locator('#rmExpress:visible').count(), 0);
    assert.equal(S.calls.length, 0); assert.deepEqual(s.writes, []);
    await s.done();
  });
  await check('ON « Mode complet » : retour au Manager, Poste démonté, Manager inerte pendant le Poste puis rétabli, focus rendu', async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true}), page = s.page;
    await openPost(page);
    assert.equal(await page.evaluate(() => [...document.body.children].filter(n => n.id !== 'rmCdfManager' && n.tagName !== 'SCRIPT').every(n => n.inert)), true, 'Manager inerte dessous');
    await page.locator('#rmCdfManager a[href="#rm-mode-complet"]:visible').first().click();
    assert.equal(await post(page).count(), 0);
    assert.equal(await page.evaluate(() => [...document.body.children].some(n => n.inert)), false, 'Manager rétabli');
    assert.equal(await page.locator('.sidebar .rmExpressLaunch').evaluate(b => b === document.activeElement), true, 'focus rendu au bouton');
    await s.done();
  });
  await browser.close(); M.server.close();
  console.log(results.join('\n'));
  console.log(`# pass ${results.length - failures}\n# fail ${failures}`);
  process.exitCode = failures ? 1 : 0;
})();
