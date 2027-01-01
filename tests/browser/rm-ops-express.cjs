'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),path=require('node:path');
const {chromium}=require('playwright');
const ops05=require('../fixtures/rm-ops-05.cjs');
const root=path.resolve(__dirname,'../..');
const out=process.env.BROWSER_ARTIFACTS||path.join(root,'test-results/rm-ops-express');
const iso='2032-11-08',time=new Date(iso+'T18:44:00Z');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const tenantA='fixture-ops-a',tenantB='fixture-ops-b';
let refreshed=false,revision=0,rushFixture,rushVersion=0,rushTableMoved=false;
let releaseStatus='seated',releaseVersion=id(4215),releaseOwner=null,releaseWrites=0,releaseAttempts=0;
const connectedService={revision:100,bookings:new Map(),calls:[]};
let ops05State,ops05Calls=[];
function makeSnapshot(tenant,change){
 if(['ops05','ops051'].includes(change)){
  const snapshot=ops05.connectedSnapshot(ops05State,tenant,++revision);
  if(change==='ops051')snapshot.capabilities.express_operations=1;
  if(ops05State.dinnerEnd)snapshot.hours.dinner_end=ops05State.dinnerEnd;
  return snapshot;
 }
 const offset=tenant===tenantB?1000:0;
 const owned=row=>({...row,restaurant_id:tenant});
 const makeRow=(room,name,when)=>owned({id:id(offset+room),guest_name:name,hotel_room:String(room),party_size:2,
  starts_at:iso+'T'+when+':00Z',ends_at:iso+'T20:48:00Z',status:'reserved',notes:'',edit_version:id(offset+room+4000)});
 const salonActive=change!=='closed',onlyMain=change==='single';
 const rooms=[owned({id:id(offset+1),name:'Salle principale',active:true})];
 if(!onlyMain)rooms.push(
  owned({id:id(offset+2),name:'Salon',active:salonActive}),
  owned({id:id(offset+3),name:'Prestige',active:true}),
  owned({id:id(offset+5),name:'Salle fermée',active:false}));
 const table=(number,room,active=true)=>owned({id:id(offset+number+100),label:`Table ${number}`,seats:2,active,room_id:id(offset+room)});
 const tables=[table(4,1),table(21,1)];
 if(!onlyMain)tables.push(table(16,2),table(19,2,false),table(99,5));
 if(change==='mixed')tables.push({...table(102,1),restaurant_id:tenantA});
 const reservations=tenant===tenantB?[makeRow(214,'Leroy DEV fictif','18:51'),makeRow(215,'Bernard DEV fictif','18:33')]
  :[makeRow(214,refreshed?'Dupont après synchronisation':'Dupont DEV fictif','18:48'),makeRow(215,'Martin DEV fictif','18:49')];
 if(change==='renumbered')tables.find(row=>row.id===id(offset+104)).label='Table 44';
 if(change==='arrival-categories')reservations.push(
  {...makeRow(310,'Retard fictif','18:12')},
  {...makeRow(311,'Arrivé fictif','18:42'),status:'arrived'},
  {...makeRow(312,'Service plus tard','20:10')},
  {...makeRow(313,'Bientôt imminent','19:00')},
  {...makeRow(314,'Installé fictif','18:30'),status:'seated',seated_at:iso+'T18:38:00Z'});
 if(tenant===tenantB)Object.assign(reservations[1],{status:'seated',seated_at:iso+'T18:33:00Z'});
 if(change==='empty')reservations.length=0;
 if(change==='lf440-future'){
  Object.assign(reservations[0],{status:'confirmed',starts_at:iso+'T18:00:00Z',ends_at:iso+'T19:30:00Z',guest_mentions:{v:1,vip:false,regular:true,occasion:null},guest_mentions_revision:1});
  Object.assign(reservations[1],{status:'confirmed',starts_at:iso+'T18:30:00Z',ends_at:iso+'T20:00:00Z',guest_mentions:{v:1,vip:true,regular:false,occasion:null},guest_mentions_revision:1});
 }
 const snapshot={revision:String(++revision),syncSequence:revision,capabilities:{reservation_edits:4,booking_recovery:1,snapshot:1},
  hours:owned({lunch_enabled:true,lunch_start:'12:00:00',lunch_end:'14:00:00',dinner_enabled:true,dinner_start:'19:00:00',dinner_end:'23:00:00',duration:90,arrival_limit_percent:tenant===tenantB?40:70}),
  rooms,tables,reservations,assignments:reservations.map(row=>owned({reservation_id:row.id,table_id:id(offset+100+(row.hotel_room==='215'?4:21))})),
  holds:[],serviceClosures:[],fusionLinks:[]};
 if(change==='lf440-future'){
  snapshot.capabilities.express_service=1;
  snapshot.revisableReservations=[reservations[1].id];
 }
 if(change==='quick-release'||change==='quick-release-midnight'||change==='departure'){
  if(change.startsWith('quick-release'))snapshot.capabilities.quick_release=1;
  Object.assign(reservations[1],{status:releaseStatus,edit_version:releaseVersion,seated_at:iso+'T17:05:00Z',ends_at:iso+'T20:19:00Z'});
  if(change==='quick-release-midnight')Object.assign(reservations[1],{starts_at:iso+'T20:30:00Z',seated_at:iso+'T20:30:00Z',ends_at:iso+'T22:00:00Z'});
 }
 if(change?.startsWith('rm05-capacity')){
  Object.assign(snapshot.capabilities,{express_service:1,express_service_v2:1,express_installed:1,express_operations:1});
  const booking=snapshot.reservations[0],placed=connectedService.bookings.get(booking.id);
  Object.assign(booking,{party_size:4,status:placed?'seated':'confirmed',
   confirmed_at:iso+'T13:00:00Z',seated_at:placed?iso+'T18:44:00Z':null});
  if(change==='rm05-capacity-midnight'){
   snapshot.hours.dinner_end='23:55';
   booking.starts_at=iso+'T22:45:00Z';booking.ends_at='2032-11-09T00:15:00Z';
  }
  snapshot.capacityFirstInstall=true;
  snapshot.revisableReservations=placed?[]:[booking.id];
  snapshot.revision=String(connectedService.revision);
  snapshot.tables.find(t=>t.id===id(121)).seats=4;
  snapshot.tables.push(table(5,1),table(6,1));
  snapshot.fusionLinks=[owned({table_a:id(105),table_b:id(106)})];
  if(placed)snapshot.assignments=[
   ...snapshot.assignments.filter(a=>a.reservation_id!==booking.id),
   ...placed.tables.map(table_id=>owned({reservation_id:booking.id,table_id}))
  ];
 }
 if(['express-live','express-v2','express-v2-chain','renumbered'].includes(change)){
  snapshot.capabilities.express_service=1;snapshot.revision=String(connectedService.revision);
  if(change==='express-v2'){
   snapshot.capabilities.express_service_v2=1;
   snapshot.tables.push(table(5,1),table(6,1));
   snapshot.fusionLinks=[owned({table_a:id(105),table_b:id(106)})];
   snapshot.reservations[1].party_size=3;
   snapshot.assignments.push(owned({reservation_id:id(215),table_id:id(105)}));
   snapshot.fusionLinks.push(owned({table_a:id(104),table_b:id(105)}));
  }
  if(change==='express-v2-chain'){
   snapshot.capabilities.express_service_v2=1;
   snapshot.tables.find(t=>t.id===id(104)).seats=4;
   snapshot.tables.push({...table(5,1),seats:6},{...table(6,1),seats:8});
   snapshot.reservations[1].party_size=4;
   snapshot.reservations.push({...makeRow(216,'Client fictif en chaîne','18:49'),party_size:6});
   snapshot.assignments.push(owned({reservation_id:id(216),table_id:id(105)}));
  }
  for(const [reservationId,placed] of connectedService.bookings){
   let row=snapshot.reservations.find(item=>item.id===reservationId);
   if(!row){
    row=makeRow(Number(placed.room)||237,'Passage fictif','18:44');row.id=reservationId;row.walkin_type=placed.type;
    snapshot.reservations.push(row);
   }
   row.status=placed.status;row.edit_version=id(7000+connectedService.revision);
   if(row.status==='seated')row.seated_at=iso+'T18:44:00Z';
   snapshot.assignments=snapshot.assignments.filter(item=>item.reservation_id!==reservationId);
   snapshot.assignments.push(...(placed.tables??[placed.table]).map(table_id=>owned({reservation_id:reservationId,table_id})));
  }
 }
 if(change?.startsWith('b3-rush-')){
  const open=Number(change.split('-').at(-1)),slots=open===45?15:30,activeCount=80*open/100;
  const stations=Array.from({length:80},(_,i)=>({...table(101+i,1+i%3,i<activeCount),seats:4}));
  const rows=Array.from({length:50},(_,i)=>{
   const start=Number(time)+(i<slots?i%12:115+i%25)*60000;
   return {...makeRow(300+i,'Client fictif du service','18:44'),party_size:4,
    starts_at:new Date(start).toISOString(),ends_at:new Date(start+5400000).toISOString()};
  });
  return {...snapshot,revision:'310',capabilities:{...snapshot.capabilities,express_service:1,express_service_v2:1},
   tables:stations,reservations:rows,assignments:rows.map((r,i)=>owned({reservation_id:r.id,table_id:stations[i%activeCount].id}))};
 }
 if(change!=='rush')return snapshot;
 const roomIds=new Map(rushFixture.rooms.map((room,index)=>[room.id,id(index+1)]));
 const reservationId=row=>id(Number(row.id)+2000);
 return {...snapshot,capabilities:{...snapshot.capabilities,placement:4},
  rooms:rushFixture.rooms.map(room=>owned({id:roomIds.get(room.id),name:room.id==='verriere'?'Prestige':room.name,active:true})),
  tables:rushFixture.tables.map(table=>owned({id:id(table.number+100),label:`Table ${table.number}`,seats:table.capacity,active:true,
   room_id:roomIds.get(rushTableMoved&&table.number===16?'main':table.roomId)})),
  reservations:rushFixture.reservations.map(row=>{
   const start=Date.parse(`${row.date}T${row.time}:00+01:00`);
   return owned({id:reservationId(row),guest_name:row.client,hotel_room:row.hotelRoom,status:row.status,
    party_size:row.id==='215'&&rushVersion?1:row.guests,notes:'',seated_at:row.seatedAt,
    starts_at:new Date(start).toISOString(),ends_at:new Date(start+row.duration*60000).toISOString(),
    edit_version:id(Number(row.id)+3000+(row.id==='215'?rushVersion:0))});
  }),
  assignments:rushFixture.reservations.flatMap(row=>row.tables.map(n=>owned({reservation_id:reservationId(row),table_id:id(n+100)})))};
}

const bridge=`
export async function requireStaff(){return {user:{id:window.__opsTenant+'-user'},profile:{role:window.__opsRole,active:true,display_name:'Équipe fictive',restaurant_id:window.__opsTenant}}}
export async function loadSharedService(){return window.__opsSnapshot(window.__opsSnapshotTenant||window.__opsTenant,window.__opsChange)}
export async function subscribeSharedService(onSnapshot,onError,onConnection){const apply=async()=>onSnapshot(await loadSharedService());const reconnect=()=>{onConnection(true);return apply()};window.addEventListener('fixture:push',apply);window.addEventListener('online',reconnect);await reconnect();return ()=>{}}
function query(){const q={then:(yes,no)=>Promise.resolve({data:[],error:null}).then(yes,no)};for(const name of ['select','eq','order','limit','range','in','is','single','maybeSingle','gte','lte'])q[name]=()=>q;return q}
export const supabase={from:query,rpc:async(name,args)=>{if(name==='reception_reservations_v1')return {data:null,error:{code:'PGRST202'}};if(name==='booking_draft_v3'){if(window.__trackPassage)await window.__opsWrite(name+':'+args.p_action);return {data:{tables:[],holds:[],seconds:180},error:null};}if(name==='quick_release_v1'&&window.__opsChange?.startsWith('quick-release'))return window.__opsRelease(args);if(window.__opsChange==='express-live'&&['express_seat_v1','express_walkin_v1'].includes(name))return window.__opsPlacement(name,args);if(['express-v2','express-v2-chain'].includes(window.__opsChange)&&['express_seat_v2','express_walkin_v2'].includes(name))return window.__opsPlacement(name,args);if(window.__opsChange?.startsWith('rm05-capacity')&&name==='rm_release05_install_v1')return window.__opsPlacement(name,args);if(window.__opsChange==='ops051'&&name==='express_placement_v3')return window.__opsOperational(args);if(window.__opsChange==='ops051'&&name==='express_named_walkin_v1')return window.__opsOperational({p_revision:args.p_revision,p_tables:args.p_tables,p_mode:'walk-in',p_changes:[],p_walkin:{guests:args.p_guests,name:args.p_name||'Passage fictif'}});await window.__opsWrite(name);throw Error('Unexpected write');},auth:{getUser:async()=>({data:{user:{id:window.__opsTenant+'-user'}}}),signOut:async()=>({error:null})},removeChannel:async()=>{},channel:()=>({on(){return this},subscribe(){return this}})};`;
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.json':'application/json'};
const server=http.createServer((req,res)=>{
 const file=decodeURIComponent(new URL(req.url,'http://localhost').pathname).slice(1);
 if(req.method!=='GET'||file.split('/').some(part=>part.startsWith('.')))return res.writeHead(404).end();
 if(file==='supabase-service-bridge.js')return res.writeHead(200,{'Content-Type':'text/javascript'}).end(bridge);
 if(file==='__axe.js')return res.writeHead(200,{'Content-Type':'text/javascript'}).end(fs.readFileSync(require.resolve('axe-core/axe.min.js')));
 fs.readFile(path.join(root,file),(error,value)=>error?res.writeHead(404).end():res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'}).end(value));
});

let origin,browser;
const writes=[],external=[],errors=[];
async function newContext(width,{site=origin,published=false,height=width<700?844:950,touch=width<1100,mobile=width<700,scale=1}={}){
 const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:scale,serviceWorkers:'block',hasTouch:touch,isMobile:mobile,timezoneId:'Europe/Paris'});
 await context.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.origin!==site||route.request().method()!=='GET'){
   external.push(url.pathname);return route.abort();
  }
  if(site===origin&&!published)return route.continue();
  const response=await route.fetch({url:origin+url.pathname+url.search});
  if(!published||url.pathname!=='/v3-connected.html')return route.fulfill({response});
  const html=(await response.text()).replace('name="restomanager-channel" content="dev"','name="restomanager-channel" content="main"');
  return route.fulfill({response,body:html});
 });
 await context.routeWebSocket('**/*',websocket=>websocket.close());
 return context;
}
async function newPage(context,role='fb_admin',tenant=tenantA,change=null,hash='',site=origin,fixedTime=time){
 const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
 await page.addInitScript(({role,tenant,change})=>{
  window.__opsRole=role;window.__opsTenant=tenant;window.__opsChange=change;
  if(change==='lf440-future')window.__trackPassage=true; // count even draft RPCs in this no-write recipe
  window.__opsCsp=[];
  addEventListener('securitypolicyviolation',event=>window.__opsCsp.push(event.violatedDirective));
 },{role,tenant,change});
 await page.exposeFunction('__opsSnapshot',makeSnapshot);await page.exposeFunction('__opsWrite',name=>writes.push(name));
 if(change?.startsWith('quick-release'))await page.exposeFunction('__opsRelease',args=>{
  releaseAttempts++;
  assert.equal(args.p_reservation_id,id(215));
  assert.deepEqual(args.p_table_ids,[id(104)]);
  const expected=args.p_undo?'released':'seated';
  if(args.p_expected_version!==releaseVersion||releaseStatus!==expected||args.p_undo&&releaseOwner!==page)
   return {data:null,error:{code:'40001',message:'Ce client n’est plus installé sur ces tables. Vérifiez le plan.'}};
  releaseStatus=args.p_undo?'seated':'released';
  releaseVersion=id(4400+ ++releaseWrites);
  releaseOwner=args.p_undo?null:page;
  return {data:releaseVersion,error:null};
 });
 if(['express-live','express-v2','express-v2-chain','rm05-capacity','rm05-capacity-midnight'].includes(change))await page.exposeFunction('__opsPlacement',async(name,args)=>{
  connectedService.calls.push([name,args]);
  if(args.p_revision!==String(connectedService.revision))return {data:null,error:{code:'40001',message:'Service modifié'}};
  if(name==='express_walkin_v2'){
   if(args.p_room==='214'&&!args.p_confirmation){
    if(connectedService.deferredConflict)await connectedService.deferredConflict();
    return {data:{status:'room_conflict',token:id(9001),reservation_id:id(214),revision:args.p_revision},error:null};
   }
   if(connectedService.loss)return {data:null,error:{message:'Failed to fetch'}};
   const reservationId=id(8902);
   connectedService.revision++;
   connectedService.bookings.set(reservationId,{status:'seated',tables:args.p_tables,type:args.p_type,room:args.p_room});
   return {data:{status:'seated',reservation_id:reservationId},error:null};
  }
  connectedService.revision++;
  if(name==='express_walkin_v1'){
   const reservationId=id(8901);
   connectedService.bookings.set(reservationId,{status:'seated',table:args.p_table,type:args.p_type,room:args.p_room});
   return {data:reservationId,error:null};
  }
  for(const move of args.p_changes??[])connectedService.bookings.set(move.id,{status:move.expected_status,table:move.to_table});
  connectedService.bookings.set(args.p_reservation_id,{status:'seated',tables:args.p_tables??[args.p_table]});
  return {data:{seated_at:iso+'T18:44:00Z'},error:null};
 });
 if(change==='ops051')await page.exposeFunction('__opsOperational',args=>{
  assert.equal(args.p_revision,String(ops05State.revision));
  ops05Calls.push(args);
  const number=uuid=>Number(uuid.slice(-12))-100;
  for(const move of args.p_changes){
   const row=ops05State.reservations.find(item=>item.id===move.id);
   assert.equal(row.status,move.expected_status);
   assert.deepEqual(row.tables,[number(move.from_table)]);
   assert.ok(move.expected_version);
   row.tables=[number(move.to_table)];
  }
  ops05State.revision++;
  if(args.p_mode==='reassign')return {data:{seated:false},error:null};
  if(args.p_mode==='walk-in'){
   const id='00000000-0000-4000-8000-000000003090',seatedAt=new Date(ops05.clock).toISOString();
   ops05State.reservations.push({id,date:ops05.date,time:'20:00',duration:90,status:'seated',seatedAt,walkIn:true,
    client:args.p_walkin.name,hotelRoom:'',guests:args.p_walkin.guests,tables:args.p_tables.map(number)});
   return {data:{status:'seated',reservation_id:id},error:null};
  }
  const row=ops05State.reservations.find(item=>item.id===args.p_target);
  row.status='seated';row.seatedAt=new Date(ops05.clock).toISOString();
  return {data:{seated_at:row.seatedAt},error:null};
 });
 // These fixtures assert an exact boundary at 20:00. Keep timers running
 // without letting page loads alter the time used by the placement engine.
 if(['ops05','ops051'].includes(change))await page.clock.setFixedTime(new Date(ops05State.clock));
 else await page.clock.install({time:fixedTime});
 await page.goto(site+'/v3-connected.html?tables=historique'+hash);
 await page.waitForFunction(()=>window.RestoSharedDataLoaded===true&&!!window.RestoPlacement);
 const welcome=page.locator('#restoTourWelcome');if(await welcome.isVisible()&&await welcome.getAttribute('inert')===null)await page.getByRole('button',{name:'Plus tard',exact:true}).click();
 return page;
}
const express=page=>page.locator('#rmExpress');
const tabs=page=>express(page).getByRole('group',{name:'Filtrer les tables par salle'});
async function enter(page){
 const account=page.locator('#mobileAccountToggle');
 const touch=await account.isVisible();
 if(touch)await account.click();
 const scope=page.locator(touch?'#mobileAccountMenu':'.sidebar');
 const launch=scope.getByRole('button',{name:'Mode Coup de feu',exact:true});
 await launch.waitFor();
 assert.ok(await launch.evaluate((button,touch)=>button.getBoundingClientRect().height>=44&&
  button.querySelector('svg.lucide-icon')&&(!touch||button.nextElementSibling.id==='mobileAccountRefresh'),touch));
 await launch.press('Enter');
 await express(page).waitFor();
 assert.ok(await page.locator('#mobileAccountMenu').isHidden());
 assert.equal(await page.evaluate(()=>document.activeElement.id),'rmExpressTitle');
}
async function simulation(page){await enter(page);await express(page).getByRole('button',{name:'Simuler un service'}).click();await express(page).getByText('Simulation · données fictives').waitFor();}
async function select(page,room){const view=express(page);await view.getByRole('searchbox').fill(room);await view.locator('[data-arrivals]').getByRole('button',{name:new RegExp(`Ch. ${room}`)}).click();}
async function option(page,number){await express(page).locator('[data-suggestions]').getByRole('button',{name:new RegExp(`^T${number} `)}).click();}
async function validateAxe(page){
 await page.addScriptTag({url:origin+'/__axe.js'});
 const violations=await page.evaluate(async()=> (await window.axe.run('#rmExpress',{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}})).violations.map(v=>[v.id,v.nodes.map(n=>n.target)]));
 assert.deepEqual(violations,[]);
}
async function validateFeedbackContrast(page){
 const feedback=express(page).locator('.rmExpressFeedback.cf-show');
 await feedback.waitFor();
 const samples=await feedback.evaluate(async element=>{
  const animation=element.getAnimations().find(item=>item.animationName==='cf-toast');
  if(!animation)throw new Error('Missing feedback animation');
  const duration=animation.effect.getComputedTiming().duration;
  animation.pause();
  try{
   const checks=[];
   for(const time of [0,20,40,duration]){
    animation.currentTime=time;
    const {passes,incomplete,violations}=await window.axe.run(element,{runOnly:['color-contrast']});
    checks.push({time,passed:passes.some(result=>result.nodes.length>0),
     details:[...violations,...incomplete].flatMap(result=>result.nodes.map(node=>node.failureSummary))});
   }
   return checks;
  }finally{
   animation.finish();
  }
 });
 for(const {time,passed,details} of samples)
  assert.ok(passed&&details.length===0,`Feedback contrast at ${time} ms: ${JSON.stringify(details)}`);
}

