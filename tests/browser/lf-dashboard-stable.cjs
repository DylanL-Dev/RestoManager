'use strict';
// Tableau de bord stable : retour terrain du 29/12 (écran qui bouge sans raison). Vraie page, origine DEV simulée, données fictives.
const assert = require('node:assert/strict'), { chromium } = require('playwright'), fixture = require('./rm013a-management.cjs');
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0'), pass = t => console.log('PASS ' + t);
const people = (status = 'reserved', guests = 2) => s => { s.reservations = [901, 902].map((n, i) => ({ id: id(n), guest_name: 'Client fictif ' + i, hotel_room: String(204 + i), party_size: i ? guests : 2, starts_at: `2032-11-08T1${1 + i}:30Z`, ends_at: `2032-11-08T1${2 + i}:30Z`, status: i ? status : 'seated', edit_version: id(990 + i), notes: '' })); s.assignments = [{ reservation_id: id(901), table_id: s.tables[2].id }, { reservation_id: id(902), table_id: s.tables[4].id }]; };
async function start(browser, origin, width, height, theme = 'light') {
  const seats = { open: 88, delay: 250, fail: false, reads: 0 };
  const v = await fixture.open(browser, origin, width, 'fb_admin', { height, colorScheme: theme, virtualDevOrigin: true, rpcNames: ['rm384_room_states_v1'], configure: people(),
    rpc: async () => { seats.reads++; await new Promise(r => setTimeout(r, seats.delay)); return seats.fail ? { data: null, error: { code: '08006' } } : { data: { revision: '10', capacity: { physical_seats: 88, open_seats: seats.open }, rooms: [1, 2, 3, 4].map(n => ({ room_id: id(n), state: 'open', active: true })) }, error: null }; } }), { page } = v; page.setDefaultTimeout(8000);
  await page.evaluate(() => window.RestoScreens.show('tables')); await page.locator('#rmImmediateAvailability').waitFor({ state: 'attached' }); await page.waitForTimeout(400); await page.clock.runFor(2000);
  await page.evaluate(() => {
    const root = document.querySelector('[data-screen="tables"]'); window.__made = 0; window.__shift = 0; window.__heights = new Set();
    new MutationObserver(list => { for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1 && !m.target.closest('.rm-hero')) __made += 1 + n.querySelectorAll('*').length; }).observe(root, { childList: true, subtree: true });
    new PerformanceObserver(l => { for (const e of l.getEntries()) __shift += e.value; }).observe({ type: 'layout-shift', buffered: false });
    (function frame() { __heights.add(document.documentElement.scrollHeight); requestAnimationFrame(frame); })();
    window.__sync = async () => { __made = 0; __shift = 0; __heights.clear(); await window.RestoRefreshSharedService(); };
  });
  return { ...v, seats };
}
const seen = page => page.evaluate(() => ({ made: __made, shift: +__shift.toFixed(3), heights: __heights.size, block: Boolean(document.getElementById('rmImmediateAvailability')), pending: Boolean(document.querySelector('.rushCapacityPending')) }));
const close = async v => { assert.deepEqual(v.errors, []); await v.context.close(); };

async function identical(browser, origin, width, height, theme) {
  const v = await start(browser, origin, width, height, theme), { page } = v;
  await page.evaluate(() => { window.__card = document.querySelectorAll('#tableGrid .tableCard')[6]; __card.focus({ preventScroll: true }); scrollTo({ top: 1500, behavior: 'instant' }); }); await page.waitForTimeout(300); const reads = v.seats.reads, y = await page.evaluate(() => scrollY);
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => __sync()); assert.equal(await page.evaluate(() => window.RestoRush.evaluate({ date: '2032-11-08', time: '12:30', guests: 2 }, []).reason), 'capacity_pending', 'Décision : la capacité reste inconnue pendant la relecture');
    await page.waitForTimeout(700); assert.deepEqual(await seen(page), { made: 0, shift: 0, heights: 1, block: true, pending: false }, `Synchronisation identique ${i + 1}`);
  }
  assert.ok(v.seats.reads > reads, 'La capacité est toujours relue sur le serveur'); assert.equal(await page.evaluate(() => document.activeElement === __card), true, 'Focus conservé'); assert.equal(await page.evaluate(() => scrollY), y, 'Défilement conservé');
  await page.evaluate(() => { __made = 0; window.dispatchEvent(new Event('restomanager:connection-state')); }); await page.waitForTimeout(500); assert.equal((await seen(page)).made, 0); await close(v); pass(`Synchronisations identiques : écran immobile, ${width} px ${theme}`);
}
async function real(browser, origin) {
  const v = await start(browser, origin, 1440, 900), { page } = v, kpi = n => page.locator('#kpis strong').nth(n).textContent();
  await page.locator('#tableGrid .tableCard').nth(1).focus(); const name = await page.evaluate(() => document.activeElement.querySelector('.num').textContent); const before = await kpi(0);
  fixture.configure(people('seated', 3)); await page.evaluate(() => __sync()); await page.waitForTimeout(600);
  assert.equal(Number(await kpi(0)), Number(before) + 3, 'Le vrai changement est affiché'); assert.ok((await seen(page)).made > 0); assert.equal(await page.evaluate(() => document.activeElement.querySelector?.('.num')?.textContent), name, 'Clavier : même table');
  // Même affichage, mais nouvelle version de réservation : les actions doivent recevoir la version récente.
  fixture.configure(s => { s.reservations[1].edit_version = id(999); }); await page.evaluate(() => __sync()); assert.ok((await seen(page)).made > 0, 'Version changée : cartes reconstruites');
  // Une salle fermée depuis un autre poste, sans autre changement.
  const old = await page.locator('.rmSlotArrivalsValue').textContent(); v.seats.open = 40; await page.evaluate(() => __sync()); await page.waitForFunction(t => document.querySelector('.rmSlotArrivalsValue')?.textContent !== t, old); assert.match(await page.locator('.rmSlotArrivalsValue').textContent(), /\/ 24$/); await close(v); pass('Vrais changements : réservation, version et capacité affichées, clavier conservé');
}
async function unknown(browser, origin) {
  const v = await start(browser, origin, 834, 1112), { page } = v; v.seats.fail = true; await page.evaluate(() => __sync()); await page.waitForTimeout(500); await page.clock.runFor(4500);
  await page.waitForFunction(() => document.querySelector('.rushCapacityPending')); assert.equal((await seen(page)).block, false, 'Capacité non confirmée : l’ancienne valeur ne reste pas'); v.seats.fail = false; await page.evaluate(() => __sync()); await page.locator('#rmImmediateAvailability').waitFor({ state: 'attached' });
  await page.context().setOffline(true); await page.waitForFunction(() => document.querySelector('.rushCapacityPending')); assert.match(await page.locator('#serviceDataStatus').innerText(), /Connexion interrompue/); await page.context().setOffline(false); await page.evaluate(() => __sync()); await page.locator('#rmImmediateAvailability').waitFor({ state: 'attached' }); await close(v); pass('Échec ou hors ligne : dit clairement, puis retour sans attendre une minute');
}
(async () => {
  let browser; await new Promise(r => fixture.server.listen(0, '127.0.0.1', r)); const origin = 'http://127.0.0.1:' + fixture.server.address().port;
  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
    for (const f of [[1440, 900, 'light'], [834, 1112, 'dark'], [390, 844, 'light']]) await identical(browser, origin, ...f);
    await real(browser, origin); await unknown(browser, origin);
  } finally { await browser?.close(); fixture.server.closeAllConnections(); await new Promise(r => fixture.server.close(r)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
