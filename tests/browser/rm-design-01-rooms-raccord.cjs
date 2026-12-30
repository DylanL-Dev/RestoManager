'use strict';
// RM-DESIGN-01-ROOMS-RACCORD — recette isolée du MONTAGE RÉEL : v3-connected.html servi depuis
// le dépôt sur l'origine DEV approuvée, entièrement par des routes locales (aucun hôte réel
// contacté, WebSocket fermés). Données 100 % fictives, serveur #395 simulé en mémoire.
// Vérifie : Gestion → Salles monté (rubrique historique en repli par drapeau), seuil RestoRush
// sur la capacité ouverte date/service (zéro = 0, inconnu jamais disponible), accès rapide
// responsable Live Floor / Coup de feu, Réception limitée au RPC agrégé, deux postes.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { chromium } = require('playwright');
const ops05 = require('../fixtures/rm-ops-05.cjs');
const root = path.resolve(__dirname, '../..');
const out = process.env.BROWSER_ARTIFACTS || path.join(root, 'test-results/rm-design-01-rooms-raccord');
const DEV = 'https://dev.livefloor.fr', tenant = 'fixture-rooms-a';
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const base = ops05.service();
const ROOMS = base.rooms.map((room, i) => ({ local: room.id, id: uuid(i + 1), active: room.active !== false,
 seats: base.tables.filter(t => t.roomId === room.id && t.active).reduce((n, t) => n + t.capacity, 0) }));
const card = local => (local === 'main' ? 'main' : ROOMS.find(r => r.local === local).id);
const physical = ROOMS.filter(r => r.active).reduce((n, r) => n + r.seats, 0);

// Shared in-memory #395 server: both posts read and write the same state.
let server, calls, unexpected, errors, external;
function reset() {
 server = { revision: 1, state: new Map() };
 calls = []; unexpected = []; errors = []; external = [];
}
const stateOf = (day, key, room) => (room.active ? server.state.get(day + '|' + key + '|' + room.id) ?? 'open' : 'closed');
const openSeats = (day, key) => ROOMS.filter(r => r.active && stateOf(day, key, r) === 'open').reduce((n, r) => n + r.seats, 0);
function rpc(role, name, args) {
 calls.push({ role, name, args });
 if (name === 'guest_mentions_read_v1') return { data: [], error: null };
 if (name === 'rm384_room_states_v1') {
  if (server.refuse) return { data: null, error: { code: '42501' } };
  if (role !== 'fb_admin') { unexpected.push(role + ':' + name); return { data: null, error: { code: '42501' } }; }
  const { p_day: day, p_key: key } = args;
  return { data: { revision: String(server.revision), capacity: { physical_seats: physical, open_seats: openSeats(day, key) },
   rooms: ROOMS.map(r => ({ room_id: r.id, state: stateOf(day, key, r), active: r.active })) }, error: null };
 }
 if (name === 'rm384_set_room_state_v1') {
  if (role !== 'fb_admin') { unexpected.push(role + ':' + name); return { data: null, error: { code: '42501' } }; }
  if (args.p_expected_revision !== String(server.revision)) return { data: null, error: { code: '40001', message: 'revision' } };
  server.state.set(args.p_day + '|' + args.p_key + '|' + args.p_room, args.p_state); server.revision += 1;
  return { data: { state: args.p_state, revision: String(server.revision), changed: true }, error: null };
 }
 if (name === 'rm384_reception_slot_capacity_v1') {
  if (!['reception', 'fb_admin'].includes(role)) { unexpected.push(role + ':' + name); return { data: null, error: { code: '42501' } }; }
  return { data: args.p_starts.map(start => { const day = new Date(Date.parse(start) + 3600e3).toISOString().slice(0, 10);
   const open = openSeats(day, 'dinner'); return { start, status: 'known', openSeats: open, freeSeats: open, observedAt: new Date(ops05.clock).toISOString() }; }), error: null };
 }
 if (role === 'reception') {
  // Shared snapshot mode (the Reception reads the same service as the Restaurant, hence RestoRush).
  // Contrat du serveur actuel : la liste Réception existe et répond, ici vide. L'absence de RPC a son propre cas.
  if (name === 'reception_reservations_v1') return server.receptionMissing ? { data: null, error: { code: 'PGRST202' } } : { data: [], error: null };
  if (name === 'reception_notifications_v1') return { data: [], error: null };
  if (name === 'service_sync_state_v1') return { data: { revision: '1', server_time: new Date(ops05.clock).toISOString(), capabilities: { reservation_edits: 4, booking_recovery: 1, snapshot: 1 } }, error: null };
 }
 unexpected.push(role + ':' + name);
 return { data: null, error: { code: 'PGRST202' } };
}
const bridge = `
export async function requireStaff(){return {user:{id:window.__rTenant+'-'+window.__rRole},profile:{role:window.__rRole,active:true,display_name:'Équipe fictive',restaurant_id:window.__rTenant}}}
export async function loadSharedService(){return window.__rSnapshot()}
export async function subscribeSharedService(onSnapshot,onError,onConnection){onConnection(true);onSnapshot(await loadSharedService());return ()=>{}}
function query(table){let single=false;const hours={duration:90,weekly_schedule:null,lunch_enabled:true,lunch_start:'12:00',lunch_end:'14:30',dinner_enabled:true,dinner_start:'18:00',dinner_end:'23:59',arrival_limit_percent:70};const q={then:(yes,no)=>Promise.resolve({data:window.__rRole==='reception'&&table==='restaurant_hours'?(single?hours:[hours]):[],error:null}).then(yes,no)};for(const name of ['select','eq','order','limit','in','gte','lte','neq','is','not','or','filter','range','match'])q[name]=()=>q;q.single=q.maybeSingle=()=>{single=true;return q};return q}
export const supabase={from:query,rpc:async(name,args={})=>window.__rRpc(window.__rRole,name,args),auth:{getUser:async()=>({data:{user:{id:window.__rTenant+'-'+window.__rRole}}}),signOut:async()=>({error:null}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},removeChannel:async()=>{},channel:()=>({on(){return this},subscribe(){return this}})};`;