const floor=page=>express(page).locator('details[data-floor]');
const floorTable=(page,number)=>floor(page).locator('.rmExpressTile').filter({has:page.getByText('T'+number,{exact:true})});
const departure=page=>page.locator('.cf-dep.cf-show');
async function openFloor(page){
 await express(page).locator('.cf-pulse').waitFor();
 if(!await floor(page).evaluate(details=>details.open))await floor(page).locator('summary').click();
}
async function openDeparture(page,number){
 const tile=floorTable(page,number).and(page.locator('[data-cf-arm]'));
 await tile.waitFor();
 await tile.evaluate(node=>node.scrollIntoView({block:'center',behavior:'instant'}));
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 await tile.click();
 await departure(page).waitFor();
}
async function testArrivalCategories(){
 const context=await newContext(390),page=await newPage(context,'fb_admin',tenantA,'arrival-categories');
 await enter(page);
 const view=express(page);
 const category=key=>view.locator('[data-arrival-category="'+key+'"]');
 const cards=key=>category(key).locator('button[data-action=select]');
 const toggle=key=>category(key).locator('button[data-action=toggle-arrivals]');
 await cards('late').getByText('Retard fictif',{exact:true}).waitFor();
 await page.waitForFunction(()=>{
  const list=document.querySelector('#rmExpress [data-arrival-stack]');
  const pulse=document.querySelector('#rmExpress .cf-pulse');
  return pulse&&list.getBoundingClientRect().top<pulse.getBoundingClientRect().top;
 });
 const main=view.locator('[data-arrivals]');
 const toSeat=main.locator(':scope > button[data-arrived-record]');
 await toSeat.getByText('Arrivé · à installer',{exact:true}).waitFor();
 assert.equal(await category('arrived').count(),0);
 assert.equal(await main.locator(':scope > :first-child').getAttribute('data-arrived-record'),'');
 assert.equal(await toSeat.count(),1);
 assert.ok(await toSeat.first().evaluate(node=>node.getBoundingClientRect().height>=44));
 assert.equal(await toggle('upcoming').getAttribute('aria-expanded'),'false');
 assert.equal(await toggle('upcoming').locator('.rmExpressArrivalCount').textContent(),'2');
 await toggle('upcoming').click();
 assert.deepEqual(await cards('upcoming').locator('strong').allTextContents(),['Ch. 313 · Bientôt imminent','Ch. 312 · Service plus tard']);
 assert.ok(await toggle('upcoming').evaluate(node=>node===document.activeElement));
 await page.clock.runFor(60000);
 await cards('imminent').getByText('Bientôt imminent',{exact:true}).waitFor();
 assert.equal(await toggle('upcoming').locator('.rmExpressArrivalCount').textContent(),'1');
 await page.evaluate(id=>{
  window.RestoSharedReservations=window.RestoSharedReservations.map(row=>row.id===id?{...row,status:'arrived'}:row);
  window.dispatchEvent(new Event('restomanager:supabase-snapshot'));
 },id(313));
 await toSeat.getByText('Bientôt imminent',{exact:true}).waitFor();
 assert.equal(await toSeat.count(),2);
 assert.equal(await cards('imminent').getByText('Bientôt imminent',{exact:true}).count(),0);
 assert.equal(await category('arrived').count(),0);
 await toggle('seated').click();
 await cards('seated').getByText('Installé fictif',{exact:true}).waitFor();
 const search=view.getByRole('searchbox');
 await search.fill('retard');
 await view.locator('[data-arrivals]').getByRole('button',{name:/Retard fictif/}).waitFor();
 await search.clear();
 await validateAxe(page);
 await toSeat.filter({hasText:'Arrivé fictif'}).click();
 await view.locator('[data-booking] h2').waitFor();
 assert.match(await view.locator('[data-booking] h2').textContent(),/Arrivé fictif/);
 await view.locator('[data-action=dismiss-sheet]:visible').first().click();
 await page.evaluate(id=>{
  window.RestoSharedReservations=window.RestoSharedReservations.filter(row=>row.id===id);
  window.dispatchEvent(new Event('restomanager:supabase-snapshot'));
 },id(310));
 await toSeat.first().waitFor({state:'detached'});
 assert.equal(await category('arrived').count(),0);
 assert.equal(await main.getByText('Aucun dossier',{exact:true}).count(),0);
 await page.evaluate(()=>{
  window.RestoSharedReservations=[];
  window.dispatchEvent(new Event('restomanager:supabase-snapshot'));
 });
 await main.getByText('Aucune arrivée dans ce service.',{exact:true}).waitFor();
 assert.equal(await main.locator('[data-action=toggle-arrivals]').count(),0);
 await context.close();
 console.log('PASS Arrivées du service : pas d’onglet Arrivés, dossiers accessibles, état vide, compteurs et fiche mobile');
}
async function testInstalledFiche(width){
 const context=await newContext(width),page=await newPage(context);
 const view=express(page),search=view.getByRole('searchbox');
 await simulation(page);
 if(width===834)await page.evaluate(()=>{document.documentElement.dataset.theme='dark';});
 await search.fill('table 4');
 await view.locator('[data-arrivals]').getByRole('button',{name:/Fiche de table/}).click();
 await view.locator('[data-booking]').getByRole('heading',{name:'T4',exact:true}).waitFor();
 await view.getByRole('button',{name:'Passage',exact:true}).click();
 const form=view.getByRole('region',{name:'Passage express'});
 await form.getByLabel('Nom (facultatif)').fill('Élodie Fictive');
 await form.locator('[data-walk-choice], [data-action=walk-table]').first().click();
 await form.locator('[data-action=install-passage]').click();
 await search.fill('elodie');
 await view.locator('[data-arrivals]').getByRole('button',{name:/Élodie Fictive.*Installé/}).click();
 await view.getByRole('button',{name:'Modifier',exact:true}).click();
 const edit=view.getByRole('region',{name:'Modifier l’installation'});
 await edit.getByLabel('Nom (facultatif)').fill('Camille Fictive');
 await edit.getByRole('button',{name:'Enregistrer',exact:true}).click();
 await view.locator('[data-booking]').getByRole('heading',{name:'Camille Fictive'}).waitFor();
 if(width===1440){
  await view.locator('.rmExpressFeedback.cf-show').waitFor();
  await page.evaluate(()=>{
   if(document.querySelector('.rm-palette-hint'))return;
   const hint=document.createElement('button');
   hint.className='rm-palette-hint';
   hint.textContent='Astuce fictive';
   document.body.append(hint);
  });
  assert.ok(await page.locator('.rm-palette-hint').isHidden());
 }
 await validateAxe(page);
 await validateFeedbackContrast(page);
 await view.getByRole('button',{name:'Changer de table',exact:true}).click();
 const destination=edit.getByRole('group',{name:'Table de destination',exact:true});
 assert.ok(await destination.getByRole('radio').first().isChecked(),'conserver la table est le choix initial');
 const choice=destination.getByRole('radio').nth(1);
 const target=await choice.getAttribute('value');
 await choice.check();
 const confirmation=page.getByRole('alertdialog',{name:'Changer de table ?'});
 let native=0;page.on('dialog',async dialog=>{native++;await dialog.dismiss();});
 await edit.getByRole('button',{name:'Enregistrer',exact:true}).click();
 await confirmation.getByRole('button',{name:/^Confirmer/}).click();
 await view.locator('[data-booking]').getByText(new RegExp('Installation déclarée · T'+target)).waitFor();
 const release=view.getByRole('button',{name:'Libérer T'+target,exact:true});
 const releaseDialog=page.getByRole('alertdialog',{name:'Libérer T'+target+' ?'});
 assert.equal(await view.locator('.rmExpressFicheActions .rmExpressPrimary').count(),1);
 await release.click();
 const cancel=releaseDialog.getByRole('button',{name:'Annuler',exact:true});
 await cancel.waitFor();
 assert.equal(await cancel.evaluate(el=>el===document.activeElement),true);
 await cancel.press('Escape');
 await releaseDialog.waitFor({state:'hidden'});
 assert.ok(await release.isVisible());
 await release.click();
 await releaseDialog.getByRole('button',{name:'Libérer T'+target,exact:true}).click();
 assert.equal(native,0);
 await view.getByRole('button',{name:'Annuler la libération'}).click();
 await release.waitFor();
 assert.ok(await view.isVisible());
 await context.close();
 console.log(`PASS RM-OPS-04 navigateur ${width} px : recherche table et nom, passage nommé, correction, déplacement et libération explicite avec annulation`);
}
async function testSheetDismissal(){
 for(const width of [320,360,390,430]){
  const context=await newContext(width),page=await newPage(context);
  const view=express(page),sheet=view.locator('[data-reservation]');
  const close=sheet.getByRole('button',{name:'Fermer la fiche',exact:true});
  const fixture=()=>page.evaluate(key=>localStorage.getItem(key),'restomanager-express-fiction-v1:'+tenantA);
  await simulation(page);
  await select(page,'214');
  const before=await fixture();
  const handoff=sheet.getByRole('button',{name:'Je l’accompagne',exact:true});
  const handle=sheet.getByRole('button',{name:'Réduire ou agrandir la fiche'});
  await close.locator('svg.lucide-icon').waitFor();
  for(const theme of ['light','dark']){
   await page.evaluate(theme=>{document.documentElement.dataset.theme=theme;},theme);
   const [a,b,c,d]=await Promise.all([close.boundingBox(),handle.boundingBox(),handoff.boundingBox(),sheet.locator('[data-booking] > p').first().boundingBox()]);
   for(const box of [a,b,c])assert.ok(box.width>=43.99&&box.height>=43.99,`${width}px ${theme} : ${box.width} × ${box.height}`);
   assert.ok(c.y>=b.y+b.height&&c.y>=d.y+d.height,`actions superposées à ${width}px ${theme}`);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  }
  await view.locator('[data-other-tables] summary').click();
  const scroll=await sheet.evaluate(node=>{node.scrollTop=node.scrollHeight;return node.scrollTop;});
  assert.ok(scroll>0);
  assert.ok(await close.evaluate(node=>{
   const r=node.getBoundingClientRect();return node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  }));
  await handle.click();
  assert.equal(await handle.getAttribute('aria-expanded'),'false');
  await close.click();
  assert.equal(await close.isVisible(),false);
  assert.equal(await view.getByRole('searchbox').inputValue(),'');
  assert.ok(await view.getByRole('heading',{name:'Arrivées du service'}).evaluate(node=>node===document.activeElement));
  assert.equal(await fixture(),before);
  await view.getByRole('searchbox').fill('table 4');
  await view.locator('[data-arrivals]').getByRole('button',{name:/Fiche de table/}).click();
  await sheet.getByRole('heading',{name:'T4',exact:true}).waitFor();
  await close.click();
  assert.equal(await fixture(),before);

  await view.getByRole('button',{name:'Passage',exact:true}).click();
  const passage=view.getByRole('region',{name:'Passage express'});
  await passage.getByLabel('Nom (facultatif)').fill('Terrain Fictif');
  const passageClose=passage.getByRole('button',{name:'Fermer la fiche'});
  await passageClose.click();
  const dialog=page.getByRole('alertdialog',{name:'Modifications non enregistrées'});
  await dialog.getByRole('button',{name:'Annuler',exact:true}).click();
  assert.equal(await passage.getByLabel('Nom (facultatif)').inputValue(),'Terrain Fictif');
  await passage.locator('[data-action=walk-table]').first().click();
  await passage.locator('[data-action=install-passage]').click();
  await view.getByRole('searchbox').fill('terrain');
  await view.locator('[data-arrivals]').getByRole('button',{name:/Terrain Fictif.*Installé/}).click();
  const installed=await fixture();
  await view.getByRole('button',{name:'Modifier',exact:true}).click();
  const name=view.getByRole('region',{name:'Modifier l’installation'}).getByLabel('Nom (facultatif)');
  await name.fill('Brouillon fictif');
  await close.click();
  await dialog.getByRole('button',{name:'Annuler',exact:true}).click();
  assert.equal(await name.inputValue(),'Brouillon fictif');
  await close.press('Enter');
  await dialog.getByRole('button',{name:'Fermer sans enregistrer',exact:true}).click();
  assert.equal(await close.isVisible(),false);
  assert.equal(await fixture(),installed);
  await context.close();
  console.log(`PASS RM-OPS-04.1 ${width}px : fermeture, tactile, thèmes, défilement et protection de la saisie`);
 }
}
async function testCoupDeFeu(){
 for(const width of [320,375,768,1024,1440,1920]){
  const context=await newContext(width);
  const page=await newPage(context),view=express(page);
  await simulation(page);
  await page.locator('#rmExpress[data-rm-sim]').waitFor();
  await view.locator('.cf-pulse').waitFor();
  assert.deepEqual(await page.evaluate(()=>[window.RestoCF27.version,window.RestoCF27Departs.version]),['2027.4','2027.4']);
  assert.match(await view.getByText('Simulation · données fictives').evaluate(node=>getComputedStyle(node).backgroundImage),/repeating-linear-gradient/);
  await view.locator('[data-arrivals] [data-cf-split]').first().waitFor();
  await view.locator('[data-arrivals] [data-arrival-category] button[aria-expanded]').first().waitFor();
  await tabs(page).locator('button[data-express-free]').first().waitFor();
  for(const theme of ['light','dark']){
   await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),`${width} px / ${theme}`);
  }
  if(width===320){
   await select(page,'214');
   await page.waitForFunction(()=>getComputedStyle(document.querySelector('#rmExpress [data-reservation]')).position==='fixed');
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));
  }
  if(width===375){
   await view.locator('#rmExpressTitle').focus();
   await page.keyboard.press('/');
   await page.keyboard.type('214');
   await page.clock.pauseAt(new Date(await page.evaluate(()=>Date.now())+1000));
   await page.keyboard.press('Enter');
   const afterSearch=await page.evaluate(()=>document.activeElement?.dataset.action);
   const panel=view.locator('[data-reservation]');
   await view.getByRole('heading',{name:/Dupont/}).waitFor();
   await view.locator('[data-suggestions] button').first().focus();
   await page.keyboard.press('1');
   assert.equal(await page.evaluate(()=>document.activeElement?.dataset.action),'install');
   await page.clock.runFor(50);
   assert.equal(await page.evaluate(()=>document.activeElement?.dataset.action),'install','aucune RAF recherche ne reprend le focus Installer');
   assert.equal(afterSearch,'choose','recherche clavier mène directement au choix');
   await page.clock.resume();
   await page.waitForFunction(()=>getComputedStyle(document.querySelector('#rmExpress [data-reservation]')).position==='fixed');
   assert.ok(await panel.locator('.cf-handle').isVisible());
   await page.keyboard.press('Enter');
   await view.getByText(/installation enregistrée/).waitFor();
   await view.getByRole('button',{name:'Passage',exact:true}).click();
   const passage=view.getByRole('region',{name:'Passage express'});
   const counts=passage.getByRole('group',{name:'Nombre de couverts'});
   assert.equal(await counts.getByRole('button').count(),8);
   await counts.getByRole('button',{name:'8 couverts'}).click();
   assert.equal(await passage.getByLabel('Couverts',{exact:true}).inputValue(),'8');
   await passage.getByRole('radio',{name:'Hôtel'}).click();
   await passage.getByLabel('Chambre (facultatif)').waitFor();
   await passage.getByRole('radio',{name:'Extérieur'}).click();
   assert.ok(await passage.getByLabel('Chambre (facultatif)').isHidden());
  }
  await page.screenshot({path:path.join(out,`coup-de-feu-2027-4-${width}.png`),animations:'disabled'});
  assert.deepEqual(await page.evaluate(()=>window.__opsCsp),[]);
  await context.close();
 }
 console.log('PASS Coup de feu v2027.4 : les six largeurs du guide, clair et sombre, clavier et passage');

 const context=await newContext(390);
 const first=await newPage(context),second=await newPage(context);
 // A previously simulated establishment must never supply the active departure sheet.
 await first.evaluate(()=>localStorage.setItem('restomanager-express-fiction-v1:fixture-other',JSON.stringify({clock:'2032-11-08T18:44:00Z',reservations:[]})));
 await simulation(first);
 const storageKey='restomanager-express-fiction-v1:'+tenantA;
 await first.waitForFunction(key=>!!localStorage.getItem(key),storageKey);
 await first.evaluate(({key,date})=>{
  const saved=JSON.parse(localStorage.getItem(key));
  const party=(n,client,hotelRoom)=>({id:'depart-'+n,date,status:'seated',client,hotelRoom,duration:90,
   seatedAt:date+'T17:05:00Z',time:'18:05',tables:[n],guests:2});
  saved.reservations=[party(1,'Martin','237'),party(2,'Dubois','274')];
  localStorage.setItem(key,JSON.stringify(saved));
 },{key:storageKey,date:iso});
 await express(first).getByRole('button',{name:'Retour au service partagé'}).click();
 await express(first).getByRole('button',{name:'Simuler un service'}).click();
 await simulation(second);
 await express(first).getByRole('button',{name:/2 à vérifier.*voir les tables/i}).click();
 await first.waitForFunction(()=>document.activeElement?.querySelector('strong')?.textContent==='T1');
 for(const number of [1,2])assert.match(await floorTable(first,number).getAttribute('class'),/cf-attn/);
 await openFloor(second);
 await floorTable(first,1).click();
 await floorTable(second,1).click();
 await departure(first).getByText(/Martin · Ch. 237/).waitFor();
 await departure(first).getByText('+9 min',{exact:true}).waitFor();
 await first.keyboard.press('Enter');
 await first.locator('.cf-rel').getByText('T1 libérée',{exact:true}).waitFor();
 for(const page of [first,second]){
  await floorTable(page,1).getByText('Aucun client enregistré').waitFor({state:'attached'});
  await page.waitForFunction(()=>document.querySelector('#rmExpress .rmExpressTile[data-state="unknown"][data-cf-free]'));
  assert.match(await floorTable(page,1).evaluate(node=>getComputedStyle(node,'::after').content),/À contrôler/);
  assert.ok((await tabs(page).locator('button[data-express-free]').evaluateAll(nodes=>nodes.map(n=>n.dataset.expressFree))).every(text=>/à contrôler$/.test(text)));
  await express(page).getByRole('button',{name:/1 à vérifier.*voir les tables/i}).waitFor();
 }
 await departure(second).getByRole('button',{name:'Libérer T1'}).press('Enter');
 await second.locator('.cf-rel[data-tone="err"]').getByText(/plus installé sur ces tables/).waitFor();
 assert.equal(await second.evaluate(key=>JSON.parse(localStorage.getItem(key)).revision,storageKey),1);
 await first.locator('.cf-rel').getByRole('button',{name:'Annuler'}).click();
 await first.locator('.cf-rel').getByText('Libération annulée.',{exact:true}).waitFor();
 for(const page of [first,second])await floorTable(page,1).getByText('Départ à vérifier').waitFor();
 assert.equal(await second.evaluate(key=>JSON.parse(localStorage.getItem(key)).revision,storageKey),2);
 await context.close();
 console.log('PASS simulation : T1/T2, +9 min, libération et annulation persistantes, conflit dans un second onglet');

 const [tablet,phone]=await Promise.all([newContext(1024),newContext(390)]);
 const legacy=await newPage(tablet,'fb_admin',tenantA,'departure');
 await enter(legacy);await openFloor(legacy);await openDeparture(legacy,4);
 await departure(legacy).getByRole('button',{name:'Libérer en mode complet'}).click();
 await express(legacy).waitFor({state:'hidden'});
 assert.equal(releaseWrites,0);
 await legacy.close();
 const [deviceA,deviceB]=await Promise.all([newPage(tablet,'fb_admin',tenantA,'quick-release'),newPage(phone,'fb_admin',tenantA,'quick-release')]);
 for(const page of [deviceA,deviceB]){
  await enter(page);await openFloor(page);await openDeparture(page,4);
  await departure(page).getByRole('button',{name:'Libérer T4'}).waitFor();
 }
 await departure(deviceA).getByRole('button',{name:'Libérer T4'}).press('Enter');
 await deviceA.locator('.cf-rel').getByText('T4 libérée',{exact:true}).waitFor();
 await departure(deviceB).getByRole('button',{name:'Libérer T4'}).press('Enter');
 await deviceB.locator('.cf-rel[data-tone="err"]').getByText(/plus installé sur ces tables/).waitFor();
 assert.equal(releaseAttempts,2);
 assert.equal(releaseWrites,1);
 for(const page of [deviceA,deviceB])await floorTable(page,4).getByText('Aucun client enregistré').waitFor();
 await deviceA.locator('.cf-rel').getByRole('button',{name:'Annuler'}).click();
 await floorTable(deviceA,4).getByText('Départ à vérifier').waitFor();
 await deviceB.evaluate(()=>dispatchEvent(new Event('fixture:push')));
 await floorTable(deviceB,4).getByText('Départ à vérifier').waitFor();
 assert.equal(releaseWrites,2);
 // Presentation contract only: no server write is made by these injected malformed replies.
 await deviceA.evaluate(()=>Object.defineProperty(window,'RestoExpressRelease',{configurable:true,value:{release:async()=>undefined}}));
 await openDeparture(deviceA,4);
 await departure(deviceA).getByRole('button',{name:'Libérer T4'}).click();
 await deviceA.locator('.cf-rel[data-tone="err"]').getByText(/Libération non confirmée/).waitFor();
 assert.equal(releaseWrites,2);
 await deviceA.evaluate(()=>Object.defineProperty(window,'RestoExpressRelease',{configurable:true,value:{release:async()=>({ok:true}),undo:async()=>({ok:false,message:'Annulation refusée : table réoccupée.'})}}));
 await openDeparture(deviceA,4);
 await departure(deviceA).getByRole('button',{name:'Libérer T4'}).click();
 await deviceA.locator('.cf-rel').getByRole('button',{name:'Annuler'}).click();
 await deviceA.locator('.cf-rel[data-tone="err"]').getByText('Annulation refusée : table réoccupée.').waitFor();
 assert.equal(releaseWrites,2);
 await tablet.close();await phone.close();
 console.log('PASS parcours connecté isolé : deux contextes navigateur, rejet rouge et annulation avec RPC simulée');
}

