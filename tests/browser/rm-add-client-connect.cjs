'use strict';
// RM-ADD-CLIENT-UX — vrai point d'entrée de v3-connected.html, avec booking-draft.js, les moteurs et
// v3-supabase-booking.js réels. Le module Supabase est remplacé par un serveur fictif qui, comme le vrai,
// lie chaque maintien à l'utilisateur et à l'établissement du jeton. Deux établissements fictifs, A et B.
// La page livrée DEV est ON ; le test explicite OFF sert une copie avec le seul drapeau OFF.
// Lancer : node tests/browser/rm-add-client-connect.cjs
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const ops05 = require('../fixtures/rm-ops-05.cjs');
const root = path.resolve(__dirname, '../..'), out = process.env.BROWSER_ARTIFACTS;
const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const FLAG = '<meta name="restomanager-add-client" content="on">', PENDING = 'restomanager_pending_booking_v1';

const bridge = `
const who=()=>localStorage.getItem('fixture-user')||'A',listeners=new Set();
const venue=()=>localStorage.getItem('fixture-venue')||'fixture-'+who();
export async function requireStaff(){const u=who();return {user:{id:'user-'+u},profile:{role:'fb_admin',active:true,display_name:'Équipe '+u,restaurant_id:'fixture-'+u}}}
export async function loadSharedService(){return window.__snapshot(venue())}
export async function subscribeSharedService(onSnapshot,onError,onConnection){const apply=async()=>onSnapshot(await loadSharedService());window.addEventListener('fixture:push',apply);onConnection(true);await apply();return ()=>{}}
function query(){const q={then:(yes,no)=>Promise.resolve({data:[],error:null}).then(yes,no)};for(const name of ['select','eq','order','limit','range','in','is','single','maybeSingle','gte','lte'])q[name]=()=>q;return q}
// Le jeton est lu au moment de l'envoi, comme supabase-js.
export const supabase={from:query,rpc:(name,args)=>window.__rpc(who(),name,args??{}),
 auth:{getUser:async()=>({data:{user:{id:'user-'+who()}}}),getSession:async()=>({data:{session:{user:{id:'user-'+who()}}}}),
  onAuthStateChange:f=>{listeners.add(f);(window.__auth??=[]).push(f)},signOut:async()=>({error:null})},
 removeChannel:async()=>{},channel:()=>({on(){return this},subscribe(){return this}})};
window.__original??=supabase.rpc;window.__client??=supabase;`;
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x'), file = decodeURIComponent(url.pathname).slice(1);
  if (file.split('/').some(part => part.startsWith('.'))) return res.writeHead(404).end();
  if (file === 'supabase-service-bridge.js') return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(bridge);
  fs.readFile(path.join(root, file), (error, data) => {
    if (error) return res.writeHead(404).end();
    if (file === 'v3-connected.html') {
      assert.equal(data.toString().split(FLAG).length, 2, 'DEV shipped flag ON exactly once');
      if (url.searchParams.has('livre')) data = data.toString().replace(FLAG, FLAG.replace('"on"', '"off"'));
    }
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' }).end(data);
  });
});

