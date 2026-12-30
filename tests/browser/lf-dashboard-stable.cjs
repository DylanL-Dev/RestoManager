'use strict';
// Tableau de bord stable : retour terrain du 29/12 (écran qui bouge sans raison). Vraie page, origine DEV simulée, données fictives.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), { chromium } = require('playwright'), fixture = require('./rm013a-management.cjs');
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0'), pass = t => console.log('PASS ' + t);
const people = (status = 'reserved', guests = 2) => s => { s.reservations = [901, 902].map((n, i) => ({ id: id(n), guest_name: 'Client fictif ' + i, hotel_room: String(204 + i), party_size: i ? guests : 2, starts_at: `2032-11-08T1${1 + i}:30Z`, ends_at: `2032-11-08T1${2 + i}:30Z`, status: i ? status : 'seated', edit_version: id(990 + i), notes: '' })); s.assignments = [{ reservation_id: id(901), table_id: s.tables[2].id }, { reservation_id: id(902), table_id: s.tables[4].id }]; };
const out = path.resolve(process.env.BROWSER_ARTIFACTS || 'test-results/lf-dashboard-stable'), axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
async function start(browser, origin, width, height, theme = 'light') {
  const seats = { open: 88, dinner: 88, delay: 250, fail: false, reads: 0 };
  const v = await fixture.open(browser, origin, width, 'fb_admin', { height, colorScheme: theme, virtualDevOrigin: true, search: '?tables=historique', rpcNames: ['rm384_room_states_v1'], configure: people(),
    rpc: async (name, args) => { seats.reads++; if (seats.gate) await seats.gate; else await new Promise(r => setTimeout(r, seats.delay)); return seats.fail ? { data: null, error: { code: '08006' } } : { data: { revision: '10', capacity: { physical_seats: 88, open_seats: args.p_key === 'dinner' ? seats.dinner : seats.open }, rooms: [1, 2, 3, 4].map(n => ({ room_id: id(n), state: 'open', active: true })) }, error: null }; } }), { page } = v; page.setDefaultTimeout(8000);
  await page.evaluate(() => window.RestoScreens.show('tables')); await page.locator('#rmImmediateAvailability').waitFor({ state: 'attached' }); await page.waitForTimeout(400); await page.clock.runFor(2000);
  await page.evaluate(() => {
    const root = document.querySelector('[data-screen="tables"]'); window.__made = 0; window.__shift = 0; window.__heights = new Set();
    new MutationObserver(list => { for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1 && !m.target.closest('.rm-hero') && !n.matches('.rmCapacityRefresh')) __made += 1 + n.querySelectorAll('*').length; }).observe(root, { childList: true, subtree: true });
    new PerformanceObserver(l => { for (const e of l.getEntries()) __shift += e.value; }).observe({ type: 'layout-shift', buffered: false });
    (function frame() { __heights.add(document.documentElement.scrollHeight); requestAnimationFrame(frame); })();
    window.__sync = async () => { __made = 0; __shift = 0; __heights.clear(); await window.RestoRefreshSharedService(); };
  });
  return { ...v, seats };
}
const seen = page => page.evaluate(() => ({ made: __made, shift: +__shift.toFixed(3), heights: __heights.size, block: Boolean(document.getElementById('rmImmediateAvailability')), pending: Boolean(document.querySelector('.rushCapacityPending')) }));
const close = async v => { assert.deepEqual(v.errors, []); await v.context.unrouteAll({ behavior: 'ignoreErrors' }); await v.context.close(); };