async function testPublishedSimulation(){
 refreshed=false;
 for(const {site,published,expressAvailable} of [
  {site:'https://restaurant-publication.github.io',published:true,expressAvailable:false},
  {site:'https://restaurant-publication.onrender.com',published:false,expressAvailable:true},
  {site:origin,published:true,expressAvailable:true}
 ]){
  const context=await newContext(1440,{site,published});
  const page=await newPage(context,'fb_admin',tenantA,null,'',site);
  const requests=[];
  page.on('request',request=>{if(request.url().includes('service-v3-express-simulation.mjs'))requests.push(request.url());});
  if(expressAvailable){
   await enter(page);
   await express(page).getByText('Service partagé · consultation Express').waitFor();
  }else{
   assert.equal(await page.getByRole('button',{name:'Mode Coup de feu',exact:true}).count(),0);
  }
  assert.equal(await express(page).locator('[data-action="simulation"]').count(),0);
  if(expressAvailable){
   await express(page).evaluate(root=>{
    const trigger=document.createElement('button');
    trigger.dataset.action='simulation';
    root.append(trigger);trigger.click();trigger.remove();
   });
  }
  await page.clock.runFor(50);
  assert.deepEqual(requests,[]);
  const denial=await page.evaluate(async()=>{
   const fixture=await import('./service-v3-express-simulation.mjs?v=2027.4-devonly1');
   try{fixture.createSimulation();return '';}catch(error){return error.message;}
  });
  assert.match(denial,/réservée à DEV/);
  assert.deepEqual(await page.evaluate(()=>Object.keys(localStorage).filter(key=>key.startsWith('restomanager-express-fiction-'))),[]);
  if(expressAvailable){
   await select(page,'214');
   await express(page).getByRole('heading',{name:/Dupont DEV fictif/}).waitFor();
  }
  await context.close();
 }
 console.log('PASS simulation Coup de feu réservée à DEV : bouton absent, déclenchement et import directs bloqués, service partagé disponible');
}

async function testConnectedExpressService(){
 const contexts=await Promise.all([834,390,1440].map(width=>newContext(width)));
 const [tablet,phone,desktop]=await Promise.all(contexts.map(context=>newPage(context,'fb_admin',tenantA,'express-live')));
 for(const page of [tablet,phone,desktop])await enter(page);
 await select(tablet,'214');await option(tablet,4);
 await select(phone,'215');await option(phone,4);
 await express(tablet).getByRole('button',{name:'Permuter et installer 214 en T4'}).click();
 await express(tablet).getByText('installation enregistrée en T4.',{exact:true}).waitFor();
 assert.deepEqual(connectedService.calls[0],['express_seat_v1',{
  p_revision:'100',p_reservation_id:id(214),p_expected_status:'reserved',p_table:id(104),
  p_changes:[{id:id(214),from_table:id(121),to_table:id(104),expected_status:'reserved'},
   {id:id(215),from_table:id(104),to_table:id(121),expected_status:'reserved'}]
 }]);
 for(const page of [phone,desktop])await page.evaluate(()=>dispatchEvent(new Event('fixture:push')));
 await express(phone).getByText(/Le placement a changé/).waitFor();
 assert.equal(await express(phone).getByRole('button',{name:'Installer 215 en T4'}).count(),0);
 await option(phone,21);
 await express(phone).getByRole('button',{name:'Installer 215 en T21'}).click();
 await express(phone).getByText('installation enregistrée en T21.',{exact:true}).waitFor();
 assert.deepEqual(connectedService.calls[1],['express_seat_v1',{
  p_revision:'101',p_reservation_id:id(215),p_expected_status:'reserved',p_table:id(121),p_changes:[]
 }]);
 await desktop.evaluate(()=>dispatchEvent(new Event('fixture:push')));
 await express(desktop).getByRole('button',{name:'Passage',exact:true}).click();
 const walk=express(desktop).getByRole('region',{name:'Passage express'});
 await walk.getByRole('radio',{name:'Hôtel'}).click();
 await walk.getByLabel('Chambre (facultatif)').fill('237');
 await walk.getByRole('button',{name:/^T16 /}).click();
 await walk.getByRole('button',{name:'Installer 2 couverts en T16'}).click();
 await express(desktop).getByText('passage installé en T16.',{exact:true}).waitFor();
 assert.deepEqual(connectedService.calls[2],['express_walkin_v1',{
  p_revision:'102',p_table:id(116),p_guests:2,p_type:'hotel',p_room:'237'
 }]);
 await tablet.evaluate(()=>dispatchEvent(new Event('fixture:push')));
 await openFloor(tablet);
 await floorTable(tablet,16).getByText('Installé déclaré').waitFor();
 for(const context of contexts)await context.close();
 console.log('PASS service Express habilité : permutation, installation, passage et synchronisation sur tablette, mobile et ordinateur');
}

async function testCapacityInstallation(midnight=false){
 const variant=midnight?'rm05-capacity-midnight':'rm05-capacity';
 const serviceTime=midnight?new Date('2032-11-08T23:05:00Z'):time;
 const [tablet,desk]=await Promise.all([newContext(834),newContext(1440)]);
 try{
  const [restaurant,reception]=await Promise.all([
   newPage(tablet,'fb_admin',tenantA,variant,'',origin,serviceTime),newPage(desk,'reception',tenantA,variant,'',origin,serviceTime)
  ]);
  const read=page=>page.evaluate(()=>window.RestoSharedReservations.filter(row=>row.hotelRoom==='214')
   .map(row=>[row.guests,row.status,Boolean(row.capacityRevisable),row.tables]));
  assert.deepEqual(await read(restaurant),[[4,'confirmed',true,[21]]]);
  assert.deepEqual(await read(reception),await read(restaurant));
  await enter(restaurant);await select(restaurant,'214');
  const view=express(restaurant);
  await view.getByText('Table à attribuer',{exact:true}).waitFor();
  assert.equal(await view.getByText(/Affectation prévue/).count(),0);
  assert.equal(await view.locator('[data-suggestions] button').count(),2);
  await view.locator('[data-suggestions]').getByRole('button',{name:/^T5 \+ T6 /}).click();
  await view.getByRole('button',{name:'Installer 214 en T5 + T6'}).click();
  await view.getByText('installation enregistrée en T5 + T6.',{exact:true}).waitFor();
  assert.deepEqual(connectedService.calls,[['rm_release05_install_v1',{
   p_revision:'100',p_reservation_id:id(214),p_version:id(4214),p_tables:[id(105),id(106)]
  }]]);
  await reception.evaluate(()=>dispatchEvent(new Event('fixture:push')));
  await reception.waitForFunction(()=>window.RestoSharedReservations.some(row=>row.hotelRoom==='214'&&row.status==='seated'));
  assert.deepEqual(await read(reception),[[4,'seated',false,[5,6]]]);
  assert.deepEqual(await read(restaurant),await read(reception));
  assert.equal(await express(reception).isVisible(),false);
  assert.equal(await reception.getByRole('button',{name:'Mode Coup de feu',exact:true}).count(),0);
  assert.deepEqual(writes,[]);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
  console.log('PASS réservation confirmée : deux propositions et première fusion, projection Restaurant/Réception après actualisation simulée');
 }finally{
  await tablet.close();await desk.close();
 }
}

async function testVersionedOccupantsAndFusions(){
 const context=await newContext(834),page=await newPage(context,'fb_admin',tenantA,'express-v2');
 const view=express(page),walk=view.getByRole('region',{name:'Passage express'});
 const panel=walk.getByRole('group',{name:'Une réservation existe déjà pour cette chambre.'});
 const start=async()=>{
  await view.getByRole('button',{name:'Passage',exact:true}).click();
  await walk.getByRole('radio',{name:'Hôtel'}).click();
  await walk.getByLabel('Chambre (facultatif)').fill('214');
  await walk.getByRole('button',{name:/^T16 /}).click();
 };
 const send=()=>walk.getByRole('button',{name:'Installer 2 couverts en T16'}).click();
 const callCount=connectedService.calls.length;
 await enter(page);await start();await send();
 await panel.waitFor();
 assert.equal(connectedService.calls.length,callCount+1);
 assert.equal(connectedService.calls.at(-1)[1].p_confirmation,null);
 assert.equal(await page.evaluate(()=>document.activeElement.id),'rmExpressOccupantTitle');
 for(const button of await panel.getByRole('button').all())assert.ok((await button.boundingBox()).height>=44);
 await validateAxe(page);
 await panel.getByRole('button',{name:'Voir la réservation'}).click();
 await view.getByRole('heading',{name:/Ch. 214/}).waitFor();
 assert.equal(connectedService.calls.length,callCount+1);

 await start();await send();await panel.waitFor();
 await walk.getByLabel('Chambre (facultatif)').fill('214 ');
 await panel.waitFor({state:'hidden'});
 await send();await panel.waitFor();
 connectedService.revision++;
 await page.evaluate(()=>dispatchEvent(new Event('fixture:push')));
 await panel.waitFor({state:'hidden'});
 await send();await panel.waitFor();
 await context.setOffline(true);await panel.waitFor({state:'hidden'});
 await context.setOffline(false);await view.locator('[data-sync]').getByText(/À jour/).waitFor();
 await walk.getByRole('button',{name:/^T16 /}).click();
 await send();await panel.waitFor();
 await panel.getByRole('button',{name:'Annuler'}).click();await panel.waitFor({state:'hidden'});
 let started,release;
 const requested=new Promise(resolve=>{started=resolve;});
 connectedService.deferredConflict=()=>{started();return new Promise(resolve=>{release=resolve;});};
 await send();await requested;
 await view.getByRole('button',{name:'Mode complet',exact:true}).click();
 await enter(page);release();connectedService.deferredConflict=null;
 await walk.getByRole('button',{name:'Installer 2 couverts en T16'}).waitFor();
 assert.equal(await panel.isVisible(),false);
 await send();await panel.waitFor();
 const beforeConfirm=connectedService.calls.length;
 await panel.getByRole('button',{name:'Installer un occupant distinct'}).evaluate(button=>{button.click();button.click()});
 await view.getByText('passage installé en T16.',{exact:true}).waitFor();
 assert.equal(connectedService.calls.length,beforeConfirm+1);
 assert.equal(connectedService.calls.at(-1)[1].p_confirmation,id(9001));

 await select(page,'215');
 await view.locator('[data-suggestions]').getByRole('button',{name:/^T4 \+ T5 /}).click();
 await view.getByRole('button',{name:'Installer 215 en T4 + T5'}).click();
 await view.getByText('installation enregistrée en T4 + T5.',{exact:true}).waitFor();
 assert.deepEqual(connectedService.calls.at(-1)[1].p_tables,[id(104),id(105)]);
 await view.getByRole('button',{name:'Passage',exact:true}).click();
 await walk.getByRole('radio',{name:'Extérieur'}).click();
 await walk.getByRole('button',{name:/^T6 /}).click();
 connectedService.loss=true;
 const beforeLoss=connectedService.calls.length;
 await walk.getByRole('button',{name:'Installer 2 couverts en T6'}).click();
 await view.getByText(/Confirmation non reçue/).waitFor();
 await page.clock.runFor(250);
 assert.equal(connectedService.calls.length,beforeLoss+1);
 connectedService.loss=false;
 await context.close();
 console.log('PASS B3 navigateur : confirmation accessible, dossier, édition, révision, connexion, annulation, double appui, fusion et réponse perdue');
}

