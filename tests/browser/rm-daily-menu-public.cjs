'use strict';
// #173 lot 3 — encart QR. RÉEL : live.html, live.mjs, portal.css, modules du lot 3, lecteur dédié, fonctions SQL du menu (PostgreSQL 17 sans réseau).
// SIMULÉ : service de réservation et Turnstile (données fictives). Lot 5 : la page charge elle-même menu-start.mjs, livré ÉTEINT.
// « off » sert les fichiers livrés tels quels ; « on » remplace en mémoire la seule configuration du démarreur ; « sans » retire sa ligne (page d'avant le raccord).
const {start:startDatabase,proposal,lit,root}=require('../postgres/rm-daily-menu-support.cjs');
const https=require('node:https'),{execFileSync}=require('node:child_process'),os=require('node:os'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{pathToFileURL}=require('node:url'),{randomUUID}=require('node:crypto');
const {chromium}=require('playwright');
const NOON='2027-01-14T11:10:00Z',ONLY=process.env.RM_MENU_UI_ONLY,[PART,PARTS]=(process.env.RM_MENU_UI_PART||'1/1').split('/').map(Number),SHOTS=process.env.RM_MENU_SHOTS,DIR=process.env.RM_MENU_PUBLIC_DIR;
const TYPES={'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.json':'application/json'};
const dish=(name,o={})=>({id:null,kind:'main',name,desc:'',priceCents:null,allergens:null,...o});
const WEEK=[dish('Velouté de potimarron',{kind:'starter',priceCents:850,allergens:['milk','nuts'],desc:'Éclats de noisette et crème légère'}),dish('Lieu noir au beurre blanc',{priceCents:1850,allergens:['fish','milk']}),dish('Volaille rôtie au thym',{priceCents:1700}),dish('Oranges à la cannelle',{kind:'dessert',priceCents:700,allergens:[]})];
const TOKEN='t'.repeat(43),VISIT={party:2,date:'2027-01-14',service:'dinner',time:'19:00'};
const list=[],scenario=(name,run)=>list.push({name,run});
let db,browser,portal,api,mode,calls,gate,saved,asked=0,kit='on',wire=[],limit=1000,broken=false,hidden=null;

async function start(){
 db=await startDatabase();await db.ok(proposal('PROPOSAL'));
 // Droit d'essai, donné ici seulement à un rôle jetable : la proposition n'en donne aucun.
 await db.admin(`create role rm_menu_test_reader nologin;grant usage on schema public to rm_menu_test_reader;grant execute on function public.rm_menu_public_v1(text),public.rm_menu_rate_v1(text,integer) to rm_menu_test_reader;grant rm_menu_test_reader to postgres with set true;`);
 const file=f=>DIR&&fs.existsSync(path.join(DIR,path.basename(f)))?path.join(DIR,path.basename(f)):path.join(root,f);
 const {createMenuReader}=await import(pathToFileURL(file('supabase/proposals/rm-daily-menu/reader/rm-menu-reader.mjs')).href);
 const rpc=async(name,a)=>{if(broken)throw Error('panne d’essai');return db.json(`begin;set local role rm_menu_test_reader;select ${name==='rm_menu_rate_v1'?`public.rm_menu_rate_v1(${lit(a.p_address)},${a.p_limit})`:`public.rm_menu_public_v1(${lit(a.p_slug)})`};commit;`)};
 // Le lecteur n'accepte que des origines HTTPS : certificat jetable, jamais approuvé ailleurs que dans ce navigateur d'essai.
 const tls=fs.mkdtempSync(path.join(os.tmpdir(),'rm-menu-tls-')),K=path.join(tls,'k.pem'),C=path.join(tls,'c.pem');execFileSync('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1','-nodes','-keyout',K,'-out',C,'-days','1','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1'],{stdio:'ignore'});
 const cert={key:fs.readFileSync(K),cert:fs.readFileSync(C)};for(const f of [K,C])fs.unlinkSync(f);fs.rmdirSync(tls);
 const listen=async f=>{const s=https.createServer(cert,f);await new Promise(r=>s.listen(0,'127.0.0.1',r));s.origin='https://127.0.0.1:'+s.address().port;return s};
 let handle;
 // Autre origine que la page : le contrôle CORS du navigateur est donc réel.
 api=await listen(async(req,res)=>{
  const c={url:new URL(req.url,api.origin),at:Date.now(),headers:req.headers};calls.push(c);const rule=gate?.(c,calls.length);if(rule==='hang'){req.on('close',()=>{c.aborted=true});return}if(rule==='cut')return req.socket.destroy();if(rule?.hold)await rule.hold;
  if(rule?.reply){const [status,body,extra]=rule.reply;c.status=status;res.writeHead(status,{'content-type':'application/json','access-control-allow-origin':portal.origin,'access-control-expose-headers':'Retry-After',...extra});return res.end(body)}
  const r=await handle(limit)(new Request(c.url,{method:req.method,headers:{...(req.headers.origin?{origin:req.headers.origin}:{}),'x-adresse-essai':'192.0.2.7'}}));c.status=r.status;c.body=await r.text();res.writeHead(r.status,Object.fromEntries(r.headers));res.end(c.body);
 });
 const day=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'].map(d=>({day:d,lunch:{enabled:true,start:'12:00',lastArrival:'13:30'},dinner:{enabled:true,start:'19:00',lastArrival:'21:30'}}));
 const profile=()=>({name:'Le Jardin',today:'2027-01-14',serverTime:NOON,maxParty:12,leadMinutes:30,horizonDays:30,pendingMinutes:60,hotelGuestsEnabled:mode==='hotel-on',emailRequired:true,address:'1 rue Fictive',phone:'+33 1 00 00 00 00',openingHours:day,publicProfile:{description:'Établissement entièrement fictif.'},privacyNotice:'Données fictives.',cancellationNotice:'Annulation fictive.',privacyContact:'Email : fictif@example.test'});
 const record=(state,o={})=>({reference:'WEB-0A1B2C3D4E5F',state,version:1,draft:VISIT,deadline:'2027-01-14T11:20:00Z',canModify:false,canCancel:false,...o}),confirmed=()=>record('confirmed',{version:2,booking:VISIT,contact:{firstName:'Camille',lastName:'Fictif',email:'fictif@example.test',phone:'',notes:'',guestType:'external'},managementToken:TOKEN,canModify:true,canCancel:true});
 const booking=body=>{
  saved.push(body);if(mode==='lent'&&body.action==='read')return null;if(mode==='dispo-ko'&&body.action==='availability')return [503,{error:{code:'UNAVAILABLE',message:'Service indisponible.'}}];const slots=['19:00','19:15','19:30','19:45','20:00'].map(time=>({time,available:true,level:'normal'}));
  if(mode==='profile-ko'&&body.action==='profile')return [503,{error:{code:'UNAVAILABLE',message:'Service indisponible.'}}];
  if(body.action==='hold'&&mode==='turnstile'&&!body.challenge)return [429,{error:{code:'CHALLENGE',message:'Vérification requise.'}}];
  return [200,{data:{profile,availability:()=>({serverTime:NOON,slots}),hold:()=>record('draft'),recover:()=>record('draft'),release:()=>record('expired'),submit:confirmed,read:confirmed,modify:confirmed}[body.action]()}];
 };
 portal=await listen((req,res)=>{const parts=[];req.on('data',b=>parts.push(b));req.on('end',()=>{
  const url=new URL(req.url,portal.origin),send=(code,type,body)=>{res.writeHead(code,{'content-type':type,'cache-control':'no-store'});res.end(body)};
  if(url.pathname==='/__booking'){const answer=booking(JSON.parse(Buffer.concat(parts)));if(!answer)return;const [code,body]=answer;wire.push({method:req.method,url:url.pathname+url.search,type:req.headers['content-type'],sent:JSON.parse(Buffer.concat(parts)),code,body});return send(code,TYPES['.json'],JSON.stringify(body))}
  if(url.pathname==='/reservation/runtime.json')return send(200,TYPES['.json'],JSON.stringify({schema:1,channel:'dev',activated:mode!=='closed',api:'/__booking',allowedApiOrigin:portal.origin,...(mode==='turnstile'?{turnstileSiteKey:'essai-fictif-0000'}:{})}));
  if(url.pathname==='/reservation/menu-start.mjs'&&kit==='on'){const source=fs.readFileSync(file('reservation/menu-start.mjs'),'utf8'),off=/Object\.freeze\(\{enabled:false,.*\}\);\n/;assert.match(source,off);return send(200,TYPES['.mjs'],source.replace(off,JSON.stringify({enabled:true,endpoint:api.origin+'/menu',allowedOrigin:api.origin,pages:[portal.origin]})+';\n'))}
  if(hidden&&url.pathname==='/reservation/'+hidden)return send(404,'text/plain','');
  const f=file(path.normalize(decodeURIComponent(url.pathname)).slice(1));if(!TYPES[path.extname(f)]||!fs.existsSync(f)||!path.resolve(f).startsWith(root)&&!DIR)return send(404,'text/plain','');
  let body=fs.readFileSync(f);
  if(url.pathname==='/reservation/live.html'){body=body.toString().replace(/connect-src 'self'/,`connect-src 'self' ${api.origin}`);const line=/  <script type="module" src="menu-start\.mjs[^\n]*\n/;if(kit==='sans'){assert.match(body,line);body=body.replace(line,'')}}
  send(200,TYPES[path.extname(f)],body);
 })});
 handle=limit=>createMenuReader({config:{enabled:true,origins:[portal.origin],addressHeader:'x-adresse-essai',limit},rpc});
 browser=await chromium.launch(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{});
}
// ---------- Gestion : vraie fonction du lot 1 ----------
const staff=async(action,payload)=>{const r=await db.staff(1,action,payload);assert.ok(!r.error,action+' '+JSON.stringify(r.error));return r.data};
async function publish(items=WEEK,startsOn='2027-01-11',endsOn='2027-01-17'){const d=await staff('save_draft',{operation:randomUUID(),id:null,expectedDraftRev:0,startsOn,endsOn,items}),p=await staff('preview',{action:'publish',id:d.id,draftRev:1,conflicts:'keep'});return {...d,...await staff('publish',{operation:randomUUID(),token:p.token})}}
const slot=async(date,service)=>(await staff('state',{from:date,to:date})).services.find(x=>x.service===service);
const sql=q=>db.admin('set session_replication_role=replica;'+q);
const wipe=async()=>{await sql('truncate private.rm_menu_plans,private.rm_menu_slots,private.rm_menu_overrides,private.rm_menu_generations,private.rm_menu_dish_states,private.rm_menu_previews,private.rm_menu_operations,private.rm_menu_audit,private.rm_menu_dishes cascade;');await db.admin('delete from public.service_closures;');await db.clock(NOON)};
const override=async(date,service,mode,items=null)=>staff('set_override',{operation:randomUUID(),date,targets:[{service,contentRev:(await slot(date,service)).contentRev}],mode,items});
const withdraw=async d=>{const p=await staff('preview',{action:'withdraw',id:d.id,publishedRev:d.publishedRev,keepOverrides:true});return staff('withdraw',{operation:randomUUID(),token:p.token})};
const soldOut=async(date,service,name)=>{const c=await slot(date,service),x=c.items.find(i=>i.name.startsWith(name));return staff('set_dish',{operation:randomUUID(),date,service,dishId:x.id,state:'out',expected:{contentRev:c.contentRev,dishRev:x.dishRev}})};

// ---------- Page ----------
// Le serveur d'essai note un appel avant que la page n'en ait lu la réponse. Témoin côté page : réponse entièrement lue, puis deux tâches
// complètes, donc tout ce que la page en fait est terminé. Sans lui, « aucune écriture » pourrait être constaté trop tôt.
const consumed=async(p,n)=>{await p.waitForFunction(n=>window.__consumed>=n,n,{polling:50});await p.evaluate(async()=>{for(let i=0;i<2;i++)await new Promise(r=>{const c=new MessageChannel();c.port1.onmessage=r;c.port2.postMessage(0)})})};
async function open({m='normal',k,hash='',query='?restaurant=resto-fictif',width=390,dark=false,clock=true,ready=true,touch=width<768}={}){
 mode=m;kit=k??(['off','sans'].includes(m)?m:'on');const c=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:width<768?844:900},hasTouch:touch,isMobile:touch,locale:'fr-FR',timezoneId:'America/Toronto',colorScheme:dark?'dark':'light',serviceWorkers:'block',reducedMotion:'reduce',deviceScaleFactor:SHOTS?2:1});
 await c.addInitScript(()=>{window.__consumed=0;const text=Response.prototype.text;Response.prototype.text=function(){const mine=this.url.includes('/menu?'),r=text.call(this);if(mine)r.then(()=>{window.__consumed++},()=>{});return r}});
 const p=await c.newPage();p.errors=[];p.loaded=[];p.on('request',q=>p.loaded.push(new URL(q.url()).pathname));p.on('request',q=>{if(q.url().startsWith(api.origin))asked++});   // émises, même abandonnées avant le serveur
 p.on('pageerror',e=>p.errors.push(e.message));p.on('console',x=>{if(x.type()==='error'&&!/Failed to load resource|ERR_/.test(x.text()))p.errors.push(x.text())});
 await p.route('https://challenges.cloudflare.com/**',r=>r.fulfill({contentType:'text/javascript',body:`window.turnstile={render(h,o){window.__widgets=(window.__widgets||0)+1;const f=document.createElement('button');f.type='button';f.id='faux-widget';f.textContent='Vérifier';f.onclick=()=>o.callback('jeton-fictif');h.append(f);return 1},remove(){window.__removed=true}};`}));
 // Horloge simulée : décalage aléatoire fixé, sinon une même avance contient un ou deux essais selon le tirage. Il est prouvé à part (Node).
 if(clock){await p.clock.install({time:new Date('2027-01-14T11:10:00Z')});await p.addInitScript(()=>{Math.random=()=>0;const f=window.fetch;window.fetch=(...a)=>{if(String(a[0]).includes('/menu?'))window.__t0??=Date.now();return f(...a)}})}
 await p.goto(portal.origin+'/reservation/live.html'+query+hash);if(ready)await p.locator('.slots input').first().waitFor({state:'attached'});
 Object.assign(p,{menu:p.locator('.rmMenu'),toggle:p.locator('.rmMenuToggle'),c,async done(){assert.deepEqual(p.errors,[]);await c.close()},
  // Avance l'horloge de la page, puis laisse finir les vraies réponses réseau.
  // Horloge arrêtée puis avancée exactement jusqu'à « ms » après l'envoi de la première lecture.
  async at(ms){let [t0,now]=await p.evaluate(()=>[window.__t0,Date.now()]);if(!p.stopped){await p.clock.pauseAt(now+20);p.stopped=true;now=await p.evaluate(()=>Date.now())}await p.clock.runFor(t0+ms-now);await p.waitForTimeout(350)},
  async pass(ms){await p.clock.runFor(ms);await p.waitForTimeout(350)}});
 return p;
}
const until=async(f,why)=>{for(let i=0;i<80;i++){if(await f())return;await new Promise(r=>setTimeout(r,50))}throw Error('Jamais arrivé : '+why)};
const seen=p=>p.menu.waitFor(),none=async(p,why='encart')=>{await until(async()=>await p.menu.count()===0,why+' encore là')};
const quiet=async p=>{await p.waitForTimeout(500);assert.equal(await p.menu.count(),0)};
const visible=(p,state)=>p.evaluate(s=>{Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>s});Object.defineProperty(document,'hidden',{configurable:true,get:()=>s==='hidden'});document.dispatchEvent(new Event('visibilitychange'))},state);
const shot=async(p,name)=>{if(SHOTS){fs.mkdirSync(SHOTS,{recursive:true});await p.screenshot({path:path.join(SHOTS,name+'.png')})}};
const has=async(l,re)=>{let t='';for(let i=0;i<60;i++){t=(await l.innerText().catch(()=>'')).replace(/\s+/g,' ');if(re.test(t))return;await new Promise(r=>setTimeout(r,50))}assert.match(t,re)};

