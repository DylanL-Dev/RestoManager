'use strict';
// LF-CDF-01 B3bR1 — probes réels demandés en revue, dans le VRAI Manager (v3-connected.html), service fictif.
//  1. remontage : la première lecture suffisante lève la nouvelle dette (séquence monotone fenêtre/registre) ;
//  2. marqueur d'application : réponse ignorée au contenu identique, A→B→A pendant l'attente ⇒ aucune preuve ;
//  3. navigation pendant l'import du Poste ⇒ geste annulé, nouveau geste explicite fonctionne ;
//  4. même utilisateur, nouvelle session (session_id) ⇒ Poste fermé / non monté ; session illisible ⇒ rien ;
//  + Échap, thème sombre.
// Candidat (hôte actuel, sans marqueur) : probes 1–2 vérifient le refus (fail closed).
// B3B_MARQUEUR=1 : arbre JETABLE où la proposition hôte est appliquée ; probes 1–2 complets.
// Usage : CHROMIUM_PATH=/opt/pw-browsers/chromium [B3B_MARQUEUR=1] node tests/browser/cdf-b3br1-probes.cjs
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const {chromium} = require('playwright');
const M = require('./fixtures/cdf-b3b-manager.cjs');
// RACCORD (#467) : les propositions hôte sont intégrées au dépôt ⇒ les cas « hôte » tournent toujours.
const MARKER = true;
const ART = process.env.BROWSER_ARTIFACTS || path.resolve(__dirname, '../../test-results/cdf-b3br1-probes');
fs.mkdirSync(ART, {recursive: true});
const results = []; let failures = 0;
async function check(name, fn) { try { await fn(); results.push('ok - ' + name); } catch (e) { failures++; results.push('not ok - ' + name + '\n  ' + String(e.stack || e).split('\n').slice(0, 5).join('\n  ')); } }
// B3bR2 : sans les propositions hôte (commit lié à la session), le candidat REFUSE tout départ (fail closed) ;
// les tests qui exigent un départ ne tournent qu'en arbre jetable (B3B_MARQUEUR=1) et sont comptés « skip » ici.
const checkHost = (name, fn) => MARKER ? check(name, fn) : (results.push('skip - ' + name + ' [propositions hôte requises : vérifié en arbre jetable]'), undefined);
const shot = (page, name) => page.screenshot({path: path.join(ART, name + '.png')});
const post = page => page.locator('#rmCdfManager');
const feed = page => page.locator('#rmCdfManager #cdf-feed');
const dep = (page, id) => page.locator(`#rmCdfManager button[data-cdf-depart="${id}"]:visible`).first();
const banner = page => page.locator('#rmCdfManager [data-cdf="resync-banner"]');
const resyncBtn = page => banner(page).locator('[data-cdf="resync"]');
const ROW = n => M.uuid('8000', 200 + n);
const releases = S => S.calls.filter(c => !c.p_undo);
async function openPost(page) { await M.launch(page); await feed(page).waitFor(); }
async function confirm(page, id) { await dep(page, id).click(); await page.locator('#rmCdfManager [data-cdf="sheet-confirm"]').click(); }
async function uncertain(page, S, n) { S.mode = 'network'; await confirm(page, ROW(n)); await banner(page).waitFor(); S.mode = 'ok'; }
async function leave(page) { await page.locator('#rmCdfManager a[href="#rm-mode-complet"]:visible').first().click(); await post(page).waitFor({state: 'detached'}); }
const newSession = (page, sid, event) => page.evaluate(([sid, event]) => window.__b3bNewSession(sid, event), [sid, event]);

