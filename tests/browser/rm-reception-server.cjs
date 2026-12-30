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
  '/ui/reception/service-slots.mjs': 'text/javascript',
  '/ui/reception/slot-board.mjs': 'text/javascript',
  '/ui/reception/mentions-gateway.mjs': 'text/javascript',
  '/ui/live-floor/lf-guest-mentions.mjs': 'text/javascript',
  '/ui/live-floor/lf-guest-mentions-ui.mjs': 'text/javascript',
  '/ui/live-floor/lf-icons.mjs': 'text/javascript',
  '/lucide-local.js': 'text/javascript',
};
const fixture = `<!doctype html><html lang="fr"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Recette espace Réception raccordé</title>
<link rel="stylesheet" href="/ui/tokens.css"><link rel="stylesheet" href="/ui/reception/availability-panel.css">
<link rel="stylesheet" href="/ui/reception/reception.css">
<style>body{margin:0;padding:16px;background:var(--rmds-canvas);color:var(--rmds-text);font-family:var(--rmds-font)}</style>
<main><h1>Réception</h1><div id="space"></div></main>
<script>window.RestoSharedHours = { duration: 90, weeklySchedule: null, shifts: { lunch: { enabled: true, start: '12:00', end: '14:30' }, dinner: { enabled: true, start: '19:00', end: '21:30' } } };</script>
<script src="/lucide-local.js"></script>
<script src="/booking-availability.js"></script>
<script src="/reservation-engine.js"></script>
<script type="module">
import { createReceptionServerGateway } from '/ui/reception/server-gateway.mjs';
import { mountReceptionSpace } from '/ui/reception/reception-space.mjs';
import { createMentionsGateway } from '/ui/reception/mentions-gateway.mjs';
const mentionsOn = !location.search.includes('mentions=off');
const mentionStore = new Map();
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
// Autre poste (Restaurant ou seconde Réception) qui prend un créneau entre vérification et confirmation.
window.takeElsewhere = time => taken.add(time);
window.forbid = false;
let online = true;
const civil = iso => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const handlers = {
  reception_availability_v1: a => a.p_starts.map(start => ({ start, state: taken.has(civil(start)) ? 'fully_booked' : 'available' })),
  reception_confirm_booking_v1: a => {
    const time = civil(a.p_start);
    if (taken.has(time)) return { ok: false, state: 'fully_booked' };
    taken.add(time);
    const row = { id: 'a' + (db.reservations.length + 1), venue: 'A', type: 'hotel', client: a.p_name, hotelRoom: a.p_room, date: '2032-11-08', time, guests: a.p_guests, status: 'reserved', timeChangedByRestaurant: false, editVersion: 'v1', details: a.p_notes + '\\n[RESTOMANAGER:HOTEL]' };
    window.confirmedNotes = a.p_notes;
    db.reservations.push(row);
    db.events.push({ id: 'e' + (db.events.length + 1), venue: 'A', kind: 'created', createdAt: '2032-11-08T17:30:00Z', readAt: null, reservationId: row.id, reservation: { hotelRoom: row.hotelRoom, guests: row.guests, date: row.date, time } });
    const { venue, ...visible } = row;
    return { ok: true, reservation: visible };
  },
  guest_mentions_read_v1: a => a.p_ids.filter(id => db.reservations.some(r => r.id === id && r.venue === 'A'))
    .map(id => ({ id, revision: mentionStore.get(id)?.revision ?? 0, mentions: mentionStore.get(id)?.mentions ?? null })),
  guest_mentions_write_v1: a => {
    if (!db.reservations.some(r => r.id === a.p_id && r.venue === 'A')) return { error: { code: 'P0002' } };
    const revision = mentionStore.get(a.p_id)?.revision ?? 0;
    if (revision !== a.p_revision) return { error: { code: 'RM001' } };
    // Contrat #360 suite : pierre tombale, révision monotone (jamais de retour à 0).
    if (a.p_mentions === null) { mentionStore.set(a.p_id, { revision: revision + 1, mentions: null }); return { id: a.p_id, revision: revision + 1, mentions: null }; }
    mentionStore.set(a.p_id, { revision: revision + 1, mentions: a.p_mentions });
    return { id: a.p_id, revision: revision + 1, mentions: a.p_mentions };
  },
  reception_reservations_v1: () => db.reservations.filter(r => r.venue === 'A').map(({ venue, tables, ...r }) => r),
  reception_notifications_v1: () => db.events.filter(e => e.venue === 'A').map(({ venue, ...e }) => e),
  reception_mark_notifications_read_v1: a => db.events.filter(e => e.venue === 'A' && a.p_ids.includes(e.id) && !e.readAt).map(e => (e.readAt = '2032-11-08T17:40:00Z')).length,
};
const rpc = async (name, args) => {
  window.rpcCalls.push(name);
  if (window.forbid) return { data: null, error: { code: '42501', details: 'FORBIDDEN', message: 'Accès réservé' } };
  if (name.startsWith('guest_mentions') && !mentionsOn) return { data: null, error: { code: 'PGRST202' } };
  const data = handlers[name](args);
  if (data?.error) return { data: null, error: data.error };
  return { data, error: null };
};
const gateway = createReceptionServerGateway({ rpc, parisInstant: ReservationEngine.parisInstant,
  encodeNotes: r => [r.notes, r.allergies ? 'ALLERGIES À VÉRIFIER : ' + r.allergies : ''].filter(Boolean).join('\\n') });
const decode = (raw = '') => ({ notes: raw.split('\\n').filter(l => !l.startsWith('ALLERGIES') && !l.startsWith('[RESTO')).join('\\n'),
  allergies: (raw.split('\\n').find(l => l.startsWith('ALLERGIES À VÉRIFIER : ')) ?? '').slice(23) });
window.actions = [];
window.space = mountReceptionSpace(document.getElementById('space'), {
  gateway, availability: RestoAvailability, engine: ReservationEngine, today: () => '2032-11-08', now: () => '18:00', online: () => online,
  mentions: createMentionsGateway({ rpc }), details: { decode, encode: () => '', validate: (_, __, v) => v },
  onAction: (kind, id) => window.actions.push(kind + ':' + id), refreshMs: 0,
});
window.setOnline = value => { online = value; return window.space.setOnline(); };
</script></html>`;

