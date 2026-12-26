'use strict';
// Browser recipe for synthetic laboratory only. Requires separate authorized SQL/Edge/setup and native QA approval.
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process'),{randomInt}=require('node:crypto');
const {BACKEND,TENANT,MANAGERS,STATION,EDGE,CANDIDATE,HEX,UUID,managerAllowed,stationAllowed,managerClaimsAllowed,observeStationSnapshot,observeManagerRevision,scopeFor}=require('./guard.cjs');
const check=(condition,message)=>{if(!condition)throw Error(message)};
const pass=s=>console.log('PASS '+s);
const readRpcs=new Set(['service_sync_state_v1','rm384_room_states_v1','guest_mentions_read_v1','reception_reservations_v1','reception_notifications_v1','reception_availability_v1','rm384_reception_slot_capacity_v1']);
const exact=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).sort().join(',')===keys.slice().sort().join(',');
const webState=b=>exact(b,['p_action','p_payload'])&&b.p_action==='state'&&exact(b.p_payload,[]);
const closeout=b=>exact(b,['p_before','p_date','p_limit'])&&b.p_before===null&&b.p_date===null&&b.p_limit===30;
const stage={name:'preflight'};
// Assigned synthetic bookings must use seat-v2, never first-seat (which
// exclusively accepts an unassigned booking). Preserve exact fixture/version
// scope, the one negative request and the required CLAIMED_ELSEWHERE verdict.
function assignedLegacyNegative(row,projection,target,table){
 check(row?.id===target&&UUID.test(target)&&UUID.test(table)&&UUID.test(row.edit_version)&&
   row.status==='confirmed'&&typeof projection?.revision==='string'&&
   projection.claims?.some(x=>x.reservation_id===target&&x.own===false),'exact assigned negative scope');
 return {endpoint:'/rest/v1/rpc/express_seat_v2',body:{p_revision:projection.revision,p_reservation_id:target,
   p_expected_status:row.status,p_version:row.edit_version,p_tables:[table],p_changes:[]}};
}
if(process.argv.includes('--self-test')){
 check(webState({p_action:'state',p_payload:{}}),'web state');
 check(!webState({p_action:'configure',p_payload:{}}),'mutation');
 check(closeout({p_before:null,p_date:null,p_limit:30}),'closeout read');
 check(!closeout({p_before:null,p_date:null,p_limit:30,extra:true}),'mixed payload');
 const fake='40500000-0000-4000-8000-000000000001',table='40500000-0000-4000-8000-000000000002',version='40500000-0000-4000-8000-000000000003';
 const neg=assignedLegacyNegative({id:fake,status:'confirmed',edit_version:version},{revision:'42',claims:[{reservation_id:fake,own:false}]},fake,table);
 check(neg.endpoint==='/rest/v1/rpc/express_seat_v2'&&JSON.stringify(neg.body)===JSON.stringify({p_revision:'42',p_reservation_id:fake,p_expected_status:'confirmed',p_version:version,p_tables:[table],p_changes:[]}),'assigned route and exact bounded payload');
 let refused=false;try{assignedLegacyNegative({id:table,status:'confirmed',edit_version:version},{revision:'42',claims:[{reservation_id:fake,own:false}]},fake,table)}catch{refused=true}check(refused,'foreign row denied');
 pass('recipe self-test, no network');process.exit(0);
}
check(process.env.RM405_QA_LIVE==='1'&&process.env.RM405_SHA===CANDIDATE,'activation/ref missing');
const root=path.resolve('candidate'),run=process.env.GITHUB_RUN_ID||'',attempt=process.env.GITHUB_RUN_ATTEMPT||'';
check(execFileSync('git',['-C',root,'rev-parse','HEAD']).toString().trim()===CANDIDATE,'exact candidate');
check(process.env.RM_QA_RESTAURANT_PASSWORD&&process.env.RM_QA_RECEPTION_PASSWORD,'credentials missing');
const apikeyMatch=fs.readFileSync(path.join(root,'restomanager-env.js'),'utf8').match(/\{name:'DEV',url:'(https:\/\/[^']+)',publishableKey:'([^']+)'\}/);
check(apikeyMatch?.[1]===BACKEND&&apikeyMatch[2].length>20,'DEV configuration mismatch');
const apikey=apikeyMatch[2],address=process.env.RM405_LAB_ADDRESS,rank=process.env.RM405_LAB_RANK;
const pins=[String(randomInt(10000)).padStart(4,'0'),String(randomInt(10000)).padStart(4,'0')];
if(pins[0]===pins[1])pins[1]=String((Number(pins[1])+1)%10000).padStart(4,'0');
const scope=scopeFor(run,attempt,address,rank,pins);
const fixtureIds=['40500000-0000-4000-8000-000000000001','40500000-0000-4000-8000-000000000002','40500000-0000-4000-8000-000000000003'];
const [target,expiryTarget,rankExcluded]=fixtureIds;
const labels=['QA405 Client A','QA405 Client B','QA405 Hors rang'];
const tables=[process.env.RM405_TABLE_A,process.env.RM405_TABLE_B,process.env.RM405_TABLE_C];
check(tables.every(x=>UUID.test(x))&&new Set(tables).size===3,'exact authorized fixture tables');
for(const id of fixtureIds)scope.reservations.add(id);
const [tableA,tableB,tableC]=tables;const managerReadScope={...scope,managerRevisions:new Set()};
const actionLog=[];
const sessions=[],contexts=[],unexpected=[],postContexts=[];
const {chromium}=require(require.resolve('playwright',{paths:[root]}));
const assets=new Set(execFileSync('git',['-C',root,'ls-files','-z']).toString().split('\0').filter(Boolean));
const stationAssets=new Set([...require(path.join(root,'scripts/build-rm366-station.cjs')).ASSETS,'robots.txt']);
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.woff2':'font/woff2'};
const sessionKey='sb-lykoybacslvmhtzftqsf-auth-token';
const allowedOrigin=[...MANAGERS];
let browser,A,B,R;
async function request(url,{method='POST',token,origin,body}={}){
 const r=await fetch(url,{method,headers:{apikey,...(token?{Authorization:'Bearer '+token}:{}),...(origin?{Origin:origin,'x-region':'us-east-1'}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)}),redirect:'error',signal:AbortSignal.timeout(20000)});
 let value=null;try{value=await r.json()}catch{}return {status:r.status,ok:r.ok,value};
}
async function signin(email,password,role){
 const r=await request(BACKEND+'/auth/v1/token?grant_type=password',{body:{email,password}});
 check(r.ok&&r.value?.access_token&&UUID.test(r.value?.user?.id),'authenticated identity');
 const id=r.value.user.id,token=r.value.access_token;
 const p=await request(BACKEND+'/rest/v1/staff_profiles?select=user_id,restaurant_id,role,active&user_id=eq.'+id,{method:'GET',token});
 check(p.ok&&p.value.length===1&&p.value[0].restaurant_id===TENANT&&p.value[0].role===role&&p.value[0].active===true,'synthetic tenant role');
 sessions.push(r.value);return r.value;
}
async function manager(session,origin,body){
 check(MANAGERS.has(origin)&&managerAllowed(body,scope),'manager request guard');
 return request(BACKEND+EDGE,{token:session.access_token,origin,body});
}
async function list(session,origin){
 const r=await manager(session,origin,{operation:'list',address});
 check(r.ok&&r.value?.ok===true&&r.value.autonomousEnrollment===true&&r.value.station===STATION+'/employee-station.html','native manager list');
 check(r.value.service?.day+':'+r.value.service?.key===address&&r.value.service.open===true,'exact real service rank frame');
 check(Array.isArray(r.value.ranks)&&r.value.ranks.some(x=>x.id===rank)&&Array.isArray(r.value.profiles)&&Array.isArray(r.value.posts),'scoped fixture lists');
 for(const p of r.value.profiles){const entry=scope.profiles.get(p.name??p.displayName);check(entry&&UUID.test(p.id),'unexpected active profile');entry.id=p.id;scope.profileIds.add(p.id);}
 for(const p of r.value.posts){check(scope.posts.has(p.name)&&UUID.test(p.id)&&p.postOrigin==='native','unexpected active post');scope.postIds.add(p.id);}
 return r.value;
}
function rejectRoute(route,reason='not-allowlisted'){
 const req=route.request(),u=new URL(req.url());
 const origin=u.origin===BACKEND?'backend':u.origin===STATION?'station':MANAGERS.has(u.origin)?'manager':'other';
 let routeKind='other-path',op='';
 if(origin==='backend'&&u.pathname===EDGE){
   routeKind='employee-edge';
   try{const a=req.postDataJSON()?.operation;op=['list','create-profile','assign-rank','enroll','pair','profiles','open','snapshot','close','action','reassignment','revoke-profile','revoke-post'].includes(a)?a:'unknown-op';}catch{}
 }else if(origin==='backend'&&/^\/rest\/v1\/rpc\/[a-z_0-9]{1,65}$/.test(u.pathname))routeKind=u.pathname.split('/').pop();
 else if(origin==='backend'&&u.pathname.startsWith('/auth/'))routeKind='auth';
 else if(['manager','station'].includes(origin)&&/^\/[a-zA-Z0-9_./-]{1,95}\.(?:js|mjs|css|html|svg|json|woff2|png)$/.test(u.pathname))routeKind=u.pathname;
 const detail=[stage.name,reason,origin,req.method(),routeKind,op].join(' | ');
 unexpected.push(detail);if(unexpected.length<=8)console.log('SAFE blocked route '+detail);
 return route.abort();
}
async function uiContext({session,origin,width,height,station=false}){
 const context=await browser.newContext({viewport:{width,height},isMobile:width<700,hasTouch:width<1100,timezoneId:'Europe/Paris',serviceWorkers:'block'});contexts.push(context);
 const post={credential:null,tokens:new Set(),employeeByToken:new Map(),observedVersions:new Map()};postContexts.push(post);
 const managerScope={...scope,managerRevisions:new Set()};
 if(session)await context.addInitScript(({key,value,origin})=>{if(location.origin===origin){localStorage.setItem(key,JSON.stringify(value));localStorage.setItem('restomanager_tutorial_seen_v1','1');}},{key:sessionKey,value:session,origin});
 await context.route('**/*',async route=>{
  try{
   const req=route.request(),u=new URL(req.url()),method=req.method();
   if(MANAGERS.has(u.origin)&&session&&u.origin===origin){const asset=u.pathname.slice(1)||'login.html';const file=path.resolve(root,asset);if(method!=='GET'||!assets.has(asset)||!file.startsWith(root+path.sep))return rejectRoute(route);return route.fulfill({status:200,contentType:mime[path.extname(file)]||'application/octet-stream',body:fs.readFileSync(file)});}
   if(u.origin===STATION){if(method==='GET'&&u.pathname==='/favicon.ico')return route.abort();if(method!=='GET'||!stationAssets.has(u.pathname.slice(1)))return rejectRoute(route);return route.continue();}
   if(u.origin!==BACKEND)return rejectRoute(route);
   if(method==='OPTIONS')return route.continue();
   if(method==='GET'&&session&&(u.pathname.startsWith('/rest/v1/')||u.pathname==='/auth/v1/user'))return route.continue();
   if(method!=='POST')return rejectRoute(route);
   let body;try{body=req.postDataJSON()}catch{return rejectRoute(route,'route-exception')}
   if(u.pathname===EDGE){
    const from=req.headers().origin;
    if(MANAGERS.has(from)&&session&&from===origin&&managerAllowed(body,scope)){
     const response=await route.fetch();const value=await response.json().catch(()=>null);
     if(value?.ok===true&&body.operation==='enroll'&&HEX.test(value.pairCode)&&value.postOrigin==='native'&&value.station===STATION+'/employee-station.html')scope.codes.add(value.pairCode);
     return route.fulfill({response});
    }
    if(from===STATION&&stationAllowed(body,scope,post)){
     const response=await route.fetch();const value=await response.json().catch(()=>null);
     if(value?.ok===true&&body.operation==='pair'&&HEX.test(value.credential))post.credential=value.credential;
     if(value?.ok===true&&body.operation==='open'&&HEX.test(value.session?.token)){post.tokens.add(value.session.token);post.employeeByToken.set(value.session.token,body.employee);}
     if(body.operation==='snapshot'&&value?.ok===true&&!observeStationSnapshot(value,scope,post,body.session))return rejectRoute(route,'station-snapshot-contract');
     if(body.operation==='action')actionLog.push({id:body.reservation,action:body.action,ok:value?.ok===true});
     if(body.operation==='close'&&value?.ok===true){post.tokens.delete(body.session);post.observedVersions.delete(body.session);post.employeeByToken.delete(body.session);}
     return route.fulfill({response});
    }
    return rejectRoute(route);
   }
   if(session&&u.pathname.startsWith('/rest/v1/rpc/')){
    const name=u.pathname.split('/').pop();
    if(name==='service_sync_state_v1'){
      if(!exact(body,[]))return rejectRoute(route);
      const response=await route.fetch();const value=await response.json().catch(()=>null);
      if(response.ok()&&!observeManagerRevision(value,managerScope,'fb_admin'))return rejectRoute(route,'manager-marker-contract');
      return route.fulfill({response});
    }
    if(name==='express_claims_v2'&&managerClaimsAllowed(name,body,managerScope,'fb_admin'))return route.continue();
    if(readRpcs.has(name)&&name!=='service_sync_state_v1')return route.continue();
    if((name==='rm015_staff_v1'&&webState(body))||(name==='rm012_services_v1'&&closeout(body)))return route.abort();
   }
   if(session&&u.pathname==='/auth/v1/token'&&u.searchParams.get('grant_type')==='refresh_token')return route.continue();
   if(session&&u.pathname==='/auth/v1/logout'&&u.searchParams.get('scope')==='local')return route.continue();
   return rejectRoute(route);
  }catch{return rejectRoute(route,'route-exception')}
 });
 await context.routeWebSocket('**/*',ws=>{const u=new URL(ws.url());if(u.origin==='wss://lykoybacslvmhtzftqsf.supabase.co'&&u.pathname.startsWith('/realtime/v1/'))ws.connectToServer();else ws.close()});
 const page=await context.newPage();page.setDefaultTimeout(25000);
 if(session){
  await page.goto(origin+'/v3-connected.html');
  await page.waitForFunction(t=>window.RestoNotificationContext?.restaurantId===t&&window.RestoNotificationContext?.role==='fb_admin'&&window.RestoSupabaseReady===true,TENANT);
  const welcome=page.locator('#restoTourWelcome');if(await welcome.isVisible())await page.getByRole('button',{name:'Plus tard',exact:true}).click();
  await page.evaluate(()=>window.RestoScreens.show('administration'));
  const estab=page.locator('#manageEstablishmentToggle');if(await estab.getAttribute('aria-expanded')!=='true')await estab.click();
  const panel=page.locator('#manageEmployees');await panel.locator('summary').first().waitFor({state:'visible'});
  if(!await panel.evaluate(e=>e.open))await panel.locator('summary').first().click();
  await panel.locator('#rmtmEnroll').waitFor();
 }else if(station)await page.goto(STATION+'/employee-station.html');
 return {page,context,post};
}
async function pin(page,code){for(const digit of code)await page.locator('[data-rmemp-action="pin-digit"][data-digit="'+digit+'"]').click();}
async function createProfile(ui,name,entry){
 const {page}=ui,panel=page.locator('#manageEmployees'),add=panel.locator('.rmtm-add');
 if(!await add.evaluate(e=>e.open))await add.locator('summary').click();
 const form=add.locator('form[data-employee-operation="create-profile"]');
 await form.locator('input[name=name]').fill(name);await form.locator('select[name=role]').selectOption(entry.role);
 await form.locator('button[type=submit]').click();await pin(page,entry.pin);
 await panel.locator('[data-profile]').filter({hasText:name}).waitFor();
}
async function rankProfile(ui,id){
 const panel=ui.page.locator('#manageEmployees'),form=panel.locator('[data-profile="'+id+'"] details');
 if(!await form.evaluate(e=>e.open))await form.locator('summary').click();
 const op=form.locator('form[data-employee-operation="assign-rank"]');
 await op.locator('select[name=rank]').selectOption(rank);await op.locator('button[type=submit]').click();await panel.locator('.rmtm-msg').filter({hasText:'Enregistré.'}).waitFor();
}
async function enterStation(ui,entry){
 const {page,post}=ui;await page.bringToFront();
 await page.locator('[data-rmemp-action="pick-profile"][data-profile-id="'+entry.id+'"]').waitFor();
 await page.locator('[data-rmemp-action="pick-profile"][data-profile-id="'+entry.id+'"]').click();await pin(page,entry.pin);
 await page.locator('.employee-modes').waitFor();
 check(HEX.test(post.credential)&&post.tokens.size>=1,'real station proof');
 const token=[...post.tokens].at(-1);const snap=await request(BACKEND+EDGE,{origin:STATION,body:{operation:'snapshot',post:post.credential,session:token}});
 check(observeStationSnapshot(snap.value,scope,post,token),'exact scoped fixture/version observation');
 check(snap.ok&&snap.value?.ok===true&&snap.value.rights?.employeeId===entry.id&&snap.value.rights?.role===entry.role&&Array.isArray(snap.value.tables),'real scoped snapshot');
 if(entry.role==='server')check(snap.value.rights?.rank?.id===rank&&snap.value.tables.length>0,'actual scoped rank');
 return {token,tables:new Set(snap.value.tables.map(t=>t.id)),ui};
}
async function cleanup(){
 let ok=true;for(const c of contexts)await c.close().catch(()=>{ok=false});contexts.length=0;
 if(A&&B){try{await list(A,allowedOrigin[0]);for(const id of scope.profileIds){const r=await manager(A,allowedOrigin[0],{operation:'revoke-profile',id});ok=ok&&r.ok;}for(const id of scope.postIds){const r=await manager(A,allowedOrigin[0],{operation:'revoke-post',id});ok=ok&&r.ok;}}catch{ok=false}}
 for(const s of sessions)try{await request(BACKEND+'/auth/v1/logout?scope=local',{token:s.access_token,body:{}})}catch{ok=false}
 return ok;
}
async function snapshot(p){
 const {post}=p.ui,body={operation:'snapshot',post:post.credential,session:p.token};
 check(stationAllowed(body,scope,post),'snapshot guarded');
 const r=await request(BACKEND+EDGE,{origin:STATION,body});
 check(r.ok&&observeStationSnapshot(r.value,scope,post,p.token),'actual scoped snapshot');
 return r.value;
}
async function observed(p,id){
 const value=await snapshot(p),row=value.reservations.find(x=>x.id===id);
 check(row,'fixture must be visible to holder');return row;
}
async function act(p,id,action){
 const {post}=p.ui,version=post.observedVersions.get(p.token)?.get(id);
 const body={operation:'action',post:post.credential,session:p.token,action,reservation:id,version};
 check(stationAllowed(body,scope,post),'exact synthetic action guarded');
 const r=await request(BACKEND+EDGE,{origin:STATION,body});
 actionLog.push({id,action,ok:r.value?.ok===true});
 return r;
}
async function managerRows(session){
 const ids=fixtureIds.join(',');
 const q='/rest/v1/reservations?select=id,restaurant_id,status,edit_version&restaurant_id=eq.'+TENANT+'&id=in.('+ids+')';
 const r=await request(BACKEND+q,{method:'GET',token:session.access_token});
 check(r.ok&&Array.isArray(r.value)&&r.value.length===fixtureIds.length&&r.value.every(v=>fixtureIds.includes(v.id)&&v.restaurant_id===TENANT&&UUID.test(v.edit_version)),'exact synthetic manager rows');return r.value;
}
async function claims(session,origin){
 const state=await request(BACKEND+'/rest/v1/rpc/service_sync_state_v1',{token:session.access_token,origin,body:{}});
 check(state.ok&&observeManagerRevision(state.value,managerReadScope,'fb_admin'),'actual manager revision on');
 const body={p_revision:state.value.revision};
 check(managerClaimsAllowed('express_claims_v2',body,managerReadScope,'fb_admin'),'exact read guard');
 const result=await request(BACKEND+'/rest/v1/rpc/express_claims_v2',{token:session.access_token,origin,body});
 check(result.ok&&result.value?.revision===body.p_revision&&Array.isArray(result.value.claims)&&
  result.value.claims.every(x=>fixtureIds.includes(x.reservation_id)&&x.own===false),'actual restricted claim projection');
 return result.value;
}
async function waitFor(fn,seconds=25){
 const until=Date.now()+seconds*1000;
 while(Date.now()<until){if(await fn())return;await new Promise(r=>setTimeout(r,700));}
 throw Error('bounded real observation timed out');
}
const actionButton=(page,id,action)=>page.locator('[data-rmemp-action="'+action+'"][data-arrival-id="'+id+'"]');
const article=(page,name)=>page.locator('.rmemp-arr').filter({hasText:name});
const install=(page,table)=>page.locator('[data-rmemp-action="install"][data-table-id="'+table+'"]');
const release=async(page,id)=>{
 await page.locator('[data-rmemp-action="offer-release"][data-id="'+id+'"]').click();
 await page.locator('[data-rmemp-action="release"][data-id="'+id+'"]').click();
};
(async()=>{let passed=false,clean=false;
 try{
  stage.name='auth synthetic manager and reception';A=await signin('qa.restaurant.a@example.com',process.env.RM_QA_RESTAURANT_PASSWORD,'fb_admin');B=await signin('qa.restaurant.a@example.com',process.env.RM_QA_RESTAURANT_PASSWORD,'fb_admin');R=await signin('qa.reception@example.com',process.env.RM_QA_RECEPTION_PASSWORD,'reception');
  check(A.access_token!==B.access_token,'distinct Auth sessions');
  stage.name='wait for exact authorized DEV lab (read-only)';
  // A bounded readiness wait synchronizes the separately authorized SQL activation
  // with the actual protected job. No fixture or profile mutation until marker ON.
  await waitFor(async()=>{
   const state=await request(BACKEND+'/rest/v1/rpc/service_sync_state_v1',{token:A.access_token,origin:allowedOrigin[0],body:{}});
   return state.ok&&state.value?.capabilities?.escort_hold===1;
  },360);
  const before=await list(A,allowedOrigin[0]);check(before.profiles.length===0&&before.posts.length===0&&(await list(B,allowedOrigin[1])).canEnroll===true,'clean lab, native association allowed');
  const initial=await managerRows(A);check(initial.every(x=>x.status==='confirmed'),'exact initial fixtures');
  check((await claims(A,allowedOrigin[0])).claims.length===0,'initial unclaimed');
  const receptionState=await request(BACKEND+'/rest/v1/rpc/service_sync_state_v1',{token:R.access_token,origin:allowedOrigin[0],body:{}});
  check(receptionState.ok&&receptionState.value?.capabilities?.escort_hold===undefined,'no Reception marker');
  const denied=await request(BACKEND+'/rest/v1/rpc/express_claims_v2',{token:R.access_token,origin:allowedOrigin[0],body:{p_revision:receptionState.value.revision}});
  check(!denied.ok,'Reception cannot read claims');pass('actual Auth, roles, both manager domains, claim marker scoped');
  browser=await chromium.launch({args:['--no-sandbox']});
  stage.name='manager UI create two ranked profiles';const managerA=await uiContext({session:A,origin:allowedOrigin[0],width:1440,height:900});
  const entries=[...scope.profiles];
  for(const [name,entry] of entries){await createProfile(managerA,name,entry);await list(A,allowedOrigin[0]);check(UUID.test(entry.id),'profile ID was created');await rankProfile(managerA,entry.id);}
  const rankRead=await list(A,allowedOrigin[0]);check(entries.every(([,entry])=>rankRead.profiles.some(p=>p.id===entry.id&&p.rank===rank)),'persisted exact rank for both');
  pass('manager real UI profiles PIN and saved rank');
  stage.name='first device pairing and personal PIN';const [nameA,nameB]=scope.posts,formA=managerA.page.locator('#rmtmEnroll');
  await formA.locator('input[name=name]').fill(nameA);await formA.getByRole('button',{name:'Générer un code d’association'}).click();await managerA.page.locator('.rmtm-pair input').waitFor();
  const code=await managerA.page.locator('.rmtm-pair input').inputValue();check(scope.codes.has(code),'actual unique code response');
  const stationA=await uiContext({width:390,height:844,station:true});
  await stationA.page.getByText('J’ai un code d’association',{exact:true}).click();
  await stationA.page.locator('#employeePair input[name=credential]').fill(code);await stationA.page.locator('#employeePair button[type=submit]').click();
  const postA=await enterStation(stationA,entries[0][1]);
  stage.name='second station via legacy domain';const managerB=await uiContext({session:B,origin:allowedOrigin[1],width:834,height:1194});const formB=managerB.page.locator('#rmtmEnroll');
  await managerB.page.bringToFront();await formB.locator('input[name=name]').fill(nameB);await formB.getByRole('button',{name:'Associer cet appareil'}).click();await managerB.page.waitForURL(u=>u.origin===STATION&&u.pathname==='/employee-station.html');
  const postB=await enterStation(managerB,entries[1][1]);check(managerB.post.credential!==stationA.post.credential&&postA.token!==postB.token,'two separate post credentials and sessions');
  for(const p of [postA,postB]){
   const s=await snapshot(p);
   check(s.reservations.some(x=>x.id===target)&&s.reservations.some(x=>x.id===expiryTarget)&&!s.reservations.some(x=>x.id===rankExcluded)&&p.tables.has(tableA)&&p.tables.has(tableB)&&!p.tables.has(tableC),'rank scope excludes fixture outside rank');
  }
  const forbidden=initial.find(x=>x.id===rankExcluded);
  check(forbidden.status==='confirmed'&&UUID.test(forbidden.edit_version),'negative fixture only');
  const rankDenied=await request(BACKEND+EDGE,{origin:STATION,body:{operation:'action',post:stationA.post.credential,session:postA.token,action:'accompany',reservation:rankExcluded,version:forbidden.edit_version}});
  check(rankDenied.value?.ok!==true,'server rejects out-of-rank fixture');
  await managerA.context.close();contexts.splice(contexts.indexOf(managerA.context),1);
  pass('native smartphone and tablet sessions, two separate employees and restricted actual rank, direct out-of-rank action rejected');
  // The exact application SHA already passed real claim concurrency, rank denial,
  // foreign install, and the complete 3 minute expiry in run 51951036492.
  // This targeted replay verifies only the previously incomplete real UI path.
  pass('reprise ciblée UI; exclusivity and 3 minute expiry proved on same SHA in run 51951036492');
  stage.name='actual UI acquire in foreground phone';const a=stationA.page,b=managerB.page;
  const foreground=async page=>{await page.bringToFront();await page.waitForFunction(()=>document.visibilityState==='visible');};
  await foreground(a);await actionButton(a,target,'accompany').click();
  stage.name='actual UI installation panel after phone claim';
  await install(a,tableA).waitFor();
  const afterClaim=await observed(postA,target);check(afterClaim.status==='confirmed'&&afterClaim.own_claim===true,'UI claim persisted');
  stage.name='foreground second phone/tablet automatic claim synchronization';
  await foreground(b);
  await article(b,labels[0]).getByText('Un autre poste accompagne ce client.',{exact:true}).waitFor();
  pass('second station foreground automatically shows claim, no manual reload');
  check(await actionButton(b,target,'resume-accompany').count()===0,'other cannot resume');
  stage.name='actual manager projection and protected legacy install negative';
  const projection=await claims(A,allowedOrigin[0]);check(projection.claims.some(x=>x.reservation_id===target),'manager projection visible');
  const row=(await managerRows(A)).find(x=>x.id===target);
  // One explicit negative request, bounded by the exact unmodified fictional reservation, version, table and observed revision.
  check(row.status==='confirmed'&&UUID.test(row.edit_version)&&projection.claims.some(x=>x.reservation_id===target),'negative manager scope');
  const negativeCall=assignedLegacyNegative(row,projection,target,tableA);
  const negative=await request(BACKEND+negativeCall.endpoint,{token:A.access_token,origin:allowedOrigin[0],body:negativeCall.body});
  check(!negative.ok&&String(negative.value?.details??'').includes('CLAIMED_ELSEWHERE'),'manager legacy install rejected by claim guard');
  pass('actual personal UI acquires, other device updates, manager cannot bypass claim');
  stage.name='same session reload and Live Floor resume';const countBefore=actionLog.filter(x=>x.id===target&&x.action==='accompany').length;
  await foreground(a);await a.reload();await actionButton(a,target,'resume-accompany').click();await install(a,tableA).waitFor();
  check(actionLog.filter(x=>x.id===target&&x.action==='accompany').length===countBefore,'reload never reacquires or renews');
  stage.name='real Live Floor reopen and resume';
  await foreground(a);await a.reload();await a.getByRole('button',{name:'Ouvrir le plan Live Floor',exact:true}).click();
  const floor=a.locator('#rmLiveFloor');await floor.locator('[data-id="t-'+tableA+'"]').first().click();await floor.getByRole('button',{name:'Placer la réservation',exact:true}).click();await install(a,tableA).waitFor();
  check(actionLog.filter(x=>x.id===target&&x.action==='accompany').length===countBefore,'plan resume never reacquires');
  await a.getByRole('button',{name:'Annuler la prise en charge',exact:true}).click();
  await foreground(b);await actionButton(b,target,'accompany').waitFor();pass('same real paired session resumes immediately after reload and floor without second request; cancel synchronizes');
  stage.name='Coup de feu real claim and installation';await foreground(b);await b.getByRole('button',{name:'Coup de feu',exact:true}).click();
  let rush=b.locator('#rmExpress');await rush.getByRole('button',{name:new RegExp(labels[0])}).first().click();
  await rush.getByRole('button',{name:'Je l’accompagne',exact:true}).click();await install(b,tableA).waitFor();
  stage.name='actual Coup de feu reload and resume';
  await foreground(b);await b.reload();await b.getByRole('button',{name:'Ouvrir Coup de feu',exact:true}).click();rush=b.locator('#rmExpress');
  await rush.getByRole('button',{name:new RegExp(labels[0])}).first().click();await rush.getByRole('button',{name:'Reprendre l’accompagnement',exact:true}).click();
  stage.name='actual install and occupied visual';await install(b,tableA).click();await b.getByText('Installé déclaré',{exact:true}).first().waitFor();
  check((await observed(postB,target)).status==='seated','actual installed status');
  check(!((await claims(A,allowedOrigin[0])).claims.some(x=>x.reservation_id===target)),'claim consumed');
  check(actionLog.filter(x=>x.id===target&&x.action==='install'&&x.ok).length===1,'one successful install only');
  await waitFor(async()=>{const v=await snapshot(postA);return v.reservations.some(x=>x.id===target&&x.status==='seated');});
  pass('Coup de feu resume and actual installation, synchronizes to other post');
  stage.name='release explicitly and lock';await foreground(b);await release(b,target);
  await waitFor(async()=>{const rows=await managerRows(A);return rows.find(x=>x.id===target).status==='released';});
  await b.locator('[data-rmemp-action="lock"]').click();await b.locator('#employeePin').waitFor();
  const old=await request(BACKEND+EDGE,{origin:STATION,body:{operation:'snapshot',post:managerB.post.credential,session:postB.token}});
  check(old.status===403&&!old.value?.ok,'locked token revoked');
  check((await claims(A,allowedOrigin[1])).claims.length===0,'no claims after explicit release');
  pass('explicit release persisted, old session revoked, both manager domains');
  check(unexpected.length===0,'unexpected network traffic');passed=true;
 }catch{console.error('FAIL controlled RM405 stage: '+stage.name)}
 finally{clean=await cleanup();await browser?.close().catch(()=>{});if(clean)pass('sessions closed and synthetic identities revoked; SQL postflight required');else console.error('FAIL controlled RM405 cleanup');console.log('SAFE unexpected requests '+unexpected.length);if(!passed||!clean||unexpected.length)process.exitCode=1;}
})()