// Une lecture lente : la réponse du serveur n'arrive qu'à l'appel de la fonction rendue.
const slow = seats => { let open; seats.gate = new Promise(r => { open = r; }); return () => { seats.gate = null; open(); }; };
/** Ce que l'équipe voit et ce qu'un lecteur d'écran lit : innerText et l'arbre d'accessibilité ignorent les éléments masqués. */
const view = page => page.evaluate(() => {
  const text = id => document.getElementById(id)?.innerText ?? null, box = document.getElementById('rushDashboard').getBoundingClientRect(), panel = document.getElementById('rmImmediateAvailability')?.getBoundingClientRect();
  return { rush: text('rushDashboard'), panel: text('rmImmediateAvailability'), labels: document.querySelectorAll('.rmCapacityRefresh').length, heights: [Math.round(box.height), Math.round(panel?.height ?? 0)], busy: document.getElementById('rushDashboard').getAttribute('aria-busy') };
});
/** Aucun chiffre lié à la capacité : ni « 2 / 53 », ni seuil, ni nombre de tables disponibles. */
function refreshing(v, name) {
  assert.equal(v.busy, 'true', name); assert.ok((v.rush.match(/Actualisation…/g) || []).length >= 4, name + ' : résumé, conseil et chaque créneau'); assert.match(v.panel, /Actualisation…/, name);
  assert.doesNotMatch(v.rush, /\d+ \/ \d+|[Ss]euil conseillé :|sous le seuil|Arrivées nombreuses|Seuil atteint/, name); assert.doesNotMatch(v.panel, /compatibles? disponibles?|Aucune table/, name);
}
const confirmed = (v, name) => { assert.equal(v.labels, 0, name); assert.equal(v.busy, null, name); assert.match(v.rush, /\d+ \/ \d+/, name); assert.match(v.panel, /disponible/, name); };
const withdrawn = (v, name) => { assert.equal(v.labels, 0, name + ' : plus de zone réservée'); assert.equal(v.panel, null, name); assert.doesNotMatch(v.rush, /\d+ \/ \d+|Seuil conseillé : \d/, name); };
async function visible(browser, origin, width, height, theme) {
  const v = await start(browser, origin, width, height, theme), { page } = v; await page.evaluate(t => { document.documentElement.dataset.theme = t; }, theme);
  const before = await view(page); confirmed(before, 'Avant'); const answer = slow(v.seats);
  await page.locator('#rushDashboard .rmArrivalHelpButton').focus(); await page.evaluate(() => __sync()); await page.waitForTimeout(200);
  const during = await view(page), name = `${width} px ${theme}`; refreshing(during, name); assert.deepEqual(during.heights, before.heights, name + ' : même hauteur');
  assert.match(during.rush, /Encore attendus sur ce créneau/, 'Les chiffres vérifiés restent visibles'); assert.equal(await page.evaluate(() => document.activeElement.className), 'rmArrivalHelpButton', name + ' : focus conservé');
  assert.equal(await page.evaluate(() => window.RestoRush.evaluate({ date: '2032-11-08', time: '12:30', guests: 2 }, []).reason), 'capacity_pending');
  const colour = await page.locator('.rmCapacityRefresh').evaluateAll(l => l.map(e => [getComputedStyle(e).visibility, e.getBoundingClientRect().height >= 12])); assert.ok(colour.every(c => c[0] === 'visible' && c[1]), name);
  await page.evaluate(axeSource); assert.deepEqual(await page.evaluate(async () => (await axe.run({ include: [['#rushDashboard'], ['#rmImmediateAvailability']] }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(x => [x.id, x.nodes.map(n => n.target)])), [], name + ' : accessibilité');
  for (const id of ['rmImmediateAvailability', 'rushDashboard']) await page.locator('#' + id).screenshot({ path: path.join(out, `${id}-${width}-${theme}.png`), animations: 'disabled' });
  answer(); await page.waitForFunction(() => !document.querySelector('.rmCapacityRefresh')); const after = await view(page); confirmed(after, name); assert.deepEqual([after.heights, after.rush, after.panel], [before.heights, before.rush, before.panel], name + ' : mêmes valeurs, reconfirmées');
  await close(v); pass(`« Actualisation… » visible, chiffres masqués, hauteur et focus conservés, ${name}`);
}
/** Chaque cause retire les chiffres tout de suite, sans attendre la fin du délai. */
async function withdrawals(browser, origin) {
  const causes = {
    'hors ligne': async p => { await p.context().setOffline(true); },
    'erreur de synchronisation': async p => p.evaluate(() => { window.RestoSyncState = 'error'; window.dispatchEvent(new Event('restomanager:connection-state')); }),
    'consultation seule': async p => p.evaluate(() => { window.RestoSyncState = 'readonly'; window.dispatchEvent(new Event('restomanager:connection-state')); }),
    'autre compte': async p => p.evaluate(() => { window.RestoNotificationContext = { ...window.RestoNotificationContext, userId: 'autre-personne' }; window.dispatchEvent(new Event('restomanager:notification-context')); }),
    'autre établissement': async p => p.evaluate(() => { window.RestoNotificationContext = { ...window.RestoNotificationContext, restaurantId: 'autre-lieu' }; window.dispatchEvent(new Event('restomanager:notification-context')); }),
    'autre service': async p => { await p.clock.setSystemTime(new Date('2032-11-08T18:10:00Z')); await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); }
  };
  const jobs = Object.entries(causes); const run = async () => { while (jobs.length) await one(...jobs.shift()); }, one = async (name, act) => {
    const v = await start(browser, origin, 1440, 900), { page } = v, answer = slow(v.seats); await page.evaluate(() => __sync()); await page.waitForTimeout(150); refreshing(await view(page), name);
    await act(page); await page.waitForTimeout(250); withdrawn(await view(page), name); answer(); await close(v);
  };
  await Promise.all([run(), run(), run()]);
  pass('Chiffres retirés aussitôt : ' + Object.keys(causes).join(', '));
}
/** Un vrai changement pendant une lecture lente : réservations à jour tout de suite, capacité seulement une fois confirmée. */
async function changedWhileReading(browser, origin) {
  const v = await start(browser, origin, 1440, 900), { page } = v; let answer = slow(v.seats); await page.locator('#rushDashboard .rmArrivalHelpButton').focus();
  fixture.configure(people('reserved', 5)); v.seats.open = 40; await page.evaluate(() => __sync()); await page.waitForTimeout(250);
  const during = await view(page); refreshing(during, 'Changement'); assert.match(during.rush, /du jour : 7\./, 'Les nouvelles réservations sont affichées'); assert.equal(await page.evaluate(() => document.activeElement.className), 'rmArrivalHelpButton', 'Clavier : même bouton après reconstruction');
  answer(); await page.waitForFunction(() => !document.querySelector('.rmCapacityRefresh')); let now = await view(page); confirmed(now, 'Changement confirmé'); assert.match(now.rush, /\/ 24/);
  // Une salle fermée pour le soir seulement : le créneau du midi ne change pas, la ligne du soir si.
  await page.clock.setSystemTime(new Date('2032-11-08T12:40:00Z')); await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await page.waitForTimeout(600); const evening = () => page.locator('.rmLiveTimelineRow').last().innerText(), old = await evening();
  v.seats.dinner = 20; await page.evaluate(() => __sync()); await page.waitForTimeout(700); assert.notEqual(await evening(), old, 'Seuil du soir relu'); assert.match(await evening(), /\/ 12 couverts/);
  // Clavier : l'aide s'ouvre et se referme sans perdre le focus.
  await page.locator('#rushDashboard .rmArrivalHelpButton').focus(); for (const open of ['true', 'false']) { await page.keyboard.press('Enter'); assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-expanded')), open); }
  await close(v); pass('Vrai changement pendant la lecture : données récentes, capacité confirmée par service, clavier conservé');
}
/** Sans réponse, ou réponse sans capacité : état inconnu clair, puis retour. */
async function neverConfirmed(browser, origin) {
  const v = await start(browser, origin, 390, 844), { page } = v; let answer = slow(v.seats); await page.evaluate(() => __sync()); await page.waitForTimeout(150); refreshing(await view(page), 'Lecture sans fin');
  await page.clock.runFor(3000); refreshing(await view(page), 'Avant 4 s'); await page.clock.runFor(1500); withdrawn(await view(page), 'Après 4 s'); assert.match((await view(page)).rush, /Capacité ouverte en cours de vérification/); answer(); await page.waitForFunction(() => /\d+ \/ \d+/.test(document.getElementById('rushDashboard').innerText));
  const reads = v.seats.reads; v.seats.fail = true; await page.evaluate(() => __sync()); await page.waitForTimeout(700); withdrawn(await view(page), 'Refus du serveur, sans attendre 4 s'); assert.ok(v.seats.reads - reads <= 2, 'Aucune lecture en boucle ' + (v.seats.reads - reads)); await close(v); pass('Capacité inconnue : 4 s au plus, refus affiché aussitôt, aucune lecture supplémentaire');
}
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
  let browser; fs.mkdirSync(out, { recursive: true }); await new Promise(r => fixture.server.listen(0, '127.0.0.1', r)); const origin = 'http://127.0.0.1:' + fixture.server.address().port;
  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
    for (const f of [[1440, 900, 'light'], [834, 1112, 'dark'], [390, 844, 'light']]) await identical(browser, origin, ...f);
    for (const theme of ['light', 'dark']) await Promise.all([[1440, 900], [834, 1112], [390, 844]].map(f => visible(browser, origin, ...f, theme)));
    await withdrawals(browser, origin); await changedWhileReading(browser, origin); await neverConfirmed(browser, origin);
    await real(browser, origin); await unknown(browser, origin);
  } finally { await browser?.close(); fixture.server.closeAllConnections(); await new Promise(r => fixture.server.close(r)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
