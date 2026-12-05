'use strict';
// RM-RELEASE-04 — browser check of the production package built by scripts/build-rm-release-04-frontend.cjs.
// The package is served under the production origin (route interception, no network), with a fictional
// Supabase bridge. Checks: Coup de feu only with page switch + server capability, simulation unreachable,
// PROD CSP respected, no external request, no page error, mobile and desktop, real PWA install and offline shell.
// Service-worker requests must go through context.route too (never to the real site): set before Playwright loads.
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS='1';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const http=require('node:http');
const os=require('node:os');
const path=require('node:path');
const {chromium}=require('playwright');
const {build}=require('../../scripts/build-rm-release-04-frontend.cjs');

const site='https://dylanl-dev.github.io',base='/RestoManager';
const out=process.env.BROWSER_ARTIFACTS||path.resolve(__dirname,'../../test-results/rm-release-04-package');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const tenant='fixture-release-04';

function snapshot(capabilities){
 const owned=row=>({...row,restaurant_id:tenant});
 const iso=new Date().toISOString().slice(0,10);
 const row=(n,name,when)=>owned({id:id(n),guest_name:name,hotel_room:String(n),party_size:2,starts_at:`${iso}T${when}:00Z`,
  ends_at:`${iso}T22:30:00Z`,status:'reserved',notes:'',edit_version:id(n+4000)});
 // 215 has no table (first assignment, #308) and starts in 10 minutes so the seat window never depends on the test hour.
 const soon=new Date(Date.now()+10*60000),later=new Date(soon.getTime()+90*60000);
 const reservations=[row(214,'Client fictif A','18:30'),{...row(215,'Client fictif B','19:00'),starts_at:soon.toISOString(),ends_at:later.toISOString()}];
 return {revision:'100',syncSequence:1,capabilities:{reservation_edits:4,booking_recovery:1,snapshot:1,...capabilities},
  hours:owned({lunch_enabled:true,lunch_start:'00:00:00',lunch_end:'11:59:00',dinner_enabled:true,dinner_start:'12:00:00',dinner_end:'23:59:00',duration:90,arrival_limit_percent:70}),
  rooms:[owned({id:id(1),name:'Salle principale',active:true})],
  tables:[4,21].map(n=>owned({id:id(n+100),label:`Table ${n}`,seats:2,active:true,room_id:id(1)})),
  reservations,assignments:[owned({reservation_id:id(214),table_id:id(104)})],holds:[],serviceClosures:[],fusionLinks:[]};
}

const bridge=`
export async function requireStaff(){return {user:{id:'${tenant}-user'},profile:{role:'fb_admin',active:true,display_name:'Équipe fictive',restaurant_id:'${tenant}'}}}
export async function loadSharedService(){return window.__rmSnapshot()}
export async function subscribeSharedService(onSnapshot,onError,onConnection){onConnection(true);onSnapshot(await loadSharedService());return ()=>{}}
function query(){const q={then:(yes,no)=>Promise.resolve({data:[],error:null}).then(yes,no)};for(const name of ['select','eq','order','limit','range','in','is','single','maybeSingle','gte','lte'])q[name]=()=>q;return q}
export const supabase={from:query,rpc:async(name)=>{window.__rmRpc.push(name);if(name==='booking_draft_v3')return {data:{tables:[],holds:[],seconds:180},error:null};return {data:null,error:{message:'Écriture fictive refusée'}}},
 channel:()=>({on(){return this},subscribe(){return this}}),removeChannel:async()=>{},auth:{getSession:async()=>({data:{session:null}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),signOut:async()=>({error:null})}};
`;

