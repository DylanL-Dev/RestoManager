'use strict';
// Actual station UI, two isolated browser contexts, fictitious server responses. No remote network.
// This complements, never substitutes for, actual PostgreSQL and hosted authenticated QA.
const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
const {ASSETS}=require('../../scripts/build-rm366-station.cjs');
const root=path.resolve(__dirname,'../..'),allow=new Set(ASSETS),endpoint='/functions/v1/rm-employee';
const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css'};
const postA='1'.repeat(64),postB='2'.repeat(64),tokenA='3'.repeat(64),tokenB='4'.repeat(64);
const guest='00000000-0000-4000-8000-000000000001',table='00000000-0000-4000-8000-000000000021',room='00000000-0000-4000-8000-000000000031';
const prestigeTable='00000000-0000-4000-8000-000000000023',prestige='00000000-0000-4000-8000-000000000033';
const time=Date.now(),iso=t=>new Date(t).toISOString(),day=iso(time).slice(0,10);
let holder=null,status='confirmed',actions=[],version='00000000-0000-4000-8000-0000000005aa';
let prestigeState='reserve',attested=true,snapshotPause=null;
function view(session){const at=iso(Date.now());return {ok:true,at,escort_hold:1,service:{day,key:'dinner',from:iso(time-3600000),to:iso(time+7200000)},
 rights:{employeeId:'employee-fictif',displayName:'Agent fictif',role:'server',roleLabel:'Serveur',rank:{id:'rang-a',name:'Rang A',color:'#168060'},scopes:['mine'],defaultScope:'mine',can:{accompany:true,install:true}},
 tables:[{id:table,label:'Table 21',room_id:room,room_name:'Salle fictive',seats:2},{id:prestigeTable,label:'Table 23',room_id:prestige,room_name:'Prestige fictif',seats:4}],
 room_states:attested?{day,key:'dinner',observedAt:at,rooms:[{room_id:room,state:'open',active:true},{room_id:prestige,state:prestigeState,active:true}]}:null,
 reservations:[{id:guest,guest_name:'Client fictif LF405',hotel_room:null,party_size:2,starts_at:iso(time-60000),ends_at:iso(time+5400000),seated_at:status==='seated'?iso(time):null,status,version,table_ids:[table],walkin_type:null,service_notes:'',claimed:holder!==null,own_claim:holder===session}],
 plan:null,links:[],counts:{waiting:status==='seated'?0:1,seated:status==='seated'?1:0},notifications:[]}}
