'use strict';
// RM-RECEPTION-370-SERVER — espace Réception monté par reception-space.mjs, raccordé aux RPC
// Réception via server-gateway.mjs. Les RPC sont simulées en mémoire dans la page (fixtures
// fictives, deux établissements) : aucun trafic extérieur, aucune notification envoyée.
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../..');
const files = {
  '/booking-availability.js': 'text/javascript',
  '/reservation-engine.js': 'text/javascript',
  '/ui/tokens.css': 'text/css',
  '/ui/reception/availability-panel.mjs': 'text/javascript',
  '/ui/reception/availability-panel.css': 'text/css',
  '/ui/reception/booking-flow.mjs': 'text/javascript',
  '/ui/reception/engine-adapter.mjs': 'text/javascript',
  '/ui/reception/notifications.mjs': 'text/javascript',
  '/ui/reception/reservations-view.mjs': 'text/javascript',
  '/ui/reception/server-gateway.mjs': 'text/javascript',
  '/ui/reception/reception-space.mjs': 'text/javascript',
  '/ui/reception/reception.css': 'text/css',
};
const fixture = `<!doctype html><html lang="fr"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Recette espace Réception raccordé</title>
<link rel="stylesheet" href="/ui/tokens.css"><link rel="stylesheet" href="/ui/reception/availability-panel.css">
<link rel="stylesheet" href="/ui/reception/reception.css">
<style>body{margin:0;padding:16px;background:var(--rmds-canvas);color:var(--rmds-text);font-family:var(--rmds-font)}</style>
<main><h1>Réception</h1><div id="space"></div></main>
<script src="/booking-availability.js"></script>
<script src="/reservation-engine.js"></script>
<script type="module">
import { createReceptionServerGateway } from '/ui/reception/server-gateway.mjs';
import { mountReceptionSpace } from '/ui/reception/reception-space.mjs';
// Serveur simulé : deux établissements, la Réception connectée appartient à A.
const db = {
  reservations: [
    { id: 'a1', venue: 'A', type: 'hotel', client: 'Élodie Martin', hotelRoom: '214', date: '2032-11-08', time: '12:30', guests: 2, status: 'reserved', timeChangedByRestaurant: true, tables: ['T42'] },
    { id: 'b1', venue: 'B', type: 'hotel', client: 'Client établissement B', hotelRoom: '999', date: '2032-11-08', time: '20:00', guests: 2, status: 'reserved' },
  ],
  events: [
    { id: 'e1', venue: 'A', kind: 'time_changed', createdAt: '2032-11-08T11:00:00Z', readAt: null, reservationId: 'a1', reservation: { hotelRoom: '214', guests: 2, date: '2032-11-08', time: '12:30', previousTime: '12:00' } },
    { id: 'e2', venue: 'B', kind: 'created', createdAt: '2032-11-08T11:00:00Z', readAt: null, reservationId: 'b1', reservation: { hotelRoom: '999' } },
  ],
};
const taken = new Set(['20:30', '20:00']);
window.rpcCalls = [];
window.forbid = false;
let online = true;
const civil = iso => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const handlers = {
  reception_availability_v1: a => a.p_starts.map(start => ({ start, state: taken.has(civil(start)) ? 'fully_booked' : 'available' })),
  reception_confirm_booking_v1: a => {
    const time = civil(a.p_start);
    if (taken.has(time)) return { ok: false, state: 'fully_booked' };
    taken.add(time);
    const row = { id: 'a' + (db.reservations.length + 1), venue: 'A', type: 'hotel', client: a.p_name, hotelRoom: a.p_room, date: '2032-11-08', time, guests: a.p_guests, status: 'reserved', timeChangedByRestaurant: false };
    db.reservations.push(row);
    db.events.push({ id: 'e' + (db.events.length + 1), venue: 'A', kind: 'created', createdAt: '2032-11-08T17:30:00Z', readAt: null, reservationId: row.id, reservation: { hotelRoom: row.hotelRoom, guests: row.guests, date: row.date, time } });
    const { venue, ...visible } = row;
    return { ok: true, reservation: visible };
  },
  reception_reservations_v1: () => db.reservations.filter(r => r.venue === 'A').map(({ venue, tables, ...r }) => r),
  reception_notifications_v1: () => db.events.filter(e => e.venue === 'A').map(({ venue, ...e }) => e),
  reception_mark_notifications_read_v1: a => db.events.filter(e => e.venue === 'A' && a.p_ids.includes(e.id) && !e.readAt).map(e => (e.readAt = '2032-11-08T17:40:00Z')).length,
};
const rpc = async (name, args) => {
  window.rpcCalls.push(name);
  if (window.forbid) return { data: null, error: { code: '42501', details: 'FORBIDDEN', message: 'Accès réservé' } };
  return { data: handlers[name](args), error: null };
};
const gateway = createReceptionServerGateway({ rpc, parisInstant: ReservationEngine.parisInstant });
window.actions = [];
window.space = mountReceptionSpace(document.getElementById('space'), {
  gateway, availability: RestoAvailability, today: () => '2032-11-08', now: () => '18:00', online: () => online,
  onAction: (kind, id) => window.actions.push(kind + ':' + id), refreshMs: 0,
});
window.setOnline = value => { online = value; return window.space.setOnline(); };
</script></html>`;

