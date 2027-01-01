'use strict';
// LF-CDF-01 B3b — banc du VRAI Manager (v3-connected.html + scripts du dépôt) sur un service fictif en mémoire.
// Même principe que tests/browser/rm-ops-express.cjs : seul supabase-service-bridge.js est remplacé par une
// doublure (session Responsable fictive, instantanés, RPC quick_release_v1 avec CAS edit_version et reçu 8 s).
// Activation du Poste de commande UNIQUEMENT synthétique et locale (option `cdf`) : meta rm-manager-cdf="b3"
// injectée dans la réponse servie + window.RestoCdfB1 = 1. Aucune donnée réelle, aucun réseau distant.
const assert = require('node:assert/strict'), fs = require('node:fs'), http = require('node:http'), path = require('node:path');
const root = path.resolve(__dirname, '../../..');
const iso = '2032-11-08', NOW = new Date(iso + 'T19:05:00Z');          // 20:05 à Paris, service du dîner
const uuid = (p, n) => `00000000-0000-4000-${p}-${String(n).padStart(12, '0')}`;
const TENANT = 'fixture-b3b-a';

/** Service fictif partagé par tous les onglets (deux appareils = deux contextes sur le MÊME service). */
function service({quick = true} = {}) {
  const S = {quick, regress: false, seq: 0, revision: 500, versions: 0, calls: [], writes: 0, receipts: new Map(), mode: 'ok', hold: null, lateRefresh: false, stale: null};
  const owned = row => ({...row, restaurant_id: TENANT});
  S.tables = [1, 2, 3, 4, 5, 6].map(n => owned({id: uuid('8000', 100 + n), label: `Table ${n}`, seats: 4, active: true, room_id: uuid('8000', 1)}));
  S.rows = [
    {n: 1, name: 'Client Fictif Un', table: 1, status: 'seated', seatedAt: '18:10'},
    {n: 2, name: 'Client Fictif Deux', table: 2, status: 'seated', seatedAt: '18:20'},
    {n: 3, name: 'Client Fictif Trois', table: 3, status: 'seated', seatedAt: '18:40'},
    {n: 4, name: 'Client Fictif Quatre', table: 4, status: 'confirmed', at: '19:30'}
  ].map(r => ({...r, id: uuid('8000', 200 + r.n), version: uuid('9000', ++S.versions)}));
  S.snapshot = () => {
    const rows = S.stale ?? S.rows;
    // `regress` : réponse PLUS ANCIENNE (séquence 0, autre révision) que l'hôte ignore sans la publier.
    // `regressSame` : réponse ignorée par l'hôte (séquence 0) mais au CONTENU identique à l'affichage.
    if (S.regressSame) return {...S.snapshotAt(rows), revision: String(S.revision), syncSequence: 0};
    if (S.regress) return {...S.snapshotAt(rows), revision: 'ancienne-' + S.revision, syncSequence: 0};
    return {...S.snapshotAt(rows), revision: String(S.revision), syncSequence: ++S.seq};
  };
  S.snapshotAt = rows => {
    const reservations = rows.map(r => owned({id: r.id, guest_name: r.name, hotel_room: null, party_size: 2,
      starts_at: `${iso}T${r.at ?? r.seatedAt}:00Z`, ends_at: `${iso}T21:30:00Z`, status: r.status, notes: '',
      seated_at: r.status === 'seated' ? `${iso}T${r.seatedAt}:00Z` : null, edit_version: r.version}));
    return {
      capabilities: {reservation_edits: 4, booking_recovery: 1, snapshot: 1, ...(S.quick ? {quick_release: 1} : {})},
      hours: owned({lunch_enabled: true, lunch_start: '12:00:00', lunch_end: '14:00:00', dinner_enabled: true, dinner_start: '19:00:00', dinner_end: '23:00:00', duration: 90, arrival_limit_percent: 70}),
      rooms: [owned({id: uuid('8000', 1), name: 'Salle principale', active: true})], tables: S.tables, reservations,
      assignments: rows.map(r => owned({reservation_id: r.id, table_id: uuid('8000', 100 + r.table)})),
      holds: [], serviceClosures: [], fusionLinks: []};
  };
  /** quick_release_v1 : mêmes règles que la proposition SQL (fb_admin, version exacte, tables exactes, reçu 8 s). */
  S.release = async (args, page, role) => {
    S.calls.push({...args, role});
    if (S.hold) await S.hold;
    if (S.mode === 'network') return {data: null, error: {message: 'Failed to fetch'}};
    if (role !== 'fb_admin') return {data: null, error: {code: '42501', message: 'Action réservée à l’équipe en salle.'}};
    const r = S.rows.find(x => x.id === args.p_reservation_id);
    const tables = r ? [uuid('8000', 100 + r.table)] : [];
    if (!r || r.version !== args.p_expected_version || JSON.stringify([...args.p_table_ids].sort()) !== JSON.stringify(tables))
      return {data: null, error: {code: '40001', message: 'Ce client n’est plus installé sur ces tables. Vérifiez le plan.'}};
    if (!args.p_undo) {
      if (r.status !== 'seated') return {data: null, error: {code: '40001', message: 'Ce client n’est plus installé sur ces tables. Vérifiez le plan.'}};
      r.status = 'released'; r.version = uuid('9000', ++S.versions); S.revision++; S.writes++;
      S.receipts.set(r.id, {page, version: r.version, expires: Date.now() + 8000});
      return {data: r.version, error: null};
    }
    const receipt = S.receipts.get(r.id);
    if (r.status !== 'released' || !receipt || receipt.page !== page || receipt.version !== args.p_expected_version || Date.now() >= receipt.expires)
      return {data: null, error: {code: '40001', message: 'Annulation impossible : cette libération a expiré ou le service a changé.'}};
    r.status = 'seated'; r.version = uuid('9000', ++S.versions); S.revision++; S.writes++; S.receipts.delete(r.id);
    return {data: r.version, error: null};
  };
  return S;
}