scenario('même QR : encart replié avant « Réservez votre table », dépliable, textes exacts, clavier',async()=>{
 await publish();const p=await open();await seen(p);assert.equal(await p.toggle.getAttribute('aria-expanded'),'false');await has(p.menu,/Au menu aujourd’hui Ce midi et ce soir : 1 entrée, 2 plats, 1 dessert Voir le menu du jour/);assert.equal(await p.locator('.rmMenuCourse').count(),0);
 assert.ok(await p.evaluate(()=>!!(document.querySelector('.rmMenu').compareDocumentPosition(document.getElementById('booking'))&4)),'avant la réservation');await shot(p,'1-replie');
 await p.toggle.focus();await p.keyboard.press('Enter');await has(p.menu,/Fermer le menu Ce midi et ce soir, jeudi 14 janvier Entrées Velouté de potimarron 8,50 € Éclats de noisette et crème légère Contient : lait, fruits à coque Plats Lieu noir au beurre blanc 18,50 € Contient : poissons, lait Volaille rôtie au thym 17 € Allergènes non renseignés : demandez à l’équipe Desserts Oranges à la cannelle 7 € Aucun allergène déclaré/);
 assert.equal(await p.evaluate(()=>document.activeElement.dataset.menu),'toggle');await shot(p,'2-deplie');await p.locator('.rmMenuEnd').click();assert.equal(await p.toggle.getAttribute('aria-expanded'),'false');assert.equal(await p.evaluate(()=>document.activeElement.dataset.menu),'toggle');
 const u=calls[0].url;assert.deepEqual([...u.searchParams],[['restaurant','resto-fictif']]);assert.equal(calls[0].headers.cookie,undefined);assert.equal(calls[0].headers.referer,undefined);await p.done();
});
for(const [name,prepare] of [['sans suggestion',async()=>{}],['service masqué',async()=>{await publish();await override('2027-01-14','lunch','hidden');await override('2027-01-14','dinner','hidden')}],['jour fermé',async()=>{await publish();await db.ok(`insert into public.service_closures(restaurant_id,service_date,closed_by,close_mode,served_covers,served_groups,walkin_covers,hotel_covers,no_show_groups,cancelled_groups) values('10000000-0000-4000-8000-000000000001','2027-01-14','20000000-0000-4000-8000-000000000001','manual',0,0,0,0,0,0)`)}]])
 scenario('absent totalement : '+name,async()=>{await prepare();const p=await open();await until(()=>calls.length,'lecture');await quiet(p);const own=await p.evaluate(()=>document.querySelectorAll('[class*=rmMenu],[id*=rmMenu]').length);assert.equal(own,0);await p.done()});
