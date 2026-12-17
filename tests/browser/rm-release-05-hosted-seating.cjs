'use strict';

const assert=require('node:assert/strict');
const {createHash,randomUUID}=require('node:crypto');
const {start}=require('./rm-release-05-candidate.cjs');
const {BACKEND,LAB}=require('./rm-release-05-fixture-gate.cjs');
const {exerciseSeating}=require('./rm-release-05-auth-seating.cjs');
const ROLES=[
 ['fb_admin','qa.restaurant.a@example.com','RM_QA_RESTAURANT_PASSWORD'],
 ['reception','qa.reception@example.com','RM_QA_RECEPTION_PASSWORD'],
];

const keys=x=>Object.keys(x??{}).sort().join(',');
const same=(a,b)=>a&&b&&keys(a)===keys(b)&&Object.keys(b).every(k=>JSON.stringify(a[k])===JSON.stringify(b[k]));
function network({url,method,body},origin,expect){
 const u=new URL(url);
 if(u.username||u.password)return false;
 if(u.origin===origin)return ['GET','HEAD'].includes(method);
 if(u.origin!==BACKEND)return false;
 if(u.pathname==='/auth/v1/token'&&u.searchParams.get('grant_type')==='password')
   return method==='OPTIONS'||(method==='POST'&&expect?.kind==='login'&&same(body,expect.body));
 if(method==='GET'){
  if(u.pathname==='/rest/v1/staff_profiles')return expect?.kind==='login'&&/^eq\.[a-f0-9-]{36}$/.test(u.searchParams.get('user_id')??'');
  return u.pathname==='/rest/v1/reservations'&&expect?.kind==='fixture'&&
   u.searchParams.get('restaurant_id')==='eq.'+LAB&&u.searchParams.get('guest_name')==='eq.'+expect.marker;
 }
 if(!u.pathname.startsWith('/rest/v1/rpc/'))return false;
 if(expect?.kind!=='rpc'||u.pathname!=='/rest/v1/rpc/'+expect.name)return false;
 return method==='OPTIONS'||(method==='POST'&&same(body,expect.body));
}
const check=(v,m)=>{if(!v)throw Error(m);};
async function open(browser,origin,role,email,password){
 const context=await browser.newContext({serviceWorkers:'block',acceptDownloads:false});
 let expected=null,blocked=false;
 const page=await context.newPage();
 try {
  await context.route('**/*',async route=>{
   const q=route.request();
   if(q.url()===origin+'/__rm05.html'&&q.method()==='GET')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset=utf-8>'});
   let body;
   try{body=q.postDataJSON();}catch{}
   if(network({url:q.url(),method:q.method(),body},origin,expected)){
    if(q.method()==='POST'&&expected){
     if(expected.used){blocked=true;return route.abort();}
     expected.used=true;
    }
    return route.continue();
   }
   blocked=true;
   return route.abort();
  });
  await context.routeWebSocket('**/*',socket=>{
   const u=new URL(socket.url());
   if(u.protocol==='wss:'&&u.host===new URL(BACKEND).host&&u.pathname==='/realtime/v1/websocket')return socket.connectToServer();
   blocked=true;
   return socket.close();
  });
  await page.goto(origin+'/__rm05.html');
  expected={kind:'login',body:{email,password,gotrue_meta_security:{}}};
  const verified=await page.evaluate(async ({email,password,role,lab,backend})=>{
   const {supabaseEnvironment}=await import('/restomanager-env.js');
   if(supabaseEnvironment.name!=='DEV'||supabaseEnvironment.url!==backend)return null;
   const {createClient}=await import('/vendor/supabase-js.mjs');
   const client=createClient(backend,supabaseEnvironment.publishableKey,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
   const {error,data}=await client.auth.signInWithPassword({email,password});
   if(error||data.user?.email!==email)return null;
   const p=await client.from('staff_profiles').select('role,active,restaurant_id').eq('user_id',data.user.id).single();
   if(p.error||p.data?.role!==role||p.data?.active!==true||p.data?.restaurant_id!==lab)return null;
   window.qa={client};
   return {...p.data,user_id:data.user.id};
  },{email,password,role,lab:LAB,backend:BACKEND});
  expected=null;
  check(!blocked&&verified,`Session ${role==='fb_admin'?'Restaurant':'Réception'} non vérifiée`);
  async function rpc(name,body={},cleanup=false){
   expected={kind:'rpc',name,body};
   try{
    const response=await page.evaluate(async ({name,body})=>{
     const x=await window.qa.client.rpc(name,body);
     return {data:x.data,failed:!!x.error};
    },{name,body});
    check((cleanup||!blocked)&&!response.failed,'Action QA non confirmée : '+name);
    return response.data;
   }finally{expected=null;}
  }
  async function fixture(marker){
   expected={kind:'fixture',marker};
   try{return await page.evaluate(async ({marker,lab})=>{
    const v=await window.qa.client.from('reservations').select('id,restaurant_id,guest_name,party_size,starts_at,ends_at,created_by,status,seated_at,walkin_type,edit_version').eq('restaurant_id',lab).eq('guest_name',marker).limit(2);
    return v.error?null:v.data;
   },{marker,lab:LAB});}finally{expected=null;}
  }
  return {context,page,rpc,fixture,...verified};
 }catch(e){await context.close();throw e;}
}
async function realtime(peer,{id,restaurant_id},receive){
 check(restaurant_id===LAB,'Abonnement hors laboratoire');
 const ready=await peer.page.evaluate(async ({id,lab})=>{
  const qa=window.qa;
  qa.onUpdate=null;
  qa.channel=qa.client.channel('rm05-qa-'+id).on('postgres_changes',
   {event:'UPDATE',schema:'public',table:'reservations',filter:'id=eq.'+id},event=>{
    const r=event.new;
    if(r?.id===id&&r.restaurant_id===lab&&r.status==='seated')qa.onUpdate={
     id:r.id,restaurant_id:r.restaurant_id,status:r.status,guest_name:r.guest_name,party_size:r.party_size,seated_at:r.seated_at
    };
   });
  return await new Promise(resolve=>{
   const tm=setTimeout(()=>resolve(false),7000);
   qa.channel.subscribe(status=>{if(['SUBSCRIBED','CHANNEL_ERROR','TIMED_OUT','CLOSED'].includes(status)){
     clearTimeout(tm);resolve(status==='SUBSCRIBED');
   }});
  });
 },{id,lab:LAB});
 check(ready,'Abonnement Réception non confirmé');
 let stop=false;
 const monitor=(async()=>{
  while(!stop){
   const event=await peer.page.evaluate(()=>window.qa.onUpdate);
   if(event){receive(event);return;}
   await new Promise(resolve=>setTimeout(resolve,150));
  }
 })().catch(()=>{});
 return async()=>{stop=true;await monitor;await peer.page.evaluate(()=>window.qa.client.removeChannel(window.qa.channel));};
}
function runUuid(run,attempt){
 check(/^\d+$/.test(run??'')&&/^\d+$/.test(attempt??''),'Identifiant de job QA invalide');
 const h=createHash('sha256').update('rm05-hosted-seating:'+run+':'+attempt).digest('hex');
 return h.slice(0,8)+'-'+h.slice(8,12)+'-4'+h.slice(13,16)+'-8'+h.slice(17,20)+'-'+h.slice(20,32);
}
async function readSeatingWitness(a,b,marker){
 const [restaurant,reception]=await Promise.all([a.fixture(marker),b.fixture(marker)]);
 const revision=await a.rpc('service_sync_state_v1');
 return [restaurant,reception,revision];
}
async function hosted(root){
 check(process.env.RM05_APPROVED_HOSTED==='1'&&process.env.GITHUB_ACTIONS==='true'&&
  process.env.GITHUB_REPOSITORY==='DylanL-Dev/RestoManager'&&process.env.GITHUB_REF==='refs/heads/alfred/rm-release-04-hosted-dev'&&
  /^\d+$/.test(process.env.GITHUB_RUN_ID??'')&&ROLES.every(r=>process.env[r[2]]),'Recette protégée requise');
 const server=await start(root);
 let browser,a,b,created=false,bookingId=null,held=false;
 const runId=runUuid(process.env.GITHUB_RUN_ID,process.env.GITHUB_RUN_ATTEMPT),key=randomUUID(),marker='RM05-QA-'+runId;
 try{
  browser=await require('playwright').chromium.launch();
  [a,b]=await Promise.all(ROLES.map(([role,email,pw])=>open(browser,server.origin,role,email,process.env[pw])));
  check(a.user_id!==b.user_id,'Les identités QA doivent être distinctes');
  const before=await a.fixture(marker);
  check(Array.isArray(before)&&before.length===0,'Nom QA déjà utilisé ou lecture indisponible');
  let state;
  // The protected runner never activates the lab. Its operator enables only
  // the QA venue briefly after native approval, then disables it independently.
  for(let i=0;i<36;i++){
   state=await a.rpc('service_sync_state_v1');
   if(state?.rm_release05_first_install===true)break;
   if(i===0)console.log('Sessions Restaurant/Réception confirmées ; attente de l’activation du laboratoire');
   await new Promise(resolve=>setTimeout(resolve,5000));
  }
  check(state?.rm_release05_first_install===true,'Laboratoire non activé ; aucune écriture');
  const baseline=await b.rpc('service_sync_state_v1');
  check(baseline?.rm_release05_first_install===true,'Capacité invisible côté Réception');
  const now=Date.parse(state.server_time), minute=60000;
  check(Number.isFinite(now)&&Math.abs(now-Date.now())<2*minute,'Horloge serveur incompatible');
  const at=new Date(Math.ceil((now+3*minute)/(5*minute))*5*minute);
  const end=new Date(+at+60*minute);
  held=true;
  const hold=await a.rpc('booking_draft_v3',{p_key:key,p_action:'hold',p_start:at.toISOString(),p_end:end.toISOString(),p_guests:4});
  check(Array.isArray(hold?.tables)&&hold.tables.length>0&&hold.tables.length<=3,'Pas de table proposée pour la fixture');
  created=true;
  const confirmation=await a.rpc('booking_draft_v3',{p_key:key,p_action:'confirm',p_name:marker,p_notes:'[RESTOMANAGER:EXTERIEUR]'});
  bookingId=confirmation?.booking??null;
  const [rows,seen,revision]=await readSeatingWitness(a,b,marker);
  const fixture=Array.isArray(rows)&&rows.length===1?rows[0]:null;
  check(fixture?.id===bookingId&&fixture.created_by===a.user_id&&seen?.length===1&&seen[0].id===bookingId&&
   revision?.rm_release05_first_install===true&&revision.revisable_reservations?.includes(bookingId),'Dossier fictif confirmé non vérifiable sur les deux postes');
  await exerciseSeating({runId,fixture,restaurant:a,reception:b,picked:hold.tables,
   proof:{capability:true,restaurant_id:LAB,user_id:a.user_id,reservation_id:bookingId,revision:revision.revision,proposals:[hold.tables]},
   subscribeExact:(scope,recv)=>realtime(b,scope,recv),requestInstall:body=>a.rpc('rm_release05_install_v1',body)});
  console.log('PASS : installation Restaurant et notification exacte Réception sans rechargement');
 }catch(error){
  if(/^(?:Session (?:Restaurant|Réception)|Laboratoire|Capacité invisible|Pas de table|Dossier fictif|Abonnement Réception|Événement temps réel|Action QA non confirmée|Fixture QA|Réponse de l’installation)/.test(error?.message??'')){
   console.error('Premier échec avant nettoyage : '+error.message.split('\n')[0]);
  }else console.error('Premier échec avant nettoyage : détail masqué');
  throw error;
 }finally{
  try{
   if(a&&held){
    try{await a.rpc('booking_draft_v3',{p_key:key,p_action:'release'},true);}catch{}
   }
   if(a&&created){
    let rows=await a.fixture(marker);
    check(Array.isArray(rows)&&rows.length<=1,'Nettoyage QA : lecture ambiguë, aucun effacement');
    if(rows.length){
     const x=rows[0];
     check((bookingId===null||x.id===bookingId)&&x.restaurant_id===LAB&&x.guest_name===marker&&
       x.party_size===4&&x.created_by===a.user_id&&x.walkin_type===null,'Nettoyage QA : identité non vérifiée, aucun effacement');
     if(x.status!=='cancelled')await a.rpc('cancel_reservation_v3',{p_reservation_id:x.id},true);
     rows=await a.fixture(marker);
     check(rows?.length===1&&rows[0].id===x.id&&rows[0].status==='cancelled','Annulation QA non confirmée');
     await a.rpc('delete_cancelled_reservation_v3',{p_reservation_id:x.id},true);
     check((await a.fixture(marker))?.length===0,'Suppression du seul dossier QA non confirmée');
    }
    console.log('PASS : aucune réservation fictive résiduelle');
   }
  }finally{try{if(browser)await browser.close();}finally{await server.close();}}
 }
}
function selfTest(){
 const origin='http://127.0.0.1:49100',expect={kind:'rpc',name:'rm_release05_install_v1',body:{p_reservation_id:'test',p_tables:['fixture']}};
 const r={url:BACKEND+'/rest/v1/rpc/'+expect.name,method:'POST',body:expect.body};
 assert.equal(network(r,origin,expect),true);
 assert.equal(network({...r,body:{...expect.body,p_reservation_id:'autre'}},origin,expect),false);
 assert.equal(network({...r,url:'https://prod.invalid/rest/v1/rpc/'+expect.name},origin,expect),false);
 assert.equal(network({...r,method:'PATCH'},origin,expect),false);
 assert.equal(network(r,origin,null),false);
 const marker='RM05-QA-example',f={kind:'fixture',marker};
 const fetch={url:BACKEND+'/rest/v1/reservations?restaurant_id=eq.'+LAB+'&guest_name=eq.'+marker,method:'GET'};
 assert.equal(network(fetch,origin,f),true);
 assert.equal(network({...fetch,url:fetch.url+'different'},origin,f),false);
 assert.equal(network(fetch,origin,null),false);
 assert.equal(runUuid('12','1'),runUuid('12','1'));
 assert.notEqual(runUuid('12','1'),runUuid('12','2'));
 assert.throws(()=>runUuid('12','invalid'));
 console.log('PASS : l’opération ne peut viser que le dossier vérifié sur DEV');
}
if(require.main===module){
 if(process.argv[2]==='--self-test')selfTest();
 else hosted(process.argv[2]).catch(error=>{
  // Print only own controlled strings. SDK/network payloads and sessions stay private.
  console.error('Recette authentifiée non validée. Les détails de session restent privés.');
  if(/^(?:Recette protégée|Candidat Git inattendu|Session (?:Restaurant|Réception) non vérifiée|Laboratoire non activé|Capacité invisible|Pas de table|Dossier fictif|Abonnement Réception|Événement temps réel|Nettoyage QA|Annulation QA|Suppression du seul dossier QA|Action QA non confirmée)/.test(error?.message??''))console.error(error.message.split('\n')[0]);
  process.exitCode=1;
 });
}
module.exports={network,readSeatingWitness};