let browser;
async function post({ width, height, role = 'fb_admin', theme = 'light', query = '', touch = width < 1100, mobile = width < 700 }) {
 const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, serviceWorkers: 'block', hasTouch: touch, isMobile: mobile, timezoneId: 'Europe/Paris' });
 await context.route('**/*', route => {
  const url = new URL(route.request().url());
  if (url.origin !== DEV || route.request().method() !== 'GET') { external.push(url.href); return route.abort(); }
  const file = decodeURIComponent(url.pathname).slice(1);
  if (file.split('/').some(part => part.startsWith('.'))) return route.fulfill({ status: 404 });
  if (file === 'supabase-service-bridge.js') return route.fulfill({ contentType: 'text/javascript', body: bridge });
  const full = path.join(root, file);
  if (!fs.existsSync(full)) return route.fulfill({ status: 404 });
  return route.fulfill({ path: full, contentType: mime[path.extname(file)] || 'application/octet-stream' });
 });
 await context.routeWebSocket('**/*', ws => ws.close());
 const page = await context.newPage(); page.setDefaultTimeout(20000);
 page.on('pageerror', error => errors.push(error.message));
 await page.addInitScript(({ role, tenant, theme }) => { window.__rRole = role; window.__rTenant = tenant; try { localStorage.setItem('restomanager_v3_theme', theme); localStorage.setItem('restomanager_tutorial_seen_v1', '1'); } catch {} }, { role, tenant, theme });
 await page.exposeFunction('__rSnapshot', () => { const s = ops05.connectedSnapshot(ops05.service(), tenant, 1); s.capabilities.express_operations = 1; return s; });
 await page.exposeFunction('__rRpc', (r, name, args) => rpc(r, name, args));
 await page.clock.setFixedTime(new Date(ops05.clock));
 await page.goto(DEV + '/v3-connected.html' + query);
 // L'espace Réception dédié ne reçoit jamais l'instantané Restaurant : son lecteur de seuil fait foi.
 await page.waitForFunction(own => (own ? window.RestoArrivalBasis?.mode === 'reception' : window.RestoSharedDataLoaded === true), role === 'reception' && !server.receptionMissing);
 await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
 const later = page.getByRole('button', { name: 'Plus tard', exact: true });
 if (await later.isVisible().catch(() => false)) await later.click();
 return { context, page };
}
const day = new Date(ops05.clock).toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
const limitAt = page => page.evaluate(day => { const r = window.RestoRush.evaluate({ date: day, time: '20:00', guests: 0 }, []); return r.invalid ? r.reason : r.limit; }, day);
const waitLimit = (page, value) => page.waitForFunction(([day, value]) => { const r = window.RestoRush.evaluate({ date: day, time: '20:00', guests: 0 }, []); return (r.invalid ? r.reason : r.limit) === value; }, [day, value], { timeout: 8000 });
const noOverflow = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
// Opens the Gestion screen and the accordion that holds « Gestion des salles ».
const openRooms = async page => {
 await page.evaluate(() => window.RestoScreens.show('administration'));
 await page.locator('#manageRoomsBoard .rmRoomsBoard').waitFor({ state: 'attached' });
 const panel = await page.locator('#manageRoomsBoard').evaluate(n => n.closest('.managementGroupBody')?.id || '');
 if (panel && await page.locator('#' + panel).isHidden()) await page.locator('[aria-controls="' + panel + '"]').first().click();
 await page.locator('#manageRoomsBoard [data-card]').first().waitFor();
};
// Every child of a state button (icon, label text) stays inside the button, labels on ONE line
// (no split word such as « Ou-vert-e »), at 100 % and 130 % text size.
async function containment(page, scope) {
 const out = [];
 for (const scale of ['100%', '130%']) {
  await page.evaluate(scale => { document.documentElement.style.fontSize = scale; }, scale);
  await page.waitForTimeout(100);
  out.push(...await scope.locator('.rmRoomsStateBtn').evaluateAll((buttons, scale) => buttons.flatMap(b => { const r = b.getBoundingClientRect(), range = document.createRange();
   return [...b.children].filter(c => { range.selectNodeContents(c); const lines = c.tagName === 'SPAN' ? new Set([...range.getClientRects()].map(x => Math.round(x.top))).size : 1;
    return lines > 1 || [range.getBoundingClientRect(), c.getBoundingClientRect()].some(x => x.width && (x.left < r.left - 1 || x.right > r.right + 1 || x.top < r.top - 1 || x.bottom > r.bottom + 1)); })
    .map(c => scale + ' ' + b.dataset.state + ':' + (c.textContent || c.tagName)); }), scale));
 }
 await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
 return out;
}
const shot = (page, name) => page.screenshot({ path: path.join(out, name + '.png'), animations: 'disabled' });