const forbidden = /T42|secret|\b[Tt]ables?\b|\brangs?\b|fusion|Live Floor|Coup de feu|établissement B|999/;

async function main() {
  const server = http.createServer(async (req, res) => {
    try {
      res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; form-action 'none'");
      const url = new URL(req.url, 'http://local').pathname;
      if (url === '/') return res.writeHead(200, { 'Content-Type': 'text/html' }).end(fixture);
      if (!Object.hasOwn(files, url)) return res.writeHead(404).end();
      return res.writeHead(200, { 'Content-Type': files[url] }).end(await readFile(path.join(root, url.slice(1))));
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
      if (process.env.RM_DEBUG) { page.on('console', m => console.log('console', m.text())); page.on('pageerror', e => console.log('pageerror', e.message)); page.on('response', r => { if (r.status() >= 400) console.log('http', r.status(), r.url()); }); }
      // Thème sombre : contrat mentions absent (PGRST202), rien ne doit paraître enregistré.
      await page.goto(origin + (colorScheme === 'dark' ? '/?mentions=off' : '/'));
      const tap = loc => touch ? loc.tap() : loc.click();
      const space = page.locator('#space');

      // Suivi et notifications chargés depuis les RPC Réception, établissement A seulement.
      await space.getByText('Heure modifiée par le restaurant').first().waitFor();
      await space.getByText('12:00 → 08/11 12:30').waitFor({ state: 'attached' });
      assert.equal(await space.locator('[data-reservation]').count(), 1);

      // Navigation dédiée : quatre espaces, badge des notifications non lues.
      const nav = space.getByRole('navigation', { name: 'Espace Réception' });
      assert.deepEqual(await nav.getByRole('button').allInnerTexts().then(t => t.map(x => x.replace(/\s+/g, ' ').trim())), ['Suivi', 'Nouvelle réservation', 'Disponibilités', '1 Notifications']);
      await nav.getByRole('button', { name: 'Notifications, 1 non lue' }).waitFor();

      // Disponibilités dès l'ouverture, sans nombre de couverts : état général par service.
      await tap(nav.getByRole('button', { name: 'Disponibilités' }));
      const dinner = space.locator('.rmReceptionAvailCard[data-service="dinner"]');
      await dinner.getByText(/État général : 9 créneaux disponibles\. Vérifié à/).waitFor();
      await space.locator('.rmReceptionAvailCard[data-service="lunch"]').getByText('Plus aucun créneau à venir pour ce service.').waitFor();
      assert.equal(await dinner.locator('[data-time="20:30"] small').innerText(), 'Complet');
      assert.equal(await dinner.locator('[data-time="18:45"]').count(), 0, 'Aucun créneau passé ou hors service');
      if (width === 390 && colorScheme === 'light') {
        // Refresh of an existing card must never reuse the date/party of its first render.
        const dateControl = space.locator('#rmReceptionAvailDate');
        const guestControl = space.locator('#rmReceptionAvailGuests');
        await dateControl.fill('2032-11-09');
        await dateControl.dispatchEvent('change');
        await guestControl.fill('5');
        await guestControl.dispatchEvent('change');
        await dinner.getByText(/^Pour 5 couverts : .*Vérifié à/).waitFor();
        await tap(dinner.getByRole('button', { name: '19:45 — Disponible — Réserver' }));
        assert.equal(await space.locator('[data-pane="book"] [name=date]').inputValue(), '2032-11-09');
        assert.equal(await space.locator('[data-pane="book"] [name=guests]').inputValue(), '5');
        await tap(nav.getByRole('button', { name: 'Disponibilités' }));
        await dateControl.fill('2032-11-08');
        await dateControl.dispatchEvent('change');
        await guestControl.fill('2');
        await guestControl.dispatchEvent('change');
        await dinner.getByText(/^Pour 2 couverts : .*Vérifié à/).waitFor();
      }
      await tap(dinner.getByRole('button', { name: '19:45 — Disponible — Réserver' }));
      await space.getByRole('heading', { name: 'Nouvelle réservation' }).waitFor();
      await space.locator('[data-pane="book"] [data-time="19:45"][aria-pressed="true"]').waitFor();

      // Nouvelle réservation : état général distinct de la compatibilité du groupe ; 20:30 complet → alternatives.
      const book = space.locator('[data-pane="book"]');
      await book.locator('[name=room]').fill('305');
      await book.locator('[name=name]').fill('Paul Fictif');
      await book.locator('[name=name]').dispatchEvent('change');
      await book.getByText(/Dîner · 19:00–21:30 — Vérification pour la chambre : 9 créneaux disponibles/).waitFor();
      await book.getByText('Pour 2 couverts, chambre 305 : 9 créneaux compatibles.').waitFor();
      assert.equal(await book.locator('input[type=time]').count(), 0, 'Plus de champ horaire brut');
      await tap(book.locator('[data-time="20:30"]'));
      const alt = book.locator('.rmReceptionAlternativeOptions').getByRole('button', { name: /21:00/ });
      await alt.waitFor();
      assert.equal(await space.getByRole('button', { name: 'Confirmer la réservation' }).isDisabled(), true);
      for (const button of await space.locator('button:visible').all()) assert.ok((await button.boundingBox()).height >= 44, 'Cible tactile ≥ 44 px');
      await tap(alt);
      await page.waitForFunction(() => !document.querySelector('.rmReceptionAction--primary').disabled);
      assert.equal(await book.locator('[name=room]').inputValue(), '305', 'La saisie est conservée');
      await book.locator('[data-time="21:00"][aria-pressed="true"]').waitFor();
      // Allergies distinctes des consignes ; mentions VIP + Habitué cumulées et Anniversaire.
      await book.getByLabel('Allergies et intolérances').fill('Arachide fictive');
      await book.getByLabel('Consignes').fill('Table calme');
      const fieldset = book.locator('[data-lfx-mentions]');
      if (colorScheme === 'light') {
        await tap(fieldset.getByRole('button', { name: 'VIP' }));
        await tap(fieldset.getByRole('button', { name: 'Habitué' }));
        await tap(fieldset.getByText('Anniversaire', { exact: true }));
      } else {
        assert.equal(await fieldset.getByRole('button', { name: 'VIP' }).isDisabled(), true, 'Mentions désactivées sans contrat serveur');
        await fieldset.getByText(/en attente d’activation/).waitFor();
      }
      await page.waitForFunction(() => !document.querySelector('.rmReceptionAction--primary').disabled);
      // Multi-postes : 21:00 est pris ailleurs → refus serveur à la confirmation, alternatives vérifiées.
      await page.evaluate(() => window.takeElsewhere('21:00'));
      await tap(space.getByRole('button', { name: 'Confirmer la réservation' }));
      await book.locator('[data-time="21:00"][data-state="fully_booked"]').waitFor();
      const after = book.locator('.rmReceptionAlternativeOptions').getByRole('button', { name: /21:30/ });
      await after.waitFor();
      assert.equal(await book.getByLabel('Allergies et intolérances').inputValue(), 'Arachide fictive', 'Saisie conservée après refus');
      await tap(after);
      await page.waitForFunction(() => !document.querySelector('.rmReceptionAction--primary').disabled);
      await tap(space.getByRole('button', { name: 'Confirmer la réservation' }));
      await space.getByText('Réservation confirmée pour 21:30.').waitFor();
      assert.equal(await page.evaluate(() => window.rpcCalls.filter(n => n === 'reception_confirm_booking_v1').length), 2, 'Une seule réservation créée');
      assert.equal(await page.evaluate(() => window.confirmedNotes), 'Table calme\nALLERGIES À VÉRIFIER : Arachide fictive');
      // Suivi et notifications actualisés après confirmation.
      await tap(nav.getByRole('button', { name: 'Suivi' }));
      const card = space.locator('[data-reservation="a3"]');
      await card.waitFor();
      await card.getByText('Allergies : Arachide fictive').waitFor();
      if (colorScheme === 'light') {
        for (const label of ['VIP', 'Habitué', 'Anniversaire']) await card.locator('.lfx-badge').getByText(label, { exact: true }).waitFor();
        assert.deepEqual(await card.locator('.lfx-badge').evaluateAll(n => n.map(b => b.dataset.mention)), ['allergy', 'vip', 'regular', 'birthday'], 'Allergies toujours en premier');
      } else assert.equal(await card.locator('[data-mention="vip"]').count(), 0, 'Aucune mention simulée');
      await tap(nav.getByRole('button', { name: /^Notifications/ }));
      await space.getByText('Chambre 305 · 2 couverts · 08/11 21:30.').waitFor();
      await page.waitForFunction(() => document.querySelectorAll('.rmReceptionNotification--unread').length === 0);
      await nav.getByRole('button', { name: 'Notifications' }).waitFor();
      await tap(nav.getByRole('button', { name: 'Suivi' }));

      // Hors connexion : consultation conservée, écritures coupées.
      await page.evaluate(() => window.setOnline(false));
      assert.equal(await space.getByRole('button', { name: /^Annuler/ }).first().isDisabled(), true);
      await space.getByText(/Hors connexion : consultation seule/).waitFor();
      await tap(nav.getByRole('button', { name: 'Nouvelle réservation' }));
      assert.equal(await space.getByRole('button', { name: 'Confirmer la réservation' }).isDisabled(), true);
      await book.locator('[data-state="stale"]').first().waitFor();
      await book.getByText(/à revérifier hors connexion|Disponibilités à revérifier/).first().waitFor();
      await page.evaluate(() => window.setOnline(true));
      await book.locator('[data-state="available"]').first().waitFor();
      await tap(nav.getByRole('button', { name: 'Suivi' }));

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
