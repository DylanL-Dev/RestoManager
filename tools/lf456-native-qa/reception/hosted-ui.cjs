'use strict';
// One protected, read-only hosted DEV rehearsal. No reservation, hold, room, profile,
// setting or other business mutation, no raw payloads or credentials in logs.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {CANDIDATE,TENANT,BACKEND}=require('./guard.cjs');
const {ORIGIN,assetResponse,verifyAssets}=require('./asset-policy.cjs');
const {createRestGuard}=require('./rest-guard.cjs');
const {createReadPolicy}=require('./read-policy.cjs');
const {validateExpiredHolds}=require('./expired-hold.cjs');
const {validateCapacityProjection}=require('./capacity-projection.cjs');
const fixtureIds=['e9f41af0-c44a-4179-b717-af3e03f70733','fdeff2a4-31a1-49ac-9dd0-c9c74bcea2a4','e288d241-9411-477c-9c78-3693838aeafc','6879eb07-4a93-40b7-b3f8-8c513def1356','730ce21a-ef86-4324-8125-ee67337fe7d1','069f71c4-a1b0-413a-a5b0-58fe9b7a5ebe','4b21e3b4-ff5f-428c-97c7-32bf16d9e9a9','f5d13221-f11a-4710-80ad-1de1174b3e78'];
const NAME='RestoManager — Laboratoire QA';
const root=path.resolve('candidate'), assets=verifyAssets(root,path.join(__dirname,'allowlist.json'));
const check=(v,msg)=>{if(!v)throw Error(msg)};
const marker=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const same=(a,b)=>a.length===b.length&&new Set(a).size===a.length&&a.every(x=>b.includes(x));
const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const tomorrow=new Date(Date.parse(day+'T00:00:00Z')+86400000).toISOString().slice(0,10);
if(process.argv.includes('--self-test')){console.log('PASS 206 exact integrated reception assets; no network');process.exit(0)}
check(process.env.LF456_450_QA_LIVE==='1'&&process.env.LF456_450_SHA===CANDIDATE&&/^\d+$/.test(process.env.GITHUB_RUN_ID||'')&&process.env.GITHUB_RUN_ATTEMPT==='1','native one-shot activation missing');
check(day==='2026-12-31','explicit authorization day required');
const {assertLease}=require('../lease.cjs');assertLease();
const secrets=[process.env.RM_QA_RESTAURANT_PASSWORD,process.env.RM_QA_RECEPTION_PASSWORD];
check(secrets.every(x=>typeof x==='string'&&x.length>0),'QA credentials unavailable');
const cfg=assets.get('restomanager-env.js').toString('utf8').match(/\{name:'DEV',url:'(https:\/\/[^']+)',publishableKey:'([^']+)'\}/);
check(cfg&&cfg[1]===BACKEND&&cfg[2].length>20,'DEV configuration mismatch');
const apikey=cfg[2],sessions=[],contexts=[];let browser,stage='start',passed=false;
const stamp=()=>Date.now(); let count=0;
async function call(endpoint,{method='GET',session,body}={}){
 assertLease();
 check(++count<=45,'direct request budget exceeded');
 const dest=new URL(endpoint,BACKEND);check(dest.origin===BACKEND&&!dest.username&&!dest.password&&!dest.hash,'backend scope');
 const h={apikey,'content-type':'application/json',...(session?{Authorization:'Bearer '+session.access_token}:{})};
 const r=await fetch(dest,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(8000)});
 check(r.ok,'bounded DEV call rejected');return r.status===204?null:r.json();
}
const route=(name,query)=>'/rest/v1/'+name+'?'+new URLSearchParams(query);
async function login(email,password,role){
 const s=await call('/auth/v1/token?grant_type=password',{method:'POST',body:{email,password}});check(s.access_token&&s.refresh_token&&marker.test(s?.user?.id)&&s.user.email===email,'QA Auth mismatch');sessions.push(s);
 const user=await call('/auth/v1/user',{session:s});check(user.id===s.user.id&&user.email===email&&user.is_anonymous!==true,'QA user mismatch');
 const p=await call(route('staff_profiles',{select:'user_id,restaurant_id,role,active',user_id:'eq.'+user.id}),{session:s});check(p.length===1&&p[0].user_id===user.id&&p[0].restaurant_id===TENANT&&p[0].role===role&&p[0].active===true,'QA role/tenant mismatch');return s;
}
const rpc=(s,name,body)=>call('/rest/v1/rpc/'+name,{method:'POST',session:s,body});
async function inventory(s){
 const filter={restaurant_id:'eq.'+TENANT};
 const venues=await call(route('restaurants',{select:'name',id:'eq.'+TENANT}),{session:s});check(venues.length===1&&venues[0].name===NAME,'not exact fictional laboratory');
 const r=await call(route('reservations',{select:'id,status',...filter}),{session:s});check(same(r.map(x=>x.id),fixtureIds)&&r.every(x=>x.status===(['e288d241-9411-477c-9c78-3693838aeafc','fdeff2a4-31a1-49ac-9dd0-c9c74bcea2a4'].includes(x.id)?'cancelled':'released')),'laboratory history changed');
 const rooms=await call(route('restaurant_rooms',{select:'id',...filter}),{session:s});check(rooms.length===2&&rooms.every(x=>marker.test(x.id))&&new Set(rooms.map(x=>x.id)).size===2,'laboratory rooms changed');
 const tables=await call(route('restaurant_tables',{select:'id,room_id',...filter}),{session:s});check(tables.length===40&&tables.every(x=>marker.test(x.id)&&rooms.some(r=>r.id===x.room_id))&&new Set(tables.map(x=>x.id)).size===40,'laboratory tables changed');
 const tableIds=tables.map(x=>x.id);
 const holds=await call(route('table_holds',{select:'id,table_id,held_by,created_at,expires_at'}),{session:s});check(validateExpiredHolds(holds,{actor:s.user.id,tableIds}),'unexpected or active hold');
 return {roomIds:rooms.map(x=>x.id),tableIds,holdIds:holds.map(x=>x.id)};
}
const readPolicy=createReadPolicy({serviceDays:[day,tomorrow],slotWindows:[{from:day+'T00:00:00+01:00',to:tomorrow+'T00:00:00+01:00'},{from:tomorrow+'T00:00:00+01:00',to:new Date(Date.parse(tomorrow+'T00:00:00Z')+86400000).toISOString().slice(0,10)+'T00:00:00+01:00'}],reservationIds:fixtureIds});
async function capacity(s){const starts=[tomorrow+'T19:00:00+01:00'];const r=await rpc(s,'rm384_reception_slot_capacity_v1',{p_starts:starts});check(Array.isArray(r)&&r.length===1&&r[0].status==='known'&&Date.parse(r[0].start)===Date.parse(starts[0])&&Number.isInteger(r[0].openSeats)&&Number.isInteger(r[0].freeSeats)&&r[0].freeSeats>=0&&r[0].freeSeats<=r[0].openSeats,'capacity unknown');return r[0]}
function validateRead(name,data,inventory,body){
 if(name==='service_sync_state_v1')return typeof data?.revision==='string'&&!!data.server_time&&data.capabilities&&[data.revisable_reservations,data.promised_reservations].every(v=>v==null||Array.isArray(v)&&v.every(id=>fixtureIds.includes(typeof id==='string'?id:id?.id)));
 if(name==='rm384_room_states_v1')return data&&Array.isArray(data.rooms)&&data.rooms.every(r=>inventory.roomIds.includes(r.room_id));
 if(name==='reception_reservations_v1')return Array.isArray(data)&&data.length<=fixtureIds.length&&new Set(data.map(r=>r.id)).size===data.length&&data.every(r=>fixtureIds.includes(r.id));
 if(name==='reception_notifications_v1')return Array.isArray(data)&&data.length<=100&&data.every(r=>marker.test(r.id)&&fixtureIds.includes(r.reservationId));
 if(name==='guest_mentions_read_v1')return Array.isArray(data)&&data.every(r=>fixtureIds.includes(r.id));
 if(name==='express_claims_v2')return data&&Array.isArray(data.claims)&&data.claims.length===0;
 if(name==='rm384_reception_slot_capacity_v1')return validateCapacityProjection(data,body?.p_starts);
 return false;
}
// Chromium uses authentic QA session and exact candidate assets, no live origin proxy.
// Route only independently scoped reads. Any writes attempted by the page fail closed.
async function openUI(s,inventory,on,{width,height,role='fb_admin'}={}){
 const g=createRestGuard({authUserId:s.user.id,role,fixtureTenant:TENANT,baselineVerified:true,restaurantName:NAME,fixtureReservations:fixtureIds, ...inventory});
 const context=await browser.newContext({viewport:{width,height},timezoneId:'Europe/Paris',serviceWorkers:'block',reducedMotion:'no-preference'});contexts.push(context);
 let rejected=0,unsafe=0,guardError=0,wsError=0,requests=0,suppressedCloseout=0,suppressedEmployeeList=0,suppressedAck=0,historyCount=0;const observedUnread=new Set();
 const denied=Object.create(null),guardReasons=Object.create(null),{category}=require('./deny-category.cjs');
 const countDeny=(m,p)=>{const k=category(m,p);denied[k]=(denied[k]||0)+1;};
 const failRead=(kind,method,pathname,status)=>{guardError++;const k=kind+':'+category(method,pathname)+(Number.isInteger(status)?':'+status:'');guardReasons[k]=(guardReasons[k]||0)+1;};
 await context.addInitScript(({key,session})=>{if(location.origin==='https://dev.livefloor.fr')localStorage.setItem(key,JSON.stringify(session))},{key:'sb-lykoybacslvmhtzftqsf-auth-token',session:s});
 await context.route('**/*',async r=>{try{
  assertLease();
  const req=r.request(),url=req.url(),u=new URL(url),method=req.method();
  if(u.origin===ORIGIN){const asset=assetResponse(assets,{url,method,on});return asset?await r.fulfill(asset):await r.abort();}
  if(u.origin!==BACKEND||++requests>180){rejected++;return r.abort()}
  if(method==='OPTIONS'&&(/^\/(auth\/v1\/user|rest\/v1\/[a-z_]+(?:\/[a-z0-9_]+)?)$/.test(u.pathname)))return r.continue();
  if((await req.allHeaders()).authorization!=='Bearer '+s.access_token){failRead('auth-header',method,u.pathname);return r.abort()}
  if(method==='POST'&&u.pathname==='/functions/v1/rm-employee'&&!u.search){
   const body=req.postDataJSON();
   if(require('./employee-list-suppress.cjs').isOptionalEmployeeList({origin:u.origin,method,path:u.pathname,body,role,verified:g.verified})&&suppressedEmployeeList<2){suppressedEmployeeList++;return r.abort()}
   unsafe++;countDeny(method,u.pathname);return r.abort();
  }
  if(method==='GET'){
   const d=g.classify({url,method,authUserId:s.user.id,role});if(!d){rejected++;return r.abort()}
   const response=await r.fetch({maxRedirects:0,timeout:8000});if(!response.ok()){failRead('http',method,u.pathname,response.status());return r.abort()}
   const data=await response.json(),range=response.headers()['content-range']||'',total=/\/(\d+)$/.exec(range);if(!g.validateResponse(d,data,{count:total?Number(total[1]):null})||(d.name==='table_holds'&&!validateExpiredHolds(data,{actor:s.user.id,tableIds:inventory.tableIds}))){failRead('projection',method,u.pathname);return r.abort()}
   return r.fulfill({response});
  }
  if(method==='POST'&&u.pathname.startsWith('/rest/v1/rpc/')&&!u.search&&g.verified){
   const name=u.pathname.split('/').pop(),body=req.postDataJSON();
   if(role==='reception'&&name==='reception_reservations_v2'&&Object.keys(body||{}).sort().join(',')==='p_days,p_from'&&body.p_days===62&&body.p_from===null){
    const response=await r.fetch({maxRedirects:0,timeout:8000});let data;try{data=await response.json()}catch{data=null}
    if(response.ok()||!['PGRST202','42883'].includes(data?.code)){failRead('v2-unexpected-contract',method,u.pathname,response.status());return r.abort()}
    return r.fulfill({response});
   }
   // This expected side effect is deliberately NOT forwarded or simulated as success. Only
   // exact unseen ACKs from the actual independently verified fictional feed are suppressed.
   if(role==='reception'&&name==='reception_mark_notifications_read_v1'&&Object.keys(body||{}).join(',')==='p_ids'&&Array.isArray(body.p_ids)&&body.p_ids.length>0&&body.p_ids.length<=100&&new Set(body.p_ids).size===body.p_ids.length&&body.p_ids.every(i=>observedUnread.has(i))&&suppressedAck<2){suppressedAck++;return r.abort();}

   if(require('./closeout-suppress.cjs').isOptionalCloseout(name,body,day)){suppressedCloseout++;return r.abort();}
   if(name==='rm015_staff_v1'&&body?.p_action==='state'&&Object.keys(body).sort().join(',')==='p_action,p_payload'&&body.p_payload&&Object.keys(body.p_payload).length===0)return r.abort();
   const verdict=readPolicy.classify({origin:BACKEND,method,rpc:name,body,authenticatedRole:role,verifiedTenant:TENANT});
   if(verdict!=='read'){unsafe++;countDeny(method,u.pathname);return r.abort()}
   const response=await r.fetch({maxRedirects:0,timeout:8000});if(!response.ok()){failRead('rpc-http',method,u.pathname,response.status());return r.abort()}const data=await response.json();if(!validateRead(name,data,inventory,body)){failRead('rpc-projection',method,u.pathname);return r.abort()}
   if(name==='reception_notifications_v1'){
    observedUnread.clear(); historyCount=0; const fmt=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'});const known=new Set(['created','cancelled','time_changed','arrived','service_full']);
    for(const n of data){if(!known.has(n.kind)||!Number.isFinite(Date.parse(n.createdAt))||Date.now()-Date.parse(n.createdAt)>7*86400000)continue;if(!n.readAt)observedUnread.add(n.id);else if(fmt.format(new Date(n.createdAt))!==day&&fmt.format(new Date(n.readAt))!==day)historyCount++;}
   }
   return r.fulfill({response});
  }
  unsafe++;countDeny(method,u.pathname);return r.abort();
 }catch{failRead('exception',r.request().method(),new URL(r.request().url()).pathname);await r.abort().catch(()=>{})}});
 const subscribed=new Set(['reservations','reservation_tables','restaurant_rooms','restaurant_tables','table_holds','table_fusion_links','restaurant_hours','restaurant_service_changes']);
 const topicOK=t=>typeof t==='string'&&/^realtime:restomanager-v3-shared-service-\d+$/.test(t);
 const parse=m=>{const x=JSON.parse(typeof m==='string'?m:Buffer.from(m).toString('utf8'));return Array.isArray(x)?{topic:x[2],event:x[3],payload:x[4]}:x};
 await context.routeWebSocket('**/*',ws=>{try{assertLease()}catch{wsError++;return ws.close()}const u=new URL(ws.url());if(u.origin!=='wss://lykoybacslvmhtzftqsf.supabase.co'||u.pathname!=='/realtime/v1/websocket'||!g.verified){wsError++;return ws.close()}
  const server=ws.connectToServer();
  ws.onMessage(msg=>{try{assertLease();const {topic,event,payload}=parse(msg);let ok=event==='heartbeat'&&topic==='phoenix'||event==='phx_leave'&&topicOK(topic)||event==='access_token'&&topicOK(topic)&&payload?.access_token===s.access_token;
   if(event==='phx_join'&&topicOK(topic)){const changes=payload?.config?.postgres_changes;ok=payload.access_token===s.access_token&&Array.isArray(changes)&&changes.length===subscribed.size&&same(changes.map(x=>x.table),[...subscribed])&&changes.every(x=>x.schema==='public'&&x.event==='*'&&!x.filter)&&payload.config.private!==true;}
   if(ok)server.send(msg);else{wsError++;ws.close();server.close();}}catch{wsError++;ws.close();server.close()}});
  server.onMessage(msg=>{try{assertLease();const {event,topic}=parse(msg);if((topicOK(topic)||topic==='phoenix')&&['phx_reply','system','presence_state','presence_diff','phx_close','phx_error'].includes(event))ws.send(msg);else{wsError++;ws.close();server.close();}}catch{wsError++;ws.close();server.close()}});
 });
 const page=await context.newPage();page.setDefaultTimeout(16000);
 await page.goto(ORIGIN+'/v3-connected.html',{waitUntil:'domcontentloaded'});
 try{await page.waitForFunction(r=>window.RestoNotificationContext?.role===r&&['ok','readonly'].includes(window.RestoSyncState)&&(r==='reception'?!!window.RestoReceptionSpace:window.RestoSharedDataLoaded===true),role,{timeout:20000});}catch{console.error('UI sync guard counts '+JSON.stringify({rejected,unsafe,guardError,wsError,requests,denied,guardReasons,suppressedCloseout,suppressedEmployeeList,suppressedAck}));throw Error('real UI synchronization not verified')}
 check(await page.evaluate(t=>window.RestoNotificationContext.restaurantId===t,TENANT),'UI tenant mismatch');
 if(role==='reception'){
   stage='actual new Reception, authentic role and no restaurant controls';
   const desk=page.locator('.rmrd').first();await desk.waitFor({state:'visible'});
   const box=await desk.boundingBox();check(!!box&&box.width>width*0.8&&box.height>height*0.5,'actual rmrd viewport box in normal motion');
   check(await page.evaluate(()=>matchMedia('(prefers-reduced-motion: no-preference)').matches),'normal motion');console.log('PASS actual connected rmrd viewport box, normal motion '+width+'px');
   check(await desk.locator('.rmrd-nav button').count()===4,'new navigation');
   check(await page.locator('.rmdk').count()===0&&await desk.locator('[data-act="type"]').count()===0,'unactivated capability shown');
   await desk.locator('.rmrd-nav [data-v="book"]').click();
   await desk.locator('[data-act="day"][data-v="'+tomorrow+'"]').click();
   const dinner=desk.locator('[data-act="service"][data-v="dinner"]');if(await dinner.isVisible())await dinner.click();
   await desk.getByText('Indiquez la chambre pour voir les créneaux réservables.',{exact:false}).waitFor();
   check(await desk.locator('[name="room"]').inputValue()===''&&await desk.locator('[data-act="confirm"]').isDisabled(),'blank room cannot confirm');
   check(await desk.locator('[data-act="type"]').count()===0,'outside inactive');
   await desk.locator('.rmrd-nav [data-v="notifications"]').click();
   check(await desk.getByText(/lecture.*commune|accusé.*commun|lecture.*partagée/i).count()>0,'shared receipt explained');
   await desk.locator('[data-key="tab-history"]').click();
   await desk.locator('[data-pane="notifications"]').getByRole('heading',{name:'Notifications'}).waitFor();
   await desk.locator('[data-act="help"]').click();
 }else{
   throw Error('reception-only recipe');
 }
 stage='preserve new learning hub '+role;
 await page.locator('#rmLearningCenter[open] .rmHub').waitFor();
 check((await page.locator('#rmLearningTitle').textContent()).trim()==='Apprendre LiveFloor','learning regression');
 const expected=role==='reception'?['reception']:['responsable','accueil','serveur','reception'];
 const jobs=await page.locator('#rmLearningCenter .rmHubJob').evaluateAll(nodes=>nodes.map(el=>el.dataset.job));check(same(jobs,expected),'role-specific help regression');
 await page.keyboard.press('Escape');
 if(role==='reception'){
  for(const id of ['space-first-steps','space-booking','space-availability','space-notifications']){
   stage='actual new Reception guided reading '+id;
   await page.locator('.rmrd [data-act="help"]').click();await page.locator('#rmLearningCenter[open]').waitFor();
   check(await page.evaluate(id=>window.RestoTutorial.startCourse(id,{restart:true}),id)===true,'guide not started');
   let steps=0;
   while(await page.locator('#rmLearningCoach').isVisible()){
    check(++steps<=6,'guide never completed');const target=page.locator('.rmLearnTarget');await target.waitFor({state:'visible'});
    check(await target.count()===1&&await target.evaluate(e=>!!e.closest('.rmrd')),'new Reception guide target');await page.locator('#rmGuideNext').click();
   }
   await page.locator('#rmLearningCenter[open]').waitFor();await page.keyboard.press('Escape');
  }
 }
 console.log('PASS actual Reception or manager navigation, real role and guide, no mutation '+role+' '+width+'px');
 stage='strict final network guard';if(guardError||unsafe||wsError)console.error('UI final guard counts '+JSON.stringify({rejected,unsafe,guardError,wsError,requests,denied,guardReasons,suppressedCloseout,suppressedEmployeeList,suppressedAck}));
 check(guardError===0&&unsafe===0&&wsError===0,'network guard rejected unexpected mutation, invalid data or realtime frame');
 console.log('PASS exact authenticated '+('reception desk '+role)+'; no business writes; '+width+'px; optional reads blocked '+rejected+'; optional closeout blocked '+suppressedCloseout+'; optional employee list blocked '+suppressedEmployeeList+'; protected ACK suppressed '+suppressedAck);
 await context.close();
}
(async()=>{try{
 stage='two distinct existing QA accounts';const manager=await login('qa.restaurant.a@example.com',secrets[0],'fb_admin'),reception=await login('qa.reception@example.com',secrets[1],'reception');check(manager.user.id!==reception.user.id,'roles not distinct');
 stage='fictional inventory only';const inv=await inventory(manager);console.log('PASS exact fictional lab and distinct authorized accounts');
 stage='real capacity and write capability preflight';const caps=await rpc(manager,'service_sync_state_v1',{});check(validateRead('service_sync_state_v1',caps,inv)&&caps.capabilities.booking_recovery===1&&caps.capabilities.reservation_edits===4&&caps.capabilities.snapshot===1&&caps.capabilities.rm_release05_first_install===undefined,'feature incompatible with current server capability');
 const a=await capacity(manager),b=await capacity(reception);check(a.openSeats===b.openSeats&&a.freeSeats===b.freeSeats&&a.openSeats>0&&a.freeSeats>=2,'actual capacity inconsistent');console.log('PASS actual DEV capacity agrees for Restaurant and Reception');
 stage='exact Chromium new Reception and manager';const {chromium}=require(require.resolve('playwright',{paths:[root]}));const childEnv={...process.env};delete childEnv.RM_QA_RESTAURANT_PASSWORD;delete childEnv.RM_QA_RECEPTION_PASSWORD;browser=await chromium.launch({env:childEnv});
 for(const [width,height] of [[390,844],[834,1112],[1024,1366],[1440,900]])await openUI(reception,inv,true,{width,height,role:'reception'});
 stage='no projected fixture changed';const end=await inventory(manager);for(const key of ['roomIds','tableIds','holdIds'])check(same(inv[key],end[key]),'fixture IDs changed');console.log('PASS unchanged synthetic inventory projection; hosted read-only recipe');passed=true;
 }catch(e){const kind=e?.name==='TimeoutError'?'timeout':String(e?.message||'').includes('strict mode violation')?'ambiguous locator':['dinner disabled','blank room slot gate','blank room cannot confirm','historical records projection','history collapsed by default','history expansion','empty history should remain hidden','learning regression','role-specific help regression'].includes(e?.message)?e.message:'other controlled assertion';console.error('FAIL controlled step: '+stage+'; '+kind);process.exitCode=1;}
 finally{for(const context of contexts)await context.close().catch(()=>{});await browser?.close().catch(()=>{});for(const s of sessions){try{await call('/auth/v1/logout?scope=local',{method:'POST',session:s,body:{}})}catch{console.error('FAIL local QA session signout');passed=false;}}if(!passed)process.exitCode=1;}})().catch(()=>{console.error('FAIL controlled recipe');process.exitCode=1});
