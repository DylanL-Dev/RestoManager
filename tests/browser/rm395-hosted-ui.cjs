'use strict';
// Protected authentic UI DEV synthetic lab only. No raw API bodies, tokens, credentials or customer records in logs.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {createHash}=require('node:crypto');
const BACKEND='https://lykoybacslvmhtzftqsf.supabase.co';
const TENANT='6a750000-0000-4000-8000-000000000001';
const DAY='2027-01-05', SERVICE='dinner', START='2027-01-05T17:00:00.000Z', END='2027-01-05T18:30:00.000Z';
const candidate='38c0d2f15a0345e540cb8f6e42a1553b8a41930f';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const run=process.env.GITHUB_RUN_ID||'',attempt=process.env.GITHUB_RUN_ATTEMPT||'';
const stageName=(s)=>{stage=s;};let stage='preflight';
function check(ok,msg){if(!ok)throw new Error(msg);}
// Outside this recipe: legacy Web "state" is not a pure read (rm015_expire may write).
// Continue to abort the precisely identified background call, never permit the multiplex RPC.
function isSuppressedWebState(role,method,name,body){
 return role==='reception'&&method==='POST'&&name==='rm015_staff_v1'&&body?.p_action==='state'&&
  Object.keys(body).length===2&&body.p_payload!==null&&typeof body.p_payload==='object'&&!Array.isArray(body.p_payload)&&Object.keys(body.p_payload).length===0;
}
function safeBlockedKind(method,path){
 const rpc=/^\/rest\/v1\/rpc\/([a-z0-9_]{1,80})$/.exec(path);
 return {method:['POST','PATCH','DELETE','PUT'].includes(method)?method:'OTHER',route:rpc?rpc[1]:path.startsWith('/auth/v1/')?'auth-other':path.startsWith('/rest/v1/')?'rest-other':'other'};
}

