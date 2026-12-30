'use strict';
// RM-RELEASE-05-MENU-MOBILE — menu du compte (#mobileAccountMenu) sur téléphone.
// Données 100 % fictives, aucun appel réseau externe, aucune écriture.
const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),path=require('node:path');
const {chromium}=require('playwright');
const ops05=require('../fixtures/rm-ops-05.cjs');
const root=path.resolve(__dirname,'../..');
const out=process.env.BROWSER_ARTIFACTS||path.join(root,'test-results/rm-mobile-account-menu');
const label=process.env.MENU_CAPTURE_LABEL||'apres';
const tenant='fixture-menu-a';
const bridge=`
export async function requireStaff(){return {user:{id:window.__menuTenant+'-user'},profile:{role:window.__menuRole,active:true,display_name:window.__menuName,restaurant_id:window.__menuTenant}}}
export async function loadSharedService(){return window.__menuSnapshot()}
export async function subscribeSharedService(onSnapshot,onError,onConnection){onConnection(true);onSnapshot(await loadSharedService());return ()=>{}}
function query(table){let single=false;const hours={duration:90,weekly_schedule:null,lunch_enabled:true,lunch_start:'12:00',lunch_end:'14:30',dinner_enabled:true,dinner_start:'19:00',dinner_end:'21:30'};const q={then:(yes,no)=>Promise.resolve({data:window.__menuDedicatedReception&&table==='restaurant_hours'?(single?hours:[hours]):[],error:null}).then(yes,no)};for(const name of ['select','eq','order','limit','range','in','is','gte','lte'])q[name]=()=>q;q.single=q.maybeSingle=()=>{single=true;return q};return q}
export const supabase={from:query,rpc:async (name,args={})=>{if(name==='reception_reservations_v1')return window.__menuDedicatedReception?{data:[],error:null}:{data:null,error:{code:'PGRST202'}};
if(window.__menuDedicatedReception&&name==='reception_notifications_v1')return {data:[],error:null};
if(window.__menuDedicatedReception&&name==='service_sync_state_v1')return {data:{revision:'1',server_time:new Date().toISOString(),capabilities:{reservation_edits:4,booking_recovery:1,snapshot:1}},error:null};
if(window.__menuDedicatedReception&&name==='guest_mentions_read_v1')return {data:null,error:{code:'PGRST202'}};
// #395: on the exact approved DEV origin, the authenticated manager's read-only
// projection/probe may run while the account menu opens. Deliberately model missing
// contracts, and keep every unexpected RPC (including any mutation) failing the test.
if(location.origin==='https://dev.livefloor.fr'&&window.__menuRole==='fb_admin'){
 if(name==='guest_mentions_read_v1'&&Object.keys(args).length===1&&Array.isArray(args.p_ids)&&args.p_ids.length===0){await window.__menuRead(name);return {data:[],error:null};}
 if(name==='rm384_room_states_v1'&&Object.keys(args).sort().join(',')==='p_day,p_key'&&/^\\d{4}-\\d{2}-\\d{2}$/.test(args.p_day)&&['lunch','dinner'].includes(args.p_key)){await window.__menuRead(name);return {data:null,error:{code:'PGRST202'}};}
}
await window.__menuWrite(name);throw Error('Unexpected write')},auth:{getUser:async()=>({data:{user:{id:window.__menuTenant+'-user'}}}),signOut:async()=>({error:null})},removeChannel:async()=>{},channel:()=>({on(){return this},subscribe(){return this}})};`;
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.json':'application/json'};
const server=http.createServer((req,res)=>{
 const file=decodeURIComponent(new URL(req.url,'http://localhost').pathname).slice(1);
 if(req.method!=='GET'||file.split('/').some(part=>part.startsWith('.')))return res.writeHead(404).end();
 if(file==='supabase-service-bridge.js')return res.writeHead(200,{'Content-Type':'text/javascript'}).end(bridge);
 fs.readFile(path.join(root,file),(error,value)=>error?res.writeHead(404).end():res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'}).end(value));
});
const writes=[],reads=[],external=[],errors=[];
let origin,browser;

async function openPage({width,height=width<700?740:950,role='fb_admin',theme='light',name='Équipe fictive',devAlias=false,dedicatedReception=false}){
 const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,serviceWorkers:'block',hasTouch:width<1100,isMobile:width<700,timezoneId:'Europe/Paris'});
 const pageOrigin=devAlias?'https://dev.livefloor.fr':origin;
 await context.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin!==pageOrigin||route.request().method()!=='GET'){external.push(url.pathname);return route.abort();}
  if(!devAlias)return route.continue();
  // Serve the exact DEV hostname entirely from local fixtures; never contact the live host.
  const file=decodeURIComponent(url.pathname).slice(1);
  if(file.split('/').some(part=>part.startsWith('.')))return route.fulfill({status:404});
  if(file==='supabase-service-bridge.js')return route.fulfill({contentType:'text/javascript',body:bridge});
  return route.fulfill({path:path.join(root,file),contentType:mime[path.extname(file)]||'application/octet-stream'}).catch(()=>route.fulfill({status:404}));
 });
 await context.routeWebSocket('**/*',ws=>ws.close());
 const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));
 await page.addInitScript(({role,tenant,theme,name,dedicatedReception})=>{
  window.__menuRole=role;window.__menuTenant=tenant;window.__menuName=name;window.__menuDedicatedReception=dedicatedReception;
  try{localStorage.setItem('restomanager_v3_theme',theme);}catch{}
 },{role,tenant,theme,name,dedicatedReception});
 await page.exposeFunction('__menuSnapshot',()=>{const s=ops05.connectedSnapshot(ops05.service(),tenant,1);s.capabilities.express_operations=1;return s;});
 await page.exposeFunction('__menuWrite',name=>writes.push(name));
 await page.exposeFunction('__menuRead',name=>reads.push(name));
 await page.clock.setFixedTime(new Date(ops05.clock));
 await page.goto(pageOrigin+'/v3-connected.html?tables=historique&reception=historique');
 if(dedicatedReception){
  await page.waitForFunction(()=>Boolean(window.RestoReceptionSpace)&&!document.getElementById('integrationLoading'));
  await page.locator('#rmConnectedReception').waitFor({state:'visible'});
 }else await page.waitForFunction(()=>window.RestoSharedDataLoaded===true);
 await page.evaluate(theme=>{document.documentElement.dataset.theme=theme;},theme);
 const welcome=page.locator('#restoTourWelcome');
 if(await welcome.isVisible()&&await welcome.getAttribute('inert')===null)await page.getByRole('button',{name:'Plus tard',exact:true}).click();
 return {context,page};
}

