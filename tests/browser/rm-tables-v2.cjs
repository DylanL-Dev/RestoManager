'use strict';
// RM-TABLES-UX — écran Tables V2 dans Chromium. Deux niveaux, données fictives :
//  1. composant monté seul avec les vrais modules, tous formats et thèmes ;
//  2. répétition du raccord dans la vraie page v3-connected.html (module Supabase remplacé).
// Lancer : node tests/browser/rm-tables-v2.cjs   (captures si BROWSER_ARTIFACTS est défini)
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const ops05 = require('../fixtures/rm-ops-05.cjs');
const root = path.resolve(__dirname, '../..'), out = process.env.BROWSER_ARTIFACTS;
const DAY = '2030-01-08';

const HOST = `<!doctype html><html lang="fr" data-theme="__THEME__"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/ui/tokens.css"><link rel="stylesheet" href="/ui/tables-v2/tables-v2.css"><style>body{margin:0;background:var(--rmds-canvas)}main{padding:12px}</style></head><body><main id="host"><p id="ancien">Ancien écran</p></main>
<script src="/reservation-engine.js"></script><script src="/smart-placement-engine.js"></script><script src="/placement-gateway.js"></script><script type="module">
import * as mount from '/ui/tables-v2/tables-mount.mjs';
import { decodeBookingDetails } from '/reservation-details.js';
// Données entièrement fictives. ${DAY}, 20 h 12 (heure de Paris).
const iso = t => new Date('${DAY}T' + t + ':00+01:00').toISOString();
const seats = { 1: 2, 2: 2, 3: 4, 4: 4, 5: 6, 6: 2, 7: 2, 8: 4, 9: 8, 10: 4, 11: 2, 12: 2, 21: 4, 22: 4, 23: 4, 24: 2 };
const tables = Object.entries(seats).reverse().map(([n, capacity]) => ({ id: 't' + n, number: Number(n), capacity, capacityMin: 1, roomId: n > 20 ? 'v' : 'main' }));
const R = (id, client, guests, time, nums, on, x = {}) => ({ id, client, guests, date: '${DAY}', time, startsAt: iso(time), duration: 90, tables: nums, tableIds: nums.map(n => 't' + n), status: on ? 'seated' : 'confirmed', seatedAt: on ? iso(time) : null, hotelRoom: '', allergies: '', ...x });
const M = (vip, regular, occasion = null, occasion_note) => ({ guestMentions: { v: 1, vip, regular, occasion, occasion_note } });
const rows = [R('a', 'Dubois', 2, '19:15', [1], 1, M(false, true)), R('b', 'Bernard', 4, '19:45', [3], 1, M(false, false, 'birthday')), R('c', 'Martin', 4, '20:15', [4], 0, { allergies: 'Noix', ...M(true, false) }),
  R('d', 'Moreau', 5, '19:30', [5], 1), R('e', 'Petit', 2, '18:35', [6], 1), R('f', 'Leroy', 2, '20:15', [7], 0, { hotelRoom: '214' }), R('g', 'Haddad', 8, '20:45', [9], 0, M(false, false, 'other', 'Départ en retraite')), R('h', 'Fontaine', 3, '20:00', [10], 1, { allergies: 'Gluten', ...M(true, true) }),
  R('i', 'Garnier', 2, '19:50', [11], 0), R('j', 'Rossi', 7, '19:45', [21, 22], 1, M(false, false, 'wedding')), R('k', 'Nguyen', 2, '20:15', [24], 0), R('l', 'Lambert', 3, '21:00', [], 0, { hotelRoom: '118' })];
Object.assign(window, {
  RestoNotificationContext: { role: 'fb_admin', restaurantId: 'r', userId: 'u' }, RestoExpressSnapshotRestaurantId: 'r', RestoSharedDataLoaded: true, RestoSyncState: 'ok', RestoSharedReservations: rows, RestoServiceRevision: '7', RestoLastSyncAt: Date.now(),
  RestoSharedHours: { duration: 90, arrivalLimitPercent: 70, shifts: { lunch: { enabled: true, start: '12:00', end: '14:30' }, dinner: { enabled: true, start: '18:30', end: '21:30' } } },
  RestoServiceCapabilities: { escort_hold: 1 }, RestoEscortClaims: { revision: '7', scope: '["r","u"]', ids: ['f'], expiresAt: Infinity }, RestoFusionLinks: [[21, 22]], RestoDraftHolds: [], RestoArrivalBasis: { request: () => ({ status: 'ready', openSeats: 56, physicalSeats: 68 }) },
});
window.RestoEscortClaims.expiresAt = 1e12;
window.RestoLiveFloorSnapshotScope = '["r","u"]';
window.RestoSharedRoomIds = new Map([['main', 'main'], ['v', 'v']]);
window.RestoRoomPlacementProjection = () => ({ scope: '["r","u"]', revision: '7', day: '${DAY}', key: 'dinner', fresh: true, rooms: ['main', 'v'].map(id => ({ room_id: id, state: 'open', active: true })) });
const plan = { rooms: [{ id: 'main', name: 'Grande salle' }, { id: 'v', name: 'Véranda' }], tables };
const container = document.getElementById('host'), legacy = [document.getElementById('ancien')];
window.fell = null; window.ran = [];
window.t = { mount, plan, container, legacy, rows, iso,
  manager: (extra = {}) => mount.mountManagerTables(window, { enabled: true, container, legacy, plan: () => plan, onFallback: why => { window.fell = why; }, ...extra }),
  employee(rights, extra = {}) {
    window.session = { fresh: true, payload: { ok: true, at: iso('20:12'), escort_hold: 1, service: { day: '${DAY}', key: 'dinner', from: iso('18:30'), to: iso('23:00') }, rights, room_states: { day: '${DAY}', key: 'dinner', observedAt: iso('20:12'), rooms: [{ room_id: 'main', state: 'open', active: true }] },
      tables: [5, 6, 7, 8].map(n => ({ id: 't' + n, label: 'Table ' + n, room_id: 'main', room_name: 'Grande salle', seats: seats[n] })),
      reservations: rows.filter(r => ['d', 'e', 'f'].includes(r.id)).map(r => ({ id: r.id, status: r.status, guest_name: r.client, party_size: r.guests, hotel_room: r.hotelRoom || null, starts_at: r.startsAt, ends_at: new Date(Date.parse(r.startsAt) + 5400000).toISOString(), seated_at: r.seatedAt, table_ids: r.tableIds, service_notes: 'ALLERGIES À VÉRIFIER : Sésame', claimed: r.id === 'f', own_claim: r.id === 'f' })) } };
    return mount.mountEmployeeTables(window, { enabled: true, container, legacy, decodeDetails: decodeBookingDetails, events: ['test:session'], session: () => window.session, onFallback: why => { window.fell = why; }, ...extra });
  } };
window.off = mount.mountManagerTables(window, { enabled: mount.tablesV2Enabled(window), container, legacy, plan: () => plan });
window.screen2 = t.manager();
</script></body></html>`;

