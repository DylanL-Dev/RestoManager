'use strict';
// #173 lot 5 — carte du jour dans la VRAIE page Gestion : v3-connected.html et v3-connected-auth.js du dépôt, servis localement sous l'origine DEV exacte.
// RÉEL : connexion GoTrue, PostgREST, PostgreSQL 17 et fonctions SQL du menu, sans réseau. SIMULÉ : l'instantané du service (réservations, tables) et ses autres appels.
// Le drapeau livré est éteint ; seul ce banc sert une copie en mémoire où il vaut « true ». Aucun hôte distant n'est joint.
// RM_MENU_UI_PART=i/n et RM_MENU_UI_ONLY=texte choisissent les scénarios ; RM_MENU_SHOTS garde des images.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {start,dish,randomUUID,rid,root}=require('./rm-daily-menu-bench.cjs'),ops05=require('../fixtures/rm-ops-05.cjs');
const axe=fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8'),DEV='https://dev.livefloor.fr',OFF='const RM173_DAILY_MENU_RACCORD=false;';
const MIME={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.json':'application/json','.webmanifest':'application/json'};
const list=[],scenario=(name,run)=>list.push({name,run});let b,browser,anon;const errors=[],outside=[];
const WEEK=()=>[dish('Velouté de potimarron',{kind:'starter',priceCents:850}),dish('Lieu noir au beurre blanc',{priceCents:1850,allergens:['fish','milk']})];
const bridge=lock=>`
import {createClient} from './vendor/supabase-js.mjs?v=20261125-rmsec03';
const real=createClient(location.origin,${JSON.stringify(anon)},{auth:{persistSession:true,autoRefreshToken:false,storageKey:'banc-session'${lock?',lock:(name,wait,run)=>run()':''}}});window.__client=real;
// Témoin : chaque appel du menu dit s'il part pendant un rappel Auth ou sous son verrou. Le comportement n'est pas modifié.
window.__auth={events:[],rpc:[],reads:0,inside:false};const read=real.auth.getSession.bind(real.auth);real.auth.getSession=(...a)=>{if(window.__auth.inside)window.__auth.reads++;return read(...a)};const listen=real.auth.onAuthStateChange.bind(real.auth);
real.auth.onAuthStateChange=run=>listen((event,session)=>{window.__auth.events.push(event);window.__auth.inside=true;try{return run(event,session)}finally{window.__auth.inside=false}});
export async function requireStaff(){
 const {data:{user},error}=await real.auth.getUser();if(error||!user)throw Error('Connexion requise');
 const {data:profile}=await real.from('staff_profiles').select('role,active,display_name,restaurant_id').eq('user_id',user.id).single();if(!profile?.active)throw Error('Compte non autorisé');
 window.__venue=profile.restaurant_id;return {user,profile};
}
export async function loadSharedService(){return window.__snapshot(window.__venue)}
export async function subscribeSharedService(onSnapshot,onError,onConnection){const push=async()=>{onConnection(true);onSnapshot(await loadSharedService())};window.addEventListener('banc:push',push);await push();return ()=>{}}
const HOURS={duration:90,weekly_schedule:null,lunch_enabled:true,lunch_start:'12:00',lunch_end:'14:30',dinner_enabled:true,dinner_start:'18:00',dinner_end:'23:59',arrival_limit_percent:70};
function query(table){let single=false;const q={then:(yes,no)=>Promise.resolve({data:table==='restaurant_hours'?(single?HOURS:[HOURS]):single?null:[],error:null}).then(yes,no)};for(const n of ['select','eq','order','limit','in','gte','lte','neq','is','not','or','filter','range','match'])q[n]=()=>q;for(const n of ['single','maybeSingle'])q[n]=()=>{single=true;return q};return q}
export const supabase={from:query,auth:real.auth,rpc:(name,args)=>name.startsWith('rm_menu')?(window.__auth.rpc.push({inside:window.__auth.inside,locked:real.auth.lockAcquired}),real.rpc(name,args)):window.__otherRpc(name,args),removeChannel:async()=>{},channel:()=>({on(){return this},subscribe(){return this}})};`;
const session=async who=>{const r=await b.api(38871,'/token?grant_type=password',{body:{email:b.people[who].email,password:b.password}});assert.equal(r.status,200);return r.body};
const isMenu=u=>/daily-menu|rm_menu/.test(u);

async function open(who='a',{on=true,origin=DEV,channel='dev',width=1280,theme='light',edit,show=true,lock=false,gap=60000,watch=20000,...options}={}){
 const context=await browser.newContext({viewport:{width,height:width<768?844:900},hasTouch:width<1100,isMobile:width<700,serviceWorkers:'block',locale:'fr-FR',timezoneId:'America/New_York',...options}),asked=[],bearers=[],late={hold:null,seen:0};let closed=false;
 await context.route('**/*',async route=>{
  const q=route.request(),u=new URL(q.url());// La gestion des salariés, déjà en place, appelle sa fonction Edge : coupée ici, comme tout hôte extérieur.
  if(u.origin!==origin){if(!u.href.endsWith('/functions/v1/rm-employee'))outside.push(u.href);return route.abort()}
  asked.push(u.pathname+u.search);if(u.pathname.endsWith('/rpc/rm_menu_staff_v1'))bearers.push((q.headers().authorization||'').slice(7));const file=decodeURIComponent(u.pathname).slice(1);
  const rule=await edit?.(file,route);if(rule==='fait')return;
  if(/^(auth|rest)\/v1\//.test(file)){try{const response=await route.fetch({url:b.url+file+u.search});if(late.hold&&file.endsWith('/rpc/rm_menu_staff_v1')){late.seen++;await late.hold}return await route.fulfill({response})}catch(e){if(closed||/has been closed/.test(e.message))return;throw e}}   // page fermée pendant un appel
  if(file==='supabase-service-bridge.js')return route.fulfill({contentType:MIME['.js'],body:bridge(lock)});
  const full=path.join(root,file);if(!full.startsWith(root+path.sep)||file.split('/').some(x=>x.startsWith('.'))||!MIME[path.extname(file)]||!fs.existsSync(full))return route.fulfill({status:404,body:''});
  let body=fs.readFileSync(full);
  if(file==='v3-connected-auth.js'&&on)body=body.toString().replace(OFF,OFF.replace('false','true')).replace('RECHECK_GAP=60000;',`RECHECK_GAP=${gap};`).replace('DAILY_MENU_WATCH=20000;',`DAILY_MENU_WATCH=${watch};`);
  if(file==='v3-connected.html')body=body.toString().replace('name="restomanager-channel" content="dev"',`name="restomanager-channel" content="${channel}"`);
  return route.fulfill({contentType:MIME[path.extname(file)],body,headers:{'cache-control':'no-store'}});
 });
 await context.routeWebSocket('**/*',ws=>ws.close());
 const page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));
 await page.exposeFunction('__snapshot',venue=>({...ops05.connectedSnapshot(ops05.service(),venue,1),restaurantId:venue}));
 await page.exposeFunction('__otherRpc',name=>['reception_reservations_v1','reception_notifications_v1','guest_mentions_read_v1'].includes(name)?{data:[],error:null}:{data:null,error:{code:'PGRST202'}});
 const s=await session(who);await page.addInitScript(()=>{window.__cleared=[];window.addEventListener('restomanager:notification-context',()=>{if(!window.RestoNotificationContext)window.__cleared.push(Error().stack)});window.__menuKeys=()=>Object.keys(sessionStorage).concat(Object.keys(localStorage)).filter(k=>/menu/i.test(k))});await page.addInitScript(({s,theme})=>{if(sessionStorage.getItem('pose'))return;sessionStorage.setItem('pose','1');localStorage.setItem('banc-session',JSON.stringify(s));localStorage.setItem('restomanager_v3_theme',theme);localStorage.setItem('restomanager_tutorial_seen_v1','1')},{s,theme});
 await page.goto(origin+'/v3-connected.html');await page.waitForFunction(()=>!document.getElementById('integrationLoading')&&window.RestoScreens&&window.RestoNotificationContext);
 // La bulle de découverte arrive un peu après la page et recouvre le bas de l'écran.
 const welcome=page.locator('#restoTourWelcome');if(await welcome.waitFor({timeout:1500}).then(()=>true,()=>false)){await welcome.getByRole('button',{name:'Plus tard',exact:true}).click();await welcome.waitFor({state:'hidden'})}
 if(show)await page.evaluate(()=>window.RestoScreens.show('administration'));
 const box=page.locator('#manageDailyMenu'),dlg=page.locator('dialog.rmdm-dlg');
 return Object.assign(page,{asked,bearers,late,box,dlg,head:page.locator('#manageDailyMenuToggle'),toast:page.locator('.rmdm-toast'),btn:(name,scope='.rmdm')=>page.locator(scope).getByRole('button',{name,exact:typeof name==='string'}),menuAsked:()=>asked.filter(isMenu),
  async unfold(){await page.head.click();await page.locator('.rmdm-now,.rmdm-problem').first().waitFor()},async done(){closed=true;await context.close()}});
}
const text=l=>l.innerText().then(t=>t.replace(/\s+/g,' ').trim());
const has=async(l,re)=>{await l.first().waitFor();const end=Date.now()+8000;let t='';for(;;){t=await text(l.first()).catch(()=>t);if(re.test(t))return t;if(Date.now()>end)assert.match(t,re);await new Promise(r=>setTimeout(r,50))}};
const trace=p=>p.evaluate(()=>({dom:document.querySelectorAll('#manageDailyMenu,[class*=rmdm],[id*=rmdm],link[href*=daily-menu]').length,scripts:performance.getEntriesByType('resource').filter(r=>/daily-menu|rm_menu/.test(r.name)).length,kept:Object.keys(sessionStorage).concat(Object.keys(localStorage)).filter(k=>/menu/i.test(k))}));
const nothing=async(p,why)=>{await p.waitForTimeout(700);assert.deepEqual(await trace(p),{dom:0,scripts:0,kept:[]},why);assert.deepEqual(p.menuAsked(),[],why)};
const categories=p=>p.locator('.rmManagementCategoryContent .rmManagementCategoryButton').evaluateAll(l=>l.map(x=>x.dataset.category));
const quick=async(p,kind,line)=>{await p.btn(kind,'.rmdm-quick').click();await p.fill('.rmdm-quick input',line);await p.keyboard.press('Enter')};
const slot=async(who,date,service)=>(await b.good(who,'state',{from:date,to:date})).services.find(s=>s.service===service);
const shot=async(p,name)=>{if(process.env.RM_MENU_SHOTS)await p.screenshot({path:path.join(process.env.RM_MENU_SHOTS,name+'.png')})};
const gone=async(p,why)=>{await p.box.waitFor({state:'detached'});const t=await trace(p);assert.equal(t.dom,0,why);assert.equal(await p.locator('#manageDailyMenuToggle').count(),0)};

