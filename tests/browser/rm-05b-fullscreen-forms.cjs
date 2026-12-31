'use strict';
// RM-05B-FULLSCREEN-FIX — Live Floor plein écran : fiches accessibles et une seule silhouette par table.
// Service et plan fictifs (tests/fixtures/rm-ops-05.cjs), aucun réseau externe, aucune donnée réelle.
// Les écritures « confirmées » sont reçues par la fixture locale uniquement.
const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),path=require('node:path');
const {chromium}=require('playwright');
const ops05=require('../fixtures/rm-ops-05.cjs');
const root=path.resolve(__dirname,'../..');
const out=process.env.BROWSER_ARTIFACTS||path.join(root,'test-results/rm-05b-fullscreen-forms');
const tenant='fixture-ops-a';
let state,calls=[],revision=0,origin,browser;
const errors=[],external=[];

const bridge=`
export async function requireStaff(){return {user:{id:'fixture-user'},profile:{role:'fb_admin',active:true,display_name:'Équipe fictive',restaurant_id:window.__fixtureVenue||'${tenant}'}}}
export async function loadSharedService(){return window.__snapshot()}
export async function subscribeSharedService(onSnapshot,onError,onConnection){const apply=async()=>onSnapshot(await loadSharedService());window.addEventListener('fixture:push',apply);onConnection(true);await apply();return ()=>{}}
function query(){const q={then:(yes,no)=>Promise.resolve({data:[],error:null}).then(yes,no)};for(const name of ['select','eq','order','limit','range','in','is','single','maybeSingle','gte','lte'])q[name]=()=>q;return q}
export const supabase={from:query,rpc:async(name,args)=>{
 if(name==='booking_draft_v3')return {data:{tables:[],holds:[],seconds:180},error:null};
 if(name==='express_placement_v3')return window.__operational(args);
 if(name==='express_named_walkin_v1')return window.__operational({p_revision:args.p_revision,p_tables:args.p_tables,p_mode:'walk-in',p_changes:[],p_walkin:{guests:args.p_guests,name:args.p_name||'Passage fictif'}});
 if(name==='guest_mentions_read_v1')return typeof window.__writeMentions==='function'?{data:[],error:null}:{data:null,error:{code:'PGRST202'}};
 if(name==='guest_mentions_write_v1')return window.__writeMentions(args);
 throw Error('Unexpected write '+name);
},auth:{getUser:async()=>({data:{user:{id:'fixture-user'}}}),signOut:async()=>({error:null})},removeChannel:async()=>{},channel:()=>({on(){return this},subscribe(){return this}})};`;
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.json':'application/json'};
const server=http.createServer((req,res)=>{
 const file=decodeURIComponent(new URL(req.url,'http://localhost').pathname).slice(1);
 if(req.method!=='GET'||file.split('/').some(part=>part.startsWith('.')))return res.writeHead(404).end();
 if(file==='supabase-service-bridge.js')return res.writeHead(200,{'Content-Type':'text/javascript'}).end(bridge);
 fs.readFile(path.join(root,file),(error,value)=>error?res.writeHead(404).end():res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'}).end(value));
});

function operational(args){
 assert.equal(args.p_revision,String(state.revision));
 calls.push(args);
 const number=uuid=>Number(uuid.slice(-12))-100;
 for(const move of args.p_changes){
  const row=state.reservations.find(item=>item.id===move.id);
  row.tables=[number(move.to_table)];
 }
 state.revision++;
 if(args.p_mode==='reassign')return {data:{seated:false},error:null};
 if(args.p_mode==='walk-in'){
  const id='00000000-0000-4000-8000-000000003090';
  state.reservations.push({id,date:ops05.date,time:'20:00',duration:90,status:'seated',seatedAt:new Date(state.clock).toISOString(),
   walkIn:true,client:args.p_walkin.name,hotelRoom:'',guests:args.p_walkin.guests,tables:args.p_tables.map(number)});
  return {data:{status:'seated',reservation_id:id},error:null};
 }
 const row=state.reservations.find(item=>item.id===args.p_target);
 row.status='seated';row.seatedAt=new Date(ops05.clock).toISOString();
 return {data:{seated_at:row.seatedAt},error:null};
}

async function newContext({width,height,touch,mobile,fullscreen=true}){
 const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,serviceWorkers:'block',hasTouch:touch,isMobile:mobile,timezoneId:'Europe/Paris'});
 await context.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin!==origin||route.request().method()!=='GET'){external.push(url.pathname);return route.abort();}
  return route.continue();
 });
 await context.routeWebSocket('**/*',ws=>ws.close());
 // Clavier virtuel façon iOS : le viewport visuel rétrécit sans redimensionner la page.
 await context.addInitScript(({fullscreen})=>{
  if(!fullscreen)Object.defineProperty(document,'fullscreenEnabled',{value:false});
  const real=window.visualViewport,fake=new EventTarget();let keyboard=0;
  for(const key of ['offsetLeft','offsetTop','pageLeft','pageTop','scale','width'])Object.defineProperty(fake,key,{get:()=>real[key]});
  Object.defineProperty(fake,'height',{get:()=>real.height-keyboard});
  real.addEventListener('resize',()=>fake.dispatchEvent(new Event('resize')));
  real.addEventListener('scroll',()=>fake.dispatchEvent(new Event('scroll')));
  Object.defineProperty(window,'visualViewport',{get:()=>fake});
  window.__keyboard=value=>{keyboard=value;fake.dispatchEvent(new Event('resize'));};
 },{fullscreen});
 return context;
}
async function newPage(context,theme,{venue=tenant, source=state, writeMentions}={}){
 const page=await context.newPage();
 page.on('pageerror',error=>errors.push(error.message));
 await page.exposeFunction('__snapshot',()=>{
  const snapshot=ops05.connectedSnapshot(source,venue,++revision);
  if(writeMentions)for(const item of snapshot.reservations){
   const row=source.reservations.find(row=>row.id===item.id);
   item.guest_mentions=row.mentions??null;
   item.guest_mentions_revision=row.mentionRevision??0;
  }
  return snapshot;
 });
 await page.exposeFunction('__operational',operational);
 if(writeMentions){
  await page.route('**/service-rooms/placement-scope.mjs*',route=>route.fulfill({contentType:'text/javascript',body:fs.readFileSync(path.join(root,'service-rooms/placement-scope.mjs'),'utf8').replace('RM393_MENTIONS_RACCORD=activateDevRelease(true)','RM393_MENTIONS_RACCORD=true')}));
  await page.exposeFunction('__writeMentions',writeMentions);
 }
 await page.addInitScript(venue=>{window.__fixtureVenue=venue;},venue);
 await page.addInitScript(theme=>{try{localStorage.setItem('restomanager-theme',theme);}catch{}},theme);
 await page.clock.setFixedTime(new Date(state.clock));
 await page.goto(origin+'/v3-connected.html#live-floor');
 await page.waitForFunction(()=>window.RestoSharedDataLoaded===true&&!!window.RestoPlacement);
 const welcome=page.locator('#restoTourWelcome');
 if(await welcome.isVisible()&&await welcome.getAttribute('inert')===null)await page.getByRole('button',{name:'Plus tard',exact:true}).click();
 await page.evaluate(theme=>{const picker=document.getElementById('themeMode');if(picker&&picker.value!==theme){picker.value=theme;picker.dispatchEvent(new Event('change',{bubbles:true}));}},theme);
 const floor=page.locator('#rmLiveFloor');
 await floor.locator('#srcBtn').filter({hasText:'Service réel · synchronisé'}).waitFor({state:'attached'});
 return {page,floor,express:page.locator('#rmExpress')};
}
const settle=page=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(r,60)))));