const bridge = `
export async function requireStaff(){return {user:{id:'fixture-user'},profile:{role:'fb_admin',active:true,display_name:'Équipe fictive',restaurant_id:'fixture-ops-a'}}}
export async function loadSharedService(){return window.__snapshot()}
export async function subscribeSharedService(onSnapshot,onError,onConnection){const apply=async()=>onSnapshot(await loadSharedService());window.addEventListener('fixture:push',apply);onConnection(true);await apply();return ()=>{}}
function query(){const q={then:(yes,no)=>Promise.resolve({data:[],error:null}).then(yes,no)};for(const name of ['select','eq','order','limit','range','in','is','single','maybeSingle','gte','lte'])q[name]=()=>q;return q}
export const supabase={from:query,rpc:async(name)=>{(window.__writes??=[]).push(name);return {data:null,error:{code:'PGRST202'}}},auth:{getUser:async()=>({data:{user:{id:'fixture-user'}}}),signOut:async()=>({error:null})},removeChannel:async()=>{},channel:()=>({on(){return this},subscribe(){return this}})};`;
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };
// Adresse DEV exacte, exigée par la projection des salles #384. Tout est intercepté et le navigateur ne résout aucun nom.
const ORIGIN = 'https://dev.livefloor.fr'; let local = '';
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x'), file = decodeURIComponent(url.pathname).slice(1);
  if (file === 'host.html') return res.writeHead(200, { 'Content-Type': 'text/html' }).end(HOST.replace('__THEME__', url.searchParams.get('theme') === 'dark' ? 'dark' : 'light'));
  if (file.split('/').some(part => part.startsWith('.'))) return res.writeHead(404).end();
  if (file === 'supabase-service-bridge.js') return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(bridge);
  fs.readFile(path.join(root, file), (error, data) => (error ? res.writeHead(404).end() : res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' }).end(data)));
});
const VIEWS = [['telephone', 390, 844], ['telephone-paysage', 844, 390], ['tablette', 820, 1180], ['tablette-paysage', 1180, 820], ['pc', 1440, 900], ['pc-plein-ecran', 1920, 1080]];

