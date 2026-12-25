'use strict';
// Protected authentic UI DEV synthetic lab only. No raw API bodies, tokens, credentials or customer records in logs.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {createHash}=require('node:crypto');
const BACKEND='https://lykoybacslvmhtzftqsf.supabase.co';
const TENANT='6a750000-0000-4000-8000-000000000001';
const DAY='2027-01-05', SERVICE='dinner', START='2027-01-05T17:00:00.000Z', END='2027-01-05T18:30:00.000Z';
const candidate='4cea5fe963da319a58c90902771ce60b0040f72b';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const run=process.env.GITHUB_RUN_ID||'',attempt=process.env.GITHUB_RUN_ATTEMPT||'';
const stageName=(s)=>{stage=s;};let stage='preflight';
function check(ok,msg){if(!ok)throw new Error(msg);}
// Outside this recipe: legacy Web "state" is not a pure read (rm015_expire may write).
// Continue to abort the precisely identified background call, never permit the multiplex RPC.
function isSuppressedWebState(role,method,name,body){
 return ['fb_admin','reception'].includes(role)&&method==='POST'&&name==='rm015_staff_v1'&&body?.p_action==='state'&&
  Object.keys(body).length===2&&body.p_payload!==null&&typeof body.p_payload==='object'&&!Array.isArray(body.p_payload)&&Object.keys(body.p_payload).length===0;
}
// The manager shell independently loads employee management and service closeout.
// They are NOT exercised by #406. Keep these exact background requests ABORTED,
// and report their named counters separately from any unexpected traffic.
function backgroundOutsideRoomsRecipe(role,method,path,body){
 if(role!=='fb_admin'||method!=='POST'||!body||typeof body!=='object'||Array.isArray(body))return null;
 const keys=Object.keys(body).sort().join(',');
 if(path==='/functions/v1/rm-employee'&&keys==='operation'&&body.operation==='list')return 'employee-list';
 if(path==='/rest/v1/rpc/rm012_services_v1'&&keys==='p_before,p_date,p_limit'&&body.p_before===null&&body.p_date===null&&body.p_limit===30)return 'closeout-initial-read';
 return null;
}
function safeBlockedKind(method,path){
 const rpc=/^\/rest\/v1\/rpc\/([a-z0-9_]{1,80})$/.exec(path);
 return {method:['POST','PATCH','DELETE','PUT'].includes(method)?method:'OTHER',route:rpc?rpc[1]:path.startsWith('/auth/v1/')?'auth-other':path.startsWith('/rest/v1/')?'rest-other':'other'};
}