async function testVersionedChain(){
 connectedService.bookings.clear();
 const context=await newContext(834),page=await newPage(context,'fb_admin',tenantA,'express-v2-chain'),view=express(page);
 await enter(page);await select(page,'214');
 const primary=view.locator('[data-suggestions]').getByRole('button',{name:/^T4 /});
 if(await primary.count())await primary.click();
 else{
  await view.locator('[data-other-tables] summary').click();
  await view.locator('[data-all-tables]').getByRole('button',{name:/^T4 /}).click();
 }
 const plan=await view.locator('[data-placement-summary]').innerText();
 assert.match(plan,/T21 → T4/);
 assert.match(plan,/Ch\. 215 passera de T4 à T5/);
 assert.match(plan,/Ch\. 216 passera de T5 à T6/);
 await view.getByRole('button',{name:'Réorganiser et installer 214 en T4'}).click();
 await view.getByText('installation enregistrée en T4.',{exact:true}).waitFor();
 const [rpc,receipt]=connectedService.calls.at(-1);
 assert.equal(rpc,'express_seat_v2');
 assert.deepEqual(receipt.p_changes.map(c=>[c.to_table,c.expected_version]),[[id(104),id(4214)],[id(105),id(4215)],[id(106),id(4216)]]);
 await context.close();
 console.log('PASS B3 navigateur : chaîne de trois dossiers affichée intégralement avant une seule écriture');
}

async function testOps05(){
 ops05State=ops05.service();
 const contexts=[],pages=[];
 const candidates=[7,8,10,14,16,18,21,22];
 const walkTables=async page=>express(page).locator('[data-passage-tables] [data-action=walk-table]').evaluateAll(nodes=>
  nodes.map(node=>node.dataset.value).filter(value=>!value.includes(',')).map(Number).sort((a,b)=>a-b));
 const storageKey='restomanager-express-fiction-v1:'+tenantA;
 const stored=page=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)),storageKey);
 const capture=(page,name)=>page.screenshot({path:path.join(out,'rm-ops-05-1-'+name+'.png'),animations:'disabled'});
 try{
  for(const width of [390,834,1440]){
   const context=await newContext(width);
   contexts.push(context);
   const page=await newPage(context,'fb_admin',tenantA,'ops05');
   pages.push(page);
   const totals=await page.evaluate(()=>{
    const records=window.RestoSharedReservations;
    const first=records.find(r=>r.client==='T2 premier fictif'),second=records.find(r=>r.client==='T2 second fictif');
    const classic=ReservationEngine.validate(second,records,second.id);
    return {covers:records.reduce((n,r)=>n+r.guests,0),tables:TableStore.get().tables.length,
     decisiveConflict:classic.conflict?.client,valid:classic.valid};
   });
   assert.deepEqual(totals,{covers:192,tables:22,decisiveConflict:'T2 premier fictif',valid:false});
   if(width===1440){
    await page.evaluate(()=>window.RestoScreens.show('reservations'));
    await page.locator('#reservationQuery').fill('T2');
    await page.getByText('T2 premier fictif',{exact:true}).first().waitFor();
    await page.getByText('T2 second fictif',{exact:true}).first().waitFor();
    await capture(page,'t2-classique-1440');
    await page.locator('#reservationQuery').fill('501');
    await page.locator('#reservationList .reservationMoreTrigger').click();
    await page.getByRole('dialog',{name:'Actions de la réservation',exact:true}).getByRole('button',{name:'Changer la table',exact:true}).click();
    const placement=page.getByRole('dialog',{name:'Modifier les tables',exact:true});
    await placement.waitFor();
    assert.equal(await placement.getByRole('button',{name:/^Table 3\b.*Occupée à 20:00/}).isDisabled(),true);
    assert.equal(await placement.getByRole('button',{name:/^Table 14\b/}).isEnabled(),true);
    assert.equal(await placement.getByRole('button',{name:/Permuter/}).count(),0);
    await capture(page,'permutation-classique-1440');
    await placement.getByRole('button',{name:'Fermer',exact:true}).click();
   }
   await enter(page);
   const view=express(page);
   await view.locator('[data-arrival-category=late]').getByText('Retard fictif',{exact:true}).waitFor();
   await view.locator('[data-arrived-record]').getByText('Arrivé fictif',{exact:true}).waitFor();
   await view.getByRole('button',{name:'Passage',exact:true}).click();
   await view.locator('[data-guests]').fill('1');
   assert.deepEqual(await walkTables(page),candidates);
   await tabs(page).getByRole('button',{name:'Terrasse',exact:false}).click();
   assert.deepEqual(await walkTables(page),[18,21,22]);
   await tabs(page).getByRole('button',{name:'Toutes les salles',exact:false}).click();
   await capture(page,'passage-'+width);
   await view.locator('[data-guests]').fill('7');
   await view.locator('[data-passage-tables] [data-action=walk-table][data-value="21,22"]').waitFor();
   assert.equal(await view.locator('[data-action=walk-table][data-value*="11"]').count(),0);
   await view.locator('[data-guests]').fill('1');
  }
  ops05State.reservations.find(row=>row.client==='Installé en retard fictif').status='released';
  ops05State.revision++;
  for(const page of [pages[0],pages[2]])await page.evaluate(()=>dispatchEvent(new Event('fixture:push')));
  for(const page of [pages[0],pages[2]]){
   await express(page).locator('[data-passage-tables] [data-action=walk-table][data-value="4"]').waitFor();
   assert.deepEqual(await walkTables(page),[4,...candidates]);
  }
  assert.deepEqual(await walkTables(pages[1]),candidates,'Independent tablet still has its initial snapshot');

  const tablet=pages[1],view=express(tablet);
  await tablet.evaluate(()=>dispatchEvent(new Event('fixture:push')));
  await view.locator('[data-passage-tables] [data-action=walk-table][data-value="4"]').waitFor();
  assert.deepEqual(await walkTables(tablet),[4,...candidates]);
  await tablet.evaluate(({key,state})=>localStorage.setItem(key,JSON.stringify(state)),
   {key:storageKey,state:ops05.simulationState(ops05.service())});
  await view.getByRole('button',{name:'Simuler un service'}).click();
  await view.getByText('Simulation · données fictives').waitFor();
  await view.getByRole('button',{name:'Passage',exact:true}).click();
  await view.locator('[data-guests]').fill('1');
  assert.deepEqual(await walkTables(tablet),[7,16]);
  await view.locator('[data-passage-details] summary').click();
  const futureTable=view.locator('[data-passage-all] [data-value="6"]');
  assert.ok(await futureTable.isDisabled());
  assert.match(await futureTable.innerText(),/Réservation future incompatible/);
  await capture(tablet,'simulation-834');
  const search=view.getByRole('searchbox');
  await search.fill('Passage installé');
  await view.locator('[data-arrivals]').getByRole('button',{name:/Passage installé fictif/}).click();
  await view.getByRole('button',{name:'Changer de table',exact:true}).click();
  const destination=view.getByRole('group',{name:'Table de destination',exact:true});
  const table20=destination.locator('input[value="20"]');
  assert.equal(await table20.count(),1,'The remaining 25 minutes finish before the 20:45 reservation');
  await table20.check();
  await capture(tablet,'deplacement-explicite-834');
  const before=await stored(tablet);
  const moveDialog=tablet.getByRole('alertdialog',{name:'Changer de table ?'});
  const save=view.getByRole('button',{name:'Enregistrer',exact:true});
  await save.click();
  assert.match(await moveDialog.innerText(),/T20/);
  await moveDialog.getByRole('button',{name:'Annuler',exact:true}).click();
  assert.deepEqual(await stored(tablet),before);
  await save.click();
  await moveDialog.getByRole('button',{name:/^Confirmer/}).click();
  await view.getByText('Installation modifiée.',{exact:true}).waitFor();
  const after=await stored(tablet),record=rows=>rows.find(row=>row.client==='Passage installé fictif');
  assert.deepEqual(record(after.reservations),{...record(before.reservations),type:'exterieur',tables:[20]});
  assert.deepEqual(after.reservations.filter(row=>row!==record(after.reservations)),
   before.reservations.filter(row=>row!==record(before.reservations)));

  await select(tablet,'501');
  if(!await view.locator('[data-other-tables]').evaluate(details=>details.open))await view.locator('[data-other-tables] summary').click();
  await view.locator('[data-all-tables] [data-action=choose][data-value="3"]').click();
  const swap=view.getByRole('button',{name:'Permuter et installer 501 en T3',exact:true});
  await swap.waitFor();
  assert.match(await view.locator('[data-placement-summary]').innerText(),/passera de T3 à T1/);
  assert.equal(await view.getByRole('button',{name:'Permuter',exact:true}).count(),0);
  await swap.scrollIntoViewIfNeeded();
  await capture(tablet,'permuter-et-installer-834');
  await swap.click();
  await view.getByText(/Simulation · installation enregistrée en T3/).waitFor();
  const swapped=await stored(tablet);
  assert.deepEqual(swapped.reservations.filter(row=>['501','503'].includes(row.hotelRoom)).map(row=>[row.status,row.tables]),
   [['seated',[3]],['reserved',[1]]]);
  assert.deepEqual(swapped.reservations.filter(row=>row.status==='seated'&&row.hotelRoom!=='501'),
   after.reservations.filter(row=>row.status==='seated'));
  console.log('PASS RM-OPS-05 : 192 couverts, 24 tables, trois formats, T2/T6, fusion, deux sessions, déplacement confirmé et permutation-installation');
 }finally{
  await Promise.all(contexts.map(context=>context.close()));
 }
}

async function testOps051Connected(){
 ops05State=ops05.service();ops05Calls=[];
 const contexts=[];
 try{
  for(const width of [390,1440])contexts.push(await newContext(width));
  const [phone,desktop]=await Promise.all(contexts.map(context=>newPage(context,'fb_admin',tenantA,'ops051')));
  await enter(phone);await enter(desktop);
  const view=express(desktop);
  const capture=(page,name)=>page.screenshot({path:path.join(out,'rm-ops-05-1-'+name+'.png'),animations:'disabled'});
  await select(desktop,'501');
  await view.getByRole('button',{name:'Préparer une permutation'}).click();
  await view.locator('[data-all-tables] [data-action=choose][data-value="3"]').click();
  const confirm=view.getByRole('button',{name:'Permuter sans installer 501 en T3'});
  await confirm.scrollIntoViewIfNeeded();
  await capture(desktop,'permutation-sans-installer-1440');
  assert.equal(ops05Calls.length,0);
  await confirm.click();
  await view.getByText('réaffectation enregistrée en T3.',{exact:true}).waitFor();
  assert.deepEqual(ops05State.reservations.filter(row=>['501','503'].includes(row.hotelRoom)).map(row=>[row.status,row.tables]),
   [['reserved',[3]],['reserved',[1]]]);
  await phone.evaluate(()=>dispatchEvent(new Event('fixture:push')));
  await phone.waitForFunction(()=>window.RestoSharedReservations.find(row=>row.hotelRoom==='501')?.tables[0]===3);
  const mobile=express(phone);
  await mobile.getByRole('button',{name:'Passage',exact:true}).click();
  await mobile.locator('[data-guests]').fill('1');
  assert.equal(await mobile.locator('[data-passage-tables] [data-action=walk-table]').count(),2);
  await mobile.locator('[data-passage-details] summary').click();
  const catalog=mobile.locator('[data-passage-all]');
  const table=number=>catalog.locator(`[data-value="${number}"]`);
  for(let number=1;number<=24;number++)assert.equal(await table(number).count(),1);
  for(const [number,reason] of [[4,'Client déjà installé'],[5,'Client déjà installé'],[9,'Maintien actif'],
   [11,'Fusion protégée'],[15,'Réservation incompatible'],[23,'Table désactivée'],[24,'Salle désactivée']]){
   assert.ok(await table(number).isDisabled());
   assert.match(await table(number).innerText(),new RegExp(reason));
  }
  assert.ok(await table(6).isDisabled());
  assert.match(await table(6).innerText(),/Réservation future incompatible/);
  await table(6).scrollIntoViewIfNeeded();
  await capture(phone,'toutes-les-tables-390');
  await validateAxe(phone);
  const animatedColors=await mobile.locator('.cf-seg button').evaluateAll(buttons=>{
   buttons.forEach(button=>getComputedStyle(button).color);
   document.documentElement.dataset.theme='dark';
   return buttons.flatMap(button=>{
    getComputedStyle(button).color;
    return button.getAnimations().map(animation=>animation.transitionProperty)
     .filter(property=>['color','background-color'].includes(property));
   });
  });
  assert.deepEqual(animatedColors,[],'Theme changes keep the text and background contrast throughout the transition');
  await validateAxe(phone);
  await capture(phone,'toutes-les-tables-sombre-390');
  await phone.evaluate(()=>document.documentElement.dataset.theme='light');
  await mobile.locator('[data-guests]').fill('7');
  assert.match(await table(16).innerText(),/Capacité insuffisante/);
  await mobile.locator('[data-guests]').fill('1');
  await table(7).click();
  const install=mobile.getByRole('button',{name:'Installer 1 couvert en T7'});
  await install.scrollIntoViewIfNeeded();
  await capture(phone,'passage-direct-390');
  assert.equal(ops05Calls.length,1);
  await install.click();
  await mobile.getByText('passage installé en T7.',{exact:true}).waitFor();
  assert.equal(ops05Calls.length,2);
  assert.deepEqual(ops05State.reservations.find(row=>row.client==='Réservation future T6').tables,[6]);
  assert.equal(ops05State.reservations.find(row=>row.client==='Installé en retard fictif').tables[0],4);
  await desktop.evaluate(()=>dispatchEvent(new Event('fixture:push')));
  await desktop.waitForFunction(()=>window.RestoSharedReservations.some(row=>row.walkIn&&row.status==='seated'&&row.tables.includes(7)));
  await validateAxe(phone);
  console.log('PASS RM-OPS-05.1 : permutation sans installer, 24 motifs, passage direct sans réaffectation et deux sessions');
 }finally{await Promise.all(contexts.map(context=>context.close()));}
}

async function measureRush(){
 const results=[];
 for(const [availability,width,arrivals] of [[45,390,15],[70,1440,30]]){
  const context=await newContext(width),page=await newPage(context,'fb_admin',tenantA,'b3-rush-'+availability);
  await enter(page);
  const view=express(page);
  const imminent=view.locator('[data-arrival-category=imminent]');
  const upcoming=view.locator('[data-arrival-category=upcoming]');
  assert.equal(await imminent.locator('button[data-action=select]:visible').count(),arrivals);
  assert.equal(await upcoming.locator('.rmExpressArrivalCount').textContent(),String(50-arrivals));
  assert.equal(await upcoming.locator('button[data-action=select]:visible').count(),0);
  const metrics=await page.evaluate(()=>{
   const now=Date.now(),reservations=window.RestoSharedReservations;
   const tablePlan=TableStore.get().tables;
   const samples=[];
   for(const row of reservations.slice(0,30)){
    const start=performance.now();
    window.RestoSmartPlacement.suggest({reservations,tablePlan,reservationId:row.id,limit:2,now});
    samples.push(performance.now()-start);
   }
   samples.sort((a,b)=>a-b);
   return {covers:reservations.reduce((a,r)=>a+r.guests,0),active:tablePlan.length,
    solverMedianMs:samples[14],solverP95Ms:samples[28],solverMaxMs:samples[29]};
  });
  assert.equal(metrics.covers,200);
  assert.equal(metrics.active,80*availability/100);
  const ui=[],render=[];
  for(const room of ['300','301','302','303','304']){
   await view.getByRole('searchbox').fill(room);
   await page.evaluate(()=>{
    window.__b3Paint=null;
    document.querySelector('#rmExpress [data-arrivals]').addEventListener('click',()=>{
     const start=performance.now();
     requestAnimationFrame(()=>requestAnimationFrame(()=>{window.__b3Paint=performance.now()-start;}));
    },{capture:true,once:true});
   });
   const start=performance.now();
   await view.locator('[data-arrivals]').getByRole('button',{name:new RegExp('Ch. '+room)}).click();
   await view.getByRole('heading',{name:new RegExp('Ch. '+room)}).waitFor();
   await view.locator('[data-suggestions] button').first().waitFor();
   assert.equal(await view.locator('[data-suggestions] button').count(),2);
   await page.waitForFunction(()=>Number.isFinite(window.__b3Paint));
   render.push(await page.evaluate(()=>window.__b3Paint));
   ui.push(Math.round(performance.now()-start));
  }
  await context.setOffline(true);
  await view.getByText(/Dernière vue en consultation/).waitFor();
  await context.setOffline(false);
  await page.waitForFunction(()=>document.querySelector('#rmExpress [data-sync]').textContent.startsWith('À jour'));
  results.push({availability,width,arrivals,...metrics,renderMs:render,displayMs:ui});
  await context.close();
 }
 console.log('PASS B3 rush Paris : '+JSON.stringify(results));
}

// RM-LIVEFLOOR-UX-TABLET : sur tablette le panneau de service est rétractable et fermé par défaut.
async function showPanel(floor){
 const button=floor.locator('#drawerBtn');
 if(await button.isVisible()&&await button.getAttribute('aria-expanded')!=='true')await button.click();
}