async function testManagerMount() {
 reset();
 const { context, page } = await post({ width: 1440, height: 900 });
 try {
  // Gestion → Salles: cards mounted in the existing section; legacy list hidden; no separate category.
  await openRooms(page);
  assert.equal(await page.locator('#manageServiceRooms').count(), 0, 'historical category not mounted twice');
  assert.equal(await page.locator('#roomManagerList').evaluate(n => n.hidden), true, 'legacy list hidden while the cards are mounted');
  assert.equal(await page.locator('#manageRoomsBoard').evaluate(n => !!n.closest('.roomManager')), true);
  // RestoRush threshold = ceil(open × 70 %) for the exact date/service, read through #395.
  const expected = Math.ceil(physical * 70 / 100);
  await waitLimit(page, expected);
  assert.ok(calls.some(c => c.name === 'rm384_room_states_v1' && c.args.p_day === day && c.args.p_key === 'dinner'));
  assert.ok(!calls.some(c => c.name === 'rm384_reception_slot_capacity_v1'), 'manager never uses the Reception aggregate');
  // Reserve « Salon » from the cards: confirmation, exact revision, read-back, threshold follows on the same post.
  const salon = page.locator(`#manageRoomsBoard [data-card="${card('salon')}"]`);
  await salon.locator('[data-action="state-reserve"]').click();
  const accept = page.locator('.rmNoticePrimary').filter({ hasText: 'Mettre en réserve' });
  await accept.waitFor(); await accept.click();
  await salon.locator('[data-action="state-reserve"][aria-pressed="true"]').waitFor();
  const salonSeats = ROOMS.find(r => r.local === 'salon').seats;
  await waitLimit(page, Math.ceil((physical - salonSeats) * 70 / 100));
  const sets = calls.filter(c => c.name === 'rm384_set_room_state_v1');
  assert.equal(sets.length, 1); assert.equal(sets[0].args.p_expected_revision, '1');
  // Dashboard shows the same server value, never the all-tables legacy figure.
  await page.evaluate(day => window.RestoRush.dashboard(day, window.ReservationEngine.normalizeReservations(window.RestoSharedReservations || [])), day);
  const text = await page.locator('#rushDashboard').innerText();
  assert.ok(text.includes('Seuil conseillé : ' + Math.ceil((physical - salonSeats) * 70 / 100) + ' couverts'), text.slice(0, 300));
  // Zero real open seats → zero limit, not 1.
  for (const room of ROOMS.filter(r => r.active && r.local !== 'salon')) server.state.set(day + '|dinner|' + room.id, 'closed');
  await page.evaluate(() => dispatchEvent(new Event('restomanager:supabase-snapshot')));
  await waitLimit(page, 0);
  assert.equal(await page.evaluate(day => window.RestoRush.evaluate({ date: day, time: '20:00', guests: 1 }, []).blocked, day), true);
  // Unknown (refused read) is never available.
  server.refuse = true;
  await page.evaluate(() => dispatchEvent(new Event('restomanager:supabase-snapshot')));
  await waitLimit(page, 'capacity_pending');
  assert.equal(await page.evaluate(day => window.RestoRush.evaluate({ date: day, time: '20:00', guests: 1 }, []).blocked, day), true);
  server.refuse = false;
  assert.deepEqual(errors, []);
 } finally { await context.close(); }
 console.log('PASS montage réel fb_admin : Gestion → Salles monté, seuil sur capacité ouverte (' + Math.ceil(physical * 0.7) + ' → 0), inconnu bloquant');
}

