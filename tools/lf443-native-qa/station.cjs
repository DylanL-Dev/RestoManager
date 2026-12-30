'use strict';
// Dedicated fictional QA tenant only; no business writes. Temporary identity lifecycle,
// exact local static package on native station origin, then reverse all test grants.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve('candidate'),repo='DylanL-Dev/RestoManager',sha='a4f2455ebbbcdca8bbec2acb5c4b42d3e3916b96';
const tenant='6a750000-0000-4000-8000-000000000001',lab='RestoManager — Laboratoire QA';
const backend='https://lykoybacslvmhtzftqsf.supabase.co',station='https://livefloor-employee-dev.onrender.com',manager='https://dev.livefloor.fr';
const email='qa.restaurant.a@example.com',edge='/functions/v1/rm-employee';
const fixtureIds=new Set(['e9f41af0-c44a-4179-b717-af3e03f70733','fdeff2a4-31a1-49ac-9dd0-c9c74bcea2a4','e288d241-9411-477c-9c78-3693838aeafc','6879eb07-4a93-40b7-b3f8-8c513def1356','730ce21a-ef86-4324-8125-ee67337fe7d1','069f71c4-a1b0-413a-a5b0-58fe9b7a5ebe','4b21e3b4-ff5f-428c-97c7-32bf16d9e9a9','f5d13221-f11a-4710-80ad-1de1174b3e78']);
const check=(v,m)=>{if(!v)throw Error(m)},id=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x),hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const exact=(x,y)=>x&&Object.keys(x).sort().join('|')===Object.keys(y).sort().join('|')&&Object.keys(y).every(k=>x[k]===y[k]);
const sameIds=(a,b)=>a.length===b.length&&new Set(a).size===a.length&&a.every(x=>b.includes(x));
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const packageDir=path.resolve('station-package'),{buildStation}=require(path.join(root,'scripts/build-rm366-station.cjs'));
const manifest=buildStation({source:root,output:packageDir,origin:station,manager,ui:'v2'});
check(manifest.ui==='v2'&&manifest.assetVersion==='215264349920a2ae5116'&&manifest.files.length===44,'package exactness');
check(manifest.files.find(x=>x.path==='employee-station.html')?.sha256==='4f4c1e0a517a65f857535fccfdf6e268dd45bb267ca80b66a67af6badc157438','entry exactness');
const assets=new Map();for(const f of manifest.files){
 const p=path.resolve(packageDir,f.path);check(p.startsWith(packageDir+path.sep)&&fs.realpathSync(p)===p&&fs.lstatSync(p).isFile(),'asset path');const b=fs.readFileSync(p);check(hash(b)===f.sha256,'asset hash');assets.set('/'+f.path,b);
}
if(process.argv.includes('--self-test')){console.log('PASS exact V2 native package, 44 assets, no network');process.exit(0);}
check(process.env.GITHUB_REPOSITORY===repo&&process.env.GITHUB_REF==='refs/heads/alfred/rm-release-04-hosted-dev'&&process.env.GITHUB_RUN_ATTEMPT==='1'&&process.env.LF443_QA_LIVE==='1'&&process.env.LF443_SHA===sha&&/^\d+$/.test(process.env.GITHUB_RUN_ID||''),'one-shot guard');
check(new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())==='2026-12-30','date');
const secret=process.env.RM_QA_RESTAURANT_PASSWORD;check(typeof secret==='string'&&secret.length>0,'credential unavailable');
const cfg=fs.readFileSync(path.join(root,'restomanager-env.js'),'utf8').match(/\{name:'DEV',url:'(https:\/\/[^']+)',publishableKey:'([^']+)'\}/);check(cfg&&cfg[1]===backend&&cfg[2].length>20,'backend config');
const apikey=cfg[2],random=process.env.GITHUB_RUN_ID,profileName='LF443 QA Fictif '+random,postName='LF443 QA Poste '+random,pin=String(crypto.randomInt(10000)).padStart(4,'0');
let auth,profileId,postId,credential,session,pairCode,mayProfile=false,mayPost=false,browser,ctx,stage='initial',success=false,guardError=0,unsafe=0,authVerified=false,baseline,inv;
const counters={pair:0,open:0,profiles:0,snapshot:0,close:0},problems=Object.create(null);
const safeReasons=new Set(['operation response','pair response','profile scope','session response','snapshot scope']);
const noteFault=(reason)=>{guardError++;const k=safeReasons.has(reason)?reason:'route exception';problems[k]=(problems[k]||0)+1;};
let requestCount=0;async function api(url,{method='GET',body,token,origin}={}){
 check(++requestCount<=55,'direct budget');const target=new URL(url,backend);check(target.origin===backend&&!target.hash&&!target.username&&!target.password,'backend allowlist');
 const headers={'content-type':'application/json',...(origin?{Origin:origin,'x-region':'us-east-1'}:{apikey}),...(token?{Authorization:'Bearer '+token}:{})};
 const r=await fetch(target,{method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(9000)});
 check(r.ok,'bounded DEV call rejected');return r.status===204?null:r.json();
}
const route=(name,query)=>'/rest/v1/'+name+'?'+new URLSearchParams(query);
const mcall=async body=>{check(authVerified,'manager not verified');let r=await api(edge,{method:'POST',origin:manager,token:auth.access_token,body});check(r?.ok===true,'manager operation denied');return r;};
const list=async()=>{const r=await mcall({operation:'list'});check(Array.isArray(r.profiles)&&Array.isArray(r.posts)&&r.profiles.every(x=>id(x.id))&&r.posts.every(x=>id(x.id)),'invalid list');return r;};
const find=(rows,name)=>{const a=rows.filter(x=>x.name===name);check(a.length<=1,'ambiguous fixture');return a[0]?.id;};
async function inventory(){
 const filter={restaurant_id:'eq.'+tenant};
 const venues=await api(route('restaurants',{select:'name',id:'eq.'+tenant}),{token:auth.access_token});check(venues.length===1&&venues[0].name===lab,'wrong laboratory');
 const rows=await api(route('reservations',{select:'id,status',...filter}),{token:auth.access_token});check(sameIds(rows.map(r=>r.id),[...fixtureIds])&&rows.every(r=>['released','cancelled'].includes(r.status)),'fixture reservations changed or busy');
 const rooms=await api(route('restaurant_rooms',{select:'id',...filter}),{token:auth.access_token});check(rooms.length===2&&rooms.every(x=>id(x.id)),'rooms changed');
 const tables=await api(route('restaurant_tables',{select:'id,room_id',...filter}),{token:auth.access_token});check(tables.length===40&&tables.every(x=>id(x.id)&&rooms.some(r=>r.id===x.room_id)),'tables changed');
 return {rows,tableIds:new Set(tables.map(t=>t.id)),roomIds:new Set(rooms.map(r=>r.id))};
}
async function authenticate(){
 auth=await api('/auth/v1/token?grant_type=password',{method:'POST',body:{email,password:secret}});check(auth?.user?.email===email&&id(auth.user.id)&&auth.access_token,'auth identity');
 const user=await api('/auth/v1/user',{token:auth.access_token});check(user.id===auth.user.id&&user.email===email&&user.is_anonymous!==true,'Auth mismatch');
 const profile=await api(route('staff_profiles',{select:'user_id,restaurant_id,role,active',user_id:'eq.'+user.id}),{token:auth.access_token});check(profile.length===1&&profile[0].user_id===user.id&&profile[0].restaurant_id===tenant&&profile[0].role==='fb_admin'&&profile[0].active===true,'manager authorization');
 authVerified=true;inv=await inventory();baseline=await list();check(baseline.autonomousEnrollment===true&&baseline.canEnroll===true&&baseline.station===station+'/employee-station.html','native laboratory not enabled');
 check(baseline.service?.open===true&&baseline.service?.day==='2026-12-30'&&baseline.service?.key==='lunch','fictitious service not open');
 check(!find(baseline.profiles,profileName)&&!find(baseline.posts,postName),'fixture name collision');
 console.log('PASS exact QA tenant and native enrollment preflight; eight fictional reservations');
}
async function provision(){
 mayProfile=true;await mcall({operation:'create-profile',name:profileName,role:'host',pin});
 let l=await list();profileId=find(l.profiles,profileName);check(id(profileId)&&l.profiles.find(p=>p.id===profileId)?.role==='host'&&!baseline.profiles.some(p=>p.id===profileId),'temporary profile');
 mayPost=true;let p=await mcall({operation:'enroll',name:postName});check(p.postOrigin==='native'&&p.station===station+'/employee-station.html'&&hex(p.pairCode),'native pair result');pairCode=p.pairCode;
 l=await list();postId=find(l.posts,postName);check(id(postId)&&l.posts.find(p=>p.id===postId)?.postOrigin==='native'&&!baseline.posts.some(p=>p.id===postId),'temporary post');
}
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.woff':'font/woff','.woff2':'font/woff2','.txt':'text/plain'};
async function execute(){
 const {chromium}=require(require.resolve('playwright',{paths:[root]}));browser=await chromium.launch();
 ctx=await browser.newContext({viewport:{width:1280,height:900},timezoneId:'Europe/Paris',serviceWorkers:'block'});let pending=0;
 const allowedProfiles=new Set([...baseline.profiles.map(p=>p.id),profileId]);
 await ctx.routeWebSocket('**/*',ws=>{unsafe++;ws.close();});
 await ctx.route('**/*',async r=>{try{
 const req=r.request(),u=new URL(req.url()),method=req.method();
 if(u.origin===station){
  if(method==='GET'&&u.pathname==='/favicon.ico'&&!u.search)return r.fulfill({status:404,body:''});
  if(method!=='GET'||u.hash||u.username||u.password||!assets.has(u.pathname)||!mime[path.extname(u.pathname)]){unsafe++;return r.abort();}
  return r.fulfill({status:200,body:assets.get(u.pathname),contentType:mime[path.extname(u.pathname)],headers:{'cache-control':'no-store','referrer-policy':'no-referrer','x-robots-tag':'noindex, nofollow','x-content-type-options':'nosniff','content-security-policy':"frame-ancestors 'none'"}});
 }
 if(u.origin!==backend||u.pathname!==edge||u.search||u.hash){unsafe++;return r.abort();}
 if(method==='OPTIONS')return r.continue();
 if(method!=='POST'||(await req.allHeaders()).authorization){unsafe++;return r.abort();}
 const x=req.postDataJSON();let allow=false;
 if(exact(x,{operation:'pair',code:pairCode})&&!credential&&counters.pair===0)allow=true;
 else if(credential&&exact(x,{operation:'profiles',post:credential})&&counters.profiles<6)allow=true;
 else if(credential&&exact(x,{operation:'open',post:credential,employee:profileId,pin})&&!session&&counters.open<2)allow=true;
 else if(session&&exact(x,{operation:'snapshot',post:credential,session})&&counters.snapshot<25)allow=true;
 else if(session&&exact(x,{operation:'close',post:credential,session})&&counters.close<2)allow=true;
 if(!allow){unsafe++;return r.abort()}
 counters[x.operation]++;pending++;
 try{
  let res=await r.fetch({maxRedirects:0,timeout:9000});if(!res.ok()){guardError++;problems['http '+x.operation+' '+res.status()]=(problems['http '+x.operation+' '+res.status()]||0)+1;return r.abort()}
  const data=await res.json();check(data?.ok===true,'operation response');
  if(x.operation==='pair'){check(hex(data.credential),'pair response');credential=data.credential;}
  if(x.operation==='profiles')check(Array.isArray(data.profiles)&&data.profiles.some(p=>p.id===profileId&&p.role==='host')&&data.profiles.every(p=>allowedProfiles.has(p.id)),'profile scope');
  if(x.operation==='open'){check(hex(data.session?.token),'session response');session=data.session.token;}
  if(x.operation==='snapshot'){
   const v=data;check(v.rights?.employeeId===profileId&&v.rights.workPolicy===1&&v.rights.role==='host'&&v.rights.roleLabel==='Accueil Restaurant'&&v.rights.can?.reassign===false&&v.rights.can?.allergies===false&&Array.isArray(v.reservations)&&v.reservations.every(row=>fixtureIds.has(row.id)&&!row.service_notes)&&Array.isArray(v.notifications)&&v.notifications.every(n=>fixtureIds.has(n.reservationId))&&Array.isArray(v.tables)&&v.tables.every(t=>inv.tableIds.has(t.id)),'snapshot scope');
  }
  if(x.operation==='close')session=null;
  return r.fulfill({response:res});
 }finally{pending--;}
 }catch(error){noteFault(error?.message);await r.abort().catch(()=>{});}});
 const page=await ctx.newPage();page.setDefaultTimeout(20000);
 stage='native pair and profile list';await page.goto(station+'/employee-station.html#pair='+pairCode,{waitUntil:'domcontentloaded'});
 await page.locator('.stn2-who-tile').filter({hasText:profileName}).click();
 stage='actual PIN and scoped snapshot';await page.locator('#employeePin [data-rmemp-action=pin-digit]').first().waitFor();
 for(const ch of pin)await page.locator('#employeePin [data-rmemp-action=pin-digit][data-digit="'+ch+'"]').click();
 await page.locator('.stn2 [data-mode=floor]').waitFor();
 check(session&&counters.pair===1&&counters.open===1&&counters.snapshot>=1,'real authenticated service not reached');
 stage='actual PC tablet mobile geometry';for(const size of [{width:1280,height:900},{width:834,height:1112},{width:390,height:844}]){
  await page.setViewportSize(size);await page.locator('.stn2 [data-mode=floor]').waitFor();
  const g=await page.evaluate(()=>({overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth),nav:document.querySelector('.stn2 [data-mode=floor]')?.getClientRects().length}));
  check(g.overflow<=1&&g.nav>0,'responsive layout');
 }
 stage='classic repli with existing session';await page.goto(station+'/employee-station.html?poste=classique',{waitUntil:'domcontentloaded'});
 await page.getByRole('button',{name:'Changer d’utilisateur · '+profileName,exact:true}).waitFor();
 check(await page.locator('.stn2').count()===0,'fallback failed');
 stage='await actual close response and restored profile chooser';
 const closeReply=page.waitForResponse(res=>{try{return res.url()===backend+edge&&res.request().method()==='POST'&&res.request().postDataJSON().operation==='close'}catch{return false;}},{timeout:20000});
 await page.getByRole('button',{name:'Changer d’utilisateur · '+profileName,exact:true}).click();
 check((await closeReply).ok(),'native close HTTP response');
 await page.locator('[data-rmemp-action=pick-profile]').filter({hasText:profileName}).waitFor({state:'visible'});
 const deadline=Date.now()+5000;while(pending&&Date.now()<deadline)await new Promise(r=>setTimeout(r,25));
 check(counters.close===1&&!session,'native session not closed');
 check(!guardError&&!unsafe&&!pending,'strict browser guard');
 console.log('PASS native association, PIN, exact V2 real session, PC/tablet/mobile, classic repli and close; zero business writes');
}
async function cleanup(){
 if(authVerified&&(mayPost||mayProfile)){
  // Resolve only exact run-specific unique names if a response was lost. Never delete or revoke pre-existing IDs.
  const l=await list();const p=find(l.posts,postName),e=find(l.profiles,profileName);
  if(p){check(mayPost&&!baseline.posts.some(x=>x.id===p)&&(!postId||postId===p),'post cleanup scope');await mcall({operation:'revoke-post',id:p});}
  if(e){check(mayProfile&&!baseline.profiles.some(x=>x.id===e)&&(!profileId||profileId===e),'profile cleanup scope');await mcall({operation:'revoke-profile',id:e});}
  const after=await list();check(!find(after.posts,postName)&&!find(after.profiles,profileName)&&sameIds(after.posts.map(x=>x.id),baseline.posts.map(x=>x.id))&&sameIds(after.profiles.map(x=>x.id),baseline.profiles.map(x=>x.id)),'cleanup inventory');
  const actual=await inventory();check(sameIds(actual.rows.map(r=>r.id+':'+r.status),inv.rows.map(r=>r.id+':'+r.status)),'reservation changed');
  console.log('PASS temporary native fixture revoked; original profiles/posts/reservations unchanged');
 }
}
(async()=>{try{stage='auth';await authenticate();stage='temporary identity';await provision();stage='native station in Chromium';await execute();success=true;}catch{console.error('FAIL controlled stage: '+stage+'; requests '+JSON.stringify(counters)+'; invalid '+guardError+'; denied '+unsafe+'; reason '+JSON.stringify(problems));}
 finally{await ctx?.close().catch(()=>{});await browser?.close().catch(()=>{});try{await cleanup();}catch{console.error('FAIL fixture cleanup; inspect exact LF443 QA run label and restore module');success=false;}if(auth?.access_token)try{await api('/auth/v1/logout?scope=local',{method:'POST',body:{},token:auth.access_token});}catch{console.error('FAIL revoke QA auth session');success=false;}if(!success)process.exitCode=1;}})().catch(()=>{console.error('FAIL controlled execution');process.exitCode=1});