async function open(browser, base, { width, height, theme = 'light', reducedMotion = 'reduce', time = `${DAY}T20:12:00+01:00` }) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme, reducedMotion, hasTouch: width < 1300, serviceWorkers: 'block', timezoneId: 'Europe/Paris' });
  await context.route('**/*', async route => { const url = new URL(route.request().url()); return url.origin === base ? route.fulfill({ response: await route.fetch({ url: local + url.pathname + url.search }) }) : route.abort(); });
  const page = await context.newPage(), errors = []; page.setDefaultTimeout(9000);
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.clock.install({ time: new Date(time) });
  return { context, page, errors, done: async () => { assert.deepEqual(errors, []); await context.unrouteAll({ behavior: 'ignoreErrors' }); await context.close(); } };
}
const shot = async (page, name, full = true) => { if (out) { fs.mkdirSync(out, { recursive: true }); await page.screenshot({ path: path.join(out, `rmtv-${name}.png`), fullPage: full }); } };
/** Débordements, cibles tactiles, textes coupés et contrastes calculés sur le rendu. */
const audit = page => page.evaluate(() => {
  const lum = c => { const f = c.map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * f[0] + .7152 * f[1] + .0722 * f[2]; };
  const rgba = s => { const m = s.match(/[\d.]+/g).map(Number); return [m[0], m[1], m[2], m[3] ?? 1]; };
  const mix = (a, b) => [0, 1, 2].map(i => a[i] * a[3] + b[i] * (1 - a[3]));
  const visible = e => e.getClientRects().length && !e.closest('.rmtv-sr');
  const low = [], cut = [];
  for (const el of document.querySelectorAll('.rmtv *')) {
    const text = [...el.childNodes].filter(n => n.nodeType === 3 && n.textContent.trim()).map(n => n.textContent.trim()).join(' ');
    if (!text || !visible(el) || el.disabled) continue;
    const layers = []; let p = el, gradient = false;
    for (; p; p = p.parentElement) { const s = getComputedStyle(p); if (s.backgroundImage !== 'none') { gradient = true; break; } const c = rgba(s.backgroundColor); if (c[3]) layers.push(c); if (c[3] === 1) break; }
    let bg = gradient ? [23, 80, 63] : [255, 255, 255]; for (const l of layers.reverse()) bg = mix(l, bg);
    const s = getComputedStyle(el), fg = mix(rgba(s.color), bg), [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x), ratio = (a + .05) / (b + .05), size = parseFloat(s.fontSize);
    if (ratio < (size >= 24 || (size >= 18.66 && s.fontWeight >= 700) ? 3 : 4.5)) low.push([text.slice(0, 30), +ratio.toFixed(2)]);
    if (size < 12) cut.push(['petit texte', text]);
    if (el.scrollWidth > el.clientWidth + 1 && s.overflow === 'hidden' && s.textOverflow !== 'ellipsis') cut.push([text.slice(0, 30)]);
  }
  const small = [...document.querySelectorAll('.rmtv button:not(.rmtv-open), .rmtv select, .rmtv input')].filter(visible).filter(e => e.getBoundingClientRect().height < 43.5).map(e => e.outerHTML.slice(0, 90));
  const spill = [...document.querySelectorAll('.rmtv-tb, .rmtv-ar, .rmtv-box')].filter(b => [...b.querySelectorAll('*')].some(e => visible(e) && !e.closest('.rmtv-seg') && e.getBoundingClientRect().right > b.getBoundingClientRect().right + 1)).map(e => e.innerText.slice(0, 40));
  const select = document.querySelector('.rmtv select'); if (select && select.getBoundingClientRect().width < 140) cut.push(['tri illisible']);
  // Le bouton qui ouvre la fiche laisse voir la couleur d'état de la carte.
  for (const b of document.querySelectorAll('.rmtv-open')) if (rgba(getComputedStyle(b).backgroundColor)[3]) { cut.push(['fond hérité']); break; }
  return { overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth), low, cut, small, spill };
});
const CLEAN = { overflow: 0, low: [], cut: [], small: [], spill: [] };