const waitFloorSource=(floor,label)=>floor.locator('#srcBtn').filter({hasText:label}).waitFor({state:'attached'});
async function toggleFloorSource(floor){
 // LF454 : la pastille indique la source ; un seul chemin la change, le menu du profil.
 if(await floor.locator('#menu').isHidden())await floor.locator('#meBtn').click();
 await floor.locator('#menu [data-sp=source]').click();
}
async function testFutureGuestMarks(){
 const clock=new Date(iso+'T14:23:00Z'); // Europe/Paris: 15:23, before the 19:00 dinner.
 const contrast=({foreground,background})=>{
  const lum=color=>{
   const channels=color.match(/[\d.]+/g)?.slice(0,3).map(Number);
   assert.equal(channels?.length,3,color);
   return channels.map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4)
    .reduce((sum,x,i)=>sum+x*[.2126,.7152,.0722][i],0);
  };
  const a=lum(foreground),b=lum(background);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
 };
 const beforeWrites=writes.length,beforeExternal=external.length,beforeErrors=errors.length;
 for(const width of [390,834,1440]){
  const context=await newContext(width);
  try{
   const page=await newPage(context,'fb_admin',tenantA,'lf440-future','#live-floor',origin,clock);
   const floor=page.locator('#rmLiveFloor');await waitFloorSource(floor,'Service réel · synchronisé');
   const assigned=floor.getByRole('button',{name:/^T21 · .*Libre · À venir 19:00 : Habitué$/});
   const tentative=floor.getByRole('button',{name:/^T4 · .*Libre$/});
   await assigned.waitFor();await tentative.waitFor();
   const label=floor.locator('g.lab').filter({has:page.locator('text.n').filter({hasText:/^T21$/})});
   const marker=label.locator('.lfx-future-marks [data-mention="regular"]');
   await marker.waitFor();
   assert.equal(await marker.count(),1,'une étoile sur la table déjà affectée');
   assert.equal(await floor.locator('g.lab').filter({has:page.locator('text.n').filter({hasText:/^T4$/})}).locator('.lfx-future-marks').count(),0,'aucune pastille sur la table révisable');
   await showPanel(floor);
   await floor.getByRole('button',{name:/Consulter .*Dupont DEV fictif/}).click();
   await floor.locator('#arrival [data-mention="regular"]').waitFor();
   assert.equal(await floor.locator('#lf').getAttribute('data-drawer'),width===834?'closed':'fixed','le panneau ne masque pas le bandeau après sélection');
   if(width===834)await floor.locator('#side').waitFor({state:'hidden'});
   const action=floor.locator('#arrival [data-service-booking]');
   await action.waitFor();assert.equal(await action.isEnabled(),true);
   await action.click({trial:true}); // contrôle d'accès au bouton, sans écriture
   for(const theme of ['light','dark']){
    if(await floor.locator('#lf').getAttribute('data-theme')!==theme)await floor.locator('#themeBtn').click();
    assert.equal(await floor.locator('#lf').getAttribute('data-theme'),theme);
    const colors=await action.evaluate(el=>({foreground:getComputedStyle(el).color,background:getComputedStyle(el).backgroundColor}));
    assert.ok(contrast(colors)>=4.5,theme+' bouton placement '+JSON.stringify(colors));
    assert.ok(await action.evaluate(el=>el.getBoundingClientRect().height>=44));
   }
   await floor.locator('#arrival [data-x]').click();
   await floor.locator('#arrival').waitFor({state:'hidden'});
   await showPanel(floor);
   await floor.getByRole('button',{name:/Consulter .*Martin DEV fictif/}).click();
   await floor.locator('#arrival [data-mention="vip"]').waitFor();
   assert.equal(await floor.locator('g.lab').filter({has:page.locator('text.n').filter({hasText:/^T4$/})}).locator('.lfx-future-marks').count(),0);
   await page.screenshot({path:path.join(out,'lf440-future-'+width+'.png'),animations:'disabled'});
   assert.equal(writes.length,beforeWrites,'aucune mutation métier');
   assert.deepEqual(await page.evaluate(()=>window.__opsCsp),[],'aucune violation CSP');
  }finally{await context.close();}
 }
 assert.equal(external.length,beforeExternal);assert.equal(errors.length,beforeErrors);
 console.log('PASS LF440 : mentions futures attribuées, bandeau, contraste clair/sombre et zéro écriture (390/834/1440)');
}

