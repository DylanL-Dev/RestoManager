'use strict';
// RM-RECEPTION-UX-FINAL-SUITE (#360) — jauges « Places libres sur tables ouvertes » (contrat #384)
// dans Disponibilités, sur l'espace Réception réel (reception-space.mjs + capacity-gateway.mjs).
// RPC simulées dans la page (valeurs fictives) ; aucun trafic extérieur. Vérifie : affichage
// uniquement de valeurs serveur valides et fraîches, remplissage 720 ms + 35 ms par ligne à
// l'ouverture et au changement de jour, mise à jour fluide sans rejeu au changement de couverts,
// réponses obsolètes ignorées, repli réseau / RPC absente, prefers-reduced-motion, clavier,
// PC / tablette / téléphone portrait et paysage, clair et sombre.
const assert = require('node:assert/strict');
const { readFile, mkdir } = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../..');
const shots = process.argv.includes('--captures') ? path.join(root, 'docs/audits/rm-reception-ux-final-suite/captures') : null;
const files = Object.fromEntries([
  '/booking-availability.js', '/reservation-engine.js', '/lucide-local.js',
  '/ui/reception/availability-panel.mjs', '/ui/reception/booking-flow.mjs', '/ui/reception/engine-adapter.mjs',
  '/ui/reception/notifications.mjs', '/ui/reception/reservations-view.mjs', '/ui/reception/server-gateway.mjs',
  '/ui/reception/reception-space.mjs', '/ui/reception/service-slots.mjs', '/ui/reception/slot-board.mjs',
  '/ui/reception/mentions-gateway.mjs', '/ui/reception/capacity-gateway.mjs',
  '/ui/live-floor/lf-guest-mentions.mjs', '/ui/live-floor/lf-guest-mentions-ui.mjs', '/ui/live-floor/lf-icons.mjs',
].map(file => [file, 'text/javascript']).concat(['/ui/tokens.css', '/ui/reception/availability-panel.css', '/ui/reception/reception.css'].map(file => [file, 'text/css'])));

const fixture = `<!doctype html><html lang="fr"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Recette jauges Réception</title>
<link rel="stylesheet" href="/ui/tokens.css"><link rel="stylesheet" href="/ui/reception/availability-panel.css">
<link rel="stylesheet" href="/ui/reception/reception.css">
<style>body{margin:0;padding:16px;background:var(--rmds-canvas);color:var(--rmds-text);font-family:var(--rmds-font)}</style>
<main><div id="space"></div></main>
<script>window.RestoSharedHours = { duration: 90, weeklySchedule: null, shifts: { lunch: { enabled: true, start: '12:00', end: '13:00' }, dinner: { enabled: true, start: '19:00', end: '20:00' } } };</script>
<script src="/lucide-local.js"></script>
<script src="/booking-availability.js"></script>
<script src="/reservation-engine.js"></script>
<script type="module">
import { createReceptionServerGateway } from '/ui/reception/server-gateway.mjs';
import { mountReceptionSpace } from '/ui/reception/reception-space.mjs';
import { createCapacityGateway } from '/ui/reception/capacity-gateway.mjs';
const params = new URLSearchParams(location.search);
const civil = iso => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
window.capacityCalls = [];
window.verdictCalls = [];
window.verdictDelay = {};
window.capacityMode = params.get('capacity') ?? 'known';   // known | missing | network
window.capacityDelay = {};                                  // jour → délai de réponse (ms)
window.fakeNow = Date.now();
let online = true;
// Places physiques fictives : dépendent du jour et de l'heure, jamais du nombre de couverts.
const seats = (day, time) => { const n = Number(day.slice(-2)) + Number(time.slice(0, 2)) + Number(time.slice(3)) / 15; return { open: 40, free: (n * 7) % 41 }; };
const handlers = {
  reception_availability_v1: a => a.p_starts.map(start => ({ start, state: a.p_guests > 6 && civil(start).endsWith(':15') ? 'fully_booked' : 'available' })),
  reception_reservations_v1: () => [],
  reception_notifications_v1: () => [],
};
const rpc = async (name, args) => {
  if (name === 'rm384_reception_slot_capacity_v1') {
    window.capacityCalls.push(args);
    const day = civil(args.p_starts[0]).slice(0, 10);
    await new Promise(done => setTimeout(done, window.capacityDelay[day] ?? 0));
    if (window.capacityMode === 'missing') return { data: null, error: { code: 'PGRST202' } };
    if (window.capacityMode === 'network') return { data: null, error: { code: '08006', message: 'réseau' } };
    return { data: args.p_starts.map(start => {
      const [d, t] = civil(start).split(' ');
      if (t === '19:45') return { start, status: 'unknown', openSeats: 40, freeSeats: null, observedAt: new Date(window.fakeNow).toISOString() };
      const s = seats(d, t);
      return { start, status: 'known', openSeats: s.open, freeSeats: s.free, observedAt: new Date(window.fakeNow).toISOString() };
    }), error: null };
  }
  if (name === 'reception_availability_v1') {
    window.verdictCalls.push(args);
    const day = civil(args.p_starts[0]).slice(0, 10);
    await new Promise(done => setTimeout(done, window.verdictDelay[day] ?? 0));
  }
  return { data: handlers[name](args), error: null };
};
window.expectedSeats = seats;
const gateway = createReceptionServerGateway({ rpc, parisInstant: ReservationEngine.parisInstant });
window.space = mountReceptionSpace(document.getElementById('space'), {
  gateway, availability: RestoAvailability, engine: ReservationEngine, today: () => '2032-11-08', now: () => '10:00', online: () => online,
  capacity: createCapacityGateway({ rpc, parisInstant: ReservationEngine.parisInstant, clock: () => window.fakeNow, online: () => online }),
  refreshMs: 0,
});
window.setOnline = value => { online = value; return window.space.setOnline(); };
</script></html>`;