async function formats(browser, base, [name, width, height], theme) {
  const { page, done } = await open(browser, base, { width, height, theme, reducedMotion: theme === 'dark' ? 'reduce' : 'no-preference' });
  await page.goto(`${base}/host.html?theme=${theme}`);
  await page.locator('.rmtv-tb').first().waitFor();
  assert.deepEqual(await audit(page), CLEAN, name + ' ' + theme);
  assert.deepEqual(await page.locator('.rmtv-tb h3').allInnerTexts().then(t => t.slice(0, 3)), ['Table 1', 'Table 2', 'Table 3']);
  assert.ok((await page.locator('.rmtv-tb').first().boundingBox()).y < Math.max(height, 560), 'tables dès le premier écran');
  await shot(page, `${name}-${theme}`);
  await page.locator('[data-v="all"][data-act="room"]').click();
  assert.equal(await page.locator('.rmtv-tb[data-merged]').count(), 1);
  assert.deepEqual(await audit(page), CLEAN, name + ' toutes les salles');
  await page.locator('[data-key="open-t4"]').click();
  await page.locator('.rmtv-sheet[open]').waitFor(); await page.waitForTimeout(theme === 'dark' ? 0 : 400);
  assert.deepEqual(await audit(page), CLEAN, name + ' fiche');
  const box = await page.locator('.rmtv-sheet').boundingBox();
  assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height, 'fiche entière à l’écran');
  await shot(page, `${name}-${theme}-fiche`, false);
  await done();
}