scenario('fichiers livrés, éteints : ni rubrique, ni fichier, ni requête, ni stockage ; les autres rubriques restent dans l’ordre',async()=>{
 await b.plan('a','2027-01-11','2027-01-17',WEEK());b.calls.length=0;const off=await open('a',{on:false});await nothing(off,'éteint');const before=await categories(off);assert.ok(before.length>6);await shot(off,'gestion-eteinte');await off.done();assert.equal(b.calls.length,0);
 const on=await open('a');await on.box.waitFor();const after=await categories(on);assert.deepEqual(after.filter(x=>x!=='manageDailyMenu').sort(),[...before].sort());assert.equal(after.filter(x=>x==='manageDailyMenu').length,1);await on.done();
});
for(const [name,who,o] of [['Réception','reception',{}],['origine publique','a',{origin:'https://livefloor.fr'}],['origine ressemblante','a',{origin:'https://dev.livefloor.fr.example.test'}],['même hôte sans HTTPS','a',{origin:'http://dev.livefloor.fr'}],['poste local','a',{origin:'http://localhost'}],['canal principal','a',{channel:'main'}]])
 scenario('drapeau allumé mais refusé : '+name+' : zéro rubrique, zéro requête',async()=>{b.calls.length=0;const p=await open(who,o);await nothing(p,name);assert.equal(b.calls.length,0);await p.done()});