async function testLiveFloor() {
 for (const width of [390,834,1440]) {
  const context = await newContext(width);
  const page = await newPage(context,'fb_admin',tenantA,'express-live','#live-floor');
  const floor = page.locator('#rmLiveFloor');
  const chip = floor.locator('#srcBtn');
  await floor.waitFor();
  await waitFloorSource(floor,'Service réel · synchronisé');
  assert.equal(await page.evaluate(()=>window.RestoLiveFloor.version),'2027.5-lf19');
  assert.equal(await page.evaluate(()=>window.RestoScreens.current()),'live-floor');
  assert.ok(await floor.getByRole('button',{name:/T4 · 2 places/}).count());
  await floor.getByRole('button',{name:/T4 · 2 places/}).press('Enter');
  await floor.locator('#pop').waitFor();
  assert.equal(await floor.locator('#pop [data-walk], #pop [data-a]:not([data-a="close"])').count(),0);
  assert.equal(await page.evaluate(()=>Object.keys(localStorage).some(key=>key.startsWith('rm-livefloor-'))),false);
  await page.screenshot({path:path.join(out,'livefloor-real-'+width+'.png'),animations:'disabled'});

  await floor.locator('#themeBtn').click();
  assert.equal(await floor.locator('#lf').getAttribute('data-theme'),'dark');
  await toggleFloorSource(floor);
  await waitFloorSource(floor,'Simulation · données fictives');
  assert.ok(!(await floor.innerText()).includes('Dupont DEV fictif'));
  await page.screenshot({path:path.join(out,'livefloor-demo-dark-'+width+'.png'),animations:'disabled'});
  await showPanel(floor);
  await floor.getByRole('button',{name:/Placer .*Durand/}).click();
  const suggestions = floor.locator('[data-rec]');
  assert.ok((await suggestions.count()) > 0 && (await suggestions.count()) <= 2);
  const sourceAccess=floor.locator('#meBtn');
  assert.ok(await sourceAccess.evaluate(el=>{const box=el.getBoundingClientRect();return box.top>=0&&box.bottom<=innerHeight}));
  await suggestions.first().click();
  await floor.locator('#pop').waitFor();
  assert.deepEqual(await page.evaluate(()=>{
   const key=Object.keys(localStorage).find(key=>key.startsWith('rm-livefloor-2027.5:simulation:'));
   const state=JSON.parse(localStorage.getItem(key));
   return [state.reservations.find(row=>row.name==='M. Durand').status, JSON.stringify(state).includes('Dupont DEV fictif')];
  }),['seated',false]);
  await toggleFloorSource(floor);
  await waitFloorSource(floor,'Service réel · synchronisé');
  if (width === 1440) {
   await floor.getByRole('button',{name:/Consulter .*Dupont/}).click();
   assert.ok((await suggestions.count())>0&&(await suggestions.count())<=2);
   connectedService.revision++;
   await page.evaluate(()=>window.dispatchEvent(new Event('fixture:push')));
   await suggestions.first().waitFor({state:'detached'});
   const tableKey=id(104);
   const position=await page.evaluate(key=>window.RestoLiveFloor.layout().pos[key],tableKey);
   connectedService.revision++;
   await page.evaluate(()=>{window.__opsChange='renumbered';window.dispatchEvent(new Event('fixture:push'))});
   await floor.getByRole('button',{name:/T44 · 2 places/}).waitFor();
   assert.deepEqual(await page.evaluate(key=>window.RestoLiveFloor.layout().pos[key],tableKey),position);
   await context.setOffline(true);
   await waitFloorSource(floor,'Service réel · données à actualiser');
   await context.setOffline(false);
   await waitFloorSource(floor,'Service réel · synchronisé');
   await floor.locator('#navEdit').click();
   assert.equal(await floor.locator('#rankTemplateName').count(),0,'Les modèles réels ne font plus partie de Disposition');
   assert.equal(await floor.locator('#eSaveDemo').count(),0);
   await floor.locator('[data-nav="floor"]').click();
   await toggleFloorSource(floor);
   await waitFloorSource(floor,'Simulation · données fictives');
   await floor.locator('#navEdit').click();
   await floor.locator('#newW').fill('Camille');
   await floor.locator('#addW').click();
   await floor.locator('#rankTemplateName').fill('Équipe du soir');
   await floor.locator('#saveRankTemplate').click();
   await floor.locator('#loadRankTemplate').click();
   await floor.locator('#useRanks').click();
   assert.equal(await floor.locator('#eSaveDemo').count(),1);
   await floor.locator('[data-nav="floor"]').click();
   await floor.locator('#meBtn').click();
   await floor.getByRole('menuitemradio',{name:/Voir comme Camille/}).waitFor();
   await floor.locator('#meBtn').click();
   await toggleFloorSource(floor);
   await waitFloorSource(floor,'Service réel · synchronisé');
  }
  await floor.locator('[data-nav="quit"]').click();
  await floor.waitFor({state:'hidden'});
  await page.goBack();
  await floor.waitFor();
  await waitFloorSource(floor,'Service réel · synchronisé');
  if (width === 1440) {
   await floor.locator('[data-nav="rush"]').click();
   await express(page).waitFor();
   await page.goBack();
   await express(page).waitFor({state:'hidden'});
   await floor.waitFor();
  }
  await page.evaluate(()=>{
   window.RestoNotificationContext=null;
   window.dispatchEvent(new Event('restomanager:notification-context'));
  });
  await floor.waitFor({state:'hidden'});
  assert.equal(await floor.count(),0);
  assert.equal(await page.evaluate(()=>window.RestoLiveFloor.open()),false);
  await context.close();
  console.log('PASS Live Floor synchronisation simulée, simulation, thème, navigation et révocation '+width);
 }
 for (const role of ['unknown',null]) {
  const context=await newContext(1440);
  const page=await newPage(context,role,tenantA,null,'#live-floor');
  await page.waitForURL(/#tables$/);
  assert.equal(await page.evaluate(()=>window.RestoScreens.request('live-floor')),false);
  assert.equal(await page.evaluate(()=>window.RestoLiveFloor.simulate(true)),false);
  assert.ok(await page.locator('#rmLiveFloor').isHidden());
  await context.close();
 }
 for (const {role,change,published} of [{role:'fb_admin',change:'empty',published:false},{role:'fb_admin',change:null,published:true}]) {
  const context=await newContext(1440,{published});
  const page=await newPage(context,role,tenantA,change,'#live-floor');
  if (published) {
   await page.waitForURL(/#tables$/);
   assert.equal(await page.evaluate(()=>window.RestoLiveFloor),undefined);
  } else {
   const floor=page.locator('#rmLiveFloor');
   await waitFloorSource(floor,'Service réel · synchronisé');
   assert.ok(!(await floor.innerText()).includes('Durand'));
  }
  await context.close();
 }
 assert.deepEqual(writes,[]);
 assert.deepEqual(external,[]);
 assert.deepEqual(errors,[]);
 console.log('PASS Live Floor profils refusés, service vide, canal MAIN simulé, aucun appel d’écriture');
}

async function testPassageFirstSlot(){
 ops05State=ops05.service();ops05Calls=[];
 assert.equal(ops05State.fixture.covers,192);
 for(const table of ops05State.tables)table.active=table.number===7;
 const reservation=ops05State.reservations.find(row=>row.client==='Limite exacte T7');
 reservation.time='19:15';
 ops05State.clock=ops05.at('20:30');
 const contexts=await Promise.all([1440,834,834].map(width=>newContext(width)));
 try{
  const [floor,expressPage,reception]=await Promise.all([
   newPage(contexts[0],'fb_admin',tenantA,'ops051','#live-floor'),
   newPage(contexts[1],'fb_admin',tenantA,'ops051'),
   newPage(contexts[2],'reception',tenantA,'ops051','#live-floor')
  ]);
  await Promise.all([floor,expressPage].map(page=>page.evaluate(()=>{window.__trackPassage=true;})));
  await floor.locator('#rmLiveFloor').getByRole('button',{name:'Passage sans réservation',exact:true}).click();
  await enter(expressPage);
  await express(expressPage).getByRole('button',{name:'Passage',exact:true}).click();
  const panels=[floor,expressPage].map(page=>express(page).getByRole('region',{name:'Passage express'}));
  for(const panel of panels){
   await panel.getByLabel('Couverts',{exact:true}).fill('4');
   await panel.getByText('Premier créneau compatible : 20:45', {exact:false}).waitFor();
   assert.equal(await panel.getByRole('button',{name:/Installer/}).count(),0);
  }
  const legacy=await newPage(contexts[1],'fb_admin',tenantA,null,'#passages');
  await legacy.locator('#walkinForm').waitFor({state:'visible',timeout:5000});
  assert.equal(await legacy.locator('#passages [data-action=open-service-passage]').isVisible(),false);
  await legacy.close();
  const regular=await newPage(contexts[1],'fb_admin',tenantA,'ops051','#passages');
  await regular.evaluate(()=>{window.__trackPassage=true;});
  const opening=regular.locator('[data-screen=passages]').getByRole('button',{name:'Passage sans réservation',exact:true});
  await opening.waitFor({timeout:5000});
  assert.equal(await regular.locator('#walkinForm').isVisible(),false,'l’ancien formulaire ne doit pas proposer un autre moteur');
  await opening.click({timeout:5000});
  const regularPanel=express(regular).getByRole('region',{name:'Passage express'});
  await regularPanel.getByLabel('Couverts',{exact:true}).fill('4');
  await regularPanel.getByText('Premier créneau compatible : 20:45',{exact:false}).waitFor();
  assert.equal(await regularPanel.getByRole('button',{name:/Installer/}).count(),0);
  assert.equal(await reception.evaluate(()=>window.RestoExpressFloor.ready()),false);
  assert.equal(await reception.locator('#rmLiveFloor').getByRole('button',{name:/^Passage/}).count(),0);
  assert.deepEqual(ops05Calls,[]);
  assert.deepEqual(writes,[]);
  await floor.screenshot({path:path.join(out,'passage-premier-creneau-live-floor.png'),animations:'disabled'});
  await expressPage.screenshot({path:path.join(out,'passage-premier-creneau-coup-de-feu.png'),animations:'disabled'});
  await contexts[0].setOffline(true);
  await panels[0].getByText('Synchronisation indisponible', {exact:false}).waitFor();
  assert.equal(await panels[0].getByText('Premier créneau compatible', {exact:false}).count(),0);
  await expressPage.clock.setFixedTime(new Date(ops05.at('20:45')));
  await expressPage.evaluate(()=>dispatchEvent(new Event('fixture:push')));
  const table=panels[1].locator('[data-passage-tables] [data-action=walk-table][data-value="7"]');
  await table.click();
  assert.deepEqual(ops05Calls,[]);
  reservation.status='seated';
  ops05State.revision++;
  await panels[1].getByRole('button',{name:'Installer 4 couverts en T7'}).click();
  await panels[1].getByText('Aucune disponibilité compatible pour ce service.',{exact:true}).waitFor();
  ops05State.clock=ops05.at('23:50');
  ops05State.dinnerEnd='00:45:00';
  reservation.status='reserved';reservation.time='22:45';
  const wave=ops05State.reservations.find(row=>row.time==='23:06'&&row.tables.includes(7));
  wave.status='released';
  const overnight=await newPage(contexts[1],'fb_admin',tenantA,'ops051');
  await overnight.evaluate(()=>{window.__trackPassage=true;});
  await enter(overnight);
  await express(overnight).getByRole('button',{name:'Passage',exact:true}).click();
  const latePanel=express(overnight).getByRole('region',{name:'Passage express'});
  await latePanel.getByLabel('Couverts',{exact:true}).fill('4');
  await latePanel.getByText('Premier créneau compatible : 00:15 demain.',{exact:false}).waitFor();
  assert.equal(await latePanel.getByRole('button',{name:/Installer/}).count(),0);
  assert.deepEqual(ops05Calls,[]);
  assert.deepEqual(writes,[]);
  assert.deepEqual(external,[]);
  assert.deepEqual(errors,[]);
 }finally{await Promise.all(contexts.map(context=>context.close()));}
 console.log('PASS Passage : parité Live Floor / Coup de feu, minuit, Réception, synchronisation et conflit au clic sans écriture');
}

async function testLiveFloorService(){
 ops05State=ops05.service();ops05Calls=[];
 assert.deepEqual([ops05State.fixture.covers,ops05State.reservations.length,ops05State.tables.length],[192,49,24]);
 const contexts=await Promise.all([390,834,1440].map(width=>newContext(width)));
 try{
  const [restaurant,reception,other]=await Promise.all([
   newPage(contexts[0],'fb_admin',tenantA,'ops051','#live-floor'),
   newPage(contexts[1],'reception',tenantA,'ops05','#live-floor'),
   newPage(contexts[2],'fb_admin',tenantB,null,'#live-floor')
  ]);
  const floor=page=>page.locator('#rmLiveFloor');
  const table=(page,n)=>floor(page).getByRole('button',{name:new RegExp(`^T${n} ·`)});
  const openBooking=async label=>{
   await floor(restaurant).getByRole('button',{name:new RegExp('Consulter .*'+label)}).click();
   await floor(restaurant).getByRole('button',{name:'Ouvrir le placement'}).click();
  };
  const view=express(restaurant);
  await waitFloorSource(floor(restaurant),'Service réel · synchronisé');
  await waitFloorSource(floor(reception),'Service réel · lecture seule');
  await table(reception,4).press('Enter');
  assert.equal(await floor(reception).locator('[data-service],[data-service-booking]').count(),0);
  assert.ok(await floor(reception).locator('#navEdit').isHidden());
  assert.equal(await reception.evaluate(()=>window.RestoLiveFloor.simulate(true)),false);
  assert.equal(await reception.evaluate(()=>window.RestoExpressFloor.ready()),false);

  await table(other,4).waitFor();
  assert.equal(await floor(other).getByText(/Prioritaire fictif/).count(),0);
  await other.evaluate(()=>{window.RestoLiveFloorSnapshotScope='["fixture-ops-a","fixture-ops-a-user"]';dispatchEvent(new Event('restomanager:supabase-snapshot'));});
  await table(other,4).waitFor({state:'detached'});

  await floor(restaurant).getByRole('button',{name:/Consulter .*Prioritaire fictif/}).click();
  assert.equal(await floor(restaurant).locator('[data-rec]').count(),2);
  await floor(restaurant).getByRole('button',{name:'Ouvrir le placement'}).click();
  await view.getByRole('button',{name:'Préparer une permutation'}).click();
  await view.locator('[data-all-tables] [data-action=choose][data-value="3"]').click();
  const swap=view.getByRole('button',{name:'Permuter sans installer 501 en T3'});
  await swap.waitFor();
  ops05State.revision++;
  await restaurant.evaluate(()=>dispatchEvent(new Event('fixture:push')));
  await swap.waitFor({state:'hidden'});
  assert.equal(ops05Calls.length,0);
  await view.locator('[data-all-tables] [data-action=choose][data-value="3"]').click();
  await swap.click();
  await view.getByText('réaffectation enregistrée en T3.',{exact:true}).waitFor();
  await view.getByRole('button',{name:'Retour au plan'}).click();
  await table(restaurant,3).waitFor();
  assert.equal(await restaurant.evaluate(()=>window.RestoScreens.current()),'live-floor');

  await openBooking('Fusion prévue fictive');
  await view.locator('[data-suggestions] [data-action=choose][data-value="11,12"]').click();
  await view.locator('[data-install] button').click();
  await view.getByText('installation enregistrée en T11 + T12.',{exact:true}).waitFor();
  await view.getByRole('button',{name:'Retour au plan'}).click();
  await floor(restaurant).getByRole('button',{name:/^T11 · .*Installée/}).waitFor();
  await reception.evaluate(()=>dispatchEvent(new Event('fixture:push')));
  await floor(reception).getByRole('button',{name:/^T11 · .*Installée/}).waitFor();

  await table(restaurant,7).press('Enter');
  await floor(restaurant).getByRole('button',{name:'Passage',exact:true}).click();
  await view.getByRole('button',{name:'Installer 2 couverts en T7'}).click();
  await view.getByText('passage installé en T7.',{exact:true}).waitFor();
  await view.getByRole('button',{name:'Retour au plan'}).click();
  await toggleFloorSource(floor(restaurant));
  await waitFloorSource(floor(restaurant),'Simulation · données fictives');
  assert.equal(await floor(restaurant).locator('[data-service],[data-service-booking]').count(),0);
  assert.equal(ops05Calls.length,3);
  assert.deepEqual(writes,[]);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
 }finally{await Promise.all(contexts.map(context=>context.close()));}
 console.log('PASS Live Floor RM-OPS-05 : 192 couverts, 49 dossiers, 24 tables, conflit, fusion, passage, établissement, rôles et simulation');
}

async function testLiveFloorRelease(fixedTime=time){
 releaseStatus='seated';releaseVersion=id(4215);releaseOwner=null;releaseWrites=releaseAttempts=0;
 const context=await newContext(1024,{height:768,touch:true,mobile:false});
 try{
  const page=await newPage(context,'fb_admin',tenantA,fixedTime===time?'quick-release':'quick-release-midnight','#live-floor',origin,fixedTime);
  const floor=page.locator('#rmLiveFloor'),view=express(page);
  const full=()=>page.evaluate(()=>Boolean(document.fullscreenElement));
  await waitFloorSource(floor,'Service réel · synchronisé');
  await floor.getByRole('button',{name:'Plan en plein écran',exact:true}).tap();
  await page.waitForFunction(()=>Boolean(document.fullscreenElement));
  // Entering fullscreen moves focus to its exit button on the next frame; Enter sent before that would leave fullscreen.
  await page.waitForFunction(()=>document.getElementById('rmLiveFloor').shadowRoot.activeElement?.id==='fullExit');
  await floor.getByRole('button',{name:/^T4 · .*Départ à vérifier/}).press('Enter',{timeout:6000});
  await floor.getByRole('button',{name:'Gérer l’installation'}).click();
  const release=view.getByRole('button',{name:'Libérer T4',exact:true});
  let native=0;
  page.on('dialog',async dialog=>{native++;await dialog.dismiss();});
  const confirm=page.getByRole('alertdialog',{name:'Libérer T4 ?'});
  await release.click();
  await confirm.waitFor({timeout:3000});
  assert.equal(await full(),true);
  await confirm.getByRole('button',{name:'Annuler',exact:true}).click();
  await confirm.waitFor({state:'hidden'});
  assert.equal(releaseAttempts,0);
  await release.click();
  await confirm.waitFor({timeout:3000});
  releaseVersion=id(4216);
  await page.evaluate(()=>dispatchEvent(new Event('fixture:push')));
  await page.waitForFunction(version=>window.RestoSharedReservations.some(row=>row.editVersion===version),releaseVersion,{timeout:4000});
  await confirm.getByRole('button',{name:'Libérer T4',exact:true}).click();
  await view.getByText('Le service a changé. Vérifiez la table avant de la libérer.',{exact:true}).waitFor({timeout:4000});
  assert.equal(releaseAttempts,0,'aucune libération avec un instantané devenu obsolète');
  await release.click();
  await confirm.getByRole('button',{name:'Libérer T4',exact:true}).click();
  assert.equal(native,0);
  await view.getByText('T4 libérée.',{exact:true}).waitFor();
  await view.getByRole('button',{name:'Retour au plan'}).click();
  await floor.getByRole('button',{name:/^T4 · .*Libre/}).waitFor();
  await floor.locator('#fullExit').waitFor({timeout:3000});
  assert.equal(await full(),true);
  assert.equal(releaseWrites,1);
  assert.deepEqual(writes,[]);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
 }finally{await context.close();}
 console.log('PASS Live Floor : annulation et confirmation d’une libération'+(fixedTime===time?'':' après minuit (heure de Paris)'));
}

// RM-LIVEFLOOR-UX-TABLET : plan prioritaire sur tablette, portrait et paysage, téléphone et PC.
// LF_TABLET_BEFORE=1 mesure seulement (référence avant modification, mêmes données fictives).
async function testTabletTouchService(){
 for(const [w,h] of [[1024,768],[1280,800],[1376,946]]){
  ops05State=ops05.service();ops05Calls=[];
  const ctx=await newContext(w,{height:h,touch:true});
  // Exercise native fullscreen and the no-API path with identical fictional service data.
  if(w!==1024)await ctx.addInitScript(()=>Object.defineProperty(document,'fullscreenEnabled',{value:false}));
  try {
   const p=await newPage(ctx,'fb_admin',tenantA,'ops051','#live-floor');
   const floor=p.locator('#rmLiveFloor'),plan=floor.locator('#plan'), drawer=floor.locator('#drawerBtn');
   await waitFloorSource(floor,'Service réel · synchronisé');
   const vb=async()=>String(await plan.getAttribute('viewBox')).split(/\s+/).map(Number);
   const occupying=await floor.locator('#plan [role="button"][aria-label$=" · Installée"]').count();
   assert.ok(occupying>=1,'la fixture doit présenter une table occupée');
   const box=await plan.boundingBox();
   assert.ok(box.width*box.height>w*h*0.65,'le plan doit dominer la tablette paysage');
   await drawer.tap();
   await floor.getByRole('button',{name:/Consulter .*Arrivé fictif/}).tap();
   await p.waitForFunction(()=>document.querySelector('#rmLiveFloor').shadowRoot.querySelector('#lf').dataset.drawer==='closed');
   await floor.locator('#arrival [data-service-booking]').waitFor();
   await floor.locator('#arrival button').filter({hasText:'Fermer'}).first().count()
    .then(async count=>{if(count)await floor.locator('#arrival button').filter({hasText:'Fermer'}).first().tap();});
   // La sélection d'une salle se fait au toucher. Enchaîner le vrai pan et le vrai pincement.
   await floor.locator('#rooms [data-room]').filter({hasText:'Salon'}).tap();
   await p.waitForTimeout(600);
   const beforePan=await vb();
   const b=await plan.boundingBox();
   const center={x:Math.round(b.x+b.width*.49),y:Math.round(b.y+b.height*.57)};
   const cdp=await ctx.newCDPSession(p);
   const touch=(type,points)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points});
   await touch('touchStart',[{...center,id:1}]);
   await touch('touchMove',[{x:center.x+65,y:center.y+25,id:1}]);
   await touch('touchEnd',[]);
   const pan=await vb();
   assert.notDeepEqual(pan,beforePan,'le glissement doit déplacer le plan');
   const first=[{x:center.x-28,y:center.y,id:1},{x:center.x+28,y:center.y,id:2}];
   const wide=[{x:center.x-80,y:center.y,id:1},{x:center.x+80,y:center.y,id:2}];
   await touch('touchStart',first);
   await touch('touchMove',wide);
   await touch('touchEnd',[]);
   const zoom=await vb();
   assert.ok(zoom[2]<pan[2],'pincer doit agrandir le plan et non le navigateur');
   assert.equal(await p.evaluate(()=>visualViewport.scale),1,'le navigateur reste à zoom 100 %');
   // ResizeObserver peut suivre la rotation d'une trame ou être réveillé par le rendu.
   // Le cadrage manuel est le centre et l'échelle, non la hauteur brute du viewBox.
   const geometry=()=>plan.evaluate(el=>({vb:el.getAttribute('viewBox').split(/\s+/).map(Number),
    width:el.clientWidth,height:el.clientHeight}));
   const manual=await geometry();
   const centerOf=({vb:[x,y,vw,vh]})=>[x+vw/2,y+vh/2];
   const sameFraming=(actual,reason)=>{
    const ratio=manual.vb[2]/manual.width;
    const [x,y]=centerOf(manual);
    const expected=[x-actual.width*ratio/2,y-actual.height*ratio/2,
     actual.width*ratio,actual.height*ratio];
    assert.ok(actual.vb.every((value,i)=>Math.abs(value-expected[i])<0.5),
     reason+': '+JSON.stringify({actual,expected}));
   };
   const laidOut=()=>p.waitForFunction(()=>{
    const el=document.querySelector('#rmLiveFloor').shadowRoot.querySelector('#plan');
    const {width,height}=el.viewBox.baseVal;
    return el.clientWidth>0&&el.clientHeight>0&&width>0&&Math.abs(height*el.clientWidth/width-el.clientHeight)<1;
   });
   await p.setViewportSize({width:h,height:w});
   await laidOut();
   const rotated=await geometry();
   assert.notEqual(rotated.width,manual.width,'le plan tourne réellement');
   sameFraming(rotated,'la rotation conserve le centre et l’échelle');
   const count=floor.locator('#drawerN');
   const beforeArrivals=Number(await count.innerText());
   ops05State.reservations.find(row=>row.client==='Arrivé fictif').status='released';
   ops05State.revision++;
   await p.evaluate(()=>window.dispatchEvent(new Event('fixture:push')));
   await count.filter({hasText:new RegExp('^'+(beforeArrivals-1)+'$')}).waitFor();
   await laidOut();
   sameFraming(await geometry(),'la mise à jour appliquée conserve le cadrage manuel');
   await p.setViewportSize({width:w,height:h});
   await floor.locator('#zfull').tap();
   await floor.locator('#fullExit').waitFor();
   const tools=floor.getByRole('button',{name:'États et repères',exact:true});
   const planTools=floor.locator('#ov'), foot=floor.locator('#legend');
   await tools.waitFor({timeout:4000});
   await planTools.waitFor({state:'hidden',timeout:4000});
   await foot.waitFor({state:'hidden',timeout:4000});
   assert.equal(await p.evaluate(()=>!!document.fullscreenElement),w===1024);
   const screen=async()=>plan.evaluate(el=>{
    const r=el.getBoundingClientRect();
    return {x:r.x,y:r.y,w:r.width,h:r.height,vw:innerWidth,vh:innerHeight};
   });
   const fullBox=await screen();
   assert.ok(Math.abs(fullBox.x)<=1&&Math.abs(fullBox.y)<=1&&fullBox.w>=fullBox.vw-2&&fullBox.h>=fullBox.vh-2,
    'le plan occupe tout le cadre disponible : '+JSON.stringify(fullBox));
   await p.screenshot({path:path.join(out,'livefloor-cinema-'+w+'x'+h+'.png'),animations:'disabled'});
   console.log('PASS plein cadre cinéma '+w+'×'+h+' '+JSON.stringify(fullBox));
   await tools.tap();
   await foot.waitFor();
   assert.equal(await planTools.isVisible(),false,'salles et affichage restent dans la barre, sans second jeu de boutons');
   assert.equal(await tools.getAttribute('aria-expanded'),'true');
   assert.deepEqual(await screen(),fullBox,'les outils flottent au-dessus du plan');
   await tools.tap();
   await foot.waitFor({state:'hidden'});
   await floor.locator('#fullRoom').selectOption({label:'Salle principale'});
   await drawer.tap();
   await floor.getByRole('button',{name:'Masquer le panneau',exact:true}).waitFor();
   assert.deepEqual(await screen(),fullBox,'les arrivées ne réduisent pas le plan');
   await floor.getByRole('button',{name:'Masquer le panneau',exact:true}).tap();
   await floor.locator('#fullExit').tap();
   await tools.waitFor({state:'hidden'});
   await floor.locator('#fullExit').waitFor({state:'hidden'});
   await floor.locator('#rooms [data-room]').filter({hasText:'Salle principale'}).tap();
   await p.waitForTimeout(600);
   await floor.getByRole('button',{name:/^T7 · .*Libre/}).tap();
   await floor.getByRole('button',{name:'Passage',exact:true}).tap();
   const sheet=express(p);
   await sheet.getByRole('button',{name:'Installer 2 couverts en T7'}).waitFor();
   await sheet.getByRole('button',{name:'Retour au plan'}).tap();
   await floor.getByRole('button',{name:/^T7 · .*Libre/}).waitFor();
   assert.equal(ops05Calls.length,0,'retour au plan avant confirmation : aucune écriture');
   console.log('PASS gestes de service ' + w + '×' + h + ' : arrivée, cadrage, pincement réel émulé, rotation, plein écran');
  } finally {await ctx.close();}
 }
 assert.deepEqual(errors,[]);
}

async function testMobileHeader(){
 for(const [width,height,touch,mobile,phone] of [
  [320,640,true,true,true],[390,844,true,true,true],[844,390,true,true,true],
  [834,1194,true,false,false],[1440,900,false,false,false]
 ]){
  ops05State=ops05.service();ops05Calls=[];
  const ctx=await newContext(width,{height,touch,mobile});
  try {
   const page=await newPage(ctx,'fb_admin',tenantA,'ops051','#live-floor');
   const floor=page.locator('#rmLiveFloor'), header=floor.locator('header.top'), button=floor.locator('#meBtn'), menu=floor.locator('#menu');
   const src=floor.locator('#srcBtn');
   await src.filter({hasText:'Service réel · synchronisé'}).waitFor({state:'attached'});
   if(!phone){assert.ok(await src.isVisible());continue;}
   const style=await header.evaluate(el=>({bg:getComputedStyle(el).backgroundColor,top:el.getBoundingClientRect().top}));
   assert.notEqual(style.bg,'rgba(0, 0, 0, 0)','l’en-tête est opaque même pendant le défilement');
   assert.ok(await src.isHidden());
   const m=await button.boundingBox();
   assert.ok(m.x+m.width>=width-14 && m.y<24 && m.height>=44,'menu RM en haut à droite');
   await floor.locator('#lf').evaluate(el=>{el.scrollTop=220;});
   if(width<height) assert.ok(await floor.locator('#lf').evaluate(el=>el.scrollTop)>0,'la vue portrait défile vraiment');
   assert.equal(await header.evaluate(el=>Math.round(el.getBoundingClientRect().top)),Math.round(style.top));
   await button.click();
   const b=await menu.boundingBox();
   assert.ok(b.x>=0&&b.y>=0&&b.x+b.width<=width&&b.y+b.height<=height,'menu entièrement visible');
   await menu.getByRole('button',{name:/Ouvrir la simulation/}).click();
   await floor.getByText('Simulation · données fictives',{exact:true}).filter({visible:true}).waitFor();
   await button.click();
   await menu.getByRole('button',{name:/Revenir au service réel/}).click();
   await src.filter({hasText:'Service réel · synchronisé'}).waitFor({state:'attached'});
   assert.equal(ops05Calls.length,0);
   await page.screenshot({path:path.join(out,'lf15-mobile-'+width+'x'+height+'.png'),animations:'disabled'});
  }finally{await ctx.close();}
 }
 ops05State=ops05.service();
 const ctx=await newContext(390,{height:844,touch:true,mobile:true});
 try {
  const page=await newPage(ctx,'reception',tenantA,'ops05','#live-floor');
  const floor=page.locator('#rmLiveFloor');
  await floor.locator('#meBtn').click();
  assert.equal(await floor.locator('#menu [data-sp=source]').count(),0);
  assert.equal(await page.evaluate(()=>window.RestoLiveFloor.simulate(true)),false);
 }finally{await ctx.close();}
 assert.deepEqual(errors,[]);
 console.log('PASS bandeau opaque en défilement, menu RM en haut à droite, simulation rangée, Réception inchangée et tablette/PC préservés');
}

// Le plan Live Floor reconstruit ses nœuds SVG à chaque rendu (événements de synchronisation, animation
// d'ajustement) : boundingBox() renvoie null sur un nœud détaché entre résolution et mesure. On mesure
// donc la géométrie stabilisée : deux lectures consécutives identiques d'un nœud visible.
async function settledBox(locator,timeout=5000){
 const end=Date.now()+timeout;let prev=null,last=null;
 while(Date.now()<end){
  last=await locator.boundingBox();
  if(last&&prev&&['x','y','width','height'].every(k=>Math.abs(last[k]-prev[k])<.5))return last;
  prev=last;await locator.page().waitForTimeout(80);
 }
 throw new Error('géométrie instable ou cible invisible après '+timeout+' ms : '+JSON.stringify(last));
}