// Un bouton est utilisable sans défilement automatique : entièrement dans la zone visible et non recouvert.
async function reachable(page,locator,label){
 await settle(page);
 const result=await locator.evaluate(async el=>{
  // Le module des fiches applique son cadrage au prochain rendu. Attendre la géométrie
  // et le hit-test, sans déplacer le document ni le corps de la fiche.
  const end=performance.now()+4000;
  let geometry;
  do{
   const vv=window.visualViewport,r=el.getBoundingClientRect(),bottom=vv.offsetTop+vv.height;
   const x=Math.min(Math.max(r.left+r.width/2,1),innerWidth-1),y=Math.min(Math.max(r.top+r.height/2,1),innerHeight-1);
   const hit=document.elementFromPoint(x,y);
   const clickable=Boolean(hit&&(hit===el||el.contains(hit)));
   const ready=r.top>=0&&r.bottom<=bottom+0.5&&r.left>=0&&r.right<=innerWidth+0.5&&clickable;
   geometry={ready,top:r.top,bottom:r.bottom,left:r.left,right:r.right,visible:bottom,width:innerWidth,hit:clickable,
    at:hit?hit.tagName+'.'+hit.className:null,forms:document.documentElement.classList.contains('rmFsForms')};
   if(ready)return geometry;
   await new Promise(resolve=>requestAnimationFrame(resolve));
  }while(performance.now()<end);
  return geometry;
 });
 assert.ok(result.ready,label+' doit être visible et cliquable sans défilement : '+JSON.stringify(result));
 return result;
}
async function noHorizontalScroll(page,label){
 const m=await page.evaluate(()=>({doc:document.documentElement.scrollWidth-document.documentElement.clientWidth,
  sheets:[...document.querySelectorAll('#rmExpress [data-reservation],#rmExpress [data-passage]')].filter(n=>!n.hidden).map(n=>n.scrollWidth-n.clientWidth)}));
 assert.ok(m.doc<=1&&m.sheets.every(v=>v<=1),label+' sans défilement horizontal : '+JSON.stringify(m));
}
async function independentBody(page,sheet,label){
 const m=await sheet.evaluate(el=>({oy:getComputedStyle(el).overflowY,sh:el.scrollHeight,ch:el.clientHeight}));
 assert.ok(['auto','scroll'].includes(m.oy),label+' : corps défilant '+JSON.stringify(m));
 if(m.sh>m.ch+1){
  const before=await page.evaluate(()=>scrollY);
  await sheet.evaluate(el=>{el.scrollTop=el.scrollHeight;});
  assert.ok(await sheet.evaluate(el=>el.scrollTop>0),label+' : le corps défile');
  assert.equal(await page.evaluate(()=>scrollY),before,label+' : le document ne bouge pas avec la fiche');
  await sheet.evaluate(el=>{el.scrollTop=0;});
 }
 return m;
}