scenario('allumé : une rubrique distincte, aucune lecture avant l’ouverture, accordéon commun, jamais en double',async()=>{
 await b.plan('a','2027-01-11','2027-01-17',WEEK());b.calls.length=0;const p=await open();await p.box.waitFor();await p.waitForTimeout(500);assert.equal(b.calls.length,0,'aucune lecture avant ouverture');
 assert.equal(await p.box.evaluate(x=>x.parentElement.className),'rmManagementCategoryContent');assert.equal(await p.head.getAttribute('aria-expanded'),'false');
 await p.unfold();assert.equal(await p.head.getAttribute('aria-expanded'),'true');await has(p.locator('.rmdm-now'),/Ce midi, jeudi 14 janvier.*Velouté de potimarron/);await has(p.locator('.rmdm-private'),/n’affiche pas encore le menu/);
 await p.locator('#manageRoomsToggle').click();assert.equal(await p.head.getAttribute('aria-expanded'),'false');assert.equal(await p.box.evaluate(x=>x.open),false);await p.head.click();await p.waitForFunction(()=>document.getElementById('manageRoomsToggle').getAttribute('aria-expanded')==='false');
 await p.evaluate(()=>{for(let i=0;i<3;i++){window.dispatchEvent(new Event('banc:push'));window.dispatchEvent(new Event('restomanager:notification-context'));window.dispatchEvent(new Event('restomanager:supabase-snapshot'))}});await p.waitForTimeout(500);
 assert.equal(await p.box.count(),1);assert.equal(await p.locator('link[href*="daily-menu.css"]').count(),1);assert.equal((await categories(p)).filter(x=>x==='manageDailyMenu').length,1);await shot(p,'gestion-allumee');await p.done();
});
scenario('vraie page : saisie rapide à la touche Entrée, période de la semaine, publication, puis menu différent un soir',async()=>{
 const p=await open();await p.unfold();await p.btn('Nouvelle suggestion').click();await p.locator('.rmdm-title:focus').waitFor();
 await quick(p,'Entrée','Velouté de potimarron 8,50');await p.locator('.rmdm-dish').nth(0).waitFor();await quick(p,'Plat','Lieu noir 18,50');await p.locator('.rmdm-dish').nth(1).waitFor();
 await p.evaluate(()=>window.dispatchEvent(new Event('banc:push')));await p.waitForTimeout(300);assert.equal(await p.locator('.rmdm-dish').count(),2,'une synchronisation du service garde la saisie');
 await p.btn('Du… au…').click();await p.btn('Jusqu’à dimanche').click();await has(p.locator('.rmdm-when'),/Du jeudi 14 au dimanche 17 janvier inclus\..*8 services ouverts/);
 await p.btn('Publier').click();await has(p.dlg,/S’affichera à 8 services/);await shot(p,'gestion-apercu');await p.btn('Publier','dialog').click();await has(p.toast,/Publiée/);
 await p.locator('[data-cell="2027-01-15|dinner"]').click();await p.dlg.getByRole('button',{name:/autre menu/}).click();await has(p.locator('.rmdm-title'),/Menu différent, vendredi 15 janvier soir/);
 while(await p.locator('.rmdm-dish').count())await p.locator('.rmdm-dish').first().getByRole('button',{name:/Supprimer/}).click();
 await quick(p,'Plat','Épaule d’agneau 26');await p.locator('.rmdm-dish').waitFor();await p.btn('Publier').click();await has(p.toast,/publié/i);
 assert.deepEqual((await slot('a','2027-01-15','lunch')).items.map(x=>x.name),['Velouté de potimarron','Lieu noir']);assert.deepEqual((await slot('a','2027-01-15','dinner')).items.map(x=>x.name),['Épaule d’agneau']);assert.deepEqual((await slot('a','2027-01-16','dinner')).items.map(x=>x.name),['Velouté de potimarron','Lieu noir']);await p.done();
});
scenario('la garde des formulaires de Gestion ne s’ouvre que pour la saisie rapide du menu',async()=>{
 const p=await open();await p.unfold();await p.btn('Nouvelle suggestion').click();await p.locator('.rmdm-quick').waitFor();
 const pass=await p.evaluate(()=>{const send=(f,where)=>{let seen=false;where.append(f);f.addEventListener('submit',e=>{e.preventDefault();seen=true});f.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));f.remove();return seen},make=c=>{const f=document.createElement('form');f.className=c;return f};
  return {ailleurs:send(make('rmdm-quick'),document.body),autre:send(make('autre'),document.querySelector('#manageDailyMenu .rmdm'))}});
 assert.deepEqual(pass,{ailleurs:false,autre:false});await p.done();
});
const sid=token=>JSON.parse(Buffer.from(token.split('.')[1],'base64url')).session_id;
scenario('jeton renouvelé : même session, le champ non enregistré, son curseur et la saisie restent',async()=>{
 await b.plan('a','2027-01-11','2027-01-17',WEEK());const p=await open();await p.unfold();await p.btn('Autre menu ce midi').click();await p.locator('.rmdm-dish').first().waitFor();const n=b.calls.length,old=p.bearers.at(-1);
 await p.fill('.rmdm-quick input','Tarte aux noix 9,5');await p.evaluate(()=>{const x=window.__field=document.querySelector('.rmdm-quick input');x.focus();x.setSelectionRange(5,8)});
 assert.equal(await p.evaluate(async()=>(await window.__client.auth.refreshSession()).error),null);for(let i=0;i<100&&!b.calls[n]?.status;i++)await p.waitForTimeout(50);await p.waitForTimeout(400);assert.equal(b.calls.length,n+1,'une seule vérification');assert.equal(b.calls[n].status,200);assert.ok(await p.locator('.rmdm-dish').count()>0);
 assert.deepEqual(await p.evaluate(()=>{const x=document.activeElement;return [x===window.__field,x.isConnected,x.value,x.selectionStart,x.selectionEnd]}),[true,true,'Tarte aux noix 9,5',5,8],'champ actif et valeur');
 const now=p.bearers.at(-1);assert.notEqual(now,old,'nouveau jeton');assert.ok(sid(now));assert.equal(sid(now),sid(old),'même session');await p.done();
});
const holder=token=>JSON.parse(Buffer.from(token.split('.')[1],'base64url')).sub??'anonyme';
const forged=p=>p.evaluate(()=>{const s=document.createElement('section'),f=document.createElement('form');s.id='manageDailyMenu';f.className='rmdm-quick';s.append(f);document.body.append(s);let seen=false;f.addEventListener('submit',e=>{e.preventDefault();seen=true});f.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));s.remove();return seen});
scenario('garde des formulaires : éteint, menu non chargé ou session fermée, même un formulaire imité est refusé',async()=>{
 const off=await open('a',{on:false});assert.equal(await forged(off),false,'éteint');await off.done();
 const broken=await open('a',{edit:async(file,route)=>{if(file.startsWith('ui/daily-menu/')){await route.fulfill({status:404,body:''});return 'fait'}}});await broken.waitForTimeout(500);assert.equal(await forged(broken),false,'menu non chargé');await broken.done();
 const p=await open();await p.box.waitFor();assert.equal(await forged(p),true,'témoin : branché');await p.evaluate(()=>window.__client.auth.signOut({scope:'local'}));await gone(p,'déconnexion');assert.equal(await forged(p),false,'session fermée');await p.done();
});
for(const lock of [false,true])scenario('vrai renouvellement automatique'+(lock?', verrou Auth actif':'')+' : vérification hors du rappel, avec le nouveau jeton, une seule fois',async()=>{
 await b.plan('a','2027-01-11','2027-01-17',WEEK());const p=await open('a',{lock});await p.unfold();const n=p.bearers.length,old=p.bearers.at(-1);await p.evaluate(()=>{window.__auth.events.length=window.__auth.rpc.length=0});await p.waitForTimeout(1100);
 // La session approche de sa fin : le client la renouvelle de lui-même auprès de GoTrue.
 await p.evaluate(()=>{const s=JSON.parse(localStorage.getItem('banc-session'));s.expires_at=Math.floor(Date.now()/1000)+20;localStorage.setItem('banc-session',JSON.stringify(s));return window.__client.auth.startAutoRefresh()});
 await p.waitForFunction(()=>window.__auth.events.includes('TOKEN_REFRESHED'));for(let i=0;i<100&&p.bearers.length===n;i++)await p.waitForTimeout(50);await p.waitForTimeout(900);await p.evaluate(()=>window.__client.auth.stopAutoRefresh());
 assert.deepEqual(await p.evaluate(()=>window.__auth.rpc),[{inside:false,locked:false}]);assert.equal(await p.evaluate(()=>window.__auth.reads),0,'aucune lecture de session pendant le rappel');assert.equal(p.bearers.length,n+1);assert.notEqual(p.bearers.at(-1),old,'nouveau jeton');assert.equal(holder(p.bearers.at(-1)),b.people.a.id);assert.equal(b.calls.at(-1).status,200);assert.ok(await p.locator('.rmdm-now').isVisible());await p.done();
});
// Un autre onglet remplace ou efface la session juste après le renouvellement, avant que cette page n'en soit avertie.
const SWAPS=[['remplacée par une autre personne','a2'],['effacée',null],['reconnectée avec le même compte','a']];
for(const [name,who] of SWAPS)scenario('interstice : session '+name+' juste après le renouvellement : aucun appel du menu',async()=>{
 await b.plan('a','2027-01-11','2027-01-17',WEEK());const p=await open();await p.unfold();const n=p.bearers.length,other=who&&await session(who);
 await p.evaluate(other=>{window.__client.auth.onAuthStateChange(event=>{if(event!=='TOKEN_REFRESHED')return;if(other)localStorage.setItem('banc-session',JSON.stringify(other));else localStorage.removeItem('banc-session')});return window.__client.auth.refreshSession()},other);await p.waitForTimeout(1200);
 assert.deepEqual(p.bearers.slice(n).map(holder),[],'appel parti avec ce jeton');await clean(p);await p.done();
});
// Aucun évènement Auth ici : la page ne peut l'apprendre qu'en relisant la session au moment d'appeler.
const SECRET='Omble chevalier secret',swap=(p,other)=>p.evaluate(other=>{if(other)localStorage.setItem('banc-session',JSON.stringify(other));else localStorage.removeItem('banc-session')},other);
const clean=async p=>{await gone(p,'menu retiré');assert.deepEqual(await p.evaluate(()=>[window.__menuKeys(),document.documentElement.outerHTML.includes('Omble chevalier'),[...document.querySelectorAll('input,textarea')].some(x=>x.value.includes('Omble')),document.querySelectorAll('dialog[open]').length]),[[],false,false,0],'aucune donnée résiduelle');
 // Les autres espaces ne sont pas touchés. Seul le module d'alertes, déjà en place, vide le contexte commun de lui-même s'il voit un autre compte (toutes les 30 s).
 assert.ok((await categories(p)).includes('manageRooms'));const [who,by]=await p.evaluate(()=>[window.RestoNotificationContext?.userId,window.__cleared]);assert.ok(by.every(x=>/service-v3-fb-alerts\.js/.test(x)&&!/setNotificationContext|DailyMenu|daily-menu/.test(x)),by.join('\n'));assert.equal(who,by.length?undefined:b.people.a.id);assert.equal(await forged(p),false,'garde refermée')};
for(const [name,who] of SWAPS)scenario('sans évènement : session '+name+', puis une action : aucun appel, menu et brouillon effacés',async()=>{
 await b.plan('a','2027-01-11','2027-01-17',WEEK());const p=await open();await p.unfold();await p.btn('Autre menu ce midi').click();await p.locator('.rmdm-dish').first().waitFor();const dishes=await p.locator('.rmdm-dish').count();await quick(p,'Plat',SECRET+' 31');await p.waitForFunction(n=>document.querySelectorAll('.rmdm-dish').length===n+1,dishes);await p.fill('.rmdm-quick input',SECRET);
 await p.evaluate(()=>sessionStorage.setItem('rm-daily-menu:v2:temoin:temoin:1','{}'));const before=(await slot('a2','2027-01-14','lunch')).contentRev,n=p.bearers.length,other=who&&await session(who);await p.evaluate(()=>{window.__auth.events.length=0});
 await swap(p,other);await p.btn('Publier').click();await p.waitForTimeout(700);assert.deepEqual(p.bearers.slice(n).map(holder),[],'appel parti');await clean(p);assert.deepEqual(await p.evaluate(()=>window.__auth.events),[],'aucun évènement Auth');
 await p.evaluate(()=>{for(const e of ['online','banc:push','restomanager:supabase-snapshot','restomanager:notification-context'])window.dispatchEvent(new Event(e));document.dispatchEvent(new Event('visibilitychange'))});await p.waitForTimeout(500);assert.equal(await p.box.count(),0,'pas de retour');assert.equal(p.bearers.length,n);
 assert.equal((await slot('a2','2027-01-14','lunch')).contentRev,before,'rien n’est écrit');await p.done();
});
scenario('session remplacée entre la vérification et le départ : l’appel garde le jeton vérifié, le suivant est refusé',async()=>{
 await b.plan('a','2027-01-11','2027-01-17',WEEK());const p=await open();await p.unfold();const n=p.bearers.length,mine=p.bearers.at(-1),other=await session('a2');
 // Lectures de la session par un appel : témoin, client Auth, témoin juste avant l'envoi. Elle change juste après cette dernière.
 await p.evaluate(other=>{const get=Storage.prototype.getItem;let left=3;Storage.prototype.getItem=function(k){const v=get.call(this,k);if(k==='banc-session'&&--left===0)localStorage.setItem(k,JSON.stringify(other));return v}},other);
 await p.btn('Autre menu ce midi').click();for(let i=0;i<60&&p.bearers.length===n;i++)await p.waitForTimeout(50);await p.waitForTimeout(400);
 const sent=p.bearers.slice(n);assert.ok(sent.length<=1);for(const t of sent){assert.equal(holder(t),b.people.a.id);assert.equal(sid(t),sid(mine))}assert.ok(sent.length===1,'un appel, avec le jeton vérifié');
 // Sa réponse n'est pas lue : le menu est déjà effacé, sans attendre un autre geste.
 assert.equal(await p.box.count(),0);await p.waitForTimeout(700);assert.equal(p.bearers.length,n+1);await clean(p);await p.done();
});
// ---------- R3 : ni évènement Auth, ni geste, ni appel ----------
const typing=async p=>{await p.btn('Autre menu ce midi').click();await p.locator('.rmdm-dish').first().waitFor();const n=await p.locator('.rmdm-dish').count();await quick(p,'Plat',SECRET+' 31');await p.waitForFunction(n=>document.querySelectorAll('.rmdm-dish').length===n+1,n);
 await p.fill('.rmdm-quick input',SECRET);await p.evaluate(()=>{const x=window.__field=document.querySelector('.rmdm-quick input');x.focus();x.setSelectionRange(6,15);sessionStorage.setItem('rm-daily-menu:v2:temoin:temoin:1','{}')})};