async function testRushRoomFocus(){
 for(const [width,height] of [[1024,768],[1280,800]]){
  ops05State=ops05.service();ops05Calls=[];
  const ctx=await newContext(width,{height,touch:true,mobile:false});
  try{
   if(width===1280)await ctx.addInitScript(()=>Object.defineProperty(document,'fullscreenEnabled',{value:false}));
   const p=await newPage(ctx,'fb_admin',tenantA,'ops051','#live-floor');
   const f=p.locator('#rmLiveFloor'),plan=f.locator('#plan'),table=f.getByRole('button',{name:/^T7 · .*Libre/});
   await waitFloorSource(f,'Service réel · synchronisé');
   const count=f.locator('#drawerN'),initialCount=await count.innerText(),all=await settledBox(table);
   await f.getByRole('button',{name:'Plan en plein écran',exact:true}).tap();
   const picker=f.getByRole('combobox',{name:'Salle affichée'});
   await picker.waitFor({timeout:3000});
   assert.equal(await picker.locator('option:checked').innerText(),'Salle principale');
   await p.waitForTimeout(600);
   const fit=await settledBox(table);
   assert.ok(fit.width>=44&&fit.height>=44&&fit.width>all.width,'la cible de T7 grandit dans la salle ciblée');
   const iso=await plan.getAttribute('viewBox');
   await picker.selectOption({label:'Salon'});
   await p.waitForTimeout(600);
   assert.notEqual(await plan.getAttribute('viewBox'),iso);
   assert.equal(await table.count(),0,'les cibles des salles hors cadre ne sont pas actionnables');
   await picker.selectOption({label:'Toutes les salles'});
   await table.waitFor();
   assert.equal(await count.innerText(),initialCount);
   assert.deepEqual(ops05Calls,[]);
   assert.deepEqual(writes,[]);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
   console.log('PASS Salle tactile '+width+'×'+height+' : '+Math.round(all.width)+' → '+Math.round(fit.width)+' px');
  }finally{await ctx.close();}
 }
}

async function testFullscreenServiceModes(){
 for (const [width,height,touch,mobile,mayEdit] of [
  [390,844,true,true,false],[956,440,true,true,false],[834,1194,true,false,false],
  [1024,768,true,false,true],[1440,900,false,false,true]
 ]) {
  ops05State=ops05.service();ops05Calls=[];
  const context=await newContext(width,{height,touch,mobile});
  try {
   if(mobile) await context.addInitScript(()=>Object.defineProperty(document,'fullscreenEnabled',{value:false}));
   const page=await newPage(context,'fb_admin',tenantA,'ops051','#live-floor');
   const floor=page.locator('#rmLiveFloor'), plan=floor.locator('#plan'), expressView=express(page);
   await waitFloorSource(floor,'Service réel · synchronisé');
   await floor.getByRole('button',{name:'Plan en plein écran',exact:true}).click({timeout:3000});
   await floor.locator('#fullExit').waitFor();
   assert.equal(await floor.locator('#fullDisposition').isVisible(),mayEdit);
   const full = () => page.evaluate(()=>Boolean(document.fullscreenElement));
   assert.equal(await full(),!mobile,'plein écran natif ou repli choisi');
   await page.screenshot({path:path.join(out,'lf15-service-'+width+'x'+height+'.png'),animations:'disabled'});
   if(mobile){
    assert.notEqual(await floor.locator('#fullRoom').inputValue(),'all');
    await floor.locator('#drawerBtn').click();
    await floor.getByRole('button',{name:'Masquer le panneau',exact:true}).waitFor();
    await floor.getByRole('button',{name:'Masquer le panneau',exact:true}).click();
   }
   const search=floor.locator('[data-lfx-search-open]');
   if(await search.isVisible())await search.click();
   await floor.getByRole('searchbox',{name:'Rechercher'}).fill('T7');
   await floor.getByRole('searchbox',{name:'Rechercher'}).press('Enter');
   await floor.getByRole('button',{name:/^T7 · .*Libre/}).press('Enter');
   // La recherche recentre la table en douceur : le cadrage se relève une fois le mouvement fini.
   await plan.evaluate(async el=>{for(let last='';last!==el.getAttribute('viewBox');){last=el.getAttribute('viewBox');await new Promise(r=>setTimeout(r,120));}});
   const framing=await plan.getAttribute('viewBox');
   await floor.getByRole('button',{name:'Passage',exact:true}).click();
   await expressView.getByRole('button',{name:'Installer 2 couverts en T7'}).waitFor();
   assert.equal(await full(),!mobile,'le passage ne quitte pas le plein écran natif');
   if(width===1024){
    await expressView.getByRole('button',{name:'Installer 2 couverts en T7'}).click();
    await expressView.getByText('passage installé en T7.',{exact:true}).waitFor();
   }
   await expressView.getByRole('button',{name:'Retour au plan'}).click();
   await floor.locator('#fullExit').waitFor();
   assert.equal(await plan.getAttribute('viewBox'),framing,'même cadrage au retour');
   if(mayEdit){
    await floor.locator('#fullDisposition').click();
    await floor.locator('#fullService').waitFor();
    assert.ok(await floor.locator('#drawerBtn').isHidden());
    assert.equal(await floor.locator('[data-service]').count(),0);
    await page.screenshot({path:path.join(out,'lf15-disposition-'+width+'x'+height+'.png'),animations:'disabled'});
    if(width===1024){
     await page.setViewportSize({width:768,height:1024});
     await floor.locator('#fullService').waitFor({state:'hidden'});
     assert.ok(await floor.locator('#fullDisposition').isHidden());
     await page.setViewportSize({width,height});
     await floor.locator('#fullDisposition').click();
    }
    await floor.locator('#fullService').click();
    await floor.locator('#fullExit').waitFor();
   }
   await floor.locator('#fullExit').click();
   await floor.locator('#fullExit').waitFor({state:'hidden'});
   assert.equal(ops05Calls.length,width===1024?1:0,'la seule écriture fictive correspond au clic explicite');
  }finally{await context.close();}
 }
 const context=await newContext(1280,{height:800,touch:true});
 try {
  ops05State=ops05.service();
  const page=await newPage(context,'reception',tenantA,'ops05','#live-floor');
  const floor=page.locator('#rmLiveFloor');
  await waitFloorSource(floor,'Service réel · lecture seule');
  await floor.locator('#zfull').click();
  await floor.locator('#fullExit').waitFor();
  assert.ok(await floor.locator('#fullDisposition').isHidden());
  await floor.locator('#drawerBtn').click();
  await floor.getByRole('button',{name:/^Consulter /}).first().waitFor();
  assert.equal(await floor.locator('[data-service],[data-service-booking]').count(),0);
 }finally{await context.close();}
 assert.deepEqual(errors,[]);
 console.log('PASS plein écran Service tous supports, confirmation, cadrage, Disposition et Réception');
}

async function testTabletScope() {
 for (const [width,height,touch,mobile,tablet] of [
  [390,844,true,true,false],[1024,768,false,false,false],[1280,800,false,false,false],
  [1376,946,false,false,false],[1440,900,false,false,false],[1024,768,true,false,true],[1280,800,true,false,true],
  [1376,946,true,false,true],[956,440,true,true,true]
 ]) {
  ops05State=ops05.service();
  const context=await newContext(width,{height,touch,mobile});
  try {
   const page=await newPage(context,'fb_admin',tenantA,'ops051','#live-floor');
   const floor=page.locator('#rmLiveFloor');
   await waitFloorSource(floor,'Service réel · synchronisé');
   assert.equal(await floor.locator('#lf').getAttribute('data-lay'),tablet?'compact':'wide',width+' pointer '+touch);
   assert.equal(await floor.locator('#drawerBtn').isVisible(),tablet,width+' drawer '+touch);
   assert.equal(await floor.locator('#zfull').isVisible(),true,width+' fullscreen '+touch);
   if(mobile&&width>height){
    await floor.locator('#zfull').tap();
    await floor.locator('#fullExit').waitFor();
    assert.equal(await floor.locator('#toolsBtn').isVisible(),true,'Service plein écran sur le téléphone paysage');
    await floor.locator('#fullExit').tap();
   }
  } finally {await context.close();}
 }
 console.log('PASS portée tactile compacte conservée, plein écran accessible indépendamment');
}

async function testLiveFloorTablet(){
 const before=process.env.LF_TABLET_BEFORE==='1',tag=before?'before':'after',results=[];
 const views=[
  {name:'tablette-portrait-768',width:768,height:1024,touch:true},
  {name:'tablette-portrait-834',width:834,height:1194,touch:true},
  {name:'tablette-portrait-1024',width:1024,height:1366,touch:true},
  {name:'tablette-paysage-1024',width:1024,height:768,touch:true},
  {name:'tablette-paysage-1194',width:1194,height:834,touch:true},
  {name:'tablette-paysage-1280',width:1280,height:800,touch:true},
  {name:'telephone-390',width:390,height:844,touch:true,mobile:true},
  {name:'pc-1440',width:1440,height:900,touch:false}
 ];
 const tablet=view=>view.touch&&!view.mobile;
 for(const view of views){
  ops05State=ops05.service();ops05Calls=[];
  const context=await newContext(view.width,{height:view.height,touch:view.touch,mobile:Boolean(view.mobile),scale:view.name==='tablette-paysage-1024'?2:1});
  try{
   const page=await newPage(context,'fb_admin',tenantA,'ops051','#live-floor');
   const floor=page.locator('#rmLiveFloor');
   await waitFloorSource(floor,'Service réel · synchronisé');
   await page.waitForTimeout(700);
   const metrics=()=>floor.evaluate(host=>{
    const root=host.shadowRoot,box=s=>{const el=root.querySelector(s);if(!el||!el.getClientRects().length)return null;const r=el.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)};};
    const lf=root.querySelector('#lf'),overflow=[];
    for(const el of root.querySelectorAll('#lf *')){
     if(!el.getClientRects().length||el.closest('#plan,.tl,.side[inert],.kpis,.recs,.ov'))continue;
     const r=el.getBoundingClientRect();if(r.width&&(r.right>innerWidth+1||r.left<-1))overflow.push((el.id||el.className||el.tagName).toString().slice(0,40));
    }
    return {plan:box('#plan'),side:box('#side'),drawer:lf.dataset.drawer||null,lay:lf.dataset.lay||null,
     scroll:[lf.scrollWidth,lf.clientWidth,document.documentElement.scrollWidth,innerWidth],overflow:overflow.slice(0,5),viewBox:root.querySelector('#plan').getAttribute('viewBox')};
   });
   const start=await metrics();
   assert.ok(start.scroll[0]<=start.scroll[1]&&start.scroll[2]<=start.scroll[3],view.name+' débordement horizontal '+JSON.stringify(start.scroll));
   const shot=name=>page.screenshot({path:path.join(out,`livefloor-tablet-${tag}-${view.name}${name?'-'+name:''}.png`),animations:'disabled'});
   await shot('');
   const result={view:view.name,planArea:start.plan.w*start.plan.h,plan:start.plan,drawer:start.drawer};
   results.push(result);
   if(before)continue;
   assert.deepEqual(start.overflow,[],view.name+' éléments hors écran');
   if(tablet(view)){
    assert.equal(start.drawer,'closed',view.name);
    assert.equal(start.lay,'compact',view.name);
    const toggle=floor.locator('#drawerBtn');
    assert.ok(await toggle.isVisible());
    assert.match(await toggle.innerText(),/Arrivées\s*\d+/);
    // Cibles tactiles des commandes du plan : au moins 44 × 44 px.
    const small=await floor.evaluate(host=>[...host.shadowRoot.querySelectorAll('.ov button,.ovr button,.zoom button,.foot .chips button,.mode button')]
     .filter(el=>el.getClientRects().length).map(el=>el.getBoundingClientRect()).filter(r=>r.height<43.5||r.width<43.5).length);
    assert.equal(small,0,view.name+' cibles tactiles < 44 px');
    await toggle.click();
    await page.waitForTimeout(350);
    const opened=await metrics();
    assert.equal(opened.drawer,'open');
    assert.deepEqual(opened.plan,start.plan,'le panneau ne réduit pas le plan');
    assert.ok(opened.side&&opened.side.x+opened.side.w<=view.width+1);
    assert.ok(await floor.locator('#side [data-g]').first().isVisible());
    await shot('arrivees');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    assert.equal((await metrics()).drawer,'closed');
    assert.equal(await floor.evaluate(host=>host.shadowRoot.activeElement?.id),'drawerBtn');
   }else assert.equal(start.drawer,'fixed',view.name);
   // Cadrage de salle puis zoom manuel conservé quand l'état des réservations change.
   await floor.locator('#rooms [data-room]').filter({hasText:'Salon'}).click();
   await page.waitForTimeout(650);
   const framed=(await metrics()).viewBox;
   assert.notEqual(framed,start.viewBox,'cadrage sur la salle');
   await floor.locator('#zin').click();
   const zoomed=(await metrics()).viewBox;
   assert.notEqual(zoomed,framed);
   connectedService.revision++;
   ops05State.reservations[0].status='arrived';
   await page.evaluate(()=>window.dispatchEvent(new Event('fixture:push')));
   await page.waitForTimeout(500);
   assert.equal((await metrics()).viewBox,zoomed,'zoom manuel conservé après actualisation');
   if(tablet(view)){
    // Plein écran du plan avec sortie visible, même sans API native.
    await floor.locator('#zfit').click();
    await page.waitForTimeout(650);
    await floor.locator('#zfull').click();
    await page.waitForTimeout(500);
    const full=await metrics();
    const exit=floor.locator('#fullExit');
    assert.ok(await exit.isVisible());
    assert.equal(await floor.evaluate(host=>host.shadowRoot.activeElement?.id),'fullExit');
    assert.ok(full.plan.w*full.plan.h>start.plan.w*start.plan.h,'plein écran agrandit le plan');
    result.fullArea=full.plan.w*full.plan.h;
    await shot('plein-ecran');
    await exit.click();
    await page.waitForTimeout(400);
    assert.ok(await exit.isHidden());
    assert.equal(await floor.evaluate(host=>host.shadowRoot.activeElement?.id),'zfull');
   }else assert.ok(await floor.locator('#zfull').isVisible(),view.name+' accès au plein écran');
   if(view.name==='tablette-paysage-1024'||view.name==='tablette-portrait-768'){
    await floor.locator('#themeBtn').click();
    await page.waitForTimeout(300);
    await shot('sombre');
   }
   assert.equal(await page.evaluate(()=>Object.keys(localStorage).some(key=>key.startsWith('rm-livefloor-'))),false);
  }finally{await context.close();}
 }
 if(!before){
  // Réception : lecture seule conservée sur tablette, panneau consultable.
  const context=await newContext(1024,{height:768,touch:true});
  try{
   ops05State=ops05.service();
   const page=await newPage(context,'reception',tenantA,'ops05','#live-floor'),floor=page.locator('#rmLiveFloor');
   await waitFloorSource(floor,'Service réel · lecture seule');
   await floor.locator('#drawerBtn').click();
   assert.ok(await floor.getByRole('button',{name:/^Consulter /}).first().isVisible());
   assert.equal(await floor.locator('[data-service],[data-service-booking]').count(),0);
   assert.ok(await floor.locator('#navEdit').isHidden());
   await page.screenshot({path:path.join(out,'livefloor-tablet-after-reception-1024.png'),animations:'disabled'});
  }finally{await context.close();}
 }
 fs.writeFileSync(path.join(out,`livefloor-tablet-${tag}.json`),JSON.stringify(results,null,1));
 console.log(`PASS Live Floor tablette (${tag}) : `+JSON.stringify(results.map(r=>[r.view,r.planArea,r.fullArea||null])));
}