// Preuve du dédoublement : un seul groupe par table et son plateau opaque rendu.
async function tableSilhouettes(floor,label){
 const m=await floor.evaluate(host=>{
  const groups=[...host.shadowRoot.querySelectorAll('#plan .tb[data-id]')];
  const ids=groups.map(g=>g.dataset.id);
  return {count:ids.length,duplicates:ids.filter((id,i)=>ids.indexOf(id)!==i),
   hiddenTops:groups.filter(g=>{const top=g.querySelector('.top');return !top||getComputedStyle(top).display==='none'||top.getBBox().width===0;}).map(g=>g.getAttribute('aria-label')),
   shadows:groups.filter(g=>g.querySelector('.sh')).length};
 });
 assert.ok(m.count>0,label+' : tables rendues');
 assert.deepEqual(m.duplicates,[],label+' : un seul nœud par table');
 assert.deepEqual(m.hiddenTops,[],label+' : plateau de chaque table visible (sinon ombre et teinte apparaissent décalées)');
 assert.equal(m.shadows,m.count,label+' : ombre conservée sous chaque plateau');
 return m;
}

async function enterFull(page,floor,mobile){
 await floor.locator('#zfull').click();
 await floor.locator('#fullExit').waitFor();
 if(mobile)await floor.locator('#fullRoom').selectOption({label:'Salle principale'});
 await settle(page);
}
async function openTableAction(page,floor,name,action){
 const open=floor.locator('[data-lfx-search-open]');
 if(await open.isVisible()&&await open.getAttribute('aria-expanded')!=='true')await open.click();
 await floor.getByRole('searchbox',{name:'Rechercher'}).fill(name);
 await floor.getByRole('searchbox',{name:'Rechercher'}).press('Enter');
 await floor.getByRole('button',{name:new RegExp('^'+name+' · ')}).press('Enter');
 await floor.locator('#plan').evaluate(async el=>{for(let last='';last!==el.getAttribute('viewBox');){last=el.getAttribute('viewBox');await new Promise(r=>setTimeout(r,120));}});
 const framing=await floor.locator('#plan').getAttribute('viewBox');
 await floor.getByRole('button',{name:action,exact:true}).click();
 return framing;
}