function backend() {
  const tenants = Object.fromEntries(['A', 'B'].map(t => { const s = ops05.service(); s.reservations.forEach(r => { r.client = t + ' ' + r.client; }); return [t, s]; }));
  const b = { tenants, calls: [], drafts: new Map(), lose: '', promise: false, gate: null, seq: 0 };
  const run = (user, name, args) => {
    if (name === 'booking_draft_status_v1') {
      if (b.lose === 'tout') return { data: null, error: { message: 'Failed to fetch' } };
      const d = b.drafts.get(args.p_key); return { data: { state: d?.user === user ? d.state : 'missing' }, error: null };
    }
    if (name !== 'booking_draft_v3') return { data: null, error: { code: 'PGRST202' } };
    const d = b.drafts.get(args.p_key), state = tenants[user];
    if (d && d.user !== user) return { data: null, error: { code: '42501' } };
    if (args.p_action === 'hold') { b.drafts.set(args.p_key, { user, state: 'pending', ...args }); return { data: { tables: args.p_tables, holds: [uuid(9000 + b.drafts.size)], seconds: 180 }, error: null }; }
    if (args.p_action === 'release') { if (d?.state === 'committed') return { data: { state: 'committed' }, error: null }; b.drafts.delete(args.p_key); return { data: { state: 'released' }, error: null }; }
    if (args.p_action === 'confirm') {
      if (d?.state !== 'pending') return { data: null, error: { code: 'HOLD_EXPIRED' } };
      d.state = 'committed'; state.revision++;
      const time = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(new Date(d.p_start));
      state.reservations.push({ id: uuid(7000 + ++b.seq), date: ops05.date, client: args.p_name, time, tables: d.p_tables.map(id => Number(id.slice(-12)) - 100), guests: d.p_guests, status: 'reserved', seatedAt: null, hotelRoom: args.p_room ?? '', duration: 90 });
      if (b.lose) return { data: null, error: { message: 'Failed to fetch' } };
      return { data: { state: 'committed' }, error: null };
    }
    return { data: { seconds: 180 }, error: null };
  };
  b.rpc = async (user, name, args) => {
    b.calls.push({ user, name, action: args.p_action ?? null, key: args.p_key ?? null, args });
    const result = run(user, name, args), g = b.gate;
    if (g && g.action === args.p_action) { b.gate = null; g.hit(); await g.open; }
    return result;
  };
  /** Le serveur traite l'action, mais sa réponse attend `release()`. */
  b.hold = action => { let hit, release; const reached = new Promise(r => { hit = r; }), open = new Promise(r => { release = r; }); b.gate = { action, hit, open }; return { reached, release }; };
  b.snapshot = venue => { const t = venue.slice(-1); return { ...ops05.connectedSnapshot(tenants[t], venue, ++b.seq), ...(b.promise ? { capacityFirstInstall: true } : {}) }; };
  b.of = (user, action) => b.calls.filter(c => c.user === user && c.action === action);
  return b;
}
const ready = page => page.waitForFunction(() => document.querySelector('.rmac-slot:not(:disabled)') && !document.querySelector('.rmac-slots[aria-busy="true"]'));
const held = page => page.locator('.rmac-table').getByText('Table maintenue pour vous').waitFor();
const legacy = page => page.locator('#bookingForm').waitFor({ state: 'visible' });
const show = (page, id = 'reservationForm') => page.evaluate(x => window.RestoScreens.show(x), id);
async function boot(page) {
  await page.waitForFunction(() => window.RestoSharedDataLoaded === true && !!window.RestoBookingDraft && window.RestoSyncState === 'ok');
  await page.evaluate(() => document.querySelector('#restoTourWelcome .restoTourLater')?.click());
}
async function open(browser, origin, { viewport = { width: 1280, height: 900 }, theme = 'light', query = '', prepare } = {}) {
  const b = backend(), errors = [], loaded = [];
  const context = await browser.newContext({ viewport, serviceWorkers: 'block', timezoneId: 'Europe/Paris', reducedMotion: 'reduce', colorScheme: theme, hasTouch: viewport.width < 1200 });
  await context.route('**/*', route => (new URL(route.request().url()).origin === origin ? route.continue() : route.abort()));
  const page = await context.newPage(); page.setDefaultTimeout(9000);
  page.on('pageerror', e => errors.push(e.message)); page.on('request', r => loaded.push(new URL(r.url()).pathname));
  await page.exposeFunction('__snapshot', b.snapshot); await page.exposeFunction('__rpc', b.rpc);
  await page.addInitScript(t => { try { localStorage.setItem('restomanager-theme', t); } catch { /* stockage refusé */ } }, theme);
  await page.clock.install({ time: new Date(ops05.clock) });
  await prepare?.(page);
  await page.goto(origin + '/v3-connected.html' + query); await boot(page);
  return { b, page, loaded, done: async () => { assert.deepEqual(errors, []); await context.close(); } };
}
async function fill(page, room, time, note = 'Noix de A') {
  await ready(page);
  await page.locator('.rmac input[name="room"]').fill(room);
  const info = page.locator('.rmac-info-toggle'); if (await info.getAttribute('aria-expanded') === 'false') await info.click();
  await page.locator('.rmac textarea[name="allergies"]').fill(note);
  await page.waitForTimeout(400); await ready(page);
  await page.locator(`.rmac-slot[data-value="${time}"]`).click();
}
/** Autre compte dans un autre onglet : le jeton change d'abord, l'événement de la page suit. */
const token = (page, user) => page.evaluate(u => localStorage.setItem('fixture-user', u), user);
const event = (page, user) => page.evaluate(u => window.__auth.forEach(f => f('SIGNED_IN', { user: { id: 'user-' + u } })), user);
/** Aucune trace du client de A, ni dans le DOM visible ou masqué, ni dans les champs. */
const traces = (page, words) => page.evaluate(list => {
  const zone = document.querySelector('[data-screen="reservationForm"]') ?? document.getElementById('reservationForm');
  const text = zone.textContent + [...zone.querySelectorAll('input,textarea,select')].map(e => e.value).join('|') + (document.getElementById('bookingSuccessDialog')?.textContent ?? '');
  return list.filter(w => text.includes(w));
}, words);

async function off(browser, origin) {
  const { b, page, loaded, done } = await open(browser, origin, { query: '?livre=1' });
  await show(page); await legacy(page); await page.waitForTimeout(300);
  assert.deepEqual(loaded.filter(p => p.includes('/ui/add-client/')), ['/ui/add-client/add-client-entry.mjs'], 'OFF : seul le point d’entrée est lu');
  assert.deepEqual(await page.evaluate(() => [window.RestoAddClient === undefined, window.__client.rpc === window.__original, document.querySelectorAll('.rmac,[data-add-client]').length]), [true, true, 0]);
  // L'ancien formulaire enregistre comme avant.
  await page.evaluate(() => { const set = (id, v) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); }; set('bookingHotelRoom', '225'); set('bookingTime', '22:00'); set('bookingGuests', '2'); });
  await page.waitForFunction(() => /Maintien pour vous/.test(document.getElementById('draftMessage').textContent));
  await page.locator('.bookingSubmitPrimary').click(); await page.locator('#bookingSuccessDialog').waitFor();
  assert.equal(b.of('A', 'confirm').length, 1);
  await done();
}

