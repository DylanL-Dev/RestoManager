'use strict';
// RM-DESIGN-01-ROOMS-UX — isolated browser recette of Gestion → Salles cards.
// Local fixture server only: no hosted database, credentials or real data.
const assert = require('node:assert/strict'), http = require('node:http'), fs = require('node:fs/promises'), path = require('node:path'), {chromium} = require('playwright');
const root = path.resolve(__dirname, '../..');
const A = '38400000-0000-4000-8000-0000000000a1', B = '38400000-0000-4000-8000-0000000000b2', C = '38400000-0000-4000-8000-0000000000c3';
const shots = process.env.RM_SHOTS || '';
const html = theme => `<!doctype html><html lang="fr" data-theme="${theme}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/ui/tokens.css"><style>body{margin:0;padding:16px;background:var(--rmds-canvas);color:var(--rmds-text);font-family:var(--rmds-font)}</style>
<script src="/lucide-local.js"></script><script src="/reservation-engine.js"></script>
<main><section data-screen="administration"><details open id="administration"><summary>Gestion des tables</summary><section class="roomManager"><h3>Gestion des salles</h3><div id="roomManagerList"><p>Liste historique</p></div><form id="roomManagerForm"><input aria-label="Nouvelle salle"></form></section></details></section></main>
<script type="module">
import {connectRoomsBoardHost} from '/ui/service-rooms/room-manager-host.mjs';
const tenant='fixture-a',user='fixture-manager';
Object.assign(window,{RestoNotificationContext:{restaurantId:tenant,userId:user,role:'fb_admin'},RestoSharedDataLoaded:true,RestoExpressSnapshotRestaurantId:tenant,RestoLiveFloorSnapshotScope:JSON.stringify([tenant,user]),RestoSupabaseReady:true,RestoServiceRevision:'1'});
window.catalog={rooms:[{id:'main',name:'Salle principale'},{id:'r2',name:'Prestige'},{id:'r3',name:'Salon vide'}],tables:[{id:1,roomId:'main',capacity:4},{id:2,roomId:'main',capacity:4},{id:3,roomId:'r2',capacity:6},{id:4,roomId:'r2',capacity:4}]};
const TableStore={get:()=>structuredClone(window.catalog)};
window.RestoSharedRoomIds=new Map([['main','${A}'],['r2','${B}'],['r3','${C}']]);
window.ReservationEngine.getShiftsForDate=()=>({lunch:{enabled:true,start:'12:00',end:'14:30'},dinner:{enabled:true,start:'19:00',end:'01:00'}});
window.answers=[];window.asked=[];window.RestoDialog={confirm:async(message,options)=>{window.asked.push(options.title);return window.answers.shift()??false;}};
const post=async(name,args)=>await (await fetch('/fixture',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name,args})})).json();
window.RestoRenameRestaurantRoom=async(id,name)=>{await post('rename',{id,name});for(const r of window.catalog.rooms)if(window.RestoSharedRoomIds.get(r.id)===id)r.name=name;};
window.RestoDeactivateRestaurantRoom=async id=>{await post('remove',{id});window.catalog.rooms=window.catalog.rooms.filter(r=>window.RestoSharedRoomIds.get(r.id)!==id);};
window.RestoRefreshSharedService=async()=>dispatchEvent(new Event('restomanager:supabase-snapshot'));
window.host=await connectRoomsBoardHost({source:window,tableStore:TableStore,root:document.querySelector('[data-screen="administration"]'),rpc:post,identity:{restaurantId:tenant,userId:user},enabled:true,now:()=>Date.parse('2026-12-30T18:30:00Z')});
window.goOffline=()=>{window.RestoSupabaseReady=false;dispatchEvent(new Event('restomanager:connection-state'));};
window.revoke=()=>{window.RestoNotificationContext={...window.RestoNotificationContext,role:'reception'};dispatchEvent(new Event('restomanager:notification-context'));};
</script></html>`;
let revision, states, committed, writes, catalogWrites;
const reset = () => { revision = 10; states = new Map([[A,'open'],[B,'open'],[C,'open']]); committed = new Set([A]); writes = 0; catalogWrites = []; };
const seats = {[A]:8, [B]:10, [C]:0};
const files = new Set(['/ui/tokens.css','/lucide-local.js','/reservation-engine.js','/ui/service-rooms/room-manager-host.mjs','/ui/service-rooms/room-manager.mjs','/ui/service-rooms/rooms-board.mjs','/ui/service-rooms/rooms-board-model.mjs','/ui/service-rooms/rooms-board.css','/ui/service-rooms/room-manager.css','/service-v3-express-data.mjs','/service-rooms/placement-projection.mjs']);
const server = http.createServer(async (req, res) => { try {
 const url = new URL(req.url, 'http://fixture.invalid');
 if (url.pathname === '/') { res.writeHead(200, {'content-type':'text/html'}).end(html(url.searchParams.get('theme') || 'light')); return; }
 if (url.pathname === '/fixture') {
  let body = ''; for await (const chunk of req) body += chunk; const {name, args} = JSON.parse(body); let response;
  if (name === 'rm384_room_states_v1') response = {data:{revision:String(revision), capacity:{physical_seats:18, open_seats:[...states].reduce((n,[id,s]) => n + (s === 'open' ? seats[id] : 0), 0)}, rooms:[...states].map(([room_id, state]) => ({room_id, state, active:true}))}};
  else if (name === 'rm384_set_room_state_v1') { writes++;
   if (args.p_expected_revision !== String(revision)) response = {error:{code:'40001', details:'STALE_VERSION'}};
   else if (committed.has(args.p_room) && args.p_state !== 'open') response = {error:{code:'23P01', details:'ROOM_COMMITMENTS'}};
   else { states.set(args.p_room, args.p_state); revision++; response = {data:{state:args.p_state, revision:String(revision), changed:true}}; } }
  else if (name === 'rename' || name === 'remove') { catalogWrites.push(name); response = {data:true}; }
  else throw Error('unexpected RPC ' + name);
  res.writeHead(200, {'content-type':'application/json'}).end(JSON.stringify(response)); return;
 }
 // Static repo modules only (import chain of the host); never node_modules or dotfiles.
 if (!files.has(url.pathname) && !/^\/(service-rooms\/|service-v3-express-data\.mjs|smart-placement-engine\.js)[\w./-]*$/.test(url.pathname)) { res.writeHead(404).end(); return; }
 res.writeHead(200, {'content-type':/\.m?js$/.test(url.pathname) ? 'text/javascript' : 'text/css'}).end(await fs.readFile(path.join(root, url.pathname.slice(1))));
} catch (e) { res.writeHead(500).end(String(e)); } });