async function scenario(view){
 state=ops05.service();calls=[];
 const context=await newContext(view);
 const tag=view.name+'-'+view.theme;
 try{
  const {page,floor,express}=await newPage(context,view.theme);
  await enterFull(page,floor,view.mobile);
  const fullBefore=await page.evaluate(()=>Boolean(document.fullscreenElement));
  await tableSilhouettes(floor,tag+' plan');
  for(const zoom of ['#zin','#zin','#zout']){
   await floor.locator(zoom).click();
   await tableSilhouettes(floor,tag+' zoom '+zoom);
  }
  await page.screenshot({path:path.join(out,tag+'-plan.png'),animations:'disabled'});

  // 1. Passage express depuis une table libre.
  const framing=await openTableAction(page,floor,'T7','Passage');
  const passage=express.locator('[data-passage]');
  const install=express.getByRole('button',{name:'Installer 2 couverts en T7'});
  await install.waitFor();
  await page.waitForFunction(()=>document.documentElement.classList.contains('rmFsForms'),null,{timeout:5000});
  await reachable(page,install,tag+' Passage : Installer');
  await reachable(page,express.locator('[data-passage] [data-action=dismiss-sheet]'),tag+' Passage : Fermer');
  await independentBody(page,passage,tag+' Passage');
  await noHorizontalScroll(page,tag+' Passage');
  // Clavier virtuel : le pied reste au-dessus.
  await express.locator('[data-guest-name]').isVisible()&&await express.locator('[data-guest-name]').focus();
  await express.locator('[data-guests]').focus();
  await page.evaluate(h=>window.__keyboard(Math.round(innerHeight*h)),view.mobile?0.4:0.33);
  await reachable(page,install,tag+' Passage + clavier : Installer');
  await page.screenshot({path:path.join(out,tag+'-passage-clavier.png'),animations:'disabled'});
  await page.evaluate(()=>window.__keyboard(0));
  await page.screenshot({path:path.join(out,tag+'-passage.png'),animations:'disabled'});
  await page.waitForFunction(full=>Boolean(document.fullscreenElement)===full,fullBefore,{timeout:5000});
  if(view.write){
   // Validation réelle par pointeur à l'endroit affiché (aucun défilement automatique).
   const box=await install.boundingBox();
   await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
   await express.getByText('passage installé en T7.',{exact:true}).waitFor();
   assert.equal(calls.length,1);
  }
  // Retour au plan : contexte et cadrage conservés.
  await express.getByRole('button',{name:'Retour au plan'}).click();
  await floor.locator('#fullExit').waitFor();
  assert.equal(await floor.locator('#plan').getAttribute('viewBox'),framing,'même cadrage au retour');
  // Live Floor reprend la main sur le défilement, plein écran conservé.
  await page.waitForFunction(full=>!document.documentElement.classList.contains('rmFsForms')&&
   getComputedStyle(document.documentElement).overflowY==='hidden'&&Boolean(document.fullscreenElement)===full,fullBefore,{timeout:5000});
  await tableSilhouettes(floor,tag+' retour');

  // 2. Installation d'une réservation arrivée (T15, Salon).
  await openTableAction(page,floor,'T15','Placer la réservation');
  const placement=express.locator('[data-install]:not([hidden]) [data-action=install]');
  await placement.waitFor();
  await reachable(page,placement,tag+' Installation : Installer');
  await independentBody(page,express.locator('[data-reservation]'),tag+' Installation');
  await noHorizontalScroll(page,tag+' Installation');
  await page.screenshot({path:path.join(out,tag+'-installation.png'),animations:'disabled'});
  await express.getByRole('button',{name:'Retour au plan'}).click();
  await floor.locator('#fullExit').waitFor();

  // 3. Modification et 4. changement de table d'un client installé (T5).
  for(const action of ['Modifier','Changer de table']){
   await openTableAction(page,floor,'T5','Gérer l’installation');
   await express.locator('.rmExpressFicheActions').getByRole('button',{name:action,exact:true}).click();
   const save=express.locator('[data-installed-editor] [data-action=save-installed]');
   await save.waitFor();
   await reachable(page,save,tag+' '+action+' : Enregistrer');
   await reachable(page,express.locator('[data-installed-editor] [data-action=cancel-installed]'),tag+' '+action+' : Annuler');
   await independentBody(page,express.locator('[data-reservation]'),tag+' '+action);
   await noHorizontalScroll(page,tag+' '+action);
   await express.locator('[data-edit-name]').focus();
   await page.evaluate(h=>window.__keyboard(Math.round(innerHeight*h)),view.mobile?0.4:0.33);
   await reachable(page,save,tag+' '+action+' + clavier : Enregistrer');
   await page.evaluate(()=>window.__keyboard(0));
   if(action==='Changer de table'){
    const tile=express.locator('.rmExpressDestinationTile:has(input:not(:disabled):not(:checked))').first();
    if(await tile.count()){
     await tile.click();
     await reachable(page,save,tag+' Changer de table : Enregistrer après choix');
     await save.click();
     // Fenêtre de confirmation : ses deux actions restent accessibles, puis annulation sans écriture.
     const dialog=page.getByRole('alertdialog').filter({hasText:'Changer de table ?'});
     await dialog.waitFor();
     for(const button of await dialog.getByRole('button').all())await reachable(page,button,tag+' confirmation');
     await page.screenshot({path:path.join(out,tag+'-confirmation.png'),animations:'disabled'});
     await dialog.getByRole('button',{name:/Annuler/}).click();
    }
   }
   await page.screenshot({path:path.join(out,tag+'-'+(action==='Modifier'?'modification':'changement')+'.png'),animations:'disabled'});
   await express.locator('[data-installed-editor] [data-action=cancel-installed]').click();
   await express.getByRole('button',{name:'Retour au plan'}).click();
   await floor.locator('#fullExit').waitFor();
  }
  assert.equal(calls.length,view.write?1:0,'seule la validation explicite écrit dans la fixture');
  await floor.locator('#fullExit').click();
  await floor.locator('#fullExit').waitFor({state:'hidden'});
  console.log('PASS '+tag+' '+view.width+'×'+view.height+' plein écran '+(fullBefore?'natif':'repli'));
 }finally{await context.close();}
}