async function journey(browser, origin) {
  const { b, page, done } = await open(browser, origin);
  await show(page); await ready(page);
  assert.equal(await page.locator('#bookingForm').isVisible(), false);
  await fill(page, '225', '22:00'); await held(page);
  // Choix manuel par le sélecteur de tables existant.
  const before = await page.locator('.rmac-table strong').innerText();
  await page.locator('.rmac [data-act="table"]').click();
  await page.locator('.tablePickerCard:not(.selected):not([disabled])').first().click();
  await page.waitForFunction(t => { const s = document.querySelector('.rmac-table strong')?.textContent; return s && s !== t && !/Recherche/.test(s); }, before); await held(page);
  const chosen = (await page.locator('.rmac-table strong').innerText()).match(/\d+/)[0];
  await page.locator('.rmac-submit').dblclick();
  const notice = page.locator('.rmac-alert').filter({ hasText: 'Réservation enregistrée : Chambre 225' }); await notice.waitFor();
  assert.match(await notice.innerText(), new RegExp(`22:00, table ${chosen}\\.`));
  assert.equal(b.of('A', 'confirm').length, 1, 'double envoi : une création');
  assert.equal(await page.evaluate(() => window.RestoScreens.hasUnsavedChanges()), false);
  assert.deepEqual(await traces(page, ['Noix de A']), []);
  // Quitter l'écran libère le maintien ; y revenir donne un écran vierge.
  await fill(page, '226', '22:30'); await held(page);
  const releases = b.of('A', 'release').length;
  await show(page, 'tables');
  assert.equal(await page.locator('.rmac').count(), 0);
  await page.waitForTimeout(300); assert.equal(b.of('A', 'release').length, releases + 1);
  await show(page); await ready(page);
  assert.equal(await page.locator('.rmac input[name="room"]').inputValue(), '');
  // Guide ouvert : ses repères visent l'ancien formulaire, qui revient.
  await page.evaluate(() => { window.RestoTutorial.isReading = () => true; });
  await legacy(page); assert.equal(await page.evaluate(() => window.RestoAddClient.reason), 'guide');
  await done();
}

/** Changement de compte pendant une RPC en vol, réponse tardive, puis arrivée de B et retour de A. */
async function switching(browser, origin, action) {
  const { b, page, done } = await open(browser, origin);
  await show(page); await fill(page, '225', '22:00');
  let gate;
  if (action === 'hold') { await held(page); gate = b.hold('hold'); await page.locator('.rmac-slot[data-value="22:30"]').click(); }
  if (action === 'release') { await held(page); gate = b.hold('release'); await page.locator('.rmac-slot[data-value="22:30"]').click(); }
  if (action === 'confirm') { await held(page); gate = b.hold('confirm'); await page.locator('.rmac-submit').click(); }
  await gate.reached;
  const mark = b.calls.length;
  await token(page, 'B');            // le jeton est déjà celui de B, la page ne le sait pas encore
  if (action !== 'release') await event(page, 'B');
  gate.release();
  await page.waitForFunction(() => !document.querySelector('.rmac')); await page.waitForTimeout(700);
  if (action === 'release') await event(page, 'B');
  const after = () => b.calls.slice(mark).filter(c => c.name.startsWith('booking_draft'));
  assert.deepEqual(after(), [], action + ' : aucun maintien, confirmation, libération ni vérification après le changement');
  assert.deepEqual(await traces(page, ['Noix de A', '225']), [], action + ' : aucune donnée de A');
  assert.equal(await page.locator('#bookingSuccessDialog').count(), 0, 'aucun succès annoncé à B');
  // L'ancien formulaire, encore dans la page, ne peut rien envoyer non plus.
  await page.evaluate(() => window.RestoBookingDraft.close()); await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(200); assert.deepEqual(after(), [], action + ' : ni l’ancien formulaire');
  const committed = action === 'confirm';
  const left = await stored(page);
  assert.equal(left.length, committed ? 1 : 0); assert.ok(left.every(k => k.includes('user-A')), 'reçu au nom de A');
  // B ouvre sa page dans le même onglet : aucune reprise de A, sa propre réservation fonctionne.
  await page.reload(); await boot(page);
  assert.deepEqual(after(), [], action + ' : B ne vérifie pas la saisie de A');
  await show(page); await fill(page, '410', '22:00', 'Lait de B'); await held(page);
  await page.locator('.rmac-submit').click(); await page.locator('.rmac-alert').filter({ hasText: 'Chambre 410' }).waitFor();
  const keysA = new Set(b.calls.filter(c => c.user === 'A' && c.key).map(c => c.key));
  assert.ok(b.calls.filter(c => c.user === 'B' && c.key).every(c => !keysA.has(c.key)), 'aucune clé de A sous B');
  assert.ok(!JSON.stringify(b.calls.filter(c => c.user === 'B')).includes('Noix de A'));
  assert.equal(b.tenants.B.reservations.filter(r => r.hotelRoom === '225').length, 0);
  assert.equal(b.tenants.A.reservations.filter(r => r.hotelRoom === '410').length, 0);
  if (committed) {
    await returns(page, b);
  }
  await done();
}

