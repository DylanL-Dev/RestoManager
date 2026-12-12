'use strict';
// One hosted LF11 synchronization test; never emit secrets, traces or storage state.
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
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
function runMarker(run,attempt) {
  check(/^\d{1,20}$/.test(run)&&/^\d{1,8}$/.test(attempt),'Identité d’exécution GitHub absente');
  const h=createHash('sha256').update('RM-LF11-RECEPTION\0'+run+':'+attempt).digest('hex');
  return {name:'LF11QA-SYNC-'+run+'-'+attempt,room:'9'+String(parseInt(h.slice(0,7),16)%100000).padStart(5,'0'),
    key:h.slice(0,8)+'-'+h.slice(8,12)+'-4'+h.slice(13,16)+'-8'+h.slice(17,20)+'-'+h.slice(20,32)};
}
function fixtureMatches(row,name,id,room) {
  return UUID.test(row?.id)&&row.guest_name===name&&(!id||row.id===id)&&
    row.party_size===2&&row.walkin_type===null&&
    ['reserved','seated','cancelled'].includes(row.status)&&
    Date.parse(row.ends_at)-Date.parse(row.starts_at)===90*60000&&
    row.hotel_room===room;
}
function check(condition, message) { if (!condition) throw new SafeFailure(message); }
class SafeFailure extends Error {}
class NoAuthResponse extends SafeFailure {}
class ProductMismatch extends SafeFailure {}
function allowedHttp(input, method) {
  const u = new URL(input);
  if (u.username || u.password) return false;
  if (u.origin===ORIGIN) return ['GET','HEAD'].includes(method);
  if (u.origin!==BACKEND) return false;
  if (method==='OPTIONS') return /^\/(auth|rest)\/v1\//.test(u.pathname);
  if (u.pathname.startsWith('/auth/v1/')) return ['GET','POST'].includes(method);
  if (!u.pathname.startsWith('/rest/v1/')) return false;
  if (['GET','HEAD'].includes(method)) return true;
  return method==='POST' && /^\/rest\/v1\/rpc\/(service_sync_state_v1|booking_draft_v3|cancel_reservation_v3|delete_cancelled_reservation_v3)$/.test(u.pathname);
}
function allowedWs(input) {
  const u = new URL(input);
  return u.protocol==='wss:' && u.hostname===new URL(BACKEND).hostname &&
    !u.port && !u.username && !u.password && u.pathname==='/realtime/v1/websocket';
}
async function backend(page, command, argument, recovery=false) {
  // Resolved in the application's browser context. Never export Auth data to Node.
  return page.evaluate(async ({command,arg,origin,expectedBackend,lab,recovery,restaurantEmail}) => {
    if(location.origin!==origin) return null;
    const {supabaseEnvironment}=await import('/restomanager-env.js?v=20261109-twins1');
    if(supabaseEnvironment.name!=='DEV'||supabaseEnvironment.url!==expectedBackend) return null;
    const {supabase,requireStaff}=await import('/supabase-service-bridge.js?v=20261117-rm012');
    if(command==='profile'){
      const {user,profile}=await requireStaff();
      return {id:user.id,role:profile.role,active:profile.active,lab:profile.restaurant_id,
        expectedEmail:user.email===arg.email};
    }
    if(recovery) {
      const {user,profile}=await requireStaff();
      if(user.email!==restaurantEmail||profile.restaurant_id!==lab||profile.role!=='fb_admin'||!profile.active) return null;
    } else {
      const ctx=window.RestoNotificationContext;
      if(ctx?.restaurantId!==lab||ctx?.role!=='fb_admin'||window.RestoSupabaseReady!==true) return null;
    }
    if(command==='rows'){
      let q=supabase.from('reservations').select('id,guest_name,hotel_room,party_size,starts_at,ends_at,status,walkin_type')
        .eq('restaurant_id',lab).eq('guest_name',arg.name);
      if(arg.id) q=q.eq('id',arg.id);
      const {data,error}=await q.limit(2);
      if(error||!Array.isArray(data)) return null;
      return data;
    }
    if(command==='rpc'){
      const {data,error}=await supabase.rpc(arg.name,arg.args);
      if(error) return null;
      if(arg.name==='booking_draft_v3'){
        return {ok:data?.state==='committed'||data?.state==='released'||Array.isArray(data?.tables),
          hasSelectedTable:data?.tables?.length===1,booking:data?.booking||null};
      }
      return {ok:data===true};
    }
    return null;
  },{command,arg:argument,origin:ORIGIN,expectedBackend:BACKEND,lab:LAB,recovery,restaurantEmail:ROLES[0][1]});
}
async function open(browser,[role,email,passwordKey],recovery=false,scope){
  const context=await browser.newContext({viewport:{width:1440,height:1000},
    timezoneId:'Europe/Paris',serviceWorkers:'block',acceptDownloads:false});
  await context.route('**/*',route=>{
    const req=route.request();
    if(!allowedHttp(req.url(),req.method()))return route.abort();
    const pathname=new URL(req.url()).pathname;
    if(req.method()==='POST'&&pathname.startsWith('/rest/v1/rpc/')&&!pathname.endsWith('/service_sync_state_v1')){
      let payload;
      try{payload=req.postDataJSON();}catch{return route.abort();}
      if(!allowWrite(pathname,payload,scope)) return route.abort();
    }
    return route.continue();
  });
  await context.routeWebSocket('**/*',socket=>{
    if(allowedWs(socket.url())) socket.connectToServer(); else void socket.close();
  });
  const page=await context.newPage();
  const actor=(role==='fb_admin'?'Restaurant':'Réception')+(recovery?' (nettoyage)':'');
  let phase='navigation vers le formulaire';
  const step = async (label,fn) => {
    phase=label;
    const value=await fn();
    say('INIT '+actor+' · '+label+' : OK');
    return value;
  };
  let navigations=0;
  page.on('framenavigated',frame=>{if(frame===page.mainFrame()) navigations++;});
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
        'Requête DEV partie, aucune réponse reçue':'Aucune requête d’authentification DEV observée');
      check(status>=200&&status<300,'Authentification DEV refusée (HTTP '+status+')');
    });
    await step('navigation après authentification',async()=>{
      await page.waitForURL(u=>u.origin===ORIGIN&&u.pathname==='/v3-connected.html',
        {timeout:30000,waitUntil:'domcontentloaded'});
    });
    const profile=await step('vérification du profil',async()=>{
      if(!recovery) await page.waitForFunction(()=>Boolean(window.RestoNotificationContext?.userId),
        null,{timeout:35000});
      const verified=await backend(page,'profile',{email});
      check(verified?.expectedEmail===true&&verified.role===role&&verified.active===true&&
        verified.lab===LAB&&UUID.test(verified.id),'Compte, rôle actif ou laboratoire QA inattendu');
      return verified;
    });
    if(!recovery){
      await step('chargement des données',()=>page.waitForFunction(()=>window.RestoSharedDataLoaded===true,
        null,{timeout:45000}));
      await step('synchronisation initiale',()=>page.waitForFunction(
        ()=>window.RestoSupabaseReady===true&&['ok','readonly'].includes(window.RestoSyncState),null,{timeout:45000}));
      const welcome=page.locator('#restoTourWelcome');
      if(await welcome.isVisible())await page.getByRole('button',{name:'Plus tard',exact:true}).click();
    }
    return {context,page,user:profile.id,navigations:()=>navigations};
  } catch(error) {
    await context.close().catch(()=>{});
    const cause=error instanceof SafeFailure?error.message:
      error?.name==='TimeoutError'?'délai dépassé':'erreur technique (détails masqués)';
    const VisibleError=error instanceof NoAuthResponse?NoAuthResponse:SafeFailure;
    throw new VisibleError('INIT '+actor+' · '+phase+' : NON VALIDÉ · '+cause);
  }
}
async function openWithRecovery(browser,role,recovery=false,scope) {
  try { return await open(browser,role,recovery,scope); }
  catch(error) {
    if(!(error instanceof NoAuthResponse)) throw error; // Never retry an explicit HTTP refusal.
    say(error.message+' ; reprise unique dans un contexte neuf.');
    return open(browser,role,recovery,scope);
  }
}
function allowWrite(path,payload,scope) {
  if (!scope?.ready || !payload) return false;
  const {marker, id} = scope;
  if (path.endsWith('/booking_draft_v3') && payload.p_key===marker.key) {
    if (payload.p_action==='release') return true;
    if (payload.p_action==='confirm') return payload.p_name===marker.name && payload.p_room===marker.room;
    if (payload.p_action==='hold') return Boolean(scope.fixture && payload.p_guests===2 &&
      payload.p_start===scope.fixture.start && payload.p_end===scope.fixture.end &&
      payload.p_tables?.length===1 && payload.p_tables[0]===scope.fixture.id);
  }
  return (path.endsWith('/cancel_reservation_v3')||path.endsWith('/delete_cancelled_reservation_v3')) &&
    UUID.test(id) && id===payload.p_reservation_id;
}
async function cleanup(page,scope) {
  const {marker}=scope;
  scope.ready=true;
  const query=async id=>{
    const found=await backend(page,'rows',{name:marker.name,id},true);
    check(Array.isArray(found)&&found.length<=1,'Identité de la fixture non vérifiable');
    return found[0];
  };
  let released;
  try { released=await backend(page,'rpc',{name:'booking_draft_v3',args:{p_key:marker.key,p_action:'release'}},true); } catch {}
  const row=await query();
  if (row) {
    check(fixtureMatches(row,marker.name,undefined,marker.room),'Nettoyage arrêté : identité fictive non vérifiable');
    scope.id=row.id;
    const args={p_reservation_id:row.id};
    if (row.status!=='cancelled') await backend(page,'rpc',{name:'cancel_reservation_v3',args},true);
    const cancelled=await query(row.id);
    if (cancelled) {
      check(cancelled.status==='cancelled','Annulation de la fixture non confirmée');
      await backend(page,'rpc',{name:'delete_cancelled_reservation_v3',args},true);
    }
    check(!await query(row.id),'Réservation fictive encore présente après nettoyage');
  }
  check(released?.ok===true,'Libération du maintien de la fixture non vérifiable');
}
const floor=page=>page.locator('#rmLiveFloor');
async function openFloor(page, role) {
  await page.waitForFunction(()=>window.RestoLiveFloor?.version==='2027.5-lf11');
  await page.locator('.sidebar .rmLiveFloorLaunch').click({timeout:WAIT});
  await floor(page).getByRole('button',{name:role==='reception'?'Service réel · lecture seule':'Service réel · synchronisé',exact:true}).waitFor({timeout:WAIT});
  const direct=floor(page).locator('#mLive');
  if (await direct.getAttribute('aria-pressed')!=='true') await direct.click();
  check(await direct.getAttribute('aria-pressed')==='true','Le mode En direct n’est pas actif');
}
function pickFixture() {
  const e=window.ReservationEngine,now=Date.now();
  const paris=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris',dateStyle:'short',timeStyle:'short'});
  let time;
  for(let offset=2;offset<=10;offset+=2){
    const start=Math.floor(now/60000)*60000+offset*60000;
    const [date,hhmm]=paris.format(new Date(start)).split(' ');
    if(e.isServiceOpen(date,hhmm)){time={date,start:new Date(start).toISOString(),end:new Date(start+90*60000).toISOString()};break;}
  }
  if(!time)return {reason:'closed'};
  const root=document.getElementById('rmLiveFloor')?.shadowRoot;
  if(!root)return {reason:'plan'};
  const table=TableStore.get().tables.find(t=>t.capacity>=2&&t.capacity<=6&&t.id&&Number.isSafeInteger(t.number)&&
    root.querySelector('#plan [role="button"][aria-label^="T'+t.number+' ·"][aria-label$=" · Libre"]'));
  if(!table)return {reason:'table'};
  return {id:table.id,number:table.number,start:time.start,end:time.end};
}
async function scenario(restaurant,reception,scope) {
  const a=restaurant.page,r=reception.page,{marker}=scope;
  await openFloor(a,'fb_admin');
  await openFloor(r,'reception');
  check(await floor(r).locator('#navEdit').isHidden(),'Édition inattendue dans le profil Réception');
  const booking = page => floor(page).getByRole('button',{name:new RegExp('^Consulter .*'+marker.name+'$')});
  check(await booking(a).count()===0&&await booking(r).count()===0,'Identifiant fictif déjà visible');
  const fixture=await a.evaluate(pickFixture);
  check(fixture?.reason!=='closed','Précondition QA : aucun créneau ouvert dans les dix prochaines minutes');
  check(fixture?.reason!=='plan','Recette : surface du plan Live Floor non accessible');
  check(fixture?.reason!=='table','Précondition QA : aucune table simple affichée libre dans Live Floor');
  check(fixture&&UUID.test(fixture.id)&&Number.isSafeInteger(fixture.number),'Recette : identité de la table témoin non vérifiable');
  scope.fixture=fixture;
  const started=Date.now(), nav=reception.navigations();
  scope.ready=true;
  try {
    const held=await backend(a,'rpc',{name:'booking_draft_v3',args:{p_key:marker.key,p_action:'hold',p_start:fixture.start,p_end:fixture.end,p_guests:2,p_tables:[fixture.id]}});
    check(held?.ok&&held.hasSelectedTable,'Maintien de la seule table QA témoin non confirmé');
    const confirmed=await backend(a,'rpc',{name:'booking_draft_v3',args:{p_key:marker.key,p_action:'confirm',p_name:marker.name,p_room:marker.room}});
    check(confirmed?.ok&&UUID.test(confirmed.booking),'Réservation fictive non confirmée');
    const committed=Date.now();
    await Promise.all([booking(a).waitFor({timeout:WAIT}),booking(r).waitFor({timeout:WAIT})]);
    const sameTable=booking(r).getByText('T'+fixture.number,{exact:true});
    await sameTable.waitFor({timeout:WAIT});
    check(reception.navigations()===nav,'La page Réception a navigué ou été rechargée');
    await booking(r).click({timeout:WAIT});
    check(await floor(r).locator('[data-service],[data-service-booking]').count()===0,'Action de placement inattendue côté Réception');
    check(reception.navigations()===nav,'Navigation Réception inattendue');
    console.log('PASS DEV : réservation créée par Restaurant, dossier et même table visibles dans Live Floor Réception sans rechargement ('+(Date.now()-committed)+' ms après confirmation).');
  } finally { await cleanup(a,scope); console.log('PASS DEV : fixture effacée, maintien libéré.'); }
  await booking(r).waitFor({state:'hidden',timeout:WAIT});
  check(reception.navigations()===nav,'Navigation pendant la vérification du retrait');
  console.log('PASS DEV : retrait également reçu sans rechargement ('+(Date.now()-started)+' ms pour le scénario).');
}
async function selfTest(){
  const marker=runMarker('42','1'),id='12345678-1234-4234-8234-123456789abc';
  const base={ready:true,marker,id,fixture:{id,start:'s',end:'e'}}, p='/rest/v1/rpc/';
  for(const scope of [undefined,{...base,ready:false}]){
    assert.equal(allowWrite(p+'booking_draft_v3',{p_key:marker.key,p_action:'release'},scope),false);
  }
  const b={p_key:marker.key,p_name:marker.name,p_room:marker.room,p_action:'confirm'};
  assert.equal(allowWrite(p+'booking_draft_v3',b,base),true);
  assert.equal(allowWrite(p+'booking_draft_v3',{...b,p_name:'autre'},base),false);
  assert.equal(allowWrite(p+'booking_draft_v3',{...b,p_room:'autre'},base),false);
  const h={p_key:marker.key,p_action:'hold',p_guests:2,p_start:'s',p_end:'e',p_tables:[id]};
  assert.equal(allowWrite(p+'booking_draft_v3',h,base),true);
  assert.equal(allowWrite(p+'booking_draft_v3',{...h,p_tables:[marker.key]},base),false);
  assert.equal(allowWrite(p+'cancel_reservation_v3',{p_reservation_id:marker.key},base),false);
  assert.equal(allowWrite(p+'delete_cancelled_reservation_v3',{p_reservation_id:id},base),true);
  assert.equal(allowedHttp('https://tnsrkargogckgtsxipwd.supabase.co/rest/v1/reservations','GET'),false);
  assert.equal(allowedHttp(BACKEND+'/rest/v1/reservations','DELETE'),false);
  assert.equal(allowedWs('wss://'+new URL(BACKEND).hostname+'/realtime/v1/websocket'),true);
  const row={id,guest_name:marker.name,party_size:2,walkin_type:null,status:'reserved',hotel_room:marker.room,
    starts_at:'2026-12-12T19:00Z',ends_at:'2026-12-12T20:30Z'};
  assert.equal(fixtureMatches(row,marker.name,id,marker.room),true);
  assert.equal(fixtureMatches({...row,guest_name:'autre'},marker.name,id,marker.room),false);
  const mockFixture={id,number:12,capacity:4};
  let pointedToShadow=false;
  global.window={ReservationEngine:{isServiceOpen:()=>true}};
  global.TableStore={get:()=>({tables:[mockFixture]})};
  global.document={getElementById:name=>{
    assert.equal(name,'rmLiveFloor');
    return {shadowRoot:{querySelector:selector=>{
      pointedToShadow=true;return selector.includes('T12 ·')&&selector.includes(' · Libre')?{}:null;
    }}};
  }};
  try {
    assert.equal(pickFixture().id,id);
    assert.equal(pointedToShadow,true);
    global.window.ReservationEngine.isServiceOpen=()=>false;
    assert.equal(pickFixture().reason,'closed');
  } finally { delete global.window; delete global.TableStore; delete global.document; }
  // Exercise the first real initialization step with no browser launch or credentials.
  let checkedOrigin=false;
  const fakePage={
    on(){},off(){},async goto(){},
    url(){return ORIGIN+'/login.html';},
    locator(selector){assert.equal(selector,'#submit');return {async waitFor(){}};},
    async evaluate(){checkedOrigin=true;return true;}
  };
  const fakeContext={async route(){},async routeWebSocket(){},async newPage(){return fakePage;},async close(){}};
  await assert.rejects(open({async newContext(){return fakeContext;}},ROLES[1]),
    /INIT Réception · authentification : NON VALIDÉ/);
  assert.equal(checkedOrigin,true);
  console.log('PASS hors ligne : initialisation jusqu’à l’étape d’authentification, identité et nettoyage borné.');
}
async function main(){
  if(process.argv[2]==='--self-test') return selfTest();
  check(process.env.GITHUB_ACTIONS==='true'&&process.env.RM_QA_LIVE==='1'&&!process.env.DEBUG&&!process.env.PWDEBUG&&!process.env.DEBUG_FILE,
    'Recette protégée inactive');
  const recovery=process.argv[2]==='--cleanup';
  for(const [,,name] of recovery?ROLES.slice(0,1):ROLES) check(Boolean(process.env[name]),'Secrets QA DEV requis.');
  const scope={marker:runMarker(process.env.GITHUB_RUN_ID,process.env.GITHUB_RUN_ATTEMPT),ready:false};
  const {chromium}=require('playwright');
  const browser=await chromium.launch();
  try{
    if(recovery){
      const restaurant=await openWithRecovery(browser,ROLES[0],true,scope);
      await cleanup(restaurant.page,scope);
      console.log('PASS DEV : absence de fixture résiduelle après le scénario.');
    } else {
      const both=await Promise.allSettled([openWithRecovery(browser,ROLES[0],false,scope),openWithRecovery(browser,ROLES[1])]);
      for(const result of both) if(result.status==='rejected'&&result.reason instanceof SafeFailure) console.log(result.reason.message);
      check(both.every(x=>x.status==='fulfilled'),'Deux comptes vérifiés nécessaires ; aucune fixture créée.');
      const [restaurant,reception]=both.map(x=>x.value);
      check(restaurant.user!==reception.user&&restaurant.context!==reception.context,'Les sessions QA ne sont pas indépendantes');
      await scenario(restaurant,reception,scope);
    }
  } finally { await browser.close(); }
}
main().catch(error=>{console.error(error instanceof SafeFailure?error.message:'Recette non validée (détails sensibles masqués).');process.exitCode=1;});
