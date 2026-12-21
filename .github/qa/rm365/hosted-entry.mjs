// RM365 QA: driven by a protected GitHub run. No support for other environments.
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash, randomInt } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
const SHA='8dbf8f080e06d02003ce2581a91c81b8e010296e';
const DEV='https://lykoybacslvmhtzftqsf.supabase.co';
const LAB='6a750000-0000-4000-8000-000000000001';
const MANAGER='https://restomanager-v3-supabase-integration.onrender.com';
const STATION='https://restomanager-employee-qa-dev.onrender.com';
const EDGE=DEV+'/functions/v1/rm-employee';
const TEST_EDGE=DEV+'/functions/v1/rm-employee-qa365';
const EMAIL='qa.restaurant.a@example.com';
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const HEX=/^[a-f0-9]{64}$/;
const assets=["employee-station.html","lucide-local.js","placement-express-adapter.mjs","reservation-details.js","reservation-engine.js","rm-livefloor-data.mjs","rm-livefloor.js","service-v3-express-data.mjs","service-v3-express-simulation.mjs","service-v3-express.css","service-v3-express.mjs","smart-placement-engine.js","ui/employee/rm-employee-api.mjs","ui/employee/rm-employee-floor.mjs","ui/employee/rm-employee-session.mjs","ui/employee/rm-employee-station.css","ui/employee/rm-employee-station.mjs","ui/employee/rm-employee-ui.css","ui/employee/rm-employee-ui.mjs","ui/tokens.css"];
let phase='Origine de la recette', token, apikey;
const stations=[];
const names={profiles:new Set(),posts:new Set()};
function check(ok){if(!ok)throw new Error(phase);}
const req=(url,options={},ms=12000)=>fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(ms)});
const git=(...args)=>execFileSync('git',['-C','candidate',...args],{stdio:['ignore','pipe','ignore']}).toString().trim();
function synthetic(run,slot){
 const hex=createHash('sha256').update('rm365:'+run+':'+slot).digest('hex');
 return hex.slice(0,8)+'-'+hex.slice(8,12)+'-4'+hex.slice(13,16)+'-8'+hex.slice(17,20)+'-'+hex.slice(20,32);
}
async function edge(url,origin,data,auth){
 const response=await req(url,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','x-region':'us-east-1',
  ...(auth?{Authorization:'Bearer '+auth}:{})},body:JSON.stringify(data)});
 check(response.headers.get('access-control-allow-origin')===origin&&response.headers.get('cache-control')==='no-store');
 return {status:response.status,data:await response.json()};
}
const manage=(operation,fields={})=>edge(EDGE,MANAGER,{operation,...fields},token);
const post=(operation,fields={})=>edge(EDGE,STATION,{operation,...fields});
const testPost=(station,id,version,destination)=>edge(TEST_EDGE,STATION,{
 operation:'reassignment',post:station.credential,session:station.token,reservation:id,version,destination
});
const authHeaders=()=>({apikey,Authorization:'Bearer '+token});
async function snapshots(){
 return Promise.all(stations.map(s=>post('snapshot',{post:s.credential,session:s.token})));
}
async function run(){
 check(process.env.GITHUB_ACTIONS==='true'&&process.env.GITHUB_REPOSITORY==='DylanL-Dev/RestoManager'&&
   process.env.GITHUB_REF==='refs/heads/alfred/rm-release-04-hosted-dev'&&process.env.GITHUB_EVENT_NAME==='push'&&
   process.env.GITHUB_RUN_ATTEMPT==='1'&&/^[1-9]\d{6,15}$/.test(process.env.GITHUB_RUN_ID??''));
 check(!['DEBUG','PWDEBUG','NODE_DEBUG','NODE_OPTIONS','SSLKEYLOGFILE'].some(n=>process.env[n]));
 phase='Candidat et accès protégé';
 check(git('rev-parse','HEAD')===SHA&&git('status','--porcelain','--untracked-files=all')==='');
 const basic=process.env.RM355_QA_STATION_BASIC;
 const password=process.env.RM_QA_RESTAURANT_PASSWORD;
 check(/^qa:[a-f0-9]{64}$/.test(basic??'')&&password);
 delete process.env.RM355_QA_STATION_BASIC;
 delete process.env.RM_QA_RESTAURANT_PASSWORD;
 let health;
 try{health=await req(STATION+'/healthz',{},60000);}catch(e){if(e.name!=='TimeoutError')throw e;}
 if(!health||[502,503,504].includes(health.status))health=await req(STATION+'/healthz',{},40000);
 check(health.status===200);await health.body?.cancel();
 const denial=await req(STATION+'/employee-station.html');
 check(denial.status===401&&/^Basic /i.test(denial.headers.get('www-authenticate')??''));
 await denial.body?.cancel();
 for (const asset of assets) {
   const r=await req(STATION+'/'+asset,{headers:{Authorization:'Basic '+Buffer.from(basic).toString('base64')}});
   check(r.status===200&&r.headers.get('cache-control')==='no-store');
   check(Buffer.from(await r.arrayBuffer()).equals(await readFile('candidate/'+asset)));
 }
 phase='Identité du Responsable fictif';
 const routing=await readFile('candidate/restomanager-env.js','utf8');
 apikey=routing.match(/name:'DEV',url:'https:\/\/lykoybacslvmhtzftqsf\.supabase\.co',publishableKey:'(sb_publishable_[a-zA-Z0-9_-]+)'/)?.[1];
 check(apikey);
 const auth=await req(DEV+'/auth/v1/token?grant_type=password',{method:'POST',headers:{apikey,'content-type':'application/json'},
 body:JSON.stringify({email:EMAIL,password})});
 check(auth.ok);
 const session=await auth.json();token=session.access_token;
 check(typeof token==='string'&&session.user?.email===EMAIL&&UUID.test(session.user?.id??''));
 const p=await req(DEV+'/rest/v1/staff_profiles?select=role,active,restaurant_id&limit=2&user_id=eq.'+session.user.id,{headers:authHeaders()});
 check(p.ok);
 const profiles=await p.json();
 check(profiles.length===1&&profiles[0].restaurant_id===LAB&&profiles[0].active===true&&profiles[0].role==='fb_admin');
 const run=process.env.GITHUB_RUN_ID;
 const marker='RM365QA-'+run;
 const fixtures=[synthetic(run,'a'),synthetic(run,'b')];
 console.log('PRET_FENETRE_RM365 '+JSON.stringify({marker,reservations:fixtures,candidate:SHA}));
 phase='Attente service et inventaire QA';
 const until=Date.now()+7*60000;
 let roster;
 while(Date.now()<until){
  const r=await manage('list');
  if(r.status===200&&r.data.ok===true&&r.data.service?.key){
   check(r.data.available>=2&&!r.data.profiles.length&&r.data.posts.every(x=>x.state!=='active'));
   roster=r.data;break;
  }
  check([200,403,503].includes(r.status));
  await sleep(3500);
 }
 check(roster);
 phase='Créer deux profils Serveur et associer deux postes';
 const day=roster.service.day,key=roster.service.key,address=day+':'+key;
 check(/^\d{4}-\d\d-\d\d:(lunch|dinner)$/.test(address));
 for(let i=0;i<2;i++){
  const name=marker+'-serveur-'+i;
  const label=marker+'-poste-'+i;
  const pin=String(randomInt(1000,10000));
  names.profiles.add(name);
  check((await manage('create-profile',{name,role:'server',pin})).status===200);
  const profiles=(await manage('list')).data.profiles.filter(x=>x.name===name);
  check(profiles.length===1&&UUID.test(profiles[0].id)&&profiles[0].role==='server');
  check((await manage('assign-rank',{id:profiles[0].id,rank:'qa-'+run,address})).status===200);
  names.posts.add(label);
  const code=(await manage('enroll',{name:label})).data.pairCode;
  check(HEX.test(code??''));
  const paired=await post('pair',{code});
  check(paired.status===200&&HEX.test(paired.data.credential??'')&&stations.every(s=>s.credential!==paired.data.credential));
  const opened=await post('open',{post:paired.data.credential,employee:profiles[0].id,pin});
  check(opened.status===200&&HEX.test(opened.data.session?.token??''));
  stations.push({label,credential:paired.data.credential,token:opened.data.session.token});
 }
 phase='Comparer les deux états employés avant toute mutation';
 const snap=await snapshots();
 check(snap.every(r=>r.status===200&&r.data.rights?.scopes?.length===1&&r.data.rights.scopes[0]==='mine'));
 const rows=snap.map(r=>r.data.reservations);
 check(rows.every(rs=>Array.isArray(rs)&&rs.length===2&&rs.every(r=>fixtures.includes(r.id))));
 const initial=fixtures.map(id=>rows[0].find(x=>x.id===id));
 check(initial.every(r=>UUID.test(r?.edit_version??r?.version??'')));
 phase='Accompagner chaque réservation fictive depuis son propre poste';
 const claimed=await Promise.all(stations.map((station,i)=>post('action',{
  post:station.credential,session:station.token,action:'accompany',reservation:fixtures[i],
  version:initial[i].edit_version??initial[i].version
 })));
 check(claimed.every(r=>r.status===200&&r.data.ok===true));
 const afterClaim=await snapshots();
 check(afterClaim.every(r=>r.status===200&&r.data.rights?.scopes?.length===1&&r.data.rights.scopes[0]==='mine'&&
  r.data.reservations?.length===2&&r.data.reservations.every(item=>fixtures.includes(item.id))));
 const before=fixtures.map(id=>afterClaim[0].data.reservations.find(x=>x.id===id));
 check(before.every(r=>r?.table_ids?.length===1&&UUID.test(r.table_ids[0])&&UUID.test(r.edit_version??r.version)));
 check(new Set(before.map(r=>r.table_ids[0])).size===2);
 console.log('PRET_GARDE_RM365 '+JSON.stringify({marker,labels:stations.map(s=>s.label),reservations:fixtures}));
 phase='Attente de la passerelle QA et des deux gardes SQL';
 let destination=null;
 const armBy=Date.now()+5*60000;
 while(Date.now()<armBy){
  const prev=await Promise.all(stations.map((s,i)=>testPost(s,fixtures[i],before[i].edit_version??before[i].version,null))).catch(()=>null);
  if(prev&&prev.every(x=>x.status===200)){
   const collect=r=>r.data.choices;
   const opts=prev.map(collect);
   check(opts.every(Array.isArray));
   const ids=opts.map(v=>v.map(t=>t.id??t.table_id));
   const shared=ids[0].filter(x=>ids[1].includes(x)&&UUID.test(x));
   check(shared.length===1&&before.every(r=>!r.table_ids.includes(shared[0])));
   destination=shared[0];break;
  }
  if(prev)check(prev.every(x=>[200,403,404,503].includes(x.status)));
  await sleep(2500);
 }
 check(destination);
 phase='Deux tentatives sur la même destination, une seule peut passer';
 const answers=await Promise.all(stations.map((s,i)=>testPost(s,fixtures[i],before[i].edit_version??before[i].version,destination)));
 const winner=answers.findIndex(x=>x.status===200), loser=answers.findIndex(x=>x.status===409);
 check(winner>=0&&loser>=0&&winner!==loser&&answers[loser].data.code==='conflict');
 phase='Les vues des deux postes convergent';
 let synced=false;
 for(let i=0;i<8;i++){
  const refresh=await snapshots();
  if(refresh.every(r=>{
   if(r.status!==200)return false;
   const updated=r.data.reservations?.find(x=>x.id===fixtures[winner]), refused=r.data.reservations?.find(x=>x.id===fixtures[loser]);
   return updated?.table_ids?.length===1&&updated.table_ids[0]===destination&&updated.status===before[winner].status&&
    (updated.edit_version??updated.version)!==(before[winner].edit_version??before[winner].version)&&
    refused?.table_ids?.[0]===before[loser].table_ids[0]&&refused?.status===before[loser].status&&
    (refused?.edit_version??refused?.version)===(before[loser].edit_version??before[loser].version);
  })){synced=true;break;}
  await sleep(500);
 }
 check(synced);
 console.log('PASS : une seule affectation, autre réservation inchangée, deux instantanés concordants.');
}
try{await run();}
catch{console.error('Échec : '+phase+'. Détails sensibles masqués.');process.exitCode=1;}
finally{
 phase='Nettoyage des seuls comptes et postes fictifs';
 try{
  for(const s of stations) await post('close',{post:s.credential,session:s.token}).catch(()=>{});
  if(names.posts.size||names.profiles.size){
   for(const [kind,op] of [['posts','revoke-post'],['profiles','revoke-profile']]){
    for(const name of names[kind]){
     const m=await manage('list');check(m.status===200);
     const matches=m.data[kind].filter(x=>x.name===name);check(matches.length<=1);
     if(matches.length){check(UUID.test(matches[0].id));check((await manage(op,{id:matches[0].id})).status===200);}
    }
   }
   const end=await manage('list');
   check(end.status===200&&end.data.profiles.every(x=>!names.profiles.has(x.name))&&
     end.data.posts.every(x=>!names.posts.has(x.name)||x.state!=='active'));
   console.log('PASS : profils et postes de test révoqués.');
  }
 }catch{console.error('Nettoyage des profils ou des postes QA non confirmé.');process.exitCode=1;}
 if(token){
  try{check((await req(DEV+'/auth/v1/logout?scope=local',{method:'POST',headers:authHeaders()})).ok);}
  catch{console.error('Déconnexion du Responsable QA non confirmée.');process.exitCode=1;}
 }
}