let error;
const server=http.createServer(async(req,res)=>{
 try{
  const u=new URL(req.url,'http://127.0.0.1');
  if(u.pathname===endpoint&&req.method==='POST'){
   const chunks=[];for await(const chunk of req)chunks.push(chunk);const b=JSON.parse(Buffer.concat(chunks).toString());
   const session=b.post===postA&&b.session===tokenA?tokenA:b.post===postB&&b.session===tokenB?tokenB:null;
   if(!session){res.writeHead(403,{'Content-Type':'application/json'}).end('{"ok":false,"code":"denied"}');return;}
   let value={ok:false,code:'denied'};
   if(b.operation==='snapshot'){if(snapshotPause)await snapshotPause.promise;value=view(session);}
   else if(b.operation==='action'){
    assert.equal(b.reservation,guest);assert.equal(b.version,version);
    actions.push([session===tokenA?'A':'B',b.action]);
    if(b.action==='accompany'&&status==='confirmed'&&!holder){holder=session;value={ok:true};}
    else if(b.action==='cancel-claim'&&holder===session){holder=null;value={ok:true};}
    else if(b.action==='install'&&holder===session){holder=null;status='seated';value={ok:true};}
    else value={ok:false,code:'conflict'};
   }
   res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(value));return;
  }
  const file=decodeURIComponent(u.pathname).slice(1);
  if(req.method!=='GET'||!allow.has(file)){res.writeHead(404).end();return;}
  res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'}).end(fs.readFileSync(path.join(root,file)));
 }catch(e){error=e;res.writeHead(500).end();}
});
(async()=>{
 let browser;
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({headless:true});
  async function open(post,token,width,height,theme='light'){
   const ctx=await browser.newContext({viewport:{width,height},isMobile:width<700,hasTouch:true,serviceWorkers:'block'});
   await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
   await ctx.addInitScript(({post,token,origin,theme})=>{if(location.origin===origin){localStorage.setItem('restomanager.employee.post',post);sessionStorage.setItem('restomanager.employee.session',token);localStorage.setItem('restomanager.employee.theme',theme);}},{post,token,origin,theme});
   const page=await ctx.newPage();await page.goto(origin+'/employee-station.html');await page.getByRole('button',{name:'Live Floor',exact:true}).waitFor();return page;
  }
  const a=await open(postA,tokenA,390,844),b=await open(postB,tokenB,1280,800);
  await a.getByRole('button',{name:'Je l’accompagne',exact:true}).click();
  await a.getByRole('button',{name:'Installer à Table 21',exact:true}).waitFor();
  assert.equal(status,'confirmed');assert.deepEqual(actions,[['A','accompany']]);
  await b.getByText('Un autre poste accompagne ce client.',{exact:true}).waitFor();
  assert.equal(await b.getByRole('button',{name:'Reprendre l’accompagnement',exact:true}).count(),0);
  await a.reload();await a.getByRole('button',{name:'Reprendre l’accompagnement',exact:true}).click();
  await a.getByRole('button',{name:'Installer à Table 21',exact:true}).waitFor();
  assert.deepEqual(actions,[['A','accompany']]);
  await a.reload();await a.getByRole('button',{name:'Ouvrir le plan Live Floor',exact:true}).click();
  const floor=a.locator('#rmLiveFloor');await floor.locator('[data-id="t-'+table+'"]').first().click();
  await floor.getByRole('button',{name:'Placer la réservation',exact:true}).click();
  await a.getByRole('button',{name:'Installer à Table 21',exact:true}).waitFor();
  assert.deepEqual(actions,[['A','accompany']]);
  await a.getByRole('button',{name:'Annuler la prise en charge',exact:true}).click();
  await b.getByRole('button',{name:'Je l’accompagne',exact:true}).waitFor();
  await b.getByRole('button',{name:'Coup de feu',exact:true}).click();
  let rush=b.locator('#rmExpress');await rush.getByRole('button',{name:/Client fictif LF405/}).first().click();
  await rush.getByRole('button',{name:'Je l’accompagne',exact:true}).click();
  await b.getByRole('button',{name:'Installer à Table 21',exact:true}).waitFor();
  assert.deepEqual(actions,[['A','accompany'],['A','cancel-claim'],['B','accompany']]);
  await b.reload();await b.getByRole('button',{name:'Ouvrir Coup de feu',exact:true}).click();
  rush=b.locator('#rmExpress');await rush.getByRole('button',{name:/Client fictif LF405/}).first().click();
  await rush.getByRole('button',{name:'Reprendre l’accompagnement',exact:true}).click();
  await b.getByRole('button',{name:'Installer à Table 21',exact:true}).click();
  await b.getByText('Installé déclaré',{exact:true}).first().waitFor();
  assert.deepEqual(actions,[['A','accompany'],['A','cancel-claim'],['B','accompany'],['B','install']]);
  assert.equal(status,'seated');assert.equal(holder,null);assert.equal(error,undefined);
  console.log('PASS LF405 actual station UI: same session reload, distinct second station, Live Floor, Coup de feu, no repeated claim; mock backend only');

  await b.getByRole('button',{name:'Live Floor',exact:true}).click();
  await b.getByRole('button',{name:'Ouvrir le plan Live Floor',exact:true}).click();
  const plan=b.locator('#rmLiveFloor');
  const item=plan.locator(`[data-id="t-${prestigeTable}"]`).first();
  await plan.getByRole('button',{name:/T23.*En réserve/}).first().waitFor();
  await item.click();
  await plan.locator('#pop').getByText('Aucune nouvelle installation',{exact:true}).waitFor();
  prestigeState='closed';
  await plan.getByRole('button',{name:/T23.*Fermée/}).first().waitFor();
  await plan.locator('#pop').getByText('Aucune nouvelle installation',{exact:true}).waitFor();
  attested=false;
  await plan.getByRole('button',{name:/T23.*À vérifier/}).first().waitFor();
  assert.match(await plan.locator(`[data-id="t-${table}"]`).first().getAttribute('aria-label'),/Installée/);
  attested=true;prestigeState='open';
  await plan.getByRole('button',{name:/T23.*Sans client déclaré/}).first().waitFor();
  await plan.locator('#pop').getByText('La disponibilité est vérifiée au moment de l’installation.',{exact:true}).waitFor();
  snapshotPause=Promise.withResolvers();
  try {
   await plan.getByRole('button',{name:/T23.*À vérifier/}).first().waitFor();
   await plan.locator('#pop').waitFor({state:'hidden'});
   await item.click();
   await plan.locator('#pop').getByText('Aucune nouvelle installation',{exact:true}).waitFor();
  } finally {
   snapshotPause.resolve(); snapshotPause=null;
  }
  await plan.getByRole('button',{name:/T23.*Sans client déclaré/}).first().waitFor();
  assert.equal(error,undefined);
  console.log('PASS LF366 native station UI: live room transitions, absent and expired projection, retained installation; mock backend only');
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(err=>{console.error(err.message);process.exitCode=1;});
