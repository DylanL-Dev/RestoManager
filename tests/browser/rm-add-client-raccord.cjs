'use strict';
// RM-ADD-CLIENT-UX — répétition du raccord dans la vraie page v3-connected.html : vrais moteurs,
// vrai RestoRush, vrai booking-draft.js, vraie fonction de création. Seul le module Supabase est
// remplacé par un serveur fictif en mémoire. Aucun fichier de l'application n'est modifié.
// Lancer : node tests/browser/rm-add-client-raccord.cjs
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const ops05 = require('../fixtures/rm-ops-05.cjs');
const root = path.resolve(__dirname, '../..'), out = process.env.BROWSER_ARTIFACTS;
const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const tenant = 'fixture-ops-a';

const bridge = `
export async function requireStaff(){return {user:{id:'fixture-user'},profile:{role:'fb_admin',active:true,display_name:'Équipe fictive',restaurant_id:'${tenant}'}}}
export async function loadSharedService(){return window.__snapshot()}
export async function subscribeSharedService(onSnapshot,onError,onConnection){const apply=async()=>onSnapshot(await loadSharedService());window.addEventListener('fixture:push',apply);onConnection(true);await apply();return ()=>{}}
function query(){const q={then:(yes,no)=>Promise.resolve({data:[],error:null}).then(yes,no)};for(const name of ['select','eq','order','limit','range','in','is','single','maybeSingle','gte','lte'])q[name]=()=>q;return q}
export const supabase={from:query,rpc:async(name,args)=>window.__rpc(name,args),auth:{getUser:async()=>({data:{user:{id:'fixture-user'}}}),signOut:async()=>({error:null})},removeChannel:async()=>{},channel:()=>({on(){return this},subscribe(){return this}})};`;
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const file = decodeURIComponent(new URL(req.url, 'http://x').pathname).slice(1);
  if (file.split('/').some(part => part.startsWith('.'))) return res.writeHead(404).end();
  if (file === 'supabase-service-bridge.js') return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(bridge);
  fs.readFile(path.join(root, file), (error, data) => {
    if (error) return res.writeHead(404).end();
    // This fixture explicitly mounts the component itself to exercise OFF and ON independently.
    // Keep auto-mounting disabled only inside this fixture; the end-to-end connect fixture uses actual ON.
    if (file === 'v3-connected.html') {
      const flag = '<meta name="restomanager-add-client" content="on">';
      assert.equal(data.toString().split(flag).length, 2);
      data = Buffer.from(data.toString().replace(flag, flag.replace('"on"', '"off"')));
    }
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' }).end(data);
  });
});

/** Serveur fictif : maintien, libération, confirmation unique, état des salles. */
function backend() {
  const state = ops05.service(), drafts = new Map(), calls = [];
  const b = { state, calls, rooms: { 1: 'open', 2: 'open', 3: 'open', 4: 'closed' }, lose: '', seq: 0 };
  b.rpc = (name, args) => {
    calls.push({ name, ...args });
    if (name === 'rm384_room_states_v1') return { data: { revision: String(state.revision), rooms: Object.entries(b.rooms).map(([n, s]) => ({ room_id: uuid(n), state: s, active: n !== '4' })) }, error: null };
    if (name === 'booking_draft_status_v1' && b.lose === 'tout') return { data: null, error: { message: 'Failed to fetch' } };
    if (name === 'booking_draft_status_v1') return { data: { state: drafts.get(args.p_key)?.state ?? 'missing' }, error: null };
    if (name !== 'booking_draft_v3') return { data: null, error: { code: 'PGRST202' } };
    const draft = drafts.get(args.p_key);
    if (args.p_action === 'hold') { drafts.set(args.p_key, { state: 'pending', ...args }); return { data: { tables: args.p_tables, holds: [uuid(9000 + drafts.size)], seconds: 180 }, error: null }; }
    if (args.p_action === 'release') { if (draft?.state === 'committed') return { data: { state: 'committed' }, error: null }; drafts.delete(args.p_key); return { data: { state: 'released' }, error: null }; }
    if (args.p_action === 'confirm') {
      if (draft?.state !== 'pending') return { data: null, error: { code: 'HOLD_EXPIRED' } };
      draft.state = 'committed'; state.revision++;
      const start = new Date(draft.p_start), time = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(start);
      state.reservations.push({ id: uuid(7000 + state.revision), date: ops05.date, client: args.p_name, time, tables: draft.p_tables.map(id => Number(id.slice(-12)) - 100), guests: draft.p_guests, status: 'reserved', seatedAt: null, hotelRoom: args.p_room ?? '', duration: 90 });
      if (b.lose) { if (b.lose === 'reponse') b.lose = ''; return { data: null, error: { message: 'Failed to fetch' } }; }
      return { data: { state: 'committed' }, error: null };
    }
    return { data: { seconds: 180 }, error: null };
  };
  b.of = action => calls.filter(c => c.p_action === action);
  return b;
}