const geometry=page=>page.evaluate(()=>{
 const menu=document.getElementById('mobileAccountMenu');
 const rect=el=>el.getBoundingClientRect();
 const visible=el=>el&&!el.hidden&&el.getClientRects().length>0;
 const buttons=[...menu.querySelectorAll('button')].filter(visible);
 const css=getComputedStyle(menu);
 return {
  menu:rect(menu).toJSON(),viewport:{w:innerWidth,h:innerHeight},
  scrollable:menu.scrollHeight>menu.clientHeight+1,overflowY:css.overflowY,
  horizontalOverflow:menu.scrollWidth>menu.clientWidth+1||document.documentElement.scrollWidth>innerWidth,
  toggle:rect(document.getElementById('mobileAccountToggle')).toJSON(),
  bottomNav:(n=>n&&n.getClientRects().length?rect(n).toJSON():null)(document.querySelector('.mobileBottomNav')),
  buttons:buttons.map(b=>({id:b.id,cls:b.className,text:b.textContent.trim(),...rect(b).toJSON(),
   clipped:b.scrollWidth>b.clientWidth+1})),
  order:[...menu.children].filter(visible).map(el=>el.id||el.className)
 };
});

function checkLayout(g,{width,expectLaunchers=true}){
 const where=`${width}px`;
 // Le menu reste ancré sous le bouton profil, en haut à droite, dans l'écran.
 assert.ok(g.menu.right<=g.viewport.w-8&&g.menu.left>=8,`${where}: menu hors écran`);
 assert.ok(Math.abs(g.menu.top-g.toggle.bottom)<30,`${where}: menu détaché du bouton profil`);
 assert.ok(!g.horizontalOverflow,`${where}: défilement horizontal`);
 for(const b of g.buttons){
  assert.ok(b.height>=44,`${where}: cible tactile < 44 px (${b.text} ${b.height})`);
  assert.ok(!b.clipped,`${where}: libellé tronqué (${b.text})`);
 }
 // Aucun bouton ne touche le suivant (8 px mini, séparateurs compris).
 const sorted=[...g.buttons].sort((a,b)=>a.top-b.top);
 for(let i=1;i<sorted.length;i++)assert.ok(sorted[i].top-sorted[i-1].bottom>=6,`${where}: ${sorted[i-1].text} touche ${sorted[i].text}`);
 const find=re=>g.buttons.find(b=>re.test(b.text));
 const live=find(/^Live Floor$/),rush=find(/^Mode Coup de feu$/),refresh=find(/^Actualiser/),logout=find(/^Se déconnecter$/);
 assert.ok(refresh&&logout,`${where}: actions du compte absentes`);
 if(expectLaunchers){
  assert.ok(live&&rush,`${where}: Live Floor / Coup de feu absents`);
  // Les accès écrans sont nettement séparés des actions du compte.
  assert.ok(refresh.top-rush.bottom>=16,`${where}: Coup de feu trop proche de Actualiser (${refresh.top-rush.bottom})`);
 }
 assert.ok(g.menu.bottom<=g.viewport.h,`${where}: menu coupé en bas de l'écran`);
}

