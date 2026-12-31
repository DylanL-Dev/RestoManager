'use strict';
// RM-TABLES-UX — vraie page v3-connected.html, seule la balise du drapeau est servie à « on ». Module
// Supabase remplacé par une fixture en mémoire : deux établissements, aucun réseau, aucune donnée réelle.
// Lancer : node tests/browser/rm-tables-v2-connect.cjs [filtre]   (captures si BROWSER_ARTIFACTS est défini)
const assert = require('node:assert/strict'), http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const { chromium } = require('playwright');
const ops05 = require('../fixtures/rm-ops-05.cjs');
const root = path.resolve(__dirname, '../..'), out = process.env.BROWSER_ARTIFACTS, only = process.argv[2] ?? '';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png' };
const bridge = `
export async function requireStaff(){return {user:{id:'fixture-user'},profile:{role:'fb_admin',active:true,display_name:'Équipe fictive',restaurant_id:'fixture-ops-a'}}}
export async function loadSharedService(){return window.__snapshot()}
export async function subscribeSharedService(onSnapshot,onError,onConnection){const apply=async()=>onSnapshot(await loadSharedService());window.addEventListener('fixture:push',apply);window.addEventListener('fixture:down',()=>onConnection(false));onConnection(true);await apply();return ()=>{}}
function query(){const q={then:(yes,no)=>Promise.resolve({data:[],error:null}).then(yes,no)};for(const name of ['select','eq','order','limit','range','in','is','single','maybeSingle','gte','lte'])q[name]=()=>q;return q}
export const supabase={from:query,rpc:(name,args)=>window.__rpc(name,args??{}),auth:{getUser:async()=>({data:{user:{id:'fixture-user'}}}),getSession:async()=>({data:{session:{user:{id:'fixture-user'}}}}),signOut:async()=>({error:null})},removeChannel:async()=>{},channel:()=>({on(){return this},subscribe(){return this}})};`;
// Adresse DEV exacte, exigée par la projection des salles #384. Tout est intercepté et le navigateur ne résout aucun nom : rien ne sort.
const ORIGIN = 'https://dev.livefloor.fr'; let local = '';
const server = http.createServer((req, res) => {
  const file = decodeURIComponent(new URL(req.url, 'http://x').pathname).slice(1);
  if (file.split('/').some(part => part.startsWith('.'))) return res.writeHead(404).end();
  if (file === 'supabase-service-bridge.js') return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(bridge);
  fs.readFile(path.join(root, file), (error, data) => (error ? res.writeHead(404).end() : res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' }).end(data)));
});

async function open(browser, base, { width = 1440, height = 900, theme = 'light', flag = 'on', broken = null, query = '', motion = 'reduce' } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 1300, serviceWorkers: 'block', colorScheme: theme, reducedMotion: motion, timezoneId: 'Europe/Paris' });
  const page = await context.newPage(), errors = [], files = [], calls = [], state = ops05.service(), b = { tenant: 'fixture-ops-a', states: {} }; let seq = 0;
  page.setDefaultTimeout(9000); page.on('pageerror', e => errors.push(e.message));
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort();
    files.push(url.pathname);
    if (broken && url.pathname.endsWith(broken)) return route.fulfill({ status: 404 });
    const response = await route.fetch({ url: local + url.pathname + url.search });
    if (url.pathname !== '/v3-connected.html') return route.fulfill({ response });
    const body = await response.text(), shipped = 'name="restomanager-tables-v2" content="desk"';
    assert.equal(body.split(shipped).length,2,'Responsable livré DESK');
    return route.fulfill({ response, body: body.replace(shipped, shipped.replace('desk"', flag + '"')) });
  });
  await page.clock.install({ time: new Date(ops05.clock) });
  await page.exposeFunction('__snapshot', () => ops05.connectedSnapshot(state, b.tenant, ++seq));
  // Salles réelles du contrat #384 : mêmes places et mêmes états que l'instantané.
  await page.exposeFunction('__rpc', async (name, args) => {
    calls.push(name); if (b.roomsDown && name === 'rm384_room_states_v1') return { data: null, error: { code: 'XX000' } }; if (b.roomsGate && name === 'rm384_room_states_v1') await b.roomsGate;
    if (name !== 'rm384_room_states_v1') return { data: null, error: { code: 'PGRST202' } };
    const rooms = ops05.connectedSnapshot(state, b.tenant, 0).rooms.map((r, i) => ({ room_id: r.id, active: r.active, state: r.active ? b.states[state.rooms[i].id] ?? 'open' : 'closed' })), seats = keep => state.tables.filter(t => t.active !== false && keep(rooms[state.rooms.findIndex(r => r.id === t.roomId)])).reduce((n, t) => n + t.capacity, 0);
    return { data: { revision: String(state.revision), capacity: { physical_seats: seats(r => r.active), open_seats: seats(r => r.state === 'open') }, rooms }, error: null };
  });
  await page.addInitScript(t => { try { localStorage.setItem('restomanager-theme', t); } catch { /* stockage refusé */ } }, theme);
  await page.goto(base + '/v3-connected.html' + query);
  await page.waitForFunction(() => window.RestoSharedDataLoaded === true && window.RestoSyncState === 'ok');
  await page.locator('#restoTourWelcome .restoTourLater').click({ timeout: 1500 }).catch(() => {});
  return { page, files, calls, state, b, push: () => page.evaluate(() => window.dispatchEvent(new Event('fixture:push'))), done: async () => { assert.deepEqual(errors, []); await context.unrouteAll({ behavior: 'ignoreErrors' }); await context.close(); } };
}
const ready = page => page.locator('.rmtv-slot .rmtv-tb').first().waitFor();
const legacy = async page => { await page.locator('#tableGrid').waitFor({ state: 'visible' }); assert.deepEqual([await page.locator('.rmtv-slot').count(), await page.locator('#kpis').isVisible(), await page.locator('#upcoming').isVisible()], [0, true, true]); };
const show = (page, id = 'tables') => page.evaluate(x => window.RestoScreens.show(x), id);

