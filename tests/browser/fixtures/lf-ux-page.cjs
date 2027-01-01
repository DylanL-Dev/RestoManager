'use strict';
// LF454 — ouvre la vraie page v3-connected.html sur le service fictif partagé (rm-desk-service.cjs).
// Aucun réseau, aucune donnée réelle. LF_ROOT permet de servir une autre copie du dépôt (captures « avant »).
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const { ops05 } = require('./rm-desk-service.cjs');
const ORIGIN = 'https://dev.livefloor.fr';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2' };
const bridge = `
import {readEscortClaimsProjection} from './service-sync.js';
export async function requireStaff(){return {user:{id:'fixture-user'},profile:{role:window.__role,active:true,display_name:'Équipe fictive',restaurant_id:'fixture-ops-a'}}}
export async function loadSharedService(){const s=await window.__snapshot();if(s.capabilities.escort_hold!==undefined)s.escortClaims=await readEscortClaimsProjection(supabase,{revision:s.revision,capabilities:s.capabilities},s.reservations);return s}
export async function subscribeSharedService(onSnapshot,onError,onConnection){const apply=async()=>onSnapshot(await loadSharedService());window.addEventListener('fixture:push',apply);window.addEventListener('online',apply);onConnection(true);await apply();return ()=>{}}
function query(table){const q={then:(yes,no)=>(table==='live_floor_service_ranks'?window.__ranks():Promise.resolve({data:[],error:null})).then(yes,no)};for(const name of ['select','eq','order','limit','range','in','is','single','maybeSingle','gte','lte'])q[name]=()=>table==='live_floor_plans'&&name==='maybeSingle'?Promise.resolve({data:null,error:null}):q;return q}
export const supabase={from:query,rpc:(name,args)=>window.__rpc(name,args??{}),auth:{getUser:async()=>({data:{user:{id:'fixture-user'}}}),getSession:async()=>({data:{session:{user:{id:'fixture-user'}}}}),signOut:async()=>({error:null})},removeChannel:async()=>{},channel:()=>({on(){return this},subscribe(){return this}})};`;

async function serve(root = process.env.LF_ROOT || path.resolve(__dirname, '../../..')) {
  const server = http.createServer((req, res) => {
    const file = decodeURIComponent(new URL(req.url, 'http://x').pathname).slice(1);
    if (file.split('/').some(part => part.startsWith('.'))) return res.writeHead(404).end();
    if (file === 'supabase-service-bridge.js') return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(bridge);
    fs.readFile(path.join(root, file), (error, data) => (error ? res.writeHead(404).end() : res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' }).end(data)));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  return { local: 'http://127.0.0.1:' + server.address().port, close: () => server.close() };
}

async function openPage(browser, local, V, { width = 1440, height = 900, theme = 'light', role = 'fb_admin', hash = '', motion = 'reduce', touch = width < 1200, scale = 1, native = true, clock = ops05.clock } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, deviceScaleFactor: scale, serviceWorkers: 'block', colorScheme: theme, reducedMotion: motion, timezoneId: 'Europe/Paris' });
  const page = await context.newPage(), errors = [], external = [];
  page.setDefaultTimeout(9000); page.on('pageerror', e => errors.push(e.message));
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) { external.push(url.href); return route.abort(); }
    return route.fulfill({ response: await route.fetch({ url: local + url.pathname + url.search }) });
  });
  await page.exposeFunction('__snapshot', () => V.snapshot()); await page.exposeFunction('__rpc', V.rpc);
  await page.exposeFunction('__ranks', async () => ({ data: V.ranks, error: null }));
  await page.addInitScript(({ theme, clock, role, native }) => {
    const Real = Date, shift = clock - Real.now();
    window.Date = class extends Real { constructor(...a) { super(...(a.length ? a : [Real.now() + shift])); } static now() { return Real.now() + shift; } };
    window.__role = role;
    if (!native) Object.defineProperty(Document.prototype, 'fullscreenEnabled', { get: () => false }); // iPhone : pas de plein écran natif
    if (!native) delete Element.prototype.requestFullscreen;
    try { localStorage.setItem('restomanager_v3_theme', theme); } catch { /* stockage refusé */ }
  }, { theme, clock, role, native });
  V.pages.add(page); page.on('close', () => V.pages.delete(page));
  await page.goto(ORIGIN + '/v3-connected.html' + hash);
  await page.waitForFunction(() => window.RestoSharedDataLoaded === true && window.RestoSyncState === 'ok');
  await page.evaluate(() => document.querySelector('#restoTourWelcome .restoTourLater')?.click());
  return { page, context, errors, external, close: async () => { V.pages.delete(page); await context.unrouteAll({ behavior: 'ignoreErrors' }); await context.close(); } };
}
module.exports = { ORIGIN, serve, openPage };
