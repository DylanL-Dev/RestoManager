'use strict';
/* LF-OPS-P0 (#404) — « Je l’accompagne » dans le Coup de feu réel de `v3-connected.html`.
 * Serveur Supabase SIMULÉ dans le processus (aucun réseau externe, données fictives) qui
 * applique le contrat proposé express_claim_v1 / express_claims_v1 (exclusivité, version,
 * révision). Deux contextes navigateur = deux appareils du Restaurant partagé.
 * Vérifie : absence de bouton sans contrat serveur, acquisition, visibilité sur l’autre
 * appareil, refus concurrent, annulation, hors ligne sans écriture, captures PC/tablette/mobile,
 * clair/sombre et plein écran. */
const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),path=require('node:path');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..');
const out=process.env.BROWSER_ARTIFACTS||path.join(root,'test-results/lf-ops-p0-accompagne');
const iso='2032-11-08',clock=new Date(iso+'T18:44:00Z');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const owned=row=>({...row,restaurant_id:'fixture-lf'});
let rows,revision,sequence,writes,claims,escort;
function reset(){
 const row=(room,name)=>({id:id(room),guest_name:name,hotel_room:String(room),party_size:2,
  starts_at:iso+'T18:48:00Z',ends_at:iso+'T20:18:00Z',status:'confirmed',notes:'',edit_version:id(room+1000),walkin_type:null,seated_at:null});
 rows=[row(214,'Dupont fictif'),row(215,'Martin fictif')];revision=0;sequence=0;writes=[];claims=new Map();escort=true;
}
const tables=[4,9,21].map(n=>({id:id(n),label:'Table '+n,seats:2,active:true,room_id:id(1)}));
const assignments=()=>[{reservation_id:id(214),table_id:id(21)},{reservation_id:id(215),table_id:id(4)}].map(owned);
function snapshot(){
 return {revision:String(revision),syncSequence:++sequence,
  capabilities:{reservation_edits:4,booking_recovery:1,snapshot:1,express_service:1,express_service_v2:1,...(escort?{express_escort_hold:1}:{})},
  hours:owned({lunch_enabled:true,lunch_start:'12:00:00',lunch_end:'14:00:00',dinner_enabled:true,dinner_start:'19:00:00',dinner_end:'23:00:00',duration:90,arrival_limit_percent:70}),
  rooms:[owned({id:id(1),name:'Salle principale',active:true})],tables:tables.map(owned),reservations:rows.map(owned),assignments:assignments(),holds:[],serviceClosures:[],fusionLinks:[]};
}
// Même décision que la proposition SQL (verrou + révision + version + exclusivité).
function rpc(name,args){
 const fail=(code,message,details='')=>({data:null,error:{code,message,details}});
 if(name==='express_claims_v1'){
  return {data:{revision:String(revision),claims:[...claims].map(([reservation_id,c])=>({reservation_id,holder:'staff',own:c.device===args.p_device}))},error:null};
 }
 if(name!=='express_claim_v1')return fail('PGRST202','Fonction absente du serveur simulé : '+name);
 writes.push(args.p_action);
 if(args.p_revision!==String(revision))return fail('40001','Le service a changé.','STALE_VERSION');
 const target=rows.find(row=>row.id===args.p_reservation_id);
 if(!target)return fail('42501','Réservation indisponible.','FORBIDDEN');
 if(target.edit_version!==args.p_version)return fail('40001','La réservation a changé.','STALE_VERSION');
 if(args.p_action==='cancel-claim'){
  if(claims.get(target.id)?.device===args.p_device){claims.delete(target.id);revision++;}
  return {data:{reservation_id:target.id,status:'released'},error:null};
 }
 const held=claims.get(target.id);
 if(held&&held.device!==args.p_device)return fail('23514','Un autre poste accompagne ce client.','CLAIMED_ELSEWHERE');
 claims.set(target.id,{device:args.p_device});revision++;
 return {data:{reservation_id:target.id,status:'claimed'},error:null};
}
const bridge=`
export async function requireStaff(){return {user:{id:'fictional-user'},profile:{role:'fb_admin',active:true,display_name:'Équipe fictive',restaurant_id:'fixture-lf'}}}
export async function loadSharedService(){return window.__lfSnapshot()}
export async function subscribeSharedService(onSnapshot,onError,onConnection){const apply=async()=>{onConnection(true);onSnapshot(await loadSharedService());};window.addEventListener('fixture:push',apply);window.addEventListener('online',apply);await apply();return ()=>{}}
function query(){const q={then:(yes,no)=>Promise.resolve({data:[],error:null}).then(yes,no)};for(const name of ['select','eq','order','limit','range','in','is','single','maybeSingle','gte','lte'])q[name]=()=>q;return q}
export const supabase={from:query,rpc:async(name,args)=>{if(name==='reception_reservations_v1')return {data:null,error:{code:'PGRST202'}};if(name==='booking_draft_v3')return {data:{tables:[],holds:[],seconds:180},error:null};if(navigator.onLine===false)throw new TypeError('Failed to fetch');return window.__lfRpc(name,args);},auth:{getUser:async()=>({data:{user:{id:'fictional-user'}}}),signOut:async()=>({error:null})},removeChannel:async()=>{},channel:()=>({on(){return this},subscribe(){return this}})};`;
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.json':'application/json','.woff2':'font/woff2'};
const server=http.createServer((req,res)=>{
 const file=decodeURIComponent(new URL(req.url,'http://localhost').pathname).slice(1);
 if(req.method!=='GET'||file.split('/').some(part=>part.startsWith('.')))return res.writeHead(404).end();
 if(file==='supabase-service-bridge.js')return res.writeHead(200,{'Content-Type':'text/javascript'}).end(bridge);
 fs.readFile(path.join(root,file),(error,value)=>error?res.writeHead(404).end():res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'}).end(value));
});
let origin,browser;const external=[],errors=[];
const pages=new Set();
async function open({viewport={width:1280,height:900},scheme='light',device}={}){
 const context=await browser.newContext({...(device||{viewport}),colorScheme:scheme,serviceWorkers:'block',timezoneId:'Europe/Paris'});
 await context.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin!==origin||route.request().method()!=='GET'){external.push(url.href);return route.abort();}
  return route.continue();
 });
 await context.routeWebSocket('**/*',ws=>ws.close());
 const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
 await page.addInitScript(theme=>{try{localStorage.setItem('restomanager-theme',theme)}catch(_){}},scheme);
 await page.exposeFunction('__lfSnapshot',()=>snapshot());
 await page.exposeFunction('__lfRpc',async(name,args)=>{const result=rpc(name,args);if(name==='express_claim_v1'&&!result.error)setTimeout(push,0);return result;});
 await page.clock.install({time:clock});await page.goto(origin+'/v3-connected.html');
 await page.waitForFunction(()=>window.RestoSharedDataLoaded===true&&window.RestoSupabaseReady===true&&!!window.RestoPlacement);
 pages.add(page);
 return {context,page};
}
// Révision publiée : tous les appareils relisent l’instantané (comme restaurant_service_changes).
async function push(){for(const page of pages)if(!page.isClosed())await page.evaluate(()=>window.dispatchEvent(new Event('fixture:push'))).catch(()=>{});}
const express=page=>page.locator('#rmExpress');
async function enter(page){
 const account=page.locator('#mobileAccountToggle');
 const touch=await account.isVisible();
 if(touch)await account.click();
 const scope=page.locator(touch?'#mobileAccountMenu':'.sidebar');
 await scope.getByRole('button',{name:'Mode Coup de feu',exact:true}).press('Enter');
 await express(page).waitFor();
}
async function select(page,room){
 const view=express(page);
 await view.getByRole('searchbox').fill(room);
 await view.locator('[data-arrivals]').getByRole('button',{name:new RegExp(`Ch. ${room}`)}).first().click();
}
const claimButton=page=>express(page).locator('[data-action=live-claim]');
async function shot(page,name){fs.mkdirSync(out,{recursive:true});await page.screenshot({path:path.join(out,name+'.png')});}
async function test(name,fn){reset();await fn();console.log('PASS '+name)}