// Tout ce qui bouge dans la rubrique, et tout passage du focus. Les lectures du témoin n'en produisent aucun.
const watchDom=p=>p.evaluate(()=>{window.__moves=[];const box=document.getElementById('manageDailyMenu');new MutationObserver(l=>{for(const m of l)window.__moves.push(m.type+' '+(m.attributeName||'')+' '+m.target.className)}).observe(box,{childList:true,subtree:true,attributes:true,characterData:true});for(const e of ['blur','focus'])box.addEventListener(e,x=>window.__moves.push(e+' '+x.target.className),true)});
const field=p=>p.evaluate(()=>{const x=document.activeElement;return [x===window.__field,x.isConnected,x.value,x.selectionStart,x.selectionEnd]}),KEPT=[true,true,SECRET,6,15];
const quiet=async(p,n,why)=>{assert.equal(p.bearers.length,n,why+' : aucun appel');assert.deepEqual(await p.evaluate(()=>window.__auth.events),[],why+' : aucun évènement Auth')};
const calm=p=>p.evaluate(()=>{window.__auth.events.length=0});
const STATES={
 'une saisie en cours':typing,
 'une fenêtre ouverte':async p=>{await typing(p);await p.locator('.rmdm-dish').last().getByRole('button',{name:/allergènes/i}).click();await p.locator('dialog.rmdm-dlg[open]').waitFor();await has(p.dlg,/Omble chevalier/)},
 'une lecture en attente':async p=>{await typing(p);let free;p.late.hold=new Promise(r=>{free=r});p.free=free;await p.btn('Publier').click();for(let i=0;i<100&&!p.late.seen;i++)await p.waitForTimeout(50);assert.ok(p.late.seen)},
 'hors ligne':async p=>{await typing(p);await p.context().setOffline(true);assert.equal(await p.evaluate(()=>navigator.onLine),false)}};