(async()=>{
 try{
  fs.mkdirSync(out,{recursive:true});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+server.address().port;
  const {makeSimulation}=await import('../../service-v3-express-simulation.mjs');rushFixture=makeSimulation();
  assert.equal(rushFixture.fixture.covers,200);
  browser=await chromium.launch(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{});
  if(process.argv.includes('--rm05-capacity-midnight')){await testCapacityInstallation(true);return;}
  if(process.argv.includes('--rm05-capacity')){await testCapacityInstallation();return;}
  if(process.argv.includes('--passage')){await testPassageFirstSlot();return;}
  if(process.argv.includes('--lf-rush-focus')){await testRushRoomFocus();return;}
  if(process.argv.includes('--lf-mobile-header')){await testMobileHeader();return;}
  if(process.argv.includes('--lf-fullscreen')){await testFullscreenServiceModes();return;}
  if(process.argv.includes('--lf-midnight')){await testLiveFloorRelease(new Date('2032-11-09T00:15:00+01:00'));return;}
  if(process.argv.includes('--lf-tablet-touch')){await testTabletTouchService();return;}
  if(process.argv.includes('--lf-tablet-scope')){await testTabletScope();return;}
  if(process.argv.includes('--lf-tablet')){await testLiveFloorTablet();return;}
  if(process.argv.includes('--lf440-future')){await testFutureGuestMarks();return;}
  if(process.argv.includes('--live-floor')){await testFutureGuestMarks();await testRushRoomFocus();await testMobileHeader();await testFullscreenServiceModes();await testTabletScope();await testLiveFloor();await testLiveFloorTablet();await testTabletTouchService();await testLiveFloorService();await testLiveFloorRelease();await testLiveFloorRelease(new Date('2032-11-09T00:15:00+01:00'));return;}
  if(process.argv.includes('--ops05')){await testOps05();await testOps051Connected();assert.deepEqual(writes,[]);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);return;}
  if(process.argv.includes('--arrivals')){await testArrivalCategories();assert.deepEqual(writes,[]);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);return;}
  if(process.argv.includes('--rush')){await measureRush();return;}
  if(process.argv.includes('--sheet')){await testSheetDismissal();assert.deepEqual(writes,[]);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);return;}
  if(process.argv.includes('--ops04')){
   for(const width of [390,834,1440])await testInstalledFiche(width);
   assert.deepEqual(writes,[]);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
   return;
  }
  for(const width of [360,390,768,834,1440]){
   const context=await newContext(width),page=await newPage(context),view=express(page);
   assert.deepEqual(await page.evaluate(()=>[window.scrollY,location.hash]),[0,'']);
   assert.equal(await page.locator('main .rmExpressLaunch').count(),0);
   await page.getByRole('link',{name:'Voir les tables',exact:true}).click();
   await page.waitForFunction(()=>scrollY>0);
   await page.evaluate(()=>window.RestoScreens.show('reservationForm'));
   const draft=page.locator('#bookingClient');await draft.fill('Brouillon fictif');
   await simulation(page);await select(page,'214');
   await view.getByRole('button',{name:'Je l’accompagne'}).click();
   await view.locator('[data-handoffs]').getByRole('button',{name:/Ch. 214/}).waitFor();
   await option(page,4);await view.getByText('Ch. 215 passera de T4 à T21.').waitFor();
   assert.equal(await view.locator('[data-suggestions] button').count(),2);
   await view.locator('[data-other-tables] summary').click();assert.ok(await view.locator('[data-all-tables] button').count()>10);
   if([390,834,1440].includes(width)){
    await tabs(page).getByRole('button',{name:'Verrière',exact:true}).click();
    await view.getByText('Aucune table configurée',{exact:true}).waitFor();
    assert.equal(await view.getByRole('button',{name:/Installer 214/}).count(),0);
    await view.getByText('Aucune proposition compatible dans Verrière.').waitFor();
    if(width===390)await page.screenshot({path:path.join(out,'express-salles-390.png'),fullPage:true,animations:'disabled'});
    const others=view.getByRole('button',{name:'Voir les autres salles'});
    await others.click();assert.ok(await tabs(page).getByRole('button',{name:'Toutes les salles',pressed:true}).evaluate(button=>button===document.activeElement));
    await tabs(page).getByRole('button',{name:'Salon',exact:true}).focus();await page.keyboard.press('Enter');
    assert.equal(await view.getByRole('searchbox').inputValue(),'214');
    assert.ok(await view.getByRole('heading',{name:/Dupont/}).isVisible());
    await option(page,16);
    await view.getByRole('button',{name:'Installer 214 en T16'}).waitFor();
    await view.getByText(/Salle principale → Salon/).waitFor();
    assert.ok(await view.locator('[data-room-change] .lucide-icon').isVisible());
    assert.equal(await view.locator('[data-floor]').getByRole('heading',{name:'Salle principale'}).count(),0);
    await validateAxe(page);
    if(width===834){
     await view.locator('[data-other-tables] summary').click();
     await page.screenshot({path:path.join(out,'express-salles-834.png'),fullPage:true,animations:'disabled'});
    }
    await tabs(page).getByRole('button',{name:'Toutes les salles'}).click();
    await option(page,4);
   }
   if(await view.locator('[data-other-tables]').evaluate(details=>details.open))await view.locator('[data-other-tables] summary').click();
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));
   await validateAxe(page);
   await page.screenshot({path:path.join(out,`express-${width}.png`),fullPage:true,animations:'disabled'});
   if(width===1440)await page.screenshot({path:path.join(out,'express-salles-1440.png'),fullPage:true,animations:'disabled'});
   if(width===834){
    await page.evaluate(()=>document.documentElement.dataset.theme='dark');await validateAxe(page);
    await page.screenshot({path:path.join(out,'express-834-sombre.png'),fullPage:true,animations:'disabled'});
    await page.evaluate(()=>document.documentElement.dataset.theme='light');
   }
   await view.getByRole('button',{name:'Mode complet',exact:true}).click();assert.equal(await draft.inputValue(),'Brouillon fictif');
   assert.ok(await page.locator(width<=900?'#mobileAccountToggle':'.sidebar .rmExpressLaunch').evaluate(button=>button===document.activeElement));
   await enter(page);
   const reopen=await page.evaluate(()=>{
    const root=document.querySelector('#rmExpress');
    const choose=root.querySelector('[data-suggestions] button[data-action=choose][data-value="4"]')||root.querySelector('[data-all-tables] button[data-action=choose][data-value="4"]');
    if(!choose||choose.disabled)throw Error('T4 requise');
    choose.focus();choose.click();const immediate=document.activeElement?.dataset.action;
    root.querySelector('[data-action=close]').click();
    const account=document.querySelector('#mobileAccountToggle');
    const mobile=getComputedStyle(account).display!=='none'&&account.getClientRects().length>0;
    if(mobile){account.click();document.querySelector('#mobileAccountMenu .rmExpressLaunch').click();}
    else document.querySelector('.sidebar .rmExpressLaunch').click();
    return {immediate,after:document.activeElement.id};
   });
   assert.equal(reopen.after,'rmExpressTitle');
   await page.clock.runFor(400);
   assert.equal(await page.evaluate(()=>document.activeElement.id),'rmExpressTitle');
   assert.equal(reopen.immediate,'install');
   await view.getByRole('button',{name:'Installer 214 en T4'}).click();
   await view.getByText('Simulation · installation enregistrée en T4.').waitFor();
   await select(page,'215');await view.locator('[data-suggestions]').getByRole('button',{name:/T21 Prévue/}).waitFor();
   await view.getByRole('button',{name:'Passage',exact:true}).click();
   if(width===834){
    const passage=view.getByRole('region',{name:'Passage express'});
    const guests=passage.getByRole('spinbutton',{name:'Couverts',exact:true});
    await guests.fill('3');
    await tabs(page).getByRole('button',{name:'Verrière',exact:true}).click();
    await passage.getByText('Aucune table compatible avec ce passage dans Verrière.').waitFor();
    assert.equal(await passage.getByRole('button',{name:/Installer/}).count(),0);
    await passage.getByRole('button',{name:'Voir les autres salles'}).click();
    assert.equal(await guests.inputValue(),'3');
    await guests.fill('2');
   }
   const recommended=view.locator('[data-passage-tables]').getByRole('button',{name:/^T16 /});
   if(await recommended.count())await recommended.click();
   else{
    await view.locator('[data-passage-details] summary').click();
    await view.locator('[data-passage-all]').getByRole('button',{name:/^T16 /}).click();
   }
   await view.getByRole('button',{name:'Installer 2 couverts en T16'}).click();
   await view.getByText('Simulation · passage installé en T16.').waitFor();
   await context.close();console.log(`PASS Express ${width} px : parcours 214/215, reprise, passage, axe, brouillon`);
  }

  const context=await newContext(834),a=await newPage(context),b=await newPage(context);
  await simulation(a);await simulation(b);
  await select(a,'214');await option(a,4);
  await select(b,'215');await option(b,4);
  await express(b).getByRole('button',{name:'Installer 215 en T4'}).click();
  await express(a).getByText(/Le placement a changé/).waitFor();
  assert.ok(await express(a).getByRole('heading',{name:/Ch. 214/}).isVisible());
  assert.equal(await express(a).getByRole('button',{name:'Installer 214 en T4'}).count(),0);
  await a.screenshot({path:path.join(out,'express-834-conflit.png'),fullPage:true,animations:'disabled'});
  await context.setOffline(true);await express(a).getByText(/Dernière vue en consultation/).waitFor();
  assert.ok(await express(a).getByRole('button',{name:'Passage',exact:true}).isDisabled());
  await context.setOffline(false);await express(a).getByRole('button',{name:'Passage',exact:true}).waitFor();
  assert.ok(await express(a).getByRole('heading',{name:/Ch. 214/}).isVisible());
  await context.close();console.log('PASS Express deux onglets : conflit, sélection préservée, coupure et retour');

  const staffContext=await newContext(834),restaurant=await newPage(staffContext),reception=await newPage(staffContext,'reception');
  await reception.locator('#mobileAccountToggle').click();
  assert.equal(await reception.getByRole('button',{name:'Mode Coup de feu',exact:true}).count(),0);
  const linked=await newPage(staffContext,'reception',tenantA,null,'#reservations');
  assert.deepEqual(await linked.evaluate(()=>[window.RestoScreens.current(),location.hash]),['reservations','#reservations']);
  await linked.close();
  await enter(restaurant);await select(restaurant,'214');
  const view=express(restaurant);await view.getByRole('heading',{name:/Dupont DEV fictif/}).waitFor();
  assert.ok(await view.getByRole('button',{name:'Aperçu passage',exact:true}).isEnabled());
  refreshed=true;
  await restaurant.evaluate(()=>dispatchEvent(new Event('fixture:push')));
  await view.getByRole('heading',{name:/Dupont après synchronisation/}).waitFor();
  assert.equal(await view.getByRole('searchbox').inputValue(),'214');
  assert.equal(await view.getByRole('button',{name:/Installer/}).count(),0);
  console.log('PASS Express lecture du snapshot et séparation Restaurant / Réception');

  const updatePlan=(page,mode)=>page.evaluate(mode=>{
   window.__opsChange=mode;dispatchEvent(new Event('fixture:push'));
  },mode);
  const floor=view.locator('[data-floor]');
  await tabs(restaurant).getByRole('button',{name:'Prestige',exact:true}).click();
  await floor.getByText('Aucune table configurée',{exact:true}).waitFor();
  assert.equal(await floor.locator('.rmExpressTile').count(),0);
  assert.equal(await tabs(restaurant).getByRole('button',{name:'Salle fermée'}).count(),0);
  await restaurant.screenshot({path:path.join(out,'express-salles-834-prestige.png'),fullPage:true,animations:'disabled'});
  await tabs(restaurant).getByRole('button',{name:'Salon',exact:true}).click();
  await floor.getByText(/1 table active \/ 2 tables configurées/).waitFor();
  assert.equal(await floor.locator('.rmExpressTile').count(),1);
  await staffContext.setOffline(true);await view.getByText(/Dernière vue en consultation/).waitFor();
  assert.ok(await tabs(restaurant).getByRole('button',{name:'Salon',pressed:true}).isVisible());
  await staffContext.setOffline(false);await view.locator('[data-sync]').getByText(/À jour/).waitFor();
  await tabs(restaurant).getByRole('button',{name:'Salon',pressed:true}).focus();
  await updatePlan(restaurant,'closed');
  await tabs(restaurant).getByRole('button',{name:'Toutes les salles',pressed:true}).waitFor();
  assert.ok(await tabs(restaurant).getByRole('button',{name:'Toutes les salles',pressed:true}).evaluate(button=>button===document.activeElement));
  assert.equal(await floor.getByRole('heading',{name:'Salon',exact:true}).count(),0);
  await updatePlan(restaurant,'single');
  await tabs(restaurant).getByRole('button',{name:'Prestige',exact:true}).waitFor({state:'hidden'});
  assert.equal(await tabs(restaurant).getByRole('button').count(),2);
  assert.equal(await view.getByRole('searchbox').inputValue(),'214');
  assert.ok(await view.getByRole('heading',{name:/Dupont après synchronisation/}).isVisible());
  await updatePlan(restaurant,null);
  await tabs(restaurant).getByRole('button',{name:'Prestige',exact:true}).waitFor();
  console.log('PASS Express salles actives, vide, désactivation Realtime, clavier, salle unique et reconnexion');

  const separate=await newPage(staffContext,'fb_admin',tenantB),otherView=express(separate);
  await enter(separate);await select(separate,'214');
  await otherView.getByRole('heading',{name:/Leroy DEV fictif/}).waitFor();
  assert.equal(await otherView.getByText(/Dupont/).count(),0);
  await otherView.getByText('Charge du service · 4 / 3 couverts',{exact:true}).waitFor();
  await view.getByText('Charge du service · 4 / 5 couverts',{exact:true}).waitFor();
  const tableFour=page=>express(page).locator('[data-floor] .rmExpressTile').filter({has:page.getByText('T4',{exact:true})});
  await openFloor(restaurant);
  await openFloor(separate);
  assert.match(await tableFour(restaurant).innerText(),/Prévue/);
  assert.match(await tableFour(separate).innerText(),/Installé déclaré/);

  await view.getByRole('button',{name:'Simuler un service'}).click();await select(restaurant,'214');
  await option(restaurant,4);await view.getByRole('button',{name:'Installer 214 en T4'}).click();
  await view.getByText('Simulation · installation enregistrée en T4.').waitFor();
  await select(restaurant,'215');await view.getByRole('button',{name:'Je l’accompagne'}).click();
  await tabs(restaurant).getByRole('button',{name:'Salon',exact:true}).click();
  await otherView.getByRole('button',{name:'Simuler un service'}).click();await select(separate,'214');
  await option(separate,4);await otherView.getByRole('button',{name:'Installer 214 en T4'}).waitFor();
  await restaurant.evaluate(tenant=>{
   window.__opsSnapshotTenant=window.__opsTenant;
   window.__opsTenant=tenant;
   window.RestoNotificationContext={...window.RestoNotificationContext,restaurantId:tenant,userId:tenant+'-user'};
   dispatchEvent(new Event('restomanager:notification-context'));
  },tenantB);
  await view.locator('[data-sync]').getByText('En attente des données').waitFor();
  assert.equal(await view.getByRole('searchbox').inputValue(),'');
  assert.equal(await tabs(restaurant).getByRole('button').count(),0);
  assert.doesNotMatch(await view.textContent(),/Dupont|Martin|4 \/ 5|215|Salon/);
  // A delayed snapshot from the old establishment and a mixed payload stay masked.
  const oldRevision=await restaurant.evaluate(()=>window.RestoServiceRevision);
  await updatePlan(restaurant,null);
  await restaurant.waitForFunction(({tenant,revision})=>window.RestoExpressSnapshotRestaurantId===tenant&&window.RestoServiceRevision!==revision,{tenant:tenantA,revision:oldRevision});
  assert.ok(await view.getByText('En attente des données').isVisible());
  assert.equal(await restaurant.evaluate(reservation=>window.RestoPlacement.preview(reservation,[4]).code,id(214)),'NOT_SYNCED');
  await restaurant.evaluate(()=>{window.__opsSnapshotTenant=null;});
  await updatePlan(restaurant,'mixed');
  await restaurant.waitForFunction(()=>window.RestoExpressSnapshotRestaurantId===null);
  assert.equal(await tabs(restaurant).getByRole('button').count(),0);
  await updatePlan(restaurant,null);
  await tabs(restaurant).getByRole('button',{name:'Toutes les salles',pressed:true}).waitFor();
  await select(restaurant,'214');
  await view.getByRole('heading',{name:/Leroy DEV fictif/}).waitFor();
  assert.match(await tableFour(restaurant).innerText(),/Installé déclaré/);
  assert.equal(await view.getByRole('button',{name:/Installer/}).count(),0);
  await staffContext.close();console.log('PASS Express deux établissements, mêmes salles et numéros, simulations isolées et changement de contexte');

  const tablet=await newContext(834),phone=await newContext(390);
  const [pupil,mobile]=await Promise.all([newPage(tablet,'fb_admin',tenantA,'rush'),newPage(phone,'fb_admin',tenantA,'rush')]);
  await pupil.evaluate(()=>window.RestoScreens.show('reservationForm'));
  const completeDraft=pupil.locator('#bookingClient');await completeDraft.fill('Brouillon de l’équipe');
  await Promise.all([enter(pupil),enter(mobile)]);
  await Promise.all([select(pupil,'214'),select(mobile,'215')]);
  const [shared,peer]=[express(pupil),express(mobile)];
  const t4=shared.locator('[data-suggestions]').getByRole('button',{name:/^T4 /});
  if(await t4.count())await t4.click();
  else{
   await shared.locator('[data-other-tables] summary').click();
   await shared.locator('[data-all-tables]').getByRole('button',{name:/^T4 /}).click();
  }
  await shared.getByText('Ch. 215 passera de T4 à T21.').waitFor();
  await option(mobile,4);
  await peer.getByText('Table proposée · T4').waitFor();
  for(const screen of [shared,peer])assert.equal(await screen.getByRole('button',{name:/Installer/}).count(),0);
  // An intervening change from a colleague invalidates both previews; the draft stays open.
  rushVersion++;
  await Promise.all([updatePlan(pupil,'rush'),updatePlan(mobile,'rush')]);
  for(const screen of [shared,peer])await screen.getByText(/Le placement a changé/).waitFor();
  await tabs(pupil).getByRole('button',{name:'Prestige',exact:true}).click();
  await shared.getByText('Aucune table configurée',{exact:true}).waitFor();
  await shared.getByRole('button',{name:'Voir les autres salles'}).click();
  await tabs(pupil).getByRole('button',{name:'Salon',exact:true}).click();
  await option(pupil,16);await shared.getByText(/Salle principale → Salon/).waitFor();
  await validateAxe(pupil);
  await pupil.screenshot({path:path.join(out,'express-integration-834-consultation.png'),fullPage:true,animations:'disabled'});
  rushTableMoved=true;await updatePlan(pupil,'rush');
  await shared.getByText(/Le placement a changé/).waitFor();
  assert.equal(await shared.getByText(/Salle principale → Salon/).isVisible(),false);
  await phone.setOffline(true);await peer.getByText(/Dernière vue en consultation/).waitFor();
  assert.ok(await peer.getByRole('button',{name:'Aperçu passage',exact:true}).isDisabled());
  await phone.setOffline(false);await peer.getByRole('button',{name:'Aperçu passage',exact:true}).click();
  const passagePreview=peer.getByRole('region',{name:'Passage express'});
  await passagePreview.getByRole('button',{name:/^T16 /}).click();
  assert.equal(await passagePreview.getByRole('button',{name:/Installer/}).count(),0);
  await shared.getByRole('button',{name:'Mode complet',exact:true}).click();
  assert.equal(await completeDraft.inputValue(),'Brouillon de l’équipe');
  await tablet.close();await phone.close();
  console.log('PASS Express + moteur : 200 couverts, téléphone et tablette, concurrence, panne, passage en aperçu et zéro écriture');
  for(const width of [390,834,1440])await testInstalledFiche(width);
  await testArrivalCategories();
  await testSheetDismissal();
  await testCoupDeFeu();
  await testPublishedSimulation();
  await testConnectedExpressService();
  connectedService.bookings.clear();
  await testVersionedOccupantsAndFusions();
  await testVersionedChain();
  await measureRush();
  await testOps05();
  await testOps051Connected();
  await testPassageFirstSlot();
  assert.deepEqual(writes,[]);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
 }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
// RM-DESIGN-01 : lisibilité pendant l'apparition, dans la même commande (package.json et workflows réservés).
if(!process.argv.includes('--live-floor'))process.on('exit',code=>{if(!code)process.exitCode=require('node:child_process').spawnSync(process.execPath,[...process.execArgv,path.join(__dirname,'rm-coupdefeu-contrast.cjs')],{stdio:'inherit'}).status??1;});
