'use strict';
// LF366 — présentation V2 du poste employé : vraie page, passerelle fictive, aucun réseau distant.
// Lancer : node tests/browser/rm-station-v2.cjs [filtre]   (captures si BROWSER_ARTIFACTS est défini)
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { chromium } = require('playwright');
const F = require('./fixtures/rm-station-service.cjs');
const axe = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8'), out = process.env.BROWSER_ARTIFACTS, only = process.argv[2] ?? '';
const start = async (b, options = {}, V = F.venue()) => ({ V, ...await F.open(b, V, { ui: 'v2', ...options }) });
const app = page => page.locator('.stn2-app'), side = page => page.locator('.stn2-side'), card = (page, n) => page.locator(`.stn2-grid [data-card="t${n}"].rmtv-tb`);
const act = (page, name) => page.locator(`[data-rmemp-action="${name}"]`), state = (page, n, label) => card(page, n).locator('.rmtv-st').getByText(label, { exact: true }).waitFor(), body = page => page.evaluate(() => document.body.innerHTML);
const writes = V => V.calls.filter(c => c[0] === 'action').map(c => c[1] + ':' + c[2]), mode = (page, m) => page.locator(`.stn2-nav [data-mode="${m}"]`).click();
const poll = async (page, V) => { const n = V.calls.filter(c => c[0] === 'snapshot').length; while (V.calls.filter(c => c[0] === 'snapshot').length < n + 2) await page.waitForTimeout(100); await page.waitForTimeout(120); };
const v2Files = files => files.filter(f => f.includes('employee-v2'));
async function classic(page) { await page.getByRole('button', { name: 'Ouvrir le plan Live Floor' }).waitFor(); assert.equal(await app(page).count(), 0); await page.getByRole('button', { name: 'Je l’accompagne' }).first().waitFor(); }

/** Géométrie : aucun débordement, cibles, en-tête compact, contenu utile, aucun chevauchement de la barre. */
const geometry = page => page.evaluate(() => {
  const bad = [], W = innerWidth, H = innerHeight, shown = e => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden' && !e.closest('[inert], [aria-hidden="true"]'), box = e => e.getBoundingClientRect(), text = e => (e.getAttribute('aria-label') || e.innerText || e.name || e.tagName).replace(/\s+/g, ' ').slice(0, 50);
  if (document.documentElement.scrollWidth > W) bad.push('page plus large de ' + (document.documentElement.scrollWidth - W));
  const main = document.querySelector('.stn2-main');
  if (main && shown(main)) {
    if (main.scrollWidth > main.clientWidth + 1) bad.push('service plus large de ' + (main.scrollWidth - main.clientWidth));
    const top = box(document.querySelector('.stn2-top')), room = box(main);
    if (top.height > 66) bad.push('en-tête de ' + top.height); if (room.height < H * (H < 520 ? .7 : .75)) bad.push('contenu de ' + Math.round(room.height) + ' px sur ' + H);
  }
  const scope = document.querySelector('.stn2');
  for (const e of [...document.querySelectorAll('.stn2 :is(button, a, input:not([type=hidden])), .rmExpress :is(button, summary)')].filter(shown)) {
    if (e.closest('.stn2-veil, .rmtv-open') || e.classList.contains('rmtv-open')) continue;
    const r = box(e), min = e.matches('.stn2-t') ? 47.5 : 43.5;
    if (r.height < min || r.width < min - (e.matches('input') ? 0 : 0)) bad.push(`cible ${text(e)} ${r.width.toFixed(0)}×${r.height.toFixed(0)}`);
    if (e.scrollWidth > e.clientWidth + 1 && !e.matches('input, .stn2-tb') && getComputedStyle(e).overflow !== 'hidden') bad.push('libellé coupé ' + text(e));
  }
  const bar = [...scope.querySelectorAll('.stn2-top > *, .stn2-nav > *, .stn2-acts > *')].filter(e => shown(e) && !e.matches('.stn2-sp')).map(e => [e, box(e)]);
  bar.forEach(([a, x], i) => bar.slice(i + 1).forEach(([b, y]) => { if (x.right - y.left > 1 && y.right - x.left > 1 && x.bottom - y.top > 1 && y.bottom - x.top > 1) bad.push('chevauchement ' + text(a) + ' / ' + text(b)); }));
  const tables = [...document.querySelectorAll('.stn2-t')].map(e => [e, box(e)]);
  tables.forEach(([a, x], i) => tables.slice(i + 1).forEach(([b, y]) => { if (a.closest('.stn2-floor') === b.closest('.stn2-floor') && x.right - y.left > 1 && y.right - x.left > 1 && x.bottom - y.top > 1 && y.bottom - x.top > 1) bad.push('tables superposées ' + text(a) + ' / ' + text(b)); }));
  return [...new Set(bad)];
});
async function accessible(page, label) {
  if (!await page.evaluate(() => Boolean(window.axe))) await page.evaluate(axe);
  assert.deepEqual(await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(v => v.id + ' : ' + v.nodes.slice(0, 3).map(n => n.target.join(' ') + ' ' + (n.any[0]?.message ?? '')).join(' | '))), [], 'accessibilité ' + label);
}
const shot = async (page, name) => { if (out) { fs.mkdirSync(out, { recursive: true }); await page.waitForTimeout(260); await page.screenshot({ path: path.join(out, name + '.jpg'), type: 'jpeg', quality: 80 }); } };