for(const [state,prepare] of Object.entries(STATES))scenario('page laissée ouverte avec '+state+' : session échangée en silence, menu effacé sans geste ni appel',async()=>{
 for(const [i,[name,who]] of SWAPS.entries()){
  // Première fois à la cadence livrée (20 s), ensuite accélérée.
  const real=state==='une saisie en cours'&&i===0;await b.wipe();await b.plan('a','2027-01-11','2027-01-17',WEEK());const p=await open('a',real?{}:{watch:1000});await p.unfold();await prepare(p);await calm(p);const n=p.bearers.length,other=who&&await session(who);
  if(state==='hors ligne'){await p.waitForTimeout(3200);assert.deepEqual(await field(p),KEPT,'hors ligne, même session lisible sur place : la saisie reste');assert.equal(await p.locator('.rmdm').evaluate(x=>getComputedStyle(x).visibility+getComputedStyle(x).opacity),'visible1')}
  const t=Date.now();await swap(p,other);await p.box.waitFor({state:'detached',timeout:30000});assert.ok(Date.now()-t<30000);if(real)console.log(`     cadence livrée : effacé ${Date.now()-t} ms après l’échange`);
  if(p.free){p.free();await p.waitForTimeout(700)}await p.context().setOffline(false);await quiet(p,n,name);await clean(p);await p.done();
 }
});
// Chaque texte entré dans la page est retenu, même s'il en est retiré dans la même tâche.
const traceSecret=p=>p.evaluate(()=>{window.__leak=0;new MutationObserver(l=>{for(const m of l)for(const x of [m.target,...m.addedNodes])if((x.outerHTML??x.textContent).includes('Omble'))window.__leak++}).observe(document.documentElement,{childList:true,subtree:true,characterData:true})});
for(const [name,who] of [['gardée','='],...SWAPS])scenario(who==='='?'réponse en route, témoin : session gardée, le brouillon s’affiche':'réponse en route : session '+name+' en silence pendant l’attente, rien n’en est affiché',async()=>{
 const plan=await b.plan('a','2027-01-18','2027-01-24',[dish('Soupe du jour',{desc:SECRET})]),p=await open();await p.unfold();const edit=p.locator(`[data-plan-card="${plan.id}"]`).getByRole('button',{name:/Modifier/});await edit.waitFor();await p.waitForTimeout(400);
 const shown=await p.evaluate(()=>document.getElementById('manageDailyMenu').textContent.includes('Omble'));assert.equal(shown,false,'pas encore à l’écran');await traceSecret(p);
 // « Modifier » : un seul appel, dont la réponse est le brouillon. Elle est retenue en route.
 await calm(p);const other=who&&who!=='='&&await session(who);let free;p.late.hold=new Promise(r=>{free=r});await edit.click();for(let i=0;i<100&&!p.late.seen;i++)await p.waitForTimeout(50);await p.waitForTimeout(300);
 const m=p.bearers.length;assert.equal(p.late.seen,1,'une seule réponse retenue : aucun appel suivant ne peut effacer à sa place');assert.ok(p.bearers.every(t=>sid(t)===sid(p.bearers[0])),'partie avec le bon jeton');assert.equal(await p.box.count(),1);
 if(who==='='){free();await p.waitForFunction(x=>[...document.querySelectorAll('.rmdm-dish [data-f]')].some(f=>f.value===x),SECRET);assert.ok(await p.evaluate(()=>window.__leak)>0);return p.done()}
 await swap(p,other);free();await p.box.waitFor({state:'detached',timeout:3000});// Bien avant la prochaine relecture périodique (20 s).
 await p.waitForTimeout(500);await quiet(p,m,name);assert.equal(await p.evaluate(()=>window.__leak),0,'jamais dans la page, même un instant');await clean(p);await p.done();
});
// Une écriture déjà partie a pu être faite par le serveur : l'effacement ne l'annule pas, et l'écran ne prétend rien.
const plans=async()=>Number(await b.db.admin('select count(*) from private.rm_menu_plans'));
for(const [name,who] of SWAPS)scenario('enregistrement en route : session '+name+' en silence, ni confirmation ni trace, et aucune annulation prétendue',async()=>{
 await b.plan('a','2027-01-11','2027-01-17',WEEK());const p=await open();await p.unfold();await p.btn('Nouvelle suggestion').click();await p.locator('.rmdm-quick input').waitFor();await quick(p,'Plat',SECRET+' 31');await p.locator('.rmdm-dish').first().waitFor();const before=await plans();await calm(p);const other=who&&await session(who);
 let free;p.late.hold=new Promise(r=>{free=r});await p.btn('Enregistrer en brouillon').click();for(let i=0;i<100&&!p.late.seen;i++)await p.waitForTimeout(50);assert.equal(p.late.seen,1);assert.equal(await plans(),before+1,'déjà fait par le serveur');assert.equal((await p.evaluate(()=>window.__menuKeys())).length,1,'trace de l’envoi');const m=p.bearers.length;
 await swap(p,other);free();await p.box.waitFor({state:'detached',timeout:3000});await p.waitForTimeout(500);await quiet(p,m,name);assert.equal(await plans(),before+1,'effet conservé');await clean(p);await p.done();
});
scenario('enregistrement en route : session illisible au retour, l’envoi reste à vérifier, puis confirmé sans rien renvoyer',async()=>{
 await b.plan('a','2027-01-11','2027-01-17',WEEK());const p=await open('a',{watch:300});await p.unfold();await p.btn('Nouvelle suggestion').click();await p.locator('.rmdm-quick input').waitFor();await quick(p,'Plat',SECRET+' 31');await p.locator('.rmdm-dish').first().waitFor();const before=await plans();
 let free;p.late.hold=new Promise(r=>{free=r});await p.btn('Enregistrer en brouillon').click();for(let i=0;i<100&&!p.late.seen;i++)await p.waitForTimeout(50);await p.evaluate(()=>{window.__mine=localStorage.getItem('banc-session');localStorage.setItem('banc-session','{coupé')});free();p.late.hold=null;await p.locator('.rmdm-wait').waitFor();await p.waitForTimeout(600);assert.equal((await p.evaluate(()=>window.__menuKeys())).length,1,'trace gardée');
 await p.evaluate(()=>localStorage.setItem('banc-session',window.__mine));await p.btn('Vérifier maintenant').click();await has(p.locator('.rmdm-toast'),/Envoi confirmé/);assert.equal(await plans(),before+1,'une seule écriture');await p.done();
});
scenario('même session, page laissée ouverte : dix relectures et cinquante retours, ni appel, ni redessin, ni perte de focus',async()=>{
 await b.plan('a','2027-01-11','2027-01-17',WEEK());const p=await open('a',{watch:300});await p.unfold();await typing(p);await calm(p);
 // L'annonce « plat ajouté » est écrite juste après la saisie : elle doit l'être avant de commencer à observer.
 await p.waitForFunction(()=>document.querySelector('.rmdm-sr').textContent);await watchDom(p);const n=p.bearers.length,asked=()=>p.asked.filter(u=>/rm_menu|auth\/v1/.test(u)).length,before=asked();
 await p.evaluate(()=>{window.__reads=0;const get=Storage.prototype.getItem;Storage.prototype.getItem=function(k){if(k==='banc-session'&&/DailyMenu/.test(Error().stack))window.__reads++;return get.call(this,k)}});await p.waitForTimeout(3300);const reads=await p.evaluate(()=>window.__reads);assert.ok(reads>=8&&reads<=12,'relectures : '+reads);
 await p.evaluate(()=>{for(let i=0;i<50;i++)window.dispatchEvent(new Event('focus'))});assert.deepEqual(await p.evaluate(()=>window.__moves),[]);assert.deepEqual(await field(p),KEPT);assert.equal(asked(),before,'ni menu, ni Auth');await quiet(p,n,'même session');
 // Jeton réellement renouvelé : même identifiant de session, donc rien ne bouge non plus.
 assert.equal(await p.evaluate(async()=>(await window.__client.auth.refreshSession()).error),null);await p.waitForTimeout(1500);assert.deepEqual(await field(p),KEPT);assert.equal(sid(p.bearers.at(-1)),sid(p.bearers[0]));assert.equal(await p.locator('.rmdm-dish').count(),3);await p.done();
});
// ---------- R4 : même session, mais expirée ; fenêtre ouverte pendant l'attente ----------
const claimsOf=s=>JSON.parse(Buffer.from(s.access_token.split('.')[1],'base64url')),mine=p=>p.evaluate(()=>JSON.parse(localStorage.getItem('banc-session')));
// Vrai jeton de la même session, signé par le banc, dont l'échéance est passée de 24 h.
const expired=s=>{const exp=Math.floor(Date.now()/1000)-86400;return {...s,access_token:b.sign({...claimsOf(s),iat:exp-3600,exp}),expires_at:exp}};
const unseen=async(p,why)=>{assert.equal(await p.evaluate(()=>[...document.querySelectorAll('#manageDailyMenu .rmdm, #manageDailyMenu .rmdm *')].filter(x=>getComputedStyle(x).visibility!=='hidden').length),0,why+' : rien de visible');assert.doesNotMatch(await p.locator('body').ariaSnapshot(),/Omble|Velouté|Publier|Arachides|Enregistrer en brouillon/,why+' : rien pour une aide technique')};
const shown=p=>p.waitForFunction(()=>{const m=document.querySelector('.rmdm');return m&&getComputedStyle(m).visibility==='visible'&&!document.querySelector('.rmdm-wait')});
scenario('même session expirée depuis 24 h : voilée sans rien demander au réseau, rendue intacte après un vrai renouvellement',async()=>{
 await b.plan('a','2027-01-11','2027-01-17',WEEK());const p=await open('a',{watch:300});await p.unfold();await typing(p);await calm(p);const now=await mine(p),n=p.bearers.length,auth=()=>p.asked.filter(u=>/auth\/v1/.test(u)).length,before=auth();
 await swap(p,expired(now));await p.locator('.rmdm-wait').waitFor({timeout:3000});await unseen(p,'expirée');assert.equal(await p.box.count(),1,'rien d’effacé');
 await p.locator('.rmdm-wait').getByRole('button',{name:'Vérifier'}).click();await p.waitForTimeout(900);await unseen(p,'après Vérifier');await quiet(p,n,'expirée');assert.equal(auth(),before,'ni renouvellement, ni lecture Auth');
 const r=await b.api(38871,'/token?grant_type=refresh_token',{body:{refresh_token:now.refresh_token}});assert.equal(r.status,200);assert.equal(claimsOf(r.body).session_id,claimsOf(now).session_id,'même session');assert.notEqual(r.body.access_token,now.access_token);
 await p.evaluate(()=>document.activeElement.blur());await swap(p,r.body);await shown(p);assert.deepEqual(await field(p),KEPT);await quiet(p,n,'renouvelée');assert.equal(auth(),before);await p.done();
});
for(const [name,who] of SWAPS)scenario('session expirée puis '+name+' : effacée sans réapparaître',async()=>{
 await b.plan('a','2027-01-11','2027-01-17',WEEK());const p=await open('a',{watch:300});await p.unfold();await STATES['une fenêtre ouverte'](p);await calm(p);const n=p.bearers.length,other=who&&await session(who);await swap(p,expired(await mine(p)));await p.locator('dialog.rmdm-wait[open]').waitFor({timeout:3000});
 await p.evaluate(()=>{window.__back=false;const m=document.querySelector('.rmdm');new MutationObserver(()=>{if(m.isConnected&&getComputedStyle(m).visibility!=='hidden')window.__back=true}).observe(m,{attributes:true})});
 await swap(p,other&&expired(other));await p.box.waitFor({state:'detached',timeout:3000});assert.equal(await p.evaluate(()=>window.__back),false);await quiet(p,n,name);await clean(p);
 // Plus aucune fenêtre : le reste de Gestion répond.
 const head=p.locator('[data-screen="administration"] details:not(#manageDailyMenu) > summary.managementGroupHead:visible').first(),was=await head.evaluate(x=>x.parentElement.open);await head.click();assert.equal(await head.evaluate(x=>x.parentElement.open),!was);await p.done();
});
for(const [where,o] of [['téléphone, clair',{width:390,viewport:{width:390,height:520}}],['téléphone, sombre',{width:390,theme:'dark'}],['ordinateur au clavier, clair',{}],['ordinateur au clavier, sombre',{theme:'dark'}]])scenario('fenêtre ouverte et session à vérifier, '+where+' : attente lisible, Vérifier, Fermer, reste de Gestion libre, puis reprise exacte',async()=>{
 await b.plan('a','2027-01-11','2027-01-17',WEEK());const touch=Boolean(o.width),p=await open('a',{watch:300,...o});await p.unfold();await STATES['une fenêtre ouverte'](p);
 const press=async(name,key)=>{const x=p.locator('.rmdm-wait').getByRole('button',{name,exact:true});if(touch)return x.tap();if(key)return p.keyboard.press(key);await x.focus();await p.keyboard.press('Enter')};
 // Saisie de la fenêtre, pas encore validée.
 const boxes=p.dlg.locator('input[type=checkbox]');for(const i of [1,3])await boxes.nth(i).check();await p.evaluate(()=>{window.__d=document.querySelector('.rmdm-dlg');window.__nodes=[...window.__d.querySelectorAll('*')];window.__field=[...window.__d.querySelectorAll('input')][3];window.__field.focus();window.__d.scrollTop=40;window.__top=window.__d.scrollTop});
 const same=()=>p.evaluate(()=>[window.__d.matches(':modal'),[...window.__d.querySelectorAll('*')].every((x,i)=>x===window.__nodes[i]),[...window.__d.querySelectorAll('input[type=checkbox]')].map((x,i)=>x.checked?i:-1).filter(i=>i>=0),document.activeElement===window.__field,window.__d.scrollTop===window.__top]),exact=[true,true,[1,3],true,true];assert.deepEqual(await same(),exact);if(o.viewport)assert.equal(await p.evaluate(()=>window.__top),40,'petit écran : la fenêtre défile');
 await calm(p);const n=p.bearers.length,own=await mine(p),lose=()=>p.evaluate(()=>localStorage.setItem('banc-session','{coupé')),wait=p.locator('dialog.rmdm-wait[open]');
 // 1. Preuve revenue seule : tout est rendu sans geste.
 await lose();await p.waitForFunction(()=>getComputedStyle(document.querySelector('.rmdm')).visibility==='hidden');
 assert.equal(await p.evaluate(()=>[...document.querySelectorAll('button,summary,a[href]')].some(x=>{const r=x.getBoundingClientRect(),e=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return e&&(x===e||x.contains(e))})),true,'au moins une commande atteignable au doigt ou à la souris');
 await wait.waitFor({timeout:3000});await unseen(p,'attente');await swap(p,own);await shown(p);assert.deepEqual(await same(),exact);
 // 2. Attente : une vraie fenêtre, nommée, avec deux boutons atteignables.
 await lose();await wait.waitFor({timeout:3000});await unseen(p,'attente');assert.equal(await wait.evaluate(x=>x.matches(':modal')&&x.contains(document.activeElement)),true);assert.equal(await p.getByRole('dialog').count(),1);await has(p.getByRole('dialog',{name:/Vérification de la session/}),/masqué/);assert.equal(await wait.getByRole('status').count(),1);
 await shot(p,'attente-'+(touch?'tel':'pc')+'-'+(o.theme||'light'));
 for(const name of ['Vérifier','Fermer']){const r=await wait.getByRole('button',{name,exact:true}).evaluate(x=>{const r=x.getBoundingClientRect(),e=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return [r.width>=44&&r.height>=44,r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,x===e||x.contains(e)]});assert.deepEqual(r,[true,true,true],name)}
 const ratio=await wait.evaluate(box=>{const rgb=c=>c.match(/[\d.]+/g).map(Number),l=c=>{const [r,g,b]=rgb(c).map(v=>(v/=255)<=.03928?v/12.92:((v+.055)/1.055)**2.4);return .2126*r+.7152*g+.0722*b},bg=x=>{for(;x;x=x.parentElement){const c=getComputedStyle(x).backgroundColor;if(rgb(c)[3]!==0)return c}return 'rgb(255,255,255)'};return Math.min(...[...box.querySelectorAll('h2,p,button')].map(x=>{const [a,b]=[l(getComputedStyle(x).color),l(bg(x))].sort((a,b)=>b-a);return (a+.05)/(b+.05)}))});assert.ok(ratio>=4.5,'contraste '+ratio);
 if(!touch){for(let i=0;i<5;i++){await p.keyboard.press('Tab');assert.equal(await p.evaluate(()=>{const a=document.activeElement;return a===document.body||Boolean(a.closest('.rmdm-wait'))}),true,'le clavier reste dans l’attente')}}
 await press('Vérifier');await has(wait,/toujours/i);await unseen(p,'après Vérifier');await p.waitForTimeout(500);await quiet(p,n,'Vérifier');
 // 3. Fermer ou Échap : l'attente reste dans la rubrique et le reste de Gestion répond.
 await press('Fermer','Escape');const note=p.locator('.rmdm-wait');await has(note,/Session|session/);assert.equal(await p.evaluate(()=>document.querySelectorAll(':modal').length),0);assert.equal(await note.evaluate(x=>x.contains(document.activeElement)),true,'focus gardé dans l’attente');await unseen(p,'refermée');
 const head=p.locator('[data-screen="administration"] details:not(#manageDailyMenu) > summary.managementGroupHead:visible').first(),was=await head.evaluate(x=>x.parentElement.open);if(touch)await head.tap();else{await head.focus();await p.keyboard.press('Enter')}assert.equal(await head.evaluate(x=>x.parentElement.open),!was,'autre rubrique utilisable');const at=await p.evaluate(()=>{window.__at=document.activeElement;return window.__at.tagName});
 // 4. Preuve revenue alors que la personne est ailleurs : annoncée, sans ouvrir de fenêtre ni prendre le focus.
 const ready=()=>p.waitForFunction(()=>/Session vérifiée/.test(document.querySelector('.rmdm-wait')?.textContent));await swap(p,own);await ready();assert.equal(await p.evaluate(()=>document.activeElement===window.__at),true,at);assert.equal(await p.evaluate(()=>document.querySelectorAll(':modal').length),0);await unseen(p,'vérifiée, pas encore reprise');
 // Ouvrir une autre rubrique a replié celle-ci, comme partout dans Gestion : on y revient.
 if(!await p.evaluate(()=>document.getElementById('manageDailyMenu').open))touch?await p.head.tap():await p.head.click();await has(note,/Session vérifiée/);await unseen(p,'rubrique rouverte');
 // Perdue de nouveau entre-temps : « Reprendre » revérifie et ne montre rien.
 await p.evaluate(()=>{window.__own=localStorage.getItem('banc-session');const b=document.querySelector('.rmdm-wait button');localStorage.setItem('banc-session','{coupé');b.click()});await unseen(p,'reperdue');await p.waitForFunction(()=>/toujours pas/.test(document.querySelector('.rmdm-wait').textContent));await swap(p,own);await ready();
 await press('Reprendre la saisie');await shown(p);assert.deepEqual(await same(),exact);await quiet(p,n,'reprise');
 // La fenêtre fonctionne encore : Échap la referme et le focus revient dans le menu.
 await p.keyboard.press('Escape');await p.waitForFunction(()=>!document.querySelector('.rmdm-dlg').open);await p.waitForFunction(()=>document.activeElement.closest('.rmdm')!==null,null,{timeout:2000});/* l'évènement de fermeture suit d'une tâche */await p.done();
});
// ---------- R5 : preuve revenue entre le geste et l'évènement « close » ; attente visible sans faire défiler ----------
for(const [how,o] of [['Fermer au doigt',{width:390}],['Fermer au clavier',{}],['Échap',{}]])scenario('preuve revenue juste après '+how+', avant la fin de la fermeture : aucune fenêtre ne se rouvre',async()=>{
 await b.plan('a','2027-01-11','2027-01-17',WEEK());const p=await open('a',{watch:600000,...o});await p.unfold();await STATES['une fenêtre ouverte'](p);await calm(p);const n=p.bearers.length,own=await mine(p);
 await p.evaluate(()=>{localStorage.setItem('banc-session','{coupé');window.dispatchEvent(new Event('focus'))});const box=p.locator('dialog.rmdm-wait[open]');await box.waitFor();
 // Dès que la fenêtre d'attente se ferme, et avant que la page n'en soit prévenue, la session redevient lisible et le retour de focus la fait relire.
 await p.evaluate(own=>{const x=document.querySelector('dialog.rmdm-wait');window.__seen=[];x.addEventListener('close',()=>window.__seen.push('close'),true);const m=new MutationObserver(()=>{if(x.open&&x.isConnected)return;m.disconnect();window.__seen.push('preuve');localStorage.setItem('banc-session',JSON.stringify(own));window.dispatchEvent(new Event('focus'))});m.observe(document.getElementById('manageDailyMenu'),{subtree:true,childList:true,attributes:true,attributeFilter:['open']})},own);
 if(how==='Échap')await p.keyboard.press('Escape');else if(o.width)await box.getByRole('button',{name:'Fermer'}).tap();else{await box.getByRole('button',{name:'Fermer'}).focus();await p.keyboard.press('Enter')}
 await p.waitForTimeout(400);assert.equal(await p.evaluate(()=>window.__seen[0]),'preuve','la preuve est bien arrivée avant « close »');
 assert.equal(await p.evaluate(()=>document.querySelectorAll(':modal').length),0,'aucune fenêtre rouverte');await unseen(p,'après '+how);
 const note=p.locator('div.rmdm-wait');await has(note,/Session vérifiée/);await note.getByRole('button',{name:'Reprendre la saisie'}).click();await shown(p);assert.equal(await p.evaluate(()=>document.querySelector('.rmdm-dlg').matches(':modal')),true);await quiet(p,n,how);await p.done();
});
// Entièrement dans l'écran, au-dessus de la barre de navigation, et rien devant.
const inView=p=>p.evaluate(()=>{const x=document.querySelector('div.rmdm-wait'),r=x.getBoundingClientRect(),b=x.querySelector('button').getBoundingClientRect(),hit=(a,c)=>{const e=document.elementFromPoint(a,c);return Boolean(e)&&x.contains(e)};return [r.top>=0&&r.bottom<=innerHeight,hit(r.x+r.width/2,r.y+8),hit(r.x+r.width/2,r.bottom-6),hit(b.x+b.width/2,b.y+b.height/2)]});
for(const [where,o] of [['petit téléphone',{width:360,viewport:{width:360,height:480}}],['téléphone, sombre',{width:390,theme:'dark'}],['téléphone couché',{width:740,viewport:{width:740,height:360},isMobile:true}],['ordinateur',{viewport:{width:1280,height:600}}]])scenario('session à vérifier pendant une saisie, '+where+' : attente visible à chaque défilement, page et champ actif inchangés',async()=>{
 await b.plan('a','2027-01-11','2027-01-17',WEEK());const p=await open('a',{watch:300,...o});await p.unfold();await typing(p);await calm(p);const n=p.bearers.length,own=await mine(p);
 await p.locator('.rm-palette-hint').waitFor({state:'detached'});/* astuce du clavier, déjà en place : 12 s après le chargement */const places=await p.evaluate(()=>{const r=document.querySelector('.rmdm').getBoundingClientRect(),y=scrollY;return [r.top+y-20,r.top+y+(r.height-innerHeight)/2].map(Math.round)});assert.ok(places[1]>places[0],'contenu plus haut que l’écran');
 for(const y of places){
  await p.evaluate(y=>{window.__field.focus({preventScroll:true});scrollTo({top:y,behavior:'instant'})},y);const at=await p.evaluate(()=>scrollY);
  await p.evaluate(()=>localStorage.setItem('banc-session','{coupé'));await p.locator('div.rmdm-wait').waitFor();await p.waitForTimeout(80);
  assert.deepEqual(await inView(p),[true,true,true,true],'défilement '+y);assert.equal(await p.evaluate(()=>scrollY),at,'la page ne bouge pas');assert.equal(await p.evaluate(()=>document.activeElement===document.body),true,'le focus n’est pas pris');await unseen(p,where);
  if(y===places[1])await shot(p,'note-'+o.width+'-'+(o.theme||'light'));
  await swap(p,own);await shown(p);assert.equal(await p.evaluate(()=>scrollY),at,'retour au même endroit');assert.deepEqual(await field(p),KEPT);
 }
 await quiet(p,n,where);await p.done();
});
for(const [where,o] of [['petit téléphone',{width:360,viewport:{width:360,height:480}}],['téléphone couché',{width:740,viewport:{width:740,height:360},isMobile:true}]])scenario('attente refermée, '+where+' : la note reste visible, sans faire défiler la page',async()=>{
 await b.plan('a','2027-01-11','2027-01-17',WEEK());const p=await open('a',{watch:300,...o});await p.unfold();await STATES['une fenêtre ouverte'](p);const own=await mine(p),at=await p.evaluate(()=>scrollY);
 await p.evaluate(()=>localStorage.setItem('banc-session','{coupé'));await p.locator('dialog.rmdm-wait[open]').getByRole('button',{name:'Fermer'}).tap();await p.locator('div.rmdm-wait').waitFor();await p.waitForTimeout(100);
 assert.deepEqual(await inView(p),[true,true,true,true]);assert.equal(await p.evaluate(()=>scrollY),at);await swap(p,own);await has(p.locator('div.rmdm-wait'),/Session vérifiée/);assert.deepEqual(await inView(p),[true,true,true,true]);assert.equal(await p.evaluate(()=>scrollY),at);await p.done();
});
// Un navigateur sans écran ne cache pas vraiment ses onglets : l'état est simulé, les évènements sont ceux du navigateur.
const HIDE=`window.__show=v=>{for(const [k,x] of [['hidden',!v],['visibilityState',v?'visible':'hidden']])Object.defineProperty(document,k,{configurable:true,get:()=>x});document.dispatchEvent(new Event('visibilitychange'))};`;
scenario('onglet caché puis rouvert : contenu masqué entre-temps, rendu tel quel à la même session, jamais remontré à une autre',async()=>{
 for(const way of ['onglet','page'])for(const [name,who] of [['même session','='],...SWAPS]){
  await b.wipe();await b.plan('a','2027-01-11','2027-01-17',WEEK());const p=await open('a',{watch:300});await p.unfold();await typing(p);await p.evaluate(HIDE);await calm(p);const n=p.bearers.length,other=who&&who!=='='&&await session(who);
  await p.evaluate(way=>way==='onglet'?window.__show(false):window.dispatchEvent(new Event('pagehide')),way);assert.equal(await p.locator('.rmdm').evaluate(x=>getComputedStyle(x).opacity),'0');
  if(who!=='=')await swap(p,other);await p.waitForTimeout(1000);assert.equal(await p.box.count(),1,'caché : aucune relecture');await watchDom(p);
  // Constaté dans la même tâche que le retour : avant tout dessin par le navigateur.
  const now=await p.evaluate(way=>{way==='onglet'?window.__show(true):window.dispatchEvent(new Event('pageshow'));const m=document.querySelector('#manageDailyMenu .rmdm');return m&&getComputedStyle(m).opacity},way);
  if(who==='='){assert.equal(now,'1');assert.deepEqual(await field(p),KEPT);assert.ok((await p.evaluate(()=>window.__moves)).every(x=>/^attributes style/.test(x)),'ni redessin, ni passage du focus')}else{assert.equal(now,null,name);await clean(p)}
  await quiet(p,n,name);await p.done();
 }
});
scenario('autre onglet réel : la session qu’il remplace est vue aussitôt, sans attendre la relecture périodique',async()=>{
 for(const [name,who] of SWAPS){await b.wipe();await b.plan('a','2027-01-11','2027-01-17',WEEK());const p=await open();await p.unfold();await typing(p);await calm(p);const n=p.bearers.length,tab=await p.context().newPage(),other=who&&await session(who);await tab.goto(DEV+'/manifest.json');await tab.evaluate(()=>localStorage.setItem('autre-reglage','1'));await p.waitForTimeout(300);assert.deepEqual(await field(p),KEPT);
  const t=Date.now();await swap(tab,other);await p.box.waitFor({state:'detached',timeout:3000});assert.ok(Date.now()-t<3000,name);await quiet(p,n,name);await clean(p);await p.done()}
});
scenario('session illisible sur ce poste : menu voilé et muet, rendu intact à la même session, jamais à une autre',async()=>{
 for(const shape of ['une saisie en cours','une fenêtre ouverte']){
  await b.wipe();await b.plan('a','2027-01-11','2027-01-17',WEEK());const p=await open('a',{watch:300});await p.unfold();await STATES[shape](p);if(shape!=='une saisie en cours')await p.evaluate(()=>{window.__field=document.activeElement});await calm(p);const n=p.bearers.length,who=await p.evaluate(()=>{window.__mine=localStorage.getItem('banc-session');return document.activeElement===window.__field});assert.ok(who);
  await p.evaluate(()=>{window.__nodes=[...document.querySelectorAll('#manageDailyMenu .rmdm *')];localStorage.setItem('banc-session','{coupé')});await has(p.locator('.rmdm-wait'),/Vérification de la session/);
  assert.equal(await p.evaluate(()=>[...document.querySelectorAll('#manageDailyMenu .rmdm, #manageDailyMenu .rmdm *')].filter(x=>getComputedStyle(x).visibility!=='hidden').length),0,'rien de visible ni de lisible par une aide technique');
  assert.doesNotMatch(await p.locator('#manageDailyMenu').ariaSnapshot(),/Omble|Velouté|Publier/);assert.equal(await p.evaluate(()=>document.activeElement===window.__field),false);await p.keyboard.type('zz');await p.waitForTimeout(700);await quiet(p,n,'illisible');
  await p.evaluate(()=>localStorage.setItem('banc-session',window.__mine));await p.waitForFunction(()=>getComputedStyle(document.querySelector('.rmdm')).visibility==='visible');assert.equal(await p.locator('.rmdm-wait').count(),0);
  assert.equal(await p.evaluate(()=>{const now=[...document.querySelectorAll('#manageDailyMenu .rmdm *')];return now.length===window.__nodes.length&&now.every((x,i)=>x===window.__nodes[i])}),true,'mêmes éléments');if(shape==='une saisie en cours')assert.deepEqual(await field(p),KEPT);else assert.equal(await p.evaluate(()=>document.activeElement===window.__field&&document.querySelector('.rmdm-dlg').open),true);
  await p.evaluate(()=>localStorage.setItem('banc-session','{coupé'));await p.locator('.rmdm-wait').waitFor();await p.evaluate(()=>{window.__back=false;const m=document.querySelector('.rmdm');new MutationObserver(()=>{if(m.isConnected&&getComputedStyle(m).visibility!=='hidden')window.__back=true}).observe(m,{attributes:true})});await swap(p,await session('a'));await p.box.waitFor({state:'detached',timeout:5000});assert.equal(await p.evaluate(()=>window.__back),false,'aucune réapparition');await quiet(p,n,'illisible puis autre');await clean(p);await p.done();
 }
});
scenario('même compte reconnecté dans la page : l’ancien écran est retiré sans appel',async()=>{
 await b.plan('a','2027-01-11','2027-01-17',WEEK());const p=await open();await p.unfold();const n=p.bearers.length,s=await session('a');
 await p.evaluate(s=>window.__client.auth.setSession({access_token:s.access_token,refresh_token:s.refresh_token}),s);await p.waitForTimeout(700);await clean(p);assert.equal(p.bearers.length,n);await p.done();
});
scenario('renouvellements rapprochés et horloge du poste en avance : une seule vérification, ni boucle ni oubli',async()=>{
 await b.plan('a','2027-01-11','2027-01-17',WEEK());const p=await open();await p.unfold();let n=p.bearers.length;
 await p.evaluate(async()=>{for(let i=0;i<3;i++)await window.__client.auth.refreshSession()});await p.waitForTimeout(1000);assert.equal(p.bearers.length,n+1,'trois renouvellements');await p.done();
 const q=await open('a',{gap:3000});await q.unfold();n=q.bearers.length;await q.evaluate(()=>{const real=Date.now;const {exp,iat}=JSON.parse(atob(JSON.parse(localStorage.getItem('banc-session')).access_token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));Date.now=()=>real()+(exp-iat-60)*1000;window.__auth.events.length=0;return window.__client.auth.refreshSession()});// Avance : une minute de moins que la durée d'un jeton. Le client Auth le renouvelle à chaque lecture, mais il reste valable ici. Délai d'une minute ramené à 3 s ici seulement.
 await q.waitForTimeout(8000);const seen=[q.bearers.length-n,await q.evaluate(()=>window.__auth.events.filter(e=>e==='TOKEN_REFRESHED').length)];assert.ok(seen[0]>=1&&seen[0]<=3&&seen[1]<=9,'appels, renouvellements en 8 s : '+seen);await q.done();
});
scenario('horloge du poste en avance de plus d’une durée de jeton : menu voilé, ni boucle, ni appel, ni perte',async()=>{
 await b.plan('a','2027-01-11','2027-01-17',WEEK());const p=await open('a',{watch:300,gap:1000});await p.unfold();await typing(p);const n=p.bearers.length;await p.evaluate(()=>{window.__real=Date.now;Date.now=()=>window.__real()+2*3600*1000;window.__auth.events.length=0;return window.__client.auth.refreshSession()});
 await p.locator('.rmdm-wait').waitFor();await p.waitForTimeout(4000);const seen=await p.evaluate(()=>window.__auth.events.filter(e=>e==='TOKEN_REFRESHED').length);assert.ok(seen<=3,'renouvellements : '+seen);assert.equal(p.bearers.length,n,'aucun appel');
 await p.evaluate(()=>{Date.now=window.__real});await p.waitForFunction(()=>getComputedStyle(document.querySelector('.rmdm')).visibility==='visible');assert.deepEqual(await field(p),KEPT);await p.done();
});
scenario('jeton renouvelé après changement d’établissement : écran vidé, rien de l’autre établissement',async()=>{
 await b.plan('a','2027-01-11','2027-01-17',WEEK());await b.plan('b','2027-01-11','2027-01-17',[dish('Plat réservé au restaurant B')]);const p=await open();await p.unfold();await b.reassign('a',2);
 try{await p.evaluate(()=>window.__client.auth.refreshSession());await has(p.locator('.rmdm-problem'),/établissement a changé.*Rechargez la page/i);assert.doesNotMatch(await text(p.box),/Velouté|Lieu noir|Plat réservé/);assert.ok(!b.calls.some(c=>c.reply?.includes('Plat réservé')));await p.done()}finally{await b.reassign('a',1)}
});
scenario('session fermée ailleurs : rubrique, style et minuteries retirés, plus aucune requête',async()=>{
 await b.plan('a','2027-01-11','2027-01-17',WEEK());const p=await open();await p.unfold();await p.btn('Nouvelle suggestion').click();await p.evaluate(()=>window.__client.auth.signOut({scope:'local'}));await gone(p,'déconnexion');
 const n=b.calls.length;await p.evaluate(()=>{for(const e of ['online','resize','banc:push','restomanager:supabase-snapshot'])window.dispatchEvent(new Event(e));document.dispatchEvent(new Event('visibilitychange'))});await p.waitForTimeout(700);assert.equal(await p.box.count(),0);assert.equal(b.calls.length,n);await p.done();
});
scenario('autre personne connectée dans la même page : tout est retiré, aucune lecture avec son jeton',async()=>{
 await b.plan('a','2027-01-11','2027-01-17',WEEK());const p=await open();await p.unfold();const n=b.calls.length,s=await session('a2');
 await p.evaluate(s=>window.__client.auth.setSession({access_token:s.access_token,refresh_token:s.refresh_token}),s);await gone(p,'changement de compte');await p.waitForTimeout(500);assert.equal(b.calls.length,n);await p.done();
});
scenario('droit retiré pendant l’ouverture : le serveur refuse, rien n’est écrit',async()=>{
 await b.plan('a','2027-01-11','2027-01-17',WEEK());const p=await open();await p.unfold();const before=(await slot('a2','2027-01-14','lunch')).contentRev;await b.db.ok(`update public.staff_profiles set role='reception' where user_id='${b.people.a.id}'`);
 try{await p.btn('Masquer ce midi').click();await has(p.locator('.rmdm-problem'),/Responsable|réservé|droit/i);assert.equal((await slot('a2','2027-01-14','lunch')).contentRev,before);assert.equal((await slot('a2','2027-01-14','lunch')).source,'plan');await p.done()}finally{await b.db.ok(`update public.staff_profiles set role='fb_admin' where user_id='${b.people.a.id}'`)}
});
scenario('fichier du menu introuvable : Gestion reste entière, sans erreur',async()=>{
 const p=await open('a',{edit:async(file,route)=>{if(file.startsWith('ui/daily-menu/')){await route.fulfill({status:404,body:''});return 'fait'}}});await p.waitForTimeout(700);assert.equal(await p.box.count(),0);assert.ok((await categories(p)).includes('manageRooms'));await p.locator('#manageRoomsToggle').click();assert.equal(await p.locator('#manageRoomsToggle').getAttribute('aria-expanded'),'true');await p.done();
});
scenario('chargement lent annulé par une déconnexion : rien n’apparaît ensuite',async()=>{
 let free;const held=new Promise(r=>{free=r}),p=await open('a',{edit:async file=>{if(file==='ui/daily-menu/daily-menu-host.mjs')await held}});await p.evaluate(()=>window.__client.auth.signOut({scope:'local'}));await p.waitForFunction(()=>window.RestoNotificationContext===null);b.calls.length=0;free();await p.waitForTimeout(900);
 assert.equal((await trace(p)).dom,0);assert.equal(b.calls.length,0);await p.done();
});
scenario('largeurs 390, 834 et 1440, clair et sombre : ni débordement, ni bouton caché, contrôle axe',async()=>{
 await b.plan('a','2027-01-11','2027-01-17',WEEK());
 for(const [width,theme] of [[390,'light'],[390,'dark'],[834,'dark'],[1440,'light']]){
  const p=await open('a',{width,theme,reducedMotion:'reduce'});await p.evaluate(t=>{document.documentElement.dataset.theme=t},theme);await p.unfold();await p.locator('.rmdm-plan').first().getByRole('button',{name:/Modifier/}).click();await p.locator('.rmdm-dish').first().waitFor();
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'débordement '+width);
  const act=p.btn('Publier');await act.scrollIntoViewIfNeeded();const hit=await act.evaluate(x=>{const r=x.getBoundingClientRect(),y=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return {ok:x===y||x.contains(y),h:r.height,by:y?.className}});assert.ok(hit.ok&&hit.h>=44,width+' '+JSON.stringify(hit));
  await p.evaluate(axe);const bad=await p.evaluate(async()=>(await window.axe.run('#manageDailyMenuPanel',{runOnly:['wcag2a','wcag2aa','wcag21aa','wcag22aa']})).violations.map(v=>v.id+' '+v.nodes[0].html.slice(0,160)));assert.deepEqual(bad,[],width+' '+theme);
  // L'en-tête suit la feuille commune de Gestion : même aspect que les autres rubriques repliables natives (leur sous-titre gris est commun à toutes).
  const look=id=>p.locator('#'+id+' > summary small').evaluate(x=>{const c=getComputedStyle(x),h=getComputedStyle(x.closest('summary'));return [c.color,c.fontSize,h.minHeight,h.paddingLeft]});assert.deepEqual(await look('manageDailyMenu'),await look('manageEstablishment'));await shot(p,`gestion-${width}-${theme}`);await p.done();
 }
});

