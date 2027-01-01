'use strict';
// LF-CDF-01 B3bR2 — vrai Manager (v3-connected.html), service fictif, activation SYNTHÉTIQUE locale uniquement.
// Sécurité : chaque envoi (départ, annulation) lié à la session exacte ; sinon refus, rien n'est envoyé.
// Sans les propositions hôte (candidat) : tout départ refusé avec un message explicite (fail closed).
// B3B_MARQUEUR=1 : arbre JETABLE avec les deux propositions hôte (marqueur + commit lié).
// UX (Emma) : alerte critique collante, sortie explicite, carte latérale non ambiguë, navigation en plein écran,
// option de thème < 900 px, refus de session signalé, focus initial sur une région focalisable.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const {chromium} = require('playwright');
const M = require('./fixtures/cdf-b3b-manager.cjs');
// RACCORD (#467) : les propositions hôte sont intégrées au dépôt ⇒ les cas « hôte » tournent toujours.
const MARKER = true;
const ART = process.env.BROWSER_ARTIFACTS || path.resolve(__dirname, '../../test-results/cdf-b3br2-probes');
fs.mkdirSync(ART, {recursive: true});
const results = []; let failures = 0;
async function check(name, fn) { try { await fn(); results.push('ok - ' + name); } catch (e) { failures++; results.push('not ok - ' + name + '\n  ' + String(e.stack || e).split('\n').slice(0, 5).join('\n  ')); } }
const only = (cond, name, fn) => cond ? check(name, fn) : (results.push('skip - ' + name + (MARKER ? ' [candidat seulement]' : ' [propositions hôte requises : arbre jetable]')), undefined);
const shot = (page, name) => page.screenshot({path: path.join(ART, name + '.png')});
const post = page => page.locator('#rmCdfManager');
const feed = page => page.locator('#rmCdfManager #cdf-feed');
const dep = (page, id) => page.locator(`#rmCdfManager button[data-cdf-depart="${id}"]:visible`).first();
const banner = page => page.locator('#rmCdfManager [data-cdf="resync-banner"]');
const undoBtn = page => page.locator('#rmCdfManager [data-cdf="toasts"] [data-cdf-undo]');
const ROW = n => M.uuid('8000', 200 + n);
const releases = S => S.calls.filter(c => !c.p_undo), undos = S => S.calls.filter(c => c.p_undo);
const uuidOf = sid => `00000000-0000-4000-8000-${[...sid].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(16).padStart(12, '0')}`;
async function openPost(page) { await M.launch(page); await feed(page).waitFor(); }
async function sheet(page, id) { await dep(page, id).click(); return page.locator('#rmCdfManager [data-cdf="sheet-confirm"]'); }
const silentReauth = (page, sid) => page.evaluate(sid => { window.__b3bSid = sid; }, sid);   // aucun événement
const emit = (page, event = 'SIGNED_IN') => page.evaluate(e => window.__b3bNewSession(window.__b3bSid, e), event);
const SIZES = {desktop: {width: 1440}, tablette: {width: 820, height: 1180}, mobile: {width: 390}};

