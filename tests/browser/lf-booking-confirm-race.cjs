'use strict';
// Formulaire réel : la synchronisation arrive pendant la confirmation. Serveur fictif en mémoire, ordre des réponses imposé.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const fixture=require('./rm013a-management.cjs');
const TIME='2032-11-08T10:00:00Z',VENUE='fictional-venue';
// Page livrée avec « Ajouter un client » activé : ancien formulaire demandé explicitement (sa garde reste active),
// puis le nouvel écran, tel que la page l'affiche au Responsable.
const LEGACY='?ajout=historique';
function backend(){
 let base=null,serial=0;const operations=new Map(),log=[],gates={};
 const gate=name=>new Promise(resolve=>{(gates[name]??=[]).push(resolve)});
 const hours=()=>new Date(Date.parse(TIME)+170000).toISOString();
 return {log,count:action=>log.filter(a=>a===action).length,bookings:()=>base.reservations.length,held:()=>[...operations.values()].filter(o=>o.state==='pending').length,
  waiting:name=>gates[name]?.length||0,open(name){const list=gates[name]||[];gates[name]=[];for(const resolve of list)resolve()},
  configure:state=>{if(!base){base=structuredClone(state);base.hours.restaurant_id=VENUE;for(const rows of [base.rooms,base.tables])for(const row of rows)row.restaurant_id=VENUE}},
  snapshot:()=>({...structuredClone(base),revision:String(10+serial),holds:[...operations.values()].filter(o=>o.state==='pending').flatMap(o=>o.rows)}),
  query:(spec,fallback)=>spec.table==='table_holds'?{data:[...operations.values()].filter(o=>o.state==='pending').flatMap(o=>o.rows.map(({id})=>({id}))),error:null}:fallback(spec),
  slow:{},
  async rpc(name,args){
   const action=name==='booking_draft_status_v1'?'status':args.p_action,key=args.p_key,o=operations.get(key);log.push(action);
   if(action==='hold'){
    const tables=args.p_tables||[base.tables[0].id],rows=tables.map(t=>({id:'hold-'+ ++serial,table_id:t,starts_at:args.p_start,ends_at:args.p_end,held_by:'fictional-user',draft_role:'fb_admin',expires_at:hours()}));
    operations.set(key,{state:'pending',tables,rows,args});return {data:{tables,holds:rows.map(r=>r.id),seconds:180},error:null};
   }
   if(this.slow[action]==='before')await gate(action);
   let result;
   if(action==='confirm'){
    if(o?.state==='pending'){o.state='committed';const id='00000000-0000-4000-8000-0000000009'+String(++serial).padStart(2,'0');
     base.reservations.push({id,restaurant_id:VENUE,guest_name:args.p_name,hotel_room:args.p_room,party_size:o.args.p_guests,starts_at:o.args.p_start,ends_at:o.args.p_end,status:'reserved',notes:args.p_notes,edit_version:id});
     for(const t of o.tables)base.assignments.push({restaurant_id:VENUE,reservation_id:id,table_id:t});}
    result=o?.state==='committed'?{data:{state:'committed'},error:null}:{data:null,error:{code:'RM001',message:'expired'}};
   }else if(action==='release'){if(o&&o.state!=='committed')o.state='expired';result={data:{state:o?.state==='committed'?'committed':'released'},error:null}}
   else result={data:{state:o?.state||'missing'},error:null};
   if(this.slow[action]==='after')await gate(action);
   if(this.lost===action){this.lost=null;return {data:null,error:{message:'Failed to fetch'}}}
   return result;
  }};
}
(async()=>{let browser,passed=0;const {server}=fixture;try{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
 // Chaque scénario : rôle, largeur, ce qui est ralenti, et l'ordre dans lequel les réponses reviennent.
 const cases=[
  {name:'réponse puis état',slow:{confirm:'after',status:'after'},order:['confirm','status']},
  {name:'état puis réponse',slow:{confirm:'after',status:'after'},order:['status','confirm']},
  {name:'confirmation pas encore traitée',slow:{confirm:'before',status:'after'},order:['status','confirm']},
  {name:'réponse perdue',slow:{confirm:'after',status:'after'},order:['confirm','status'],lost:'confirm'}
 ];
 const jobs=[['fb_admin',false],['reception',false],['fb_admin',true]].flatMap(([role,fresh])=>cases.map((scenario,i)=>async()=>{
  const b=backend(),v=await fixture.open(browser,origin,i%2?390:1440,role,{configure:b.configure,snapshot:b.snapshot,query:b.query,rpc:(name,args)=>b.rpc(name,args),rpcNames:['booking_draft_v3','booking_draft_status_v1'],time:TIME,search:fresh?'':LEGACY}),{page}=v,label=role+(fresh?' · nouvel écran · ':' · ')+scenario.name;
  const settle=async(ms=300)=>{await page.clock.runFor(ms);await page.waitForTimeout(60)};
  const until=async(test,what)=>{for(let n=0;n<60;n++){if(await test())return;await settle()}assert.fail(label+' : '+what)};
  const push=()=>page.evaluate(()=>window.dispatchEvent(new Event('rm:push')));
  await page.evaluate(()=>window.RestoScreens.show('reservationForm'));await settle();
  await until(()=>page.evaluate(([role,fresh])=>Boolean(window.RestoAddClient)&&(role==='reception'?window.RestoAddClient.guard===null:window.RestoAddClient.guard?.valid===true)&&window.RestoAddClient.mounted===fresh,[role,fresh]),'garde de compte et bon écran');
  assert.equal(await page.locator('#bookingForm').isVisible(),!fresh,label);
  if(fresh){await page.locator('.rmac input[name="room"]').fill('204');await settle(1500);await page.locator('.rmac-slot[data-value="19:30"]').click()}
  else{await page.evaluate(()=>{const set=(id,value)=>{const f=document.getElementById(id);f.value=value;return f},fire=f=>f.dispatchEvent(new Event('change',{bubbles:true}));
   fire(set('bookingType','exterieur'));set('bookingTime','19:30');fire(set('bookingGuests','2'))});
  await page.locator('#bookingClient').fill('Client fictif')}
  await until(()=>b.held()===1,'maintien');await settle(1000);
  Object.assign(b.slow,scenario.slow);b.lost=scenario.lost;
  const success=page.locator(fresh?'.rmac-alert:has-text("Réservation enregistrée")':'#bookingSuccessDialog');
  await (fresh?page.locator('.rmac-submit').click():page.locator('#bookingForm').evaluate(form=>form.requestSubmit()));await until(()=>b.waiting('confirm')===1,'confirmation envoyée');
  await push();await until(()=>b.waiting('status')===1,'synchronisation avant la réponse');
  await push();await settle();assert.equal(b.count('status'),1,label);
  assert.equal(await success.count(),0,label+' : aucun succès sans preuve');
  for(const step of scenario.order){b.open(step);await settle();if(step==='status'&&scenario.slow.confirm==='before'){assert.equal(b.held(),1,label+' : table toujours maintenue');assert.equal(await success.count(),0)}}
  b.slow={};b.open('confirm');b.open('status');
  await until(async()=>await success.count()===1,'bonne confirmation');await push();await settle(2000);
  assert.equal(b.bookings(),1,label+' : un seul enregistrement');assert.equal(b.count('confirm'),1,label);assert.equal(b.count('release'),0,label+' : jamais libérée');
  assert.deepEqual(await page.evaluate(()=>({recovery:window.RestoBookingDraft.recoveryState(),kept:[sessionStorage,localStorage].flatMap(store=>Object.keys(store)).filter(key=>key.startsWith('restomanager_pending_booking_v1')),panel:document.getElementById('bookingDraft').hidden,submit:document.querySelector('#bookingForm [type=submit]').disabled})),{recovery:null,kept:[],panel:true,submit:false},label);
  assert.deepEqual(v.errors,[],label);await v.context.close();passed++;console.log('PASS confirmation pendant une synchronisation : '+label);
 }));
 await Promise.all(Array.from({length:3},async()=>{while(jobs.length)await jobs.shift()()}));
 console.log(JSON.stringify({passed,failed:0,backend:'in-memory fictitious engine'}));assert.equal(passed,12);
}finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}})().catch(error=>{console.error(error);process.exitCode=1});