async function behaviour(browser, base) {
  const { page, done } = await open(browser, base, { width: 1440, height: 900 });
  await page.goto(base + '/host.html');
  await page.locator('.rmtv-tb').first().waitFor();
  assert.equal(await page.evaluate(() => window.off), null);
  assert.equal(await page.locator('#ancien').isVisible(), false);
  // Présentation seule : ni action, ni « Arrivé », ni prolongation, ni libération.
  const text = await page.locator('.rmtv').innerText();
  assert.equal(await page.locator('[data-act="run"]').count(), 0);
  assert.doesNotMatch(text, /Arrivé\b|15 min de plus|Prolonger|Libérer/);
  assert.match(text, /Un autre poste accompagne/);
  await page.evaluate(() => { const r = t.rows.find(x => x.id === 'c'), old = [r.client, r.allergies]; r.client = r.allergies = '<img src=x onerror=window.__xss=1>'; window.screen2.refresh(); window.imgs = document.querySelectorAll('.rmtv img').length; [r.client, r.allergies] = old; window.screen2.refresh(); });
  assert.deepEqual(await page.evaluate(() => [window.__xss, window.imgs]), [undefined, 0], 'texte client échappé');
  // Filtres, tri, recherche.
  await page.locator('[data-v="check"]').click();
  assert.deepEqual(await page.locator('.rmtv-tb h3').allInnerTexts(), ['Table 6', 'Table 11']);
  await page.locator('[data-v="all"][data-act="filter"]').click();
  await page.locator('select[name="sort"]').selectOption('urgent');
  assert.equal(await page.locator('.rmtv-tb h3').first().innerText(), 'Table 6');
  await page.locator('input[name="query"]').fill('ROSSI');
  assert.equal(await page.locator('.rmtv-tb').count(), 1);
  assert.equal(await page.evaluate(() => document.activeElement.name), 'query');
  await page.locator('input[name="query"]').fill('personne');
  await page.getByRole('button', { name: 'Voir toutes les tables' }).click();
  // Fiche au clavier : focus gardé dedans, Échap, retour au bouton d'origine.
  await page.locator('[data-key="open-t10"]').focus(); await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.act), 'close');
  assert.match(await page.locator('.rmtv-sheet').innerText(), /Allergie : Gluten/);
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.key), 'open-t10');
  // Le temps passe : la table dépassée reste occupée, rien ne se libère.
  await page.clock.fastForward(3600000);
  await page.waitForFunction(() => document.querySelector('[data-card="t10"]').dataset.state === 'seated' && document.querySelector('[data-card="t1"]').dataset.state === 'over');
  assert.match(await page.locator('article[data-card="t1"]').innerText(), /Dubois/);
  // Capacité incertaine, puis hors ligne : jamais un chiffre supposé.
  await page.evaluate(() => { window.RestoArrivalBasis = { request: () => ({ status: 'unknown' }) }; window.dispatchEvent(new Event('restomanager:arrival-basis')); });
  assert.equal(await page.locator('.rmtv-rooms .rmtv-unknown').count(), 2);
  await page.evaluate(() => { window.RestoSyncState = 'syncing'; window.dispatchEvent(new Event('restomanager:connection-state')); });
  assert.match(await page.locator('.rmtv-alert').innerText(), /consultation seule/);
  await page.evaluate(() => { window.RestoSyncState = 'ok'; });
  // Plein écran et retour.
  await page.getByRole('button', { name: 'Plein écran' }).click();
  await page.getByRole('button', { name: 'Quitter le plein écran' }).waitFor();
  assert.deepEqual(await audit(page), CLEAN, 'plein écran');
  await page.getByRole('button', { name: 'Quitter le plein écran' }).click();
  await page.getByRole('button', { name: 'Plein écran', exact: true }).waitFor();
  // Déconnexion : plus aucune donnée client, ancien écran rendu.
  await page.evaluate(() => { window.RestoNotificationContext = null; window.dispatchEvent(new Event('restomanager:notification-context')); });
  assert.deepEqual(await page.evaluate(() => [window.fell, document.querySelectorAll('[data-tables-v2]').length, /Dubois/.test(document.body.innerText)]), ['session', 0, false]);
  assert.equal(await page.locator('#ancien').isVisible(), true);
  await done();
}