async function open(browser, origin, { viewport, theme = 'light', touch = false }) {
  const b = backend(), errors = [];
  const context = await browser.newContext({ viewport, hasTouch: touch, serviceWorkers: 'block', timezoneId: 'Europe/Paris', reducedMotion: 'reduce', colorScheme: theme });
  await context.route('**/*', route => (new URL(route.request().url()).origin === origin ? route.continue() : route.abort()));
  const page = await context.newPage(); page.setDefaultTimeout(9000); page.on('pageerror', e => errors.push(e.message));
  await page.exposeFunction('__snapshot', () => ({ ...ops05.connectedSnapshot(b.state, tenant, ++b.seq), ...(b.promise ? { capacityFirstInstall: true } : {}) }));
  await page.exposeFunction('__rpc', b.rpc);
  await page.addInitScript(t => { try { localStorage.setItem('restomanager-theme', t); } catch { /* stockage refusé */ } }, theme);
  await page.clock.install({ time: new Date(ops05.clock) });
  await page.goto(origin + '/v3-connected.html');
  await page.waitForFunction(() => window.RestoSharedDataLoaded === true && !!window.RestoBookingDraft && window.RestoSyncState === 'ok');
  const welcome = page.locator('#restoTourWelcome .restoTourLater');
  await welcome.click({ timeout: 2500 }).catch(() => {});
  await page.evaluate(() => window.RestoScreens.show('reservationForm'));
  await page.locator('#bookingForm').waitFor({ state: 'visible' });
  return { b, context, page, errors };
}
const mount = page => page.evaluate(async () => {
  for (const href of ['/ui/tokens.css', '/ui/add-client/add-client.css']) await new Promise(r => { const l = Object.assign(document.createElement('link'), { rel: 'stylesheet', href, onload: r }); document.head.append(l); });
  const m = await import('/ui/add-client/add-client-mount.mjs');
  const { supabase } = await import('/supabase-service-bridge.js');
  const options = { body: document.querySelector('#reservationForm .actionPanelBody'), plan: () => TableStore.get(), rpc: (n, a) => supabase.rpc(n, a), roomsEnabled: true, onSaved: booking => { (window.saved ??= []).push(booking); }, onFallback: why => { window.fell = why; } };
  const before = document.querySelector('#reservationForm').innerHTML.length;
  window.off = m.mountAddClientScreen(window, { ...options, enabled: m.addClientEnabled(window) });
  window.offTouched = before !== document.querySelector('#reservationForm').innerHTML.length;
  window.screenV2 = m.mountAddClientScreen(window, { ...options, enabled: m.addClientEnabled(window, { approved: true }) });
  return window.screenV2 !== null;
});
const ready = page => page.waitForFunction(() => document.querySelector('.rmac-slot:not(:disabled)') && !document.querySelector('.rmac-slots[aria-busy="true"]'));
const heldText = page => page.locator('.rmac-table').getByText('Table maintenue pour vous').waitFor({ timeout: 8000 });

