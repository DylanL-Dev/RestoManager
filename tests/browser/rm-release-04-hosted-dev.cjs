'use strict';
// Hosted RM-RELEASE-04 acceptance only; no storage state, traces, snapshots or browser logs.
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const ORIGIN = 'https://restomanager-v3-supabase-integration.onrender.com';
const BACKEND = 'https://lykoybacslvmhtzftqsf.supabase.co';
const LAB = '6a750000-0000-4000-8000-000000000001';
const ROLES = Object.freeze([
  ['fb_admin', 'qa.restaurant.a@example.com', 'RM_QA_RESTAURANT_PASSWORD'],
  ['reception', 'qa.reception@example.com', 'RM_QA_RECEPTION_PASSWORD'],
]);
const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i;
const WAIT = 15000;
function check(condition, message) { if (!condition) throw new SafeFailure(message); }
class SafeFailure extends Error {}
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
  say('PASS hors ligne : dates Paris et garde-fous réseau. Aucun accès DEV ni preuve fonctionnelle.');
}
async function backend(page, command, argument) {
  // Resolved in the application's browser context. Never export Auth data to Node.
  return page.evaluate(async ({command,arg,origin,expectedBackend,lab}) => {
    if(location.origin!==origin) return null;
    const {supabaseEnvironment}=await import('/restomanager-env.js?v=20261109-twins1');
    if(supabaseEnvironment.name!=='DEV'||supabaseEnvironment.url!==expectedBackend) return null;
    const {supabase,requireStaff}=await import('/supabase-service-bridge.js?v=20261117-rm012');
    if(command==='profile'){
      const {user,profile}=await requireStaff();
      return {id:user.id,role:profile.role,active:profile.active,lab:profile.restaurant_id,
        expectedEmail:user.email===arg.email};
    }
    const ctx=window.RestoNotificationContext;
    if(ctx?.restaurantId!==lab||ctx?.role!=='fb_admin'||window.RestoSupabaseReady!==true)
      return null;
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
  },{command,arg:argument,origin:ORIGIN,expectedBackend:BACKEND,lab:LAB});
}
async function open(browser,[role,email,passwordKey]){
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
  let navigations=0;
  page.on('framenavigated',frame=>{if(frame===page.mainFrame()) navigations++;});
  await page.goto(ORIGIN+'/login.html',{waitUntil:'domcontentloaded'});
  check(new URL(page.url()).origin===ORIGIN,'Origine Render DEV inattendue');
  check(await page.evaluate(async expected=>{
    const {supabaseEnvironment:e}=await import('/restomanager-env.js?v=20261109-twins1');
    return e.name==='DEV'&&e.url===expected;
  },BACKEND),'Le formulaire ne cible pas le projet Supabase DEV attendu');
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(process.env[passwordKey]);
  await page.locator('#submit').click();
  await page.waitForURL(ORIGIN+'/v3-connected.html',{timeout:WAIT,waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.RestoSupabaseReady===true&&window.RestoSharedDataLoaded===true,
    null,{timeout:WAIT});
  const profile=await backend(page,'profile',{email});
  check(profile?.expectedEmail===true&&profile.role===role&&profile.active===true&&
    profile.lab===LAB&&UUID.test(profile.id),'Compte, rôle actif ou laboratoire QA inattendu');
  const welcome=page.locator('#restoTourWelcome');
  if(await welcome.isVisible()) await page.getByRole('button',{name:'Plus tard',exact:true}).click();
  return {context,page,user:profile.id,navigations:()=>navigations};
}
function fixtureName(id){return 'RM04QA-FIRST-'+id;}
async function rows(page,name,id){
  const found=await backend(page,'rows',{name,id});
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
async function removeOnly(page,name,id){
  const originals=await rows(page,name,id);
  if(originals.length===0) return;
  const exact=originals[0];
  check(UUID.test(exact.id)&&exact.guest_name===name&&name.startsWith('RM04QA-'),
    'Nettoyage arrêté : réservation non identifiée comme donnée de test');
  const args={p_reservation_id:exact.id};
  if(exact.status!=='cancelled')
    check((await backend(page,'rpc',{name:'cancel_reservation_v3',args}))?.ok,'Annulation QA non confirmée');
  check((await backend(page,'rpc',{name:'delete_cancelled_reservation_v3',args}))?.ok,
    'Suppression QA non confirmée');
  check((await rows(page,name,exact.id)).length===0,'Présence résiduelle de la réservation QA');
}
async function firstSeat(restaurant,reception) {
  const id=process.env.RM_QA_FIRST_SEAT_FIXTURE_ID||'';
  check(UUID.test(id),'Première affectation bloquée : fixture QA non renseignée');
  const name=fixtureName(id);
  const a=restaurant.page,r=reception.page;
  const [fixture]=await rows(a,name,id);
  check(fixture?.id===id&&fixture.guest_name===name&&/^\d{6}$/.test(fixture.hotel_room)&&
    fixture.party_size===2&&fixture.status==='reserved'&&fixture.walkin_type===null&&
    Math.abs(Date.parse(fixture.starts_at)-Date.now())<=30*60000&&
    Date.parse(fixture.ends_at)-Date.parse(fixture.starts_at)===90*60000,
  'Première affectation bloquée : fixture QA absente, périmée ou non conforme');
  await Promise.all([shared(a,id,'unassigned'),shared(r,id,'unassigned')]);
  try {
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
  } finally { await removeOnly(a,name,id);say('PASS DEV : fixture de première affectation supprimée.'); }
}
async function midnight(restaurant) {
  const p=restaurant.page, key=randomUUID(), name='RM04QA-MINUIT-'+randomUUID();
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
      const release=await backend(p,'rpc',{name:'booking_draft_v3',args:{p_key:key,p_action:'release'}});
      if(!id&&UUID.test(release?.booking)) id=release.booking;
      await removeOnly(p,name,id);
      check(release?.ok,'Statut du maintien QA non vérifiable ; durée de vie serveur limitée');
      say('PASS DEV : maintien et réservation nocturne QA traités sans toucher aux autres dossiers.');
    }
  }
}
async function main(){
  if(process.argv[2]==='--self-test') return selfTest();
  check(process.env.GITHUB_ACTIONS==='true'&&process.env.RM_QA_LIVE==='1',
    'Recette hébergée non activée.');
  for(const [, ,name] of ROLES) check(Boolean(process.env[name]),'Secrets QA DEV requis.');
  check(!process.env.DEBUG&&!process.env.PWDEBUG&&!process.env.DEBUG_FILE,'Journal de débogage interdit.');
  const {chromium}=require('playwright');
  const browser=await chromium.launch();
  try{
    let restaurant,reception;
    try{
      [restaurant,reception]=await Promise.all(ROLES.map(role=>open(browser,role)));
      check(restaurant.context!==reception.context&&restaurant.user!==reception.user,
        'Deux sessions authentifiées distinctes étaient attendues.');
      say('PASS DEV : projet, laboratoire et deux rôles distincts et actifs vérifiés avant écriture.');
    }catch(error){
      throw error instanceof SafeFailure?error:new SafeFailure('Connexion QA DEV ou synchronisation initiale non validée.');
    }
    let failed=false;
    for(const [name,fn] of [['Première affectation',()=>firstSeat(restaurant,reception)],
      ['Minuit',()=>midnight(restaurant)]]){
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
