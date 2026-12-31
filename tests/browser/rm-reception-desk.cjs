'use strict';
// LF391 — nouvel espace Réception dans la vraie page v3-connected.html, compte Réception fictif, aucun réseau.
// Le raccord est appliqué à la volée (fixtures/rm-reception-desk-service.cjs) : le dépôt livré garde l'espace actuel.
// Lancer : node tests/browser/rm-reception-desk.cjs [filtre]   (captures si BROWSER_ARTIFACTS est défini)
const assert = require('node:assert/strict'), http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const { chromium } = require('playwright');
const { receptionService, raccord, DAY, CLOCK } = require('./fixtures/rm-reception-desk-service.cjs');
const root = path.resolve(__dirname, '../..'), out = process.env.BROWSER_ARTIFACTS, only = process.argv[2] ?? '', ORIGIN = 'https://dev.livefloor.fr';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png' };
const bridge = `
const user={id:'fixture-reception'};
export async function requireStaff(){return {user,profile:{role:'reception',active:true,display_name:'Réception fictive',restaurant_id:'fixture-hotel'}}}
export async function loadSharedService(){throw new Error('Instantané Restaurant demandé par la Réception')}
export async function subscribeSharedService(){throw new Error('Flux Restaurant demandé par la Réception')}
function query(table){const q={then:(yes,no)=>(table==='restaurant_hours'?window.__hours():Promise.resolve({data:[],error:null})).then(yes,no)};for(const name of ['select','eq','order','limit','range','in','is','single','maybeSingle','gte','lte','insert','update'])q[name]=()=>q;return q}
export const supabase={from:query,rpc:(name,args)=>window.__rpc(name,args??{}),auth:{getUser:async()=>({data:{user}}),getSession:async()=>({data:{session:{user}},error:null}),signOut:async()=>({error:null})},removeChannel:async()=>{},channel:()=>({on(){return this},subscribe(){return this}})};`;
const server = http.createServer((req, res) => {
  const file = decodeURIComponent(new URL(req.url, 'http://x').pathname).slice(1);
  if (file.split('/').some(part => part.startsWith('.'))) return res.writeHead(404).end();
  if (file === 'supabase-service-bridge.js') return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(bridge);
  fs.readFile(path.join(root, file), (error, data) => (error ? res.writeHead(404).end() : res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' }).end(data)));
});
let local = '';

async function open(browser, V, { width = 1440, height = 900, theme = 'light', desk = true, meta = 'on', broken = null, query = '', text = 1, wide = false, profiles = null, motion = 'reduce', timeout = 9000 } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 1200, serviceWorkers: 'block', colorScheme: theme, reducedMotion: motion, timezoneId: 'Europe/Paris' });
  const page = await context.newPage(), errors = [], files = []; page.setDefaultTimeout(timeout); page.on('pageerror', e => errors.push(e.message));
  await context.route('**/*', async route => {
    const url = new URL(route.request().url()), file = url.pathname.slice(1);
    if (url.origin !== ORIGIN) return route.abort();
    files.push(file); if (broken && file.endsWith(broken)) return route.fulfill({ status: 404 });
    const response = await route.fetch({ url: local + url.pathname + url.search });
    if (file !== 'v3-connected.html') return route.fulfill({ response });
    const body=await response.text(), flag='name="restomanager-reception-desk" content="on"';
    assert.equal(body.split(flag).length,2,'actual connected DEV default');
    return route.fulfill({ response, body: body.replace(flag, `name="restomanager-reception-desk" content="${desk?meta:'off'}"`) });
  });
  await context.routeWebSocket('**/*', ws => ws.close());
  await page.exposeFunction('__rpc', V.rpc); await page.exposeFunction('__hours', async () => ({ data: V.hours, error: null }));
  // Date décalée, temps réel conservé.
  await page.addInitScript(({ clock, theme, text, wide }) => {
    const Real = Date; let shift = clock - Real.now(); window.__later = ms => { shift += ms; };
    window.Date = class extends Real { constructor(...a) { super(...(a.length ? a : [Real.now() + shift])); } static now() { return Real.now() + shift; } };
    try { localStorage.setItem('restomanager_v3_theme', theme); } catch { /* stockage refusé */ }
    document.addEventListener('DOMContentLoaded', () => { if (text !== 1) document.documentElement.style.fontSize = text * 100 + '%'; if (wide) document.head.append(Object.assign(document.createElement('style'), { textContent: '.rmrd, .rmrd *{font-family:"DejaVu Sans",Verdana,sans-serif!important}' })); });
  }, { clock: CLOCK, theme, text, wide });
  V.pages.add(page); await page.goto(ORIGIN + '/v3-connected.html' + query); await page.waitForFunction(() => !!window.RestoReceptionSpace);
  await page.evaluate(() => document.querySelector('#restoTourWelcome .restoTourLater')?.click());
  return { page, files, errors, done: async () => { assert.deepEqual(errors, []); await context.unrouteAll({ behavior: 'ignoreErrors' }); await context.close(); } };
}
const pane = (page, name) => page.locator(`.rmrd-nav [data-v="${name}"]`).click();
const ready = page => page.locator('.rmrd-res').first().waitFor();
const res = (page, name) => page.locator('.rmrd-res').filter({ has: page.locator('h4', { hasText: name }) });
const dialog = page => page.locator('.rmrd-dialog[open]');
const b = (scope, name) => scope.getByRole('button', { name, exact: typeof name === 'string' });
const slot = (page, time) => page.locator(`.rmrd-book [data-key="time-${time}"]`);
const toast = (page, text) => page.locator('.rmrd-toast').getByText(text).waitFor();
const sync = page => page.evaluate(() => window.RestoReceptionSpace.refresh());
const FORBIDDEN = /\btables? \d|\brangs?\b|fusion|Live ?Floor(?! )|Coup de feu|Installer|Libérer/i;
async function book(page, { room, name, guests, time, allergies }) {
  if (room !== undefined) await page.locator('.rmrd-book [name="room"]').fill(room); if (name !== undefined) await page.locator('.rmrd-book [name="name"]').fill(name);
  if (guests) await page.locator(`.rmrd-book [data-key="guests-${guests}"]`).click(); if (allergies) await page.locator('.rmrd-book [name="allergies"]').fill(allergies);
  if (time) { await page.locator(`.rmrd-book [data-key="time-${time}"]:not([disabled])`).click(); await page.locator(`.rmrd-book [data-key="time-${time}"][aria-pressed="true"]`).waitFor(); }
}
const confirm = page => page.locator('.rmrd-go');