const VIEWPORTS = [
  ['telephone-portrait', 390, 844], ['telephone-paysage', 844, 390], ['tablette-portrait', 834, 1194],
  ['tablette-paysage', 1194, 834], ['pc', 1440, 900],
];

async function main() {
  const server = http.createServer(async (req, res) => {
    try {
      res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:");
      const url = new URL(req.url, 'http://local').pathname;
      if (url === '/') return res.writeHead(200, { 'Content-Type': 'text/html' }).end(fixture);
      if (!Object.hasOwn(files, url)) return res.writeHead(404).end();
      return res.writeHead(200, { 'Content-Type': files[url] }).end(await readFile(path.join(root, url.slice(1))));
    } catch { return res.writeHead(500).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser, passed = 0;
  if (shots) await mkdir(shots, { recursive: true });
  try {
    browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined });
    const open = async ({ width, height, colorScheme = 'light', reducedMotion = 'no-preference', query = '' }) => {
      const touch = width < 1000;
      const context = await browser.newContext({ viewport: { width, height }, colorScheme, reducedMotion, hasTouch: touch, isMobile: width === 390, serviceWorkers: 'block' });
      await context.route('**/*', route => (new URL(route.request().url()).origin === origin ? route.continue() : route.abort()));
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(origin + '/' + query);
      await page.waitForFunction(() => window.space);
      await window_ready(page);
      return { context, page, errors };
    };
    const window_ready = page => page.evaluate(() => window.space.ready);
    const meters = page => page.locator('#space section[data-pane="availability"] .rmReceptionSlots .rmReceptionMeterFill');
    const goAvailability = async page => {
      await page.locator('.rmReceptionNavButton[data-pane="availability"]').click();
      await meters(page).first().waitFor();
    };

    // 1) Remplissage, valeurs, légende, reduced-motion, débordement, clavier : tous formats, deux thèmes.
    for (const [name, width, height] of VIEWPORTS) for (const colorScheme of ['light', 'dark']) {
      const { context, page, errors } = await open({ width, height, colorScheme });
      await goAvailability(page);
      const pane = page.locator('section[data-pane="availability"]');
      const info = await pane.evaluate(node => {
        const grids = [...node.querySelectorAll('.rmReceptionSlots')];
        const bars = [...node.querySelectorAll('.rmReceptionSlots .rmReceptionMeterFill')];
        return {
          filling: grids.map(grid => grid.classList.contains('is-filling')),
          durations: [...new Set(bars.map(bar => getComputedStyle(bar).animationDuration))],
          delays: bars.map(bar => getComputedStyle(bar).animationDelay),
          names: [...new Set(bars.map(bar => getComputedStyle(bar).animationName))],
          seats: [...node.querySelectorAll('.rmReceptionSlots .rmReceptionSlot')].map(button => [button.dataset.time, button.querySelector('.rmReceptionSeats')?.textContent ?? null, button.querySelector('.rmReceptionMeter')?.getAttribute('aria-label') ?? null]),
          legend: node.querySelector('.rmReceptionCapLegend')?.hidden === false ? node.querySelector('.rmReceptionCapLegend').textContent : null,
          overflow: document.scrollingElement.scrollWidth - innerWidth,
        };
      });
      assert.deepEqual(info.filling, [true, true], name + ' : remplissage à l’ouverture');
      assert.deepEqual(info.durations, ['0.72s']);
      assert.deepEqual(info.names, ['rmReceptionFill']);
      assert.deepEqual(info.delays, info.delays.map((_, i) => (i * 0.035).toFixed(3).replace(/\.?0+$/, '') + 's'), '35 ms par ligne, tous services confondus');
      assert.ok(info.legend?.startsWith('Places libres sur tables ouvertes'), 'libellé exact');
      for (const [time, text, label] of info.seats) {
        if (time === '19:45') { assert.equal(text, 'Places à revérifier'); assert.equal(label, null, 'unknown : aucune jauge'); continue; }
        const expected = await page.evaluate(([d, t]) => window.expectedSeats(d, t), ['2032-11-08', time]);
        assert.equal(text, expected.free + ' / ' + expected.open + ' libres', time);
        assert.match(label, new RegExp('^' + expected.free + ' places? libres? sur 40, sur tables ouvertes$'));
      }
      assert.ok(info.overflow <= 0, name + ' : aucun défilement horizontal');
      // Clavier : flèches entre créneaux, focus visible.
      const first = pane.locator('.rmReceptionSlots').first().locator('button:not([disabled])').first();
      await first.focus();
      await page.keyboard.press('ArrowRight');
      assert.equal(await page.evaluate(() => document.activeElement.dataset.time), '12:15');
      assert.notEqual(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), 'none');
      if (shots) await page.waitForTimeout(1200), await page.screenshot({ path: path.join(shots, name + '-' + (colorScheme === 'dark' ? 'sombre' : 'clair') + '-disponibilites-jauges.jpg'), type: 'jpeg', quality: 70, fullPage: true });
      assert.deepEqual(errors, []);
      await context.close();
      passed++;
      console.log('PASS jauges ' + name + ' ' + colorScheme);
    }

    // 2) Changement de couverts : aucune relecture de capacité, mêmes éléments, pas de rejeu, verdicts revus.
    {
      const { context, page } = await open({ width: 1440, height: 900 });
      await goAvailability(page);
      await page.waitForFunction(() => !document.querySelector('.rmReceptionSlots.is-filling'), null, { timeout: 3000 });
      const before = await page.evaluate(() => {
        window.capacityCalls.length = 0;
        document.querySelectorAll('.rmReceptionMeterFill').forEach((bar, i) => { bar.dataset.probe = String(i); });
        return [...document.querySelectorAll('section[data-pane="availability"] .rmReceptionSlots .rmReceptionMeterFill')].map(bar => bar.style.width);
      });
      await page.fill('#rmReceptionAvailGuests', '8');
      await page.locator('#rmReceptionAvailGuests').dispatchEvent('change');
      await page.locator('section[data-pane="availability"] .rmReceptionSlot[data-time="12:15"][data-state="fully_booked"]').waitFor();
      const after = await page.evaluate(() => ({
        calls: window.capacityCalls.length,
        probes: [...document.querySelectorAll('section[data-pane="availability"] .rmReceptionSlots .rmReceptionMeterFill')].map(bar => bar.dataset.probe ?? null),
        widths: [...document.querySelectorAll('section[data-pane="availability"] .rmReceptionSlots .rmReceptionMeterFill')].map(bar => bar.style.width),
        filling: document.querySelectorAll('.rmReceptionSlots.is-filling').length,
        general: document.querySelector('[data-service="lunch"] .rmReceptionGeneral').textContent,
      }));
      assert.equal(after.calls, 0, 'la capacité physique ne dépend pas des couverts');
      assert.ok(after.probes.every(probe => probe !== null), 'jauges mises à jour sur place');
      assert.deepEqual(after.widths, before, 'valeurs physiques inchangées');
      assert.equal(after.filling, 0, 'pas de rejeu au changement de couverts');
      assert.match(after.general, /^Pour 8 couverts : /, 'état du groupe actualisé');
      // Actualisation à mi-vie : la valeur glisse (transition), sans rejeu.
      const transition = await page.locator('.rmReceptionSlots .rmReceptionMeterFill').first().evaluate(bar => getComputedStyle(bar).transitionProperty + ' ' + getComputedStyle(bar).transitionDuration);
      assert.match(transition, /^width, background-color 0\.32s, 0\.2s$/);

      // 3) Changement de jour : rejeu ; changements rapides : seule la dernière réponse compte.
      await page.evaluate(() => { window.capacityDelay['2032-11-09'] = 500; window.capacityDelay['2032-11-10'] = 50; });
      await page.fill('#rmReceptionAvailDate', '2032-11-09');
      await page.locator('#rmReceptionAvailDate').dispatchEvent('change');
      await page.fill('#rmReceptionAvailDate', '2032-11-10');
      await page.locator('#rmReceptionAvailDate').dispatchEvent('change');
      await page.locator('.rmReceptionSlots.is-filling').first().waitFor({ state: 'attached' });
      await page.waitForTimeout(700);   // la réponse lente du 09 arrive après celle du 10
      const day10 = await page.evaluate(() => [...document.querySelectorAll('section[data-pane="availability"] .rmReceptionSlot')].map(b => [b.dataset.time, b.querySelector('.rmReceptionSeats')?.textContent]));
      for (const [time, text] of day10) {
        if (time === '19:45') continue;
        const expected = await page.evaluate(([d, t]) => window.expectedSeats(d, t), ['2032-11-10', time]);
        assert.equal(text, expected.free + ' / 40 libres', 'réponse obsolète du 09 ignorée (' + time + ')');
      }

      // 4) Valeurs périmées puis hors connexion : aucune jauge, libellé à revérifier.
      await page.evaluate(() => { window.fakeNow += 3 * 60000; window.capacityMode = 'network'; return window.space.refresh(); });
      await page.fill('#rmReceptionAvailGuests', '3');
      await page.locator('#rmReceptionAvailGuests').dispatchEvent('change');
      await page.waitForFunction(() => document.querySelectorAll('section[data-pane="availability"] .rmReceptionSlots .rmReceptionMeter').length === 0, null, { timeout: 5000 });
      assert.ok(await page.evaluate(() => [...document.querySelectorAll('section[data-pane="availability"] .rmReceptionSeats')].every(n => n.textContent === 'Places à revérifier')));
      await page.evaluate(() => { window.capacityMode = 'known'; window.fakeNow = Date.now(); });
      await page.evaluate(() => window.setOnline(false));
      assert.equal(await page.locator('section[data-pane="availability"] .rmReceptionSlots .rmReceptionMeter').count(), 0, 'hors connexion : aucun chiffre');
      await context.close();
      passed++;
      console.log('PASS couverts, changement de jour, réponses obsolètes, repli réseau');
    }

    // RM395: the initial load, date change and service-hours event must share one in-flight
    // request per day (capacity) and date/party-size (verdict); no duplicate server probes.
    {
      const { context, page, errors } = await open({ width: 834, height: 1194 });
      await page.evaluate(() => {
        window.capacityCalls.length = 0;
        window.verdictCalls.length = 0;
        window.capacityDelay['2032-11-09'] = 250;
        window.verdictDelay['2032-11-09'] = 250;
        window.space.show('availability');
        const date = document.querySelector('#rmReceptionAvailDate');
        date.value = '2032-11-09';
        date.dispatchEvent(new Event('change'));
        date.dispatchEvent(new Event('change'));
        window.dispatchEvent(new Event('restomanager:hours'));
      });
      const slot = page.locator('[data-service="dinner"] [data-time="19:00"]');
      const expected = await page.evaluate(() => window.expectedSeats('2032-11-09', '19:00'));
      await page.waitForFunction(text => document.querySelector('[data-service="dinner"] [data-time="19:00"] .rmReceptionSeats[data-state="known"]')?.textContent === text, expected.free + ' / ' + expected.open + ' libres');
      await slot.locator('.rmReceptionSlotState').waitFor();
      await page.waitForFunction(() => document.querySelector('[data-service="dinner"] [data-time="19:00"]')?.dataset.state === 'available');
      const batches = await page.evaluate(() => {
        const inspect = calls => {
          const selected = calls.filter(a => a.p_starts[0].startsWith('2032-11-09'));
          return [selected.length, new Set(selected.map(a => JSON.stringify(a.p_starts))).size];
        };
        return { capacity: inspect(window.capacityCalls), verdict: inspect(window.verdictCalls) };
      });
      for (const [label, [calls, unique]] of Object.entries(batches)) {
        assert.ok(unique > 0, label + ' : observations serveur reçues');
        assert.equal(calls, unique, label + ' : aucun lot identique concurrent');
      }
      assert.deepEqual(errors, []);
      await context.close();
      passed++;
      console.log('PASS partage des requêtes en vol de capacité et de disponibilité');
    }

    // 5) prefers-reduced-motion : aucune animation, aucune transition.
    {
      const { context, page } = await open({ width: 834, height: 1194, reducedMotion: 'reduce' });
      await goAvailability(page);
      const motion = await meters(page).first().evaluate(bar => [getComputedStyle(bar).animationName, getComputedStyle(bar).transitionDuration]);
      assert.deepEqual(motion, ['none', '0s']);
      await context.close();
      passed++;
      console.log('PASS prefers-reduced-motion');
    }

    // 6) Contrat absent : aucune jauge, aucun chiffre, aucune légende, un seul appel.
    {
      const { context, page } = await open({ width: 390, height: 844, query: '?capacity=missing' });
      await page.locator('.rmReceptionNavButton[data-pane="availability"]').click();
      await page.locator('section[data-pane="availability"] .rmReceptionSlot[data-state="available"]').first().waitFor();
      await page.waitForTimeout(150);
      const view = await page.evaluate(() => ({
        meters: document.querySelectorAll('.rmReceptionMeter:not(.rmReceptionCapLegend .rmReceptionMeter)').length,
        seats: document.querySelectorAll('.rmReceptionSeats').length,
        legend: document.querySelector('.rmReceptionCapLegend').hidden,
        calls: window.capacityCalls.length,
        digits: /\d+ \/ \d+ libres/.test(document.body.textContent),
      }));
      // Une seule lecture (deux lots de 8 instants en parallèle), puis plus aucun appel.
      assert.deepEqual(view, { meters: 0, seats: 0, legend: true, calls: 2, digits: false });
      await page.fill('#rmReceptionAvailDate', '2032-11-09');
      await page.locator('#rmReceptionAvailDate').dispatchEvent('change');
      await page.waitForTimeout(150);
      assert.equal(await page.evaluate(() => window.capacityCalls.length), 2, 'plus aucun appel au contrat absent');
      await context.close();
      passed++;
      console.log('PASS contrat #384 absent : aucune jauge fictive');
    }
    console.log(`\n${passed} scénarios jauges Réception réussis.`);
  } finally {
    await browser?.close();
    server.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
