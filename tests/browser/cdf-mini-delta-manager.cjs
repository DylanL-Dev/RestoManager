'use strict';
// LF-CDF-01 MINI-DELTA MANAGER — les trois commandes du Poste (Installer, Passage, Fiche table) dans le VRAI Manager
// (v3-connected.html, service fictif en mémoire, activation synthétique locale du banc). Aucune donnée réelle.
// Usage : CHROMIUM_PATH=/opt/pw-browsers/chromium node tests/browser/cdf-mini-delta-manager.cjs [--gestes]
//   --gestes : seulement la sonde des trois gestes (RED sur 136a1a5, GREEN avec le mini-delta).
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const {chromium} = require('playwright');
const M = require('./fixtures/cdf-b3b-manager.cjs');
const ONLY = process.argv.includes('--gestes');
const ART = process.env.BROWSER_ARTIFACTS || '';
if (ART) fs.mkdirSync(ART, {recursive: true});
const results = []; let failures = 0;
async function check(name, fn) { try { await fn(); results.push('ok - ' + name); } catch (e) { failures++; results.push('not ok - ' + name + '\n  ' + String(e.stack || e).split('\n').slice(0, 6).join('\n  ')); } }
const W = {1440: {width: 1440}, 390: {width: 390}};
const ROW = n => M.uuid('8000', 200 + n);
const post = p => p.locator('#rmCdfManager'), express = p => p.locator('#rmExpress');
const shot = async (p, n) => { if (ART) await p.screenshot({path: path.join(ART, n + '.png')}); };
const SEL = {
  Installer: `#rmCdfManager button[data-action="select"][data-value="${ROW(4)}"]:visible`,
  Passage: '#rmCdfManager button[data-action="passage"]:visible',
  'Fiche table': '#rmCdfManager button[data-action="inspect-table"][data-value="5"]:visible'
};
async function button(page, what) {
  if (what === 'Fiche table' && !await page.locator(SEL[what]).count()) await page.locator('#rmCdfManager [data-key="th:tables"]').click();   // < 900 px : tiroir
  const b = page.locator(SEL[what]).first(); await b.waitFor(); assert.equal(await b.isEnabled(), true, what + ' affiché actif'); return b;
}
async function openPost(page) { await M.launch(page); await page.locator('#rmCdfManager #cdf-feed').waitFor(); }
/** Service fictif qui annonce les écritures Express (sinon Installer et Passage sont absents, à juste titre). */
function service({writes = true} = {}) {
  const S = M.service(), at = S.snapshotAt;
  if (writes) S.snapshotAt = rows => { const v = at(rows); Object.assign(v.capabilities, {express_service: 1, express_service_v2: 1, express_installed: 1, express_operations: 1}); return v; };
  return S;
}
/** La bonne fiche canonique d'Express est ouverte, le Poste est démonté, le Manager n'est plus inerte. */
async function opened(page, what) {
  await express(page).waitFor({state: 'visible', timeout: 2000});
  assert.equal(await post(page).count(), 0, 'Poste démonté');
  assert.equal(await page.evaluate(() => [...document.body.children].some(n => n.inert)), false, 'plus rien d’inerte');
  if (what === 'Passage') {
    await express(page).locator('[data-passage]').waitFor({state: 'visible'});
    assert.equal(await page.evaluate(() => document.activeElement === document.querySelector('#rmExpress [data-passage] h2')), true, 'focus sur le titre du passage');
  } else {
    const h = express(page).locator('[data-booking] h2');
    assert.match(await h.innerText(), what === 'Installer' ? /Client Fictif Quatre/ : /5/);
    assert.equal(await h.evaluate(n => n === document.activeElement), true, 'focus sur le titre de la fiche');
  }
}
const quiet = (S, s) => { assert.equal(S.calls.length, 0, 'aucun départ'); assert.deepEqual(s.writes, [], 'aucune écriture'); };
const opener = (page, w) => page.locator(w === 390 ? '#mobileAccountToggle' : '.sidebar .rmExpressLaunch');
/** Modifie l'état PENDANT le clic : après la garde de la vue (capture), avant la délégation de l'hôte (remontée). */
const midClick = (page, what, body) => page.evaluate(([sel, body]) => {
  const b = [...document.querySelectorAll(sel)].find(n => n.getClientRects().length);
  b.addEventListener('click', new Function(body), {once: true});
}, [SEL[what].replace(':visible', ''), body]);