const sessions=new Map();
const allowed=new Set(['rm384_room_states_v1','rm384_reception_slot_capacity_v1']);
const keyFor=(r,a)=>{const h=createHash('sha256').update('RM395HOSTEDUI\0'+r+':'+a).digest('hex');return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-8${h.slice(17,20)}-${h.slice(20,32)}`;};
function cfg(src){const m=src.match(/\{name:'DEV',url:'(https:\/\/[^']+)',publishableKey:'([^']+)'\}/);check(m&&m[1]===BACKEND&&m[2].length>20,'DEV configuration mismatch');return m[2];}
if(process.argv.includes('--self-test')){
 assert.equal(allowed.has('rm384_set_room_state_v1'),false);assert.match(keyFor('123','1'),uuid);assert.notEqual(keyFor('123','1'),keyFor('123','2'));assert.equal(allowed.has('guest_mentions_write_v1'),false);assert.equal(allowed.has('booking_draft_v3'),false);assert.equal(allowed.has('arbitrary'),false);
 assert.equal(isSuppressedWebState('reception','POST','rm015_staff_v1',{p_action:'state',p_payload:{}}),true);
 assert.equal(isSuppressedWebState('reception','POST','rm015_staff_v1',{p_action:'configure',p_payload:{}}),false);
 assert.equal(isSuppressedWebState('fb_admin','POST','rm015_staff_v1',{p_action:'state',p_payload:{}}),true);
 assert.equal(isSuppressedWebState('server','POST','rm015_staff_v1',{p_action:'state',p_payload:{}}),false);
 assert.equal(isSuppressedWebState('reception','POST','rm015_staff_v1',{p_action:'state',p_payload:{id:'synthetic'}}),false);
 assert.equal(isSuppressedWebState('reception','POST','rm015_staff_v1',{p_action:'state',p_payload:{},extra:true}),false);
 for(const role of ['fb_admin','reception','server','platform_admin']){
  assert.equal(backgroundOutsideRoomsRecipe(role,'POST','/functions/v1/rm-employee',{operation:'list'}),role==='fb_admin'?'employee-list':null);
  assert.equal(backgroundOutsideRoomsRecipe(role,'POST','/rest/v1/rpc/rm012_services_v1',{p_date:null,p_before:null,p_limit:30}),role==='fb_admin'?'closeout-initial-read':null);
 }
 assert.equal(backgroundOutsideRoomsRecipe('fb_admin','POST','/functions/v1/rm-employee',{operation:'enroll'}),null);
 assert.equal(backgroundOutsideRoomsRecipe('fb_admin','POST','/functions/v1/rm-employee',{operation:'list',tenant:'synthetic'}),null);
 assert.equal(backgroundOutsideRoomsRecipe('fb_admin','POST','/rest/v1/rpc/rm012_services_v1',{p_date:'2027-01-05',p_before:null,p_limit:30}),null);
 assert.equal(backgroundOutsideRoomsRecipe('fb_admin','POST','/rest/v1/rpc/rm012_services_v1',{p_date:null,p_before:null,p_limit:30,extra:true}),null);
 assert.equal(backgroundOutsideRoomsRecipe('fb_admin','POST','/rest/v1/rpc/close_service_v3',{p_date:null,p_before:null,p_limit:30}),null);
 assert.equal(backgroundOutsideRoomsRecipe('fb_admin','PATCH','/functions/v1/rm-employee',{operation:'list'}),null);
 assert.equal(backgroundOutsideRoomsRecipe('fb_admin','POST','/functions/v1/rm-employee',null),null);
 assert.deepEqual(safeBlockedKind('POST','/rest/v1/rpc/express_state_v1'),{method:'POST',route:'express_state_v1'});
 assert.deepEqual(safeBlockedKind('PATCH','/rest/v1/secret-uuid'),{method:'PATCH',route:'rest-other'});
 assert.deepEqual(safeBlockedKind('PUT','/auth/v1/private'),{method:'PUT',route:'auth-other'});
 assert.throws(()=>cfg("{name:'DEV',url:'https://prod.invalid',publishableKey:'abcdefghijklmnopqrstuvw'}"));console.log('PASS synthetic guard self-test; no network');process.exit(0);
}
check(process.env.RM406_QA_LIVE==='1'&&process.env.RM406_SHA===candidate&&/^\d{1,20}$/.test(run)&&/^\d{1,8}$/.test(attempt),'activation/ref/run missing');
check(process.env.RM_QA_RESTAURANT_PASSWORD&&process.env.RM_QA_RECEPTION_PASSWORD,'QA credentials missing');
check(require('node:child_process').execFileSync('git',['-C','candidate','rev-parse','HEAD']).toString().trim()===candidate,'exact candidate checkout required');
const apikey=cfg(fs.readFileSync('candidate/restomanager-env.js','utf8'));
const marker='RM406UI-'+run+'-'+attempt;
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
const args={p_day:DAY,p_key:SERVICE};const slot={p_starts:[START]};
let admin=null,reception=null,room=null,roomTouched=false;
const rooms=()=>rpc('rm384_room_states_v1',admin,args);
async function capacity(token){const a=await rpc('rm384_reception_slot_capacity_v1',token,slot);check(Array.isArray(a)&&a.length===1&&a[0].status==='known'&&Number.isInteger(a[0].openSeats)&&Number.isInteger(a[0].freeSeats)&&a[0].freeSeats>=0&&a[0].freeSeats<=a[0].openSeats&&Date.parse(a[0].start)===Date.parse(START),'real aggregate unknown or invalid');return a[0];}
async function cleanup(){let clean=true;stageName('cleanup');if(!admin)return false;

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
const pagesForDiagnostic=new Map();
const receptionProbe={capacity:{},availability:{},exactSlot:null};
async function openUI(role,width,height,theme='dark'){
 const session=sessions.get(role);check(session?.access_token&&session?.refresh_token,'verified session absent');
 const context=await browser.newContext({viewport:{width,height},isMobile:width<700,hasTouch:width<1100,timezoneId:'Europe/Paris',serviceWorkers:'block'});contexts.push(context);
 await context.addInitScript(({key,value,origin,theme})=>{if(location.origin===origin){localStorage.setItem(key,JSON.stringify(value));localStorage.setItem('restomanager_v3_theme',theme);localStorage.setItem('restomanager_tutorial_seen_v1','1');}},{key:store,value:session,origin:ORIGIN,theme});
 let blocked=[],suppressedWebState=0,reads=[],writes=[];const unrelatedBlocked={'employee-list':0,'closeout-initial-read':0};
 await context.route('**/*',async route=>{
  const u=new URL(route.request().url()),method=route.request().method();
  if(u.origin===ORIGIN){const asset=u.pathname.slice(1)||'login.html';if(method!=='GET'||!assets.has(asset)||!path.resolve(root,asset).startsWith(root+path.sep))return route.abort();const file=path.join(root,asset);return route.fulfill({status:200,contentType:mime[path.extname(file)]||'application/octet-stream',body:fs.readFileSync(file)});}
  if(u.origin!==BACKEND){return route.abort();}
  if(['GET','HEAD','OPTIONS'].includes(method))return route.continue();
  if(method==='POST'&&(u.pathname==='/functions/v1/rm-employee'||u.pathname==='/rest/v1/rpc/rm012_services_v1')){
   let body;try{body=route.request().postDataJSON();}catch{}
   const outside=backgroundOutsideRoomsRecipe(role,method,u.pathname,body);
   if(outside){unrelatedBlocked[outside]++;return route.abort();}
  }
  const name=u.pathname.split('/').pop();
  if(method==='POST'&&u.pathname.startsWith('/rest/v1/rpc/')){
   if(readRpcs.has(name)){if(name==='rm384_room_states_v1'&&role!=='fb_admin'){blocked.push({method,path:u.pathname});return route.abort();}reads.push(name);return route.continue();}
   let body;try{body=route.request().postDataJSON();}catch{return route.abort();}
   if(isSuppressedWebState(role,method,name,body)){suppressedWebState++;return route.abort();}

  }
  if(method==='POST'&&u.pathname==='/auth/v1/token'&&u.searchParams.get('grant_type')==='refresh_token')return route.continue();
  if(method==='POST'&&u.pathname==='/auth/v1/logout'&&u.searchParams.get('scope')==='local')return route.continue();
  blocked.push({method,path:u.pathname});return route.abort();
 });
 await context.routeWebSocket('**/*',ws=>{const u=new URL(ws.url());if(u.origin==='wss://lykoybacslvmhtzftqsf.supabase.co'&&u.pathname.startsWith('/realtime/v1/'))ws.connectToServer();else ws.close();});
 const page=await context.newPage();pagesForDiagnostic.set(role,page);page.setDefaultTimeout(25000);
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
 return {page,context,blocked,reads,writes,unrelatedBlocked,get suppressedWebState(){return suppressedWebState;}};
}

async function choosePanel(page,panel){
 await panel.getByLabel('Jour du service').fill(DAY);
 await panel.getByLabel('Jour du service').dispatchEvent('change');
 await panel.getByLabel('Service',{exact:true}).selectOption(SERVICE);
 check(await panel.getByLabel('Jour du service').inputValue()===DAY&&await panel.getByLabel('Service',{exact:true}).inputValue()===SERVICE,'selected context mismatch');
 return panel;
}
async function cardFor(page,panel){
 const id=await page.evaluate(uuid=>{const entry=[...window.RestoSharedRoomIds.entries()].find(([,v])=>v===uuid);return entry?String(entry[0]):null;},room);
 check(typeof id==='string'&&id.length>0&&id.length<256,'room catalog mapping missing');
 const escaped=await page.evaluate(id=>CSS.escape(id),id);
 return panel.locator('[data-card="'+escaped+'"]');
}
async function panelManager(page){
 await page.evaluate(()=>window.RestoScreens.show('administration'));
 const panel=page.locator('#manageRoomsBoard');
 await panel.locator('.rmRoomsBoard').waitFor({state:'attached'});
 const body=await panel.evaluate(n=>n.closest('.managementGroupBody')?.id||'');
 if(body&&await page.locator('#'+body).isHidden())await page.locator('[aria-controls="'+body+'"]').first().click();
 await choosePanel(page,panel);
 check(await page.locator('#manageServiceRooms').count()===0,'duplicate legacy category');
 check(await page.locator('#roomManagerList').evaluate(e=>e.hidden),'legacy list not hidden');
 check(await page.evaluate(()=>typeof window.TableStore==='undefined'),'lexical catalog required');
 return panel;
}
async function waitLimit(page,openSeats){
 await page.waitForFunction(({day,open})=>{
  const percent=Number(globalThis.RestoSharedHours?.arrivalLimitPercent);
  const x=window.RestoRush?.evaluate({date:day,time:'18:00',guests:0},[]);
  return Number.isInteger(percent)&&percent>=40&&percent<=90&&percent%5===0&&x?.invalid!==true&&x?.limit===Math.ceil(open*percent/100)&&x?.max===open;
 },{day:DAY,open:openSeats},{timeout:45000});
}
const quick=async(page)=>{
 await page.evaluate(()=>window.RestoScreens.show('live-floor'));
 const floor=page.locator('#rmLiveFloor');await floor.locator('#srcBtn').filter({hasText:'Service réel · synchronisé'}).waitFor({state:'attached'});
 await floor.locator('#meBtn').click();const entry=floor.locator('#menu [data-sp="rooms"]');await entry.waitFor();await entry.click();
 const dialog=floor.locator('dialog.rmRoomsQuickDialog');await dialog.waitFor();
 check(await dialog.evaluate(d=>d.open&&d.getRootNode() instanceof ShadowRoot),'quick modal wrong context');
 check(await dialog.locator('[data-action="rename"],[data-action="remove"]').count()===0,'catalog actions in quick access');
 await choosePanel(page,dialog);return dialog;
 };
async function containment(page,panel){
 for(const scale of ['100%','130%']){
  await page.evaluate(async scale=>{document.documentElement.style.fontSize=scale;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));},scale);
  const bad=await panel.locator('.rmRoomsStateBtn').evaluateAll(buttons=>buttons.flatMap(b=>{const r=b.getBoundingClientRect(),range=document.createRange(),errors=[];if(r.height<43.5)errors.push('tap');for(const c of b.children){range.selectNodeContents(c);const rr=range.getBoundingClientRect();const one=c.tagName!=='SPAN'||new Set([...range.getClientRects()].map(x=>Math.round(x.top))).size<=1;if(!one||[rr,c.getBoundingClientRect()].some(x=>x.width&&(x.left<r.left-1||x.right>r.right+1||x.top<r.top-1||x.bottom>r.bottom+1)))errors.push('label');}return errors;}));
  if(bad.length)console.log('SAFE geometry '+scale+' tap='+bad.filter(x=>x==='tap').length+' label='+bad.filter(x=>x==='label').length);
  check(bad.length===0,'state control overflow or tap target');
 }
 await page.evaluate(()=>document.documentElement.style.fontSize='');
}
(async()=>{let passed=false;try{
 stageName('two verified Auth roles in lab');
 admin=await login('qa.restaurant.a@example.com',process.env.RM_QA_RESTAURANT_PASSWORD,'fb_admin');
 reception=await login('qa.reception@example.com',process.env.RM_QA_RECEPTION_PASSWORD,'reception');
 const base=await rooms();check(base.rooms.length>=2&&base.rooms.filter(r=>r.active).every(r=>r.state==='open'),'lab initial rooms not all open');room=base.rooms.filter(r=>r.active).map(r=>r.room_id).sort()[0];check(uuid.test(room),'room invalid');
 const initial=await capacity(reception);check(initial.openSeats===base.capacity.open_seats,'initial aggregate differs');
 stageName('manager cards and Reception threshold actual');
 browser=await chromium.launch();
 stageName('initial exact manager Auth and snapshot');const A=await openUI('fb_admin',390,844);
 stageName('initial exact Reception Auth and narrow projection');const B=await openUI('reception',834,1194,'light');
 stageName('initial manager Gestion Salles mount and service selection');const panel=await panelManager(A.page),card=await cardFor(A.page,panel);
 stageName('initial manager room open state');await card.locator('[data-action="state-open"][aria-pressed="true"]').waitFor();
 stageName('initial manager real threshold');await waitLimit(A.page,initial.openSeats);
 stageName('initial Reception real threshold');await waitLimit(B.page,initial.openSeats);
 check(await B.page.locator('#manageRoomsBoard').count()===0,'manager UI leaked');
 check(await B.page.evaluate(()=>window.RestoArrivalBasis?.mode==='reception'),'Reception scope mismatch');
 stageName('read-only Live Floor quick access on phone (same session)');
 const dialog=await quick(A.page);const qcard=await cardFor(A.page,dialog);
 await qcard.locator('[data-action="state-open"][aria-pressed="true"]').waitFor();
 await containment(A.page,dialog);
 stageName('close Live Floor quick dialog');
 await A.page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});
 stageName('navigate same manager session to normal service');
 await A.page.evaluate(()=>window.RestoScreens.show('tables'));
 await A.page.waitForFunction(()=>window.RestoScreens.current()==='tables');
 stageName('resize same touch viewport to tablet landscape');
 await A.page.setViewportSize({width:1194,height:834});
 const account=A.page.locator('#mobileAccountToggle'),touch=await account.isVisible();
 if(touch){stageName('open mobile account menu');await account.click();}
 stageName('open actual Coup de feu mode');
 await A.page.locator(touch?'#mobileAccountMenu':'.sidebar').getByRole('button',{name:'Mode Coup de feu',exact:true}).click();
 await A.page.locator('#rmExpress').waitFor();
 stageName('Coup de feu rooms launcher visible');
 const launcher=A.page.locator('#rmExpress .rmExpressActions [data-rooms-quick]');await launcher.waitFor();await launcher.click();
 stageName('Coup de feu dialog visible and service selectors');
 const express=A.page.locator('#rmExpress dialog.rmRoomsQuickDialog');await express.waitFor();await choosePanel(A.page,express);
 stageName('Coup de feu room card authoritative open');
 const ecard=await cardFor(A.page,express);await ecard.locator('[data-action="state-open"][aria-pressed="true"]').waitFor();
 stageName('Coup de feu 44px and label containment at both text sizes');
 await containment(A.page,express);
 stageName('close Coup de feu dialog');
 await express.getByRole('button',{name:'Fermer les salles du service'}).click();await express.waitFor({state:'detached'});
 stageName('final safe summary of role/transport guard');
 const safeGuard=({blocked,reads,writes,suppressedWebState,unrelatedBlocked})=>({roomWrites:writes.length,capacityRead:reads.includes('rm384_reception_slot_capacity_v1'),managerRoomsRead:reads.includes('rm384_room_states_v1'),suppressedWebState,unrelatedBlocked,blockedKinds:blocked.map(({method,path})=>safeBlockedKind(method,path))});
 console.log('SAFE final manager guard '+JSON.stringify(safeGuard(A)));
 console.log('SAFE final reception guard '+JSON.stringify(safeGuard(B)));
 stageName('final manager room writes zero');check(A.writes.length===0,'unexpected room-state write');
 stageName('final Reception strict read role');check(B.writes.length===0&&B.reads.includes('rm384_reception_slot_capacity_v1')&&!B.reads.includes('rm384_room_states_v1'),'Reception role/transport drift');
 stageName('final observed exact unrelated manager background reads blocked');check(A.unrelatedBlocked['employee-list']>=1&&A.unrelatedBlocked['closeout-initial-read']>=1,'expected background read not reproduced');
 stageName('final blocked manager network request count zero');check(A.blocked.length===0,'unexpected network request blocked');
 stageName('final blocked Reception network request count zero');check(B.blocked.length===0,'unexpected network request blocked');
 console.log('PASS same-session Live Floor to Coup de feu, tablet containment, strict read-only guard');
 passed=true;
 }catch(error){console.error('FAIL controlled RM406 UI step: '+stage+' kind='+(error?.name==='TimeoutError'?'timeout':'controlled'));
  // Only booleans, enum values and public element counts, no booking/profile text or secrets.
  for(const [role,page] of pagesForDiagnostic){try{const info=await page.evaluate(({tenant,role,day})=>{
    const c=window.RestoNotificationContext, own=c?.restaurantId===tenant&&c?.role===role, reader=window.RestoArrivalBasis;
    const r=window.RestoReceptionArrivalState, p=window.RestoSharedHours?.arrivalLimitPercent, mode=['manager','reception'].includes(reader?.mode)?reader.mode:null;
    const x=window.RestoRush?.evaluate({date:day,time:'18:00',guests:0},[]);
    return {own,ready:window.RestoSupabaseReady===true,fullSnapshot:window.RestoSharedDataLoaded===true,managerBoard:!!document.querySelector('#manageRoomsBoard'),receptionMounted:!!document.querySelector('#rmConnectedReception'),mode,
      thresholdConfigured:Number.isInteger(p)&&p>=40&&p<=90&&p%5===0,scopedReception:!!own&&r?.scope===JSON.stringify([tenant,c?.userId])&&typeof r?.revision==='string'&&r.revision.length>0,
      thresholdKnown:Number.isSafeInteger(x?.limit)&&x.limit>=0,invalid:x?.invalid===true,reason:['shared_limit_pending','capacity_pending'].includes(x?.reason)?x.reason:null,serviceOpen:window.ReservationEngine?.isServiceOpen?.(day,'18:00')===true,
      screenTables:window.RestoScreens?.current?.()==='tables',expressVisible:!!document.querySelector('#rmExpress')?.getClientRects().length,launcher:!!document.querySelector('#rmExpress [data-rooms-quick]'),quickDialog:!!document.querySelector('#rmExpress dialog.rmRoomsQuickDialog[open]')};
   },{tenant:TENANT,role,day:DAY});console.log('SAFE UI probe '+role+' '+JSON.stringify(info));}catch{console.log('SAFE UI probe '+role+' unavailable');}}
 }
 finally{for(const context of contexts)await context.close().catch(()=>{});await browser?.close().catch(()=>{});const clean=await cleanup();if(clean)console.log('PASS session cleanup, no room write authorized');else console.error('CLEANUP NOT VERIFIED; inspect exact synthetic room');if(!passed||!clean)process.exitCode=1;}})().catch(()=>{console.error('FAIL unexpected guard; no raw details');process.exitCode=1});

