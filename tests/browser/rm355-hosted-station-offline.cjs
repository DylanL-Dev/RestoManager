'use strict';
// Real candidate browser, synthetic local transport. Every request is fulfilled or blocked.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomInt,randomUUID}=require('node:crypto');
const {createRequire}=require('node:module');
const {DEV,STATION,EDGE,decide}=require('./rm355-hosted-policy.cjs');
const {exerciseFixture,exerciseStationHandoff,stationResponseNeeded}=require('./rm355-hosted.cjs');
const candidate=path.resolve(process.env.RM355_CANDIDATE??'candidate');
const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css',
  '.json':'application/json','.svg':'image/svg+xml','.png':'image/png'};
const room=randomUUID(), now=Date.now();
const iso=offset=>new Date(now+offset*60_000).toISOString();
const service={day:new Intl.DateTimeFormat('fr-CA',{timeZone:'Europe/Paris',dateStyle:'short'}).format(now),
  key:'dinner',from:iso(-90),to:iso(150)};
function sample(name,num){
  const table={id:randomUUID(),label:'Table '+num,room_id:room,room_name:'Salle fictive',seats:4};
  const row={id:randomUUID(),version:randomUUID(),guest_name:'RM355-QA-FICTIF-'+num,party_size:2,starts_at:iso(-3),ends_at:iso(87),
    seated_at:null,status:'confirmed',table_ids:[table.id],walkin_type:null,service_notes:'',claimed:false,own_claim:false};
  const rank={id:'mock-'+name,reservations:[row.id],seated:0,reservationsWithNotifications:[row.id]};
  return {table,row,rank,employee:randomUUID(),name,claim:null};
}
(async()=>{
  const {chromium}=createRequire(path.join(candidate,'package.json'))('playwright');
  const browser=await chromium.launch({executablePath:process.env.RM355_OFFLINE_CHROMIUM||undefined,
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  const a=sample('Fictif A',21), b=sample('Fictif B',22), ids=[a.row.id,b.row.id], writes=[];
  try {
    async function device(sample,char,width,profiles=null){
      const ctx=await browser.newContext({serviceWorkers:'block',timezoneId:'Europe/Paris',
        viewport:{width,height:950},hasTouch:width<1000});
      const credential=char.repeat(64), token=char.toUpperCase().repeat(64).toLowerCase().replace(/^./,'0');
      const state={post:credential,token,tokens:new Set([token])};
      let current=sample, validToken=profiles?null:token;
      const headers={'access-control-allow-origin':STATION,
        'access-control-allow-headers':'content-type','access-control-allow-methods':'POST,OPTIONS'};
      await ctx.routeWebSocket('**/*',ws=>ws.close());
      await ctx.route('**/*',async route=>{
        const req=route.request(),u=new URL(req.url()), method=req.method();
        let body;
        if(u.origin===DEV&&method==='POST')try {body=req.postDataJSON()} catch {}
        if(u.origin===DEV && u.pathname===EDGE &&
          stationResponseNeeded(state,body)) await state.pendingResponse?.catch(()=>{});
        const d=decide({url:u.href,method,body,redirect:!!req.redirectedFrom(),origin:(await req.allHeaders()).origin},STATION,state);
        if(u.origin===STATION && d!=='deny'){
          try{
            const f=path.resolve(candidate,'.'+u.pathname);
            if(!f.startsWith(candidate+path.sep))throw Error();
            return await route.fulfill({body:await fs.readFile(f),contentType:types[path.extname(f)]??'application/octet-stream'});
          }catch{return route.fulfill({status:404});}
        }
        if(u.origin!==DEV || u.pathname!==EDGE || d==='deny') {
          if(u.origin===DEV&&method==='POST')state.blocked=true;
          return route.abort();
        }
        if(method==='OPTIONS')return route.fulfill({status:204,headers});
        if(d==='once')state.armed.used=true;
        if(profiles && body.operation==='profiles') return route.fulfill({status:200,json:{ok:true,
          profiles:profiles.map(p=>({id:p.id,displayName:p.name,role:'server'}))},headers});
        if(profiles && body.operation==='open'){
          const profile=profiles.find(p=>p.id===body.employee && p.digits===body.pin);
          if(!profile)return route.fulfill({status:403,json:{ok:false},headers});
          current=profile.sample;
          validToken=randomUUID().replaceAll('-','')+randomUUID().replaceAll('-','');
          return route.fulfill({status:200,json:{ok:true,session:{token:validToken}},headers});
        }
        if(profiles && body.operation==='close'){
          if(body.session===validToken)validToken=null;
          return route.fulfill({status:200,json:{ok:true},headers});
        }
        const {row,table,rank}=current;
        if(body.operation==='snapshot'){
          if(body.session!==validToken)return route.fulfill({status:403,json:{ok:false},headers});
          const available=row.status!=='released';
          const value={ok:true,at:iso(0),service,rights:{employeeId:current.employee,displayName:current.name,roleLabel:'Serveur',
            rank:{id:rank.id,name:sample.name,color:'#abc123'},scopes:['mine'],defaultScope:'mine',can:{accompany:true,install:true}},
            tables:[table],plan:null,links:[],counts:{waiting:available&&row.status!=='seated'?1:0,seated:row.status==='seated'?1:0},
            reservations:available?[{...row,claimed:!!sample.claim,own_claim:sample.claim===token}]:[],
            notifications:available?[{id:'one',reservationId:row.id,kind:'new'}]:[]};
          return route.fulfill({status:200,json:value,headers});
        }
        if(body.operation==='action' && state.armed?.used && body.version===row.version){
          writes.push([sample.name,body.action]);
          if(body.action==='accompany'){row.status='arrived';sample.claim=token;}
          if(body.action==='install'){row.status='seated';row.seated_at=iso(0);sample.claim=null;}
          if(body.action==='release')row.status='released';
          row.version=randomUUID();
          return route.fulfill({status:200,json:{ok:true},headers});
        }
        return route.fulfill({status:403,json:{ok:false},headers});
      });
      const page=await ctx.newPage();
      await page.addInitScript(({credential,token,origin})=>{
        if(location.origin!==origin)return;
        localStorage.setItem('restomanager.employee.post',credential);
        if(token)sessionStorage.setItem('restomanager.employee.session',token);
      },{credential,token:profiles?null:token,origin:STATION});
      page.setDefaultTimeout(7500);
      await page.goto(STATION+'/employee-station.html');
      if(!profiles)await page.getByRole('button',{name:/Changer d’utilisateur/}).waitFor();
      return {page,state};
    }
    const x=await device(b,'a',834), y=await device(b,'b',390);
    await exerciseFixture(x,b.rank,service,ids,'Coup de feu',y);
    const z=await device(a,'c',1440);
    await exerciseFixture(z,a.rank,service,ids,'Live Floor');
    for(const device of [x,y,z])assert.equal(!!device.state.blocked,false);
    assert.deepEqual(writes,['Fictif B','Fictif A'].flatMap(label=>['accompany','install','release'].map(action=>[label,action])));
    const pins=new Set();
    while(pins.size<2)pins.add(String(randomInt(10000)).padStart(4,'0'));
    const profiles=[a,b].map((sample,index)=>({id:sample.employee,name:sample.name,sample,
      digits:[...pins][index]}));
    for(const sample of [a,b]) sample.row.status='confirmed';
    const shared=await device(a,'d',390,profiles), other=await device(b,'e',834,profiles);
    let phase;
    try{
      await exerciseStationHandoff(shared,other,profiles,[a.rank,b.rank],ids,next=>{phase=next;},{});
    }catch(error){throw Error('Échec hors ligne à l’étape « '+phase+' »',{cause:error});}
    console.log('PASS : PIN, navigation, passation A → B, actualisation et rejet de la session A sur deux postes.');
    console.log('PASS : Coup de feu et Live Floor, six actions fictives, observation sur un deuxième poste');
  } finally {await browser.close();}
})().catch(err=>{console.error(err.message,err.cause?.name??'');process.exitCode=1;});