async function testFallbackFlag() {
 reset();
 const { context, page } = await post({ width: 1440, height: 900, query: '?salles=historique' });
 try {
  await page.evaluate(() => window.RestoScreens.show('administration'));
  await page.locator('#manageServiceRooms').waitFor({ state: 'attached' });
  assert.equal(await page.locator('#manageRoomsBoard').count(), 0);
  assert.equal(await page.locator('#roomManagerList').evaluate(n => n.hidden), false, 'legacy list untouched in fallback');
  assert.deepEqual(errors, []);
 } finally { await context.close(); }
 console.log('PASS repli : ?salles=historique remonte la rubrique historique « Salles du service »');
}

async function testQuickAccess() {
 const cases = [[390, 844, 'light'], [844, 390, 'dark'], [834, 1194, 'dark'], [1194, 834, 'light'], [1440, 900, 'dark']];
 for (const [width, height, theme] of cases) {
  reset();
  const { context, page } = await post({ width, height, theme });
  try {
   // Live Floor menu: responsible entry, dialog inside the Live Floor tree (fullscreen safe).
   await page.evaluate(() => window.RestoScreens.show('live-floor'));
   const floor = page.locator('#rmLiveFloor');
   await floor.locator('#srcBtn').filter({ hasText: 'Service réel · synchronisé' }).waitFor({ state: 'attached' });
   await floor.locator('#meBtn').click();
   const entry = floor.locator('#menu [data-sp="rooms"]');
   await entry.waitFor(); await entry.click();
   const dialog = floor.locator('dialog.rmRoomsQuickDialog');
   await dialog.waitFor();
   assert.equal(await dialog.evaluate(d => d.open && d.getRootNode() instanceof ShadowRoot), true, 'modal inside the Live Floor shadow tree');
   const terrace = dialog.locator(`[data-card="${card('terrasse')}"]`);
   await terrace.waitFor();
   const box = await dialog.boundingBox();
   assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= width + 1 && box.y + box.height <= height + 1, 'dialog fits ' + width + '×' + height);
   for (const b of await dialog.locator('button:visible').all()) { const r = await b.boundingBox(); assert.ok(r.height >= 43.5, 'tap target ≥ 44 px'); }
   assert.equal(await dialog.locator('[data-action="rename"], [data-action="remove"]').count(), 0, 'no catalog action in quick access');
   // Retour Dylan 25/12 : « Ouverte / En réserve / Fermée » ne débordent jamais de leur bouton.
   assert.deepEqual(await containment(page, dialog), [], 'state labels contained at ' + width + '×' + height);
   // Closing requires the inline confirmation (visible above Live Floor); cancel writes nothing.
   await terrace.locator('[data-action="state-closed"]').click();
   const confirm = dialog.locator('.rmRoomsQuickConfirm');
   await confirm.waitFor();
   assert.ok((await confirm.innerText()).includes('Terrasse'));
   await confirm.getByRole('button', { name: 'Annuler' }).click();
   assert.equal(calls.filter(c => c.name === 'rm384_set_room_state_v1').length, 0, 'cancel → no write');
   await terrace.locator('[data-action="state-closed"]').click();
   await confirm.getByRole('button', { name: 'Fermer la salle' }).click();
   await terrace.locator('[data-action="state-closed"][aria-pressed="true"]').waitFor();
   assert.equal(calls.filter(c => c.name === 'rm384_set_room_state_v1').length, 1);
   await shot(page, `quick-livefloor-${width}x${height}-${theme}`);
   await page.keyboard.press('Escape');
   await dialog.waitFor({ state: 'detached' });
   assert.equal(await floor.locator('#meBtn').evaluate(b => b.getRootNode().activeElement === b), true, 'focus back on the menu button');
   assert.ok(await noOverflow(page));
   assert.deepEqual(errors, []);
  } finally { await context.close(); }
 }
 console.log('PASS accès rapide Live Floor : 390×844, 844×390, 834×1194, 1194×834, 1440×900 · clair/sombre · confirmation intégrée, annulation sans écriture, focus rendu');
 // Coup de feu header launcher: phone (retour Dylan 25/12) and tablet.
 for (const [width, height, theme] of [[390, 844, 'dark'], [1194, 834, 'dark']]) {
 reset();
 const { context, page } = await post({ width, height, theme });
 try {
  // L'écran Tables complet porte les modes et masque l'ancien menu.
  await page.locator('.rmdk [data-act="rush"]:visible').first().click();
  await page.locator('#rmExpress').waitFor();
  const launcher = page.locator('#rmExpress .rmExpressActions [data-rooms-quick]');
  await launcher.waitFor();
  await launcher.click();
  const dialog = page.locator('#rmExpress dialog.rmRoomsQuickDialog');
  await dialog.waitFor();
  await dialog.locator(`[data-card="${card('salon')}"]`).waitFor();
  if (process.env.RM_DEBUG) console.log('DBG', JSON.stringify(await dialog.locator('.rmRoomsStateBtn').first().evaluate(b => { const c = getComputedStyle(b), sp = b.querySelector('span'), r = document.createRange(); r.selectNodeContents(sp); return { font: c.font, w: b.getBoundingClientRect().width, text: r.getBoundingClientRect().width, minw: c.minWidth, pad: c.padding }; })));
  assert.deepEqual(await containment(page, dialog), [], 'Coup de feu state labels contained at ' + width + '×' + height);
  await shot(page, `quick-coupdefeu-${width}x${height}-${theme}`);
  await dialog.getByRole('button', { name: 'Fermer les salles du service' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await launcher.evaluate(b => document.activeElement === b), true);
  assert.deepEqual(errors, []);
 } finally { await context.close(); }
 }
 console.log('PASS accès rapide Coup de feu 390×844 et 1194×834 : bouton d’en-tête responsable, libellés contenus, dialogue, focus rendu');
}

