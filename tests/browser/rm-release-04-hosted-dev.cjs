'use strict';
// Hosted RM-RELEASE-04 acceptance only; no storage state, traces, snapshots or browser logs.
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {readFileSync} = require('node:fs');
const ORIGIN = 'https://restomanager-v3-supabase-integration.onrender.com';
const BACKEND = 'https://lykoybacslvmhtzftqsf.supabase.co';
const LAB = '6a750000-0000-4000-8000-000000000001';
const ROLES = Object.freeze([
  ['fb_admin', 'qa.restaurant.a@example.com', 'RM_QA_RESTAURANT_PASSWORD'],
  ['reception', 'qa.reception@example.com', 'RM_QA_RECEPTION_PASSWORD'],
]);
const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i;
const WAIT = 15000;
const MARK = 'test(qa): autoriser la recette DEV hébergée';
function fixtureFor(message) {
  const match=String(message).trimEnd().split('\n\n');
  if(match.length===1&&match[0]===MARK) return '';
  const id=match[1]?.replace(/^QA-fixture: /,'');
  check(match.length===2&&match[0]===MARK&&match[1]==='QA-fixture: '+id&&UUID.test(id),
    'Message d’activation ou identifiant de fixture invalide');
  return id.toLowerCase();
}
function runMarker(run,attempt) {
  check(/^\d{1,20}$/.test(run)&&/^\d{1,8}$/.test(attempt),'Identité d’exécution GitHub absente');
  const h=createHash('sha256').update('RM04-LAB-MIDNIGHT\0'+run+':'+attempt).digest('hex');
  return {name:'RM04QA-MINUIT-'+run+'-'+attempt,
    key:h.slice(0,8)+'-'+h.slice(8,12)+'-4'+h.slice(13,16)+'-8'+h.slice(17,20)+'-'+h.slice(20,32)};
}
function fixtureMatches(row,name,id,first) {
  return UUID.test(row?.id)&&row.guest_name===name&&(!id||row.id===id)&&
    row.party_size===2&&row.walkin_type===null&&
    ['reserved','seated','cancelled'].includes(row.status)&&
    Date.parse(row.ends_at)-Date.parse(row.starts_at)===90*60000&&
    (first ? /^\d{6}$/.test(row.hotel_room) : !row.hotel_room);
}
function check(condition, message) { if (!condition) throw new SafeFailure(message); }
class SafeFailure extends Error {}
class NoAuthResponse extends SafeFailure {}
const say = message => console.log(message);
function futureDate(now, offset) {
  const civil = new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Paris', year:'numeric', month:'2-digit', day:'2-digit'}).format(now);
  return new Date(Date.parse(civil+'T12:00:00Z')+offset*86400000).toISOString().slice(0,10);
}
function allowedHttp(input, method) {
  const u = new URL(input);
  if (u.username || u.password) return false;
  if (u.origin===ORIGIN) return ['GET','HEAD'].includes(method);
  if (u.origin!==BACKEND) return false;
  if (method==='OPTIONS') return /^\/(auth|rest)\/v1\//.test(u.pathname);
  if (u.pathname.startsWith('/auth/v1/')) return ['GET','POST'].includes(method);
  if (!u.pathname.startsWith('/rest/v1/')) return false;
  if (['GET','HEAD'].includes(method)) return true;
  return method==='POST' && /^\/rest\/v1\/rpc\/(service_sync_state_v1|booking_draft_v3|express_first_seat_v1|cancel_reservation_v3|delete_cancelled_reservation_v3)$/.test(u.pathname);
}
function allowedWs(input) {
  const u = new URL(input);
  return u.protocol==='wss:' && u.hostname===new URL(BACKEND).hostname &&
    !u.port && !u.username && !u.password && u.pathname==='/realtime/v1/websocket';
}
function selfTest() {
  assert.equal(futureDate(new Date('2026-03-28T23:30:00Z'),2),'2026-03-31');
  assert.equal(allowedHttp(ORIGIN+'/login.html','GET'),true);
  assert.equal(allowedHttp(BACKEND+'/rest/v1/rpc/express_first_seat_v1','POST'),true);
  assert.equal(allowedHttp(BACKEND+'/rest/v1/reservations','DELETE'),false);
  assert.equal(allowedHttp('https://tnsrkargogckgtsxipwd.supabase.co/rest/v1/reservations','GET'),false);
  assert.equal(allowedHttp(ORIGIN+'.example.com/login.html','GET'),false);
  assert.equal(allowedWs('wss://lykoybacslvmhtzftqsf.supabase.co/realtime/v1/websocket'),true);
  assert.equal(allowedWs('wss://tnsrkargogckgtsxipwd.supabase.co/realtime/v1/websocket'),false);
  const id='12345678-1234-4234-8234-123456789abc';
  assert.equal(fixtureFor(MARK+'\n\nQA-fixture: '+id),id);
  assert.equal(fixtureFor(MARK),'');
  assert.throws(()=>fixtureFor(MARK+'\n\nQA-fixture: invalid'));
  assert.deepEqual(runMarker('42','1'),runMarker('42','1'));
  assert.notDeepEqual(runMarker('42','1'),runMarker('42','2'));
  assert.match(runMarker('42','1').key,UUID);
  const marker=runMarker('42','1').name;
  const row={id,guest_name:marker,party_size:2,walkin_type:null,status:'cancelled',
    starts_at:'2026-12-01T22:45:00Z',ends_at:'2026-12-02T00:15:00Z',hotel_room:null};
  assert.equal(fixtureMatches(row,marker,id,false),true);
  assert.equal(fixtureMatches({...row,guest_name:'Unrelated'},marker,id,false),false);
  assert.equal(fixtureMatches({...row,hotel_room:'123456'},marker,id,false),false);
  say('PASS hors ligne : dates, garde-fous réseau et identités de reprise. Aucun accès DEV.');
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
async function open(browser,[role,email,passwordKey],recovery=false){
  const context=await browser.newContext({viewport:{width:1440,height:1000},
    timezoneId:'Europe/Paris',serviceWorkers:'block',acceptDownloads:false});
  await context.route('**/*',route=>{
    const req=route.request();
    return allowedHttp(req.url(),req.method())?route.continue():route.abort();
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
        ()=>window.RestoSupabaseReady===true&&window.RestoSyncState==='ok',null,{timeout:45000}));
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
async function openWithRecovery(browser,role,recovery=false) {
  try { return await open(browser,role,recovery); }
  catch(error) {
    if(!(error instanceof NoAuthResponse)) throw error; // Never retry an explicit HTTP refusal.
    say(error.message+' ; reprise unique dans un contexte neuf.');
    return open(browser,role,recovery);
  }
}
function fixtureName(id){return 'RM04QA-FIRST-'+id;}
async function rows(page,name,id,recovery=false){
  const found=await backend(page,'rows',{name,id},recovery);
  check(Array.isArray(found)&&found.length<=1,'Identité de donnée fictive non vérifiable');
  return found;
}
async function shared(page,id,predicate){
  await page.waitForFunction(({id,p})=>{
    const row=window.RestoSharedReservations?.find(r=>r.id===id);
    if(!row||!Array.isArray(row.tables)) return false;
    return p==='unassigned'?row.status==='reserved'&&row.tables.length===0:
      p==='assigned'?row.tables.length===1:row.status==='seated'&&row.tables.length===1&&row.tables[0]===p;
  },{id,p:predicate},{timeout:WAIT});
}
async function removeOnly(page,name,id,first) {
  const [exact]=await rows(page,name,id,true);
  if(!exact) return;
  check(fixtureMatches(exact,name,id,first),'Nettoyage arrêté : identité fictive non vérifiable');
  const args={p_reservation_id:exact.id};
  if(exact.status!=='cancelled'){
    try { await backend(page,'rpc',{name:'cancel_reservation_v3',args},true); } catch {}
    const [current]=await rows(page,name,exact.id,true);
    if(!current) return;
    check(fixtureMatches(current,name,exact.id,first)&&current.status==='cancelled','Annulation QA non confirmée');
  }
  try { await backend(page,'rpc',{name:'delete_cancelled_reservation_v3',args},true); } catch {}
  check((await rows(page,name,exact.id,true)).length===0,'Présence résiduelle de la réservation QA');
}
async function cleanupMidnight(page,{name,key},id) {
  let release;
  try { release=await backend(page,'rpc',{name:'booking_draft_v3',args:{p_key:key,p_action:'release'}},true); } catch {}
  if(!id&&UUID.test(release?.booking)) id=release.booking;
  await removeOnly(page,name,id,false);
  check(release?.ok,'Statut du maintien QA non vérifiable ; durée de vie serveur limitée');
}
async function firstSeat(restaurant,reception,id) {
  check(UUID.test(id),'Première affectation bloquée : fixture QA non renseignée');
  const name=fixtureName(id);
  const a=restaurant.page,r=reception.page;
  const [fixture]=await rows(a,name,id);
  check(fixture?.id===id&&fixture.guest_name===name&&/^\d{6}$/.test(fixture.hotel_room)&&
    fixture.party_size===2&&fixture.status==='reserved'&&fixture.walkin_type===null&&
    Math.abs(Date.parse(fixture.starts_at)-Date.now())<=30*60000&&
    Date.parse(fixture.ends_at)-Date.parse(fixture.starts_at)===90*60000,
  'Première affectation bloquée : fixture QA absente, périmée ou non conforme');
  try {
    await Promise.all([shared(a,id,'unassigned'),shared(r,id,'unassigned')]);
    await a.locator('.sidebar').getByRole('button',{name:'Mode Coup de feu',exact:true}).click();
    const view=a.locator('#rmExpress');
    await view.waitFor({timeout:WAIT});
    await view.getByRole('searchbox').fill(fixture.hotel_room);
    const arrival=view.locator('[data-arrivals]').getByRole('button',{name:new RegExp('Ch\\. '+fixture.hotel_room+'\\b')});
    check(await arrival.count()<=1,'Plusieurs dossiers correspondent à la chambre QA');
    await arrival.click({timeout:WAIT});
    await view.locator('[data-booking]').getByRole('heading',{name:new RegExp(name)}).waitFor({timeout:WAIT});
    const options=view.locator('[data-suggestions]').getByRole('button');
    await options.nth(1).waitFor({timeout:WAIT});
    check(await options.count()===2,'Deux tables compatibles étaient attendues');
    const proposed=await options.evaluateAll(nodes=>nodes.map(x=>Number(x.textContent.match(/\bT(\d+)\b/)?.[1])));
    check(proposed.every(Number.isSafeInteger)&&new Set(proposed).size===2,'Tables proposées non distinctes');
    const eligible=await a.evaluate(({id,proposed})=>proposed.every(n=>{
      const t=TableStore.get().tables.find(x=>x.number===n);
      const plan=window.RestoPlacement?.preview(id,[n],{mode:'seat'});
      return t?.capacity>=2&&plan?.ok&&(plan.changes||[]).length===0;
    }),{id,proposed});
    check(eligible,'La proposition d’installation n’est pas une table compatible sans permutation');
    say('PASS DEV : deux propositions distinctes et compatibles pour la réservation sans table.');
    const table=proposed[0];
    await options.first().click();
    const beforeNav=reception.navigations();
    await view.getByRole('button',{name:'Installer '+fixture.hotel_room+' en T'+table,exact:true}).click();
    await shared(a,id,table);
    say('PASS DEV : installation et première affectation de la réservation QA.');
    await shared(r,id,table);
    check(reception.navigations()===beforeNav,'La page Réception a navigué ou a été rechargée');
    say('PASS DEV : statut et table reçus par Réception sans rechargement.');
  } finally { await removeOnly(a,name,id,true);say('PASS DEV : fixture de première affectation supprimée.'); }
}
async function midnight(restaurant,{name,key}) {
  const p=restaurant.page;
  const express=p.locator('#rmExpress');
  if(await express.isVisible())await express.getByRole('button',{name:'Mode complet',exact:true}).click();
  await p.locator('.sidebar a[href="#reservationForm"]').click({timeout:WAIT});
  await p.locator('#bookingForm').waitFor({timeout:WAIT});
  const day=futureDate(new Date(),1), next=futureDate(new Date(),2);
  const timings=await p.evaluate(({day,next})=>{
    const E=window.ReservationEngine;
    const start=E.parisInstant(day,'23:45');
    const end=start+E.getDefaultDuration()*60000;
    const ins=E.parisInstant(next,'00:15');
    const outs=E.parisInstant(next,'01:15');
    return [day+'T23:45',next+'T00:15',next+'T01:15'].every(s=>E.isServiceOpen(...s.split('T')))&&
      start<ins&&ins<end&&end<=outs?{start:new Date(start).toISOString(),end:new Date(end).toISOString()}:null;
  },{day,next});
  check(timings,'Créneaux QA fermés ou durée incompatible : aucun réglage modifié');
  const bookingDate=async (day,time)=>p.evaluate(({day,time})=>{
    // Preview the real full-mode chooser without dispatching input/change: those events create holds.
    const d=document.getElementById('bookingDate'),t=document.getElementById('bookingTime');
    const g=document.getElementById('bookingGuests'),sel=document.getElementById('bookingTable');
    d.value=day;t.value=time;g.value='2';
    window.RestoRefreshBookingAvailability();
    return [...sel.options].filter(o=>!o.disabled&&/^\d+$/.test(o.value)).map(o=>Number(o.value));
  },{day,time});
  const base1=await bookingDate(day,'23:45'), base2=await bookingDate(next,'00:15'), base3=await bookingDate(next,'01:15');
  const number=base1.find(n=>base2.includes(n)&&base3.includes(n));
  check(Number.isSafeInteger(number),'Pas de table QA disponible sur les trois créneaux de référence');
  const tableId=await p.evaluate(n=>TableStore.get().tables.find(t=>t.number===n)?.id,number);
  check(UUID.test(tableId),'Pas de correspondance de la table QA sur Supabase DEV');
  let askedHold=false,id;
  try {
    askedHold=true;
    const held=await backend(p,'rpc',{name:'booking_draft_v3',args:{
      p_key:key,p_action:'hold',p_start:timings.start,p_end:timings.end,p_guests:2,p_tables:[tableId]}});
    check(held?.ok&&held.hasSelectedTable,'Maintien nocturne QA non confirmé');
    const confirmed=await backend(p,'rpc',{name:'booking_draft_v3',args:{p_key:key,p_action:'confirm',p_name:name}});
    check(confirmed?.ok&&UUID.test(confirmed.booking),'Réservation nocturne QA non confirmée');
    id=confirmed.booking;
    await p.evaluate(()=>window.RestoRefreshSharedService());
    await shared(p,id,'assigned');
    const assigned=await p.evaluate(({id,number})=>window.RestoSharedReservations.find(r=>r.id===id)?.tables?.[0]===number,{id,number});
    check(assigned,'Même table non confirmée pour le dossier nocturne');
    const busy=await bookingDate(next,'00:15'),free=await bookingDate(next,'01:15');
    check(!busy.includes(number)&&free.includes(number),
      'Le formulaire ne retire pas la table pendant le chevauchement ou ne la repropose pas ensuite');
    say('PASS DEV : table exclue à 00:15 et à nouveau proposée à 01:15 dans le formulaire.');
  } finally {
    if(askedHold){
      await cleanupMidnight(p,{name,key},id);
      say('PASS DEV : maintien et réservation nocturne QA traités sans toucher aux autres dossiers.');
    }
  }
}
async function main(){
  if(process.argv[2]==='--self-test') return selfTest();
  check(process.env.GITHUB_ACTIONS==='true'&&process.env.RM_QA_LIVE==='1',
    'Recette hébergée non activée.');
  const recovery=process.argv[2]==='--cleanup';
  for(const [, ,name] of recovery ? ROLES.slice(0,1) : ROLES)
    check(Boolean(process.env[name]),'Secrets QA DEV requis.');
  const event=JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH,'utf8'));
  const firstId=fixtureFor(event.head_commit?.message);
  const marker=runMarker(process.env.GITHUB_RUN_ID,process.env.GITHUB_RUN_ATTEMPT);
  check(!process.env.DEBUG&&!process.env.PWDEBUG&&!process.env.DEBUG_FILE,'Journal de débogage interdit.');
  const {chromium}=require('playwright');
  const browser=await chromium.launch();
  try{
    if(recovery){
      const {page}=await openWithRecovery(browser,ROLES[0],true);
      const results=await Promise.allSettled([
        cleanupMidnight(page,marker),
        firstId ? removeOnly(page,fixtureName(firstId),firstId,true) : Promise.resolve(),
      ]);
      check(results.every(r=>r.status==='fulfilled'),
        'Nettoyage final non confirmé : vérifier uniquement les identifiants de cette exécution.');
      say('PASS DEV : absence des dossiers QA de cette exécution et maintien libéré ou déjà absent.');
      return;
    }
    const sessions=new Map();
    // Diagnose both accounts independently; a failure must never close the other browser context early.
    for(const role of [ROLES[1],ROLES[0]]){
      try { sessions.set(role[0],await openWithRecovery(browser,role)); }
      catch(error) {
        sessions.set(role[0],null);
        say(error instanceof SafeFailure?error.message:'INIT '+(role[0]==='fb_admin'?'Restaurant':'Réception')+' : erreur technique.');
      }
    }
    const restaurant=sessions.get('fb_admin'), reception=sessions.get('reception');
    check(restaurant&&reception,'Deux sessions validées sont nécessaires ; aucun scénario n’a été exécuté.');
    check(restaurant.context!==reception.context&&restaurant.user!==reception.user,
      'Deux sessions authentifiées distinctes étaient attendues.');
    say('PASS DEV : projet, laboratoire et deux rôles distincts et actifs vérifiés avant écriture.');
    let failed=false;
    for(const [name,fn] of [['Première affectation',()=>firstSeat(restaurant,reception,firstId)],
      ['Minuit',()=>midnight(restaurant,marker)]]){
      try{await fn();}catch(error){
        failed=true;
        say('NON VALIDÉ · '+name+' : '+(error instanceof SafeFailure?error.message:'étape navigateur ou résultat inattendu.'));
      }
    }
    if(failed) process.exitCode=1;
  }finally{await browser.close();}
}
main().catch(error=>{
  console.error(error instanceof SafeFailure?error.message:'Recette interrompue (message technique masqué).');
  process.exitCode=1;
});