async function journey(browser, origin) {
  const { b, context, page, errors } = await open(browser, origin, { viewport: { width: 1440, height: 1000 } });
  assert.equal(await mount(page), true);
  assert.deepEqual(await page.evaluate(() => [window.off, window.offTouched]), [null, false], 'drapeau OFF : rien ne change');
  assert.equal(await page.locator('#bookingForm').isVisible(), false);
  await ready(page);
  // Couverts, chambre, créneau : maintien par le vrai booking-draft.js.
  await page.getByRole('button', { name: '4 couverts', exact: true }).click();
  await page.locator('.rmac input[name="room"]').fill('225');
  await page.waitForTimeout(400); await ready(page);
  await page.locator('.rmac-slot[data-value="22:00"]').click();
  await heldText(page);
  assert.equal(b.of('hold').at(-1).p_guests, 4);
  // Autre heure : l'ancien maintien est libéré avant le nouveau.
  const releases = b.of('release').length;
  await page.locator('.rmac-slot[data-value="22:15"]').click();
  await page.waitForFunction(() => document.getElementById('bookingTime').value === '22:15'); await heldText(page);
  assert.ok(b.of('release').length > releases);
  // Expiration du maintien : l'affichage ne ment plus, l'envoi demande une nouvelle vérification.
  await page.clock.fastForward(181000);
  await page.locator('.rmac-table').getByText('Table proposée').waitFor();
  await ready(page);
  await page.locator('.rmac-slot[data-value="22:30"]').click(); await heldText(page);
  await page.locator('.rmac textarea[name="allergies"]').fill('Noix\nlactose');
  await page.locator('.rmac textarea[name="notes"]').fill('Près de la fenêtre');
  await page.locator('.rmac-submit').dblclick();
  await page.waitForFunction(() => window.saved?.length === 1);
  const confirms = b.of('confirm');
  assert.equal(confirms.length, 1, 'une seule création');
  assert.equal(confirms[0].p_room, '225');
  assert.equal(confirms[0].p_notes, 'Près de la fenêtre\nALLERGIES À VÉRIFIER : Noix, lactose\n[RESTOMANAGER:HOTEL]');
  await ready(page);
  assert.equal(await page.locator('.rmac input[name="room"]').inputValue(), '', 'nouvel écran vierge');
  // Même chambre au même moment : le moteur existant signale le conflit.
  await page.locator('.rmac input[name="room"]').fill('225');
  await page.waitForFunction(() => /Chambre prise/.test(document.querySelector('.rmac-slot[data-value="22:30"]')?.textContent));
  // Salles non ouvertes : aucune table proposée ; état inconnu : à vérifier.
  b.rooms = { 1: 'reserve', 2: 'closed', 3: 'closed', 4: 'closed' };
  await page.evaluate(() => window.dispatchEvent(new Event('restomanager:room-state-changed')));
  await page.waitForFunction(() => !document.querySelector('.rmac-slot:not(:disabled)') && /Trop grand/.test(document.querySelector('.rmac-slots').textContent));
  b.rooms = { 1: 'open' };
  await page.evaluate(() => window.dispatchEvent(new Event('restomanager:room-state-changed')));
  await page.waitForFunction(() => /À vérifier/.test(document.querySelector('.rmac-slots').textContent) && !document.querySelector('.rmac-slot:not(:disabled)'));
  b.rooms = { 1: 'open', 2: 'open', 3: 'open', 4: 'closed' };
  await page.evaluate(() => window.dispatchEvent(new Event('restomanager:room-state-changed')));
  await ready(page);
  // Réponse réseau perdue après enregistrement : reprise existante, aucun doublon.
  await page.locator('.rmac input[name="room"]').fill('226'); await page.waitForTimeout(400); await ready(page);
  await page.locator('.rmac-slot[data-value="23:00"]').click(); await heldText(page);
  b.lose = 'reponse';
  await page.locator('.rmac-submit').click();
  await page.waitForFunction(() => window.saved?.length === 2);
  assert.equal(b.of('confirm').length, 2, 'réponse perdue : la reprise retrouve la création, sans la refaire');
  // Réponse et vérification perdues : résultat inconnu, tout nouvel envoi est bloqué.
  await ready(page);
  await page.locator('.rmac input[name="room"]').fill('227'); await page.waitForTimeout(400); await ready(page);
  await page.locator('.rmac-slot[data-value="23:15"]').click(); await heldText(page);
  b.lose = 'tout';
  await page.locator('.rmac-submit').click();
  await page.locator('.rmac-alert').filter({ hasText: /vérifi/ }).waitFor();
  await page.waitForFunction(() => document.querySelector('.rmac-submit').disabled && !document.querySelector('.rmac-submit[aria-busy="true"]'));
  assert.equal(b.of('confirm').length, 3);
  assert.equal(await page.evaluate(() => window.saved.length), 2, 'aucun succès annoncé sans preuve');
  // Repli : l'ancien formulaire revient avec la saisie.
  await page.evaluate(() => window.screenV2.fallback());
  assert.equal(await page.locator('#bookingForm').isVisible(), true);
  assert.equal(await page.locator('[data-add-client]').count(), 0);
  assert.equal(await page.locator('#bookingHotelRoom').inputValue(), '227');
  assert.deepEqual(errors, []);
  await context.close();
}
async function session(browser, origin) {
  const { b, context, page, errors } = await open(browser, origin, { viewport: { width: 1180, height: 820 }, theme: 'dark', touch: true });
  await mount(page); await ready(page);
  await page.locator('.rmac input[name="room"]').fill('301');
  await context.setOffline(true);
  await page.waitForFunction(() => document.querySelector('.rmac-submit').disabled);
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('fixture:push'))); await ready(page);
  await page.waitForFunction(() => !document.querySelector('.rmac-submit').disabled);
  await page.locator('.rmac input[name="name"]').fill('Client Fictif'); await page.locator('.rmac textarea[name="allergies"]').fill('Noix');
  assert.equal(await page.locator('#bookingAllergies').inputValue(), 'Noix');
  await page.locator('.rmac-slot:not(:disabled)').first().click(); await heldText(page);
  const releases = b.of('release').length;
  await page.evaluate(() => { window.RestoNotificationContext = null; window.dispatchEvent(new Event('restomanager:notification-context')); });
  assert.equal(await page.locator('[data-add-client]').count(), 0);
  assert.equal(await page.evaluate(() => window.fell), 'session');
  assert.equal(b.of('confirm').length, 0);
  // Rien du client précédent ne reste dans l'ancien formulaire, et son maintien n'est pas touché.
  assert.deepEqual(await page.evaluate(() => ['bookingClient', 'bookingHotelRoom', 'bookingAllergies', 'bookingNotes'].map(id => document.getElementById(id).value)), ['', '', '', '']);
  await page.waitForTimeout(300); assert.equal(b.of('release').length, releases);
  assert.deepEqual(errors, []);
  await context.close();
}
/** « Promettre les tables » : jamais monté si actif, et retour à l'ancien formulaire s'il s'active. */
async function promise(browser, origin) {
  const { b, context, page, errors } = await open(browser, origin, { viewport: { width: 1180, height: 820 } });
  await mount(page); await ready(page);
  await page.locator('.rmac input[name="room"]').fill('301'); await page.locator('.rmac textarea[name="allergies"]').fill('Noix');
  b.promise = true; b.state.revision++;
  await page.evaluate(() => window.dispatchEvent(new Event('fixture:push')));
  await page.waitForFunction(() => window.fell === 'promise');
  assert.equal(await page.locator('[data-add-client]').count(), 0);
  assert.equal(await page.locator('#bookingForm').isVisible(), true);
  assert.deepEqual(await page.evaluate(() => ['bookingHotelRoom', 'bookingAllergies'].map(id => document.getElementById(id).value)), ['301', 'Noix']);
  assert.equal(await mount(page), false, 'capacité active : pas de nouvel écran');
  assert.equal(b.of('confirm').length, 0);
  assert.deepEqual(errors, []);
  await context.close();
}
async function layout(browser, origin, [name, viewport, theme]) {
  const { context, page, errors } = await open(browser, origin, { viewport, theme, touch: true });
  await mount(page); await ready(page);
  await page.locator('.rmac-slot:not(:disabled)').first().click();
  await page.waitForTimeout(900);
  const m = await page.evaluate(() => ({ overflow: document.documentElement.scrollWidth - innerWidth, small: [...document.querySelectorAll('.rmac button, .rmac input:not([type=radio])')].filter(e => e.offsetParent && !e.closest('.rmac-cal') && e.getBoundingClientRect().height < 43.5).map(e => e.outerHTML.slice(0, 80)) }));
  assert.deepEqual([m.overflow <= 0, m.small], [true, []], name);
  // Le bouton d'enregistrement n'est jamais caché par la barre de navigation.
  assert.equal(await page.evaluate(() => { const b = document.querySelector('.rmac-submit').getBoundingClientRect(); return document.elementFromPoint(b.x + b.width / 2, b.bottom - 4)?.className; }), 'rmac-submit', name);
  // Les règles historiques `.bookingTools button` ne doivent ni étirer ni recolorer l'écran.
  const rows = await page.evaluate(() => { const g = [...document.querySelectorAll('.rmac-guests button')].map(b => b.getBoundingClientRect()); return { row: g.filter(r => Math.abs(r.y - g[0].y) < 2).length, overlap: g.some((r, i) => g[i + 1] && Math.abs(g[i + 1].y - r.y) < 2 && g[i + 1].x < r.right), bg: getComputedStyle(document.querySelector('.rmac-slot[aria-pressed="false"][data-tone="ok"]')).backgroundColor }; });
  assert.deepEqual(rows, { row: viewport.width < 720 ? 4 : 8, overlap: false, bg: theme === 'dark' ? 'rgb(18, 38, 31)' : 'rgb(255, 255, 255)' }, name);
  assert.deepEqual(errors, []);
  if (out) { fs.mkdirSync(out, { recursive: true }); await page.screenshot({ path: path.join(out, 'raccord-' + name + '.png') }); }
  await context.close();
}
(async () => {
  let browser;
  try {
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
    const jobs = [['parcours complet', () => journey(browser, origin)], ['connexion et session', () => session(browser, origin)], ['promesse de tables', () => promise(browser, origin)],
      ...[['telephone-clair', { width: 390, height: 844 }, 'light'], ['tablette-sombre', { width: 820, height: 1180 }, 'dark'], ['pc-clair', { width: 1440, height: 1000 }, 'light']].map(v => ['page réelle ' + v[0], () => layout(browser, origin, v)])];
    const results = await Promise.allSettled(jobs.map(([, run]) => run()));
    results.forEach((r, i) => { if (r.status === 'fulfilled') console.log('PASS ' + jobs[i][0]); else { process.exitCode = 1; console.error('FAIL ' + jobs[i][0], r.reason); } });
  } catch (error) { console.error(error); process.exitCode = 1; }
  finally { await browser?.close(); server.close(); }
})();