const bridge = `
export async function requireStaff(){return {user:{id:window.__b3bTenant+'-user'},profile:{role:window.__b3bRole,active:true,display_name:'Équipe fictive',restaurant_id:window.__b3bTenant}}}
export async function loadSharedService(){return window.__b3bSnapshot()}
// Jeton fictif cohérent : session_id UUID (libellé du banc converti), sub = utilisateur, exp dans 1 h. Aucune signature.
window.__b3bUuid=s=>/^[0-9a-f-]{36}$/.test(s)?s:'00000000-0000-4000-8000-'+[...s].reduce((h,c)=>(h*31+c.charCodeAt(0))>>>0,7).toString(16).padStart(12,'0');
window.__b3bAuthSession=()=>{const sid=window.__b3bSid;if(sid===null)return null;const b=o=>btoa(JSON.stringify(o)).replace(/=+$/,'').replace(/[+]/g,'-').replace(/[/]/g,'_');
 const user=window.__b3bTenant+'-user',exp=Math.floor(Date.now()/1000)+(window.__b3bExpIn??3600);
 return {user:{id:user},access_token:b({alg:'none'})+'.'+b(sid===''?{sub:user,exp}:{sub:user,session_id:window.__b3bUuid(sid),exp})+'.x'}};
/** Banc : nouvelle session d'authentification (même utilisateur par défaut), notifiée comme le ferait Supabase. */
window.__b3bNewSession=(sid,event='SIGNED_IN')=>{window.__b3bSid=sid;for(const fn of [...(window.__b3bAuthListeners??[])])fn(event,event==='SIGNED_OUT'?null:window.__b3bAuthSession())};
export async function subscribeSharedService(onSnapshot,onError,onConnection){const apply=async()=>onSnapshot(await loadSharedService());const reconnect=()=>{onConnection(true);return apply()};window.addEventListener('fixture:push',apply);window.addEventListener('online',reconnect);await reconnect()}
function query(){const q={then:(yes,no)=>Promise.resolve({data:[],error:null}).then(yes,no)};for(const name of ['select','eq','order','limit','range','in','is','single','maybeSingle','gte','lte'])q[name]=()=>q;return q}
export const supabase={from:query,rpc:async(name,args)=>{if(name==='reception_reservations_v1')return {data:null,error:{code:'PGRST202'}};if(name==='quick_release_v1')return window.__b3bRelease(args);await window.__b3bWrite(name);throw Error('Unexpected write');},auth:{getUser:async()=>({data:{user:{id:window.__b3bTenant+'-user'}}}),signOut:async()=>({error:null}),
 getSession:async()=>{const h=window.__b3bSessionHook;if(h){window.__b3bSessionHook=null;const r=await h();if(r)return r;}return {data:{session:window.__b3bAuthSession()},error:null};},
 onAuthStateChange(fn){(window.__b3bAuthListeners??=[]).push(fn);return {data:{subscription:{unsubscribe(){window.__b3bAuthListeners=window.__b3bAuthListeners.filter(f=>f!==fn)}}}}}},removeChannel:async()=>{},channel:()=>({on(){return this},subscribe(){return this}})};`;