// Deux postes, sans recharge ni changement de menu sur le poste qui observe.
async function twoStations(){
 state=ops05.service();state.clock+=17_000;calls=[];
 // Keep the walk-in/change fixture clear of an unrelated planned turn at the exact boundary.
 state.reservations=state.reservations.filter(row=>row.client!=='Limite exacte T7');
 const a=await newContext({width:1024,height:768,touch:true,mobile:false});
 const b=await newContext({width:1280,height:800,touch:false,mobile:false});
 try{
  const first=await newPage(a,'light'),second=await newPage(b,'dark');
  const covers=async()=>parseInt(await second.floor.locator('#kpis .kpi strong').first().textContent(),10);
  const initialCovers=await covers();
  const status=(station,table,label)=>station.floor.getByRole('button',{name:new RegExp('^T'+table+' · .*'+label+'$')});
  const push=station=>station.page.evaluate(()=>window.dispatchEvent(new Event('fixture:push')));
  const installed=station=>status(station,7,'Installée');
  await status(second,7,'Libre').waitFor({state:'attached',timeout:4000});
  await enterFull(first.page,first.floor,false);
  await openTableAction(first.page,first.floor,'T7','Passage');
  const install=first.express.getByRole('button',{name:'Installer 2 couverts en T7'});
  await install.waitFor({timeout:5000});
  await reachable(first.page,install,'poste A : Installer');
  await install.evaluate(button=>{button.click();button.click();});
  await first.express.getByText('passage installé en T7.',{exact:true}).waitFor();
  assert.equal(calls.length,1,'une double pression ne doit produire qu’une écriture');
  assert.equal(calls[0].p_mode,'walk-in');
  await push(second);
  await installed(second).waitFor({state:'attached',timeout:5000});
  assert.equal(await covers(),initialCovers+2,'le compteur en salle augmente dans la même minute');
  await tableSilhouettes(second.floor,'poste B après synchronisation');
  await first.express.getByRole('button',{name:'Retour au plan'}).click();
  await first.floor.locator('#fullExit').waitFor();
  await installed(first).waitFor({state:'attached',timeout:5000});
  await tableSilhouettes(first.floor,'poste A après installation');

  // Deux révisions serveur fictives : déplacement, puis libération.
  const row=state.reservations.find(item=>item.id==='00000000-0000-4000-8000-000000003090');
  assert.ok(row);
  row.tables=[8];state.revision++;
  await Promise.all([push(first),push(second)]);
  for(const station of [first,second]){
   await status(station,7,'Libre').waitFor({state:'attached',timeout:5000});
   await status(station,8,'Installée').waitFor({state:'attached',timeout:5000});
  }
  assert.equal(await covers(),initialCovers+2,'le déplacement ne compte pas deux fois les couverts');
  row.status='released';state.revision++;
  await Promise.all([push(first),push(second)]);
  for(const station of [first,second])await status(station,8,'Libre').waitFor({state:'attached',timeout:5000});
  assert.equal(await covers(),initialCovers,'la libération met aussi le compteur à jour');
  assert.equal(calls.length,1);
  console.log('PASS T7 à la seconde 17, deux postes normal/plein écran, compteurs, déplacement, libération, une seule écriture');
 }finally{await a.close();await b.close();}
}