(async()=>{
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch();
  await test('sans contrat serveur : aucun bouton, explication, aucune écriture',async()=>{
   escort=false;
   const {context,page}=await open();
   assert.equal(await page.evaluate(()=>window.RestoPlacement.capabilities().escortHold),false);
   await enter(page);await select(page,'214');
   await express(page).getByText('Prise en charge partagée « Je l’accompagne » non activée').waitFor();
   assert.equal(await claimButton(page).count(),0);
   assert.equal(await express(page).locator('[data-action=handoff]').count(),0,'jamais le Set local de la simulation');
   assert.deepEqual(writes,[]);
   await shot(page,'01-pc-clair-sans-contrat');
   pages.delete(page);await context.close();
  });
  await test('deux appareils : acquisition exclusive, visibilité, refus, annulation',async()=>{
   const A=await open(),B=await open({viewport:{width:834,height:1112}});
   await enter(A.page);await enter(B.page);
   await select(A.page,'214');await select(B.page,'214');
   await claimButton(A.page).filter({hasText:'Je l’accompagne'}).waitFor();
   assert.equal(await claimButton(A.page).isEnabled(),true);
   await claimButton(A.page).click();
   await claimButton(A.page).filter({hasText:'Je ne l’accompagne plus'}).waitFor();
   await express(A.page).getByText('Vous l’accompagnez · les autres postes le voient.').waitFor();
   assert.equal(await claimButton(A.page).getAttribute('aria-pressed'),'true');
   assert.equal(claims.size,1);
   await express(B.page).getByText('Un autre poste accompagne ce client.').waitFor();
   assert.equal(await claimButton(B.page).count(),0,'aucun bouton sur l’autre appareil');
   assert.equal(await express(B.page).locator('[data-suggestions] button').count(),0,'aucune suggestion d’installation concurrente');
   await shot(A.page,'02-pc-clair-pris-en-charge');
   await shot(B.page,'03-tablette-clair-autre-poste');
   // Concurrence directe (appui simultané hors interface) : refus serveur, état inchangé.
   const code=await B.page.evaluate(async(rid)=>{const row=window.RestoSharedReservations.find(r=>r.id===rid);
    try{await window.RestoPlacement.claim({reservationId:rid,version:row.editVersion,action:'accompany'});return 'ok'}catch(e){return e.code}},id(214));
   assert.equal(code,'CLAIMED_ELSEWHERE');
   assert.equal(claims.size,1);
   // Annulation par le titulaire : libre partout.
   await claimButton(A.page).click();
   await claimButton(A.page).filter({hasText:'Je l’accompagne'}).waitFor();
   await claimButton(B.page).filter({hasText:'Je l’accompagne'}).waitFor();
   assert.equal(claims.size,0);
   // Rechargement : la prise en charge est lue sur le serveur, pas sur l’appareil.
   await claimButton(B.page).click();
   await A.page.reload();await A.page.waitForFunction(()=>window.RestoSupabaseReady===true&&!!window.RestoPlacement);
   await enter(A.page);await select(A.page,'214');
   await express(A.page).getByText('Un autre poste accompagne ce client.').waitFor();
   await B.page.reload();await B.page.waitForFunction(()=>window.RestoSupabaseReady===true&&!!window.RestoPlacement);
   await enter(B.page);await select(B.page,'214');
   await claimButton(B.page).filter({hasText:'Je ne l’accompagne plus'}).waitFor();
   for(const item of [A,B]){pages.delete(item.page);await item.context.close();}
  });
  await test('hors ligne : aucune prise en charge possible, aucune écriture',async()=>{
   const {context,page}=await open();
   await enter(page);await select(page,'215');
   await claimButton(page).filter({hasText:'Je l’accompagne'}).waitFor();
   await context.setOffline(true);
   await page.evaluate(()=>window.dispatchEvent(new Event('offline')));
   // Hors ligne, la fiche passe en consultation : le bouton disparaît ou reste inactif.
   await page.waitForFunction(()=>{const b=document.querySelector('#rmExpress [data-action=live-claim]');return !b||b.disabled;});
   await shot(page,'07-tablette-hors-ligne');
   assert.deepEqual(writes,[]);
   await context.setOffline(false);
   pages.delete(page);await context.close();
  });
  await test('mobile sombre et plein écran : lisible, cible tactile ≥ 44 px',async()=>{
   const {context,page}=await open({scheme:'dark',device:{viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2}});
   await enter(page);await select(page,'214');
   const button=claimButton(page);await button.waitFor();
   const box=await button.boundingBox();
   assert.ok(box.height>=44,'hauteur '+box.height);
   await shot(page,'04-mobile-sombre');
   await button.click();await button.filter({hasText:'Je ne l’accompagne plus'}).waitFor();
   await shot(page,'05-mobile-sombre-pris-en-charge');
   pages.delete(page);await context.close();
   const full=await open({scheme:'dark',viewport:{width:1920,height:1080}});
   await enter(full.page);await select(full.page,'214');
   await express(full.page).getByText('Un autre poste accompagne ce client.').waitFor();
   const contrast=await full.page.evaluate(()=>{const el=document.querySelector('.rmExpressClaimOther');const s=getComputedStyle(el);return [s.color,s.backgroundColor];});
   assert.notEqual(contrast[0],contrast[1]);
   await shot(full.page,'06-plein-ecran-sombre-autre-poste');
   pages.delete(full.page);await full.context.close();
  });
  assert.deepEqual(external,[],'aucune requête externe');
  assert.deepEqual(errors,[],'aucune erreur JavaScript de page');
 }catch(error){console.error(error);process.exitCode=1}
 finally{await browser?.close();server.close()}
})();
