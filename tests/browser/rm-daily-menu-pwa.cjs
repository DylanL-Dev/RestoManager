'use strict';
// #173 — (raccord LF-CDF-01 : la page charge l'auth sous lfcdfr2/, octets #467 gardés à la racine) passage de la version déjà publiée (b100b5e, lue dans l'historique Git) à celle de ce dépôt, avec le vrai service worker et le vrai cache HTTP.
// SIMULÉ : connexion et service, par le banc commun de rm013a-management. Serveur local ; tout autre hôte est rendu introuvable.
process.argv.push('--pwa-fixture');
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http'),{execFileSync}=require('node:child_process'),{createHash}=require('node:crypto');
const fixture=require('./rm013a-management.cjs'),root=path.resolve(__dirname,'../..'),PREVIOUS='b100b5e20ebfc8f033d4cb9a61b2172cd2bb3510';
const MIME={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.json':'application/json'};
const memo=new Map(),before=file=>{if(!memo.has(file))memo.set(file,execFileSync('git',['show',PREVIOUS+':'+file],{cwd:root,maxBuffer:1e7,stdio:['ignore','pipe','ignore']}));return memo.get(file)},now=file=>fs.readFileSync(path.join(root,file));
const sha=x=>createHash('sha256').update(x).digest('hex'),AUTH='v3-connected-auth.js',AUTH_NOW='lfcdfr2/v3-connected-auth.js',authOf=html=>/(?:lfcdfr2\/)?v3-connected-auth\.js\?v=[\w.-]+/.exec(html)[0],flat=x=>x.replace(/^lfcdfr2\//,''),cacheOf=read=>/^const CACHE='([^']+)';$/m.exec(read('sw.js'))[1];
let published=before,cut='',down=false;const asked=[];
const server=http.createServer((req,res)=>{
 if(down)return req.socket.destroy();   // vraie coupure : setOffline ne coupe pas les requêtes du service worker
 const u=new URL(req.url,'http://localhost'),file=decodeURIComponent(u.pathname).replace(/^\/(?:RestoManager\/)?/,'');asked.push(file+u.search);
 if(file==='supabase-service-bridge.js')return fixture.server.emit('request',req,res);
 if(cut&&file+u.search===cut)return req.socket.destroy();
 if(!MIME[path.extname(file)]||file.split('/').some(x=>x.startsWith('.')))return res.writeHead(404).end();
 let body;try{body=published(file)}catch{return res.writeHead(404).end()}
 // Une adresse datée peut être gardée sans revalidation par le navigateur ou un relais : c'est elle qui doit changer.
 res.writeHead(200,{'Content-Type':MIME[path.extname(file)],'Cache-Control':u.searchParams.has('v')?'public, max-age=3600':'no-cache'}).end(body);
});
const until=async(page,run,arg)=>{for(const end=Date.now()+20000;;await new Promise(r=>setTimeout(r,80))){if(await page.evaluate(run,arg))return;if(Date.now()>end)throw Error('Délai dépassé : '+run)}};
const pass=name=>console.log('PASS '+name),saved=(page,cache)=>page.evaluate(async cache=>{const c=await caches.open(cache),out={};for(const r of await c.keys())if(/v3-connected-auth|daily-menu|v3-connected\.html/.test(r.url)){const d=await crypto.subtle.digest('SHA-256',await (await c.match(r)).arrayBuffer());const u=new URL(r.url);out[u.pathname.split('/').pop()+u.search]=[...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,'0')).join('')}return out},cache);
const served=(page,url)=>page.evaluate(async url=>{const r=await fetch('./'+url).catch(()=>null);return r?.ok?r.text():null},url);
(async()=>{let browser;try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1']});
 // Sans interception des requêtes, qui couperait le cache HTTP du navigateur.
 const plain={newContext:async o=>{const c=await browser.newContext(o);c.route=c.routeWebSocket=async()=>{};return c}};
 const oldAuth=authOf(before('v3-connected.html').toString()),newAuth=authOf(now('v3-connected.html').toString()),oldCache=cacheOf(before),newCache=cacheOf(now);
 assert.notEqual(sha(before(AUTH)),sha(now(AUTH_NOW)),'ce lot change bien ce fichier');
 // D'abord sans service worker : le cache HTTP seul.
 {published=before;const {page,context}=await fixture.open(plain,origin,390,'fb_admin');assert.equal(await served(page,oldAuth),before(AUTH).toString());published=now;await page.reload();await page.waitForFunction(()=>window.RestoSupabaseReady===true);
  assert.ok(await served(page,newAuth)===now(AUTH_NOW).toString(),'page rechargée : elle exécute encore l’ancien script, gardé sous la même adresse');await context.close();pass('sans service worker : la page rechargée reçoit le nouveau script');}
 assert.notEqual(newCache,oldCache,'nom de cache déjà publié');
 for(const base of ['','/RestoManager']){
  published=before;cut='';const {page,context,errors}=await fixture.open(plain,origin,390,'fb_admin',{serviceWorkers:'allow',basePath:base});await page.evaluate(()=>window.RestoScreens.show('tables'));
  await until(page,async()=>Boolean((await navigator.serviceWorker.getRegistration('./'))?.active));assert.equal((await saved(page,oldCache))[oldAuth],sha(before(AUTH)));
  // Fichiers du menu : gardés par le cache HTTP comme s'ils avaient déjà servi.
  const oldMenu=['daily-menu-host.mjs','daily-menu.css','daily-menu.mjs','daily-menu-model.mjs','daily-menu-icons.mjs'].map(f=>'ui/daily-menu/'+f+'?v=rm173-lot2c3');for(const f of oldMenu)assert.equal(await served(page,f),before(f.split('?')[0]).toString());
  const tab=await context.newPage();await tab.goto(origin+base+'/v3-connected.html');await tab.waitForFunction(()=>window.RestoSupabaseReady===true);const welcome=tab.locator('#restoTourWelcome');if(await welcome.isVisible())await tab.getByRole('button',{name:'Plus tard',exact:true}).click();await tab.evaluate(()=>{window.RestoScreens.show('tables');window.__kept=true});

  published=now;await page.evaluate(async()=>(await navigator.serviceWorker.getRegistration('./')).update());await until(page,async()=>Boolean((await navigator.serviceWorker.getRegistration('./'))?.waiting));
  const kept=await saved(page,oldCache),fresh=await saved(page,newCache);
  assert.equal(kept[oldAuth],sha(before(AUTH)),'le cache de la version ouverte n’est pas réécrit par la nouvelle');assert.equal(kept['v3-connected.html'],sha(before('v3-connected.html')));
  assert.equal(fresh[flat(newAuth)],sha(now(AUTH_NOW)));assert.equal(fresh['v3-connected.html'],sha(now('v3-connected.html')));assert.ok(fresh[oldAuth],'ancienne adresse toujours servie');assert.deepEqual(Object.keys(fresh).filter(x=>/daily-menu/.test(x)),[],'éteint : aucun fichier du menu enregistré');
  pass('nouvelle version en attente : deux caches distincts, celui de l’onglet ouvert reste à l’octet '+(base||'/'));

  await page.evaluate(()=>void window.RestoAppRefresh.request({kind:'update'}));await page.waitForURL(u=>u.searchParams.has('refresh'),{timeout:20000});await page.waitForFunction(()=>window.RestoSupabaseReady===true);
  const refs=await page.evaluate(()=>[...document.querySelectorAll('[src*="v3-connected-auth.js"],[href*="v3-connected-auth.js"]')].map(x=>x.getAttribute('src')||x.getAttribute('href')));assert.deepEqual(refs,[newAuth,newAuth]);
  assert.equal(await served(page,newAuth),now(AUTH_NOW).toString(),'le script reçu est le nouveau, malgré le cache HTTP');
  const host=/ui\/daily-menu\/daily-menu-host\.mjs\?v=[\w.-]+/.exec(now(AUTH_NOW))[0],css='ui/daily-menu/'+/daily-menu\.css\?v=[\w.-]+/.exec(now('ui/daily-menu/daily-menu-host.mjs'))[0];
  for(const f of [host,css,...oldMenu.slice(2)])assert.equal(await served(page,f),now(f.split('?')[0]).toString(),f+' : contenu de cette version');
  assert.equal(await page.locator('#manageDailyMenu').count(),0);assert.equal(await tab.evaluate(()=>window.__kept),true,'l’autre onglet n’est pas rechargé');
  pass('mise à jour demandée : page, script et fichiers du menu viennent tous de la nouvelle version '+(base||'/'));

  // Ancien onglet, nouvelle version active : son adresse répond encore ; coupée, le nouveau cache la sert ; jamais un autre fichier.
  assert.ok(await served(tab,oldAuth));cut=newAuth;assert.equal(await page.evaluate(async u=>{const r=await fetch('./'+u,{cache:'no-store'});return r.ok?r.text():null},newAuth),now(AUTH_NOW).toString(),'coupure : copie exacte');cut='';
  await context.setOffline(true);down=true;server.closeAllConnections();await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>Boolean(window.RestoNotifications));assert.equal(await page.evaluate(()=>document.querySelector('script[src*="v3-connected-auth.js"]').getAttribute('src')),newAuth);
  const offline=()=>page.evaluate(async u=>{const r=await fetch('./'+u,{cache:'no-store'}).catch(()=>null);return r?.ok?r.text():null},host);assert.equal(await offline(),now(host.split('?')[0]).toString(),'hors ligne : copie exacte');
  await page.evaluate(async u=>{for(const k of await caches.keys())await (await caches.open(k)).delete(new URL(u,location.href).href)},host);assert.ok(await offline()===null,'absent : une erreur, jamais l’ancien module');await tab.reload({waitUntil:'domcontentloaded'});await tab.waitForFunction(()=>Boolean(window.RestoNotifications));
  down=false;await context.setOffline(false);assert.deepEqual(errors,[]);pass('ancien onglet, coupure et redémarrage hors ligne '+(base||'/'));await context.close();
 }
 assert.ok(!asked.some(f=>/daily-menu/.test(f)&&!/rm173-lot2c[34]$/.test(f)));
}finally{await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r))}})().catch(e=>{console.error('FAIL '+e.stack);process.exitCode=1});