scenario('absent totalement : serveur coupé, limite atteinte, lecteur en panne ; la réservation reste utilisable',async()=>{
 await publish();gate=()=>'cut';const p=await open();await p.pass(6000);await quiet(p);await p.locator('.slots label').first().click();await p.locator('[data-action=coordinates]:not(:disabled)').click();await p.locator('#firstName').waitFor();await p.done();
 // Vraie limite en base : la deuxième lecture de la minute est refusée, « Retry-After » traverse le contrôle CORS.
 gate=null;await db.admin("truncate private.rm_menu_rate;");limit=1;calls=[];asked=0;try{const a=await open();await seen(a);await a.done();const c=await open();await until(()=>calls.at(-1).status===429,'refus');await quiet(c);await c.pass(30000);assert.equal(asked,2,'attente respectée');await c.done()}finally{limit=1000}
 broken=true;try{const c=await open();await until(()=>calls.at(-1).status===503,'panne');await quiet(c);await c.done()}finally{broken=false}
});
scenario('serveur muet : retiré au bout de 4 s d’attente, revient seulement après une lecture neuve',async()=>{
 await publish();const p=await open();await seen(p);gate=()=>'hang';await p.at(53900);assert.equal(await p.menu.count(),1,'relecture en cours : contenu encore valable');await p.at(54050);assert.equal(await p.menu.count(),0);await p.pass(5000);assert.equal(asked,3,'une lecture et un seul nouvel essai');gate=null;await p.pass(16000);await seen(p);await p.done();
});
// Réponses 200 bien formées mais hors contrat, reçues par la vraie page.
const forged=(o={},s={},i={})=>({reply:[200,JSON.stringify({schema:1,serverTime:'2027-01-14T11:10:50.000Z',validUntil:'2027-01-14T13:00:00.000Z',ttl:60,revision:'f'.repeat(64),services:[{date:'2027-01-14',service:'lunch',until:'2027-01-14T13:00:00.000Z',items:[{kind:'main',name:'SYNTH_PRIVATE',desc:'',priceCents:null,allergens:null,soldOut:false,...i}],...s}],...o})]});
for(const [name,rule,back] of [['borne après la fin de service',forged({},{until:'2027-01-14T11:10:51.000Z'})],['service de demain',forged({},{date:'2027-01-15'})],['allergènes en listes',forged({},{},{allergens:[['milk'],['milk']]})],['HTTP 500',{reply:[500,'{}']}],['HTTP 503',{reply:[503,'{}']}],['HTTP 403',{reply:[403,'{}']}],['HTTP 429',{reply:[429,'{}',{'retry-after':'40'}]},41000],['JSON invalide',{reply:[200,'<html>']}],['réseau coupé','cut']])
 scenario('erreur à t50 : retiré avant t51, sans ancien contenu pendant l’attente : '+name,async()=>{
  await publish();const p=await open();await seen(p);await p.toggle.click();await p.evaluate(()=>{document.getElementById('booking').scrollIntoView();document.getElementById('visitDate').focus({preventScroll:true})});
  const at=()=>p.evaluate(()=>[Math.round(document.getElementById('visitDate').getBoundingClientRect().top),document.activeElement.id,document.getElementById('live').textContent]),before=await at(),still=async why=>{const now=await at();assert.ok(Math.abs(now[0]-before[0])<=1,why+' '+before[0]+' → '+now[0]);assert.deepEqual(now.slice(1),['visitDate',''],why)};
  await p.at(49900);assert.equal(await p.menu.count(),1);assert.equal(asked,1);gate=()=>rule;await p.at(50050);assert.equal(asked,2);assert.equal(await p.menu.count(),0,'dès la première réponse fausse');await still('retrait');if(name==='HTTP 500')await shot(p,'5-apres-erreur');
  await p.at(51000);assert.equal(await p.menu.count(),0,'t51');assert.doesNotMatch(await p.content(),/SYNTH/);const n=asked;gate=null;
  if(back){await p.pass(38000);assert.equal(asked,n,'Retry-After respecté');assert.equal(await p.menu.count(),0);await p.pass(2000)}else await p.pass(15500);
  await seen(p);assert.equal(calls.at(-1).url.searchParams.has('known'),false);assert.equal(await p.toggle.getAttribute('aria-expanded'),'true','reprend ouvert');await still('retour');await p.done();
 });