const VIEWS=[
 {name:'pc',width:1440,height:900,touch:false,mobile:false,theme:'light'},
 {name:'pc-sombre',width:1280,height:800,touch:false,mobile:false,theme:'dark'},
 {name:'tablette-paysage',width:1024,height:768,touch:true,mobile:false,theme:'light',write:true},
 {name:'tablette-portrait',width:834,height:1194,touch:true,mobile:false,theme:'dark'},
 {name:'telephone-portrait',width:390,height:844,touch:true,mobile:true,fullscreen:false,theme:'light'},
 {name:'telephone-paysage',width:844,height:390,touch:true,mobile:true,fullscreen:false,theme:'dark'}
];

// Le champ mobile conserve un indicateur sur le contour arrondi du composant,
 // et non un deuxième rectangle autour de l'input.
async function searchFocus(){
 for(const view of [...VIEWS,{...VIEWS[5],theme:'light'}]){
  state=ops05.service();calls=[];
  const context=await newContext(view);
  try{
   const {page,floor}=await newPage(context,view.theme);
   await enterFull(page,floor,view.mobile);
   const toolbar=floor.locator('#lfServiceToolbar');
   const open=toolbar.locator('[data-lfx-search-open]');
   if(await open.isVisible())await open.click();
   const search=toolbar.getByRole('searchbox',{name:'Rechercher'});
   if(view.touch)await search.tap();else await search.focus();
   await search.fill('T7');
   await floor.locator('.lfx-search-hit').first().waitFor({state:'attached'});
   const focus=await search.evaluate(input=>{
    const field=input.closest('.search'), a=getComputedStyle(input), b=getComputedStyle(field);
    return {focused:input.matches(':focus'),visible:input.matches(':focus-visible'),inner:a.outlineStyle,
     outer:b.boxShadow,radius:b.borderRadius};
   });
   assert.ok(focus.focused&&focus.visible,JSON.stringify(focus));
   assert.equal(focus.inner,'none',JSON.stringify(focus));
   assert.notEqual(focus.outer,'none',JSON.stringify(focus));
   assert.ok(parseFloat(focus.radius)>0,JSON.stringify(focus));
   await search.press('Escape');
   assert.equal(calls.length,0);
   console.log('PASS focus recherche '+view.name+' '+view.theme);
  }finally{await context.close();}
 }
}