const sessions=new Map();
const allowed=new Set(['rm384_room_states_v1','rm384_set_room_state_v1','rm384_reception_slot_capacity_v1','booking_draft_v3','guest_mentions_read_v1','guest_mentions_write_v1','cancel_reservation_v3','delete_cancelled_reservation_v3']);
const keyFor=(r,a)=>{const h=createHash('sha256').update('RM395HOSTEDUI\0'+r+':'+a).digest('hex');return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-8${h.slice(17,20)}-${h.slice(20,32)}`;};
function cfg(src){const m=src.match(/\{name:'DEV',url:'(https:\/\/[^']+)',publishableKey:'([^']+)'\}/);check(m&&m[1]===BACKEND&&m[2].length>20,'DEV configuration mismatch');return m[2];}
if(process.argv.includes('--self-test')){
 assert.match(keyFor('123','1'),uuid);assert.notEqual(keyFor('123','1'),keyFor('123','2'));assert.equal(allowed.has('guest_mentions_write_v1'),true);assert.equal(allowed.has('arbitrary'),false);
 assert.equal(isSuppressedWebState('reception','POST','rm015_staff_v1',{p_action:'state',p_payload:{}}),true);
 assert.equal(isSuppressedWebState('reception','POST','rm015_staff_v1',{p_action:'configure',p_payload:{}}),false);
 assert.equal(isSuppressedWebState('fb_admin','POST','rm015_staff_v1',{p_action:'state',p_payload:{}}),false);
 assert.equal(isSuppressedWebState('reception','POST','rm015_staff_v1',{p_action:'state',p_payload:{id:'synthetic'}}),false);
 assert.equal(isSuppressedWebState('reception','POST','rm015_staff_v1',{p_action:'state',p_payload:{},extra:true}),false);
 assert.throws(()=>cfg("{name:'DEV',url:'https://prod.invalid',publishableKey:'abcdefghijklmnopqrstuvw'}"));console.log('PASS synthetic guard self-test; no network');process.exit(0);
}
check(process.env.RM395_QA_LIVE==='1'&&process.env.RM395_SHA===candidate&&/^\d{1,20}$/.test(run)&&/^\d{1,8}$/.test(attempt),'activation/ref/run missing');
check(process.env.RM_QA_RESTAURANT_PASSWORD&&process.env.RM_QA_RECEPTION_PASSWORD,'QA credentials missing');
const apikey=cfg(fs.readFileSync('candidate/restomanager-env.js','utf8'));
const marker='RM395UI-'+run+'-'+attempt, draft=keyFor(run,attempt), hotel='990395';
async function req(path,token,body){
 check(/^\/(auth\/v1\/token\?grant_type=password|auth\/v1\/logout|rest\/v1\/(rpc\/[a-z_0-9]+|staff_profiles\?|restaurant_tables\?|reservations\?))/.test(path),'route allowlist');
 const r=await fetch(BACKEND+path,{method:body===undefined?'GET':'POST',headers:{apikey,...(token?{Authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)}),redirect:'error',signal:AbortSignal.timeout(20000)});
 let result=null;try{result=await r.json();}catch{}return {ok:r.ok,status:r.status,result};
}
async function rpc(name,token,args,expected){
 check(allowed.has(name),'RPC allowlist'); const r=await req('/rest/v1/rpc/'+name,token,args);
 if(expected){check(!r.ok&&r.result?.code===expected,'expected exact server refusal');return;}
 check(r.ok,'RPC failed'); return r.result;
}
async function login(email,password,role){const r=await req('/auth/v1/token?grant_type=password',null,{email,password}); check(r.ok&&r.result?.access_token&&uuid.test(r.result?.user?.id),'auth failed');const access=r.result.access_token,id=r.result.user.id;
 const p=await req('/rest/v1/staff_profiles?select=user_id,restaurant_id,role,active&user_id=eq.'+id,access);
 check(p.ok&&p.result.length===1&&p.result[0].user_id===id&&p.result[0].restaurant_id===TENANT&&p.result[0].role===role&&p.result[0].active===true,'QA tenant/role mismatch');sessions.set(role,r.result);return access;}
const args={p_day:DAY,p_key:SERVICE};const slot={p_starts:[START]};const mentions={v:1,vip:true,regular:false,occasion:null};
let admin=null,reception=null,room=null,reservation=null,roomTouched=false,draftTouched=false;
const rooms=()=>rpc('rm384_room_states_v1',admin,args);
async function setRoom(state){const r=await rooms();check(r.rooms.some(x=>x.room_id===room&&x.active),'QA room absent');return rpc('rm384_set_room_state_v1',admin,{...args,p_room:room,p_state:state,p_expected_revision:r.revision});}
async function capacity(token){const a=await rpc('rm384_reception_slot_capacity_v1',token,slot);check(Array.isArray(a)&&a.length===1&&a[0].status==='known'&&Number.isInteger(a[0].openSeats)&&Number.isInteger(a[0].freeSeats)&&a[0].freeSeats>=0&&a[0].freeSeats<=a[0].openSeats&&Date.parse(a[0].start)===Date.parse(START),'real aggregate unknown or invalid');return a[0];}
async function verifyFixture(id){check(uuid.test(id),'fixture id invalid');const p=await req('/rest/v1/reservations?select=id,restaurant_id,guest_name,hotel_room,status&id=eq.'+id+'&restaurant_id=eq.'+TENANT,admin);check(p.ok&&Array.isArray(p.result),'fixture verification unavailable');if(p.result.length===0)return null;check(p.result.length===1&&p.result[0].restaurant_id===TENANT&&p.result[0].guest_name===marker&&p.result[0].hotel_room===hotel,'fixture identity mismatch, no deletion');return p.result[0];}
async function cleanup(){let clean=true;stageName('cleanup');if(!admin)return false;
 if(draftTouched){try{const d=await rpc('booking_draft_v3',admin,{p_key:draft,p_action:'release'});const id=reservation||d?.reservation_id||d?.booking;if(id){const f=await verifyFixture(id);if(f){if(f.status!=='cancelled')await rpc('cancel_reservation_v3',admin,{p_reservation_id:id});await rpc('delete_cancelled_reservation_v3',admin,{p_reservation_id:id});check(await verifyFixture(id)===null,'fixture not deleted');}}}catch{clean=false;}}
 if(roomTouched&&room){try{await setRoom('open');const r=await rooms();check(r.rooms.find(x=>x.room_id===room)?.state==='open','room not restored');}catch{clean=false;}}
 if(reception)await req('/auth/v1/logout?scope=local',reception,{}).catch(()=>{});await req('/auth/v1/logout?scope=local',admin,{}).catch(()=>{});return clean;
}
// Authentic browser UI from exact candidate bytes served in-memory at the approved DEV origin.
// This does not publish to Render. The browser uses real Auth sessions and real DEV RPCs.
const path=require('node:path'), {execFileSync}=require('node:child_process');
const {chromium}=require(require.resolve('playwright',{paths:[path.resolve('candidate')]}));
const ORIGIN='https://dev.livefloor.fr';
const store='sb-lykoybacslvmhtzftqsf-auth-token';
const root=path.resolve('candidate');
const assets=new Set(execFileSync('git',['-C',root,'ls-files','-z']).toString().split('\0').filter(Boolean));
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.woff2':'font/woff2'};
const readRpcs=new Set(['service_sync_state_v1','rm384_room_states_v1','rm384_reception_slot_capacity_v1','reception_reservations_v1','reception_notifications_v1','reception_availability_v1','guest_mentions_read_v1']);
let browser, contexts=[], lastReceptionPage=null;
const receptionProbe={capacity:{},availability:{},exactSlot:null};
async function openUI(role,width,height){
 const session=sessions.get(role);check(session?.access_token&&session?.refresh_token,'verified session absent');
 const context=await browser.newContext({viewport:{width,height},timezoneId:'Europe/Paris',serviceWorkers:'block'});contexts.push(context);
 await context.addInitScript(({key,value,origin})=>{if(location.origin===origin)localStorage.setItem(key,JSON.stringify(value));},{key:store,value:session,origin:ORIGIN});
 let blocked=[],suppressedWebState=0;
 await context.route('**/*',async route=>{
  const u=new URL(route.request().url()),method=route.request().method();
  if(u.origin===ORIGIN){const asset=u.pathname.slice(1)||'login.html';if(method!=='GET'||!assets.has(asset)||!path.resolve(root,asset).startsWith(root+path.sep))return route.abort();const file=path.join(root,asset);return route.fulfill({status:200,contentType:mime[path.extname(file)]||'application/octet-stream',body:fs.readFileSync(file)});}
  if(u.origin!==BACKEND){return route.abort();}
  if(['GET','HEAD','OPTIONS'].includes(method))return route.continue();
  const name=u.pathname.split('/').pop();
  if(method==='POST'&&u.pathname.startsWith('/rest/v1/rpc/')){
   if(readRpcs.has(name))return route.continue();
   let body;try{body=route.request().postDataJSON();}catch{return route.abort();}
   if(isSuppressedWebState(role,method,name,body)){suppressedWebState++;return route.abort();}
   if(name==='rm384_set_room_state_v1'&&role==='fb_admin'&&roomTouched&&body.p_day===DAY&&body.p_key===SERVICE&&body.p_room===room&&['reserve','open'].includes(body.p_state))return route.continue();
   if(name==='guest_mentions_write_v1'&&role==='reception'&&reservation&&body.p_id===reservation&&Number.isInteger(body.p_revision))return route.continue();
   // The edit dialog uses the existing reservation-management contract; only the
   // synthetic fixture may be edited, never cancelled/notification-sent by UI here.
   if(name==='reception_manage_booking_v1'&&role==='reception'&&reservation&&body.p_id===reservation&&body.p_action==='edit')return route.continue();
  }
  if(method==='POST'&&u.pathname==='/auth/v1/token'&&u.searchParams.get('grant_type')==='refresh_token')return route.continue();
  if(method==='POST'&&u.pathname==='/auth/v1/logout'&&u.searchParams.get('scope')==='local')return route.continue();
  blocked.push({method,path:u.pathname});return route.abort();
 });
 await context.routeWebSocket('**/*',ws=>{const u=new URL(ws.url());if(u.origin==='wss://lykoybacslvmhtzftqsf.supabase.co'&&u.pathname.startsWith('/realtime/v1/'))ws.connectToServer();else ws.close();});
 const page=await context.newPage();page.setDefaultTimeout(25000);
 if(role==='reception'){
  lastReceptionPage=page;
  page.on('response',async response=>{
   const url=new URL(response.url());if(url.origin!==BACKEND)return;
   const kind=url.pathname==='/rest/v1/rpc/rm384_reception_slot_capacity_v1'?'capacity':url.pathname==='/rest/v1/rpc/reception_availability_v1'?'availability':null;
   if(!kind)return;const status=String(response.status());
   receptionProbe[kind][status]=(receptionProbe[kind][status]||0)+1;
   if(kind==='capacity'&&response.ok()){
    try{const rows=await response.json();const value=Array.isArray(rows)&&rows.find(row=>Date.parse(row.start)===Date.parse(START));if(value)receptionProbe.exactSlot={state:['known','unknown','unavailable'].includes(value.status)?value.status:'other',open:Number.isSafeInteger(value.openSeats)?value.openSeats:null,free:Number.isSafeInteger(value.freeSeats)?value.freeSeats:null};}catch{}
   }
  });
 }
 await page.goto(ORIGIN+'/v3-connected.html');
 await page.waitForFunction(({tenant,role})=>window.RestoNotificationContext?.restaurantId===tenant&&window.RestoNotificationContext?.role===role&&window.RestoSupabaseReady===true,{tenant:TENANT,role});
 const welcome=page.locator('#restoTourWelcome');if(await welcome.isVisible())await page.getByRole('button',{name:'Plus tard',exact:true}).click();
 return {page,context,blocked,get suppressedWebState(){return suppressedWebState;}};
}
const mgr=async(page)=>{stageName('manager authenticated room catalog');await page.evaluate(()=>window.RestoScreens.show('administration'));const panel=page.locator('#manageServiceRooms');await panel.waitFor();if(!(await panel.evaluate(e=>e.open)))await panel.locator('summary').click();await panel.getByLabel('Jour du service').fill(DAY);await panel.getByLabel('Jour du service').dispatchEvent('change');await panel.getByLabel('Service',{exact:true}).selectOption(SERVICE);const row=panel.locator(`[data-room="${room}"]`);await row.locator('.rmRoomState').waitFor();check(await panel.getByLabel('Jour du service').inputValue()===DAY&&await panel.getByLabel('Service',{exact:true}).inputValue()===SERVICE,'exact selected date/service mismatch');check(await page.evaluate(()=>typeof window.TableStore==='undefined'),'test must exercise lexical shell store');await row.locator('select:not([disabled])').waitFor({state:'visible'});console.log('PASS manager lexical catalog resolves authorized room and enables selector');return panel;};
const rev=async(page)=>{await page.evaluate(()=>window.RestoScreens.show('tables'));const r=page.locator('#rmConnectedReception');await r.getByRole('heading',{name:'Réservations de l’hôtel'}).waitFor();check(await page.locator('#manageServiceRooms').count()===0,'Reception manager UI leaked');await r.getByRole('button',{name:'Disponibilités',exact:true}).click();await r.locator('#rmReceptionAvailDate').fill(DAY);await r.locator('#rmReceptionAvailDate').dispatchEvent('change');return r;};
async function expectCapacity(root,expected){const locator=root.locator('[data-service="dinner"] [data-time="18:00"] .rmReceptionSeats[data-state="known"]');await locator.waitFor();const expectedText=`${expected.freeSeats} / ${expected.openSeats} libres`;for(let i=0;i<60;i++){if(await locator.textContent()===expectedText)return;await new Promise(r=>setTimeout(r,250));}throw Error('real capacity gauge differs');}
async function diagnosticReception(){
 const ui=await lastReceptionPage?.evaluate(({day})=>{
  const root=document.querySelector('#rmConnectedReception'),pane=root?.querySelector('[data-pane="availability"]'),slot=pane?.querySelector('[data-service="dinner"] [data-time="18:00"]'),seat=slot?.querySelector('.rmReceptionSeats');
  return {root:!!root,paneVisible:!!pane&&!pane.hidden,dateMatches:root?.querySelector('#rmReceptionAvailDate')?.value===day,slot:!!slot,knownSeat:seat?.dataset.state==='known',displayed: /^\d+ \/ \d+ libres$/.test(seat?.textContent||'')?seat.textContent:null};
 },{day:DAY}).catch(()=>null);
 console.log('DIAGNOSTIC synthetic Reception aggregate '+JSON.stringify({ui,counts:receptionProbe}));
}
async function uiSet(panel,state){const row=panel.locator(`[data-room="${room}"]`);stageName('manager UI '+state+' selector enabled');await row.locator('select:not([disabled])').waitFor({state:'visible'});check(await panel.getByLabel('Jour du service').inputValue()===DAY&&await panel.getByLabel('Service',{exact:true}).inputValue()===SERVICE,'exact selected date/service mismatch');await row.locator('select').selectOption(state);stageName('manager UI '+state+' apply enabled');const apply=row.getByRole('button',{name:/Appliquer/});check(await apply.isEnabled(),'apply remains disabled');await apply.click();stageName('manager UI '+state+' authoritative readback');await row.locator(`.rmRoomState[data-state="${state}"]`).waitFor();console.log('PASS manager UI '+state+' authoritative status');}
(async()=>{let passed=false;try{
 stageName('two verified Auth roles in lab');admin=await login('qa.restaurant.a@example.com',process.env.RM_QA_RESTAURANT_PASSWORD,'fb_admin');reception=await login('qa.reception@example.com',process.env.RM_QA_RECEPTION_PASSWORD,'reception');
 const base=await rooms();check(base.rooms.length>=2&&base.rooms.filter(x=>x.active).every(x=>x.state==='open'),'initial room state mismatch');room=base.rooms.filter(x=>x.active).map(x=>x.room_id).sort()[0];check(uuid.test(room),'room invalid');const c0=await capacity(reception);check(c0.openSeats===base.capacity.open_seats,'capacity differs from manager');
 stageName('initialize synthetic booking for UI read and edit');const t=await req('/rest/v1/restaurant_tables?select=id&restaurant_id=eq.'+TENANT+'&room_id=eq.'+room+'&active=eq.true&limit=1',admin);check(t.ok&&t.result.length===1&&uuid.test(t.result[0].id),'fixture table absent');
 // Use a different active room for the guest fixture, so the selected room can be put in reserve.
 const other=base.rooms.filter(x=>x.active&&x.room_id!==room).map(x=>x.room_id).sort()[0];const ot=await req('/rest/v1/restaurant_tables?select=id&restaurant_id=eq.'+TENANT+'&room_id=eq.'+other+'&active=eq.true&limit=1',admin);check(ot.ok&&ot.result.length===1&&uuid.test(ot.result[0].id),'other fixture table absent');
 draftTouched=true;const h=await rpc('booking_draft_v3',admin,{p_key:draft,p_action:'hold',p_start:START,p_end:END,p_guests:1,p_tables:[ot.result[0].id]});check(h?.tables?.length===1&&h.tables[0]===ot.result[0].id,'fixture hold mismatch');const b=await rpc('booking_draft_v3',admin,{p_key:draft,p_action:'confirm',p_name:marker,p_room:hotel,p_notes:null});check(uuid.test(b?.booking),'fixture confirm failed');reservation=b.booking;check(await verifyFixture(reservation),'fixture unavailable');await rpc('guest_mentions_write_v1',reception,{p_id:reservation,p_revision:0,p_mentions:mentions});
 // The same exact candidate passed all capacity UI gates in run 51469711002.
 // Resume only the outstanding mentions UI gate; no room-state write or duplicated capacity recipe.
 stageName('private mention fixture readback via Reception RPC');
 const initialMentions=await rpc('guest_mentions_read_v1',reception,{p_ids:[reservation]});
 check(initialMentions?.length===1&&initialMentions[0].id===reservation&&initialMentions[0].mentions?.vip===true,'synthetic VIP initial readback failed');console.log('PASS exact synthetic VIP readback as Reception');
 stageName('mount exact authenticated Reception UI');browser=await chromium.launch();const R=await openUI('reception',834,1194);
 await R.page.evaluate(()=>window.RestoScreens.show('tables'));const r2=R.page.locator('#rmConnectedReception');await r2.getByRole('heading',{name:'Réservations de l’hôtel'}).waitFor();check(await R.page.locator('#manageServiceRooms').count()===0,'Reception manager UI leaked');
 stageName('select future fixture using actual Suivi period filter');await r2.getByRole('button',{name:'Suivi',exact:true}).click();const period=r2.getByRole('group',{name:'Période'});const upcoming=period.getByRole('button',{name:'À venir',exact:true});await upcoming.click();check(await upcoming.getAttribute('aria-pressed')==='true','future period not selected');
 const card=r2.locator(`[data-reservation="${reservation}"]`);await card.getByText(marker,{exact:false}).waitFor();console.log('PASS future synthetic reservation visible under À venir');
 stageName('private VIP mention rendered from real server');await card.locator('[data-mention="vip"]').waitFor();console.log('PASS private VIP badge visible on exact reservation');
 stageName('open exact reservation edit with private mentions');await card.getByRole('button',{name:/^Modifier/}).click();const dlg=r2.getByRole('dialog');await dlg.getByRole('button',{name:'Habitué'}).click();await dlg.getByRole('button',{name:'Enregistrer'}).click();
 stageName('private mention edit visible after save');await card.locator('[data-mention="regular"]').waitFor();
 stageName('private mention actual persisted read by manager');const val=await rpc('guest_mentions_read_v1',admin,{p_ids:[reservation]});check(val?.length===1&&val[0].revision>=2&&val[0].mentions?.regular===true,'UI mention not persisted');console.log('PASS real UI mention change read by manager');
 stageName('final strict network guard (legacy Web state remains blocked)');
 console.log('DIAGNOSTIC network guard '+JSON.stringify({suppressedWebState:R.suppressedWebState,unexpected:R.blocked.map(x=>safeBlockedKind(x.method,x.path))}));
 check(R.suppressedWebState>0,'expected legacy Web state suppression not observed; inspect proof');
 check(R.blocked.length===0,'unexpected write blocked by allowlist');passed=true;console.log('PASS outstanding mentions UI gate; legacy Web state blocked, no unexpected request, capacity evidence run 51469711002 on exact candidate 38c0d2f');
 }catch{console.error('FAIL controlled UI step: '+stage);await diagnosticReception().catch(()=>{});}
 finally{for(const context of contexts)await context.close().catch(()=>{});await browser?.close().catch(()=>{});const clean=await cleanup();if(clean)console.log('PASS fixture removed and room reopened; verify DB cleanup separately');else console.error('CLEANUP NOT VERIFIED; inspect only this UI QA marker');if(!passed||!clean)process.exitCode=1;}})().catch(()=>{console.error('FAIL unexpected guard; no raw details');process.exitCode=1});
