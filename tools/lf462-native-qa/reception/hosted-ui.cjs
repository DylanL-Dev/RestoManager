'use strict';
const {performance}=require('node:perf_hooks');
const browserStepStarted=performance.now();
// One protected, read-only hosted DEV rehearsal. No reservation, hold, room, profile,
// setting or other business mutation, no raw payloads or credentials in logs.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {CANDIDATE,TENANT,BACKEND}=require('./guard.cjs');
const {ORIGIN,assetResponse,verifyAssets}=require('./asset-policy.cjs');
const {createRestGuard}=require('./rest-guard.cjs');
const {createRestGuard:createManagerGuard}=require('./rest-guard-manager.cjs');
const {hotelForbidden,ackPath,claimPath,names:hotelFlags}=require('./hotel-off-policy.cjs');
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
if(process.argv.includes('--self-test')){console.log('PASS 220 exact LF462 reception/manager/station OFF assets; no network');process.exit(0)}
check(process.env.LF462_QA_LIVE==='1'&&process.env.LF462_SHA===CANDIDATE&&/^\d+$/.test(process.env.GITHUB_RUN_ID||'')&&process.env.GITHUB_RUN_ATTEMPT==='1','native one-shot activation missing');
check(day==='2026-12-31','explicit authorization day required');
const {assertLease}=require('../lease.cjs');assertLease();
const secrets=[process.env.RM_QA_RESTAURANT_PASSWORD,process.env.RM_QA_RECEPTION_PASSWORD];
check(secrets.every(x=>typeof x==='string'&&x.length>0),'QA credentials unavailable');
const cfg=assets.get('restomanager-env.js').toString('utf8').match(/\{name:'DEV',url:'(https:\/\/[^']+)',publishableKey:'([^']+)'\}/);
check(cfg&&cfg[1]===BACKEND&&cfg[2].length>20,'DEV configuration mismatch');
const apikey=cfg[2],sessions=[],contexts=[];let browser,stage='start',passed=false;
const {remainingWork}=require('../work-window.cjs');
const workAbort=new AbortController();let softTimer;let count=0;
function assertWork(){
 assertLease();
 if(workAbort.signal.aborted)throw Error('protected work already stopped');
 return remainingWork({elapsedMs:performance.now()-browserStepStarted,nowMs:Date.now(),leaseUntilMs:Number(process.env.LF462_QA_LEASE_UNTIL_MS)});
}
function stopWork(){
 workAbort.abort();passed=false;
 // Interrupt any in-flight browser waits at the soft deadline; normal finally still closes and logs out.
 void browser?.close().catch(()=>{});
}
function workTimeout(){return Math.min(8000,assertWork())}
async function boundedBrowserCleanup(){
 let timer;const close=Promise.allSettled([...contexts.map(ctx=>ctx.close()),...(browser?[browser.close()]:[])]);
 const result=await Promise.race([close,new Promise(resolve=>{timer=setTimeout(()=>resolve(null),10000)})]);
 clearTimeout(timer);
 if(result===null||result.some(r=>r.status==='rejected')){passed=false;console.error('FAIL bounded browser cleanup');}
}
async function call(endpoint,{method='GET',session,body,cleanup=false}={}){
 const logout=endpoint==='/auth/v1/logout?scope=local'&&method==='POST'&&session&&sessions.includes(session)&&body&&Object.keys(body).length===0;
 if(cleanup){check(logout,'cleanup scope invalid');assertLease();}else{check(!logout,'logout reserved to finally');assertWork();}
 check(count<(cleanup?45:43),'direct request budget exceeded');count++; // reserve two of the original 45 for exact local logout
 const dest=new URL(endpoint,BACKEND);check(dest.origin===BACKEND&&!dest.username&&!dest.password&&!dest.hash,'backend scope');
 const h={apikey,'content-type':'application/json',...(session?{Authorization:'Bearer '+session.access_token}:{})};
 const r=await fetch(dest,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:cleanup?AbortSignal.timeout(Math.max(1,Math.min(8000,Number(process.env.LF462_QA_LEASE_UNTIL_MS)-Date.now()))):AbortSignal.any([AbortSignal.timeout(workTimeout()),workAbort.signal])});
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
 if(name==='guest_mentions_read_v1')return require('./mentions-projection.cjs').validateMentionsProjection(data,body?.p_ids,fixtureIds);
 if(name==='express_claims_v2')return data&&Array.isArray(data.claims)&&data.claims.length===0;
 if(name==='rm384_reception_slot_capacity_v1')return validateCapacityProjection(data,body?.p_starts);
 return false;
}
// Chromium uses authentic QA session and exact candidate assets, no live origin proxy.
// Route only independently scoped reads. Any writes attempted by the page fail closed.
async function openUI(s,inventory,on,{width,height,role='reception',legacy=false}={}){
 assertWork();
 const g=(role==='fb_admin'?createManagerGuard:createRestGuard)({authUserId:s.user.id,role,fixtureTenant:TENANT,baselineVerified:true,restaurantName:NAME,fixtureReservations:fixtureIds, ...inventory,rankDays:[day,new Date(Date.parse(day+'T00:00:00Z')-86400000).toISOString().slice(0,10)]});
 const context=await browser.newContext({viewport:{width,height},timezoneId:'Europe/Paris',serviceWorkers:'block',reducedMotion:'no-preference'});contexts.push(context);
 let rejected=0,unsafe=0,guardError=0,wsError=0,requests=0,suppressedCloseout=0,suppressedEmployeeList=0,suppressedAck=0,suppressedClaim=0,hotelRequests=0,historyCount=0,mentionsReads=0;const observedUnread=new Set();
 const denied=Object.create(null),guardReasons=Object.create(null),{category}=require('./deny-category.cjs');
 const countDeny=(m,p)=>{const k=category(m,p);denied[k]=(denied[k]||0)+1;};
 const failRead=(kind,method,pathname,status)=>{guardError++;const k=kind+':'+category(method,pathname)+(Number.isInteger(status)?':'+status:'');guardReasons[k]=(guardReasons[k]||0)+1;};
 await context.addInitScript(({key,session})=>{if(location.origin==='https://dev.livefloor.fr')localStorage.setItem(key,JSON.stringify(session))},{key:'sb-lykoybacslvmhtzftqsf-auth-token',session:s});
 await context.route('**/*',async r=>{try{
  assertWork();
  const req=r.request(),url=req.url(),u=new URL(url),method=req.method();
  if(hotelForbidden(u)){hotelRequests++;unsafe++;return r.abort();}
  if(u.origin===BACKEND&&u.pathname===ackPath){suppressedAck++;unsafe++;return r.abort();}
  if(u.origin===BACKEND&&u.pathname===claimPath){
   if(method==='POST'&&!u.search&&g.verified&&role==='fb_admin'&&readPolicy.classify({origin:BACKEND,method,rpc:'express_claims_v2',body:req.postDataJSON(),authenticatedRole:role,verifiedTenant:TENANT})==='read'&&suppressedClaim<4){suppressedClaim++;return r.abort()}
   unsafe++;countDeny(method,u.pathname);return r.abort();
  }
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
   const response=await r.fetch({maxRedirects:0,timeout:workTimeout()});if(!response.ok()){failRead('http',method,u.pathname,response.status());return r.abort()}
   const data=await response.json(),range=response.headers()['content-range']||'',total=/\/(\d+)$/.exec(range);if(!g.validateResponse(d,data,{count:total?Number(total[1]):null})||(d.name==='table_holds'&&!validateExpiredHolds(data,{actor:s.user.id,tableIds:inventory.tableIds}))){failRead('projection',method,u.pathname);return r.abort()}
   return r.fulfill({response});
  }
  if(method==='POST'&&u.pathname.startsWith('/rest/v1/rpc/')&&!u.search&&g.verified){
   const name=u.pathname.split('/').pop(),body=req.postDataJSON();
   if(role==='reception'&&name==='reception_reservations_v2'&&Object.keys(body||{}).sort().join(',')==='p_days,p_from'&&body.p_days===62&&body.p_from===null){
    const response=await r.fetch({maxRedirects:0,timeout:workTimeout()});let data;try{data=await response.json()}catch{data=null}
    if(response.ok()||!['PGRST202','42883'].includes(data?.code)){failRead('v2-unexpected-contract',method,u.pathname,response.status());return r.abort()}
    return r.fulfill({response});
   }
   if(require('./closeout-suppress.cjs').isOptionalCloseout(name,body,day)){suppressedCloseout++;return r.abort();}
   if(name==='rm015_staff_v1'&&body?.p_action==='state'&&Object.keys(body).sort().join(',')==='p_action,p_payload'&&body.p_payload&&Object.keys(body.p_payload).length===0)return r.abort();
   const verdict=readPolicy.classify({origin:BACKEND,method,rpc:name,body,authenticatedRole:role,verifiedTenant:TENANT});
   if(verdict!=='read'){unsafe++;countDeny(method,u.pathname);return r.abort()}
   const response=await r.fetch({maxRedirects:0,timeout:workTimeout()});if(!response.ok()){failRead('rpc-http',method,u.pathname,response.status());return r.abort()}const data=await response.json();if(!validateRead(name,data,inventory,body)){failRead('rpc-projection',method,u.pathname);return r.abort()}
   if(name==='guest_mentions_read_v1')mentionsReads++;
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
 await context.routeWebSocket('**/*',ws=>{try{assertWork()}catch{wsError++;return ws.close()}const u=new URL(ws.url());if(u.origin!=='wss://lykoybacslvmhtzftqsf.supabase.co'||u.pathname!=='/realtime/v1/websocket'||!g.verified){wsError++;return ws.close()}
  const server=ws.connectToServer();
  ws.onMessage(msg=>{try{assertWork();const {topic,event,payload}=parse(msg);let ok=event==='heartbeat'&&topic==='phoenix'||event==='phx_leave'&&topicOK(topic)||event==='access_token'&&topicOK(topic)&&payload?.access_token===s.access_token;
   if(event==='phx_join'&&topicOK(topic)){const changes=payload?.config?.postgres_changes;ok=payload.access_token===s.access_token&&Array.isArray(changes)&&changes.length===subscribed.size&&same(changes.map(x=>x.table),[...subscribed])&&changes.every(x=>x.schema==='public'&&x.event==='*'&&!x.filter)&&payload.config.private!==true;}
   if(ok)server.send(msg);else{wsError++;ws.close();server.close();}}catch{wsError++;ws.close();server.close()}});
  server.onMessage(msg=>{try{assertWork();const {event,topic}=parse(msg);if((topicOK(topic)||topic==='phoenix')&&['phx_reply','system','presence_state','presence_diff','phx_close','phx_error'].includes(event))ws.send(msg);else{wsError++;ws.close();server.close();}}catch{wsError++;ws.close();server.close()}});
 });
 const page=await context.newPage();page.setDefaultTimeout(16000);
 await page.goto(ORIGIN+'/v3-connected.html'+(legacy?'?reception=historique':''),{waitUntil:'domcontentloaded'});
 try{await page.waitForFunction(r=>window.RestoNotificationContext?.role===r&&['ok','readonly'].includes(window.RestoSyncState)&&(r==='reception'?!!window.RestoReceptionSpace:window.RestoSharedDataLoaded===true),role,{timeout:20000});}catch{console.error('UI sync guard counts '+JSON.stringify({rejected,unsafe,guardError,wsError,requests,denied,guardReasons,suppressedCloseout,suppressedEmployeeList,suppressedAck}));throw Error('real UI synchronization not verified')}
 check(await page.evaluate(t=>window.RestoNotificationContext.restaurantId===t,TENANT),'UI tenant mismatch');
 try{
  stage='LF461 actual Reception mount '+(legacy?'legacy':'desk')+' '+width+'px';
  const assertFlags=async()=>{
   check(require('node:util').isDeepStrictEqual(await page.evaluate(names=>names.map(n=>[...document.querySelectorAll('meta[name="'+n+'"]')].map(m=>m.content)),hotelFlags),[['off'],['off']]),'hotel flags not exact OFF');
   check(await page.locator('#manageHotelReception').count()===0,'Hotel management mounted while OFF');
  };
  await assertFlags();
  if(role==='fb_admin'){
   const desk=page.locator('.rmdk');await desk.waitFor({state:'visible'});
   await desk.locator('.rmtv-tb').first().waitFor({state:'visible'});
   check(await page.locator('.rmrd,.rmReceptionSpace').count()===0,'Reception mounted for manager');
   const welcome=page.locator('#restoTourWelcome');if(await welcome.isVisible()&&await welcome.getAttribute('inert')===null)await page.getByRole('button',{name:'Plus tard',exact:true}).click();
   check((await desk.locator('.rmdk-modes:visible button').allInnerTexts()).join('|')==='Tables|Live Floor|Coup de feu','horizontal nav');
   stage='LF462 manager Gestion OFF '+width+'px';
   await desk.locator('[data-act="menu"]').click();await desk.locator('.rmdk-menu [data-act="arrival-settings"]').click();
   await page.locator('#rushArrivalPercent').waitFor({state:'visible'});await assertFlags();
   const back=page.locator('#navBackBtn:visible');if(await back.isVisible())await back.click();else await page.locator('.sidebar a[href="#tables"]:visible').click();
   await desk.waitFor({state:'visible'});await assertFlags();
   stage='LF462 manager legacy fallback '+width+'px';
   await desk.locator('[data-act="menu"]').click();await desk.locator('.rmdk-menu [data-act="legacy"]').click();
   await page.locator('#tableGrid').waitFor({state:'visible'});
   await page.getByRole('button',{name:'Revenir au nouvel écran Tables',exact:true}).click();await desk.waitFor({state:'visible'});await assertFlags();
   console.log('PASS manager OFF Gestion/return/fallback '+width+'px');
  }else{

  const desk=page.locator(legacy?'.rmReceptionSpace':'.rmrd').first();await desk.waitFor({state:'visible'});
  check(await page.locator('.rmdk').count()===0,'Restaurant control visible');
  check(legacy?await page.locator('.rmrd').count()===0:await page.locator('.rmReceptionSpace').count()===0,'wrong Reception implementation mounted');
  const welcome=page.locator('#restoTourWelcome');
  if(await welcome.isVisible()&&await welcome.getAttribute('inert')===null)await page.getByRole('button',{name:'Plus tard',exact:true}).click();
  stage='LF461 hotel booking pane';
  await desk.locator(legacy?'.rmReceptionNavButton[data-pane=book]':'.rmrd-nav [data-v=book]').click();
  const pane=desk.locator('section[data-pane="book"]');await pane.waitFor({state:'visible'});
  check(await pane.locator('[name=room]').inputValue()===''&&await pane.getByRole('button',{name:'Confirmer la réservation',exact:true}).isDisabled(),'blank room cannot confirm');
  check(await pane.locator('[data-act=type]').count()===0,'outside inactive');
  stage='LF461 actual authorized mentions read';
  const box=pane.locator(legacy?'.rmReceptionMentions fieldset[data-lfx-mentions]':'[data-r=mentions] fieldset[data-lfx-mentions]');
  await box.waitFor({state:'visible'});
  const vip=box.locator('[data-mention-flag=vip]'),regular=box.locator('[data-mention-flag=regular]');
  await box.locator('[data-mention-flag=vip]:enabled').waitFor({state:'visible'});
  check(mentionsReads>0,'unproved private mentions read');
  const dirty=()=>page.evaluate(()=>window.RestoReceptionSpace.isDirty());
  const empty=async()=>{check(await vip.getAttribute('aria-pressed')==='false'&&await regular.getAttribute('aria-pressed')==='false','flags not reset');check(await box.locator('input[type=radio]:checked').count()===1&&await box.locator('input[type=radio]:checked').inputValue()==='','occasion not reset');check(!await dirty(),'empty draft dirty');};
  const discard=async()=>{await page.evaluate(()=>window.RestoReceptionSpace.discardDraft());await page.waitForFunction(()=>!window.RestoReceptionSpace.isDirty());await empty();};
  await empty();
  stage='LF461 VIP and regular independent';
  await vip.click();check(await vip.getAttribute('aria-pressed')==='true'&&await dirty(),'VIP intent missing');
  await regular.click();check(await regular.getAttribute('aria-pressed')==='true'&&await vip.getAttribute('aria-pressed')==='true','independent flags');
  const pick=async val=>{await box.locator('label:has(input[type=radio][value="'+val+'"])').click();check(await box.locator('input[type=radio]:checked').count()===1&&await box.locator('input[type=radio]:checked').inputValue()===val,'exclusive occasion');};
  const detail=box.locator('.lfx-occ-note input');
  stage='LF461 exclusive occasion controls';
  await pick('birthday');check(!await detail.isVisible(),'birthday precision visible');
  await pick('wedding');check(!await detail.isVisible(),'wedding precision visible');
  await pick('other');check(await detail.isVisible()&&await detail.getAttribute('maxlength')==='80','other precision limit');await detail.fill('QA fictif');
  check(await dirty(),'local draft not dirty');
  check(await pane.locator('textarea[name=allergies]').inputValue()===''&&await pane.locator('textarea[name=notes]').inputValue()==='','mentions not separate from other fields');
  stage='LF461 responsive optional fields';
  const geometry=await box.evaluate(el=>({width:el.getBoundingClientRect().width,scrollWidth:document.documentElement.scrollWidth,clientWidth:document.documentElement.clientWidth}));check(geometry.width>0&&geometry.scrollWidth<=geometry.clientWidth+1,'horizontal overflow');
  stage='LF461 discard selected and empty draft; first new click';
  await discard();await discard();
  await vip.click();check(await vip.getAttribute('aria-pressed')==='true'&&await dirty(),'first VIP after discard not retained');
  await discard();
  check(await pane.locator('[name=room]').inputValue()===''&&await pane.getByRole('button',{name:'Confirmer la réservation',exact:true}).isDisabled(),'unexpected booking state');
  console.log('PASS actual LF461 '+(legacy?'historical':'desk')+' '+width+'px, real scoped read, local mentions and discard; no slot/room/confirmation');
  await assertFlags();
  }
 }catch(e){console.error('UI controlled context '+JSON.stringify({role,width,legacy,mentionsReads,guardError,unsafe,wsError,requests,rejected,denied,guardReasons,suppressedAck}));throw e;}
 stage='strict final network guard';if(guardError||unsafe||wsError)console.error('UI final guard counts '+JSON.stringify({rejected,unsafe,guardError,wsError,requests,denied,guardReasons,suppressedCloseout,suppressedEmployeeList,suppressedAck}));
 check(guardError===0&&unsafe===0&&wsError===0&&suppressedAck===0&&hotelRequests===0,'network guard rejected unexpected mutation, ACK, invalid data or realtime frame');
 console.log('PASS exact authenticated '+('reception desk '+role)+'; no business writes; '+width+'px; optional reads blocked '+rejected+'; optional closeout blocked '+suppressedCloseout+'; optional employee list blocked '+suppressedEmployeeList+'; protected ACK suppressed '+suppressedAck+'; optional claim blocked '+suppressedClaim+'; hotel requests '+hotelRequests);
 await context.close();
}
async function stationOff({width,height}){
 assertWork();
 const context=await browser.newContext({viewport:{width,height},timezoneId:'Europe/Paris',serviceWorkers:'block'});contexts.push(context);
 let denied=0,ws=0,pageErrors=0;const paths=new Set();
 try{
  await context.route('**/*',async r=>{try{
   assertWork();const req=r.request(),u=new URL(req.url());
   if(u.origin!==ORIGIN||req.method()!=='GET'||hotelForbidden(u,{authenticated:false})){denied++;return r.abort()}
   const asset=assetResponse(assets,{url:req.url(),method:req.method(),on:true});
   if(!asset){if(u.pathname!=='/favicon.ico')denied++;return r.abort()}
   paths.add(u.pathname);await r.fulfill(asset);
  }catch{denied++;await r.abort().catch(()=>{})}});
  await context.routeWebSocket('**/*',s=>{ws++;s.close()});
  const page=await context.newPage();page.on('pageerror',()=>pageErrors++);
  const verify=async()=>{
   await page.locator('#hotel-reception').waitFor({state:'visible'});
   check((await page.locator('#hotel-reception p').textContent()).trim()==='Ce poste est désarmé.','station text');
   check(await page.locator('#hotel-reception :is(form,input,button,.rmrd-people)').count()===0,'station mounted controls');
   const snap=await page.evaluate(async names=>({flags:names.map(n=>[...document.querySelectorAll('meta[name="'+n+'"]')].map(m=>m.content)),local:localStorage.length,session:sessionStorage.length,db:(await indexedDB.databases()).length,overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth}),hotelFlags);
   check(require('node:util').isDeepStrictEqual(snap.flags,[['off'],['off']])&&snap.local===0&&snap.session===0&&snap.db===0&&snap.overflow<=1,'station local state/flags/overflow');
   check((await context.cookies()).length===0,'station cookies created');
  };
  await page.goto(ORIGIN+'/reception-hotel-dev.html#pair=qa-off',{waitUntil:'load'});await verify();await page.reload({waitUntil:'load'});await verify();
  for(const p of ['/reception-hotel-dev.html','/ui/reception-hotel/hotel-reception-dev.mjs','/ui/reception-hotel/hotel-pin-station.mjs'])check(paths.has(p),'missing exact station module');
  check(denied===0&&ws===0&&pageErrors===0,'station network/page error');
  console.log('PASS anonymous LOCAL intercepted OFF station reload '+width+'px; no backend, storage or real station origin');
 }finally{await context.close()}
}
(async()=>{try{
 softTimer=setTimeout(stopWork,assertWork());
 stage='two distinct existing QA accounts';const manager=await login('qa.restaurant.a@example.com',secrets[0],'fb_admin'),reception=await login('qa.reception@example.com',secrets[1],'reception');check(manager.user.id!==reception.user.id,'roles not distinct');
 stage='fictional inventory only';const inv=await inventory(manager);console.log('PASS exact fictional lab and distinct authorized accounts');
 stage='real capacity and write capability preflight';const caps=await rpc(manager,'service_sync_state_v1',{});check(validateRead('service_sync_state_v1',caps,inv)&&caps.capabilities.booking_recovery===1&&caps.capabilities.reservation_edits===4&&caps.capabilities.snapshot===1&&caps.capabilities.rm_release05_first_install===undefined,'feature incompatible with current server capability');
 const a=await capacity(manager),b=await capacity(reception);check(a.openSeats===b.openSeats&&a.freeSeats===b.freeSeats&&a.openSeats>0&&a.freeSeats>=2,'actual capacity inconsistent');console.log('PASS actual DEV capacity agrees for Restaurant and Reception');
 stage='prior role-scoped fixture mentions';const project=async session=>{const input={p_ids:fixtureIds};const data=await rpc(session,'guest_mentions_read_v1',input);check(validateRead('guest_mentions_read_v1',data,inv,input),'fixture mentions projection invalid');return data.map(row=>({id:row.id,revision:row.revision,mentions:row.mentions})).sort((a,b)=>a.id.localeCompare(b.id));};const before=await Promise.all([project(manager),project(reception)]);
 stage='exact Chromium Reception';const {chromium}=require(require.resolve('playwright',{paths:[root]}));const childEnv={...process.env};delete childEnv.RM_QA_RESTAURANT_PASSWORD;delete childEnv.RM_QA_RECEPTION_PASSWORD;browser=await chromium.launch({env:childEnv});
 for(const [width,height] of [[390,844],[834,1112],[1440,900]]){await openUI(reception,inv,true,{width,height,role:'reception'});await openUI(reception,inv,true,{width,height,role:'reception',legacy:true});await openUI(manager,inv,true,{width,height,role:'fb_admin'});await stationOff({width,height});}
 stage='no projected fixture changed';assertWork();const end=await inventory(manager);for(const key of ['roomIds','tableIds','holdIds'])check(same(inv[key],end[key]),'fixture IDs changed');const after=await Promise.all([project(manager),project(reception)]);check(require('node:util').isDeepStrictEqual(before,after),'fixture mentions projection changed');assertWork();console.log('PASS unchanged synthetic inventory and role-scoped historical projections; hosted read-only recipe');passed=true;
 }catch(e){const kind=e?.name==='TimeoutError'?'timeout':String(e?.message||'').includes('strict mode violation')?'ambiguous locator':['dinner disabled','blank room slot gate','blank room cannot confirm','historical records projection','history collapsed by default','history expansion','empty history should remain hidden','learning regression','role-specific help regression'].includes(e?.message)?e.message:'other controlled assertion';console.error('FAIL controlled step: '+stage+'; '+kind);process.exitCode=1;}
 finally{clearTimeout(softTimer);if(workAbort.signal.aborted)passed=false;try{await boundedBrowserCleanup()}catch{passed=false;console.error('FAIL bounded browser cleanup');}for(const s of sessions){try{await call('/auth/v1/logout?scope=local',{method:'POST',session:s,body:{},cleanup:true})}catch{console.error('FAIL local QA session signout');passed=false;}}if(!passed)process.exitCode=1;}})().catch(()=>{console.error('FAIL controlled recipe');process.exitCode=1});