const mime = {'.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json'};
const server = http.createServer((req, res) => {
  const file = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).slice(1);
  if (req.method !== 'GET' || file.split('/').some(part => part.startsWith('.'))) return res.writeHead(404).end();
  if (file === 'supabase-service-bridge.js') return res.writeHead(200, {'Content-Type': 'text/javascript'}).end(bridge);
  fs.readFile(path.join(root, file), (error, value) => error ? res.writeHead(404).end() : res.writeHead(200, {'Content-Type': mime[path.extname(file)] || 'application/octet-stream'}).end(value));
});
let origin = '';
const listen = async () => { await new Promise(r => server.listen(0, '127.0.0.1', r)); origin = 'http://127.0.0.1:' + server.address().port; };

async function open(browser, S, {width = 1440, height = width < 700 ? 844 : 900, role = 'fb_admin', cdf = false, hold = false, broken = false, staleRelease = null, theme = 'light', sid = 'session-fictive-1', fakeClock = false, noMarker = false, noBound = false} = {}) {
  const context = await browser.newContext({viewport: {width, height}, serviceWorkers: 'block', hasTouch: width < 1100, isMobile: width < 700, timezoneId: 'Europe/Paris', colorScheme: theme, reducedMotion: 'reduce'});
  const page = await context.newPage(), errors = [], files = [], writes = [];
  page.setDefaultTimeout(10000);
  page.on('pageerror', e => errors.push(e.message));
  let releaseGate; const gate = hold ? new Promise(r => { releaseGate = r; }) : null;
  await context.route('**/*', async route => {
    // B3bR2 (proposition hôte, arbre jetable) : commit lié = requête REST directe avec le bearer exact.
    // La doublure enregistre le session_id du bearer reçu (S.bearers) et applique les mêmes règles que l'RPC.
    if (route.request().method() === 'POST' && new URL(route.request().url()).pathname === '/rest/v1/rpc/quick_release_v1') {
      const auth = route.request().headers().authorization ?? '', part = auth.replace(/^Bearer /, '').split('.')[1] ?? '';
      let claims = null; try { claims = JSON.parse(Buffer.from(part, 'base64url').toString()); } catch {}
      (S.bearers ??= []).push(claims?.session_id ?? null);
      // B3bR3 : réponse HTTP forcée (statut + corps brut) pour les cas illisibles — l'appel est quand même compté.
      if (S.restOverride) { S.calls.push({...JSON.parse(route.request().postData() || '{}'), role}); const o = S.restOverride; S.restOverride = null;
        return route.fulfill({status: o.status, contentType: 'application/json', body: o.body}); }
      const r = await S.release(JSON.parse(route.request().postData() || '{}'), page, role);
      if (r?.error?.message === 'Failed to fetch') return route.abort('failed');
      return r?.error ? route.fulfill({status: 400, contentType: 'application/json', body: JSON.stringify(r.error)})
        : route.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify(r.data ?? null)});
    }
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    files.push(url.pathname);
    if (url.pathname.startsWith('/ui/coupdefeu/')) {
      if (broken) return route.fulfill({status: 404});
      // Contrôleur d'une version antérieure resté en cache (même URL) : contenu fourni par le test.
      if (staleRelease && url.pathname === '/ui/coupdefeu/cdf-release.mjs') return route.fulfill({status: 200, contentType: 'text/javascript', body: staleRelease});
      // Retenue des imports du Poste ; la garde de session (préchargée hors geste) n'est pas retenue.
      if (gate && url.pathname !== '/ui/coupdefeu/cdf-manager-session.mjs') await gate;
    }
    if (url.pathname !== '/v3-connected.html' || !cdf) return route.continue();
    const response = await route.fetch();
    const body = await response.text(), anchor = '<meta name="restomanager-channel"';
    assert.ok(body.includes(anchor));
    return route.fulfill({response, body: body.replace(anchor, '<meta name="rm-manager-cdf" content="b3">\n  ' + anchor)});
  });
  await context.routeWebSocket('**/*', ws => ws.close());
  // B3bR2 (arbre jetable) : simule un hôte AVEC commit lié mais SANS marqueur d'application (contrat absent).
  // RACCORD : l'hôte du dépôt porte le commit lié ; `noBound` simule un hôte SANS lui (cas « raccord absent »).
  if (noBound) await page.addInitScript(() => Object.defineProperty(window, 'RestoCommitSharedQuickReleaseBound', {get: () => undefined, set() {}, configurable: false}));
  if (noMarker) await page.addInitScript(() => Object.defineProperty(window, 'RestoSharedApplicationContract', {get: () => undefined, set() {}, configurable: false}));
  await page.addInitScript(([role, tenant, on, sid]) => { window.__b3bRole = role; window.__b3bTenant = tenant; window.__b3bSid = sid; if (on) window.RestoCdfB1 = 1; }, [role, TENANT, cdf, sid]);
  // `S.readGate` : promesse qui retient la prochaine lecture serveur (pour agir pendant l'attente).
  await page.exposeFunction('__b3bSnapshot', async () => { const snap = S.snapshot(); if (S.readGate) { const g = S.readGate; S.readGate = null; await g; } return snap; });
  await page.exposeFunction('__b3bRelease', args => S.release(args, page, role));
  await page.exposeFunction('__b3bWrite', name => writes.push(name));
  // Horloge : par défaut, seul `Date` est décalé vers NOW (le temps s'écoule réellement, performance.now natif et
  // monotone). L'horloge simulée de Playwright (`fakeClock`) peut faire RECULER Date.now ET performance.now de
  // quelques dizaines de ms (constaté : −28 ms) — le contrôleur ferme alors irréversiblement la fenêtre
  // d'annulation (exigence B1R2) ; elle est donc réservée aux tests qui avancent le temps sans annulation en jeu.
  if (fakeClock) await page.clock.install({time: NOW});
  else await page.addInitScript(now => {
    const Real = Date, offset = now - Real.now();
    class Shifted extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + offset); } static now() { return Real.now() + offset; } }
    window.Date = Shifted;
  }, NOW.getTime());
  await page.goto(origin + '/v3-connected.html?tables=historique');
  await page.waitForFunction(() => window.RestoSharedDataLoaded === true && !!window.RestoPlacement);
  const welcome = page.locator('#restoTourWelcome');
  if (await welcome.isVisible() && await welcome.getAttribute('inert') === null) await page.getByRole('button', {name: 'Plus tard', exact: true}).click();
  return {page, context, errors, files, writes, release: () => releaseGate?.(),
    done: async () => { assert.deepEqual(errors, []); await context.close(); }};
}
/** Geste réel : bouton « Mode Coup de feu » (barre latérale, ou menu du compte en mobile). */
async function launch(page) {
  const account = page.locator('#mobileAccountToggle');
  const touch = await account.isVisible();
  if (touch) await account.click();
  const scope = page.locator(touch ? '#mobileAccountMenu' : '.sidebar');
  await scope.getByRole('button', {name: 'Mode Coup de feu', exact: true}).click();
}
const push = page => page.evaluate(() => dispatchEvent(new Event('fixture:push')));
module.exports = {service, open, listen, server, launch, push, uuid, NOW, TENANT};