async function connectedPassage(){
 for(const view of [...VIEWS,{...VIEWS[4],name:'telephone-etroit',width:320}]){
  state=ops05.service();state.clock+=17_000;calls=[];
  const context=await newContext(view);
  try{
   const {page,floor,express}=await newPage(context,view.theme);
   await enterFull(page,floor,view.mobile);
   const toolbar=floor.locator('#lfServiceToolbar');
   const open=toolbar.locator('[data-lfx-search-open]');
   if(await open.isVisible())await open.click();
   const search=toolbar.getByRole('searchbox',{name:'Rechercher'});
   await search.fill('T7');
   await floor.locator('.lfx-search-hit').first().waitFor({state:'attached'});
   const bounds=await toolbar.evaluate(node=>{
    const b=node.getBoundingClientRect(), q=node.querySelector('.search').getBoundingClientRect();
    return {overflow:node.scrollWidth-node.clientWidth, center:Math.abs((b.left+b.right-q.left-q.right)/2)};
   });
   assert.ok(bounds.overflow<=1,JSON.stringify(bounds));
   if(view.width>=1024)assert.ok(bounds.center<=2,JSON.stringify(bounds));
   await search.press('Escape');
   await toolbar.locator('[data-lfx-view=planning]').click();
   await floor.locator('#tl').waitFor();
   await toolbar.locator('[data-lfx-view=plan]').click();
   await floor.locator('#zin').click();
   const viewport=await floor.locator('#plan').getAttribute('viewBox');
   const room=await toolbar.locator('#fullRoom').inputValue();
   await floor.locator('#drawerBtn').click();
   await floor.getByRole('heading',{name:/Réservations attendues/}).waitFor();
   await floor.getByRole('heading',{name:/Clients sans réservation/}).waitFor();
   await floor.locator('[data-lfx-welcome]:visible').click();
   const sheet=floor.locator('#lfServiceDialog');
   await sheet.locator('[data-lfx-guests="2"]').click();
   assert.equal(await express.isVisible(),false);
   await sheet.getByRole('button',{name:'Annuler',exact:true}).click();
   assert.equal(calls.length,0);
   assert.equal(await floor.locator('#plan').getAttribute('viewBox'),viewport);
   assert.equal(await toolbar.locator('#fullRoom').inputValue(),room);
   if(view.name==='pc'){
    await floor.locator('[data-lfx-welcome]:visible').click();
    await sheet.locator('[data-lfx-guests="2"]').click();
    await sheet.locator('[data-lfx-pass-name]').fill('Passage fictif sans bascule');
    await sheet.locator('[data-lfx-pass-confirm]').evaluate(button=>{button.click();button.click();});
    await sheet.waitFor({state:'hidden'});
    assert.equal(calls.length,1);
    assert.equal(calls[0].p_walkin.name,'Passage fictif sans bascule');
    assert.equal(await express.isVisible(),false);
    assert.equal(await floor.locator('#plan').getAttribute('viewBox'),viewport);
    await floor.getByText('Passage fictif sans bascule',{exact:true}).first().waitFor({state:'attached'});
   }
   await tableSilhouettes(floor,view.name);
   console.log(`PASS raccord #377 ${view.width}×${view.height} ${view.theme}`);
  }finally{await context.close();}
 }
}