(async () => {
  await M.listen();
  const browser = await chromium.launch({headless: true, ...(process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {})});

  // --- Sécurité : candidat sans commit lié ------------------------------------------------------------
  for (const w of [1440, 390]) await check(`(${w}) S0 hôte sans commit lié (simulé) : aucun départ proposé ni envoyé, raison explicite`, async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true, width: w, noBound: true}), page = s.page;
    await openPost(page);
    assert.equal(await page.locator('#rmCdfManager button[data-cdf-depart]:not([disabled])').count(), 0, 'aucun départ actionnable');
    assert.equal(S.calls.length, 0); assert.deepEqual(S.bearers ?? [], []);
    // B3bR3 : raison distincte « raccord absent » (la session est valide ici).
    assert.match(await post(page).innerText(), /raccord serveur sécurisé n’est pas encore installé/, 'raison affichée');
    await shot(page, `b3br2-candidat-refus-${w}`); await s.done();
  });

  // --- Sécurité : avec propositions (arbre jetable) ---------------------------------------------------
  await only(MARKER, 'S1 départ : UN envoi, avec le bearer de la session EXACTE (session_id du ticket)', async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true}), page = s.page;
    await openPost(page); await (await sheet(page, ROW(1))).click(); await undoBtn(page).waitFor();
    assert.equal(releases(S).length, 1); assert.deepEqual(S.bearers, [uuidOf('session-fictive-1')]);
    await s.done();
  });
  await only(MARKER, 'S2 réauthentification même compte SANS événement avant la confirmation : rien envoyé, raison explicite', async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true}), page = s.page;
    await openPost(page); const ok = await sheet(page, ROW(1));
    await silentReauth(page, 'session-fictive-2'); await ok.click(); await page.waitForTimeout(400);
    assert.equal(S.calls.length, 0, 'aucun appel'); assert.deepEqual(S.bearers ?? [], []);
    assert.match(await post(page).innerText(), /session de connexion ne peut pas être vérifiée/);
    await s.done();
  });
  await only(MARKER, 'S3 événement RETARDÉ : réauth silencieuse, geste refusé (rien envoyé), puis l’événement arrive ⇒ Poste fermé', async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true}), page = s.page;
    await openPost(page); await silentReauth(page, 'session-fictive-2');
    await (await sheet(page, ROW(1))).click(); await page.waitForTimeout(300);
    assert.equal(S.calls.length, 0);
    await emit(page); await post(page).waitFor({state: 'detached'});
    assert.equal(S.calls.length, 0); await s.done();
  });
  await only(MARKER, 'S4 envoi EN ATTENTE puis nouvelle session (événement) avant la réponse tardive : aucun reçu, aucune annulation', async () => {
    const S = M.service(); let release; S.hold = new Promise(r => { release = r; });
    const s = await M.open(browser, S, {cdf: true}), page = s.page;
    await openPost(page); await (await sheet(page, ROW(1))).click();
    await page.waitForFunction(() => true); while (!S.calls.length) await page.waitForTimeout(50);
    await silentReauth(page, 'session-fictive-2'); await emit(page); release(); await page.waitForTimeout(500);
    assert.equal(releases(S).length, 1); assert.equal(undos(S).length, 0);
    assert.equal(await undoBtn(page).count(), 0, 'aucun « Annuler »'); await s.done();
  });
  await only(MARKER, 'S5 réponse tardive, session changée SANS événement pendant l’attente : reçu non utilisable, annulation non envoyée', async () => {
    const S = M.service(); let release; S.hold = new Promise(r => { release = r; });
    const s = await M.open(browser, S, {cdf: true}), page = s.page;
    await openPost(page); await (await sheet(page, ROW(1))).click();
    while (!S.calls.length) await page.waitForTimeout(50);
    await silentReauth(page, 'session-fictive-2'); release(); await page.waitForTimeout(300);
    if (await undoBtn(page).count()) { await undoBtn(page).click(); await page.waitForTimeout(400); }
    assert.equal(undos(S).length, 0, 'aucune annulation envoyée avec un autre bearer');
    assert.deepEqual(S.bearers, [uuidOf('session-fictive-1')]); await s.done();
  });
  await only(MARKER, 'S6 annulation avec la session exacte : envoyée avec le MÊME bearer que le départ', async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true}), page = s.page;
    await openPost(page); await (await sheet(page, ROW(1))).click(); await undoBtn(page).click();
    while (undos(S).length < 1) await page.waitForTimeout(50);
    assert.deepEqual(S.bearers, [uuidOf('session-fictive-1'), uuidOf('session-fictive-1')]); await s.done();
  });
  await check('S7 jeton expiré (exp passé) : rien monté, refus signalé', async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true}), page = s.page;
    await page.evaluate(() => { window.__b3bExpIn = -60; }); await M.launch(page);
    await page.locator('#rmCdfNotice').waitFor();
    assert.equal(await post(page).count(), 0); assert.equal(S.calls.length, 0); await s.done();
  });

  // --- UX (Emma) ----------------------------------------------------------------------------------------
  await check('U1 session illisible : refus SIGNALÉ (role=alert), rien monté, aucun Express ; retiré au geste suivant', async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true, sid: ''}), page = s.page;
    await M.launch(page); const n = page.locator('#rmCdfNotice[role="alert"]'); await n.waitFor();
    assert.match(await n.innerText(), /session de connexion ne peut pas être vérifiée/);
    assert.equal(await post(page).count(), 0); assert.equal(await page.locator('#rmExpress:visible').count(), 0);
    await shot(page, 'b3br2-session-illisible-390'.replace('390', '1440')); await s.done();
  });
  for (const [label, size] of Object.entries(SIZES)) for (const theme of ['light', 'dark'])
    await check(`U2 (${label}, ${theme === 'dark' ? 'sombre' : 'clair'}) focus initial sur la région « Coup de feu » (tabindex −1), option de thème visible, navigation visible en plein écran (≥ 420 px)`, async () => {
      const S = M.service(), s = await M.open(browser, S, {cdf: true, ...size, theme}), page = s.page;
      await openPost(page);
      assert.equal(await page.evaluate(() => document.activeElement?.dataset?.cdf), 'cmd');
      assert.equal(await page.evaluate(() => document.activeElement.tabIndex), -1);
      assert.ok(await page.locator('#rmCdfManager [data-cdf="theme"]').isVisible(), 'option de thème');
      if (label === 'mobile') assert.equal(await page.locator('#rmCdfManager [data-cdf="fs"]').isVisible(), false, 'plein écran retiré < 420 px');
      else {
        await page.locator('#rmCdfManager [data-cdf="fs"]').click();
        assert.equal(await post(page).getAttribute('data-fs'), 'true');
        assert.ok(await page.locator('#rmCdfManager .seg').isVisible(), '.seg visible en plein écran');
      }
      await shot(page, `b3br2-${label}-${theme}`); await s.done();
    });
  for (const w of [1440, 820, 390]) await only(MARKER, `(${w}) U3 « À vérifier » : alerte collante visible après défilement ; carte latérale précise la libération non confirmée`, async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true, width: w, ...(w === 820 ? {height: 1180} : {})}), page = s.page;
    await openPost(page); S.mode = 'network'; await (await sheet(page, ROW(1))).click(); await banner(page).waitFor(); S.mode = 'ok';
    await page.mouse.wheel(0, 2500); await page.waitForTimeout(300);
    const box = await banner(page).boundingBox(), vh = page.viewportSize().height;
    assert.ok(box && box.y >= 0 && box.y < vh * 0.6, `alerte dans la vue (y=${box?.y})`);
    assert.ok(await page.locator('#rmCdfManager [data-cdf="side-uncertain"]').count() >= 1, 'précision carte latérale');
    await shot(page, `b3br2-a-verifier-collant-${w}`); await s.done();
  });
  await only(MARKER, 'U4 hôte sans marqueur d’application : l’alerte offre une sortie claire « Recharger le plan » (relecture complète)', async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true, noMarker: true}), page = s.page;
    await openPost(page); S.mode = 'network'; await (await sheet(page, ROW(1))).click(); await banner(page).waitFor(); S.mode = 'ok';
    assert.equal(await banner(page).locator('[data-cdf="resync"]').count(), 0);
    const reload = banner(page).locator('[data-cdf="reload"]'); assert.ok(await reload.isVisible());
    await shot(page, 'b3br2-sans-marqueur-recharger-1440');
    await Promise.all([page.waitForEvent('load'), reload.click()]);
    assert.equal(await post(page).count(), 0, 'page rechargée, Poste fermé'); assert.equal(releases(S).length, 1); await s.done();
  });

  await browser.close(); M.server.close();
  console.log(results.join('\n'));
  const n = k => results.filter(r => r.startsWith(k)).length;
  console.log(`# ok ${n('ok - ')} · échecs ${failures} · skip ${n('skip - ')}`);
  process.exitCode = failures ? 1 : 0;
})();
