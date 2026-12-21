'use strict';
// Reception components (#360) composed on fictitious data, no external traffic.
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../..');
const files = {
  '/booking-availability.js': 'text/javascript',
  '/ui/tokens.css': 'text/css',
  '/ui/reception/availability-panel.mjs': 'text/javascript',
  '/ui/reception/availability-panel.css': 'text/css',
  '/ui/reception/booking-flow.mjs': 'text/javascript',
  '/ui/reception/engine-adapter.mjs': 'text/javascript',
  '/ui/reception/notifications.mjs': 'text/javascript',
  '/ui/reception/reservations-view.mjs': 'text/javascript',
  '/ui/reception/reception.css': 'text/css',
};
const fixture = `<!doctype html><html lang="fr"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Recette espace Réception</title>
<link rel="stylesheet" href="/ui/tokens.css"><link rel="stylesheet" href="/ui/reception/availability-panel.css">
<link rel="stylesheet" href="/ui/reception/reception.css">
<style>body{margin:0;padding:16px;background:var(--rmds-canvas);color:var(--rmds-text);font-family:var(--rmds-font)}input{min-block-size:44px;font:inherit}</style>
<main>
<h1>Réception</h1>
<section aria-labelledby="t1"><h2 id="t1">Réservations</h2><div id="list"></div></section>
<section aria-labelledby="t2"><h2 id="t2">Nouvelle réservation</h2>
<form id="form"><label>Chambre <input name="room" value="214"></label>
<label>Couverts <input name="guests" type="number" value="2"></label>
<label>Jour <input name="date" value="2032-11-08"></label><label>Heure <input name="time" value="20:30"></label>
<div id="availability"></div><button id="confirm" class="rmReceptionAction" type="button">Vérifier et réserver</button>
<p id="result" role="status"></p></form></section>
<section aria-labelledby="t3"><h2 id="t3">Notifications</h2><div id="notes"></div></section>
</main>
<script src="/booking-availability.js"></script>
<script type="module">
import { createReceptionAvailabilityPanel } from '/ui/reception/availability-panel.mjs';
import { createReceptionBookingFlow } from '/ui/reception/booking-flow.mjs';
import { createEngineReceptionAdapter } from '/ui/reception/engine-adapter.mjs';
import { createReceptionNotificationList } from '/ui/reception/notifications.mjs';
import { createReceptionReservationList } from '/ui/reception/reservations-view.mjs';
const taken = new Set(['20:30', '20:00']);
let online = true;
window.actions = [];
const adapter = createEngineReceptionAdapter({
  availability: RestoAvailability, today: () => '2032-11-08', now: () => '18:00', online: () => online,
  evaluateSlot: (r, d, t) => RestoAvailability.evaluate({ choices: [{ value: 'secret', label: 'Table 42' }], assess: () => ({ valid: !taken.has(t) }) }),
  confirmReservation: async r => taken.has(r.time) ? { ok: false } : (taken.add(r.time), { ok: true, reservation: { id: 'fictive-1' } }),
});
const form = document.getElementById('form');
const read = () => Object.fromEntries(new FormData(form));
const panel = createReceptionAvailabilityPanel(document.getElementById('availability'), slot => {
  form.elements.date.value = slot.date; form.elements.time.value = slot.time; flow.choose(slot);
});
const flow = createReceptionBookingFlow({ adapter, onChange: s => {
  if (s.view) panel.render({ state: s.view.state }, s.view.alternatives);
  document.getElementById('confirm').disabled = s.phase !== 'ready';
  document.getElementById('result').textContent = s.phase === 'confirmed' ? 'Réservation confirmée.' : s.phase === 'denied' ? s.message : '';
}});
form.addEventListener('change', () => flow.update(read()));
document.getElementById('confirm').addEventListener('click', () => flow.confirm());
const list = createReceptionReservationList(document.getElementById('list'), { onAction: (k, id) => window.actions.push(k + ':' + id) });
list.render([
  { id: 'r1', type: 'hotel', client: 'Élodie Martin', hotelRoom: '214', date: '2032-11-08', time: '20:00', guests: 2, status: 'confirmed', tables: [42] },
  { id: 'r2', type: 'hotel', client: 'Paul Fictif', hotelRoom: '305', date: '2032-11-08', time: '12:30', guests: 3, status: 'reserved', timeChangedByRestaurant: true },
], { filter: 'today', today: '2032-11-08' });
createReceptionNotificationList(document.getElementById('notes')).render([
  { id: 'n1', kind: 'time_changed', createdAt: '2032-11-08T17:00:00Z', reservation: { hotelRoom: '305', guests: 3, date: '2032-11-08', time: '13:00', previousTime: '12:30' } },
  { id: 'n2', kind: 'table_moved', createdAt: '2032-11-08T17:00:00Z', reservation: { tables: [4] } },
], { now: Date.parse('2032-11-08T18:00:00Z') });
window.setOnline = value => { online = value; list.setWritable(value); return flow.update(read()); };
flow.update(read());
</script></html>`;

const forbidden = /Table 42|secret|\b[Tt]ables?\b|\brangs?\b|fusion|Live Floor|Coup de feu/;

async function main() {
  const server = http.createServer(async (req, res) => {
    try {
      res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; form-action 'none'");
      if (req.url === '/') return res.writeHead(200, { 'Content-Type': 'text/html' }).end(fixture);
      if (!Object.hasOwn(files, req.url)) return res.writeHead(404).end();
      return res.writeHead(200, { 'Content-Type': files[req.url] }).end(await readFile(path.join(root, req.url.slice(1))));
    } catch { return res.writeHead(500).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined });
    for (const width of [390, 834, 1440]) for (const colorScheme of ['light', 'dark']) {
      const touch = width <= 834;
      const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme, hasTouch: touch, isMobile: width === 390, serviceWorkers: 'block' });
      await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', err => errors.push(err.message));
      await page.goto(origin);
      const tap = loc => touch ? loc.tap() : loc.click();

      // Follow-up: status labels, actions, no table data.
      await page.locator('#list').getByText('Heure modifiée par le restaurant').waitFor();
      await tap(page.getByRole('button', { name: 'Modifier · Élodie Martin, chambre 214' }));
      assert.deepEqual(await page.evaluate(() => window.actions), ['edit:r1']);

      // 20:30 complete: verified alternatives from the existing engine (19:30 and 21:00, 21:30).
      const alt = page.getByRole('button', { name: /21:00/ });
      await alt.waitFor();
      assert.equal(await page.locator('#confirm').isDisabled(), true);
      for (const button of await page.locator('button').all()) assert.ok((await button.boundingBox()).height >= 44, 'Tap target ≥ 44px');
      await tap(alt);
      await page.waitForFunction(() => !document.getElementById('confirm').disabled);
      assert.equal(await page.locator('[name=room]').inputValue(), '214');
      assert.equal(await page.locator('[name=time]').inputValue(), '21:00');
      await tap(page.locator('#confirm'));
      await page.getByText('Réservation confirmée.', { exact: true }).waitFor();

      // Offline: consultation only, writes disabled, availability to re-check.
      await page.evaluate(() => window.setOnline(false));
      assert.match(await page.locator('#availability [role=status]').textContent(), /à revérifier/);
      assert.equal(await page.locator('#confirm').isDisabled(), true);
      assert.equal(await page.getByRole('button', { name: /^Annuler/ }).first().isDisabled(), true);

      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No horizontal scroll');
      assert.doesNotMatch(await page.locator('main').innerText(), forbidden);
      assert.deepEqual(errors, []);
      await context.close();
      console.log(width + 'px ' + colorScheme + ' OK');
    }
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