(async()=>{
 fs.mkdirSync(out,{recursive:true});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
 const report=[];
 try{
  // DEV custom domain, not only localhost: both original launchers must mount.
  for(const theme of ['light','dark'])for(const width of [390,834,1280]){
   const {context,page}=await openPage({width,theme,devAlias:true});
   const mobile=width<=900;
   if(mobile)await page.locator('#mobileAccountToggle').click();
   const menu=page.locator(mobile?'#mobileAccountMenu':'.sidebar');
   const live=menu.getByRole('button',{name:'Live Floor',exact:true});
   const rush=menu.getByRole('button',{name:'Mode Coup de feu',exact:true});
   await live.waitFor({state:'visible',timeout:5000});
   await rush.waitFor({state:'visible',timeout:5000});
   for(const entry of [live,rush]){
    const g=await entry.evaluate(el=>{const icon=el.querySelector('svg'),text=el.querySelector('span');return {width:icon?.getBoundingClientRect().width,height:icon?.getBoundingClientRect().height,iconY:icon?.getBoundingClientRect().y+icon?.getBoundingClientRect().height/2,textY:text?.getBoundingClientRect().y+text?.getBoundingClientRect().height/2,iconRight:icon?.getBoundingClientRect().right,textLeft:text?.getBoundingClientRect().left,display:getComputedStyle(el).display}});
    assert.ok(g.width>=20&&g.width<=22&&g.height>=20&&g.height<=22,JSON.stringify(g));
    assert.ok(Math.abs(g.iconY-g.textY)<=2&&g.iconRight<g.textLeft,'icon and text not horizontal');
   }
   assert.equal(await page.locator('.sidebarMeta').textContent().then(t=>t.includes('RestoManager')),false);
   await rush.click();await page.locator('#rmExpress').waitFor({state:'visible'});await page.locator('#rmExpress [data-action="close"]').click();
   await page.locator('#rmExpress').waitFor({state:'hidden'});
   if(mobile)await page.locator('#mobileAccountToggle').click();
   await live.click();await page.waitForFunction(()=>window.RestoScreens.current()==='live-floor');
   // Live Floor intentionally overlays the Restaurant account menu on every device.
   // Assert the underlying navigation state, then use browser Back to verify restoration.
   const liveButton=menu.locator('.rmLiveFloorLaunch');
   assert.equal(await liveButton.getAttribute('aria-current'),'page');
   await page.goBack();
   await page.waitForFunction(()=>window.RestoScreens.current()==='tables');
   assert.equal(await liveButton.getAttribute('aria-current'),null);
   if(mobile)await page.locator('#mobileAccountToggle').click();
   await live.waitFor({state:'visible',timeout:5000});
   await context.close();
  }
  // The legacy fallback deliberately retains consultation; only the real dedicated Reception must hide both launchers.
 const denied=await openPage({width:390,role:'reception',devAlias:true,dedicatedReception:true});
  await denied.page.locator('#mobileAccountToggle').click();
  assert.ok(await denied.page.locator('#mobileAccountMenu .rmLiveFloorLaunch').isHidden());
  assert.ok(await denied.page.locator('#mobileAccountMenu .rmExpressLaunch').isHidden());
  await denied.context.close();
  console.log('PASS DEV alias restaurant navigation 390/834/1280 light/dark; Reception denied');

  for(const theme of ['light','dark'])for(const width of [320,360,390,430]){
   const {context,page}=await openPage({width,theme});
   const toggle=page.locator('#mobileAccountToggle');
   await toggle.click();
   const menu=page.locator('#mobileAccountMenu');
   await menu.getByRole('button',{name:'Mode Coup de feu',exact:true}).waitFor();
   await menu.getByRole('button',{name:'Live Floor',exact:true}).waitFor();
   const g=await geometry(page);
   await page.screenshot({path:path.join(out,`menu-${label}-${width}-${theme}.png`),animations:'disabled'});
   if(label!=='avant'){
    checkLayout(g,{width});
    // « Se déconnecter » garde sa couleur d'alerte dans les deux thèmes.
    const [r,gr]=await page.locator('#mobileAccountLogout').evaluate(b=>getComputedStyle(b).color.match(/\d+/g).map(Number));
    assert.ok(r>gr+40,`${width}px ${theme}: Se déconnecter sans couleur d'alerte`);
    // Ordre DOM et contrat existant préservés (Coup de feu juste avant Actualiser).
    assert.equal(await menu.getByRole('button',{name:'Mode Coup de feu',exact:true}).evaluate(b=>b.nextElementSibling.id),'mobileAccountRefresh');
    assert.equal(await toggle.getAttribute('aria-expanded'),'true');
    // Échap ferme et rend le focus au bouton profil.
    await page.keyboard.press('Escape');
    assert.ok(await menu.isHidden());
    assert.equal(await page.evaluate(()=>document.activeElement.id),'mobileAccountToggle');
    // Un toucher hors du menu le ferme ; la barre de navigation inférieure reste visible.
    await toggle.click();await page.mouse.click(10,g.viewport.h/2);
    assert.ok(await menu.isHidden());
    assert.ok(g.bottomNav&&g.bottomNav.bottom<=g.viewport.h+1,`${width}px: navigation inférieure masquée`);
   }
   report.push({width,theme,buttons:g.buttons.map(b=>`${b.text}:${Math.round(b.height)}px`).join(' | '),menuHeight:Math.round(g.menu.height)});
   await context.close();
  }
  if(label!=='avant'){
   // Écran court + libellés longs : le menu défile sans masquer les commandes.
   const longName='Brasserie fictive du Grand Hôtel des Terrasses — équipe de salle du soir';
   const {context,page}=await openPage({width:320,height:400,name:longName});
   await page.locator('#mobileAccountToggle').click();
   await page.locator('#mobileAccountMenu').getByRole('button',{name:'Mode Coup de feu',exact:true}).waitFor();
   const g=await geometry(page);
   assert.ok(g.scrollable&&['auto','scroll'].includes(g.overflowY),'écran court : le menu doit défiler');
   assert.ok(g.menu.bottom<=g.viewport.h,'écran court : menu coupé');
   checkLayout({...g,buttons:g.buttons},{width:320});
   const logout=page.locator('#mobileAccountLogout');await logout.scrollIntoViewIfNeeded();
   assert.ok(await logout.isVisible());
   const box=await logout.boundingBox();assert.ok(box.y+box.height<=400,'Se déconnecter inaccessible');
   await page.screenshot({path:path.join(out,`menu-${label}-320x400-long.png`),animations:'disabled'});
   await context.close();
   // Réception : droits inchangés, menu toujours lisible.
   const rec=await openPage({width:390,role:'reception'});
   await rec.page.locator('#mobileAccountToggle').click();
   await rec.page.locator('#mobileAccountLogout').waitFor();
   assert.equal(await rec.page.locator('#mobileAccountRole').textContent(),'Espace Réception');
   checkLayout(await geometry(rec.page),{width:390,expectLaunchers:false});
   await rec.page.screenshot({path:path.join(out,`menu-${label}-390-reception.png`),animations:'disabled'});
   await rec.context.close();
   // Tablette et PC : non-régression (tablette = menu compact ; PC = barre latérale, pas de bouton profil).
   for(const width of [834,1280]){
    const {context,page}=await openPage({width});
    const toggle=page.locator('#mobileAccountToggle');
    if(width<=900){await toggle.click();checkLayout(await geometry(page),{width});}
    else{assert.ok(await toggle.isHidden());assert.ok(await page.locator('.sidebar .rmExpressLaunch').isVisible());}
    await page.screenshot({path:path.join(out,`menu-${label}-${width}.png`),animations:'disabled'});
    await context.close();
   }
  }
  console.table(report);
  assert.ok(reads.includes('rm384_room_states_v1')&&reads.includes('guest_mentions_read_v1'),'approved DEV manager read-only contracts exercised');
  assert.deepEqual(writes,[]);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
  console.log(`PASS menu compte mobile (${label}) : 320/360/390/430 clair et sombre`+(label==='avant'?'':', écran court, Réception, tablette et PC'));
 }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