(async()=>{
 const only=process.env.RM_MENU_UI_ONLY,[part,parts]=(process.env.RM_MENU_UI_PART||'1/1').split('/').map(Number),chosen=list.filter((s,i)=>only?s.name.includes(only):i%parts===part-1);let failed=0;assert.ok(chosen.length,'aucun scénario');
 if(process.env.RM_MENU_SHOTS)fs.mkdirSync(process.env.RM_MENU_SHOTS,{recursive:true});
 try{
  b=await start();anon=(await (await fetch(b.url+'config.json')).json()).key;
  // Le navigateur ne peut joindre que ce poste : sinon il préparerait de lui-même une connexion vers l'origine virtuelle.
  browser=await chromium.launch({args:['--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'],...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
  for(const s of chosen){const t=Date.now();try{await b.wipe();errors.length=0;outside.length=0;await s.run();assert.deepEqual(errors,[]);assert.deepEqual(outside,[],'aucun hôte extérieur');console.log(`PASS ${s.name} (${Date.now()-t} ms)`)}catch(e){failed++;console.log('FAIL '+s.name+'\n  '+String(e.stack||e).split('\n').slice(0,14).join('\n  '));for(const c of browser.contexts())await c.close()}}
  console.log(`${chosen.length-failed}/${chosen.length} scénarios de raccord réussis`);if(failed)process.exitCode=1;
 }finally{await browser?.close();await b?.stop()}
})().catch(e=>{console.error(e);process.exitCode=1});