const scenarios = {
  async 'interface actuelle par défaut'(b) {
    const { page, files, done } = await start(b, { ui: null });
    await F.login(page, 'Léa'); await classic(page); assert.deepEqual(v2Files(files), []); await done();
  },
  async 'repli par l’adresse, session gardée'(b) {
    const { V, page, files, done } = await start(b);
    await F.login(page, 'Léa'); await app(page).waitFor(); await page.locator('[data-stn="menu"]').click(); await page.getByRole('link', { name: /Affichage précédent/ }).click();
    await classic(page); assert.equal(V.calls.filter(c => c[0] === 'open').length, 1, 'aucun nouveau code demandé'); assert.match(page.url(), /poste=classique/);
    files.length = 0; await page.reload(); await classic(page); assert.deepEqual(v2Files(files), []); await done();
  },
  async 'ancien contrat serveur : interface actuelle'(b) {
    const V = F.venue(); V.legacy = true; const { page, done } = await start(b, {}, V);
    await F.login(page, 'Léa'); await classic(page); await done();
  },
  async 'serveur : accompagner, changer de table, installer, départ'(b) {
    const { V, page, done } = await start(b);
    await F.login(page, 'Léa'); assert.match(await page.locator('.stn2-me').innerText(), /Léa Exemple[\s\S]*Rang A/); assert.match(await side(page).innerText(), /Client Exemple 1[\s\S]*Fruits à coque/);
    assert.doesNotMatch(await body(page), /Client Exemple 5|Table 7\b/, 'autre rang absent');
    // Double appui : une seule prise en charge.
    await page.evaluate(() => { const e = document.querySelector('[data-id="accompany"]'); e.click(); e.click(); });
    await act(page, 'install').waitFor(); assert.deepEqual(writes(V), ['accompany:lea']);
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'J’accompagne', 'le focus suit la tâche');
    // Fermer n'annule rien : la prise en charge se reprend sans nouvelle écriture.
    await page.getByRole('button', { name: /Fermer, sans annuler/ }).click(); await act(page, 'resume-accompany').click(); await act(page, 'install').waitFor(); assert.equal(writes(V).length, 1);
    await act(page, 'offer-reassignment').click(); await page.getByRole('button', { name: /Choisir Table 2/ }).click(); await page.getByRole('button', { name: 'Installer à Table 2' }).click();
    await state(page, 2, 'Présents'); assert.deepEqual(writes(V), ['accompany:lea', 'install:lea']); assert.equal(await act(page, 'install').count(), 0);
    // Départ : jamais sans confirmation.
    await card(page, 5).locator('[data-id="check-departure"]').click(); await act(page, 'release').waitFor(); assert.equal(writes(V).length, 2);
    await page.getByRole('button', { name: 'Les clients sont encore là' }).click(); await state(page, 5, 'À vérifier');
    await card(page, 4).locator('.rmtv-open').click(); await page.locator('.rmtv-sheet').getByRole('button', { name: 'Confirmer un départ' }).click(); await act(page, 'release').click();
    await state(page, 4, 'Libre'); assert.equal(writes(V).at(-1), 'release:lea'); await done();
  },
  async 'deux postes : exclusivité et synchronisation'(b) {
    const V = F.venue(); V.ranks = false; V.wholeService = { lea: true, hugo: true };
    const one = await start(b, {}, V), two = await start(b, { width: 820, height: 1180 }, V);
    await F.login(one.page, 'Léa'); await F.login(two.page, 'Hugo');
    await one.page.locator('.rmtv-tb [data-id="accompany"]').first().click(); await act(one.page, 'install').waitFor();
    await card(two.page, 1).getByText('Un autre poste accompagne').waitFor(); assert.equal(await card(two.page, 1).locator('[data-id]').count(), 0);
    await two.page.locator('[data-panel="arrivals"]').first().click(); await side(two.page).getByText('Un autre poste accompagne ce client.').waitFor();
    await act(one.page, 'install').click(); await state(two.page, 1, 'Présents'); assert.deepEqual(writes(V), ['accompany:lea', 'install:lea']);
    // Pris ailleurs entre l'affichage et l'appui : aucune seconde écriture.
    const row = V.rows.find(r => r.id === F.uuid(102)); await two.page.getByRole('button', { name: 'Replier les arrivées' }).click();
    await two.page.evaluate(() => { window.__b = document.querySelector('[data-card="t3"] [data-id="accompany"]'); }); row.claim = [...V.sessions].find(([, id]) => id === 'lea')[0];
    await two.page.evaluate(() => window.__b.click()); await card(two.page, 3).getByText('Un autre poste accompagne').waitFor(); assert.equal(writes(V).filter(x => x.endsWith(':hugo')).length, 0);
    await one.done(); await two.done();
  },
  async 'rangs, renfort, service entier, sans périmètre, allergies'(b) {
    const { V, page, done } = await start(b);
    await F.login(page, 'Léa'); await card(page, 1).waitFor(); await card(page, 1).locator('.rmtv-open').click(); await page.locator('.rmtv-sheet[open]').waitFor();
    V.allergies.lea = false; await page.locator('.rmtv-sheet[open]').waitFor({ state: 'detached' }); await page.getByText(/allergies ne s’affichent pas/).waitFor(); assert.doesNotMatch(await body(page), /Fruits à coque/);
    V.reinforce.lea = 'b'; await card(page, 7).waitFor(); assert.match(await page.locator('.stn2-me').innerText(), /Rang B/); assert.doesNotMatch(await body(page), /Client Exemple 1\b|Table 1\b/);
    delete V.reinforce.lea; V.ranks = false; V.wholeService.lea = true; await page.locator('.stn2-me').getByText('Tout le service').waitFor(); await card(page, 1).waitFor(); await card(page, 7).waitFor();
    assert.equal(await page.getByText('fermée').count() > 0, true); assert.equal(await page.locator('.rmtv-tb[data-state="closed"]').count(), 3);
    V.wholeService.lea = false; await page.getByText(/périmètre de service reste à définir/).waitFor(); assert.doesNotMatch(await body(page), /Client Exemple/); await done();
  },
  async 'accueil : service entier, droits du serveur seulement'(b) {
    const { V, page, done } = await start(b, { width: 820, height: 1180 });
    await F.login(page, 'Inès'); assert.match(await page.locator('.stn2-me').innerText(), /Tout le service/); await card(page, 1).waitFor(); await card(page, 13).waitFor();
    assert.doesNotMatch(await body(page), /Fruits à coque/); await mode(page, 'passage'); await page.getByText('Passage non habilité pour votre profil').waitFor(); assert.equal(await page.locator('#employeeWalkin').count(), 0);
    await mode(page, 'floor'); await page.locator('.stn2-strip [data-id="accompany"]').click(); await act(page, 'install').waitFor(); assert.equal(await act(page, 'offer-reassignment').count(), 0, 'pas de changement de table');
    assert.doesNotMatch(await app(page).innerText(), /Gestion|Capacité|Réglages/); assert.deepEqual(writes(V), ['accompany:ines']); await shot(page, 'accueil-accompagne'); await done();
  },
  async 'passage : installer, réponse perdue, jamais deux fois'(b) {
    const { V, page, done } = await start(b, { width: 390, height: 844 });
    await F.login(page, 'Léa'); await mode(page, 'passage'); const go = page.locator('[data-key="walk-go"]'); assert.equal(await go.isDisabled(), true);
    const pick = await page.locator('.stn2-pick button').allInnerTexts(); assert.match(pick.find(t => /Table 3\b/.test(t)), /Réservée à 20:15/); assert.doesNotMatch(pick[0], /Réservée/);
    await act(page, 'walkin-guests').filter({ hasText: /^5$/ }).click(); assert.equal(await page.locator('.stn2-pick button').count(), 0, 'aucune table trop petite'); await page.getByText('Aucune table assez grande').waitFor();
    await act(page, 'walkin-guests').filter({ hasText: /^2$/ }).click(); await page.locator('.stn2-pick button').filter({ has: page.getByText('Table 2', { exact: true }) }).click(); await go.click();
    await page.locator('.stn2-lines').getByText('Client de passage').waitFor(); assert.equal(V.rows.filter(r => r.walkin).length, 1);
    V.walkinSilent = true; await page.locator('.stn2-pick button').filter({ has: page.getByText('Table 12', { exact: true }) }).click(); await go.click(); await page.getByRole('heading', { name: 'Installation à vérifier' }).waitFor(); assert.equal(await page.locator('#employeeWalkin').count(), 0);
    await act(page, 'retry-walkin').click(); await act(page, 'ack-walkin').click(); await page.locator('#employeeWalkin').waitFor(); assert.equal(V.rows.filter(r => r.walkin).length, 2); await done();
  },
  async 'verrouillage, changement d’utilisateur, révocation'(b) {
    const { V, page, done } = await start(b);
    await F.login(page, 'Léa'); await page.locator('[name="stn-query"]').fill('Exemple 1'); await page.keyboard.press('Alt+KeyV');
    await page.getByText('Poste verrouillé').waitFor(); assert.doesNotMatch(await body(page), /Client Exemple|Fruits/); await F.pin(page); await app(page).waitFor(); assert.equal(await page.locator('[name="stn-query"]').inputValue(), '');
    await page.locator('[data-stn="menu"]').click(); await act(page, 'switch-user').click(); await page.getByRole('heading', { name: 'Qui prend le service ?' }).waitFor(); assert.equal(V.sessions.size, 0);
    await F.login(page, 'Hugo'); await card(page, 7).waitFor(); assert.doesNotMatch(await body(page), /Client Exemple 1\b|Fruits/);
    V.revoked.add('hugo'); await page.getByText('Session terminée').waitFor(); assert.doesNotMatch(await body(page), /Client Exemple/); assert.equal(await page.getByText('Hugo Exemple').count(), 0); await done();
  },
  async 'réseau perdu, réponse tardive, salles non attestées'(b) {
    const { V, page, context, done } = await start(b);
    await F.login(page, 'Léa'); await page.locator('[data-stn="look"][data-v="plan"]').click(); await page.locator('.stn2-t').first().waitFor();
    await context.setOffline(true); await page.getByText(/vues du service sont masquées/).waitFor(); assert.doesNotMatch(await body(page), /Client Exemple/);
    await context.setOffline(false); await page.locator('.stn2-t').first().waitFor(); // même session : la présentation choisie revient
    let free; V.gate = new Promise(r => { free = r; }); await page.getByText('Synchronisation en attente').waitFor({ timeout: 9000 }); assert.doesNotMatch(await body(page), /Client Exemple/); assert.equal(await side(page).isVisible(), false); V.gate = null; free(); await page.locator('.stn2-t').first().waitFor();
    V.projection = 'absent'; await page.getByText('État des salles à vérifier').waitFor(); await page.locator('[data-stn="look"][data-v="cards"]').click();
    assert.equal(await page.locator('.stn2-grid').getByText('Libre', { exact: true }).count(), 0); assert.equal(await page.locator('.rmtv-tb [data-id="accompany"]').count(), 0); assert.equal(await page.locator('.stn2-strip [data-id]').count(), 0); await done();
  },
  async 'aucun rafraîchissement artificiel'(b) {
    const { V, page, done } = await start(b);
    await F.login(page, 'Léa'); await poll(page, V);
    await page.evaluate(() => { window.__m = []; new MutationObserver(l => window.__m.push(...l.map(x => x.target.className || x.target.nodeName))).observe(document.getElementById('employeeRoot'), { subtree: true, childList: true, characterData: true }); });
    await poll(page, V); await poll(page, V); assert.deepEqual(await page.evaluate(() => window.__m), [], 'même état : aucune écriture');
    // Un vrai changement ne touche que sa zone ; focus et défilement restent.
    await act(page, 'accompany').nth(1).focus(); const before = await page.evaluate(() => { window.__nav = document.querySelector('.stn2-nav button'); return document.activeElement.textContent; });
    V.notifications.push({ id: 'n1', reservationId: F.uuid(102), kind: 'change' }); await page.getByRole('button', { name: '1 notification' }).waitFor();
    assert.deepEqual(await page.evaluate(() => [document.activeElement.textContent, window.__nav.isConnected]), [before, true]);
    V.rows.find(r => r.id === F.uuid(107)).status = 'gone'; await page.getByRole('button', { name: 'Arrivées : 2 à installer' }).waitFor(); assert.equal(await page.evaluate(() => document.activeElement.textContent), before); await done();
  },
  async 'arrivées : volet proportionné'(b) {
    const { V, page, done } = await start(b);
    await F.login(page, 'Léa'); await side(page).waitFor(); V.empty(); await side(page).waitFor({ state: 'hidden' });
    assert.ok(await page.evaluate(() => document.querySelector('.stn2-main').getBoundingClientRect().width) > 1270, 'le service reprend toute la largeur');
    await page.getByRole('button', { name: 'Arrivées : 0 à installer' }).click(); await side(page).getByText('Aucune arrivée en attente.').waitFor(); await page.getByRole('button', { name: 'Replier les arrivées' }).click(); await side(page).waitFor({ state: 'hidden' }); await done();
  },
  async 'clavier et volets'(b) {
    const { page, done } = await start(b, { width: 820, height: 1180, touch: false });
    await F.login(page, 'Léa'); const focused = () => page.evaluate(() => document.activeElement?.dataset.key ?? document.activeElement?.tagName);
    await page.locator('[data-key="b-arrivals"]').focus(); await page.keyboard.press('Enter'); assert.equal(await focused(), 'side-t'); for (let i = 0; i < 12; i++) { await page.keyboard.press('Tab'); assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('.stn2-main, .stn2-top, .stn2-nav, .stn2-acts'))), false, 'le service couvert reste hors du clavier'); }
    await page.keyboard.press('Escape'); assert.equal(await focused(), 'b-arrivals'); await page.locator('[data-key="menu"]').focus(); await page.keyboard.press('Enter'); assert.equal(await focused(), 'switch'); await page.keyboard.press('Escape'); assert.equal(await focused(), 'menu');
    await page.locator('[data-key="c-t4"]').focus(); await page.keyboard.press('Enter'); assert.equal(await focused(), 'sheet-close'); await page.keyboard.press('Escape'); assert.equal(await focused(), 'c-t4');
    await page.locator('[name="stn-query"]').fill('204'); assert.equal(await page.locator('.stn2-grid .rmtv-tb').count(), 1); assert.equal(await page.evaluate(() => document.activeElement.name), 'stn-query'); await done();
  },
  async 'coup de feu et plan détaillé dans le poste'(b) {
    const { V, page, done } = await start(b, { width: 820, height: 1180 });
    await F.login(page, 'Léa'); await mode(page, 'rush'); const rush = page.locator('#rmExpress'); await rush.waitFor(); assert.equal(await page.locator('.stn2-nav').isVisible(), true); assert.equal(await page.locator('.stn2-nav [data-mode="rush"]').getAttribute('aria-current'), 'page');
    assert.match(await rush.evaluate(e => getComputedStyle(e).fontFamily), /Inter/); await rush.getByRole('button', { name: /Client Exemple 1/ }).first().click(); await rush.getByRole('button', { name: 'Je l’accompagne' }).click();
    await act(page, 'install').waitFor(); assert.equal(await rush.isVisible(), false); assert.deepEqual(writes(V), ['accompany:lea']); await page.getByRole('button', { name: /Fermer, sans annuler/ }).click();
    await mode(page, 'rush'); await rush.waitFor(); await page.keyboard.press('Alt+KeyV'); await page.getByText('Poste verrouillé').waitFor(); assert.equal(await rush.isVisible(), false); assert.doesNotMatch(await body(page), /Client Exemple/);
    await F.pin(page); await rush.waitFor(); await mode(page, 'floor'); await card(page, 1).waitFor(); assert.equal(await rush.isVisible(), false);
    await page.locator('[data-stn="look"][data-v="plan"]').click(); await act(page, 'open-floor').click(); await page.locator('#rmLiveFloor').waitFor(); await page.keyboard.press('Alt+KeyV'); await page.getByText('Poste verrouillé').waitFor(); assert.equal(await page.locator('#rmLiveFloor').count(), 0); await done();
  },
  async 'association, profils et code'(b) {
    const { V, page, done } = await start(b, { paired: false, width: 390, height: 844 });
    await page.getByRole('heading', { name: 'Associer cette tablette' }).waitFor(); assert.deepEqual(await geometry(page), []); await accessible(page, 'association'); await shot(page, 'association');
    await page.locator('[name="credential"]').fill('3'.repeat(64)); await page.getByRole('button', { name: 'Associer', exact: true }).click(); await page.getByText(/code expiré ou déjà utilisé/).waitFor();
    V.locked.hugo = true; await page.locator('[name="credential"]').fill(F.PAIR); await page.getByRole('button', { name: 'Associer', exact: true }).click(); await page.getByText('Poste associé. Choisissez votre profil.').waitFor();
    assert.equal(await page.locator('.rmemp-key').count(), 0); for (const name of ['Réception de l’hôtel', 'Gestion']) assert.match(await page.getByRole('link', { name: new RegExp(name) }).innerText(), /jamais par code/);
    await page.getByRole('button', { name: /Hugo/ }).click({ force: true }); await page.getByText(/est verrouillé après plusieurs erreurs/).waitFor(); await accessible(page, 'profils');
    await page.getByRole('button', { name: /Léa/ }).click(); await act(page, 'pin-digit').first().waitFor(); for (const d of '1111') await page.keyboard.press(d); await page.getByText('Code incorrect. Réessayez.').waitFor(); await accessible(page, 'code'); assert.deepEqual(await geometry(page), []); await shot(page, 'code');
    await F.pin(page); await app(page).waitFor(); await done();
  },
};
for (const broken of ['station-v2.mjs', 'station-plan.mjs', 'station-v2.css', 'tables-model.mjs']) scenarios['fichier manquant ' + broken] = async b => { const { page, done } = await start(b, { broken }); await F.login(page, 'Léa'); await classic(page); await done(); };
const SIZES = [[320, 640], [360, 740], [390, 844], [430, 932], [768, 1024], [820, 1180], [1024, 768], [1180, 820], [1280, 800], [1440, 900], [1920, 1080], [844, 390]];
for (const theme of ['light', 'dark']) for (const who of ['Léa', 'Inès']) scenarios[`formats ${theme} ${who}`] = async b => {
  const V = F.venue(); V.notifications.push({ id: 'n1', reservationId: F.uuid(102), kind: 'new' }); const { page, done } = await start(b, { theme, width: 1280, touch: false }, V);
  await F.login(page, who); await page.evaluate(() => document.head.insertAdjacentHTML('beforeend', '<style id="t-zoom"></style>')); const problems = [];
  const check = async label => { for (const x of await geometry(page)) problems.push(label + ' : ' + x); };
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height }); await page.waitForTimeout(80);
    for (const zoom of ['', 'html{font-size:125%}', '.stn2 *{font-family:"DejaVu Sans",Verdana,sans-serif!important}']) {
      await page.evaluate(css => { document.getElementById('t-zoom').textContent = css; }, zoom); const at = `${width}×${height}${zoom ? (zoom.startsWith('html') ? ' texte 125 %' : ' police large') : ''}`;
      if (zoom.startsWith('html') && height < 520) continue;
      await mode(page, 'floor'); await page.locator('[data-stn="look"][data-v="cards"]').click(); await check(at + ' tables'); if (!zoom) await shot(page, `${width}-${theme}-${who === 'Léa' ? 'serveur' : 'accueil'}-tables`);
      await page.locator('[data-stn="look"][data-v="plan"]').click(); await check(at + ' plan'); if (!zoom) await shot(page, `${width}-${theme}-${who === 'Léa' ? 'serveur' : 'accueil'}-plan`);
      await mode(page, 'passage'); await check(at + ' passage'); if (!zoom) await shot(page, `${width}-${theme}-${who === 'Léa' ? 'serveur' : 'accueil'}-passage`);
      if (!zoom) { await mode(page, 'rush'); await page.locator('#rmExpress').waitFor(); await check(at + ' coup de feu'); await shot(page, `${width}-${theme}-${who === 'Léa' ? 'serveur' : 'accueil'}-rush`); }
    }
  }
  assert.deepEqual(problems, []); await page.evaluate(() => { document.getElementById('t-zoom').textContent = ''; });
  for (const [width, height] of [[390, 844], [1280, 800]]) {
    await page.setViewportSize({ width, height }); await mode(page, 'floor'); await page.locator('[data-stn="look"][data-v="cards"]').click(); await accessible(page, `tables ${width} ${theme}`); await page.locator('[data-stn="look"][data-v="plan"]').click(); await accessible(page, `plan ${width} ${theme}`); await mode(page, 'passage'); await accessible(page, `passage ${width} ${theme}`);
    await mode(page, 'floor'); await page.locator('[data-panel="news"]').click(); await side(page).getByText('Nouvelle réservation').waitFor(); await accessible(page, `notifications ${width} ${theme}`); await page.locator('.stn2-side [data-stn="side-close"]').click();
  }
  await done();
};

(async () => {
  let browser;
  try {
    await F.listen();
    browser = await chromium.launch({ headless: true, args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
    const jobs = Object.entries(scenarios).filter(([n]) => n.includes(only)), total = jobs.length; let passed = 0;
    const worker = async () => { for (let job; (job = jobs.shift());) { try { await job[1](browser); passed++; console.log('PASS ' + job[0]); } catch (error) { process.exitCode = 1; console.error('FAIL ' + job[0], error.stack ?? error); } } };
    await Promise.all([worker(), worker(), worker()]);
    console.log(`rm-station-v2 browser: ${passed}/${total} passed`); if (!total) process.exitCode = 1;
  } catch (error) { console.error(error); process.exitCode = 1; } finally { await browser?.close(); F.server.close(); }
})();