/** A confirme, le jeton devient celui de B et l'onglet se recharge avant tout événement et toute réponse. */
async function abrupt(browser, origin) {
  const { b, page, done } = await open(browser, origin);
  await show(page); await fill(page, '225', '22:00'); await held(page);
  const gate = b.hold('confirm'); await page.locator('.rmac-submit').click(); await gate.reached;
  const key = b.of('A', 'confirm')[0].key;
  await token(page, 'B'); await page.reload(); gate.release(); await boot(page);
  await show(page); await fill(page, '410', '22:00', 'Lait de B'); await held(page);
  await page.locator('.rmac-submit').click(); await page.locator('.rmac-alert').filter({ hasText: 'Chambre 410' }).waitFor();
  assert.deepEqual(b.calls.filter(c => c.user === 'B' && c.key === key), [], 'la clé de A ne part jamais sous B');
  await returns(page, b);
  await done();
}
/** A revient dans le même onglet : sa confirmation est retrouvée, une seule réservation, puis il peut continuer. */
async function returns(page, b) {
  await token(page, 'A'); await page.reload(); await boot(page);
  await show(page);
  await page.getByText(/La réservation précédente a déjà été enregistrée/).waitFor();
  await page.getByRole('button', { name: 'Commencer', exact: true }).click(); await ready(page);
  assert.equal(b.of('A', 'confirm').length, 1); assert.equal(b.tenants.A.reservations.filter(r => r.hotelRoom === '225').length, 1);
  assert.deepEqual(await stored(page), [], 'reçu soldé');
}
const stored = page => page.evaluate(k => Object.keys(sessionStorage).filter(x => x.startsWith(k)), PENDING);

/** Même utilisateur rattaché à un autre établissement : l'instantané ne correspond plus à la page. */
async function venue(browser, origin) {
  const { b, page, done } = await open(browser, origin);
  await show(page); await fill(page, '225', '22:00'); await held(page);
  const mark = b.calls.length;
  await page.evaluate(() => { localStorage.setItem('fixture-venue', 'fixture-B'); window.dispatchEvent(new Event('fixture:push')); });
  await page.waitForFunction(() => !document.querySelector('.rmac')); await page.waitForTimeout(300);
  assert.deepEqual(b.calls.slice(mark).filter(c => c.name.startsWith('booking_draft')), []);
  assert.deepEqual(await traces(page, ['Noix de A', '225']), []);
  await show(page, 'tables'); await show(page); await legacy(page);
  assert.equal(await page.evaluate(() => window.RestoAddClient.reason), 'session');
  await done();
}

/** Réponse perdue, vérification perdue, rechargement, puis reprise explicite. */
async function lost(browser, origin) {
  const { b, page, done } = await open(browser, origin);
  await show(page); await fill(page, '225', '22:00'); await held(page);
  b.lose = 'tout';
  await page.locator('.rmac-submit').click();
  await legacy(page); // résultat inconnu : l'ancien formulaire et ses boutons de reprise reviennent, avec la saisie
  assert.equal(await page.evaluate(() => window.RestoAddClient.reason), 'recovery');
  assert.equal(await page.locator('#bookingAllergies').inputValue(), 'Noix de A');
  assert.equal(await page.locator('.bookingSubmitPrimary').isDisabled(), true);
  await page.reload(); await boot(page); await show(page);
  await page.getByText(/reste à vérifier\. Patientez/).waitFor();
  assert.equal(await page.locator('.rmac').count(), 0, 'toujours inconnu après rechargement');
  // L'ancien formulaire ne peut pas non plus créer un doublon pendant ce temps.
  const holds = b.of('A', 'hold').length;
  await page.evaluate(() => { const g = document.getElementById('bookingGuests'); g.value = '3'; g.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForTimeout(500); assert.equal(b.of('A', 'hold').length, holds, 'aucun nouveau maintien avant vérification');
  b.lose = '';
  await returns(page, b);
  await done();
}

/** Rien n'a été créé : maintien resté ouvert, libéré puis soldé ; deux reçus du même compte sont tous traités. */
async function receipts(browser, origin) {
  const { b, page, done } = await open(browser, origin);
  const scope = JSON.stringify(['fixture-A', 'user-A']), other = JSON.stringify(['fixture-B', 'user-B']);
  b.drafts.set('k1', { user: 'A', state: 'pending' }); b.drafts.set('k2', { user: 'A', state: 'committed' });
  await page.evaluate(([k, own, foreign]) => { const put = (s, key) => sessionStorage.setItem(`${k}:${s}:${key}`, JSON.stringify({ key, phase: 'confirming' })); put(own, 'k1'); put(own, 'k2'); put(foreign, 'k3'); }, [PENDING, scope, other]);
  await page.reload(); await boot(page); await show(page);
  await page.getByText(/déjà été enregistrée/).waitFor();
  assert.deepEqual([b.drafts.has('k1'), b.calls.some(c => c.key === 'k3')], [false, false], 'le reçu de B n’est ni lu ni envoyé');
  await page.getByRole('button', { name: 'Commencer', exact: true }).click(); await ready(page);
  assert.deepEqual(await stored(page), [`${PENDING}:${other}:k3`], 'le reçu de B reste à B');
  await done();
}
/** Entrée écrite sans la garde, propriétaire inconnu : jamais envoyée, signalée une fois. */
async function orphan(browser, origin) {
  const { b, page, done } = await open(browser, origin, { prepare: p => p.addInitScript(k => { if (!sessionStorage.getItem('seme')) { sessionStorage.setItem('seme', '1'); sessionStorage.setItem(k, JSON.stringify({ key: 'k9', phase: 'confirming' })); } }, PENDING) });
  assert.equal(await page.evaluate(() => window.RestoBookingDraft.recoveryState()), null);
  await show(page); await page.getByText(/n’a pas pu être vérifiée/).waitFor();
  assert.equal((await stored(page)).length, 1, 'gardée jusqu’à la lecture'); await page.keyboard.press('Enter'); await ready(page);
  // L'original reste ; A n'est plus averti, un autre compte l'est à son tour.
  await page.reload(); await boot(page); await show(page); await ready(page);
  await token(page, 'B'); await page.reload(); await boot(page); await show(page); await page.getByText(/n’a pas pu être vérifiée/).waitFor(); await page.keyboard.press('Enter'); await ready(page);
  assert.equal(b.calls.some(c => c.key === 'k9'), false); assert.ok((await stored(page)).includes(PENDING + ':sans-compte'));
  await done();
}
/** Panne de stockage pilotée par le test : 'quota' lève, 'silence' n'écrit rien ; '-recu' ne touche que les clés du lot, '-trace' que le stockage durable. */
const failing = p => p.addInitScript(k => {
  const write = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    const all = localStorage.getItem('panne') ?? '', mode = (this === localStorage) === all.endsWith('-trace') ? all : '';
    if (mode && String(key).startsWith(k) && (!mode.endsWith('-recu') || key !== k)) { if (mode.startsWith('quota')) throw new DOMException('plein', 'QuotaExceededError'); return; }
    return write.call(this, key, value);
  };
  if (localStorage.getItem('seme')) { write.call(sessionStorage, k, localStorage.getItem('seme')); localStorage.removeItem('seme'); }
}, PENDING);
const fault = (page, mode) => page.evaluate(m => (m ? localStorage.setItem('panne', m) : localStorage.removeItem('panne')), mode);
const seed = (page, key) => page.evaluate(k => localStorage.setItem('seme', JSON.stringify({ key: k, phase: 'confirming' })), key);
const raw = page => page.evaluate(k => Object.entries(sessionStorage).filter(([x]) => x.startsWith(k)).map(([, v]) => v).join(), PENDING);
const creates = b => b.calls.filter(c => String(c.action).startsWith('confirm')).length;
/** Remplit et valide l'ancien formulaire. */
async function classic(page, room) {
  await page.evaluate(r => { const set = (id, v) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); }; set('bookingHotelRoom', r); set('bookingTime', '22:00'); set('bookingGuests', '2'); }, room);
  await page.waitForFunction(() => /Maintien pour vous/.test(document.getElementById('draftMessage').textContent)); await page.locator('.bookingSubmitPrimary').click();
}