async function twoStationsWithMentions(){
 state=ops05.service();calls=[];
 const row=state.reservations.find(row=>row.status==='seated');
 const other=structuredClone(state);
 other.reservations=other.reservations.filter(item=>item.id!==row.id);
 const table='T'+row.tables[0];
 let writes=0;
 const writeMentions=args=>{
  if(args.p_revision!==(row.mentionRevision??0))return {data:null,error:{code:'RM001'}};
  assert.equal(args.p_id,row.id);
  assert.equal(Object.hasOwn(args,"p_version"),false);
  row.mentions=args.p_mentions;
  writes++;
  state.revision++;
  row.mentionRevision=(row.mentionRevision??0)+1;
  return {data:{id:row.id,revision:row.mentionRevision,mentions:row.mentions},error:null};
 };
 const contexts=await Promise.all([0,1,2].map(()=>newContext(VIEWS[0])));
 try{
  const [a,b,c]=await Promise.all(contexts.map((context,i)=>newPage(context,i?'dark':'light',i===2?{venue:'fixture-ops-b',source:other}:{writeMentions})));
  const details=station=>station.floor.getByRole('button',{name:new RegExp('^'+table+' · ')});
  await details(a).press('Enter');
  await a.floor.locator('#pop [data-lfx-edit]').click();
  const sheet=a.floor.locator('#lfServiceDialog');
  await sheet.getByRole('button',{name:'VIP',exact:true}).click();
  await sheet.getByRole('button',{name:'Habitué',exact:true}).click();
  await sheet.getByLabel('Anniversaire',{exact:true}).check();
  await sheet.getByRole('button',{name:'Enregistrer',exact:true}).click();
  await sheet.waitFor({state:'hidden'});
  await Promise.all([b,c].map(station=>station.page.evaluate(()=>dispatchEvent(new Event('fixture:push')))));
  await details(b).press('Enter');
  await b.floor.locator('#pop [data-mention=vip]').waitFor();
  assert.equal(await b.floor.locator('#pop [data-mention=regular]').count(),1);
  assert.equal(await b.floor.locator('#pop [data-mention=birthday]').count(),1);
  assert.equal(await c.floor.locator('[data-mention=vip]').count(),0);
  await b.page.reload();
  await b.floor.locator('#plan [data-mention=vip]').waitFor();
  await details(b).press('Enter');
  await b.floor.locator('#pop [data-mention=vip]').waitFor();
  await b.floor.locator('#pop [data-lfx-edit]').click();
  const edit=b.floor.locator('#lfServiceDialog');
  await edit.getByRole('button',{name:'VIP',exact:true}).click();
  await edit.getByRole('button',{name:'Habitué',exact:true}).click();
  await edit.getByLabel('Aucune occasion',{exact:true}).check();
  await edit.getByRole('button',{name:'Enregistrer',exact:true}).click();
  await edit.waitFor({state:'hidden'});
  await a.page.evaluate(()=>dispatchEvent(new Event('fixture:push')));
  await a.floor.locator('#plan [data-mention=vip]').waitFor({state:'detached'});
  assert.equal(writes,2);
  assert.equal(row.mentions,null);
  console.log('PASS mentions entre deux contextes et après recharge, création, effacement et isolation d’un autre établissement');
 }finally{await Promise.all(contexts.map(context=>context.close()));}
}

(async()=>{
 try{
  fs.mkdirSync(out,{recursive:true});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{});
  const only=process.argv.find(arg=>arg.startsWith('--view='))?.slice(7);
  if(process.argv.includes('--focus-only')){
   await searchFocus();assert.deepEqual(external,[]);assert.deepEqual(errors,[]);return;
  }
  if(process.argv.includes('--mentions-only')){
   await twoStationsWithMentions();assert.deepEqual(external,[]);assert.deepEqual(errors,[]);return;
  }
  if(process.argv.includes('--lf377')){
   await searchFocus();
   await connectedPassage();
   await twoStationsWithMentions();
   assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
   return;
  }
  if(!process.argv.includes('--sync-only'))for(const view of VIEWS.filter(v=>!only||v.name===only))await scenario(view);
  if(!only)await twoStations();
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
  console.log('PASS RM-05B-FULLSCREEN-FIX');
 }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