(async () => {
  await M.listen();
  const browser = await chromium.launch({headless: true, ...(process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {})});
  const scene = async (opts, fn) => { const S = service(opts), s = await M.open(browser, S, {cdf: true, ...opts}); try { await fn(s.page, S, s); } finally { await s.context.close(); } assert.deepEqual(s.errors, []); };
  for (const w of [1440, 390]) for (const what of ['Installer', 'Passage', 'Fiche table'])
    await check(`(${w}) geste ${what} : ouvre la fiche canonique Express, aucune écriture, retour et focus au lanceur`, () => scene(W[w], async (page, S, s) => {
      await openPost(page); const b = await button(page, what); await shot(page, `${w}-${what}-avant`.replace(' ', '-'));
      await b.click(); await opened(page, what); quiet(S, s); await shot(page, `${w}-${what}-apres`.replace(' ', '-'));
      await express(page).locator('[data-action="close"]').click();
      assert.equal(await express(page).isVisible(), false);
      assert.equal(await opener(page, w).evaluate(n => n === document.activeElement), true, 'focus rendu au bouton d’origine');
      await openPost(page);                                                   // et le Poste se rouvre normalement
    }));
  if (!ONLY) {
    for (const what of ['Installer', 'Passage', 'Fiche table'])
      await check(`clavier ${what} : Entrée ouvre la fiche, « Mode complet » au clavier rend le focus`, () => scene({}, async (page, S, s) => {
        await openPost(page); await (await button(page, what)).focus(); await page.keyboard.press('Enter');
        await opened(page, what); quiet(S, s);
        await express(page).locator('[data-action="close"]').focus(); await page.keyboard.press('Enter');
        assert.equal(await opener(page, 1440).evaluate(n => n === document.activeElement), true);
      }));
    for (const what of ['Installer', 'Passage', 'Fiche table'])
      await check(`double clic ${what} : une seule ouverture, rien de choisi ni d’envoyé par le second clic`, () => scene({}, async (page, S, s) => {
        await openPost(page);
        await page.evaluate(() => { window.__opens = 0; const r = document.querySelector('#rmExpress'); new MutationObserver(() => { if (!r.hidden) window.__opens++; }).observe(r, {attributes: true, attributeFilter: ['hidden']}); });
        await (await button(page, what)).dblclick(); await opened(page, what); quiet(S, s);
        assert.equal(await page.evaluate(() => window.__opens), 1);
        assert.equal(await express(page).locator('[data-install]').isVisible(), false, 'aucune table choisie');
        assert.equal(await express(page).locator('[data-action="install-passage"]').isEnabled(), false);
      }));
    // Écriture réelle : uniquement par l'adaptateur existant d'Express, une fois, même en double clic.
    for (const [what, fn, tile, go] of [['Installer', 'seat', '[data-suggestions] button[data-action="choose"]:visible', '[data-action="install"]'],
      ['Passage', 'walkIn', '[data-passage] button[data-action="walk-table"]:visible', '[data-action="install-passage"]']])
      await check(`${what} jusqu’à l’enregistrement : RestoPlacement.${fn} appelé UNE fois (double clic), aucun autre chemin`, () => scene({}, async (page, S, s) => {
        await page.evaluate(() => { const p = window.RestoPlacement, n = window.__n = {seat: 0, walkIn: 0};
          const slow = k => () => { n[k]++; return new Promise(r => setTimeout(() => r({reservationId: 'x', targetTables: [4]}), 400)); };
          window.RestoPlacement = Object.freeze({...p, seat: slow('seat'), walkIn: slow('walkIn')}); });
        await openPost(page); await (await button(page, what)).click(); await opened(page, what);
        assert.deepEqual(await page.evaluate(() => window.__n), {seat: 0, walkIn: 0}, 'le geste du Poste n’écrit rien');
        await express(page).locator(tile).first().click(); await express(page).locator(go).dblclick(); await page.waitForTimeout(700);
        assert.deepEqual(await page.evaluate(() => window.__n), {seat: 0, walkIn: 0, [fn]: 1}); quiet(S, s);
      }));
    // Refus : commande non prise en charge ⇒ absente ; état changé pendant le clic ⇒ rien d'ouvert.
    await check('droits absents (serveur sans écriture Express) : ni Installer ni Passage affichés', () => scene({writes: false}, async page => {
      await openPost(page);
      assert.equal(await page.locator('#rmCdfManager button[data-action="select"]').count(), 0); assert.equal(await page.locator('#rmCdfManager button[data-action="passage"]').count(), 0);
    }));
    await check('hors horaires de passage : Passage jamais affiché actif (Express ne le prendrait pas en charge)', async () => {
      const S = service(), snap = S.snapshotAt; S.snapshotAt = r => { const v = snap(r); v.hours.dinner_start = '21:00:00'; return v; };
      const s = await M.open(browser, S, {cdf: true}); await openPost(s.page);
      assert.equal(await s.page.locator('#rmCdfManager button[data-action="passage"]').count(), 0); await s.done();
    });
    const caps = k => `const p=window.RestoPlacement;window.RestoPlacement=Object.freeze({...p,capabilities:()=>({...p.capabilities(),${k}:false})})`;
    const STALE = "window.RestoSyncState='error'";
    for (const [why, what, body] of [
      ['droit d’installer retiré', 'Installer', caps('seat')], ['droit de passage retiré', 'Passage', caps('walkIn')],
      ['instantané périmé', 'Installer', STALE], ['instantané périmé', 'Passage', STALE], ['instantané périmé', 'Fiche table', STALE],
      ['hors ligne', 'Installer', "Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>false})"],
      ['dossier disparu', 'Installer', `window.RestoSharedReservations=window.RestoSharedReservations.filter(r=>r.id!=='${ROW(4)}')`],
      ['dossier déjà installé ailleurs', 'Installer', `window.RestoSharedReservations=window.RestoSharedReservations.map(r=>r.id==='${ROW(4)}'?{...r,status:'seated'}:r)`],
      ['moteur de placement absent', 'Passage', 'window.RestoPlacement=undefined']
    ]) await check(`refus au clic, ${why} (${what}) : Express fermé, Poste conservé, refus annoncé, aucune écriture`, () => scene({}, async (page, S, s) => {
      await openPost(page); const b = await button(page, what); await midClick(page, what, body); await b.click(); await page.waitForTimeout(150);
      assert.equal(await express(page).isVisible(), false); assert.equal(await post(page).count(), 1);
      const n = page.locator('#rmCdfManager #rmCdfNotice'); assert.equal(await n.getAttribute('role'), 'alert'); assert.equal(await n.isVisible(), true);
      assert.equal(await n.evaluate(x => x === document.activeElement), true, 'focus sur le refus'); quiet(S, s); await shot(page, 'refus-' + what.replace(' ', '-'));
    }));
    for (const [why, body] of [
      ['contexte remplacé (même compte)', 'window.RestoNotificationContext=Object.freeze({...window.RestoNotificationContext})'],
      ['rôle retiré', "window.RestoNotificationContext=Object.freeze({...window.RestoNotificationContext,role:'reception'})"],
      ['autre restaurant', "window.RestoNotificationContext=Object.freeze({...window.RestoNotificationContext,restaurantId:'autre'})"],
      ['déconnexion', "window.__b3bNewSession('x','SIGNED_OUT')"], ['nouvelle session, même utilisateur', "window.__b3bNewSession('session-fictive-2')"],
      ['Poste désactivé', 'window.RestoCdfB1=0']
    ]) for (const what of ['Installer', 'Passage']) await check(`refus au clic, ${why} (${what}) : Poste fermé, Express fermé, aucune écriture`, () => scene({}, async (page, S, s) => {
      await openPost(page); const b = await button(page, what); await midClick(page, what, body); await b.click(); await page.waitForTimeout(150);
      assert.equal(await express(page).isVisible(), false); assert.equal(await post(page).count(), 0); quiet(S, s);
    }));
    await check('jeton expiré sans notification : Poste fermé, refus annoncé, Express fermé', () => scene({}, async (page, S, s) => {
      await openPost(page); const b = await button(page, 'Installer');
      await midClick(page, 'Installer', 'const n=Date.now;Date.now=()=>n()+7200000');
      await b.click(); await page.waitForTimeout(150);
      assert.equal(await express(page).isVisible(), false); assert.equal(await post(page).count(), 0);
      assert.equal(await page.locator('#rmCdfNotice').getAttribute('data-reason'), 'session'); quiet(S, s);
    }));
    await check('commande inconnue ou élément désactivé dans le Poste : ignoré', () => scene({}, async (page, S, s) => {
      await openPost(page);
      await page.evaluate(sel => { const b = document.querySelector(sel); b.addEventListener('click', () => { b.dataset.action = 'install'; }, {once: true}); b.click(); }, SEL.Installer.replace(':visible', ''));
      assert.equal(await express(page).isVisible(), false); assert.equal(await post(page).count(), 1); quiet(S, s);
    }));
    for (const w of [1440, 390]) await check(`(${w}) OFF : Express historique, aucune requête ui/coupdefeu/, fiche par son propre bouton`, async () => {
      const S = service(), s = await M.open(browser, S, W[w]), page = s.page;
      await M.launch(page); await express(page).waitFor();
      assert.equal(await post(page).count(), 0); assert.deepEqual(s.files.filter(f => f.startsWith('/ui/coupdefeu/')), []);
      await express(page).locator('.rmExpressSearch [data-action="passage"]').click();
      await express(page).locator('[data-passage]').waitFor({state: 'visible'});
      await express(page).locator('[data-action="close"]').click();
      assert.equal(await opener(page, w).evaluate(n => n === document.activeElement), true); quiet(S, s); await s.done();
    });
  }
  await browser.close(); M.server.close();
  console.log(results.join('\n')); console.log(`# pass ${results.length - failures}\n# fail ${failures}`);
  process.exitCode = failures ? 1 : 0;
})();