async function testReception() {
 reset();
 const { context, page } = await post({ width: 834, height: 1194, role: 'reception' });
 try {
  await page.waitForFunction(() => window.RestoArrivalBasis?.mode === 'reception');
  const expected = Math.ceil(physical * 70 / 100);
  if (process.env.RM_DEBUG) { await page.waitForTimeout(3000); console.log('DBG', await limitAt(page), JSON.stringify(calls.map(c => c.name)), await page.evaluate(() => [window.RestoSharedDataLoaded, window.RestoLiveFloorSnapshotScope, window.RestoExpressSnapshotRestaurantId, window.RestoSupabaseReady, window.RestoServiceRevision, JSON.stringify(window.RestoNotificationContext), window.RestoReception, typeof window.RestoRush])); }
  await waitLimit(page, expected);
  assert.ok(calls.some(c => c.role === 'reception' && c.name === 'rm384_reception_slot_capacity_v1'));
  assert.ok(!calls.some(c => c.role === 'reception' && /^rm384_(room_states|set_room_state)/.test(c.name)), 'no manager room RPC from Reception');
  assert.equal(await page.evaluate(() => Boolean(window.RestoRoomsQuickAccess) || Boolean(document.querySelector('#manageRoomsBoard,#manageServiceRooms,[data-rooms-quick]'))), false, 'no room UI for Reception');
  assert.deepEqual(unexpected.filter(u => /rm384/.test(u)), []);
  assert.deepEqual(errors, []);
 } finally { await context.close(); }
 console.log('PASS Réception : seuil via rm384_reception_slot_capacity_v1 uniquement (' + Math.ceil(physical * 0.7) + '), aucune salle exposée');
}