scenario('erreur pendant la lecture au clavier : focus sur le titre, une annonce ; le retour ne vole pas le focus',async()=>{
 await publish();const p=await open();await seen(p);await p.toggle.click();await p.locator('.rmMenuEnd').focus();await p.at(49900);gate=()=>({reply:[500,'{}']});await p.at(50050);assert.equal(await p.menu.count(),0);const at=()=>p.evaluate(()=>[document.activeElement.textContent,document.getElementById('live').textContent]);
 assert.deepEqual(await at(),['Réservez votre table','La suggestion n’est plus affichée.']);await p.pass(900);gate=null;await p.pass(15500);await seen(p);assert.equal((await at())[0],'Réservez votre table');await p.done();
});
scenario('horloge réelle : un retrait en Gestion disparaît en 60 s au plus, serveur vivant puis coupé',async()=>{
 const d=await publish(),p=await open({clock:false}),q=await open({clock:false});await seen(p);await seen(q);await p.waitForTimeout(700);const last=calls.at(-1).at;
 await withdraw(d);const removed=Date.now();
 let first=true;gate=()=>{if(first){first=false;return null}return 'hang'};
 for(const page of [p,q])await page.menu.waitFor({state:'detached',timeout:61000});const took=Date.now()-removed;assert.ok(took<=60000,took+' ms');console.log(`     retrait mesuré : ${took} ms après la Gestion, ${Date.now()-last} ms après la dernière lecture`);await p.done();await q.done();
});
scenario('nouveau contenu et « inchangé » : ouvert reste ouvert, focus et défilement gardés, aucune écriture inutile',async()=>{
 await publish();const p=await open();await seen(p);await p.toggle.click();await p.locator('#visitDate').focus();await p.evaluate(()=>{document.getElementById('booking').scrollIntoView();window.__writes=0;new MutationObserver(l=>{window.__writes+=l.length}).observe(document.querySelector('.rmMenu'),{childList:true,subtree:true,attributes:true,characterData:true})});
 const pos=()=>p.evaluate(()=>Math.round(document.getElementById('visitDate').getBoundingClientRect().top)),before=await pos();await p.pass(51000);assert.equal(calls.length,2);await consumed(p,2);assert.match(calls[1].body,/"unchanged":true/);assert.equal(await p.evaluate(()=>window.__writes),0);
 for(const service of ['lunch','dinner'])await soldOut('2027-01-14',service,'Lieu');
 await p.pass(51000);await has(p.menu,/Lieu noir au beurre blanc Épuisé aujourd’hui/);assert.equal(await p.toggle.getAttribute('aria-expanded'),'true');assert.equal(await p.evaluate(()=>document.activeElement.id),'visitDate');assert.ok(Math.abs(await pos()-before)<=1,`${before} → ${await pos()}`);await p.done();
});
scenario('disparition pendant la lecture : focus sur le titre, une annonce ; sinon ni focus ni annonce, défilement stable',async()=>{
 await publish();let p=await open();await seen(p);await p.toggle.click();await p.locator('.rmMenuEnd').focus();gate=()=>'cut';await p.pass(60000);await none(p);assert.equal(await p.evaluate(()=>document.activeElement.textContent),'Réservez votre table');assert.equal(await p.locator('#live').textContent(),'La suggestion n’est plus affichée.');await p.done();
 // Avec, puis sans la compensation native du navigateur (Safari n'en a pas).
 for(const native of ['auto','none']){gate=null;p=await open();await p.evaluate(v=>{document.documentElement.style.overflowAnchor=v},native);await seen(p);await p.toggle.click();await p.evaluate(()=>{document.getElementById('booking').scrollIntoView();document.getElementById('visitDate').focus({preventScroll:true})});const pos=()=>p.evaluate(()=>Math.round(document.getElementById('visitDate').getBoundingClientRect().top)),a=await pos();gate=()=>'cut';await p.pass(60000);await none(p);assert.ok(Math.abs(await pos()-a)<=1,`${native} ${a} → ${await pos()}`);assert.equal(await p.evaluate(()=>document.activeElement.id),'visitDate');assert.equal(await p.locator('#live').textContent(),'');await p.done();}
});
scenario('page cachée : retirée aussitôt, appel annulé, aucune lecture ; au retour, rien avant la réponse neuve',async()=>{
 await publish();const p=await open();await seen(p);await p.toggle.click();gate=()=>'hang';await p.pass(50100);await until(()=>calls.length===2,'relecture');await visible(p,'hidden');assert.equal(await p.menu.count(),0);await until(()=>calls[1].aborted,'annulation');await p.pass(600000);assert.equal(asked,2,'aucune lecture cachée');
 let go;const hold=new Promise(r=>go=r);gate=()=>({hold});await visible(p,'visible');await until(()=>calls.length===3,'lecture neuve');assert.equal(await p.menu.count(),0);go();await seen(p);assert.equal(await p.toggle.getAttribute('aria-expanded'),'true','reprend ouvert');assert.equal(calls[2].url.searchParams.has('known'),false);await p.done();
});
scenario('rechargement et retour arrière : jamais l’ancien menu',async()=>{
 await publish();const p=await open();await seen(p);await wipe();await p.reload();await p.locator('.slots input').first().waitFor({state:'attached'});await quiet(p);
 await publish();await p.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));await p.reload();await seen(p);await p.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true})));assert.equal(await p.menu.count(),0);await wipe();const n=calls.length;await p.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));await until(()=>calls.length===n+1,'lecture au retour');await quiet(p);await p.done();
});
scenario('étapes suivantes, reçu, lien personnel, modification et « Conserver… » : aucun encart, aucune lecture',async()=>{
 await publish();const p=await open();await seen(p);await p.locator('.slots label').first().click();await p.locator('[data-action=coordinates]:not(:disabled)').click();await p.locator('#firstName').waitFor();await none(p);const n=asked;await p.pass(120000);assert.equal(asked,n);
 for(const [k,v] of [['firstName','Camille'],['lastName','Fictif'],['email','fictif@example.test']])await p.locator('#'+k).fill(v);await p.locator('#accepted').check();await p.locator('#realContact button[type=submit]').click();await p.locator('[data-action=confirm]').click();await p.locator('[data-action=edit]').waitFor();assert.match(p.url(),/#manage=/);
 await p.locator('[data-action=edit]').click();await p.locator('[data-action=abandonEdit]:not(:disabled)').waitFor();assert.equal(await p.locator('#booking').getAttribute('data-step'),'1');await quiet(p);
 // Le lien retiré de l'adresse pendant la modification : le bouton « Conserver… » suffit à exclure.
 await p.evaluate(()=>{history.replaceState(null,'',location.pathname+location.search);window.dispatchEvent(new HashChangeEvent('hashchange'))});await quiet(p);await p.pass(120000);await quiet(p);
 await p.locator('[data-action=abandonEdit]').press('Enter');await p.locator('[data-action=edit]').waitFor();await quiet(p);assert.equal(asked,n,'aucune lecture depuis l’étape 1');await p.done();
 const slow=await open({m:'lent'});await seen(slow);const k=asked;await slow.evaluate(t=>{location.hash='manage='+t},TOKEN);await none(slow,'lien personnel en cours de lecture');assert.equal(await slow.locator('#booking').getAttribute('data-step'),'1');await slow.pass(120000);assert.equal(asked,k);await slow.c.close();
 const q=await open({hash:'#manage='+TOKEN,ready:false});await q.locator('[data-action=edit]').waitFor();await quiet(q);assert.equal(asked,k);assert.ok(!JSON.stringify(calls.map(c=>c.url.href)).includes(TOKEN));await q.done();
});
scenario('portail fermé, en erreur, lien incomplet, Hôtel non ouvert, module éteint : aucun encart, aucune lecture',async()=>{
 await publish();for(const o of [{m:'closed'},{m:'profile-ko'},{m:'dispo-ko'},{query:''},{query:'?restaurant=resto-fictif&guest=hotel'},{m:'off'}]){asked=0;const p=await open({...o,ready:o.m==='off'});await p.locator('#booking h2').waitFor();if(o.m==='dispo-ko')await p.locator('#booking',{hasText:'momentanément indisponible'}).waitFor();await quiet(p);if(o.m!=='dispo-ko')assert.equal(asked,0,JSON.stringify(o));const n=asked;await p.pass(120000);assert.equal(asked,n);await p.c.close()}
});
scenario('Turnstile et réservation intacts pendant une mise à jour puis un retrait',async()=>{
 await publish();const p=await open({m:'turnstile'});await seen(p);await p.locator('.slots label').first().click();await p.locator('[data-action=coordinates]:not(:disabled)').click();await p.locator('#faux-widget').waitFor();await p.evaluate(()=>{window.__w=document.getElementById('faux-widget');window.__w.focus()});
 assert.equal(await p.menu.count(),1,'toujours à l’étape 1');gate=()=>'cut';await p.pass(60000);await none(p);assert.equal(await p.evaluate(()=>window.__w===document.getElementById('faux-widget')&&document.activeElement===window.__w&&window.__widgets===1&&!window.__removed&&document.getElementById('verificationDialog').open),true);
 await p.locator('#faux-widget').click();await p.locator('#firstName').waitFor();assert.equal(saved.filter(x=>x.action==='hold').length,2);assert.equal(saved.at(-1).challenge,'jeton-fictif');await p.done();
});
scenario('le parcours de réservation envoie exactement la même chose avec et sans encart',async()=>{
 await publish();const run=async m=>{saved=[];const p=await open({m});if(m==='normal')await seen(p);await p.locator('.slots label').nth(2).click();await p.locator('[data-action=coordinates]:not(:disabled)').click();await p.locator('#firstName').waitFor();await p.done();return JSON.parse(JSON.stringify(saved),(k,v)=>['key','proof'].includes(k)?'·':v)};assert.deepEqual(await run('normal'),await run('sans'));
});
scenario('service de nuit, vrai SQL : la veille seule après minuit, puis le jour même à sa fermeture',async()=>{
 const week=await db.admin('select weekly_schedule from public.restaurant_hours order by restaurant_id limit 1;');
 try{
  await db.admin(`update public.restaurant_hours set weekly_schedule=jsonb_set(weekly_schedule,'{thursday,dinner,end}','"23:30"');`);await publish();
  await db.clock('2027-01-14T23:20:00Z');let p=await open();await seen(p);const night=JSON.parse(calls[0].body);assert.deepEqual(night.services.map(x=>[x.date,x.service,x.until]),[['2027-01-14','dinner','2027-01-15T00:00:00.000Z']]);assert.equal(night.validUntil,night.services[0].until);await p.toggle.click();await has(p.menu,/Au menu ce soir.*Ce soir, jeudi 14 janvier/);await p.done();
  await db.clock('2027-01-15T00:00:00Z');p=await open();await seen(p);assert.deepEqual([...new Set(JSON.parse(calls.at(-1).body).services.map(x=>x.date))],['2027-01-15']);await p.toggle.click();await has(p.menu,/vendredi 15 janvier/);await p.done();
 }finally{await db.admin(`update public.restaurant_hours set weekly_schedule=jsonb_set(weekly_schedule,'{thursday,dinner,end}','${JSON.stringify(JSON.parse(week).thursday.dinner.end)}');`)}
});
// Service de réservation et Turnstile SIMULÉS ; page, encart, lecteur et base du menu réels.
scenario('T18, parcours complet identique : encart affiché, éteint, absent, en panne pendant Turnstile, en panne dès l’ouverture',async()=>{
 await publish();
 const run=async(k,trouble)=>{
  saved=[];wire=[];calls=[];asked=0;gate=trouble==='ouverture'?()=>({reply:[503,'{}']}):null;const p=await open({m:'turnstile',k}),trace=[],mine=k==='on'&&!trouble;
  const snap=async(name,encart)=>{await p.waitForTimeout(60);trace.push([name,await p.evaluate(()=>{const a=document.activeElement,b=document.getElementById('booking');return {focus:a.id||a.dataset.action||a.tagName+' '+a.textContent.slice(0,60),step:b.dataset.step,text:b.innerText,live:document.getElementById('live').textContent,widgets:window.__widgets??0,removed:!!window.__removed,dialog:document.getElementById('verificationDialog').open,manage:location.hash.startsWith('#manage=')}})]);assert.equal(await p.menu.count(),encart?1:0,`${k} ${trouble??''} ${name}`)};
  const fill=async(again)=>{await p.locator('#firstName').waitFor();if(!again)for(const [f,v] of [['firstName','Camille'],['lastName','Fictif'],['email','fictif@example.test']])await p.locator('#'+f).fill(v);await p.locator('#accepted').check()};
  // « Modifier » vide les horaires puis redessine la page : agir avant leur retour viserait un bouton déjà remplacé.
  const edit=async()=>{await p.locator('[data-action=edit]').click();await p.locator('.slots input').first().waitFor({state:'attached'})};
  const confirm=async()=>{await p.locator('#realContact button[type=submit]').click();await p.locator('[data-action=confirm]').waitFor();await snap('récapitulatif');await p.locator('[data-action=confirm]').click();await p.locator('[data-action=edit]:not(:disabled)').waitFor()};
  if(k==='on'&&trouble!=='ouverture')await seen(p);await p.pass(1000);await snap('accueil',k==='on'&&trouble!=='ouverture');
  await p.locator('.slots label').nth(2).click();await snap('horaire',k==='on'&&trouble!=='ouverture');
  await p.locator('[data-action=coordinates]:not(:disabled)').click();await p.locator('#faux-widget').waitFor();await p.evaluate(()=>{window.__w=document.getElementById('faux-widget');window.__w.focus()});
  if(trouble==='turnstile')gate=()=>({reply:[500,'{}']});await p.pass(51000);await snap('Turnstile',mine);assert.equal(await p.evaluate(()=>window.__w===document.getElementById('faux-widget')&&document.activeElement===window.__w),true);if(k==='on')assert.ok(asked>=2,'relecture pendant Turnstile');
  await p.locator('#faux-widget').click();await fill();await snap('coordonnées');const n=asked;await confirm();await snap('reçu');
  await edit();await p.locator('[data-action=abandonEdit]:not(:disabled)').waitFor();await p.pass(51000);await snap('modification');
  await p.locator('.slots label').first().click();await p.locator('[data-action=coordinates]:not(:disabled)').click();await fill(true);await confirm();await snap('reçu modifié');
  await edit();await p.locator('[data-action=abandonEdit]:not(:disabled)').press('Enter');await p.locator('[data-action=edit]:not(:disabled)').waitFor();await snap('modification abandonnée');
  assert.equal(asked,n,'aucune lecture du menu après la première étape');if(k!=='on')assert.equal(asked,0);await p.done();
  return JSON.parse(JSON.stringify({trace,wire}),(x,v)=>['key','proof','operation'].includes(x)?'·':v);
 };
 const base=await run('sans');assert.deepEqual([...new Set(base.wire.map(w=>w.sent.action))],['profile','availability','hold','submit','modify','read']);assert.equal(base.wire.filter(w=>w.sent.action==='submit').length,1);
 for(const [k,trouble] of [['on'],['off'],['on','turnstile'],['on','ouverture']])assert.deepEqual(await run(k,trouble),base,k+' '+(trouble??''));
});
scenario('semaine, exception du soir, lendemain de retour, puis retrait',async()=>{
 await publish();await override('2027-01-15','dinner','menu',[dish('Épaule d’agneau confite',{priceCents:2600}),dish('Moelleux au chocolat',{kind:'dessert',priceCents:900})]);
 const at=async(time,f)=>{await db.clock(time);const p=await open({width:390});await f(p);await p.done()};
 await at('2027-01-15T11:10:00Z',async p=>{await seen(p);await has(p.menu,/Au menu aujourd’hui Ce midi et ce soir Voir/);await p.toggle.click();await has(p.menu,/Ce midi, vendredi 15 janvier.*Lieu noir/);await p.getByRole('button',{name:'Ce soir',exact:true}).click();await has(p.menu,/Ce soir, vendredi 15 janvier.*agneau/);assert.equal(await p.evaluate(()=>document.activeElement.textContent),'Ce soir');await shot(p,'3-deux-menus')});
 await at('2027-01-15T19:00:00Z',async p=>{await seen(p);await p.toggle.click();await has(p.menu,/Ce soir : 1 plat, 1 dessert.*agneau/);assert.doesNotMatch(await p.menu.innerText(),/Lieu noir/)});
 await at('2027-01-16T19:00:00Z',async p=>{await seen(p);await p.toggle.click();await has(p.menu,/samedi 16 janvier.*Lieu noir/)});
 await at('2027-01-18T11:10:00Z',quiet);
});
scenario('fin du service pendant que la page est ouverte : retiré à l’heure, sans attendre 60 s',async()=>{
 await publish();const end=JSON.parse(await db.ok("begin;set local role rm_menu_test_reader;select public.rm_menu_public_v1('resto-fictif');commit;")).services[1].until;await db.clock(new Date(Date.parse(end)-20000).toISOString());const p=await open();await seen(p);await db.clock(new Date(Date.parse(end)+1000).toISOString());await p.pass(19000);assert.equal(await p.menu.count(),1);await p.pass(1500);await none(p);await p.pass(6000);await quiet(p);await p.done();
});
scenario('texte hostile affiché comme du texte ; rien n’est gardé dans le navigateur',async()=>{
 await publish([dish('<img src=x onerror=alert(1)>',{desc:'</p><script>1</script>'})]);const p=await open();await seen(p);await p.toggle.click();await has(p.menu,/<img src=x onerror=alert\(1\)>/);assert.equal(await p.locator('.rmMenu img,.rmMenu script').count(),0);assert.doesNotMatch(await p.evaluate(()=>JSON.stringify([{...localStorage},{...sessionStorage}])),/img|menu/i);await p.done();
});
scenario('largeurs 320 à 1440, clair et sombre : aucun débordement, cibles de 44 px, contrôle axe',async()=>{
 await publish();await override('2027-01-14','dinner','menu',[dish('Gigot de sept heures aux herbes de la garrigue et légumes oubliés',{priceCents:2600}),dish('Riz au lait',{kind:'dessert'})]);
 for(const [width,dark] of [[320,false],[390,true],[834,false],[1024,true],[1440,false]]){
  const p=await open({width,dark});await seen(p);await p.toggle.click();await p.getByRole('button',{name:'Ce soir',exact:true}).click();assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'débordement '+width);
  for(const b of await p.locator('.rmMenu button').all()){const r=await b.boundingBox();assert.ok(r.height>=44&&r.width>=44,width+' '+JSON.stringify(r))}
  await p.evaluate(fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8'));const bad=await p.evaluate(async()=>(await axe.run('.rmMenu',{runOnly:['wcag2a','wcag2aa','wcag21aa','wcag22aa']})).violations.map(v=>v.id+' '+v.nodes[0].html+' '+v.nodes[0].any.map(a=>a.message).join()));assert.deepEqual(bad,[],String(width));
  await p.evaluate(()=>scrollTo(0,0));await shot(p,`4-largeur-${width}${dark?'-sombre':''}`);await p.done();
 }
});

// ---------- Lot 5 : raccord dans la vraie page ----------
scenario('fichiers livrés, éteints : une seule requête en plus, le démarreur ; aucun fichier, style, appel ni encart du menu',async()=>{
 await publish();const count=async k=>{const p=await open({k});await p.pass(60000);const l=p.loaded.filter(x=>!x.startsWith('/__booking')).sort(),left=await p.evaluate(()=>[document.querySelectorAll('[class*=rmMenu],[id*=rmMenu],link[href*="menu."]').length,localStorage.length+sessionStorage.length]);await p.done();return {l,left}};
 const without=await count('sans'),off=await count('off');assert.deepEqual(off.l,[...without.l,'/reservation/menu-start.mjs'].sort());assert.deepEqual(off.left,without.left);assert.equal(off.left[0],0);assert.equal(asked,0);assert.equal(calls.length,0);
});
scenario('allumé : feuille, module et modèle chargés une fois ; feuille absente ou module en panne : aucun encart, réservation intacte',async()=>{
 await publish();let p=await open();await seen(p);assert.deepEqual(p.loaded.filter(x=>/menu/.test(x)&&x!=='/menu').sort(),['/reservation/menu-model.mjs','/reservation/menu-start.mjs','/reservation/menu.css','/reservation/menu.mjs']);await p.done();
 for(const missing of ['menu.css','menu.mjs']){hidden=missing;calls=[];asked=0;try{p=await open();await quiet(p);assert.equal(asked,0,missing);await p.locator('.slots label').first().click();await p.locator('[data-action=coordinates]:not(:disabled)').click();await p.locator('#firstName').waitFor();await p.done()}finally{hidden=null}}
});
scenario('minuit, vrai SQL, même empreinte : « Au menu aujourd’hui » devient « Au menu ce soir » sans rester une seconde de trop',async()=>{
 const week=await db.admin('select weekly_schedule from public.restaurant_hours order by restaurant_id limit 1;');
 try{
  await db.admin(`update public.restaurant_hours set weekly_schedule=jsonb_set(weekly_schedule,'{thursday,dinner,end}','"23:30"');`);await publish();
  await db.clock('2027-01-14T22:59:40Z');const p=await open();await seen(p);await has(p.menu,/Au menu aujourd’hui/);await p.at(19000);await has(p.menu,/Au menu aujourd’hui/);
  await db.clock('2027-01-14T23:00:01Z');await p.at(20100);assert.doesNotMatch(await p.locator('body').innerText(),/Au menu aujourd’hui/,'retiré à minuit');
  await p.at(27000);await seen(p);await has(p.menu,/Au menu ce soir/);const r=calls.map(c=>JSON.parse(c.body));assert.equal(r.at(-1).revision,r[0].revision,'même empreinte');assert.ok(r.at(-1).services,'contenu complet relu, pas « inchangé »');await p.toggle.click();await has(p.menu,/Ce soir, jeudi 14 janvier/);await p.done();
 }finally{await db.admin(`update public.restaurant_hours set weekly_schedule=jsonb_set(weekly_schedule,'{thursday,dinner,end}','${JSON.stringify(JSON.parse(week).thursday.dinner.end)}');`)}
});

(async()=>{
 let ok=0,ko=0;await start();
 try{
  const rights=()=>db.json(`select jsonb_agg(jsonb_build_array(p.oid::regprocedure::text,p.proacl::text) order by 1) from pg_proc p where p.proname like 'rm_menu_%'`,'supabase_admin'),before=await rights();
  for(const [i,s] of list.entries()){
   if(ONLY?!new RegExp(ONLY).test(s.name):i%PARTS!==PART-1)continue;const t=Date.now();calls=[];asked=0;saved=[];wire=[];gate=null;mode='normal';
   try{await wipe();await s.run();ok++;console.log(`PASS ${s.name} (${Date.now()-t} ms)`)}catch(e){ko++;console.log(`FAIL ${s.name}\n     ${String(e.stack).split('\n').slice(0,14).join('\n     ')}`);for(const c of browser.contexts())await c.close()}
  }
  assert.deepEqual((await rights()).filter(Boolean),before,'droits inchangés pendant les essais');
 }finally{await browser?.close();for(const s of [portal,api]){s?.closeAllConnections();s?.close()}await db.stop()}
 console.log(`RM-DAILY-MENU-PUBLIC ${PART}/${PARTS} : ${ok} réussis, ${ko} en échec`);process.exitCode=ko?1:0;
})().catch(e=>{console.error(e);process.exitCode=1});
