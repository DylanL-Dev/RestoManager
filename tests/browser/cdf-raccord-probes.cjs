'use strict';
// LF-CDF-01 RACCORD (sur #467) — vrai Manager, service fictif, activation SYNTHÉTIQUE locale (meta + drapeau du banc).
// Emma P1 : avec « À vérifier » collant, les TITRES de sections collés et les ACTIONS atteintes au clavier ne sont
// jamais cachés dessous (elementFromPoint), desktop, plein écran, tablette, mobile, clair/sombre.
// Hôte raccordé (commit lié réel du dépôt, doublure réseau du banc) : aucun envoi sans session exacte.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const {chromium} = require('playwright');
const M = require('./fixtures/cdf-b3b-manager.cjs');
const ART = process.env.BROWSER_ARTIFACTS || path.resolve(__dirname, '../../test-results/cdf-raccord-probes');
fs.mkdirSync(ART, {recursive: true});
const results = []; let failures = 0;
async function check(name, fn) { try { await fn(); results.push('ok - ' + name); } catch (e) { failures++; results.push('not ok - ' + name + '\n  ' + String(e.stack || e).split('\n').slice(0, 5).join('\n  ')); } }
const feed = page => page.locator('#rmCdfManager #cdf-feed');
const banner = page => page.locator('#rmCdfManager [data-cdf="resync-banner"]');
const ROW = n => M.uuid('8000', 200 + n);
const CASES = [['desktop1440', {width: 1440}, 'light', false], ['desktop1440-pleinecran', {width: 1440}, 'dark', true],
  ['tablette820', {width: 820, height: 1180}, 'light', false], ['tablette820', {width: 820, height: 1180}, 'dark', false],
  ['mobile390', {width: 390}, 'dark', false], ['mobile390', {width: 390}, 'light', false]];
/** Titres de sections collés visibles : leur centre leur appartient (pas l'alerte). */
const stuckHeadings = page => page.evaluate(() => {
  const bad = [], warn = document.querySelector('#rmCdfManager [data-cdf="resync-banner"]');
  for (const h of document.querySelectorAll('#rmCdfManager .lane>h2, #rmCdfManager .ctable th')) {
    const r = h.getBoundingClientRect(); if (!r.width || r.bottom <= 0 || r.top >= innerHeight) continue;
    // Passage de relais normal d'un en-tête collant : sa section se termine sous la pile collante (rien d'elle n'est lisible).
    const sec = h.closest('.lane, table')?.getBoundingClientRect(), stack = warn.getBoundingClientRect().bottom;
    if (sec && sec.bottom <= stack + r.height) continue;
    const hit = document.elementFromPoint(r.left + Math.min(20, r.width / 2), r.top + r.height / 2);
    if (hit && warn.contains(hit)) bad.push(`${h.textContent.trim().slice(0, 30)} sous l'alerte (y=${Math.round(r.top)})`);
  }
  return bad; });
/** Élément focalisé au clavier : son centre lui appartient (rien ne le recouvre). */
const focusedCovered = page => page.evaluate(() => {
  const a = document.activeElement; if (!a || a === document.body || !a.closest('#rmCdfManager')) return null;
  if (a.closest('[data-cdf="resync-banner"],[data-cdf="toolbar"],[data-cdf="appbar"]')) return null;
  const r = a.getBoundingClientRect(); if (!r.width) return null;
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 10));
  return a.contains(hit) || hit?.contains?.(a) ? null : `${a.tagName}.${a.className}[${(a.getAttribute('aria-label') || a.textContent).trim().slice(0, 40)}] dans ${a.closest('[data-cdf],section,aside')?.getAttribute('data-cdf') || a.closest('section,aside')?.className} recouvert par ${hit?.closest('[data-cdf]')?.getAttribute('data-cdf') || hit?.tagName} (y=${Math.round(r.top)})`;
});

(async () => {
  await M.listen();
  const browser = await chromium.launch({headless: true, ...(process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {})});
  for (const [label, size, theme, full] of CASES) await check(`(${label}, ${theme === 'dark' ? 'sombre' : 'clair'}) P1 « À vérifier » collant : titres de sections et actions au clavier jamais cachés dessous`, async () => {
    const S = M.service(), s = await M.open(browser, S, {cdf: true, ...size, theme}), page = s.page;
    await M.launch(page); await feed(page).waitFor();
    if (full) await page.locator('#rmCdfManager [data-cdf="fs"]').click();
    S.mode = 'network';
    await page.locator(`#rmCdfManager button[data-cdf-depart="${ROW(1)}"]:visible`).first().click();
    await page.locator('#rmCdfManager [data-cdf="sheet-confirm"]').click(); await banner(page).waitFor(); S.mode = 'ok';
    await page.locator('#rmCdfManager [data-cdf="toasts"] button').first().click().catch(() => {});
    const issues = [];
    for (const dy of [400, 900, 1600]) { await page.mouse.move(size.width / 2, 600); await page.mouse.wheel(0, dy); await page.waitForTimeout(200); issues.push(...await stuckHeadings(page)); }
    await page.locator('#rmCdfManager #cdf-feed').focus();
    for (let i = 0; i < 18; i++) { await page.keyboard.press('Tab'); await page.waitForTimeout(60); const c = await focusedCovered(page); if (c) issues.push(c); }
    assert.deepEqual(issues, []);
    await page.screenshot({path: path.join(ART, `raccord-p1-${label}-${theme}.png`)}); await s.done();
  });
  await browser.close(); M.server.close();
  console.log(results.join('\n')); console.log(`# ok ${results.length - failures} · échecs ${failures}`);
  process.exitCode = failures ? 1 : 0;
})();