async function roles(browser, base) {
  const { page, done } = await open(browser, base, { width: 820, height: 1180 });
  await page.goto(base + '/host.html');
  await page.locator('.rmtv-tb').first().waitFor();
  const rights = { workPolicy: 1, employeeId: 'e1', displayName: 'Noé', roleLabel: 'Serveur', rank: { id: 'b', name: 'Rang B' }, scopes: ['mine'], defaultScope: 'mine', can: { accompany: true, install: true, release: true, allergies: true } };
  const use = r => page.evaluate(x => { window.screen2?.destroy(); window.screen2 = t.employee(x, { actions: { allowed: () => true, run: (id, ref) => { ran.push([id, ref]); return new Promise(r => setTimeout(r, 50)); } } }); }, r);
  const text = () => page.locator('.rmtv').innerText();
  await use(rights);
  assert.match(await text(), /Noé[\s\S]*Serveur · Rang B[\s\S]*Allergie : Sésame[\s\S]*Vous accompagnez/);
  assert.doesNotMatch(await text(), /Capacité|places libres|Martin/);
  // Double appui : une seule action, avec la référence exacte.
  await page.evaluate(() => { const b = document.querySelector('.rmtv-tb [data-id="install"]'); b.click(); b.click(); });
  await page.clock.runFor(100);
  assert.deepEqual(await page.evaluate(() => ran), [['install', { reservationId: 'f', tables: [7] }]]);
  assert.deepEqual(await audit(page), CLEAN, 'employé');
  await shot(page, 'employe-rang');
  // Droit aux allergies retiré par le serveur : rien ne reste dans le DOM, même caché.
  await page.evaluate(r => { window.session = { ...window.session, payload: { ...window.session.payload, rights: r } }; window.dispatchEvent(new Event('test:session')); }, { ...rights, can: { ...rights.can, allergies: false } });
  assert.doesNotMatch(await page.content().then(h => h.slice(h.indexOf('class="rmtv"'), h.indexOf('<script'))), /Sésame/);
  assert.match(await text(), /allergies ne s’affichent pas/);
  await use({ ...rights, rank: null, scopes: ['all'], defaultScope: 'all' });
  assert.match(await text(), /Tout le service/);
  // Perte de fraîcheur sans aucun événement : les données quittent la page, fiche comprise.
  const html = () => page.locator('[data-tables-v2]').innerHTML(), push = fn => page.evaluate(`(${fn})(window.session); window.dispatchEvent(new Event('test:session'))`);
  await page.locator('[data-key="open-t7"]').click();
  assert.match(await html(), /Leroy/);
  await page.evaluate(() => { window.session = { ...window.session, fresh: false }; });
  await page.clock.runFor(1100);
  assert.doesNotMatch(await html(), /Leroy|Moreau|Sésame/);
  assert.match(await text(), /Synchronisation en attente/);
  assert.equal(await page.locator('.rmtv-sheet[open]').count(), 0);
  await page.evaluate(() => { window.session = { ...window.session, fresh: true }; });
  await page.clock.runFor(1100);
  assert.match(await html(), /Leroy/);
  // Rang changé avec une fiche ouverte : elle se ferme, l'ancien périmètre disparaît.
  await use(rights);
  await page.locator('[data-key="open-t7"]').click();
  await push(s => { s.payload = { ...s.payload, rights: { ...s.payload.rights, rank: { id: 'c', name: 'Rang C' } }, tables: s.payload.tables.filter(t => t.id === 't8'), reservations: [] }; });
  assert.equal(await page.locator('.rmtv-sheet[open]').count(), 0);
  assert.doesNotMatch(await html(), /Leroy|Moreau|Sésame/);
  assert.match(await text(), /Rang C/);
  // Même employé, même rang : service, droit, session ou renfort changés → fiche fermée, vue reconstruite.
  for (const [name, change] of Object.entries({
    service: "s => { s.payload = { ...s.payload, service: { ...s.payload.service, key: 'lunch' } }; }",
    droit: 's => { s.payload = { ...s.payload, rights: { ...s.payload.rights, can: { ...s.payload.rights.can, install: false } } }; }',
    allergies: 's => { s.payload = { ...s.payload, rights: { ...s.payload.rights, can: { ...s.payload.rights.can, allergies: false } } }; }',
    session: 's => { s.generation = 2; }',
    renfort: "s => { s.payload = { ...s.payload, rights: { ...s.payload.rights, rank: { id: 'renfort', name: 'Rang D' } } }; }",
  })) {
    await use(rights); await page.locator('input[name="query"]').fill('Leroy'); await page.locator('[data-key="open-t7"]').click();
    await push(change);
    assert.deepEqual([await page.locator('.rmtv-sheet[open]').count(), await page.locator('input[name="query"]').inputValue()], [0, ''], name);
    if (name === 'droit') assert.equal(await page.locator('[data-id="install"]').count(), 0);
    if (name === 'allergies') assert.doesNotMatch(await html(), /Sésame/);
  }
  // Autre employé, périmètre retiré, verrouillage : écran détruit, interface actuelle rendue.
  for (const change of ["s => { s.payload = { ...s.payload, rights: { ...s.payload.rights, employeeId: 'e2', displayName: 'Autre' } }; }", "s => { s.payload = { ...s.payload, rights: { ...s.payload.rights, rank: null, scopes: [], defaultScope: null } }; }", '() => { window.session = null; }']) {
    await use(rights); await page.locator('[data-key="open-t7"]').click();
    await push(change);
    assert.deepEqual([await page.locator('[data-tables-v2]').count(), await page.locator('#ancien').isVisible()], [0, true], change);
  }
  // Sans rang ni autorisation : jamais monté.
  await use({ ...rights, rank: null, scopes: [], defaultScope: null });
  assert.equal(await page.evaluate(() => window.screen2), null);
  // Réception : jamais montée.
  assert.equal(await page.evaluate(() => { window.RestoReception = true; return t.manager(); }), null);
  await done();
}