(async()=>{
 const pkg=fs.mkdtempSync(path.join(os.tmpdir(),'rm-release-04-pkg-'));
 fs.rmSync(pkg,{recursive:true,force:true});
 build(['--out',pkg,'--dev',process.env.RM_RELEASE_04_DEV||'HEAD','--main',process.env.RM_RELEASE_04_MAIN||'origin/main']);
 const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.json':'application/json'};
 const served=[];
 const server=http.createServer((req,res)=>{
  const file=decodeURIComponent(new URL(req.url,'http://localhost').pathname).replace(/^\/+/,'');
  served.push(file);
  if(req.method!=='GET'||file.split('/').some(part=>part.startsWith('.')))return res.writeHead(404).end();
  if(file==='supabase-service-bridge.js')return res.writeHead(200,{'Content-Type':'text/javascript'}).end(bridge);
  fs.readFile(path.join(pkg,file),(error,value)=>error?res.writeHead(404).end():res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'}).end(value));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const local='http://127.0.0.1:'+server.address().port;
 fs.mkdirSync(out,{recursive:true});
 const browser=await chromium.launch();
 const results=[];
 try{
  async function open({capabilities,width=1440,switchValue='on',label}){
   const external=[],errors=[];
   const context=await browser.newContext({viewport:{width,height:width<700?844:950},serviceWorkers:'block',isMobile:width<700,hasTouch:width<1100,timezoneId:'Europe/Paris'});
   await context.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==site||!url.pathname.startsWith(base+'/')||route.request().method()!=='GET'){external.push(url.href);return route.abort();}
    // Late requests (capability polling) may still be in flight when the context closes: only that case is ignored.
    try{
     const response=await route.fetch({url:local+url.pathname.slice(base.length)+url.search});
     if(url.pathname!==base+'/v3-connected.html'||switchValue==='on')return await route.fulfill({response});
     const html=(await response.text()).replace('<meta name="restomanager-coupdefeu" content="on">',`<meta name="restomanager-coupdefeu" content="${switchValue}">`);
     return await route.fulfill({response,body:html});
    }catch(error){if(!/closed|disposed/i.test(error.message))throw error;}
   });
   await context.routeWebSocket('**/*',websocket=>websocket.close());
   const page=await context.newPage();
   page.on('pageerror',error=>errors.push(error.message));
   await page.addInitScript(()=>{window.__rmRpc=[];window.__rmCsp=[];addEventListener('securitypolicyviolation',event=>window.__rmCsp.push(event.violatedDirective));});
   // A refresh of this revision must keep the same scheduled instants. The
   // placement fingerprint can distinguish the two occurrences of 02:15.
   const initialSnapshot=snapshot(capabilities);
   await page.exposeFunction('__rmSnapshot',()=>initialSnapshot);
   served.length=0;
   await page.goto(site+base+'/v3-connected.html#tables');
   await page.waitForFunction(()=>window.RestoSharedDataLoaded===true,null,{timeout:20000});
   return {page,context,external,errors,label};
  }
  // Same entry path as tests/browser/rm-ops-express.cjs: sidebar on desktop, account menu on touch screens.
  async function launcher(page){
   const account=page.locator('#mobileAccountToggle');
   const touch=await account.isVisible();
   if(touch&&await page.locator('#mobileAccountMenu').isHidden())await account.click();
   return page.locator(touch?'#mobileAccountMenu':'.sidebar').getByRole('button',{name:'Mode Coup de feu',exact:true});
  }
  async function finish(state,expectMounted){
   const {page,context,external,errors,label}=state;
   // Mounting is asynchronous (capability polling): wait for it when it is expected, then assert strictly.
   if(expectMounted)await page.locator('#rmExpress').waitFor({state:'attached',timeout:15000}).catch(()=>{});
   await page.screenshot({path:path.join(out,label+'.png'),fullPage:false});
   const csp=await page.evaluate(()=>window.__rmCsp);
   assert.deepEqual(errors,[],label+' erreurs de page');
   assert.deepEqual(csp,[],label+' violations CSP');
   assert.deepEqual(external,[],label+' requêtes externes');
   assert.equal(served.includes('service-v3-express-simulation.mjs'),false,label+' simulation demandée');
   assert.equal(await page.locator('#rmExpress').count()>0,expectMounted,label+' montage');
   await context.close();
   results.push(label);console.log('PASS '+label);
  }

  // 1. Serveur sans migration : aucun Coup de feu, mode complet seul.
  for(const width of [1440,390]){
   const state=await open({capabilities:{},width,label:`sans-capacite-${width}`});
   await state.page.waitForTimeout(3500);
   assert.equal(await (await launcher(state.page)).count(),0);
   assert.equal(await state.page.evaluate(()=>window.RestoServiceCapabilities?.express_service),undefined);
   await finish(state,false);
  }
  // 2. Interrupteur de page sur « off » : aucun Coup de feu même avec la capacité serveur.
  {
   const state=await open({capabilities:{quick_release:1,express_service:1,express_service_v2:1,express_installed:1},switchValue:'off',label:'interrupteur-off-1440'});
   await state.page.waitForTimeout(3500);
   assert.equal(await (await launcher(state.page)).count(),0);
   await finish(state,false);
  }
  // 3. Migration appliquée et interrupteur actif : Coup de feu monté, sans simulation, écritures serveur actives.
  for(const width of [1440,390]){
   const state=await open({capabilities:{quick_release:1,express_service:1,express_service_v2:1,express_installed:1,express_operations:1},width,label:`coup-de-feu-${width}`});
   const launch=await launcher(state.page);
   await launch.waitFor({timeout:15000});
   assert.ok(await launch.evaluate(button=>button.getBoundingClientRect().height>=44&&!!button.querySelector('svg.lucide-icon')),'lanceur 44 px avec icône Lucide');
   await launch.press('Enter');
   await state.page.locator('#rmExpress').waitFor();
   assert.equal(await state.page.evaluate(()=>document.activeElement.id),'rmExpressTitle');
   assert.equal(await state.page.locator('[data-action="simulation"]').count(),0,'bouton de simulation');
   assert.equal(await state.page.evaluate(()=>window.RestoPlacement?.capabilities?.().version),2);
   assert.equal(await state.page.evaluate(()=>window.RestoServiceCapabilities.express_service),1);
   await finish(state,true);
  }
  // 3b. RM-OPS-05.1 : l'installation classique suit la capacité SERVEUR express_operations, quel que soit l'interrupteur
  // de la page. Sans la capacité (serveur non migré ou DISABLE), le contrat historique est utilisé.
  // C'est pourquoi la désactivation officielle est côté serveur (RM-RELEASE-04.DISABLE.sql).
  const ops05={quick_release:1,express_service:1,express_service_v2:1,express_installed:1,express_operations:1};
  for(const [label,capabilities,switchValue,expected] of [
   ['operations-interrupteur-off-1440',ops05,'off','express_placement_v3'],
   ['operations-sans-capacite-1440',{quick_release:1,express_service:1,express_service_v2:1,express_installed:1},'on','change_reservation_status_v3'],
   ['operations-serveur-desactive-1440',{},'on','change_reservation_status_v3']]){
   const state=await open({capabilities,switchValue,label});
   const call=await state.page.evaluate(async()=>{
    const reservation=window.RestoSharedReservations.find(row=>row.id.endsWith('000000000214'));
    window.__rmRpc.length=0;
    try{await window.RestoChangeSharedStatus(reservation,'seated');}catch{}
    return window.__rmRpc.slice();
   });
   assert.deepEqual(call,[expected],label+' : RPC d\'installation');
   if(switchValue==='off'){await state.page.waitForTimeout(3500);assert.equal(await (await launcher(state.page)).count(),0);}
   await finish(state,false);
  }
  // 3c. #308 : première affectation d'une réservation sans table. Avec express_first_seat, le contrat atomique
  // express_first_seat_v1 est appelé ; sans la capacité (serveur non migré ou DISABLE), aucune écriture n'est tentée.
  const full={...ops05,express_first_seat:1};
  for(const [label,capabilities,expected] of [['premiere-affectation-1440',full,'express_first_seat_v1'],['premiere-affectation-sans-capacite-1440',ops05,null]]){
   const state=await open({capabilities,label});
   const outcome=await state.page.evaluate(async()=>{
    const reservation=window.RestoSharedReservations.find(row=>row.id.endsWith('000000000215'));
    const plan=window.RestoPlacement.preview(reservation.id,[21],{mode:'seat'});
    window.__rmRpc.length=0;
    if(plan.ok){try{await window.RestoPlacement.seat(plan);}catch{}}
    return {ok:plan.ok,code:plan.code||null,first:!!plan.firstAssignment,rpc:window.__rmRpc.slice()};
   });
   if(expected)assert.deepEqual([outcome.ok,outcome.first,outcome.rpc.includes(expected)],[true,true,true],label+' '+JSON.stringify(outcome));
   else assert.deepEqual([outcome.ok,outcome.code,outcome.rpc.length],[false,'CAPABILITY_REQUIRED',0],label+' '+JSON.stringify(outcome));
   await finish(state,true);
  }
  // 4. PWA réelle (service worker autorisé, requêtes du worker interceptées) : cache de production unique,
  // ressources Coup de feu en cache, simulation jamais servie ni mise en cache, reprise hors ligne.
  {
   const label='pwa-hors-ligne-390';
   const version=JSON.parse(fs.readFileSync(path.join(pkg,'app-release.json'),'utf8')).currentVersion;
   const external=[],errors=[];
   const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'allow',isMobile:true,hasTouch:true,timezoneId:'Europe/Paris'});
   await context.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==site||!url.pathname.startsWith(base+'/')||route.request().method()!=='GET'){external.push(url.href);return route.abort();}
    try{return await route.fulfill({response:await route.fetch({url:local+url.pathname.slice(base.length)+url.search})});}
    catch(error){if(!/closed|disposed/i.test(error.message))throw error;}
   });
   await context.routeWebSocket('**/*',websocket=>websocket.close());
   const page=await context.newPage();
   page.on('pageerror',error=>errors.push(error.message));
   await page.addInitScript(()=>{window.__rmRpc=[];window.__rmCsp=[];addEventListener('securitypolicyviolation',event=>window.__rmCsp.push(event.violatedDirective));});
   await page.exposeFunction('__rmSnapshot',()=>snapshot({quick_release:1,express_service:1,express_service_v2:1,express_installed:1}));
   served.length=0;
   await page.goto(site+base+'/v3-connected.html#tables');
   await page.waitForFunction(()=>window.RestoSharedDataLoaded===true,null,{timeout:20000});
   const cacheName='restomanager-shell-'+version;
   const expected=['rm-coupdefeu.js','rm-coupdefeu.css','service-v3-express.mjs','service-v3-express-data.mjs','service-v3-express.css','placement-gateway.js','placement-express-adapter.mjs','v3-connected.html'].map(file=>base+'/'+file);
   const readCache=name=>page.evaluate(async name=>({active:!!(await navigator.serviceWorker.getRegistration())?.active,
    keys:(await caches.keys()).filter(key=>key.startsWith('restomanager-shell-')),
    entries:(await caches.has(name))?(await (await caches.open(name)).keys()).map(request=>new URL(request.url).pathname):[]}),name);
   let caching;
   for(let attempt=0;attempt<60;attempt++){caching=await readCache(cacheName);if(caching.active&&expected.every(file=>caching.entries.includes(file)))break;await page.waitForTimeout(500);}
   assert.ok(caching.active,'service worker actif');
   assert.deepEqual(expected.filter(file=>!caching.entries.includes(file)),[],'ressources PWA manquantes ('+caching.entries.length+' en cache)');
   assert.deepEqual(caching.keys,[cacheName],'un seul cache de production');
   assert.match(cacheName,/-main$/);
   assert.equal(caching.entries.some(entry=>entry.endsWith('service-v3-express-simulation.mjs')),false,'simulation mise en cache');
   await page.reload();
   await page.waitForFunction(()=>!!navigator.serviceWorker.controller,null,{timeout:15000});
   assert.equal(await page.evaluate(async()=>(await fetch('service-v3-express-simulation.mjs',{cache:'no-store'})).status),404);
   await context.setOffline(true);
   await page.reload();
   // Hors ligne : la coquille et les ressources Coup de feu viennent du cache ; l'application annonce l'état
   // hors ligne au lieu d'une page vide (aucune écriture possible sans serveur, comportement de production).
   await page.waitForFunction(()=>/vérification de la connexion/i.test(document.body.innerText)&&/Tables du service/.test(document.body.innerText),null,{timeout:20000});
   assert.equal(await page.evaluate(()=>document.querySelector('meta[name="restomanager-coupdefeu"]')?.content),'on');
   assert.equal(await page.evaluate(()=>[...document.styleSheets].some(sheet=>sheet.href?.includes('rm-coupdefeu.css')&&sheet.cssRules.length>0)),true,'styles Coup de feu servis hors ligne');
   assert.equal(await page.evaluate(()=>performance.getEntriesByType('resource').some(entry=>entry.name.includes('rm-coupdefeu.js'))),true,'script Coup de feu servi hors ligne');
   await page.screenshot({path:path.join(out,label+'.png')});
   await context.setOffline(false);
   assert.deepEqual(errors,[],label+' erreurs de page');
   assert.deepEqual(await page.evaluate(()=>window.__rmCsp),[],label+' violations CSP');
   assert.deepEqual(external,[],label+' requêtes externes');
   await context.close();
   results.push(label);console.log('PASS '+label+' : cache '+cacheName+', '+caching.entries.length+' ressources, simulation absente, coquille et Coup de feu servis hors ligne');
  }
  fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({passed:results,origin:site,externalRequests:0,remoteWrites:0},null,2));
  console.log(results.length+' parcours navigateur réussis sur le paquet RM-RELEASE-04.');
 }finally{
  await browser.close();server.close();fs.rmSync(pkg,{recursive:true,force:true});fs.rmSync(pkg+'.manifest.json',{force:true});
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