// Serveur sans la RPC Réception : le seuil reste inconnu (refus prudent), sans repli sur les RPC responsables.
async function testReceptionUnknown() {
 reset(); server.receptionMissing = true;
 const { context, page } = await post({ width: 834, height: 1194, role: 'reception' });
 try {
  await page.waitForFunction(() => window.RestoArrivalBasis?.mode === 'reception');
  await page.waitForTimeout(1500);
  assert.ok(calls.some(c => c.name === 'reception_reservations_v1'), 'la RPC absente a bien été demandée');
  const limit = await limitAt(page);
  assert.ok(!Number.isFinite(limit) || limit === 0, 'aucun seuil inventé : ' + limit);
  assert.ok(!calls.some(c => /^rm384_(room_states|set_room_state)/.test(c.name)), 'aucune RPC responsable');
  assert.deepEqual(unexpected.filter(u => /rm384/.test(u)), []);
  assert.deepEqual(errors, []);
 } finally { await context.close(); }
 console.log('PASS Réception sans RPC : seuil inconnu conservé, aucune RPC responsable');
}

async function testTwoPosts() {
 reset();
 const a = await post({ width: 1440, height: 900 }), b = await post({ width: 834, height: 1194, theme: 'dark' });
 try {
  const full = Math.ceil(physical * 70 / 100), terr = ROOMS.find(r => r.local === 'terrasse').seats;
  await waitLimit(a.page, full); await waitLimit(b.page, full);
  // Post A reserves « Terrasse » from Live Floor; post B receives the synchronisation event.
  await a.page.evaluate(() => window.RestoScreens.show('live-floor'));
  const floor = a.page.locator('#rmLiveFloor');
  await floor.locator('#srcBtn').filter({ hasText: 'Service réel · synchronisé' }).waitFor({ state: 'attached' });
  await floor.locator('#meBtn').click(); await floor.locator('#menu [data-sp="rooms"]').click();
  const terrace = floor.locator(`dialog.rmRoomsQuickDialog [data-card="${card('terrasse')}"]`);
  await terrace.locator('[data-action="state-reserve"]').click();
  await floor.locator('.rmRoomsQuickConfirm').getByRole('button', { name: 'Mettre en réserve' }).click();
  await terrace.locator('[data-action="state-reserve"][aria-pressed="true"]').waitFor();
  await waitLimit(a.page, Math.ceil((physical - terr) * 70 / 100));
  assert.equal(await limitAt(b.page), full, 'post B keeps its value until it is notified');
  await b.page.evaluate(() => dispatchEvent(new Event('restomanager:supabase-snapshot')));
  await waitLimit(b.page, Math.ceil((physical - terr) * 70 / 100));
  // Post B now writes with a stale view of post A? Its own board re-reads: exact revision always sent.
  await openRooms(b.page);
  const bTerr = b.page.locator(`#manageRoomsBoard [data-card="${card('terrasse')}"]`);
  await bTerr.locator('[data-action="state-reserve"][aria-pressed="true"]').waitFor();
  await bTerr.locator('[data-action="state-open"]').click();
  await bTerr.locator('[data-action="state-open"][aria-pressed="true"]').waitFor();
  const sets = calls.filter(c => c.name === 'rm384_set_room_state_v1');
  assert.deepEqual(sets.map(c => c.args.p_expected_revision), ['1', '2'], 'each post writes on the revision it read');
  await waitLimit(b.page, full);
  await a.page.evaluate(() => dispatchEvent(new Event('restomanager:supabase-snapshot')));
  await waitLimit(a.page, full);
  assert.deepEqual(errors, []);
 } finally { await a.context.close(); await b.context.close(); }
 console.log('PASS deux postes : réserve depuis Live Floor (A), synchronisation puis réouverture (B), seuil identique sur les deux postes');
}

(async () => {
 fs.mkdirSync(out, { recursive: true });
 browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
 try {
  const only = process.argv[2];
  for (const [name, fn] of [['manager', testManagerMount], ['fallback', testFallbackFlag], ['quick', testQuickAccess], ['reception', testReception], ['reception-unknown', testReceptionUnknown], ['posts', testTwoPosts]]) {
   if (!only || only === name) await fn();
  }
  assert.deepEqual(external.filter(u => !u.startsWith(DEV)), [], 'no external request');
  console.log(JSON.stringify({ ok: true, backend: 'in-memory #395 fixture; all hosted requests blocked', physical }));
 } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
