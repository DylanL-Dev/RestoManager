'use strict';
// Browser recipe for synthetic laboratory only. Requires separate authorized SQL/Edge/setup and native QA approval.
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process'),{randomInt}=require('node:crypto');
const {BACKEND,TENANT,MANAGERS,STATION,EDGE,CANDIDATE,HEX,UUID,managerAllowed,stationAllowed,scopeFor}=require('./qa407-guard.cjs');
const check=(condition,message)=>{if(!condition)throw Error(message)};
const pass=s=>console.log('PASS '+s);
const readRpcs=new Set(['service_sync_state_v1','rm384_room_states_v1','guest_mentions_read_v1','reception_reservations_v1','reception_notifications_v1','reception_availability_v1','rm384_reception_slot_capacity_v1']);
const exact=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).sort().join(',')===keys.slice().sort().join(',');
const webState=b=>exact(b,['p_action','p_payload'])&&b.p_action==='state'&&exact(b.p_payload,[]);
const closeout=b=>exact(b,['p_before','p_date','p_limit'])&&b.p_before===null&&b.p_date===null&&b.p_limit===30;
const stage={name:'preflight'};
if(process.argv.includes('--self-test')){
 check(webState({p_action:'state',p_payload:{}}),'web state');
 check(!webState({p_action:'configure',p_payload:{}}),'mutation');
 check(closeout({p_before:null,p_date:null,p_limit:30}),'closeout read');
 check(!closeout({p_before:null,p_date:null,p_limit:30,extra:true}),'mixed payload');
 pass('recipe self-test, no network');process.exit(0);
}
check(process.env.RM407_QA_LIVE==='1'&&process.env.RM407_SHA===CANDIDATE,'activation/ref missing');
const root=path.resolve('candidate'),run=process.env.GITHUB_RUN_ID||'',attempt=process.env.GITHUB_RUN_ATTEMPT||'';
check(execFileSync('git',['-C',root,'rev-parse','HEAD']).toString().trim()===CANDIDATE,'exact candidate');
check(process.env.RM_QA_RESTAURANT_PASSWORD&&process.env.RM_QA_RECEPTION_PASSWORD,'credentials missing');
const apikeyMatch=fs.readFileSync(path.join(root,'restomanager-env.js'),'utf8').match(/\{name:'DEV',url:'(https:\/\/[^']+)',publishableKey:'([^']+)'\}/);
check(apikeyMatch?.[1]===BACKEND&&apikeyMatch[2].length>20,'DEV configuration mismatch');
const apikey=apikeyMatch[2],address=process.env.RM407_LAB_ADDRESS,rank=process.env.RM407_LAB_RANK;
const pins=[String(randomInt(10000)).padStart(4,'0'),String(randomInt(10000)).padStart(4,'0')];
if(pins[0]===pins[1])pins[1]=String((Number(pins[1])+1)%10000).padStart(4,'0');
const scope=scopeFor(run,attempt,address,rank,pins);
const sessions=[],contexts=[],unexpected=[],postContexts=[];
const {chromium}=require(require.resolve('playwright',{paths:[root]}));
const assets=new Set(execFileSync('git',['-C',root,'ls-files','-z']).toString().split('\0').filter(Boolean));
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
function rejectRoute(route,reason='outside-allowlist'){
 let kind='unknown';
 try{
  const req=route.request(),u=new URL(req.url()),m=req.method();
  const method=['GET','POST','OPTIONS','HEAD','PATCH','DELETE','PUT'].includes(m)?m:'OTHER';
  let name=u.origin===STATION?'station-static':MANAGERS.has(u.origin)?'manager-static':'external';
  if(u.origin===BACKEND){
   if(u.pathname===EDGE){
    let body;try{body=req.postDataJSON()}catch{}
    const op=['list','create-profile','assign-rank','enroll','pair','profiles','open','snapshot','close','revoke-post','revoke-profile','action','reassignment'].includes(body?.operation)?body.operation:'unknown';
    name='edge:'+op;
   }else if(u.pathname.startsWith('/rest/v1/rpc/')){
    const rpc=u.pathname.split('/').pop();
    name='rpc:'+(/^[a-z0-9_]{1,80}$/.test(rpc)?rpc:'other');
   }else name=u.pathname.startsWith('/auth/v1/')?'auth':u.pathname.startsWith('/rest/v1/')?'rest':'backend-other';
  }
  kind=method+' '+name;
 }catch{}
 unexpected.push({stage:stage.name,kind,reason});
 return route.abort().catch(()=>{});
}
async function uiContext({session,origin,width,height,station=false}){
 const context=await browser.newContext({viewport:{width,height},isMobile:width<700,hasTouch:width<1100,timezoneId:'Europe/Paris',serviceWorkers:'block'});contexts.push(context);
 const post={credential:null,tokens:new Set(),inflight:0};postContexts.push(post);
 if(session)await context.addInitScript(({key,value,origin})=>{if(location.origin===origin){localStorage.setItem(key,JSON.stringify(value));localStorage.setItem('restomanager_tutorial_seen_v1','1');}},{key:sessionKey,value:session,origin});
 await context.route('**/*',async route=>{
  post.inflight++;
  try{
   const req=route.request(),u=new URL(req.url()),method=req.method();
   if(MANAGERS.has(u.origin)&&session&&u.origin===origin){const asset=u.pathname.slice(1)||'login.html';const file=path.resolve(root,asset);if(method!=='GET'||!assets.has(asset)||!file.startsWith(root+path.sep))return rejectRoute(route);return route.fulfill({status:200,contentType:mime[path.extname(file)]||'application/octet-stream',body:fs.readFileSync(file)});}
   if(u.origin===STATION){if(method!=='GET'||u.pathname.includes('..')||u.pathname==='/v3-connected.html'||u.pathname==='/login.html'||u.pathname==='/sw.js')return rejectRoute(route);return route.continue();}
   if(u.origin!==BACKEND)return rejectRoute(route);
   if(method==='OPTIONS')return route.continue();
   if(method==='GET'&&session&&(u.pathname.startsWith('/rest/v1/')||u.pathname==='/auth/v1/user'))return route.continue();
   if(method!=='POST')return rejectRoute(route);
   let body;try{body=req.postDataJSON()}catch{return rejectRoute(route)}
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
     if(value?.ok===true&&body.operation==='open'&&HEX.test(value.session?.token))post.tokens.add(value.session.token);
     return route.fulfill({response});
    }
    return rejectRoute(route);
   }
   if(session&&u.pathname.startsWith('/rest/v1/rpc/')){
    const name=u.pathname.split('/').pop();
    if(readRpcs.has(name))return route.continue();
    if((name==='rm015_staff_v1'&&webState(body))||(name==='rm012_services_v1'&&closeout(body)))return route.abort();
   }
   if(session&&u.pathname==='/auth/v1/token'&&u.searchParams.get('grant_type')==='refresh_token')return route.continue();
   if(session&&u.pathname==='/auth/v1/logout'&&u.searchParams.get('scope')==='local')return route.continue();
   return rejectRoute(route);
  }catch{return rejectRoute(route,'transport-or-route-error')}finally{post.inflight--;}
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
 check(snap.ok&&snap.value?.ok===true&&snap.value.rights?.employeeId===entry.id&&snap.value.rights?.role===entry.role&&Array.isArray(snap.value.tables),'real scoped snapshot');
 if(entry.role==='server')check(snap.value.rights?.rank?.id===rank&&snap.value.tables.length>0,'actual scoped rank');
 return {token,tables:new Set(snap.value.tables.map(t=>t.id))};
}
async function cleanup(){
 let ok=true;stage.name='cleanup';
 // No active station should be polling at this point. Let guarded in-flight reads finish
 // before destroying contexts; never remove a route guard or authorize new traffic.
 for(let i=0;i<100&&postContexts.some(p=>p.inflight>0);i++)await new Promise(r=>setTimeout(r,25));
 if(postContexts.some(p=>p.inflight>0))ok=false;
 for(const c of contexts)await c.close().catch(()=>{ok=false});contexts.length=0;
 if(A&&B){try{await list(A,allowedOrigin[0]);for(const id of scope.profileIds){const r=await manager(A,allowedOrigin[0],{operation:'revoke-profile',id});ok=ok&&r.ok;}for(const id of scope.postIds){const r=await manager(A,allowedOrigin[0],{operation:'revoke-post',id});ok=ok&&r.ok;}}catch{ok=false}}
 for(const s of sessions)try{await request(BACKEND+'/auth/v1/logout?scope=local',{token:s.access_token,body:{}})}catch{ok=false}
 return ok;
}
(async()=>{let passed=false,clean=false;
 try{
  stage.name='auth synthetic manager and reception';A=await signin('qa.restaurant.a@example.com',process.env.RM_QA_RESTAURANT_PASSWORD,'fb_admin');B=await signin('qa.restaurant.a@example.com',process.env.RM_QA_RESTAURANT_PASSWORD,'fb_admin');R=await signin('qa.reception@example.com',process.env.RM_QA_RECEPTION_PASSWORD,'reception');
  check(A.access_token!==B.access_token,'distinct Auth sessions');
  const before=await list(A,allowedOrigin[0]);check(before.profiles.length===0&&before.posts.length===0&&(await list(B,allowedOrigin[1])).canEnroll===true,'clean lab, native association allowed');
  const denied=await request(BACKEND+EDGE,{origin:allowedOrigin[0],token:R.access_token,body:{operation:'list'}});
  check(denied.status===403&&!denied.value?.ok,'reception cannot manage employees');pass('actual Auth, roles, both manager domains');
  browser=await chromium.launch({args:['--no-sandbox']});
  stage.name='manager UI create two profiles and assign actual rank';const managerA=await uiContext({session:A,origin:allowedOrigin[0],width:1440,height:900});
  const entries=[...scope.profiles];for(const [name,entry] of entries){await createProfile(managerA,name,entry);await list(A,allowedOrigin[0]);check(UUID.test(entry.id),'profile ID was created');}
  await rankProfile(managerA,entries[0][1].id);const rankRead=await list(A,allowedOrigin[0]);check(rankRead.profiles.some(p=>p.id===entries[0][1].id&&p.rank===rank),'persisted exact rank');pass('manager real UI profiles PIN and saved rank');
  stage.name='first device pairing and personal PIN';const [nameA,nameB]=scope.posts,formA=managerA.page.locator('#rmtmEnroll');
  await formA.locator('input[name=name]').fill(nameA);await formA.getByRole('button',{name:'Générer un code d’association'}).click();await managerA.page.locator('.rmtm-pair input').waitFor();const code=await managerA.page.locator('.rmtm-pair input').inputValue();check(scope.codes.has(code),'actual unique code response');
  const wrong=await request(BACKEND+EDGE,{origin:'https://example.invalid',body:{operation:'pair',code}});check(wrong.status===404,'unknown origin refused without pairing');
  const stationA=await uiContext({width:390,height:844,station:true});
  await stationA.page.getByText('J’ai un code d’association',{exact:true}).click();await stationA.page.locator('#employeePair input[name=credential]').fill(code);await stationA.page.locator('#employeePair button[type=submit]').click();
  const tokenA=await enterStation(stationA,entries[0][1]);
  const reused=await request(BACKEND+EDGE,{origin:STATION,body:{operation:'pair',code}});check(reused.status===403&&!reused.value?.ok,'pair code single use');
  await stationA.page.locator('[data-rmemp-action="mode"][data-mode="rush"]').click();await stationA.page.getByRole('button',{name:'Retour au poste',exact:true}).click();await stationA.page.locator('[data-rmemp-action="mode"][data-mode="floor"]').click();pass('actual phone station pairing, PIN and Coup de feu return');
  stage.name='second device self-association from manager alias';const managerB=await uiContext({session:B,origin:allowedOrigin[1],width:834,height:1194});const formB=managerB.page.locator('#rmtmEnroll');
  await managerB.page.bringToFront();await formB.locator('input[name=name]').fill(nameB);await formB.getByRole('button',{name:'Associer cet appareil'}).click();
  await managerB.page.waitForURL(u=>u.origin===STATION&&u.pathname==='/employee-station.html');
  const tokenB=await enterStation(managerB,entries[1][1]);check(managerB.post.credential!==stationA.post.credential&&tokenA.token!==tokenB.token,'two separate post credentials and sessions');check(tokenB.tables.size>tokenA.tables.size&&[...tokenA.tables].every(id=>tokenB.tables.has(id)),'server restricted rank; host sees all allowed tables');
  const persisted=await list(A,allowedOrigin[0]);check(persisted.posts.length===2&&persisted.canEnroll===false,'two-post rate limit and manager A unaffected');
  pass('second tablet actual self-association with local logout, other manager unaffected');
  stage.name='lock and rapid user switch';await stationA.page.bringToFront();await stationA.page.locator('[data-rmemp-action="lock"]').click();await stationA.page.locator('#employeePin').waitFor();
  const old=await request(BACKEND+EDGE,{origin:STATION,body:{operation:'snapshot',post:stationA.post.credential,session:tokenA.token}});check(old.status===403,'locked token revoked');
  await stationA.page.locator('[data-rmemp-action="switch-user"]').click();await stationA.page.locator('[data-rmemp-action="pick-profile"][data-profile-id="'+entries[1][1].id+'"]').waitFor();
  pass('lock revoked real session, quick user change');
  stage.name='close second station before browser teardown';await managerB.page.bringToFront();
  await managerB.page.locator('[data-rmemp-action="lock"]').click();await managerB.page.locator('#employeePin').waitFor();
  const oldB=await request(BACKEND+EDGE,{origin:STATION,body:{operation:'snapshot',post:managerB.post.credential,session:tokenB.token}});
  check(oldB.status===403,'second locked token revoked');
  await managerB.page.locator('[data-rmemp-action="switch-user"]').click();await managerB.page.locator('[data-rmemp-action="pick-profile"][data-profile-id="'+entries[0][1].id+'"]').waitFor();
  pass('second station closed before browser teardown');
  check(unexpected.length===0,'unexpected network traffic');pass('all functional traffic guards, zero unexpected before cleanup');passed=true;
 }catch{console.error('FAIL controlled RM407 stage: '+stage.name)}
 finally{try{clean=await cleanup()}catch{clean=false;}await browser?.close().catch(()=>{});if(clean)pass('sessions closed and synthetic identities revoked; SQL postflight required');else console.error('FAIL controlled RM407 cleanup');console.log('SAFE unexpected requests '+JSON.stringify(unexpected));if(!passed||!clean||unexpected.length)process.exitCode=1;}
})()
