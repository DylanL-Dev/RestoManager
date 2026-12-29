'use strict';
// Actual station UI on a fictional local PIN backend. The durable protocol is covered separately in PostgreSQL.
const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {chromium}=require('playwright');
const {ASSETS,buildStation}=require('../../scripts/build-rm366-station.cjs');
const root=path.resolve(__dirname,'../..'),allow=new Set(ASSETS),endpoint='/functions/v1/rm-employee';
const origin='https://station-livefloor-fixture.example.invalid';
const gateway='https://lykoybacslvmhtzftqsf.supabase.co'+endpoint;
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'lf366-station-'));
const output=path.join(scratch,'station');
const {assetVersion,requiredHeaders}=buildStation({source:root,output,origin});
const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css'};
const postA='1'.repeat(64),postB='2'.repeat(64),tokenA='3'.repeat(64);
const employeeA={id:'00000000-0000-4000-8000-000000000011',displayName:'Agent fictif A',role:'server'};
const employeeB={id:'00000000-0000-4000-8000-000000000012',displayName:'Agent fictif B',role:'server'};
const identities=new Map([[tokenA,{post:postA,employee:employeeA}]]);
let tokenCounter=10;
const passageTable='00000000-0000-4000-8000-000000000023',prestige='00000000-0000-4000-8000-000000000033';
const time=Date.now(),iso=t=>new Date(t).toISOString(),day=iso(time).slice(0,10);
const proof='f'.repeat(64);
let walkinRequests=[],automatic=[],mode='certain',attempt=null,releaseInstall,installationCommitted;
function view(session){
 const {employee,post}=identities.get(session);
 const waiting=attempt?.post===post&&!attempt.acknowledged;
 const at=iso(Date.now());return {ok:true,at,escort_hold:1,service:{day,key:'dinner',from:iso(time-3600000),to:iso(time+7200000)},
 rights:{employeeId:employee.id,displayName:employee.displayName,role:'server',roleLabel:'Serveur',rank:{id:'rang-a',name:'Rang A',color:'#168060'},scopes:['mine'],defaultScope:'mine',can:{accompany:true,install:true,walkinExterior:!waiting,reconcileWalkin:waiting&&attempt.employeeId===employee.id}},
 tables:[{id:passageTable,label:'Table 23',room_id:prestige,room_name:'Prestige fictif',seats:4}],
 room_states:{day,key:'dinner',observedAt:at,rooms:[{room_id:prestige,state:'open',active:true}]},
 reservations:[],plan:null,links:[],counts:{waiting:0,seated:0},notifications:[]}}