async function connected(browser, base, [name, width, height, theme]) {
  const { page, done } = await open(browser, base, { width, height, theme, time: ops05.clock });
  let seq = 0; const state = ops05.service();
  await page.exposeFunction('__snapshot', () => ops05.connectedSnapshot(state, 'fixture-ops-a', ++seq));
  await page.addInitScript(t => { try { localStorage.setItem('restomanager-theme', t); } catch { /* stockage refusé */ } }, theme);
  await page.route('**/v3-connected.html', async route => {
    const response = await route.fetch({url: local + '/v3-connected.html'});
    const body = await response.text(), flag = 'name="restomanager-tables-v2" content="desk"';
    assert.equal(body.split(flag).length,2);
    return route.fulfill({ response, body: body.replace(flag, flag.replace('desk','on')) });
  });
  await page.goto(base + '/v3-connected.html');
  await page.waitForFunction(() => window.RestoSharedDataLoaded === true && window.RestoSyncState === 'ok');
  await page.locator('#restoTourWelcome .restoTourLater').click({ timeout: 2500 }).catch(() => {});
  await page.evaluate(() => window.RestoScreens.show('tables'));
  const writes = await page.evaluate(() => window.__writes?.length ?? 0);
  // Shipped manager ON: use the actual automatic mount, never mount a second component.
  await page.locator('.rmtv-slot .rmtv-tb').first().waitFor();
  assert.equal(await page.locator('.rmtv').count(),1,'one automatic Tables V2 mount');
  assert.equal(await page.locator('#tables .tableGrid').isVisible(),false,'legacy hidden while V2 mounted');
  assert.deepEqual(await audit(page), CLEAN, 'vraie page ' + name);
  // Le nouvel écran lit le même service que l'ancien.
  const same = await page.evaluate(() => ({ seated: RestoTablesV2.view.totals.seated, expected: window.RestoSharedReservations.filter(r => r.status === 'seated').reduce((n, r) => n + r.guests, 0), tables: RestoTablesV2.view.allCards.reduce((n, c) => n + c.numbers.length, 0), plan: TableStore.get().tables.length }));
  assert.equal(same.seated, same.expected); assert.equal(same.tables, same.plan);
  await page.locator('.rmtv').evaluate(e => { e.scrollIntoView({ block: 'start' }); scrollBy(0, -90); }); await shot(page, 'raccord-' + name, false);
  // Une mise à jour partagée arrive : l'écran suit, sans écriture de sa part.
  state.reservations.find(r => r.client === 'Installé en retard fictif').status = 'released'; state.revision++;
  await page.evaluate(() => window.dispatchEvent(new Event('fixture:push')));
  await page.waitForFunction(() => RestoTablesV2.view.allCards.find(c => c.numbers.includes(4)).state !== 'over');
  await page.getByRole('button',{name:'Agir sur une table',exact:true}).click();
  assert.equal(await page.locator('#tables .tableGrid').isVisible(), true);
  assert.equal(await page.locator('.rmtv').count(), 0);
  const names = await page.evaluate(n => (window.__writes ?? []).slice(n), writes);
  assert.ok(names.every(n => /read|state|status|list|summary|snapshot/i.test(n)), 'aucune écriture : ' + names);
  await done();
}

(async () => {
  let browser;
  try {
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const base = ORIGIN; local = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ headless: true, args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
    const jobs = [['comportements', () => behaviour(browser, base)], ['rôles et droits', () => roles(browser, base)],
      ...[['telephone', 390, 844, 'light'], ['tablette-sombre', 820, 1180, 'dark'], ['pc', 1440, 900, 'light']].map(v => ['vraie page ' + v[0], () => connected(browser, base, v)]),
      ...VIEWS.flatMap(v => ['light', 'dark'].map(theme => [`format ${v[0]} ${theme}`, () => formats(browser, base, v, theme)]))];
    let passed = 0;
    const worker = async () => { for (let job; (job = jobs.shift());) { try { await job[1](); passed++; console.log('PASS ' + job[0]); } catch (error) { process.exitCode = 1; console.error('FAIL ' + job[0], error); } } };
    const total = jobs.length; await Promise.all([worker(), worker(), worker()]);
    console.log(`rm-tables-v2 browser: ${passed}/${total} passed`);
  } catch (error) { console.error(error); process.exitCode = 1; }
  finally { await browser?.close(); server.close(); }
})();
