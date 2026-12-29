'use strict';
// Opening the booking form must not occupy a table; a real choice still must.
// Real frontend, in-memory booking engine shared by several posts. No remote traffic, no real data.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const fixture=require('./rm013a-management.cjs');
const TIME='2032-11-08T10:00:00Z',table=n=>'00000000-0000-4000-8000-'+String(99+n).padStart(12,'0');
// Page livrée avec « Ajouter un client » activé. L'ancien formulaire se demande explicitement ; sa garde de compte reste active.
const LEGACY='?ajout=historique';
const results=[];const pass=name=>{results.push(name);console.log('PASS '+name)};
// Server contract only: one key per hold, a table belongs to a single live key, 3 minutes.
function engine(){
 let base=null,advanced=0,serial=0;const started=Date.now(),holds=new Map(),log=[];
 const now=()=>Date.parse(TIME)+Date.now()-started+advanced;
 const live=()=>[...holds].filter(([,h])=>h.until>now());
 return {log,live,advance:ms=>{advanced+=ms},actions:()=>log.map(c=>c.p_action),
  configure:state=>{base??=structuredClone(state)},
  snapshot:()=>({...structuredClone(base),holds:live().flatMap(([,h])=>h.rows.map(row=>({...row,expires_at:new Date(h.until).toISOString()})))}),
  // A post re-reads table_holds before trusting a hold it does not own.
  query:(spec,fallback)=>spec.table==='table_holds'?{data:live().flatMap(([,h])=>h.rows.map(({id})=>({id}))),error:null}:fallback(spec),
  rpc:role=>async(name,args)=>{
   assert.equal(name,'booking_draft_v3');log.push({role,...args});
   const key=args.p_key,own=holds.get(key);
   if(args.p_action==='release'){holds.delete(key);return {data:{state:'released'},error:null}}
   if(args.p_action==='extend'){own.until=now()+180000;return {data:{seconds:180},error:null}}
   if(args.p_action==='confirm'){holds.delete(key);return {data:{state:'committed',reservation_id:'fictional'},error:null}}
   assert.equal(args.p_action,'hold');
   const taken=new Set(live().filter(([k])=>k!==key).flatMap(([,h])=>h.tables));
   const tables=args.p_tables||[base.tables.find(t=>!taken.has(t.id)).id];
   if(tables.some(t=>taken.has(t)))return {data:null,error:{code:'23P01',message:'conflict',details:'TABLE_CONFLICT'}};
   const rows=tables.map(t=>({id:'hold-'+ ++serial,table_id:t,starts_at:args.p_start,ends_at:args.p_end,held_by:'fictional-'+role,draft_role:role==='reception'?'reception':'fb_admin'}));
   holds.set(key,{tables,rows,until:now()+180000});
   return {data:{tables,holds:rows.map(r=>r.id),seconds:180},error:null};
  }};
}
(async()=>{let browser;const {server}=fixture;try{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
 const open=(e,role,options={})=>fixture.open(browser,origin,options.width||1440,role,{configure:e.configure,snapshot:e.snapshot,query:e.query,rpc:e.rpc(role),rpcNames:['booking_draft_v3'],time:TIME,...options});
 const guarded=(page,role)=>page.waitForFunction(role=>window.RestoAddClient&&(role==='reception'?window.RestoAddClient.guard===null:window.RestoAddClient.guard?.valid===true&&window.RestoAddClient.reason==='legacy'||window.RestoScreens.current()!=='reservationForm'&&window.RestoAddClient.guard?.valid===true),role);
 const post=async(e,role,options={})=>{const v=await open(e,role,{search:LEGACY,...options});await guarded(v.page,role);return v};
 /** L'ancien formulaire est bien celui qui sert, sous la garde du compte pour le Responsable. */
 const legacyShown=async(page,role)=>{await guarded(page,role);assert.equal(await page.locator('#bookingForm').isVisible(),true,'Legacy form shown '+role);assert.equal(await page.locator('.rmac').count(),0)};
 const show=(page,screen)=>page.evaluate(id=>window.RestoScreens.show(id),screen);
 const settle=async(page,ms=1500)=>{await page.clock.runFor(ms);await page.waitForTimeout(150)};
 const push=async page=>{await page.evaluate(()=>window.dispatchEvent(new Event('rm:push')));await settle(page,300)};
 const change=(page,values)=>page.evaluate(values=>{for(const [id,value] of values){const field=document.getElementById(id);field.value=value;field.dispatchEvent(new Event('change',{bubbles:true}))}},values);
 const until=async(page,test,label)=>{for(let i=0;i<40;i++){if(await test())return;await settle(page,300)}assert.fail(label)};
 const panel=page=>page.locator('#bookingDraft').evaluate(e=>e.hidden?null:e.innerText);

 const scenarios=[];
 for(const role of ['fb_admin','reception'])for(const width of [390,1440])scenarios.push(async()=>{
  const e=engine(),v=await post(e,role,{width}),{page}=v;
  await show(page,'reservationForm');await settle(page,10000);await push(page);await settle(page,60000);await push(page);
  await legacyShown(page,role);assert.equal(await page.locator('#bookingType').inputValue(),'hotel');assert.equal(await page.locator('#bookingHotelRoomField').isVisible(),true,'The reset still updates the form');
  assert.deepEqual(e.log,[],'Opening an empty form: no hold');assert.equal(await panel(page),null);
  assert.deepEqual(fixture.getCalls(),[],'Opening an empty form: no other write');
  await show(page,'tables');await settle(page);await show(page,'reservationForm');await settle(page,5000);await show(page,'tables');await settle(page);
  assert.deepEqual(e.log,[],'Leaving and reopening: nothing to release');
  assert.deepEqual(v.errors,[]);await v.context.close();pass('Empty form holds nothing '+role+' '+width);
 });

 for(const role of ['fb_admin','reception'])scenarios.push(async()=>{
  const e=engine(),v=await post(e,role),{page}=v;
  await show(page,'reservationForm');await settle(page);
  await legacyShown(page,role);
  await page.locator('input[name="bookingTypeVisual"][value="exterieur"]').evaluate(input=>(input.closest('label')||input).scrollIntoView({block:'center'}));
  await page.locator('label:has(input[name="bookingTypeVisual"][value="exterieur"])').click();
  await until(page,()=>e.live().length===1,'A person choosing the guest type starts the booking');
  await change(page,[['bookingGuests','3']]);
  await until(page,()=>e.log.filter(c=>c.p_action==='hold').at(-1).p_guests===3,'Changed covers are held');
  assert.deepEqual(e.actions(),['hold','release','hold'],'The previous choice is released first');assert.equal(e.live().length,1);
  assert.match(await panel(page),/Maintien pour vous/);
  // Clearing the type by script during an entry keeps following the entry, and never stacks holds.
  await change(page,[['bookingType','hotel']]);await settle(page);assert.equal(e.live().length,1);
  const key=e.live()[0][0];await page.locator('#draftExtend').click();
  await until(page,()=>e.actions().at(-1)==='extend','Extension');assert.equal(e.log.at(-1).p_key,key);
  e.advance(181000);await page.clock.runFor(181000);await until(page,async()=>/a expiré/.test(await panel(page)),'Expiry is announced');
  assert.equal(e.actions().at(-1),'extend','Expiry never re-holds by itself');
  await page.locator('#draftExtend').click();await until(page,()=>e.actions().at(-1)==='hold','Explicit re-check');
  await page.locator('#draftAbandon').click();await until(page,()=>e.actions().at(-1)==='release','Abandon releases');
  const count=e.log.length;await settle(page,10000);await push(page);assert.equal(e.log.length,count);assert.equal(e.live().length,0);
  await change(page,[['bookingGuests','2']]);await until(page,()=>e.live().length===1,'New choice');
  await show(page,'tables');await until(page,()=>e.live().length===0,'Leaving releases');
  assert.deepEqual(v.errors,[]);await v.context.close();pass('Real choice keeps hold, extension, expiry, abandon and release '+role);
 });

 for(const role of ['fb_admin','reception'])scenarios.push(async()=>{
  // Same sequence as the "Ajouter un client" bridge: scripted type, then one scripted slot event.
  const e=engine(),v=await post(e,role),{page}=v;await show(page,'reservationForm');await settle(page);
  await page.evaluate(()=>{const set=(id,value)=>{const f=document.getElementById(id);f.value=value;return f},fire=f=>f.dispatchEvent(new Event('change',{bubbles:true}));
   fire(set('bookingType','exterieur'));set('bookingDate','2032-11-08');set('bookingTime','19:30');fire(set('bookingGuests','4'))});
  await until(page,()=>e.live().length===1,'Scripted slot choice is held');await settle(page);
  assert.deepEqual(e.actions(),['hold']);assert.equal(e.log[0].p_guests,4);assert.equal(e.log[0].p_start,'2032-11-08T18:30:00.000Z');
  // A completed booking resets the form: the next empty form holds nothing.
  await page.locator('#bookingClient').fill('Client fictif');await settle(page);
  await page.locator('#bookingForm').evaluate(form=>form.requestSubmit());
  await until(page,()=>e.actions().includes('confirm'),'Confirmation');
  await settle(page,10000);await push(page);
  assert.equal(e.actions().at(-1),'confirm','The reset after saving holds nothing');assert.equal(e.live().length,0);
  assert.deepEqual(v.errors,[]);await v.context.close();pass('Scripted slot choice held once, reset after saving holds nothing '+role);
 });

 for(const role of ['fb_admin','reception'])scenarios.push(async()=>{
  // Form already displayed when shared hours arrive: the default time moves from lunch to dinner.
  const e=engine();
  const v=await post(e,role,{configure:state=>{state.hours.lunch_enabled=false;for(const day of Object.values(state.hours.weekly_schedule))day.lunch.enabled=false;e.configure(state)}}),{page}=v;
  await page.addInitScript(()=>{window.__times=[];document.addEventListener('change',event=>{if(event.target.id==='bookingTime')window.__times.push([event.isTrusted,event.target.value])},true)});
  await page.goto(origin+'/v3-connected.html'+LEGACY+'#reservationForm');await page.reload();
  await page.waitForFunction(()=>window.RestoSupabaseReady===true);await settle(page,5000);await push(page);
  assert.equal(await page.evaluate(()=>window.RestoScreens.current()),'reservationForm');
  assert.deepEqual(await page.evaluate(()=>window.__times),[[false,'19:00']],'The scenario really corrects the default time');
  assert.deepEqual(e.log,[],'Automatic time correction holds nothing');
  await change(page,[['bookingTime','19:30']]);await until(page,()=>e.live().length===1,'A later choice is held');
  assert.deepEqual(v.errors,[]);await v.context.close();pass('First synchronization corrects the time without a hold '+role);
 });

 scenarios.push(async()=>{
  const e=engine(),a=await post(e,'fb_admin'),b=await post(e,'fb_admin'),r=await post(e,'reception');const posts=[a,b,r];
  for(const {page} of posts){await show(page,'reservationForm');await settle(page,5000)}
  assert.deepEqual(e.log,[],'Three empty forms occupy no table');
  const free=page=>page.evaluate(()=>{const s=Date.parse('2032-11-08T18:30:00Z');return window.RestoBookingDraft.occupied([5],s,s+3600000).length===0});
  await push(b.page);assert.equal(await free(b.page),true);
  const pick=page=>page.evaluate(()=>{const fire=(id,value)=>{const f=document.getElementById(id);f.value=value;f.dispatchEvent(new Event('change',{bubbles:true}))};fire('bookingTime','19:30');const t=document.getElementById('bookingTable');fire('bookingTable','5');return t.value});
  assert.equal(await pick(a.page),'5');await until(a.page,()=>e.live().length===1,'Post A holds its table');
  assert.deepEqual(e.live()[0][1].tables,[table(5)]);
  await push(b.page);await until(b.page,async()=>!await free(b.page),'Post B sees the voluntary hold');
  await change(r.page,[['bookingTime','19:30']]);await until(r.page,()=>e.live().length===2,'Reception receives another table');
  assert.notDeepEqual(e.live()[1][1].tables,[table(5)]);
  await show(a.page,'tables');await until(a.page,()=>e.live().length===1,'Post A releases');
  await push(b.page);await until(b.page,()=>free(b.page),'The table is free again for post B');
  await show(r.page,'tables');await until(r.page,()=>e.live().length===0,'Reception releases');
  // Same table, same moment: exactly one post obtains it.
  await show(a.page,'reservationForm');await settle(a.page);await push(a.page);await until(a.page,()=>free(a.page),'Post A sees the table free');const from=e.log.length;
  assert.deepEqual(await Promise.all([pick(a.page),pick(b.page)]),['5','5']);
  await Promise.all([a,b].map(({page})=>settle(page,1000)));
  await until(b.page,()=>e.log.slice(from).filter(c=>c.p_action==='hold').length>=2,'Both posts ask');
  assert.equal(e.live().filter(([,h])=>h.tables.includes(table(5))).length,1,'A single post owns the table');
  for(const v of posts){assert.deepEqual(v.errors,[]);await v.context.close()}
  pass('Several posts: empty forms invisible, voluntary holds shared, one winner');
 });
 // Compte illisible ou différent : l'ancien formulaire n'envoie aucune confirmation. Protection voulue, pas une panne.
 for(const [label,sessionUserId] of [['session illisible',null],['autre compte','someone-else']])scenarios.push(async()=>{
  const e=engine(),v=await post(e,'fb_admin',{sessionUserId}),{page}=v;await show(page,'reservationForm');await settle(page);
  await page.evaluate(()=>{const set=(id,value)=>{const f=document.getElementById(id);f.value=value;return f},fire=f=>f.dispatchEvent(new Event('change',{bubbles:true}));
   fire(set('bookingType','exterieur'));set('bookingDate','2032-11-08');set('bookingTime','19:30');fire(set('bookingGuests','2'));document.getElementById('bookingClient').value='Client fictif'});
  await settle(page,3000);await page.locator('#bookingForm').evaluate(form=>form.requestSubmit());await settle(page,3000);
  assert.deepEqual(e.log,[],label+' : aucun maintien ni confirmation envoyés');assert.equal(await page.evaluate(()=>window.RestoAddClient.guard.valid),false,label);
  assert.equal(await page.locator('#bookingSuccessDialog').count(),0);assert.deepEqual(v.errors,[]);await v.context.close();pass('Account guard refuses the legacy form: '+label);
 });
 // Page telle que livrée : le vrai nouvel écran, monté par la page elle-même.
 for(const width of [390,1440])scenarios.push(async()=>{
  const e=engine(),v=await open(e,'fb_admin',{width,configure:state=>{state.hours.restaurant_id='fictional-venue';for(const rows of [state.rooms,state.tables])for(const row of rows)row.restaurant_id='fictional-venue';e.configure(state)}}),{page}=v;
  await show(page,'reservationForm');await until(page,()=>page.evaluate(()=>window.RestoAddClient?.mounted===true),'New screen mounted');
  assert.equal(await page.locator('#bookingForm').isVisible(),false);assert.equal(await page.evaluate(()=>window.RestoAddClient.guard.valid),true);
  await settle(page,10000);await push(page);await settle(page,60000);await push(page);
  assert.deepEqual(e.log,[],'New screen, opening holds nothing');
  await show(page,'tables');await settle(page);await show(page,'reservationForm');await until(page,()=>page.evaluate(()=>window.RestoAddClient.mounted),'Mounted again');await settle(page,3000);
  assert.deepEqual(e.log,[],'New screen, reopening holds nothing');
  await page.locator('.rmac input[name="room"]').fill('204');await settle(page,2000);
  await page.locator('.rmac-slot[data-value="19:30"]').click();await until(page,()=>e.live().length===1,'New screen, a real slot is held');
  // Saisie commencée : quitter demande d'abord l'accord.
  assert.equal(await page.evaluate(()=>window.RestoScreens.hasUnsavedChanges()),true);
  const refuseLeaving=async run=>{await page.evaluate(run);const box=page.getByRole('alertdialog').filter({hasText:'non enregistrées'});await box.waitFor();await box.getByRole('button',{name:'Annuler',exact:true}).click();await settle(page,1000);assert.equal(await page.evaluate(()=>window.RestoScreens.current()),'reservationForm')};
  await refuseLeaving(()=>{void window.RestoScreens.request('tables')});
  assert.equal(await page.locator('.rmac input[name="room"]').inputValue(),'204');assert.equal(e.live().length,1,'Refusing to leave keeps the hold');
  // Didacticiel : l'ancien formulaire reprend avec la saisie ; rien n'est confirmé, aucun maintien orphelin.
  await refuseLeaving(()=>{void window.RestoTutorial.startCourse('home')});await until(page,()=>page.evaluate(()=>window.RestoAddClient.reason==='guide'),'Guide falls back');
  const kept=()=>page.evaluate(()=>[document.getElementById('bookingHotelRoom').value,document.getElementById('bookingTime').value,document.getElementById('bookingForm').getClientRects().length>0]);
  assert.deepEqual(await kept(),['204','19:30',true]);assert.ok(e.live().length<=1);assert.ok(!e.actions().includes('confirm'));
  await page.keyboard.press('Escape');await settle(page,1000);assert.deepEqual(await kept(),['204','19:30',true],'Closing the guide keeps the entry');
  assert.equal(await page.evaluate(()=>window.RestoTutorial.isReading()),false);assert.equal(await page.locator('#bookingForm').evaluate(form=>form.inert),false);assert.equal(await page.evaluate(()=>window.RestoAddClient.guard.valid),true);
  await page.locator('#bookingForm').evaluate(form=>form.requestSubmit());await until(page,()=>e.actions().includes('confirm'),'The kept entry can still be saved');await settle(page,5000);
  assert.equal(e.actions().filter(a=>a==='confirm').length,1);assert.equal(e.log.find(c=>c.p_action==='confirm').p_room,'204');assert.equal(e.live().length,0);
  // Retour à un écran neuf : le nouvel écran revient, vide et sans maintien.
  const count=e.log.length;await show(page,'tables');await settle(page);await show(page,'reservationForm');await until(page,()=>page.evaluate(()=>window.RestoAddClient.mounted),'New screen after the guide');await settle(page,5000);
  assert.equal(await page.locator('.rmac input[name="room"]').inputValue(),'');assert.equal(e.log.length,count,'Back to an empty screen: nothing held');
  assert.deepEqual(v.errors,[]);await v.context.close();pass('New screen shipped ON: empty holds nothing, choice held, guide keeps the entry, one confirmation '+width);
 });
 // Independent posts and engines: three scenarios at a time keep the suite short.
 await Promise.all(Array.from({length:3},async()=>{while(scenarios.length)await scenarios.shift()()}));
 assert.equal(results.length,15);
 console.log(JSON.stringify({passed:results.length,failed:0,backend:'in-memory fictitious engine'}));
}finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}})().catch(e=>{console.error(e);process.exitCode=1});
// Synchronisation pendant la confirmation, dans la même commande : package.json et workflows réservés.
process.on('exit',code=>{if(!code)process.exitCode=require('node:child_process').spawnSync(process.execPath,[...process.execArgv,require('node:path').join(__dirname,'lf-booking-confirm-race.cjs')],{stdio:'inherit'}).status??1;});