const scenarios = {
  async 'plein cadre animations normales'(b) {
    for (const [width,height] of [[1280,900],[390,844],[834,1112]]) {
      const V=receptionService(),{page,done}=await open(b,V,{width,height,motion:'no-preference',timeout:30000});
      await page.waitForFunction(cls=>!!document.querySelector('.'+cls),'rmrd');
      await page.waitForTimeout(500); // la transition historique est finie (230 ms)
      const size=await page.locator('#rmConnectedReception > .rmrd:not([data-r=gate])').evaluate(el=>{const r=el.getBoundingClientRect();return {width:Math.round(r.width),height:Math.round(r.height),x:Math.round(r.x),y:Math.round(r.y)}});
      assert.deepEqual(size,{width,height,x:0,y:0},'écran plein cadre avec animations normales '+width+'×'+height);
      await page.locator('#rmConnectedReception > .rmrd:not([data-r=gate])').waitFor({state:'visible'});
      await pane(page,'book');await page.locator('.rmrd-book').waitFor({state:'visible'});
      await pane(page,'follow');await page.locator('[data-pane="follow"]').waitFor({state:'visible'});
      const restored=await page.locator('#rmConnectedReception > .rmrd:not([data-r=gate])').boundingBox();assert.deepEqual(restored,{x:0,y:0,width,height});
      await done();
    }
  },
  async 'un seul espace, repli sans changement'(br) {
    for (const o of [{ desk: false }, { meta: 'off' }, { query: '?reception=historique' }, ...['desk-host.mjs', 'reception-desk.mjs', 'desk-booking.mjs', 'reception-desk.css'].map(broken => ({ broken }))]) {
      const V = receptionService(), { page, files, done } = await open(br, V, o); await page.getByRole('heading', { name: 'Réservations de l’hôtel' }).waitFor();
      assert.equal(await page.locator('.rmrd').count(), 0, JSON.stringify(o)); assert.equal(await page.locator('body > .top').isVisible(), true); if (!o.broken && !o.query) assert.equal(files.some(f => f.includes('reception-desk/')), false); assert.deepEqual(V.writes(), []); await done();
    }
  },
  async 'suivi : vraies réservations, aucun élément Restaurant'(br) {
    const V = receptionService(), { page, done } = await open(br, V); await ready(page); const logo=page.locator('.rmrd-logo img'); await logo.waitFor({state:'visible'}); assert.equal(await logo.getAttribute('alt'),'LiveFloor'); assert.equal(await logo.evaluate(img=>img.complete&&img.naturalWidth>0),true);
    assert.equal(await page.locator('body > .top').isVisible(), false); await page.getByText('Prochain client à 19:30').waitFor();
    assert.match((await page.locator('.rmrd-kp').innerText()).replace(/\s+/g, ' '), /réservations 4 couverts 10 au restaurant 1/i);
    assert.deepEqual(await page.locator('.rmrd-res h4').allInnerTexts(), ['Camille Exemple', 'Noé Exemple', 'Alix Exemple', 'Chambre 402', 'Lou Exemple']);
    await res(page, 'Alix').getByText(/Allergies? : Arachide/).waitFor(); await res(page, 'Alix').getByText('Table calme si possible').waitFor(); await res(page, 'Chambre 402').getByText('Heure modifiée par le restaurant').waitFor();
    assert.equal(await res(page, 'Noé').getByRole('button').count(), 1, 'client arrivé : prévenir seulement'); assert.equal(await res(page, 'Lou').getByRole('button').count(), 0);
    await page.locator('.rmrd-find input').fill('305'); assert.equal(await page.locator('.rmrd-res').count(), 1); await page.locator('.rmrd-find input').fill('zzz'); await page.getByText('Aucun client trouvé').waitFor(); await b(page, 'Effacer la recherche').click();
    await page.locator('[data-key="filter-tomorrow"]').click(); assert.deepEqual(await page.locator('.rmrd-res h4').allInnerTexts(), ['Sacha Exemple']);
    for (const name of ['follow', 'book', 'availability', 'notifications']) { await pane(page, name); await page.waitForTimeout(150); assert.doesNotMatch(await page.locator('.rmrd').first().innerText(), FORBIDDEN, name); }
    assert.equal(await page.evaluate(() => window.RestoScreens.request('live-floor')), false); assert.deepEqual(V.writes(), []); assert.equal(V.count('reception_reservations_v3') <= 1, true, 'contrat Extérieur absent : une seule question'); await done();
  },
  async 'réserver pour l’hôtel : chambre d’abord, une seule écriture'(br) {
    const V = receptionService(), one = await open(br, V), two = await open(br, V, { width: 820, height: 1180 }), p = one.page; await ready(p); await ready(two.page); await pane(p, 'book');
    await p.getByText('Indiquez la chambre pour voir les créneaux réservables.').waitFor(); await p.waitForTimeout(700); assert.equal(V.count('reception_availability_v1'), 0, 'aucune question sans chambre'); assert.equal(await p.locator('.rmrd-slots button').count(), 0);
    assert.equal(await p.locator('[data-act="type"]').count(), 0, 'Extérieur invisible sans contrat'); await p.getByText('Pour un client extérieur à l’hôtel, appelez le restaurant.').waitFor(); assert.equal(await confirm(p).isDisabled(), true);
    await book(p, { room: '612', name: 'Maé Exemple', guests: 3 }); await p.getByText(/9 créneaux disponibles\. Vérifié à 18:1\d\./).waitFor(); assert.equal(await slot(p, '20:00').isDisabled(), true); assert.match(await slot(p, '20:00').innerText(), /Complet/);
    await book(p, { time: '20:30', allergies: 'Sésame' }); assert.match((await p.locator('.rmrd-sum').innerText()).replace(/\s+/g, ' '), /Chambre 612, Maé Exemple Couverts 3 Jour Lundi 8 novembre Heure 20:30 Allergies Sésame/);
    let go; V.gate = { name: 'reception_confirm_booking_v1', wait: new Promise(r => { go = r; }) }; await confirm(p).click(); await p.waitForTimeout(120); assert.equal(await p.getByText('Réservation confirmée').count(), 0, 'rien avant la réponse'); assert.equal(await confirm(p).isDisabled(), true); assert.equal(await p.locator('.rmrd-book [name="room"]').isDisabled(), true);
    V.gate = null; go(); await p.getByText('Réservation confirmée').waitFor(); assert.deepEqual(V.writes(), ['reception_confirm_booking_v1']); assert.equal(V.calls.find(c => c.name === 'reception_confirm_booking_v1').args.p_notes, 'ALLERGIES À VÉRIFIER : Sésame');
    assert.equal(await p.evaluate(() => window.RestoReceptionSpace.isDirty()), false); await b(p, 'Voir dans le suivi').click(); await p.locator('.rmrd-res[data-focus] h4', { hasText: 'Maé Exemple' }).waitFor(); await sync(two.page); await res(two.page, 'Maé').waitFor(); await one.done(); await two.done();
  },
  async 'réponse perdue : jamais deux réservations'(br) {
    const V = receptionService(), { page: p, done } = await open(br, V); await ready(p); await pane(p, 'book'); await book(p, { room: '613', time: '21:00' }); V.lose = 'reception_confirm_booking_v1';
    await confirm(p).click(); await p.getByText('la réservation ne sera pas créée deux fois').waitFor(); assert.equal(await p.locator('.rmrd-book [name="room"]').isDisabled(), true); await pane(p, 'follow'); await pane(p, 'book'); await b(p, 'Réessayer la confirmation').click(); await p.getByText('Réservation confirmée').waitFor();
    const keys = V.calls.filter(c => c.name === 'reception_confirm_booking_v1').map(c => c.args.p_key); assert.equal(keys.length, 2); assert.equal(keys[0], keys[1]); assert.equal(V.rows.filter(r => r.hotelRoom === '613').length, 1); await done();
  },
  async 'créneau pris entre-temps, chambre déjà réservée, heure périmée'(br) {
    const V = receptionService(), { page: p, done } = await open(br, V); await ready(p); await pane(p, 'book'); await book(p, { room: '700', time: '19:15' }); V.full.add(DAY + ' 19:15');
    await confirm(p).click(); await p.getByText('Ce créneau vient d’être pris. Choisissez-en un autre.').waitFor(); await p.locator('[data-key="time-19:15"][data-tone="full"]').waitFor(); assert.equal(V.rows.filter(r => r.hotelRoom === '700').length, 0); assert.equal(await p.locator('.rmrd-book [name="room"]').inputValue(), '700');
    await book(p, { room: '305' }); await p.locator('[data-key="time-19:30"]').getByText('Chambre prise').waitFor();
    await book(p, { room: '701', time: '21:15' }); await p.evaluate(() => window.__later(3 * 60_000)); await p.locator('[data-key="day-2032-11-08"]').click(); await p.getByText(/Vérifié à 18:1[3-9]/).waitFor(); assert.ok(V.count('reception_availability_v1') >= 8);
    await p.evaluate(() => window.__later(65 * 60_000)); await sync(p); await p.waitForFunction(() => !document.querySelector('[data-key="time-19:00"]')); await done();
  },
  async 'Extérieur : seulement si le serveur le délivre'(br) {
    const V = receptionService({ typed: true }), { page: p, done } = await open(br, V); await ready(p); await pane(p, 'book'); await p.locator('[data-key="type-exterieur"]').click();
    assert.equal(await p.locator('.rmrd-book [name="room"]').count(), 0); assert.equal(await p.locator('.rmrd-book [data-lfx-mentions]').count(),0); await p.getByText('Les mentions VIP, habitués et occasions des clients extérieurs sont à transmettre au restaurant.').waitFor(); await p.getByText(/créneaux disponibles\./).waitFor(); const probe = V.calls.filter(c => c.name === 'reception_availability_v2').at(-1).args; assert.deepEqual([probe.p_type, probe.p_room], ['exterieur', null]);
    await slot(p, '21:00').click(); await confirm(p).click(); await p.getByText('Indiquez le nom du client.').waitFor(); assert.deepEqual(V.writes(), []); assert.equal(await p.evaluate(() => document.activeElement.name), 'name');
    await book(p, { name: 'Ina Extérieur' }); V.lose = 'reception_confirm_booking_v2'; await confirm(p).click();
    await b(p, 'Réessayer la confirmation').waitFor();
    await p.reload(); await ready(p); await pane(p,'book');
    await p.getByText('Une demande extérieure a été confirmée sur ce compte.').waitFor();
    assert.equal(V.rows.filter(r => r.client === 'Ina Extérieur').length, 1);
    assert.equal(V.row('Ina Extérieur').hotelRoom, null);
    assert.equal(V.count('reception_confirm_booking_v2'),1); assert.equal(V.count('guest_mentions_write_v1'),0,'aucune écriture de mention privée pour un client extérieur');
    await b(p, 'Voir dans le suivi').click();
    await res(p, 'Ina').getByText('Extérieur · 2 couverts').waitFor();
    assert.equal(await res(p, 'Ina').getByRole('button').count(), 0);
    await res(p, 'Ina').getByText('appelez le restaurant').waitFor();
    await pane(p,'book'); await b(p, 'J’ai vérifié la réservation').click();
    await p.getByText('Une demande extérieure a été confirmée sur ce compte.').waitFor({state:'hidden'});
    assert.equal(await p.locator('.rmrd-res').count(), V.rows.length, 'aucun doublon entre v1 et v2'); V.typed = false; await sync(p); await p.waitForTimeout(100); await pane(p, 'book'); assert.equal(await p.locator('[data-act="type"]').count(), 0, 'contrat retiré'); await done();
  },
  async 'modifier, prévenir, annuler'(br) {
    const V = receptionService(), { page: p, done } = await open(br, V); await ready(p); const alix = V.next;
    await b(res(p, 'Alix'), 'Modifier, Alix Exemple, chambre 305').click(); assert.equal(await dialog(p).locator('[name="allergies"]').inputValue(), 'Arachide'); await dialog(p).locator('[data-key="etime-19:45"]').click(); await b(dialog(p), 'Enregistrer').click(); await toast(p, 'Réservation modifiée.');
    assert.equal(alix.time, '19:45'); assert.equal(V.calls.find(c => c.name === 'reception_manage_booking_v1').args.p_details, undefined, 'consignes inchangées : jamais réécrites'); assert.match(alix.details, /Arachide/);
    await b(res(p, 'Alix'), /^Modifier/).click(); await dialog(p).locator('[name="notes"]').fill('Anniversaire surprise'); await dialog(p).locator('[data-key="etime-20:00"]').click(); await b(dialog(p), 'Enregistrer').click(); await dialog(p).getByText('Plus de place à cette heure').waitFor(); assert.equal(alix.time, '19:45'); assert.equal(await dialog(p).locator('[name="notes"]').inputValue(), 'Anniversaire surprise');
    await dialog(p).locator('[data-key="etime-19:45"]').click(); await b(dialog(p), 'Enregistrer').click(); await toast(p, 'Réservation modifiée.'); assert.equal(alix.details, 'Anniversaire surprise\nALLERGIES À VÉRIFIER : Arachide\n[RESTOMANAGER:HOTEL]');
    await b(res(p, 'Alix'), /^Prévenir/).click(); await b(dialog(p), 'Prévenir le restaurant').click(); await toast(p, 'Restaurant prévenu.'); assert.equal(V.alerts, 1);
    const before = V.writes().length; await b(res(p, 'Alix'), /^Annuler/).click(); await b(dialog(p), 'Garder la réservation').click(); assert.equal(V.writes().length, before); await b(res(p, 'Alix'), /^Annuler/).click(); await b(dialog(p), 'Oui, annuler').click(); await toast(p, 'Réservation annulée.'); await res(p, 'Alix').getByText('Annulée').waitFor(); assert.equal(await res(p, 'Alix').getByRole('button').count(), 0); await done();
  },
  async 'fiche modifiée sur un autre poste'(br) {
    const V = receptionService(), { page: p, done } = await open(br, V); await ready(p); await b(res(p, 'Alix'), /^Modifier/).click(); V.next.editVersion = '00000000-0000-4000-8000-000000009999'; V.next.guests = 7;
    await dialog(p).locator('[data-key="eguests-2"]').click(); await b(dialog(p), 'Enregistrer').click(); await toast(p, 'La réservation a été modifiée sur un autre poste.'); assert.equal(await dialog(p).count(), 0); assert.equal(V.next.guests, 7); await res(p, 'Alix').getByText('7 couverts').waitFor(); await done();
  },
  async 'informations client : enregistrées ou absentes'(br) {
    const V = receptionService(), a = await open(br, V); await ready(a.page); await b(res(a.page, 'Alix'), /^Modifier/).click(); await dialog(a.page).locator('[data-mention-flag="vip"]').click(); await b(dialog(a.page), 'Enregistrer').click(); await toast(a.page, 'Réservation modifiée.'); await res(a.page, 'Alix').getByText('VIP', { exact: true }).waitFor(); assert.deepEqual(V.writes(), ['guest_mentions_write_v1']); await a.done();
    const W = receptionService({ moods: false }), c = await open(br, W); await ready(c.page); await pane(c.page, 'book'); assert.equal(await c.page.locator('[data-lfx-mentions]').count(), 0, 'aucun champ sans enregistrement réel'); await c.done();
  },
  async 'disponibilités : places réelles, jamais une promesse'(br) {
    const V = receptionService(), { page: p, done } = await open(br, V); await ready(p); await pane(p, 'availability'); await p.getByText(/C’est une indication/).waitFor(); const row = p.locator('[data-key="wish-19:00"]'); assert.match((await row.innerText()).replace(/\s+/g, ' '), /19:00 48 libres?/); assert.equal(V.count('reception_availability_v1'), 0);
    assert.equal(await p.locator('[data-service="lunch"] .rmrd-seats li').count(), 0, 'déjeuner passé'); await p.locator('[data-key="lookday-2032-11-13"]').click(); await p.locator('[data-service="lunch"]').getByText('Fermé ce jour').waitFor(); await p.locator('[data-key="lookday-2032-11-08"]').click();
    await p.locator('[data-key="wish-20:45"]').click(); await p.getByText('Indiquez la chambre').waitFor(); assert.equal(await p.evaluate(() => document.activeElement.name), 'room'); await book(p, { room: '720' }); await p.locator('[data-key="time-20:45"][aria-pressed="true"]').waitFor(); assert.equal(await confirm(p).isDisabled(), false); assert.deepEqual(V.writes(), []); await done();
    const W = receptionService(); W.unknownSeats = true; const u = await open(br, W); await ready(u.page); await pane(u.page, 'availability'); await u.page.locator('[data-key="wish-19:00"]').getByText('À vérifier').waitFor(); await u.done();
    const X = receptionService({ seats: false }), x = await open(br, X); await ready(x.page); await pane(x.page, 'availability'); await x.page.getByText('Le nombre de places n’est pas disponible.').waitFor(); assert.doesNotMatch(await x.page.locator('[data-pane="availability"]').innerText(), /\d+ \/ \d+/); await x.done();
    const T = receptionService({ typed: true }), t = await open(br, T); await ready(t.page); await pane(t.page, 'availability'); await t.page.locator('[data-key="wish-20:00"]').getByText('Complet').waitFor(); await t.page.locator('[data-key="lookguests-5"]').click(); await t.page.locator('[data-key="wish-19:00"]').getByText('Disponible').waitFor(); await t.done();
  },
  async 'notifications : lecture commune, historique, aucun accusé automatique'(br) {
    const V = receptionService(), one = await open(br, V), two = await open(br, V, { width: 390, height: 844 }), p = one.page; await ready(p); await ready(two.page); await p.getByRole('button', { name: 'Notifications, 2 non lues' }).click();
    await p.getByText('La lecture est commune à toute la Réception.').waitFor(); await p.waitForTimeout(300); assert.deepEqual(V.writes(), [], 'ouvrir la page ne marque rien'); assert.equal(await p.locator('.rmrd-notes [data-unread]').count(), 2); await p.getByText('19:45 →').waitFor();
    await p.locator('.rmrd-notes [data-kind="time_changed"]').getByRole('button', { name: /^Voir/ }).click(); await p.locator('.rmrd-res[data-focus] h4', { hasText: 'Chambre 402' }).waitFor(); await p.getByRole('button', { name: 'Notifications, 1 non lue' }).waitFor(); await sync(two.page); await two.page.getByRole('button', { name: 'Notifications, 1 non lue' }).waitFor();
    await pane(p, 'notifications'); await b(p, 'Tout marquer comme lu').click(); await p.getByText('Tout est lu').waitFor(); await p.locator('[data-key="tab-history"]').click(); assert.equal(await p.locator('.rmrd-notes > li:not(.rmrd-day)').count(), 3); assert.deepEqual(await p.locator('.rmrd-day').allInnerTexts(), ['Aujourd’hui', 'Samedi 6 novembre']); await one.done(); await two.done();
  },
  async 'hors ligne, panne, accès retiré'(br) {
    const V = receptionService(), { page: p, done } = await open(br, V); await ready(p); await pane(p, 'book'); await book(p, { room: '730', time: '21:00' }); await p.context().setOffline(true); await p.getByText('Hors ligne, consultation seule.').waitFor(); assert.equal(await confirm(p).isDisabled(), true); await pane(p, 'follow'); assert.equal(await b(res(p, 'Alix'), /^Modifier/).isDisabled(), true);
    await p.context().setOffline(false); await p.waitForFunction(() => document.querySelector('.rmrd-sync').textContent === 'À jour'); await pane(p, 'book'); assert.equal(await p.locator('.rmrd-book [name="room"]').inputValue(), '730', 'saisie gardée');
    V.down = true; await sync(p); await p.getByText('Données non actualisées.').waitFor(); assert.equal(await confirm(p).isDisabled(), true); V.down = false; await sync(p); await p.getByText('Données non actualisées.').waitFor({ state: 'hidden' });
    V.denied = true; await sync(p); await p.getByText('Accès refusé par le service').waitFor(); const text = await p.locator('.rmrd').first().innerText(); assert.doesNotMatch(text, /Exemple|730|305/); assert.equal(await p.locator('.rmrd-main input[name="room"]').count(), 0); const n = V.calls.length; await p.waitForTimeout(400); assert.equal(V.calls.length, n, 'plus aucune requête'); assert.deepEqual(V.writes(), []); await done();
  },
  async 'compte changé, saisie protégée, horaires et aide'(br) {
    const V = receptionService(), { page: p, done } = await open(br, V); await ready(p); await p.locator('[data-act="help"]').click(); await p.locator('dialog[open]').first().waitFor(); await p.keyboard.press('Escape'); await p.waitForFunction(() => !document.querySelector('#rmLearningCenter[open]'));
    await p.locator('[data-key="menu"]').click(); const dark = await p.evaluate(() => document.documentElement.dataset.theme); await p.locator('.rmrd-menu [data-act="theme"]').click(); assert.notEqual(await p.evaluate(() => document.documentElement.dataset.theme), dark); await p.locator('.rmrd-menu').getByText('Compte Réception partagé').waitFor(); assert.doesNotMatch(await p.locator('.rmrd').first().innerText(), /code personnel|PIN|profil/i);
    await p.locator('.rmrd-menu [data-act="hours"]').click(); await p.waitForFunction(() => RestoScreens.current() === 'administration'); assert.equal(await p.locator('body > .top').isVisible(), true); await p.goBack(); await ready(p); assert.equal(await p.locator('body > .top').isVisible(), false);
    await pane(p, 'book'); await book(p, { room: '740' }); assert.equal(await p.evaluate(() => RestoScreens.hasUnsavedChanges()), true);
    await p.evaluate(() => { window.RestoNotificationContext = null; window.dispatchEvent(new Event('restomanager:notification-context')); }); assert.equal(await p.locator('.rmrd').count(), 0); assert.equal(await p.locator('body > .top').isVisible(), true); await done();
  },
  async 'didacticiel réel : repères nouvelle Réception, aucune écriture'(br) {
    for(const width of [390,1280]){
      const V=receptionService(),{page:p,done}=await open(br,V,{width});await ready(p);
      for(const id of ['space-first-steps','space-booking','space-availability','space-notifications']){
        await p.locator('.rmrd [data-act="help"]').click();await p.locator('#rmLearningCenter[open]').waitFor();
        assert.equal(await p.evaluate(id=>window.RestoTutorial.startCourse(id,{restart:true}),id),true,id);
        let steps=0;
        while(await p.locator('#rmLearningCoach').isVisible()){
          assert.ok(++steps<=6,id);const target=p.locator('.rmLearnTarget');
          await target.waitFor({state:'visible'});assert.equal(await target.count(),1,id);
          assert.equal(await target.evaluate(e=>!!e.closest('.rmrd')),true,id+' nouveau repère');
          await p.locator('#rmGuideNext').click();
        }
        await p.locator('#rmLearningCenter[open]').waitFor();await p.keyboard.press('Escape');
        await p.waitForFunction(()=>!document.querySelector('#rmLearningCenter[open]'));
      }
      assert.deepEqual(V.writes(),[]);await done();
    }
  },
  async 'futur accès par profil : invisible sans droit serveur, isolé avec'(br) {
    const V = receptionService(), { page: p, done } = await open(br, V); await ready(p);
    const seen = await p.evaluate(async () => {
      const { mountReceptionDesk } = await import('/ui/reception-desk/reception-desk.mjs?v=lf391desk3'), box = document.createElement('div'); document.body.append(box); window.__box = box; window.__log = [];
      const session = name => ({ gateway: { canNotify: true, reservations: async () => [{ id: 'x-' + name, type: 'hotel', client: 'Client de ' + name, hotelRoom: '9', date: '2032-11-08', time: '20:00', guests: 2, status: 'reserved', editVersion: 'v' }], notifications: async () => [] } });
      const port = { capability: 1, profiles: async () => [{ id: 'a', displayName: 'Réception Une' }, { id: 'b', displayName: 'Réception Deux', locked: true }], open: async (id, pin) => { window.__log.push('open'); return pin === '2468' ? { ok: true, profile: { id, displayName: 'Réception Une' }, session: session('Une') } : { ok: false }; }, close: async () => window.__log.push('close') };
      const base = { gateway: null, availability: window.RestoAvailability, engine: window.ReservationEngine, today: () => '2032-11-08', now: () => '18:10', details: null, refreshMs: 0 };
      for (const profiles of [null, { ...port, capability: 0 }, { ...port, capability: undefined }]) { const probe = document.createElement('div'); document.body.append(probe); const s = mountReceptionDesk(probe, { ...base, gateway: session('x').gateway, profiles }); if (probe.querySelector('.rmrd-gate') || !probe.querySelector('.rmrd-gatebox').hidden) return 'visible sans droit'; s.destroy(); probe.remove(); }
      window.__space = mountReceptionDesk(box, { ...base, profiles: port }); await window.__space.ready; return box.innerText;
    });
    assert.match(seen, /Qui est à la Réception/); assert.doesNotMatch(seen, /Client de/); await p.evaluate(() => { document.documentElement.classList.remove('rmrd-on'); document.querySelector('#rmConnectedReception').hidden = true; window.__box.style.cssText = 'position:fixed;inset:0;z-index:999;overflow:auto;background:#fff'; });
    const box = p.locator('body > div').last(); assert.equal(await p.getByRole('button', { name: /Réception Deux/ }).isDisabled(), true); await p.getByRole('button', { name: /Réception Une/ }).click(); await p.keyboard.type('1111'); await p.getByText('Code incorrect').waitFor(); assert.doesNotMatch(await p.evaluate(() => __box.innerText), /Client de/); await p.keyboard.type('2468'); await p.waitForFunction(() => __box.innerText.includes('Client de Une'));
    assert.doesNotMatch(await p.evaluate(() => __box.innerHTML), /2468|1111/); await p.evaluate(() => __box.querySelector('[data-key="menu"]').click()); await p.evaluate(() => __box.querySelector('[data-act="lock"]').click()); await p.waitForFunction(() => __box.innerText.includes('Qui est à la Réception')); assert.doesNotMatch(await p.evaluate(() => __box.textContent), /Client de/); assert.deepEqual(await p.evaluate(() => __log), ['open', 'open', 'close']); void box; await done();
  },
  async 'clavier et aucun rafraîchissement artificiel'(br) {
    const V = receptionService(), { page: p, done } = await open(br, V); await ready(p); await p.waitForTimeout(200);
    await p.evaluate(() => { window.__m = 0; new MutationObserver(l => { window.__m += l.length; }).observe(document.querySelector('.rmrd-main'), { childList: true, subtree: true, attributes: true, characterData: true }); }); await sync(p); await sync(p); assert.equal(await p.evaluate(() => __m), 0);
    await b(res(p, 'Alix'), /^Modifier/).focus(); await p.keyboard.press('Enter'); await dialog(p).waitFor(); for (let i = 0; i < 40; i++) { await p.keyboard.press('Tab'); assert.ok(await p.evaluate(() => document.activeElement === document.body || !!document.activeElement.closest('.rmrd-dialog'))); }
    await p.keyboard.press('Escape'); assert.match(await p.evaluate(() => document.activeElement.getAttribute('aria-label') ?? ''), /Modifier, Alix/);
    await p.keyboard.press('Alt+n'); assert.equal(await p.evaluate(() => document.activeElement.id), 'rmrd-h-book'); await p.locator('.rmrd-book [name="room"]').click(); await p.keyboard.type('75'); await sync(p); await p.keyboard.type('1'); assert.equal(await p.locator('.rmrd-book [name="room"]').inputValue(), '751', 'saisie et curseur gardés pendant une mise à jour'); await done();
  },
  async 'textes échappés'(br) {
    const V = receptionService(); V.next.client = '<img src=x onerror=alert(1)>'; V.next.details = '<b>gras</b>\nALLERGIES À VÉRIFIER : <i>noix</i>'; const { page: p, done } = await open(br, V); await ready(p); await p.locator('.rmrd-res').getByText('<img src=x').waitFor(); assert.equal(await p.locator('.rmrd img[src="x"], .rmrd-res b, .rmrd-res i').count(), 0); await done();
  },
};
const SIZES = [[360, 740], [390, 844], [430, 932], [768, 1024], [820, 1180], [1024, 768], [1180, 820], [1280, 800], [1440, 900], [1920, 1080], [844, 390]];
for (const theme of ['light', 'dark']) for (const [text, wide] of [[1, false], [1.25, true]]) scenarios[`formats ${theme} ${text}`] = async br => {
  const V = receptionService({ typed: text === 1.25 }); V.mentions.set(V.next.id, { revision: 1, mentions: { vip: true, regular: true, occasion: 'birthday' } });
  const { page: p, done } = await open(br, V, { theme, text, wide }); await ready(p); await p.evaluate(fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8'));
  const geometry = () => p.evaluate(() => {
    const shown = e => e.getClientRects().length > 0, box = e => e.getBoundingClientRect(), main = document.querySelector('.rmrd-main');
    return { page: Math.max(0, document.documentElement.scrollWidth - innerWidth), main: Math.max(0, main.scrollWidth - main.clientWidth), top: Math.max(0, document.querySelector('.rmrd-top').scrollWidth - document.querySelector('.rmrd-top').clientWidth),
      small: [...document.querySelectorAll('.rmrd :is(button, input:not([type="radio"]), textarea)')].filter(shown).filter(e => box(e).height < 43.5 && !e.closest('label')?.matches('.rmrd-days label')).map(e => e.dataset.key ?? e.name), cut: [...document.querySelectorAll('.rmrd :is(button, .rmrd-res, .rmrd-card, .rmrd-hero, dd, h3)')].filter(shown).filter(e => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map(e => (e.dataset.key ?? e.className) || e.textContent.slice(0, 30)) };
  });
  const fine = { page: 0, main: 0, top: 0, small: [], cut: [] };
  for (const [width, height] of SIZES) {
    await p.setViewportSize({ width, height });
    for (const name of ['follow', 'book', 'availability', 'notifications', 'edit']) {
      const at = `${width}×${height} ${theme} ${text} ${name}`;
      if (name === 'edit') { await pane(p, 'follow'); await b(res(p, 'Alix'), /^Modifier/).click(); } else await pane(p, name);
      if (name === 'book') { if (await p.locator('.rmrd-book [name="room"]').inputValue() !== '612') await book(p, { room: '612', name: 'Maé Exemple' }); await p.getByText(/créneaux disponibles\./).waitFor(); await slot(p, '20:45').click(); }
      if (name === 'availability') await p.getByText(/C’est une indication/).waitFor();
      assert.deepEqual(await geometry(), fine, at);
      if (text === 1 && [390, 820, 1440].includes(width)) { const bad = await p.evaluate(async () => (await window.axe.run('.rmrd', { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(v => [v.id, v.nodes.slice(0, 3).map(n => n.target.join(' ') + ' ' + n.failureSummary.slice(0, 170))])); assert.deepEqual(bad, [], at); }
      if (out && text === 1) { fs.mkdirSync(out, { recursive: true }); await p.locator('.rmrd-main').evaluate(e => { e.scrollTop = 0; }); await p.screenshot({ path: path.join(out, `rec-${width}-${theme}-${name}.png`) }); }
      if (name === 'edit') await p.keyboard.press('Escape');
    }
    const head = await p.locator('.rmrd-top').evaluate(e => e.offsetHeight); assert.ok(head <= 80, `bandeau ${head}`);
  }
  await done();
};

(async () => {
  let browser;
  try {
    await new Promise(r => server.listen(0, '127.0.0.1', r)); local = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ headless: true, args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
    const jobs = Object.entries(scenarios).filter(([n]) => n.includes(only)), total = jobs.length; let passed = 0;
    const worker = async () => { for (let job; (job = jobs.shift());) { try { await job[1](browser); passed++; console.log('PASS ' + job[0]); } catch (error) { process.exitCode = 1; console.error('FAIL ' + job[0], String(error.stack ?? error).split('\n').filter(l => !/node:internal/.test(l)).slice(0, 16).join('\n')); } } };
    await Promise.all([worker(), worker(), worker(), worker()]);
    console.log(`rm-reception-desk browser: ${passed}/${total} passed`); if (!total) process.exitCode = 1;
  } catch (error) { console.error(error); process.exitCode = 1; } finally { await browser?.close(); server.close(); }
})();
