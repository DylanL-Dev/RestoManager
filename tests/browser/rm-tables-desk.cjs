'use strict';
// LF414 — écran Tables complet du Responsable, dans la vraie page v3-connected.html.
// La balise vaut « desk » et le script de raccord est ajouté à la volée : le raccord livré n'est pas appliqué au dépôt.
// Service fictif partagé (fixtures/rm-desk-service.cjs) : plusieurs postes voient les mêmes tables. Aucun réseau.
// Lancer : node tests/browser/rm-tables-desk.cjs [filtre]   (captures si BROWSER_ARTIFACTS est défini)
const assert = require('node:assert/strict'), http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const { chromium } = require('playwright');
const { deskService, ops05 } = require('./fixtures/rm-desk-service.cjs');
const root = path.resolve(__dirname, '../..'), out = process.env.BROWSER_ARTIFACTS, only = process.argv[2] ?? '';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2' };
const bridge = `
import {readEscortClaimsProjection} from './service-sync.js';
export async function requireStaff(){return {user:{id:'fixture-user'},profile:{role:'fb_admin',active:true,display_name:'Équipe fictive',restaurant_id:'fixture-ops-a'}}}
export async function loadSharedService(){const s=await window.__snapshot();if(s.capabilities.escort_hold!==undefined)s.escortClaims=await readEscortClaimsProjection(supabase,{revision:s.revision,capabilities:s.capabilities},s.reservations);return s}
export async function subscribeSharedService(onSnapshot,onError,onConnection){const apply=async()=>onSnapshot(await loadSharedService());window.addEventListener('fixture:push',apply);window.addEventListener('online',apply);onConnection(true);await apply();return ()=>{}}
function query(table){const q={then:(yes,no)=>(table==='live_floor_service_ranks'?window.__ranks():Promise.resolve({data:[],error:null})).then(yes,no)};for(const name of ['select','eq','order','limit','range','in','is','single','maybeSingle','gte','lte'])q[name]=()=>q;return q}
export const supabase={from:query,rpc:(name,args)=>window.__rpc(name,args??{}),auth:{getUser:async()=>({data:{user:{id:'fixture-user'}}}),getSession:async()=>({data:{session:{user:{id:'fixture-user'}}}}),signOut:async()=>({error:null})},removeChannel:async()=>{},channel:()=>({on(){return this},subscribe(){return this}})};`;
const ORIGIN = 'https://dev.livefloor.fr'; let local = '';
const server = http.createServer((req, res) => {
  const file = decodeURIComponent(new URL(req.url, 'http://x').pathname).slice(1);
  if (file.split('/').some(part => part.startsWith('.'))) return res.writeHead(404).end();
  if (file === 'supabase-service-bridge.js') return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(bridge);
  fs.readFile(path.join(root, file), (error, data) => (error ? res.writeHead(404).end() : res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' }).end(data)));
});
const SHIPPED = 'name="restomanager-tables-v2" content="desk"', TAG = '<script type="module" src="ui/tables-v2/desk-entry.mjs?v=lf414desk5-lf454fs1"></script>';

async function open(browser, V, { width = 1440, height = 900, theme = 'light', flag = 'desk', broken = null, query = '', motion = 'reduce', text = 1, wide = false, timeout = 9000 } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 1200, serviceWorkers: 'block', colorScheme: theme, reducedMotion: motion, timezoneId: 'Europe/Paris' });
  const page = await context.newPage(), errors = [], files = [];
  page.setDefaultTimeout(timeout); page.on('pageerror', e => errors.push(e.message));
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) return route.abort();
    files.push(url.pathname);
    if (broken && url.pathname.endsWith(broken)) return route.fulfill({ status: 404 });
    const response = await route.fetch({ url: local + url.pathname + url.search });
    if (url.pathname !== '/v3-connected.html') return route.fulfill({ response });
    const body = await response.text(); assert.equal(body.split(SHIPPED).length, 2); assert.equal(body.split(TAG).length, 2,'desk entry wired once');
    return route.fulfill({ response, body: body.replace(SHIPPED, SHIPPED.replace('"desk"', `"${flag}"`)) });
  });
  await page.exposeFunction('__snapshot', () => V.snapshot()); await page.exposeFunction('__rpc', V.rpc);
  await page.exposeFunction('__ranks', async () => { V.rankReads = (V.rankReads ?? 0) + 1; return V.ranks === 'error' ? { data: null, error: { code: '42501' } } : { data: V.ranks, error: null }; });
  // Date décalée, temps réel conservé : l'horloge simulée de Playwright ferait reculer performance.now(), base des prises en charge.
  await page.addInitScript(({ theme, text, clock, wide }) => {
    const Real = Date; let shift = clock - Real.now(); window.__later = ms => { shift += ms; };
    window.Date = class extends Real { constructor(...a) { super(...(a.length ? a : [Real.now() + shift])); } static now() { return Real.now() + shift; } };
    try { localStorage.setItem('restomanager_v3_theme', theme); } catch { /* stockage refusé */ }
    if (wide) document.addEventListener('DOMContentLoaded', () => document.head.append(Object.assign(document.createElement('style'), { textContent: '.rmdk, .rmdk *{font-family:"DejaVu Sans",Verdana,sans-serif!important}' }))); // Inter absente : police de repli plus large
    if (text !== 1) document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = text * 100 + '%'; });
  }, { theme, text, clock: ops05.clock, wide });
  V.pages.add(page); page.on('close', () => V.pages.delete(page));
  await page.goto(ORIGIN + '/v3-connected.html' + query);
  await page.waitForFunction(() => window.RestoSharedDataLoaded === true && window.RestoSyncState === 'ok' && !!window.RestoPlacement);
  await page.evaluate(() => document.querySelector('#restoTourWelcome .restoTourLater')?.click());
  return { page, files, errors, done: async () => { assert.deepEqual(errors, []); V.pages.delete(page); await context.unrouteAll({ behavior: 'ignoreErrors' }); await context.close(); } };
}
const desk = page => page.locator('.rmdk'), sheet = page => page.locator('.rmdk-sheet[open]');
const ready = page => page.locator('.rmdk .rmtv-tb').first().waitFor();
const legacy = async page => { await page.locator('#kpis').waitFor({ state: 'visible' }); assert.equal(await desk(page).isVisible().catch(() => false), false); assert.equal(await page.locator('.top').isVisible(), true); };
const all = page => page.locator('.rmdk [data-key="room-all"]').click();
const card = (page, n) => page.locator('.rmdk .rmtv-tb').filter({ has: page.locator('h3', { hasText: new RegExp(`^(Table )?${n}$`) }) });
const stateOf = (page, n) => page.evaluate(x => RestoTablesDesk.view.allCards.find(c => c.numbers.includes(x))?.state, n);
const until = (page, n, state) => page.waitForFunction(([x, s]) => RestoTablesDesk.view.allCards.find(c => c.numbers.includes(x))?.state === s, [n, state]);
const act = (page, name) => sheet(page).getByRole('button', { name, exact: typeof name === 'string' });
const toast = (page, text) => page.locator('.rmdk-toast').getByText(text).waitFor();
const show = (page, id) => page.evaluate(x => window.RestoScreens.show(x), id);