let error;
const server=http.createServer(async(req,res)=>{
 try{
  const u=new URL(req.url,'http://127.0.0.1');
  if(u.pathname===endpoint&&req.method==='POST'){
   const chunks=[];for await(const chunk of req)chunks.push(chunk);const b=JSON.parse(Buffer.concat(chunks).toString());
   const reply=(status,value)=>res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(value));
   if(b.operation==='profiles'&&[postA,postB].includes(b.post)){
    reply(200,{ok:true,profiles:[employeeA,employeeB]});return;
   }
   if(b.operation==='open'&&b.pin==='1234'&&[postA,postB].includes(b.post)){
    const employee=[employeeA,employeeB].find(profile=>profile.id===b.employee);
    assert.ok(employee);
    const token=(++tokenCounter).toString(16).padStart(64,'0');
    identities.set(token,{post:b.post,employee});
    reply(200,{ok:true,session:{token}});return;
   }
   const identity=identities.get(b.session);
   const session=identity?.post===b.post?b.session:null;
   if(!session){reply(403,{ok:false,code:'denied'});return;}
   let value={ok:false,code:'denied'};
   if(b.operation==='snapshot')value=view(session);
   else if(b.operation==='close'){identities.delete(session);value={ok:true};}
   else if(b.operation==='walkin-prepare'||b.operation==='walkin-exterior'){
    assert.equal(b.contract,2);
    const payload={command:b.command,table:b.table,guests:b.guests,service:b.service};
    walkinRequests.push({operation:b.operation,...payload});
    if(b.operation==='walkin-prepare'){
     assert.equal(attempt,null);
     attempt={post:b.post,employeeId:identity.employee.id,payload,phase:'prepared'};
     value={ok:true,outcome:'prepared'};
    }else{
     assert.deepEqual(payload,attempt.payload);
     assert.equal(attempt.phase,'prepared');
     attempt.phase='installed';
     if(mode==='lost'){res.writeHead(200,{'Content-Type':'application/json'}).end('{');return;}
     if(mode==='lock'){
      installationCommitted();
      await new Promise(resolve=>{releaseInstall=resolve;});
     }
     value={ok:true,outcome:'installed',command:mode==='wrong-command' ? employeeA.id : b.command,
      employee:mode==='wrong-actor' ? employeeB.id : identity.employee.id,proof:mode==='unverified'?'':proof};
    }
   }
   else if(b.operation==='walkin-auto-ack'&&attempt?.post===b.post&&attempt.employeeId===identity.employee.id){
    assert.equal(b.command,attempt.payload.command);
    assert.equal(b.employee,identity.employee.id);
    assert.equal(b.proof,proof);
    assert.equal(attempt.phase,'installed');
    automatic.push(b.command);
    if(mode==='lost-ack'){
     attempt.acknowledged=true;
     res.writeHead(200,{'Content-Type':'application/json'}).end('{');return;
    }
    attempt.acknowledged=true;
    value={ok:true};
   }
   else if(b.operation==='walkin-reconcile'&&attempt?.post===b.post&&attempt.employeeId===identity.employee.id){
    assert.equal(attempt.phase,'installed');
    value={ok:true,outcome:'installed',command:attempt.payload.command};
   }
   else if(b.operation==='walkin-ack'&&attempt?.post===b.post&&attempt.employeeId===identity.employee.id){
    assert.equal(b.command,attempt.payload.command);
    attempt.acknowledged=true;
    value={ok:true};
   }
   res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(value));return;
  }
  const file=decodeURIComponent(u.pathname).slice(1);
  if(req.method!=='GET'||!allow.has(file)){res.writeHead(404).end();return;}
  if(file!=='employee-station.html')assert.equal(u.searchParams.get('station'),assetVersion,file);
  res.writeHead(200,{...requiredHeaders,'Content-Type':types[path.extname(file)]||'application/octet-stream'}).end(fs.readFileSync(path.join(output,file)));
 }catch(e){error=e;res.writeHead(500).end();}
});
(async()=>{
 let browser;
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const loopback='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
  async function open(post,token,width,height,theme='light'){
   const ctx=await browser.newContext({viewport:{width,height},isMobile:width<700,hasTouch:true,serviceWorkers:'block'});
   await ctx.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.href===gateway){
     const cors={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'content-type, x-region'};
     if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
     assert.equal(route.request().method(),'POST');
     const response=await route.fetch({url:loopback+endpoint});
     return route.fulfill({response,headers:{...response.headers(),...cors}});
    }
    if(url.origin!==origin)return route.abort();
    return route.fulfill({response:await route.fetch({url:loopback+url.pathname+url.search})});
   });
   await ctx.addInitScript(({post,token,origin,theme})=>{if(location.origin===origin){localStorage.setItem('restomanager.employee.post',post);sessionStorage.setItem('restomanager.employee.session',token);localStorage.setItem('restomanager.employee.theme',theme);}},{post,token,origin,theme});
   const page=await ctx.newPage();await page.goto(origin+'/employee-station.html');await page.getByRole('button',{name:'Live Floor',exact:true}).waitFor();return page;
  }
  const tablet=await open(postA,tokenA,820,1180,'dark');
  await tablet.getByRole('button',{name:'Ouvrir le plan Live Floor',exact:true}).click();
  const plan=tablet.locator('#rmLiveFloor');
  await plan.locator(`[data-id="t-${passageTable}"]`).first().click();
  await plan.getByRole('button',{name:'Passage sans réservation',exact:true}).click();
  assert.equal(await tablet.locator('#employeeWalkin [name="table"]').inputValue(),passageTable);
  await tablet.locator('#employeeWalkin [name="guests"]').fill('3');
  // Deny any Passage-specific storage. PIN/session storage is the existing
  // station contract and remains available in this fixture.
  await tablet.evaluate(()=>{
   const write=Storage.prototype.setItem;
   Storage.prototype.setItem=function(key,value){
    if(key.includes('walkin'))throw Error('Test: Passage storage unavailable');
    return write.call(this,key,value);
   };
  });
  mode='lost';
  await tablet.getByRole('button',{name:'Installer le passage',exact:true}).click();
  await tablet.getByRole('button',{name:'Vérifier la demande',exact:true}).waitFor();
  assert.equal(walkinRequests.length,2);
  assert.deepEqual(walkinRequests.map(r=>r.operation),['walkin-prepare','walkin-exterior']);
  assert.equal(walkinRequests[0].command,walkinRequests[1].command);
  assert.equal(walkinRequests[0].table,passageTable);
  assert.equal(walkinRequests[0].guests,3);
  assert.equal(await tablet.evaluate(()=>JSON.stringify([localStorage,sessionStorage]).includes('walkin')),false);
  async function selectProfile(name){
   await tablet.getByRole('button',{name:new RegExp(name)}).click();
   await tablet.getByRole('heading',{name:'Code personnel'}).waitFor();
   await tablet.keyboard.type('1234');
   await tablet.getByRole('button',{name:'Passage',exact:true}).click();
  }
  await tablet.getByRole('button',{name:'Verrouiller',exact:true}).click();
  await tablet.getByRole('heading',{name:'Code personnel'}).waitFor();
  await tablet.getByRole('button',{name:'Annuler',exact:true}).click();
  await selectProfile('Agent fictif B');
  await tablet.getByRole('heading',{name:'Passages installés'}).waitFor();
  assert.equal(await tablet.getByRole('button',{name:'Vérifier la demande'}).count(),0);
  assert.equal(await tablet.getByRole('button',{name:'Installer le passage'}).count(),0);
  await tablet.getByRole('button',{name:'Verrouiller',exact:true}).click();
  await tablet.getByRole('heading',{name:'Code personnel'}).waitFor();
  await tablet.getByRole('button',{name:'Changer d’utilisateur',exact:true}).click();
  await selectProfile('Agent fictif A');
  await tablet.getByRole('button',{name:'Vérifier la demande',exact:true}).click();
  await tablet.getByText('Passage installé.',{exact:true}).waitFor();
  assert.equal(await tablet.getByRole('button',{name:'Installer le passage'}).count(),0);
  await tablet.getByRole('button',{name:'Confirmer le résultat',exact:true}).click();
  await tablet.getByRole('button',{name:'Installer le passage',exact:true}).waitFor();
  assert.equal(walkinRequests.length,2,'no second install across lock and switch');
  assert.equal(await tablet.locator('html').getAttribute('data-theme'),'dark');
  assert.deepEqual(automatic,[]);
  const desktop=await open(postA,[...identities.keys()].at(-1),1440,950);
  const mobile=await open(postA,[...identities.keys()].at(-1),390,844,'dark');
  await desktop.getByRole('button',{name:'Coup de feu',exact:true}).click();
  await desktop.locator('#rmExpress').getByRole('button',{name:'Retour au poste',exact:true}).click();
  async function install(page){
   await page.getByRole('button',{name:'Passage',exact:true}).click();
   await page.locator('#employeeWalkin [name="table"]').selectOption(passageTable);
   await page.getByRole('button',{name:'Installer le passage',exact:true}).click();
  }
  for(const [page,scenario] of [[desktop,'certain'],[tablet,'certain'],[mobile,'lost-ack']]){
   attempt=null;
   mode=scenario;
   await install(page);
   await page.getByText(scenario==='certain'?'Passage installé.':'Passage installé. Vérifiez le résultat si la demande reste en attente.',{exact:true}).waitFor();
   await page.getByRole('button',{name:'Installer le passage',exact:true}).waitFor();
   assert.equal(await page.getByRole('button',{name:'Confirmer le résultat',exact:true}).count(),0);
   assert.equal(automatic.at(-1),attempt.payload.command);
   assert.equal(attempt.acknowledged,true);
  }
  for(const [page,scenario] of [[desktop,'wrong-command'],[mobile,'wrong-actor'],[tablet,'unverified']]){
   attempt=null;
   mode=scenario;
   await install(page);
   await page.getByRole('button',{name:'Vérifier la demande',exact:true}).waitFor();
   assert.equal(automatic.length,3);
   assert.equal(Boolean(attempt.acknowledged),false);
   await page.getByRole('button',{name:'Vérifier la demande',exact:true}).click();
   await page.getByRole('button',{name:'Confirmer le résultat',exact:true}).click();
   await page.getByRole('button',{name:'Installer le passage',exact:true}).waitFor();
  }
  attempt=null;
  mode='lock';
  const committed=new Promise(resolve=>{installationCommitted=resolve;});
  await install(tablet);
  await committed;
  await tablet.getByRole('button',{name:'Verrouiller',exact:true}).click();
  releaseInstall();
  await tablet.getByRole('heading',{name:'Code personnel'}).waitFor();
  assert.equal(automatic.length,3);
  assert.equal(Boolean(attempt.acknowledged),false);
  assert.equal(error,undefined);
  console.log('PASS LF366 Chromium desktop/tablet/mobile: certain receipts, lost replies, forged binding, lock and profile switch; mock backend only');
 }finally{
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
  fs.rmSync(scratch,{recursive:true,force:true});
 }
})().catch(err=>{console.error(err.message);process.exitCode=1;});