const lum = rgb => { const [r,g,b] = rgb.match(/[\d.]+/g).slice(0,3).map(Number).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126*r + .7152*g + .0722*b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
async function contrastOf(locator) {
 return locator.evaluate(node => { const fg = getComputedStyle(node).color; let n = node, bg = 'rgba(0, 0, 0, 0)'; while (n && /rgba\(0, 0, 0, 0\)|transparent/.test(bg)) { bg = getComputedStyle(n).backgroundColor; n = n.parentElement; } return [fg, bg]; });
}

(async () => { let browser; try {
 await new Promise(r => server.listen(0, '127.0.0.1', r)); const origin = 'http://127.0.0.1:' + server.address().port;
 browser = await chromium.launch({executablePath:process.env.PW_CHROMIUM||undefined});
 const open = async (ctx, theme) => { await ctx.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort()); const p = await ctx.newPage(); const errors = []; p.on('pageerror', e => errors.push(e.message)); if (process.env.RM_DEBUG) { p.on('console', m => console.log('console:', m.text())); p.on('pageerror', e => console.log('pageerror:', e.message)); p.on('response', r => r.status() >= 400 && console.log('http', r.status(), r.url())); } await p.goto(origin + '/?theme=' + theme); await p.getByRole('heading', {name:'Prestige'}).waitFor(); return {p, errors}; };
 for (const [width, height, label] of [[390,844,'mobile'],[844,390,'mobile-paysage'],[834,1194,'tablette'],[1194,834,'tablette-paysage'],[1440,900,'pc']]) for (const theme of ['light','dark']) {
  reset(); const ctx = await browser.newContext({viewport:{width, height}, colorScheme:theme, reducedMotion:'reduce', serviceWorkers:'block'}); const {p, errors} = await open(ctx, theme);
  const card = name => p.locator('.rmRoomsCard').filter({has:p.getByRole('heading', {name, exact:true})});
  const total = p.locator('.rmRoomsTotal strong');
  assert.equal(await p.locator('#roomManagerList').isHidden(), true, 'legacy list hidden while board mounted');
  assert.equal(await p.getByRole('textbox', {name:'Nouvelle salle'}).isVisible(), true, 'add-room form kept');
  assert.deepEqual(await total.allTextContents(), ['18','18']);
  assert.equal(await p.getByRole('region', {name:'Salles et état du service'}).count(), 1, 'labelled region, no duplicate visible heading');
  assert.equal(await card('Salle principale').getByText('2 tables · 8 places').count(), 1);
  assert.equal(await card('Prestige').getByText('2 tables · 10 places').count(), 1);
  // Reserve: cancelled confirmation never writes; accepted confirmation writes once and reads back.
  await card('Prestige').getByRole('button', {name:'En réserve'}).click(); await p.waitForFunction(() => window.asked.length === 1);
  assert.equal(writes, 0, 'cancel → no write');
  await p.evaluate(() => window.answers.push(true)); await card('Prestige').getByRole('button', {name:'En réserve'}).click();
  await card('Prestige').locator('.rmRoomsBadge').getByText('En réserve').waitFor();
  assert.deepEqual(await total.allTextContents(), ['18','8']); assert.equal(writes, 1);
  assert.equal(await card('Prestige').getByRole('button', {name:'En réserve'}).getAttribute('aria-pressed'), 'true');
  // Commitments: close refused, state unchanged.
  await p.evaluate(() => window.answers.push(true)); await card('Salle principale').getByRole('button', {name:'Fermée'}).click();
  await p.getByText(/Des engagements protègent cette salle/).waitFor(); assert.equal(writes, 2);
  await card('Salle principale').locator('.rmRoomsBadge').getByText('Ouverte').waitFor();
  // Zero open capacity, then reopening without confirmation.
  committed.clear(); await p.evaluate(() => window.answers.push(true)); await card('Salle principale').getByRole('button', {name:'Fermée'}).click();
  await card('Salle principale').locator('.rmRoomsBadge').getByText('Fermée').waitFor();
  assert.deepEqual(await total.allTextContents(), ['18','0']); await p.getByText('Aucune place ouverte pour ce service.').waitFor();
  const asked = await p.evaluate(() => window.asked.length);
  await card('Salle principale').getByRole('button', {name:'Ouverte'}).click(); await card('Salle principale').locator('.rmRoomsBadge').getByText('Ouverte').waitFor();
  assert.equal(await p.evaluate(() => window.asked.length), asked, 'reopen has no confirmation');
  // Menu: rename allowed; delete blocked for main and rooms with tables, allowed for the empty room.
  await card('Prestige').getByRole('button', {name:'Plus d’options pour Prestige'}).click();
  assert.equal(await p.getByRole('menuitem', {name:'Supprimer'}).isDisabled(), true);
  await p.keyboard.press('Escape'); assert.equal(await p.evaluate(() => document.activeElement.dataset.action), 'menu', 'focus back on menu button');
  await card('Prestige').getByRole('button', {name:'Plus d’options pour Prestige'}).click(); await p.getByRole('menuitem', {name:'Renommer'}).click();
  await p.getByRole('textbox', {name:'Nouveau nom de Prestige'}).fill('Salle principale'); await p.getByRole('button', {name:'Enregistrer'}).click();
  await p.getByText('Une autre salle porte déjà ce nom.').waitFor(); assert.equal(catalogWrites.length, 0);
  await p.getByRole('textbox', {name:'Nouveau nom de Prestige'}).fill('Prestige Ouest'); await p.getByRole('button', {name:'Enregistrer'}).click();
  await p.getByRole('heading', {name:'Prestige Ouest'}).waitFor(); assert.deepEqual(catalogWrites, ['rename']);
  if (shots) await p.screenshot({path:path.join(shots, `rooms-${label}-${theme}.png`), fullPage:true});
  await card('Salon vide').getByRole('button', {name:'Plus d’options pour Salon vide'}).click(); await p.getByRole('menuitem', {name:'Supprimer'}).click();
  await p.waitForFunction(() => window.asked.at(-1) === 'Supprimer la salle'); assert.deepEqual(catalogWrites, ['rename'], 'cancelled delete');
  await p.evaluate(() => window.answers.push(true)); await card('Salon vide').getByRole('button', {name:'Plus d’options pour Salon vide'}).click(); await p.getByRole('menuitem', {name:'Supprimer'}).click();
  await p.getByText('Salle retirée de la liste active.').waitFor(); assert.deepEqual(catalogWrites, ['rename','remove']); assert.equal(await card('Salon vide').count(), 0);
  // Layout, touch targets, contrast.
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow');
  for (const button of await p.locator('.rmRoomsBoard button:visible').all()) assert.ok((await button.boundingBox()).height >= 44, 'touch target');
  for (const sel of ['.rmRoomsBadge', '.rmRoomsCardTitle h4', '.rmRoomsCardTitle p', '.rmRoomsStateBtn[aria-pressed=true]', '.rmRoomsTotal span']) {
   const [fg, bg] = await contrastOf(p.locator(sel).first()); assert.ok(ratio(fg, bg) >= 4.5, `${sel} contrast ${ratio(fg, bg).toFixed(2)} (${theme})`);
  }
  assert.ok(await p.locator('.rmRoomsBoard svg').count() > 0, 'Lucide icons rendered');
  // Offline fail-closed, then role revoked → unmounted, legacy restored.
  await p.evaluate(() => window.goOffline()); await p.waitForFunction(() => !document.querySelector('.rmRoomsStateBtn:not([disabled]):not([aria-disabled=true])'));
  assert.equal(await p.locator('.rmRoomsTotal strong').first().innerText(), '—');
  await p.evaluate(() => window.revoke()); assert.equal(await p.locator('.rmRoomsBoard').count(), 0); assert.equal(await p.locator('#roomManagerList').isVisible(), true);
  assert.deepEqual(errors, []); await ctx.close(); console.log(`${label} ${width}×${height} ${theme} OK`);
 }
 // Two stations: the second one's stale revision is refused and refreshed, never retried.
 reset(); const c1 = await browser.newContext(), c2 = await browser.newContext(); const [{p:p1}, {p:p2}] = await Promise.all([open(c1, 'light'), open(c2, 'dark')]);
 for (const p of [p1, p2]) await p.evaluate(() => window.answers.push(true));
 await p1.locator('.rmRoomsCard').filter({hasText:'Prestige'}).getByRole('button', {name:'En réserve'}).click(); await p1.locator('.rmRoomsCard').filter({hasText:'Prestige'}).locator('.rmRoomsBadge').getByText('En réserve').waitFor();
 await p2.locator('.rmRoomsCard').filter({hasText:'Prestige'}).getByRole('button', {name:'Fermée'}).click(); await p2.getByText(/Le service a changé/).waitFor();
 await p2.locator('.rmRoomsCard').filter({hasText:'Prestige'}).locator('.rmRoomsBadge').getByText('En réserve').waitFor();
 assert.equal(writes, 2); assert.equal(states.get(B), 'reserve'); console.log('two stations: stale revision refused and refreshed OK');
} finally { await browser?.close(); server.closeAllConnections(); await new Promise(r => server.close(r)); } })().catch(e => { console.error(e); process.exitCode = 1; });