const scenarios = {
  async 'plein cadre animations normales'(b) {
    for (const [width,height] of [[1280,900],[390,844],[834,1112]]) {
      const V=deskService(),{page,done}=await open(b,V,{width,height,motion:'no-preference',timeout:30000});
      await page.waitForFunction(cls=>!!document.querySelector('.'+cls),'rmdk');
      await page.waitForTimeout(500); // la transition historique est finie (230 ms)
      const size=await page.locator('.rmdk').evaluate(el=>{const r=el.getBoundingClientRect();return {width:Math.round(r.width),height:Math.round(r.height),x:Math.round(r.x),y:Math.round(r.y)}});
      assert.deepEqual(size,{width,height,x:0,y:0},'écran plein cadre avec animations normales '+width+'×'+height);
      await page.locator('.rmdk').waitFor({state:'visible'});
      await page.locator('.rmdk [data-act="menu"]').click();
      await page.locator('.rmdk-menu [data-act="arrival-settings"]').click();
      await page.locator('#rushArrivalPercent').waitFor({state:'visible'});
      await page.locator('#navBackBtn').click(); await ready(page);
      const restored=await page.locator('.rmdk').boundingBox();assert.deepEqual(restored,{x:0,y:0,width,height});
      assert.deepEqual(V.writes(),[]); await done();
    }
  },
  async 'un seul écran selon la balise'(b) {
    for (const [flag, query, old, desked] of [['off', '', 0, 0], ['on', '', 1, 0], ['desk', '', 0, 1], ['desk', '?tables=historique', 0, 0]]) {
      const V = deskService(), { page, files, done } = await open(b, V, { flag, query });
      if (desked) await ready(page); else if (old) await page.locator('.rmtv-slot .rmtv-tb').first().waitFor(); else await legacy(page);
      const loaded = name => Number(files.includes('/ui/tables-v2/' + name));
      assert.deepEqual([loaded('tables-connect.mjs'), loaded('desk-connect.mjs')], [old, desked], flag + query); assert.deepEqual(V.writes(), []); await done();
    }
  },
  async 'navigation persistante après défilement'(b) {
    for(const [width,height] of [[390,844],[834,1112],[844,390]]){
      const V=deskService(),{page,done}=await open(b,V,{width,height});await ready(page);
      await page.locator('.rmdk-scroll').evaluate(e=>e.scrollTop=e.scrollHeight);
      const rush=page.locator('.rmdk-modes:visible [data-act="rush"]');
      const reachable=await rush.evaluate(e=>{const r=e.getBoundingClientRect();const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return r.top>=0&&r.bottom<=innerHeight&&e.contains(hit)});
      assert.equal(reachable,true,'navigation always physically accessible '+width+'×'+height);
      await rush.click();await page.locator('#rmExpress').waitFor({state:'visible'});await done();
    }
  },
  async 'maquette : bandeau, navigation et retour'(b) {
    const V = deskService(), { page, done } = await open(b, V); await ready(page);
    assert.equal(await page.locator('.top').isVisible(), false); assert.equal(await page.locator('.sidebar').isVisible(), false);
    assert.deepEqual(await page.locator('.rmdk-modes:visible button').allInnerTexts(), ['Tables', 'Live Floor', 'Coup de feu']);
    assert.deepEqual((await page.locator('.rmdk-side button > span:visible').allInnerTexts()).map(t => t.trim()), ['Tables', 'Réservations', 'Ajouter un client', 'Passages', 'Gestion']);
    await page.locator('.rmdk-modes:visible [data-act="rush"]').click(); await page.locator('#rmExpress').waitFor(); assert.equal(await desk(page).isVisible(), false);
    await page.locator('.rmdk-pagemodes [data-mode="tables"]').click(); await ready(page); assert.equal(await page.evaluate(() => document.activeElement.dataset.key), 'm-rush');
    await page.locator('.rmdk-modes:visible [data-act="floor"]').click(); await page.waitForFunction(() => RestoScreens.current() === 'live-floor'); assert.equal(await desk(page).isVisible(), false);
    await show(page, 'tables'); await ready(page);
    await page.locator('.rmdk [data-act="bell"]').click(); await page.locator('#serviceReminderPanel[open]').waitFor(); await page.locator('.rmdk [data-act="bell"][aria-expanded="true"]').waitFor(); await page.keyboard.press('Escape'); await page.locator('#serviceReminderPanel[open]').waitFor({ state: 'detached' }); await page.waitForFunction(()=>document.activeElement?.dataset.act==='bell');
    await page.locator('.rmdk-tools [data-act="help"]').click(); await page.locator('dialog[open]').first().waitFor(); await page.keyboard.press('Escape');
    await page.locator('.rmdk [data-act="menu"]').click(); const was = await page.evaluate(() => document.documentElement.dataset.theme); await page.locator('.rmdk-menu [data-act="theme"]').click(); assert.notEqual(await page.evaluate(() => document.documentElement.dataset.theme), was);
    await page.keyboard.press('Escape'); assert.equal(await page.locator('.rmdk-menu').isVisible(), false);
    await page.locator('.rmdk-logo').waitFor(); assert.equal(await page.locator('.rmdk-logo').getAttribute('aria-label'),'LiveFloor'); assert.equal(await page.locator('.rmdk-logo').getAttribute('href'),'v3-connected.html#tables');
    await page.locator('.rmdk [data-act="menu"]').click(); await page.locator('.rmdk-menu [data-act="arrival-settings"]').click(); await page.locator('#rushArrivalPercent').waitFor({state:'visible'}); await show(page,'tables'); await ready(page);
    for (const id of ['reservations', 'reservationForm', 'passages']) { await page.locator(`.rmdk-side [data-v="${id}"]`).click(); await page.waitForFunction(x => RestoScreens.current() === x, id); assert.equal(await page.locator('.top').isVisible(), true); await page.locator('.sidebar a[href="#tables"]').click(); await ready(page); }
    assert.deepEqual(V.writes(), []); await done();
  },
  async 'Gestion puis Retour, rechargement, synchronisation en cours'(b) {
    const V = deskService(), { page, done } = await open(b, V, { height: 520 }); await ready(page); await all(page); await page.locator('.rmdk [data-key="f-expected"]').click(); await page.locator('.rmdk [data-key="f-expected"][aria-pressed="true"]').waitFor(); await page.locator('.rmdk [data-key="f-all"]').click();
    await page.locator('.rmdk-scroll').evaluate(e => { e.scrollTop = 120; }); await page.waitForTimeout(80);
    const place = () => page.evaluate(() => [RestoTablesDesk.view.roomId, document.querySelector('.rmdk-scroll').scrollTop]);
    for (const back of [() => page.locator('#navBackBtn').click(), () => page.goBack()]) {
      const before = await place(); assert.ok(before[1] > 0);
      await page.locator('.rmdk-side [data-v="administration"]').click(); await page.waitForFunction(() => RestoScreens.current() === 'administration');
      // Régression du 30/12 : au retour, la synchronisation peut être en cours. L'ancien tableau de bord ne doit pas réapparaître.
      await page.evaluate(() => { window.RestoSyncState = 'pending'; window.dispatchEvent(new Event('restomanager:connection-state')); });
      await back(); await page.waitForFunction(() => RestoScreens.current() === 'tables');
      assert.deepEqual([await desk(page).isVisible(), await page.locator('#kpis').isVisible()], [true, false]); assert.deepEqual(await place(), before); assert.equal(await page.locator('.rmdk [data-act="guest"].rmtv-btn').count(), 0, 'aucune action sans synchronisation');
      await page.evaluate(() => { window.RestoSyncState = 'ok'; }); await V.push(); await page.locator('.rmdk .rmtv-tb [data-act="guest"]').first().waitFor();
    }
    await page.reload(); await page.waitForFunction(() => window.RestoSharedDataLoaded === true); await ready(page); assert.equal(await page.locator('#kpis').isVisible(), false); await done();
  },
  async 'installer : une écriture, vue par l’autre poste'(b) {
    const V = deskService(), one = await open(b, V), two = await open(b, V, { width: 820, height: 1180 }), p = one.page; await ready(p); await ready(two.page);
    let free; V.gate = new Promise(r => { free = r; });
    await card(p, 1).getByRole('button', { name: 'Installer' }).click(); await act(p, 'Installer à la table 1').click();
    await p.waitForTimeout(150); assert.equal(await stateOf(p, 1), 'soon', 'rien n’est annoncé avant la réponse du service'); assert.equal(await act(p, 'Installer à la table 1').isDisabled(), true);
    V.gate = null; free(); await toast(p, 'Prioritaire fictif installé : table 1.'); await until(p, 1, 'seated'); await until(two.page, 1, 'seated');
    assert.deepEqual(V.writes(), ['express_placement_v3']); assert.equal(V.row('Prioritaire fictif').status, 'seated'); await one.done(); await two.done();
  },
  async 'choisir une autre table et annoncer un échange'(b) {
    const V = deskService(), { page: p, done } = await open(b, V); await ready(p);
    await card(p, 1).getByRole('button', { name: 'Installer' }).click(); await act(p, /^Table 2/).click(); await sheet(p).getByText('Une autre réservation change de table').waitFor(); assert.match(await sheet(p).innerText(), /T2 premier fictif passera de Table 2 à Table 1/);
    await act(p, /^Table 8/).click(); assert.doesNotMatch(await sheet(p).innerText(), /change de table/); await act(p, 'Installer à la table 8').click(); await until(p, 8, 'seated');
    assert.deepEqual(V.row('Prioritaire fictif').tables, [8]); assert.deepEqual(V.row('T2 premier fictif').tables, [2]); await done();
  },
  async 'client accompagné ailleurs'(b) {
    const V = deskService(); V.claims.add(V.row('Prioritaire fictif').id); const { page: p, done } = await open(b, V); await ready(p);
    await card(p, 1).getByText('Un autre poste accompagne').waitFor(); assert.equal(await card(p, 1).locator('.rmtv-btn').count(), 0);
    await card(p, 1).locator('.rmtv-open').click(); await sheet(p).getByText('L’installation est réservée à la personne qui accompagne ce client.').waitFor(); assert.equal(await sheet(p).getByRole('button', { name: /^Installer/ }).count(), 0); await p.keyboard.press('Escape');
    // Prise en charge arrivée entre l'ouverture de la fiche et la confirmation : refus, rien d'écrit.
    await card(p, 3).getByRole('button', { name: 'Installer' }).click(); V.claims.add(V.row('Permutation fictive').id); await act(p, 'Installer à la table 3').click();
    await sheet(p).getByText(/accompagne/).first().waitFor(); assert.equal(V.row('Permutation fictive').status, 'reserved'); await done();
  },
  async 'départ : jamais sans confirmation, annulable'(b) {
    const V = deskService(), one = await open(b, V), two = await open(b, V), p = one.page; await ready(p); await ready(two.page);
    await p.evaluate(() => window.__later(3 * 60_000)); await V.push(); await card(p, 4).getByText('Fin dépassée de 23 min').waitFor(); assert.equal(await stateOf(p, 4), 'over', 'une table dépassée reste occupée'); assert.deepEqual(V.writes(), []);
    await card(p, 4).getByRole('button', { name: 'Vérifier le départ' }).click(); await act(p, 'Encore à table').click(); assert.deepEqual(V.writes(), []);
    await card(p, 4).getByRole('button', { name: 'Vérifier le départ' }).click(); await act(p, 'Les clients sont partis').click(); assert.deepEqual(V.writes(), [], 'premier geste : question seulement'); await act(p, 'Ne pas libérer').click(); assert.deepEqual(V.writes(), []);
    await act(p, 'Les clients sont partis').click(); await act(p, 'Oui, libérer la table 4').click(); await toast(p, 'Table 4 libérée.'); await until(p, 4, 'later'); await until(two.page, 4, 'later');
    await p.locator('.rmdk-toast [data-act="undo"]').click(); await until(p, 4, 'over'); await until(two.page, 4, 'over'); assert.deepEqual(V.writes(), ['quick_release_v1', 'quick_release_v1']); await one.done(); await two.done();
  },
  async 'départ déjà traité ailleurs'(b) {
    const V = deskService(), { page: p, done } = await open(b, V); await ready(p);
    await card(p, 4).getByRole('button', { name: 'Vérifier le départ' }).click(); await act(p, 'Les clients sont partis').click();
    const r = V.row('Installé en retard fictif'); V.versions.set(r.id, '00000000-0000-4000-8000-000000009999'); V.state.revision++; await V.push(); await p.waitForFunction(() => window.RestoSharedReservations.some(x => x.editVersion.endsWith('9999')));
    await act(p, 'Oui, libérer la table 4').click(); await sheet(p).getByText('Le service a changé.').waitFor(); assert.equal(r.status, 'seated'); assert.deepEqual(V.writes(), []);
    r.status = 'released'; V.state.revision++; await V.push(); await toast(p, 'La situation a changé sur un autre poste.'); assert.equal(await sheet(p).count(), 0); await done();
  },
  async 'changer de table'(b) {
    const V = deskService(), { page: p, done } = await open(b, V); await ready(p);
    await card(p, 5).locator('.rmtv-open').click(); assert.equal(await sheet(p).getByText(/[Pp]rolong/).count(), 0, 'pas de prolongation sans commande serveur');
    await act(p, 'Changer de table').click(); const target = sheet(p).locator('.rmdk-pick > button').first(), n = Number((await target.innerText()).match(/\d+/)[0]); await target.click(); assert.deepEqual(V.writes(), []);
    await act(p, `Déplacer de table 5 vers table ${n}`).click(); await toast(p, new RegExp(`déplacé : table ${n}\\.`)); await all(p); await until(p, n, 'seated'); assert.notEqual(await stateOf(p, 5), 'seated'); assert.deepEqual(V.writes(), ['express_edit_installed_v1']); await done();
  },
  async 'passage : couverts, table, chambre déjà utilisée'(b) {
    const V = deskService(), { page: p, done } = await open(b, V); await ready(p); await all(p);
    const n = await p.evaluate(() => RestoTablesDesk.view.allCards.find(c => c.state === 'free' && c.numbers.length === 1).numbers[0]);
    await card(p, n).getByRole('button', { name: 'Passage' }).click(); await act(p, '3').click(); await act(p, 'Hôtel').click(); await sheet(p).locator('[name="room"]').fill('503'); await sheet(p).locator('[name="name"]').fill('Passage exemple');
    await act(p, new RegExp(`^Table ${n}\\b`)).click(); await act(p, `Installer 3 pers. à la table ${n}`).click(); await sheet(p).getByText('Chambre déjà utilisée').waitFor(); assert.equal(await stateOf(p, n), 'free');
    await act(p, 'Oui, occupant distinct').click(); await toast(p, `Passage installé : table ${n}.`); await until(p, n, 'seated'); const r = V.row('Passage exemple'); assert.deepEqual([r.guests, r.tables, r.hotelRoom], [3, [n], '503']); await done();
  },
  async 'réponse perdue : jamais deux installations'(b) {
    const V = deskService(), { page: p, done } = await open(b, V); await ready(p);
    V.lose = 'after'; await card(p, 1).getByRole('button', { name: 'Installer' }).click(); await act(p, 'Installer à la table 1').click(); await until(p, 1, 'seated'); assert.deepEqual(V.writes(), ['express_placement_v3']);
    V.lose = 'before'; if (await sheet(p).count()) await p.keyboard.press('Escape'); await card(p, 3).getByRole('button', { name: 'Installer' }).click(); await act(p, 'Installer à la table 3').click(); await sheet(p).locator('.rmdk-error').waitFor(); assert.equal(await stateOf(p, 3), 'soon'); assert.equal(V.row('Permutation fictive').status, 'reserved'); await done();
  },
  async 'absence confirmée'(b) {
    const V = deskService(), { page: p, done } = await open(b, V); await ready(p); await all(p);
    await card(p, 13).getByRole('button', { name: 'Vérifier' }).click(); await act(p, 'Marquer absent').click(); assert.deepEqual(V.writes(), []); await act(p, 'Oui, marquer absent').click(); await toast(p, 'Retard fictif marqué absent.');
    await p.waitForFunction(() => RestoTablesDesk.view.allCards.find(c => c.numbers.includes(13)).guest?.name !== 'Retard fictif'); assert.equal(V.row('Retard fictif').status, 'no_show'); await done();
  },
  async 'salles en réserve, fermées ou non attestées'(b) {
    const V = deskService(); V.states.salon = 'reserve'; const { page: p, done } = await open(b, V); await ready(p); await p.waitForFunction(() => RestoTablesDesk.view.capacity?.openSeats === 56);
    const text = await p.locator('.rmdk [data-guide="capacite"]').innerText(); assert.match(text, /Capacité ouverte : 56 places/); assert.match(text, /Salon\s+En réserve, non comptée/); assert.match(text, /Total de l’établissement\s+86/);
    await all(p); assert.equal(await stateOf(p, 10), 'reserve'); assert.equal(await card(p, 10).locator('.rmtv-btn').count(), 0);
    await card(p, 1).getByRole('button', { name: 'Installer' }).click(); const more = sheet(p).locator('[data-act="more"]'); if (await more.count()) await more.click(); assert.doesNotMatch(await sheet(p).locator('.rmdk-pick').innerText(), /Salon/); await p.keyboard.press('Escape');
    V.roomsDown = true; V.state.revision++; await V.push(); await p.locator('.rmdk [data-rooms-unverified]').waitFor(); assert.equal(await p.evaluate(() => RestoTablesDesk.view.filters.find(f => f.key === 'free').count), 0); assert.match(await p.locator('.rmdk [data-guide="capacite"]').innerText(), /à vérifier/i);
    assert.equal(await p.locator('.rmdk .rmtv-tb').getByRole('button', { name: 'Passage', exact: true }).count(), 0); await done();
  },
  async 'rangs attribués, absents ou illisibles'(b) {
    for (const [ranks, seen] of [[null, 0], ['error', 0], [{ revision: 1, sections: [{ id: 'r1', name: 'Rang A', color: '#e8b86d', tables: ['00000000-0000-4000-8000-000000000101'] }, { id: 'r2', name: 'Terrasse', color: 'url(x)', tables: ['00000000-0000-4000-8000-000000000102'] }] }, 2]]) {
      const V = deskService(); V.ranks = ranks; const { page: p, done } = await open(b, V); await ready(p); await p.waitForTimeout(150);
      assert.equal(await p.locator('.rmdk-rank').count(), seen); if (seen) { await card(p, 1).getByText('Rang A').waitFor(); await card(p, 2).getByText('Rang Terrasse').waitFor(); assert.equal(await card(p, 2).locator('.rmdk-rank i').getAttribute('style'), null); }
      await card(p, 1).getByRole('button', { name: 'Installer' }).click(); await act(p, 'Installer à la table 1').click(); await until(p, 1, 'seated'); assert.ok(V.rankReads <= 2); await done(); // le rang n'enlève rien au Responsable
    }
  },
  async 'allergie affichée et échappée'(b) {
    const { encodeBookingDetails } = await import('data:text/javascript,' + encodeURIComponent(fs.readFileSync(path.join(root, 'reservation-details.js'), 'utf8'))), V = deskService(); const r = V.row('Prioritaire fictif'); r.notes = encodeBookingDetails({ type: 'hotel', notes: '', allergies: 'Noix <img src=x onerror=alert(1)>' }); r.client = '<b>Client</b>';
    const { page: p, done } = await open(b, V); await ready(p); await card(p, 1).getByText('Noix <img').waitFor(); await card(p, 1).locator('.rmtv-open').click(); assert.match(await sheet(p).innerText(), /Noix <img/); assert.equal(await p.locator('.rmdk img[src="x"], .rmdk .rmtv-open b').count(), 0); await done();
  },
  async 'hors ligne puis retour'(b) {
    const V = deskService(), { page: p, done } = await open(b, V); await ready(p); await card(p, 1).getByRole('button', { name: 'Installer' }).click();
    await p.context().setOffline(true); await p.locator('.rmdk').getByText('Hors ligne, consultation seule').waitFor(); assert.equal(await sheet(p).getByRole('button', { name: /^Installer/ }).count(), 0); await p.keyboard.press('Escape'); assert.equal(await p.locator('.rmdk .rmtv-tb .rmtv-btn').count(), 0);
    await p.context().setOffline(false); await V.push(); await card(p, 1).getByRole('button', { name: 'Installer' }).waitFor(); assert.deepEqual(V.writes(), []); await done();
  },
  async 'compte retiré, autre rôle, guide'(b) {
    const V = deskService(), { page: p, done } = await open(b, V); await ready(p); await card(p, 1).locator('.rmtv-open').click();
    await p.evaluate(() => { window.__was = window.RestoNotificationContext; window.RestoNotificationContext = null; window.dispatchEvent(new Event('restomanager:notification-context')); }); assert.equal(await p.locator('.rmdk, .rmdk-sheet').count(), 0); assert.equal(await p.locator('.top').isVisible(), true);
    await p.evaluate(() => { window.RestoNotificationContext = { ...window.__was, role: 'reception' }; window.dispatchEvent(new Event('restomanager:notification-context')); }); assert.equal(await p.locator('.rmdk').count(), 0);
    await p.evaluate(() => { window.RestoNotificationContext = window.__was; window.dispatchEvent(new Event('restomanager:notification-context')); }); await ready(p);
    await p.evaluate(() => { window.RestoNotificationContext = { ...window.__was, userId: 'autre', restaurantId: 'fixture-ops-b' }; }); await p.waitForTimeout(1100); assert.equal(await p.locator('.rmdk .rmtv-tb').count(), 0, 'sans événement non plus');
    await p.evaluate(() => { window.RestoNotificationContext = window.__was; window.dispatchEvent(new Event('restomanager:notification-context')); }); await ready(p);
    await p.evaluate(() => { window.__real = window.RestoTutorial.isReading; window.RestoTutorial.isReading = () => true; }); await p.waitForTimeout(1100); await legacy(p); await p.evaluate(() => { window.RestoTutorial.isReading = window.__real; }); await p.waitForTimeout(1100); await ready(p); await done();
  },
  async 'repli choisi et retour'(b) {
    const V = deskService(), { page: p, done } = await open(b, V); await ready(p); await p.locator('.rmdk [data-act="menu"]').click(); await p.locator('.rmdk-menu [data-act="legacy"]').click(); await legacy(p); await V.push(); await legacy(p);
    await p.getByRole('button', { name: 'Revenir au nouvel écran Tables' }).click(); await ready(p); await p.locator('.rmdk [data-act="menu"]').click(); await p.locator('.rmdk-menu [data-act="legacy"]').click(); await legacy(p); await show(p, 'reservations'); await show(p, 'tables'); await ready(p); await done();
  },
  async 'aucun rafraîchissement artificiel'(b) {
    const V = deskService(), { page: p, done } = await open(b, V); await ready(p); await p.waitForTimeout(300);
    await p.evaluate(() => { window.__m = 0; new MutationObserver(l => { window.__m += l.filter(m => !m.target.closest?.('[data-r="clock"]')).length; }).observe(document.querySelector('.rmdk-main'), { childList: true, subtree: true, attributes: true, characterData: true }); });
    await V.push(); await V.push(); await p.waitForTimeout(3500); assert.equal(await p.evaluate(() => window.__m), 0, 'même service : aucun nœud réécrit'); assert.deepEqual(V.writes(), []); await done();
  },
  async 'clavier et recherche'(b) {
    const V = deskService(), { page: p, done } = await open(b, V); await ready(p);
    await card(p, 1).locator('.rmtv-open').focus(); await p.keyboard.press('Enter'); await sheet(p).waitFor(); assert.equal(await p.evaluate(() => document.activeElement.dataset.key), 'close'); await V.push(); await p.waitForTimeout(100); assert.equal(await p.evaluate(() => document.activeElement.dataset.key), 'close');
    for (let i = 0; i < 25; i++) { await p.keyboard.press('Tab'); assert.ok(await p.evaluate(() => document.activeElement === document.body || !!document.activeElement.closest('.rmdk-sheet'))); }
    await p.keyboard.press('Escape'); assert.equal(await p.evaluate(() => document.activeElement.dataset.key), 'open-t1');
    await p.locator('.rmdk-find input').fill('503'); await p.waitForFunction(() => RestoTablesDesk.view.cards.length === 1); assert.equal(await p.locator('.rmdk .rmtv-tb h3').innerText(), 'Table 3'); await p.locator('.rmdk-find input').fill('zzz'); await p.locator('.rmdk').getByText('Aucun client ni aucune table trouvés').waitFor(); await p.locator('.rmdk [data-act="reset"]').click(); assert.equal(await p.locator('.rmdk-find input').inputValue(), ''); await done();
  },
};
for (const broken of ['desk-connect.mjs', 'desk-view.mjs', 'desk-actions.mjs', 'desk.css', 'tables-model.mjs']) scenarios['fichier illisible ' + broken] = async b => { const V = deskService(), { page, done } = await open(b, V, { broken }); await page.waitForTimeout(500); await legacy(page); await done(); };
const SIZES = [[360, 740], [390, 844], [430, 932], [768, 1024], [820, 1180], [1024, 768], [1180, 820], [1280, 800], [1440, 900], [1920, 1080], [844, 390]];
for (const theme of ['light', 'dark']) scenarios['formats ' + theme] = async b => {
  const V = deskService(); V.claims.add(V.row('Permutation fictive').id); V.ranks = { revision: 1, sections: [{ id: 'r', name: 'Rang A', color: '#e8b86d', tables: ['00000000-0000-4000-8000-000000000101'] }] };
  for (const [text, wide] of [[1, false], [1.25, false], [1.25, true]]) {
    const { page: p, done } = await open(b, V, { theme, text, wide }); await ready(p); await p.addScriptTag({ content: fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8') }).catch(() => {});
    const axe = async at => { if (!await p.evaluate(() => !!window.axe)) await p.evaluate(fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8')); const bad = await p.evaluate(async () => (await window.axe.run('.rmdk', { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(v => [v.id, v.nodes.slice(0, 3).map(n => n.target.join(' ') + ' ' + n.failureSummary.slice(0, 160))])); assert.deepEqual(bad, [], at); };
    for (const [width, height] of SIZES) {
      await p.setViewportSize({ width, height }); await p.locator('.rmdk-scroll').evaluate(e => { e.scrollTop = 0; }); const at = `${width}×${height} ${theme} ${text}${wide ? ' police large' : ''}`;
      const geometry = () => p.evaluate(() => {
        const shown = e => e.getClientRects().length > 0, box = e => e.getBoundingClientRect(), html = document.documentElement;
        return {
          page: Math.max(0, html.scrollWidth - innerWidth), scroll: Math.max(0, document.querySelector('.rmdk-scroll').scrollWidth - document.querySelector('.rmdk-scroll').clientWidth), top: Math.max(0, document.querySelector('.rmdk-top').scrollWidth - document.querySelector('.rmdk-top').clientWidth),
          small: [...document.querySelectorAll('.rmdk button:not(.rmtv-open)')].filter(shown).filter(e => box(e).height < 43.5 || box(e).width < 40).map(e => e.dataset.key), out: [...document.querySelectorAll('.rmdk-top *, .rmdk-tabs *, .rmdk-sheet *')].filter(shown).filter(e => !e.closest('.rmdk-sr, .rmtv-sr') && getComputedStyle(e).clipPath === 'none' && (box(e).left < -1 || box(e).right > innerWidth + 1)).map(e => e.className || e.tagName),
          cards: [...document.querySelectorAll('.rmdk .rmtv-tb')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.dataset.card),
        };
      });
      const fine = { page: 0, scroll: 0, top: 0, small: [], out: [], cards: [] }; assert.deepEqual(await geometry(), fine, at);
      const head = await p.locator('.rmdk-top').evaluate(e => e.offsetHeight); assert.ok(head <= 80, `bandeau ${head}px ${at}`);
      if (text === 1 && [390, 820, 1024, 1440].includes(width)) await axe(at);
      if (out && text === 1) { fs.mkdirSync(out, { recursive: true }); await p.screenshot({ path: path.join(out, `desk-${width}-${theme}.png`) }); }
      await card(p, 1).getByRole('button', { name: 'Installer' }).click(); await sheet(p).waitFor(); assert.deepEqual(await geometry(), fine, at + ' fiche'); assert.ok(await sheet(p).evaluate(e => e.getBoundingClientRect().top >= 0 && e.getBoundingClientRect().bottom <= innerHeight));
      if (text === 1 && [390, 1440].includes(width)) await axe(at + ' fiche');
      if (out && text === 1 && [390, 1440].includes(width)) await p.screenshot({ path: path.join(out, `desk-${width}-${theme}-fiche.png`) });
      await p.keyboard.press('Escape');
    }
    await p.setViewportSize({ width: 1440, height: 900 }); await p.locator('.rmdk-tools [data-act="full"]').click(); await p.locator('.rmdk[data-full]').waitFor(); assert.equal(await p.locator('.rmdk-side').isVisible(), false); await p.locator('.rmdk-tools [data-act="full"]').click(); await p.locator('.rmdk-side').waitFor();
    await done();
  }
};

(async () => {
  let browser;
  try {
    await new Promise(r => server.listen(0, '127.0.0.1', r)); local = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ headless: true, args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
    const jobs = Object.entries(scenarios).filter(([n]) => n.includes(only)), total = jobs.length; let passed = 0;
    const worker = async () => { for (let job; (job = jobs.shift());) { try { await job[1](browser); passed++; console.log('PASS ' + job[0]); } catch (error) { process.exitCode = 1; console.error('FAIL ' + job[0], String(error.stack ?? error).split('\n').filter(l => !/node:internal/.test(l)).slice(0, 14).join('\n')); } } };
    await Promise.all([worker(), worker(), worker(), worker()]);
    console.log(`rm-tables-desk browser: ${passed}/${total} passed`); if (!total) process.exitCode = 1;
  } catch (error) { console.error(error); process.exitCode = 1; } finally { await browser?.close(); server.close(); }
})();