/** Reçu non enregistré : rien ne part, la saisie reste, le message est clair ; stockage rétabli : une seule création. */
async function unsaved(browser, origin, mode, query = '') {
  const { b, page, done } = await open(browser, origin, { prepare: failing, query });
  await show(page);
  if (query) { await legacy(page); await fault(page, mode); await classic(page, '225'); }
  else { await fill(page, '225', '22:00'); await held(page); await fault(page, mode); await page.locator('.rmac-submit').click(); }
  await page.getByText(/ne peut pas (sécuriser|être sécurisée)/).first().waitFor(); await page.waitForTimeout(300);
  assert.equal(creates(b), 0, 'aucune confirmation envoyée'); assert.equal(await page.locator(query ? '#bookingHotelRoom' : '.rmac input[name="room"]').inputValue(), '225', 'saisie conservée');
  assert.equal(b.tenants.A.reservations.filter(r => r.hotelRoom === '225').length, 0);
  // B recharge aussitôt : aucune clé de A ne part.
  const keys = new Set(b.calls.filter(c => c.key).map(c => c.key)); await token(page, 'B'); await page.reload(); await boot(page); await show(page); await page.waitForTimeout(300);
  assert.deepEqual(b.calls.filter(c => c.user === 'B' && keys.has(c.key)), []);
  // A revient, stockage rétabli : une seule réservation.
  await fault(page, ''); await token(page, 'A'); await page.reload(); await boot(page); await show(page);
  if (query) { await legacy(page); await classic(page, '225'); await page.locator('#bookingSuccessDialog').waitFor(); }
  else { await fill(page, '225', '22:00'); await held(page); await page.locator('.rmac-submit').click(); await page.locator('.rmac-alert').filter({ hasText: 'Chambre 225' }).waitFor(); }
  assert.equal(creates(b), 1); assert.equal(b.tenants.A.reservations.filter(r => r.hotelRoom === '225').length, 1);
  await done();
}
/** Clé d'origine inconnue et déplacement impossible : jamais lue par booking-draft.js, jamais envoyée, jamais perdue. */
async function stuck(browser, origin, mode, query = '') {
  const { b, page, done } = await open(browser, origin, { prepare: failing, query });
  b.drafts.set('k9', { user: 'A', state: 'committed' });
  await seed(page, 'k9'); await fault(page, mode); await token(page, 'B'); await page.reload(); await boot(page);
  assert.equal(await page.evaluate(() => window.RestoBookingDraft.recoveryState()), null, 'booking-draft.js démarre sans elle');
  await show(page); await page.getByText(/n’a pas pu être vérifiée/).waitFor(); await page.keyboard.press('Enter'); await page.waitForTimeout(300);
  await page.evaluate(() => { window.dispatchEvent(new Event('online')); window.dispatchEvent(new Event('fixture:push')); const g = document.getElementById('bookingGuests'); g.value = '3'; g.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForTimeout(500);
  assert.deepEqual(b.calls.filter(c => c.key), [], 'aucun appel tant que l’original ne peut pas être protégé'); assert.match(await raw(page), /k9/, 'original conservé');
  await fault(page, ''); await page.reload(); await boot(page); await show(page); await page.getByText(/n’a pas pu être vérifiée/).waitFor(); await page.keyboard.press('Enter');
  if (query) { await legacy(page); await classic(page, '410'); await page.locator('#bookingSuccessDialog').waitFor(); }
  else { await fill(page, '410', '22:00', 'Lait de B'); await held(page); await page.locator('.rmac-submit').click(); await page.locator('.rmac-alert').filter({ hasText: 'Chambre 410' }).waitFor(); }
  assert.equal(b.calls.some(c => c.key === 'k9'), false); assert.match(await raw(page), /k9/); assert.equal(creates(b), 1);
  await done();
}
/** Résultat inconnu, puis retour à l'ancien parcours : par l'adresse, puis drapeau remis à OFF. */
async function backwards(browser, origin) {
  const { b, page, done } = await open(browser, origin);
  await show(page); await fill(page, '225', '22:00'); await held(page); b.lose = 'tout'; await page.locator('.rmac-submit').click(); await legacy(page);
  const key = b.of('A', 'confirm')[0].key, go = async q => { await page.goto(origin + '/v3-connected.html' + q); await boot(page); await show(page); };
  // ?ajout=historique : protections actives, ancien écran, aucun doublon possible.
  await go('?ajout=historique'); await page.getByText(/reste à vérifier\. Patientez/).waitFor(); await page.keyboard.press('Enter');
  const holds = b.of('A', 'hold').length; await page.evaluate(() => { const g = document.getElementById('bookingGuests'); g.value = '3'; g.dispatchEvent(new Event('change', { bubbles: true })); }); await page.waitForTimeout(500); assert.equal(b.of('A', 'hold').length, holds);
  // Drapeau OFF : la garde n'est pas chargée, la personne est prévenue, rien n'est rejoué.
  const mark = b.calls.length; await go('?livre=1'); await page.getByText(/Contrôlez la liste/).waitFor(); await page.keyboard.press('Enter');
  assert.deepEqual(b.calls.slice(mark).filter(c => c.key === key), []); assert.equal(await page.evaluate(() => window.__client.rpc === window.__original), true);
  await token(page, 'B'); await go('?livre=1'); await page.waitForTimeout(300); assert.equal(await page.getByText(/Contrôlez la liste/).count(), 0, 'rien pour B'); assert.deepEqual(b.calls.filter(c => c.user === 'B' && c.key === key), []);
  // Retour à l'ancien parcours protégé sous A : confirmation retrouvée, sans nouveau formulaire.
  b.lose = ''; await token(page, 'A'); await go('?ajout=historique'); await page.getByText(/La réservation précédente a déjà été enregistrée/).waitFor(); await page.getByRole('button', { name: 'Commencer', exact: true }).click(); await legacy(page);
  assert.equal(await page.locator('.rmac').count(), 0); assert.equal(creates(b), 1); assert.deepEqual(await stored(page), []);
  await done();
}
/** Onglet fermé pendant une confirmation inconnue : reçu perdu, contrôle de la liste demandé au même compte seulement. */
async function vanished(browser, origin) {
  const { b, page, done } = await open(browser, origin);
  await show(page); await fill(page, '225', '22:00'); await held(page); b.lose = 'tout'; await page.locator('.rmac-submit').click(); await legacy(page);
  const key = b.of('A', 'confirm')[0].key, reopenAs = async user => { await token(page, user); await page.evaluate(() => { addEventListener('pagehide', () => sessionStorage.clear()); }); await page.reload(); await boot(page); await page.evaluate(() => 0); await show(page); };
  b.lose = ''; const mark = b.calls.length;
  await reopenAs('B'); await ready(page); assert.equal(await page.getByText(/onglet fermé/).count(), 0);
  await reopenAs('A'); await page.getByText(/onglet fermé ou effacé/).waitFor(); assert.equal(await page.locator('.rmac').count(), 0, 'contrôle demandé avant toute saisie');
  await page.keyboard.press('Enter'); await ready(page);
  assert.deepEqual(b.calls.slice(mark).filter(c => c.key === key), [], 'aucun état inventé, aucune clé rejouée'); assert.equal(creates(b), 1);
  await reopenAs('A'); await ready(page); await done();
}
/** Garde illisible ET stockage en panne : l'ancien formulaire refuse d'envoyer ; stockage sain : il enregistre comme avant. */
async function unguarded(browser, origin) {
  const { b, page, done } = await open(browser, origin, { prepare: async p => { await failing(p); await p.route('**/ui/add-client/booking-account-guard.mjs*', r => r.fulfill({ status: 404 })); } });
  await show(page); await legacy(page); await fault(page, 'silence'); await classic(page, '225'); await page.getByText(/ne peut pas sécuriser/).waitFor(); await page.keyboard.press('Enter');
  await fault(page, 'quota-trace'); await page.locator('.bookingSubmitPrimary').click(); await page.getByText(/ne peut pas sécuriser/).waitFor(); await page.keyboard.press('Enter');
  assert.equal(creates(b), 0);
  await fault(page, ''); await page.locator('.bookingSubmitPrimary').click(); await page.locator('#bookingSuccessDialog').waitFor(); assert.equal(creates(b), 1);
  await page.waitForFunction(() => !Object.keys(localStorage).some(k => k.includes(':trace:'))); // trace levée après la réponse
  await done();
}
/** Seuil d'arrivées relu après chaque mise à jour partagée, comme sur DEV : inconnu jusqu'à `basis(page, true)`. */
const basis = (page, known, seats = 88) => page.evaluate(([k, n]) => { window.RestoArrivalBasis = { request: () => (k ? { status: 'ready', openSeats: n } : { status: 'pending' }) }; window.dispatchEvent(new Event('restomanager:arrival-basis')); }, [known, seats]);
const checking = page => page.locator('.rmac-submit').getByText('Vérification…').waitFor();
async function waitingFor(browser, origin) {
  const o = await open(browser, origin); const { page } = o; await basis(page, true); await show(page); await fill(page, '225', '22:00'); await held(page);
  await basis(page, false); await page.locator('.rmac-submit').dblclick(); await checking(page);
  assert.equal(o.b.of('A', 'confirm').length, 0, 'rien ne part pendant la vérification');
  return o;
}
/** Clic pendant la relecture : il attend, puis une seule confirmation, même avec d'autres appuis et des mises à jour. */
async function patient(browser, origin) {
  const { b, page, done } = await waitingFor(browser, origin);
  await page.locator('.rmac-submit').click({ force: true }); await page.evaluate(() => { document.querySelector('.rmac-form').requestSubmit(); window.dispatchEvent(new Event('fixture:push')); }); await page.waitForTimeout(600);
  assert.equal(b.of('A', 'confirm').length, 0); assert.equal(await page.locator('.rmac input[name="room"]').inputValue(), '225');
  await basis(page, true); await page.locator('.rmac-alert').filter({ hasText: 'Réservation enregistrée : Chambre 225' }).waitFor(); await page.waitForTimeout(400);
  assert.equal(b.of('A', 'confirm').length, 1); assert.equal(b.tenants.A.reservations.filter(r => r.hotelRoom === '225').length, 1); await done();
}
/** Créneau pris pendant l'attente : motif affiché, rien d'envoyé, saisie gardée. */
async function taken(browser, origin) {
  const { b, page, done } = await waitingFor(browser, origin); const s = b.tenants.A; let n = 0;
  for (const t of s.tables) s.reservations.push({ id: uuid(8800 + n++), date: ops05.date, client: 'Autre poste', time: '22:00', tables: [t.number], guests: 2, status: 'reserved', seatedAt: null, hotelRoom: '', duration: 90 });
  s.revision++; await page.evaluate(() => window.dispatchEvent(new Event('fixture:push'))); await page.waitForTimeout(200); await basis(page, true);
  await page.getByText(/Réservation non enregistrée : 22:00 n’est plus disponible \(complet\)\. Choisissez un autre créneau/).waitFor();
  assert.equal(b.of('A', 'confirm').length, 0); assert.equal(await page.locator('.rmac input[name="room"]').inputValue(), '225'); assert.equal(await page.locator('.rmac textarea[name="allergies"]').inputValue(), 'Noix de A'); await done();
}
/** Compte changé pendant l'attente, avec ou sans événement : rien ne part, ni sous A ni sous B. */
async function swapped(browser, origin, told) {
  const { b, page, done } = await waitingFor(browser, origin); const mark = b.calls.length;
  await token(page, 'B'); if (told) await event(page, 'B'); await basis(page, true);
  await page.waitForFunction(() => !document.querySelector('.rmac')); await page.waitForTimeout(700);
  assert.deepEqual(b.calls.slice(mark).filter(c => c.name.startsWith('booking_draft')), []); assert.equal(b.calls.filter(c => c.action === 'confirm').length, 0);
  assert.deepEqual(await traces(page, ['Noix de A', '225']), []); assert.equal(b.tenants.A.reservations.concat(b.tenants.B.reservations).filter(r => r.hotelRoom === '225').length, 0); await done();
}
/** Seuil jamais reçu : refus motivé après le délai, comme l'ancien formulaire ; puis un nouvel essai fonctionne. Écran quitté : rien ne part. */
async function never(browser, origin) {
  const { b, page, done } = await waitingFor(browser, origin); await page.clock.fastForward(8100); // délai maximal d'attente
  await page.getByText(/Réservation non enregistrée : le seuil conseillé des arrivées est en cours de synchronisation/).waitFor(); assert.equal(b.of('A', 'confirm').length, 0);
  await page.locator('.rmac-submit').click(); await checking(page); await show(page, 'tables'); await basis(page, true); await page.waitForTimeout(500); assert.equal(b.of('A', 'confirm').length, 0, 'écran quitté');
  await show(page); await fill(page, '225', '22:00'); await held(page); await page.locator('.rmac-submit').click(); await page.locator('.rmac-alert').filter({ hasText: 'Chambre 225' }).waitFor(); assert.equal(b.of('A', 'confirm').length, 1); await done();
}
async function promise(browser, origin) {
  const { b, page, done } = await open(browser, origin);
  await show(page); await fill(page, '225', '22:00'); await held(page);
  b.promise = true; await page.evaluate(() => window.dispatchEvent(new Event('fixture:push')));
  await legacy(page); assert.equal(await page.locator('#bookingAllergies').inputValue(), 'Noix de A', 'même compte : saisie conservée');
  await show(page, 'tables'); await show(page); await legacy(page);
  assert.equal(await page.evaluate(() => window.RestoAddClient.reason), 'promise', 'actif');
  await page.evaluate(() => { window.RestoServiceCapabilities = undefined; }); await show(page, 'tables'); await show(page); await legacy(page);
  assert.equal(await page.evaluate(() => window.RestoAddClient.reason), 'promise', 'inconnu');
  assert.equal(b.of('A', 'confirm').length, 0);
  await done();
}
/** Fichier du lot introuvable : l'ancien formulaire reste utilisable. */
async function broken(browser, origin, file) {
  const { page, done } = await open(browser, origin, { prepare: p => p.route('**/ui/add-client/' + file + '*', r => r.fulfill({ status: 200, contentType: 'text/plain', body: 'x' }).catch(() => {})) }).catch(e => { throw e; });
  await show(page); await legacy(page); await page.waitForTimeout(200);
  assert.equal(await page.locator('.rmac').count(), 0);
  await page.locator('#bookingHotelRoom').fill('225');
  await done();
}
/** Service synchronisé après l'ouverture : un ancien formulaire déjà commencé n'est jamais remplacé. */
async function started(browser, origin) {
  const { page, done } = await open(browser, origin);
  await page.evaluate(() => { window.RestoSyncState = 'syncing'; }); await show(page); await legacy(page);
  await page.locator('#bookingHotelRoom').pressSequentially('22');
  await page.evaluate(() => { window.RestoSyncState = 'ok'; window.dispatchEvent(new Event('fixture:push')); }); await page.waitForTimeout(400);
  assert.deepEqual([await page.locator('.rmac').count(), await page.locator('#bookingHotelRoom').inputValue(), await page.evaluate(() => window.RestoAddClient.reason)], [0, '22', 'started']);
  await done();
}
async function layout(browser, origin, [name, width, height], theme) {
  const { page, done } = await open(browser, origin, { viewport: { width, height }, theme });
  await show(page); await fill(page, '225', '22:00'); await held(page);
  const m = await page.evaluate(() => { const b = document.querySelector('.rmac-submit').getBoundingClientRect(); return {
    overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth), hit: document.elementFromPoint(b.x + b.width / 2, b.bottom - 4)?.className,
    small: [...document.querySelectorAll('.rmac button, .rmac input:not([type=radio])')].filter(e => e.offsetParent && !e.closest('.rmac-cal') && e.getBoundingClientRect().height < 43.5).length, card: getComputedStyle(document.querySelector('.rmac-card')).backgroundColor }; });
  assert.deepEqual(m, { overflow: 0, hit: 'rmac-submit', small: 0, card: theme === 'dark' ? 'rgb(18, 38, 31)' : 'rgb(255, 255, 255)' }, name + ' ' + theme);
  // Les règles `.bookingTools label` de la page ne remettent pas les étiquettes en colonne.
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.rmac .lfx-occ')].map(e => [getComputedStyle(e).flexDirection, e.getBoundingClientRect().height <= 50].join())), Array(4).fill('row,true'), name);
  if (out) { fs.mkdirSync(out, { recursive: true }); await page.screenshot({ path: path.join(out, `entree-${name}-${theme}.png`) }); }
  await done();
}

(async () => {
  let browser;
  try {
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
    const jobs = [['drapeau OFF', () => off(browser, origin)], ['parcours complet', () => journey(browser, origin)],
      ...['hold', 'release', 'confirm'].map(a => ['changement de compte pendant ' + a, () => switching(browser, origin, a)]),
      ['rechargement avant événement', () => abrupt(browser, origin)], ['autre établissement, même utilisateur', () => venue(browser, origin)], ['réponse perdue et rechargement', () => lost(browser, origin)], ['entrée sans compte', () => orphan(browser, origin)], ['reçus multiples', () => receipts(browser, origin)],
      ...['quota', 'quota-recu', 'silence', 'silence-recu', 'quota-trace', 'silence-trace'].map(m => ['reçu refusé ' + m, () => unsaved(browser, origin, m)]), ...['quota', 'silence-recu', 'silence-trace'].map(m => ['reçu refusé, ancien écran ' + m, () => unsaved(browser, origin, m, '?ajout=historique')]),
      ...['quota', 'silence'].flatMap(m => [['clé bloquée ' + m, () => stuck(browser, origin, m)], ['clé bloquée, ancien écran ' + m, () => stuck(browser, origin, m, '?ajout=historique')]]),
      ['retour à l’ancien parcours', () => backwards(browser, origin)], ['clic pendant la vérification', () => patient(browser, origin)], ['créneau perdu pendant l’attente', () => taken(browser, origin)], ['compte changé pendant l’attente', () => swapped(browser, origin, true)], ['jeton changé pendant l’attente', () => swapped(browser, origin, false)], ['seuil jamais reçu', () => never(browser, origin)],
      ['onglet perdu', () => vanished(browser, origin)], ['garde illisible', () => unguarded(browser, origin)], ['promettre les tables', () => promise(browser, origin)], ['saisie déjà commencée', () => started(browser, origin)],
      ...['add-client-connect.mjs', 'add-client-view.mjs'].map(f => ['fichier illisible ' + f, () => broken(browser, origin, f)]),
      ...[['telephone', 390, 844], ['telephone-paysage', 844, 390], ['tablette', 820, 1180], ['pc', 1440, 900]].flatMap(v => ['light', 'dark'].map(t => [`format ${v[0]} ${t}`, () => layout(browser, origin, v, t)]))]
      .filter(([n]) => !process.argv[2] || n.includes(process.argv[2]));
    const total = jobs.length; let passed = 0;
    const worker = async () => { for (let job; (job = jobs.shift());) { try { await job[1](); passed++; console.log('PASS ' + job[0]); } catch (error) { process.exitCode = 1; console.error('FAIL ' + job[0], error); } } };
    await Promise.all([worker(), worker(), worker(), worker()]);
    console.log(`rm-add-client-connect browser: ${passed}/${total} passed`);
  } catch (error) { console.error(error); process.exitCode = 1; }
  finally { await browser?.close(); server.close(); }
})();
