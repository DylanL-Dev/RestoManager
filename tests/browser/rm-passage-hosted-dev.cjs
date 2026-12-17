'use strict';
// QA authentifiée Passage : lecture seule, sans trace, sans capture ni état de session.
const assert = require('node:assert/strict');
const ORIGIN = 'https://restomanager-v3-supabase-integration.onrender.com';
const BACKEND = 'https://lykoybacslvmhtzftqsf.supabase.co';
const LAB = '6a750000-0000-4000-8000-000000000001';
const ROLES = Object.freeze([
  ['fb_admin', 'qa.restaurant.a@example.com', 'RM_QA_RESTAURANT_PASSWORD'],
  ['reception', 'qa.reception@example.com', 'RM_QA_RECEPTION_PASSWORD'],
]);
const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i;
const WAIT = 35000;
const say = message => console.log(message);
function check(condition,message){if(!condition)throw new SafeFailure(message);}
class SafeFailure extends Error {}
class NoAuthResponse extends SafeFailure {}
function allowedHttp(input,method){
  const u=new URL(input);
  if(u.username||u.password)return false;
  if(u.origin===ORIGIN)return ['GET','HEAD'].includes(method);
  if(u.origin!==BACKEND)return false;
  if(method==='OPTIONS')return /^\/(auth|rest)\/v1\//.test(u.pathname);
  if(u.pathname==='/auth/v1/user')return method==='GET';
  if(u.pathname==='/auth/v1/token')return method==='POST'&&['password','refresh_token'].includes(u.searchParams.get('grant_type'));
  if(!u.pathname.startsWith('/rest/v1/'))return false;
  if(u.pathname.startsWith('/rest/v1/rpc/'))return method==='POST'&&u.pathname==='/rest/v1/rpc/service_sync_state_v1';
  return ['GET','HEAD'].includes(method);
}
function classifyDenied(input,method){
  const u=new URL(input);
  const verbs=['GET','HEAD','OPTIONS','POST','PUT','PATCH','DELETE'];
  const verb=verbs.includes(method)?method:'OTHER';
  let family='supabase:autre';
  if(u.origin!==BACKEND)return 'hors-cible';
  const p=u.pathname;
  if(p.startsWith('/rest/v1/rpc/')){
    const known=['rm015_staff_v1','service_sync_state_v1','booking_draft_v3','express_placement_v3',
      'express_named_walkin_v1','install_walkin_group_v3','install_walkin_group_v4','cancel_reservation_v3',
      'change_reservation_status_v3','quick_release_v1','save_live_floor_draft_v1','publish_live_floor_v1',
      'save_live_floor_ranks_v1','create_live_floor_rank_template_v1'];
    const name=known.find(value=>p==='/rest/v1/rpc/'+value);
    family=name?'RPC:'+name:'RPC:autre';
  } else if(p.startsWith('/rest/v1/')) {
    const known=['reservations','reservation_tables','table_holds','staff_profiles','restaurant_tables','restaurant_rooms'];
    const name=known.find(value=>p==='/rest/v1/'+value);
    family=name?'données:'+name:'données:autre';
  } else if(p.startsWith('/auth/v1/')) {
    const known=['logout','token','user'];
    const name=known.find(value=>p==='/auth/v1/'+value);
    family=name?'Auth:'+name:'Auth:autre';
  } else if(p.startsWith('/realtime/v1/')) family='Realtime';
  else if(p.startsWith('/storage/v1/')) family='Storage';
  else if(p.startsWith('/functions/v1/')) family='Edge';
  return verb+' '+family;
}
function allowedWs(input){
  const u=new URL(input);
  return u.protocol==='wss:'&&u.hostname===new URL(BACKEND).hostname&&!u.port&&!u.username&&!u.password&&u.pathname==='/realtime/v1/websocket';
}
async function profileFor(page,email){
  return page.evaluate(async ({email,backend,origin})=>{
    if(location.origin!==origin)return null;
    const {supabaseEnvironment}=await import('/restomanager-env.js?v=20261109-twins1');
    if(supabaseEnvironment.name!=='DEV'||supabaseEnvironment.url!==backend)return null;
    const {requireStaff}=await import('/supabase-service-bridge.js?v=20261117-rm012');
    const {user,profile}=await requireStaff();
    return {id:user.id,role:profile.role,active:profile.active,lab:profile.restaurant_id,expectedEmail:user.email===email};
  },{email,backend:BACKEND,origin:ORIGIN});
}
function probeLoginBinding(){
  // Record only whether the existing app registered its submit handler, never form values.
  const key='__rmPassageQaFormReady';
  const original=EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener=function(type,...args){
    const value=Reflect.apply(original,this,[type,...args]);
    if(type==='submit'&&this instanceof HTMLFormElement&&this.id==='login'){
      Object.defineProperty(window,key,{value:true,configurable:true});
      EventTarget.prototype.addEventListener=original;
    }
    return value;
  };
}
async function waitLoginBinding(page,timeout=10000){
  await page.waitForFunction(()=>window.__rmPassageQaFormReady===true,null,{timeout});
}
async function open(browser,[role,email,passwordKey],denied){
  const actor=(role==='fb_admin'?'Restaurant':'Réception');
  let phase='navigation vers le formulaire';
  const context=await browser.newContext({viewport:{width:1440,height:1000},
    timezoneId:'Europe/Paris',serviceWorkers:'block',acceptDownloads:false});
  await context.route('**/*',route=>{
    const req=route.request();
    if(!allowedHttp(req.url(),req.method())){
      if(new URL(req.url()).origin===BACKEND){
        const key=actor+' · '+phase+' · '+classifyDenied(req.url(),req.method());
        if(denied.size<24||denied.has(key))denied.set(key,(denied.get(key)||0)+1);
        else denied.set('autres refus', (denied.get('autres refus')||0)+1);
      }
      return route.abort();
    }
    return route.continue();
  });
  await context.routeWebSocket('**/*',socket=>{
    if(allowedWs(socket.url())) socket.connectToServer(); else void socket.close();
  });
  await context.addInitScript(probeLoginBinding);
  const page=await context.newPage();
  const step = async (label,fn) => {
    phase=label;
    const value=await fn();
    say('INIT '+actor+' · '+label+' : OK');
    return value;
  };
  try {
    await step('navigation vers le formulaire',async()=>{
      await page.goto(ORIGIN+'/login.html',{waitUntil:'domcontentloaded',timeout:45000});
      check(new URL(page.url()).origin===ORIGIN,'Origine Render DEV inattendue');
      await page.locator('#submit').waitFor({state:'visible',timeout:20000});
      check(await page.evaluate(async expected=>{
        const {supabaseEnvironment:e}=await import('/restomanager-env.js?v=20261109-twins1');
        return e.name==='DEV'&&e.url===expected;
      },BACKEND),'Le formulaire ne cible pas le projet Supabase DEV attendu');
    });
    await step('initialisation du formulaire',()=>waitLoginBinding(page));
    await step('authentification',async()=>{
      await page.locator('#username').fill(email);
      await page.locator('#password').fill(process.env[passwordKey]);
      const matches=req=>{
        const u=new URL(req.url());
        return u.origin===BACKEND&&u.pathname==='/auth/v1/token'&&
          u.searchParams.get('grant_type')==='password'&&req.method()==='POST';
      };
      let attempted=false;
      const observe=req=>{if(matches(req))attempted=true;};
      page.on('request',observe);
      const auth=page.waitForResponse(resp=>matches(resp.request()),{timeout:35000})
        .then(resp=>resp.status(),()=>null);
      let status;
      try {
        await page.locator('#submit').click();
        status=await auth;
      } finally { page.off('request',observe); }
      if(status===null) throw new NoAuthResponse(attempted?
        'Requête DEV partie, aucune réponse reçue':(await page.locator('#message').textContent().catch(()=>''))?.includes('Connexion interrompue')?
        'Gestionnaire actif, mais la connexion a expiré avant une requête DEV observable':
        'Gestionnaire actif, aucune requête d’authentification DEV observée');
      check(status>=200&&status<300,'Authentification DEV refusée (HTTP '+status+')');
    });
    await step('navigation après authentification',async()=>{
      await page.waitForURL(u=>u.origin===ORIGIN&&u.pathname==='/v3-connected.html',
        {timeout:30000,waitUntil:'domcontentloaded'});
    });
    const profile=await step('vérification du profil',async()=>{
      await page.waitForFunction(()=>Boolean(window.RestoNotificationContext?.userId),
        null,{timeout:35000});
      const verified=await profileFor(page,email);
      check(verified?.expectedEmail===true&&verified.role===role&&verified.active===true&&
        verified.lab===LAB&&UUID.test(verified.id),'Compte, rôle actif ou laboratoire QA inattendu');
      return verified;
    });
    {
      await step('chargement des données',()=>page.waitForFunction(()=>window.RestoSharedDataLoaded===true,
        null,{timeout:45000}));
      await step('synchronisation initiale',()=>page.waitForFunction(
        ()=>window.RestoSupabaseReady===true&&['ok','readonly'].includes(window.RestoSyncState),null,{timeout:45000}));
      const welcome=page.locator('#restoTourWelcome');
      if(await welcome.isVisible())await page.getByRole('button',{name:'Plus tard',exact:true}).click();
    }
    phase='parcours chargé';
    return {context,page,user:profile.id};
  } catch(error) {
    await context.close().catch(()=>{});
    const cause=error instanceof SafeFailure?error.message:
      error?.name==='TimeoutError'?'délai dépassé':'erreur technique (détails masqués)';
    const VisibleError=error instanceof NoAuthResponse?NoAuthResponse:SafeFailure;
    throw new VisibleError('INIT '+actor+' · '+phase+' : NON VALIDÉ · '+cause);
  }
}
const surface=page=>page.locator('#rmExpress');
async function snapshot(page){
  const panel=surface(page).getByRole('region',{name:'Passage express'});
  await panel.waitFor({timeout:WAIT});
  await panel.getByLabel('Couverts',{exact:true}).fill('4');
  return panel.evaluate(el=>{
    const choices=[...el.querySelectorAll('[data-passage-tables] button[data-action=walk-table]:not(:disabled)')].map(x=>x.dataset.value).sort();
    const status=el.querySelector('[data-passage-availability]');
    const state=status?.hidden?'':status?.textContent?.trim()||'';
    const install=el.querySelector('[data-action=install-passage]');
    return {choices,state,canInstall:Boolean(install&&!install.hidden&&!install.disabled)};
  });
}
async function recipe(restaurant,reception){
  const a=restaurant.page,r=reception.page;
  await a.waitForFunction(()=>window.RestoExpressFloor?.ready()===true,null,{timeout:WAIT});
  const walk='Passage sans réservation';
  await a.goto(ORIGIN+'/v3-connected.html#passages');
  const normal=a.locator('[data-screen=passages]').getByRole('button',{name:walk,exact:true});
  await normal.waitFor({timeout:WAIT});
  check(!(await a.locator('#walkinForm').isVisible()),'Ancien formulaire visible avec capacité Express active');
  await normal.click();
  const standard=await snapshot(a);
  await a.reload({waitUntil:'domcontentloaded'});
  await a.locator('.sidebar').getByRole('button',{name:'Mode Coup de feu',exact:true}).click();
  await surface(a).getByRole('button',{name:'Passage',exact:true}).click();
  const coup=await snapshot(a);
  await a.goto(ORIGIN+'/v3-connected.html#live-floor');
  await a.reload({waitUntil:'domcontentloaded'});
  const floor=a.locator('#rmLiveFloor');
  await floor.getByRole('button',{name:'Service réel · synchronisé',exact:true}).waitFor({timeout:WAIT});
  await floor.getByRole('button',{name:walk,exact:true}).click();
  const live=await snapshot(a);
  await r.goto(ORIGIN+'/v3-connected.html#live-floor');
  const floorR=r.locator('#rmLiveFloor');
  await floorR.getByRole('button',{name:'Service réel · lecture seule',exact:true}).waitFor({timeout:WAIT});
  check((await floorR.getByRole('button',{name:/^Passage/}).count())===0,'Commande Passage visible pour Réception');
  check(await r.evaluate(()=>window.RestoExpressFloor?.ready()===false),'Placement actif pour Réception');
  check([standard,coup,live].every(v=>!v.canInstall),'Installation possible sans choix explicite');
  check([standard,coup,live].every(v=>v.choices.length||/Premier créneau compatible|Aucune disponibilité compatible|Service fermé/.test(v.state)),
    'Résultat Passage absent ou non fiable sur un des parcours');
  check(JSON.stringify(standard)===JSON.stringify(coup)&&JSON.stringify(standard)===JSON.stringify(live),
    'Propositions différentes entre les trois parcours ou service modifié pendant le test');
  if(!standard.choices.length&&/Service fermé/.test(standard.state))throw new SafeFailure('Service QA fermé : parité interactive non validée');
  say('PARITÉ VÉRIFIÉE : même résultat Passage sur les trois parcours, Réception lecture seule.');
}
function selfTest(){
  const target=(suffix,method)=>allowedHttp(BACKEND+suffix,method);
  assert.equal(allowedHttp(ORIGIN+'/v3-connected.html','GET'),true);
  assert.equal(target('/auth/v1/token?grant_type=password','POST'),true);
  assert.equal(target('/auth/v1/token?grant_type=refresh_token','POST'),true);
  for(const endpoint of ['/rest/v1/rpc/booking_draft_v3','/rest/v1/rpc/express_named_walkin_v1','/rest/v1/rpc/cancel_reservation_v3']){
    for(const verb of ['GET','POST'])assert.equal(target(endpoint,verb),false);
  }
  for(const verb of ['POST','PATCH','DELETE','PUT'])assert.equal(target('/rest/v1/reservations',verb),false);
  assert.equal(target('/rest/v1/rpc/service_sync_state_v1','POST'),true);
  assert.equal(target('/auth/v1/user','PUT'),false);
  assert.equal(allowedHttp('https://example.invalid/rest/v1/reservations','GET'),false);
  assert.equal(allowedWs('wss://'+new URL(BACKEND).hostname+'/realtime/v1/websocket'),true);
  assert.equal(allowedWs('wss://example.invalid/realtime/v1/websocket'),false);
  const privateMarker='NE_PAS_JOURNALISER';
  assert.equal(classifyDenied(BACKEND+'/rest/v1/rpc/booking_draft_v3?token='+privateMarker,'POST'),'POST RPC:booking_draft_v3');
  assert.equal(classifyDenied(BACKEND+'/rest/v1/rpc/'+privateMarker,'POST'),'POST RPC:autre');
  assert.equal(classifyDenied(BACKEND+'/rest/v1/reservations?name='+privateMarker,'PATCH'),'PATCH données:reservations');
  assert.equal(classifyDenied(BACKEND+'/storage/v1/'+privateMarker,'PUT'),'PUT Storage');
  assert.equal(classifyDenied(BACKEND+'/auth/v1/'+privateMarker,privateMarker),'OTHER Auth:autre');
  assert.equal(classifyDenied('https://example.invalid/'+privateMarker,'GET'),'hors-cible');
  say('PASS : le garde-fou refuse toute mutation métier et toute cible hors DEV.');
}
async function main(){
  if(process.argv[2]==='--self-test')return selfTest();
  check(process.env.RM_QA_LIVE==='1'&&ROLES.every(r=>process.env[r[2]]),'Exécution hébergée QA non autorisée ou identifiants absents');
  const {chromium}=require('playwright');
  const browser=await chromium.launch();
  const denied=new Map();
  try{
    const actors=[];
    for(const role of ROLES){
      try{actors.push({value:await open(browser,role,denied)});}
      catch(error){actors.push({error});}
    }
    for(const result of actors)if(result.error)say(result.error instanceof SafeFailure?result.error.message:'Initialisation QA non validée.');
    check(actors.every(result=>result.value),'Les deux profils QA doivent être vérifiés avant le scénario.');
    const [a,r]=actors.map(result=>result.value);
    check(a.user!==r.user&&a.context!==r.context,'Profils QA non indépendants');
    await recipe(a,r);
  }finally{
    await browser.close();
    for(const [category,count] of denied)say('REFUS QA · '+category+' · '+count);
  }
  check(!denied.size,'Une requête hors garde-fou a été bloquée');
  say('PASS GLOBAL : parité et garde-fou contrôlés sur DEV.');
}
main().catch(e=>{console.error(e instanceof SafeFailure?e.message:'Échec technique de la recette QA, détails masqués');process.exitCode=1;});