(async () => {
  await M.listen();
  const browser = await chromium.launch({headless: true, ...(process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {})});

  // --- 1. Remontage -----------------------------------------------------------------------------------
  await checkHost(MARKER ? 'P1 remontage : dette levée au 1er montage, puis fermer/remonter + nouvelle dette ⇒ la PREMIÈRE resync appliquée suffit (un seul clic)'
    : 'P1 remontage sans marqueur hôte : aucune resync offerte, ni au 1er montage ni après remontage (fail closed)', async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true}), page = s.page;
    await openPost(page); await uncertain(page, S, 1);
    if (!MARKER) {
      assert.equal(await resyncBtn(page).count(), 0);
      await leave(page); await openPost(page);
      assert.equal(await banner(page).count(), 1, 'la dette du registre fenêtre survit au remontage');
      assert.equal(await resyncBtn(page).count(), 0);
      return s.done();
    }
    await resyncBtn(page).click(); await banner(page).waitFor({state: 'detached'});
    await leave(page); await openPost(page);
    await uncertain(page, S, 2);
    const reads = S.seq;
    await resyncBtn(page).click();
    await banner(page).waitFor({state: 'detached', timeout: 3000});
    assert.equal(S.seq, reads + 1, 'une seule lecture');
    assert.equal(await dep(page, ROW(3)).isEnabled(), true);
    await s.done();
  });

  // --- 2. Marqueur d'application ----------------------------------------------------------------------
  if (MARKER) {
    await check('P2 réponse ignorée par l’hôte au CONTENU IDENTIQUE à l’affichage : aucune preuve (compteur d’application inchangé)', async () => {
      const S = M.service(), s = await M.open(browser, S, {cdf: true}), page = s.page;
      await openPost(page); await uncertain(page, S, 1);
      const before = await page.evaluate(() => window.RestoSharedApplied.seq);
      S.regressSame = true;
      await resyncBtn(page).click(); await page.waitForTimeout(500);
      assert.equal(await page.evaluate(() => window.RestoSharedApplied.seq), before, 'rien appliqué');
      assert.equal(await banner(page).count(), 1, 'aucune preuve');
      S.regressSame = false;
      await resyncBtn(page).click(); await banner(page).waitFor({state: 'detached'});
      await s.done();
    });
    await check('P2 contexte A→B→A PENDANT l’attente de la lecture : aucune preuve ; Poste fermé ; au nouveau geste la dette est toujours là', async () => {
      const S = M.service(), s = await M.open(browser, S, {cdf: true}), page = s.page;
      await openPost(page); await uncertain(page, S, 1);
      let release; S.readGate = new Promise(r => { release = r; });
      await resyncBtn(page).click(); await page.waitForTimeout(150);
      await page.evaluate(() => { const A = window.RestoNotificationContext;
        window.RestoNotificationContext = Object.freeze({...A, userId: A.userId + '-b'}); dispatchEvent(new Event('restomanager:notification-context'));
        window.RestoNotificationContext = A; dispatchEvent(new Event('restomanager:notification-context')); });
      release(); await page.waitForTimeout(500);
      assert.equal(await post(page).count(), 0, 'Poste fermé au changement de contexte');
      await openPost(page);
      assert.equal(await banner(page).count(), 1, 'la lecture en vol n’a rien prouvé');
      await s.done();
    });
    await check('P2 session renouvelée par l’hôte (proposition) pendant l’attente : aucune preuve', async () => {
      const S = M.service(), s = await M.open(browser, S, {cdf: true}), page = s.page;
      await openPost(page); await uncertain(page, S, 1);
      let release; S.readGate = new Promise(r => { release = r; });
      await resyncBtn(page).click(); await page.waitForTimeout(150);
      await newSession(page, 'session-fictive-2');
      release(); await page.waitForTimeout(500);
      assert.equal(await post(page).count(), 0);
      await openPost(page); assert.equal(await banner(page).count(), 1);
      await s.done();
    });
  }

  // --- 3. Navigation pendant l'import -----------------------------------------------------------------
  for (const w of [1440, 390]) await check(`(${w}) P3 navigation du Manager PENDANT l’import du Poste : geste annulé (rien monté sur l’écran suivant) ; nouveau geste explicite ⇒ Poste`, async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true, hold: true, width: w}), page = s.page;
    await M.launch(page); await page.waitForTimeout(150);
    if (w < 900) { await page.locator('#mobileAccountToggle').click().catch(() => {}); await page.keyboard.press('Escape').catch(() => {}); }
    await page.evaluate(() => { location.hash = '#reservations'; });
    await page.waitForFunction(() => !document.getElementById('reservations')?.hidden);
    s.release(); await page.waitForTimeout(700);
    assert.equal(await post(page).count(), 0, 'rien monté après navigation');
    assert.equal(await page.locator('#rmExpress:visible').count(), 0);
    await openPost(page);
    assert.equal(await post(page).count(), 1);
    await s.done();
  });

  // --- 4. Session d'authentification ------------------------------------------------------------------
  await check(`P4 même utilisateur, NOUVELLE session (session_id) Poste ouvert : Poste fermé (contexte hôte inchangé, contrat #467 ; garde locale + époque), aucune réouverture seule ; nouveau geste ⇒ Poste`, async () => {
    const S = M.service(), s = await M.open(browser, S, {fakeClock: true, cdf: true}), page = s.page;
    await openPost(page);
    const ctx0 = await page.evaluate(() => { window.__ctx0 = window.RestoNotificationContext; return true; });
    await newSession(page, 'session-fictive-2');
    await page.waitForTimeout(200);
    assert.equal(await post(page).count(), 0);
    const same = await page.evaluate(() => window.RestoNotificationContext === window.__ctx0);
    // RACCORD : #467 fige le contexte pour la même personne (rm-daily-menu-ui) ⇒ inchangé ; la garde de session ferme le Poste
    // et le commit lié relit le session_id du jeton envoyé.
    assert.equal(same, true, 'contexte hôte inchangé (contrat #467)');
    await page.clock.runFor(31000); await page.waitForTimeout(200);
    assert.equal(await post(page).count(), 0);
    await openPost(page);
    assert.equal(await post(page).count(), 1, 'nouvelle session : nouveau geste fonctionne');
    void ctx0; await s.done();
  });
  await check('P4 rafraîchissement du jeton (même session_id) : Poste conservé', async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true}), page = s.page;
    await openPost(page);
    await newSession(page, 'session-fictive-1', 'TOKEN_REFRESHED'); await page.waitForTimeout(200);
    assert.equal(await post(page).count(), 1);
    await s.done();
  });
  await check('P4 nouvelle session PENDANT l’import : rien monté ; nouveau geste ⇒ Poste', async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true, hold: true}), page = s.page;
    await M.launch(page); await page.waitForTimeout(150);
    await newSession(page, 'session-fictive-2');
    s.release(); await page.waitForTimeout(700);
    // Session lue au geste (avant les imports retenus) ≠ session au montage ⇒ rien n'est monté.
    assert.equal(await post(page).count(), 0);
    await openPost(page); assert.equal(await post(page).count(), 1);
    await s.done();
  });
  await check('P4 session sans session_id lisible : rien monté (fail closed), aucun Express', async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true, sid: ''}), page = s.page;
    await M.launch(page); await page.waitForTimeout(700);
    assert.equal(await post(page).count(), 0); assert.equal(await page.locator('#rmExpress:visible').count(), 0);
    await s.done();
  });
  await check('P4 déconnexion (SIGNED_OUT) Poste ouvert : Poste fermé', async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true}), page = s.page;
    await openPost(page);
    await newSession(page, 'session-fictive-1', 'SIGNED_OUT'); await page.waitForTimeout(200);
    assert.equal(await post(page).count(), 0);
    await s.done();
  });

  // --- Échap, thème sombre ----------------------------------------------------------------------------
  await checkHost('Échap : avec la confirmation ouverte, ferme SEULEMENT la confirmation ; ensuite ferme le Poste, focus rendu', async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true}), page = s.page;
    await openPost(page);
    await dep(page, ROW(1)).click(); await page.locator('#rmCdfManager dialog[data-cdf="sheet"][open]').waitFor();
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    assert.equal(await page.locator('#rmCdfManager dialog[open]').count(), 0); assert.equal(await post(page).count(), 1);
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    assert.equal(await post(page).count(), 0);
    assert.equal(await page.locator('.sidebar .rmExpressLaunch').evaluate(b => b === document.activeElement), true);
    assert.equal(S.calls.length, 0);
    await s.done();
  });
  for (const w of [1440, 390]) await check(`(${w}) thème sombre : Poste lisible (capture)`, async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true, width: w, theme: 'dark'}), page = s.page;
    await openPost(page);
    assert.equal(await post(page).getAttribute('data-theme'), 'dark');
    await shot(page, `b3br1-manager-sombre-${w}`);
    await s.done();
  });

  await browser.close(); M.server.close();
  console.log(results.join('\n'));
  console.log(`# pass ${results.length - failures}\n# fail ${failures}`);
  process.exitCode = failures ? 1 : 0;
})();