const scenarios = {
  async 'drapeau OFF'(b, o) {
    const { page, files, done } = await open(b, o, { flag: 'off' }); await legacy(page);
    assert.deepEqual(files.filter(f => f.includes('tables-v2/tables-')), ['/ui/tables-v2/tables-entry.mjs']); assert.equal(await page.evaluate(() => typeof window.RestoTablesV2), 'undefined');
    await page.locator('#tableGrid .tableCard').first().click(); await done();
  },
  async 'même service que l’ancien écran'(b, o) {
    const { page, state, push, calls, done } = await open(b, o); await ready(page);
    assert.equal(await page.locator('#tableGrid').isVisible(), false);
    const same = () => page.evaluate(() => ({ seated: RestoTablesV2.view.totals.seated, expected: window.RestoSharedReservations.filter(r => r.status === 'seated').reduce((n, r) => n + r.guests, 0), tables: RestoTablesV2.view.allCards.flatMap(c => c.numbers).length, plan: TableStore.get().tables.filter(t => t.active !== false).length }));
    let s = await same(); assert.equal(s.seated, s.expected); assert.ok(s.seated > 0); assert.equal(s.tables, s.plan);
    state.reservations.find(r => r.client === 'Installé en retard fictif').status = 'released'; state.revision++; await push();
    await page.waitForFunction(() => RestoTablesV2.view.allCards.find(c => c.numbers.includes(4)).state !== 'over'); s = await same(); assert.equal(s.seated, s.expected);
    assert.equal(await page.locator('.rmtv [data-act="run"]').count(), 0, 'lecture seule');
    await page.locator('.rmtv-open').first().click(); await page.locator('.rmtv-sheet[open]').waitFor(); await page.keyboard.press('Escape');
    assert.deepEqual([...new Set(calls)].filter(n => !/(_read|_states|status|claims|list|snapshot)/.test(n)), [], 'aucune écriture');
    await done();
  },
  async 'salles et capacité réelles'(b, o) {
    const { page, state, b: s, push, done } = await open(b, o);
    s.states.salon = 'reserve'; state.revision++; await push(); await ready(page);
    await page.waitForFunction(() => RestoTablesV2.view.capacity?.openSeats != null);
    const got = await page.evaluate(() => ({ ...RestoTablesV2.view.capacity, rooms: RestoTablesV2.view.rooms.map(r => [r.name, r.state]) }));
    assert.deepEqual([got.physicalSeats, got.openSeats, got.rooms.find(r => r[0] === 'Salon')], [86, 56, ['Salon', 'reserve']]);
    await page.locator('.rmtv').getByText('en réserve').first().waitFor();
    // Places libres : le moteur existant ou « À vérifier », jamais un nombre déduit ici.
    const free = got.freeSeats; assert.ok(free === null || (Number.isSafeInteger(free) && free <= got.openSeats)); console.log('  capacité affichée', JSON.stringify(got));
    if (free === null) assert.match(await page.locator('.rmtv-two').innerText(), /À vérifier/);
    await done();
  },
  async 'salles non attestées'(b, o) {
    // Vraie page, hors des adresses autorisées ou projection en erreur ou en retard : jamais « Libre ».
    const { page, state, b: s, push, done } = await open(b, o); await ready(page); await page.waitForFunction(() => RestoTablesV2.view.roomsUnverified === false);
    const states = () => page.evaluate(() => ({ free: RestoTablesV2.view.filters.find(f => f.key === 'free').count, states: [...new Set(RestoTablesV2.view.allCards.map(c => c.state))], seated: RestoTablesV2.view.totals.seated, html: document.querySelector('.rmtv-tables').innerText }));
    const before = await states(); assert.ok(before.free > 0);
    let free; s.roomsGate = new Promise(r => { free = r; }); state.revision++; await push(); await page.locator('[data-rooms-unverified]').waitFor();
    const late = await states(); assert.equal(late.free, 0); assert.ok(!late.states.includes('free') && !late.states.includes('later')); assert.equal(late.seated, before.seated); assert.match(late.html, /État à vérifier/); assert.doesNotMatch(late.html, /\bLibre\b/);
    s.roomsGate = null; free(); await page.waitForFunction(() => RestoTablesV2.view.roomsUnverified === false); assert.equal((await states()).free, before.free, 'retour dès que la projection est attestée');
    s.roomsDown = true; state.revision++; await push(); await page.locator('[data-rooms-unverified]').waitFor(); await page.getByRole('button', { name: 'Agir sur une table' }).click(); await legacy(page);
    await done();
  },
  async 'agir puis revenir'(b, o) {
    const { page, done } = await open(b, o); await ready(page);
    await page.clock.runFor(1200); assert.equal(await page.locator('.rmtv-slot').count(),1,'une seule vue après initialisation');
    assert.equal(await page.getByRole('button',{name:'Agir sur une table',exact:true}).count(),1,'pas de double contrôleur');
    assert.ok(await page.evaluate(() => document.querySelector('.rmtv-slot').firstElementChild.matches('.rmtv-act')), 'accès aux actions en haut');
    await page.getByRole('button', { name: 'Agir sur une table' }).click(); await legacy(page);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'roomFilter');
    await page.locator('#tableGrid .tableCard').first().click(); await page.waitForTimeout(100); await legacy(page).catch(() => {});
    assert.equal(await page.locator('.rmtv-slot').count(), 0, 'reste sur l’ancien écran');
    await show(page, 'reservations'); await show(page); await ready(page);
    await done();
  },
  async 'retour gestion mobile après synchronisation temporaire'(b, o) {
    const { page, done } = await open(b, o, { width:390, height:844 }); await ready(page);
    await page.locator('.mobileNavItem[data-nav=administration]').click();
    await page.waitForFunction(()=>window.RestoScreens.current()==='administration');
    await page.locator('#navBackBtn').click();
    await page.waitForFunction(()=>window.RestoScreens.current()==='tables'); await ready(page);
    await page.locator('.mobileNavItem[data-nav=administration]').click();
    await page.waitForFunction(()=>window.RestoScreens.current()==='administration');
    await page.evaluate(()=>{window.RestoSharedDataLoaded=false;});
    await page.locator('#navBackBtn').click();
    await page.waitForFunction(()=>window.RestoScreens.current()==='tables' && RestoTablesV2.reason==='sync');
    assert.equal(await page.locator('.rmtv-slot').count(),0,'pas de présentation V2 sans preuve de synchronisation');
    await page.evaluate(()=>{window.RestoSharedDataLoaded=true;});
    await page.clock.runFor(1500);
    assert.equal(await page.locator('.rmtv-slot').count(),1,'restaurer V2 après retour même sans nouvel événement');
    assert.equal(await page.locator('#tableGrid').isVisible(),false);
    await done();
  },
  async 'compte et établissement'(b, o) {
    const { page, b: s, push, done } = await open(b, o); await ready(page); await page.locator('.rmtv-open').first().click();
    // Instantané d'un autre établissement arrivé en retard : jamais affiché.
    s.tenant = 'fixture-ops-b'; await push(); await page.waitForTimeout(700);
    const seen = await page.evaluate(() => ({ venue: window.RestoExpressSnapshotRestaurantId, status: document.querySelector('.rmtv')?.dataset.status ?? null, context: window.RestoNotificationContext?.restaurantId ?? null }));
    assert.ok(seen.venue === seen.context || seen.status !== 'ready', JSON.stringify(seen));
    s.tenant = 'fixture-ops-a'; await push(); await page.waitForTimeout(100);
    // Compte retiré : écran, fiche et clients disparaissent.
    const kept = await page.evaluate(() => { const was = window.RestoNotificationContext; window.RestoNotificationContext = null; window.dispatchEvent(new Event('restomanager:notification-context')); window.__was = was; return document.querySelectorAll('.rmtv-slot, .rmtv, .rmtv-sheet').length; });
    assert.equal(kept, 0); assert.equal(await page.evaluate(() => RestoTablesV2.mounted), false);
    // Sans événement non plus.
    await page.evaluate(() => { window.RestoNotificationContext = window.__was; window.dispatchEvent(new Event('restomanager:notification-context')); }); await ready(page);
    await page.evaluate(() => { window.RestoNotificationContext = { ...window.__was, userId: 'autre', restaurantId: 'fixture-ops-b' }; }); await page.clock.runFor(1100); assert.equal(await page.locator('.rmtv-slot').count(), 0);
    // Réception : jamais.
    await page.evaluate(() => { window.RestoNotificationContext = { ...window.__was, role: 'reception' }; window.dispatchEvent(new Event('restomanager:notification-context')); }); assert.equal(await page.locator('.rmtv-slot').count(), 0);
    await done();
  },
  async 'connexion perdue et guide'(b, o) {
    const { page, push, done } = await open(b, o); await ready(page);
    await page.context().setOffline(true); await page.getByText('Données à vérifier, consultation seule').waitFor(); await page.context().setOffline(false); await push(); await page.getByText('Données à vérifier, consultation seule').waitFor({ state: 'detached' });
    await page.evaluate(() => { window.__real = window.RestoTutorial.isReading; window.RestoTutorial.isReading = () => true; }); await page.clock.runFor(600); await legacy(page);
    await page.evaluate(() => { window.RestoTutorial.isReading = window.__real; }); await page.clock.runFor(1100); await ready(page);
    await done();
  },
  async 'repli par adresse'(b, o) { const { page, files, done } = await open(b, o, { query: '?tables=historique' }); await legacy(page); assert.equal(files.filter(f => f.includes('tables-v2/tables-')).length, 1); await done(); },
};
for (const broken of ['tables-connect.mjs', 'tables-view.mjs', 'tables-v2.css']) scenarios['fichier illisible ' + broken] = async (b, o) => { const { page, done } = await open(b, o, { broken }); await page.waitForTimeout(500); await legacy(page); await done(); };
for (const [name, width, height] of [['telephone', 390, 844], ['telephone-paysage', 844, 390], ['tablette', 820, 1180], ['pc', 1440, 900]]) for (const theme of ['light', 'dark']) scenarios[`format ${name} ${theme}`] = async (b, o) => {
  const { page, done } = await open(b, o, { width, height, theme, motion: theme === 'dark' ? 'no-preference' : 'reduce' }); await ready(page); await page.clock.runFor(1500);
  const bad = await page.evaluate(() => ({ overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth), small: [...document.querySelectorAll('.rmtv-slot button:not(.rmtv-open)')].filter(e => e.getClientRects().length && e.getBoundingClientRect().height < 43.5).map(e => e.outerHTML.slice(0, 90)) }));
  assert.deepEqual(bad, { overflow: 0, small: [] });
  if (out) { fs.mkdirSync(out, { recursive: true }); await page.locator('.rmtv-slot').evaluate(e => { e.scrollIntoView({ block: 'start', behavior: 'instant' }); scrollBy({ top: -90, behavior: 'instant' }); }); await page.clock.runFor(800); await page.screenshot({ path: path.join(out, `connect-${name}-${theme}.png`) }); }
  await page.locator('.rmtv [data-act="full"]').click(); await page.locator('[data-act="full"][aria-pressed="true"]').waitFor(); await page.locator('.rmtv [data-act="full"]').click(); await page.locator('[data-act="full"][aria-pressed="false"]').waitFor();
  await done();
};

(async () => {
  let browser;
  try {
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = ORIGIN; local = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ headless: true, args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
    const jobs = Object.entries(scenarios).filter(([n]) => n.includes(only)), total = jobs.length; let passed = 0;
    const worker = async () => { for (let job; (job = jobs.shift());) { try { await job[1](browser, base); passed++; console.log('PASS ' + job[0]); } catch (error) { process.exitCode = 1; console.error('FAIL ' + job[0], error); } } };
    await Promise.all([worker(), worker(), worker(), worker()]);
    console.log(`rm-tables-v2-connect browser: ${passed}/${total} passed`); if (!total) process.exitCode = 1;
  } catch (error) { console.error(error); process.exitCode = 1; } finally { await browser?.close(); server.close(); }
})();