const forbidden = /T42|secret|\b[Tt]ables?\b|\brangs?\b|fusion|Live Floor|Coup de feu|établissement B|999/;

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
      const outside = [];
      await context.route('**/*', route => {
        if (new URL(route.request().url()).origin === origin) return route.continue();
        outside.push(route.request().url());
        return route.abort();
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', err => errors.push(err.message));
      await page.goto(origin);
      const tap = loc => touch ? loc.tap() : loc.click();
      const space = page.locator('#space');

      // Suivi et notifications chargés depuis les RPC Réception, établissement A seulement.
      await space.getByText('Heure modifiée par le restaurant').first().waitFor();
      await space.getByText('12:00 → 08/11 12:30').waitFor();
      assert.equal(await space.locator('[data-reservation]').count(), 1);

      // Saisie : 20:30 complet → alternatives vérifiées par le serveur → choix → confirmation.
      await space.locator('[name=room]').fill('305');
      await space.locator('[name=name]').fill('Paul Fictif');
      await space.locator('[name=time]').fill('20:30');
      await space.locator('[name=time]').dispatchEvent('change');
      const alt = space.getByRole('button', { name: /21:00/ });
      await alt.waitFor();
      assert.equal(await space.getByRole('button', { name: 'Confirmer la réservation' }).isDisabled(), true);
      for (const button of await space.locator('button:visible').all()) assert.ok((await button.boundingBox()).height >= 44, 'Cible tactile ≥ 44 px');
      await tap(alt);
      await page.waitForFunction(() => !document.querySelector('.rmReceptionAction--primary').disabled);
      assert.equal(await space.locator('[name=room]').inputValue(), '305', 'La saisie est conservée');
      await tap(space.getByRole('button', { name: 'Confirmer la réservation' }));
      await space.getByText('Réservation confirmée pour 21:00.').waitFor();
      // Suivi et notifications actualisés après confirmation.
      await space.locator('[data-reservation]').nth(1).waitFor();
      await space.getByText('Chambre 305 · 2 couverts · 08/11 21:00.').waitFor();
      await tap(space.getByRole('button', { name: 'Tout marquer comme lu' }));
      await page.waitForFunction(() => document.querySelectorAll('.rmReceptionNotification--unread').length === 0);

      // Hors connexion : consultation conservée, écritures coupées.
      await page.evaluate(() => window.setOnline(false));
      assert.equal(await space.getByRole('button', { name: /^Annuler/ }).first().isDisabled(), true);
      assert.equal(await space.getByRole('button', { name: 'Confirmer la réservation' }).isDisabled(), true);
      await page.evaluate(() => window.setOnline(true));

      // Refus serveur des droits Réception : message explicite, écran figé, plus d'appel.
      await page.evaluate(() => { window.forbid = true; return window.space.refresh(); });
      await space.getByRole('alert').getByText(/droits Réception/).waitFor();
      const calls = await page.evaluate(() => window.rpcCalls.length);
      assert.equal(await space.locator('[name=room]').isDisabled(), true);
      await page.evaluate(() => window.space.refresh());
      assert.equal(await page.evaluate(() => window.rpcCalls.length), calls);

      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Pas de défilement horizontal');
      assert.doesNotMatch(await page.locator('main').innerText(), forbidden);
      assert.deepEqual(errors, []);
      assert.deepEqual(outside, []);
      await context.close();
      console.log(width + 'px ' + colorScheme + ' OK');
    }
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
