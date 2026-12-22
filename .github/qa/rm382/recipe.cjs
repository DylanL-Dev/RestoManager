'use strict';
// Protected candidate #382. No production, schema changes, credentials in logs, or new badge writes.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {start,SHA}=require('./candidate.cjs');
const BACKEND='https://lykoybacslvmhtzftqsf.supabase.co', QA='https://restomanager-employee-qa-dev.onrender.com';
const LAB='6a750000-0000-4000-8000-000000000001', NUMBER=38201;
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const RO=['service_sync_state_v1','reception_reservations_v1','reception_notifications_v1','reception_availability_v1'];
const roles=[['fb_admin','qa.restaurant.a@example.com','RM_QA_RESTAURANT_PASSWORD'],['fb_admin','qa.restaurant.a@example.com','RM_QA_RESTAURANT_PASSWORD'],['reception','qa.reception@example.com','RM_QA_RECEPTION_PASSWORD']];
const wait=ms=>new Promise(r=>setTimeout(r,ms));
let phase='Prévol';
function need(ok,msg=phase){if(!ok)throw Error(msg);}
function sameArray(a,b){return Array.isArray(a)&&a.length===b.length&&a.every((x,i)=>x===b[i]);}
function allowedMutation(name,b,g){
 if(!g||g.role!=='fb_admin'||!b||g.now()>g.deadline)return false;
 if(name==='express_named_walkin_v1')return g.install===0&&b.p_name===g.marker&&b.p_guests===10&&b.p_type==='exterieur'&&b.p_room===null&&b.p_confirmation===null&&sameArray(b.p_tables,[g.table])&&/^\d+$/.test(b.p_revision??'')&&Object.keys(b).length===7;
 if(!g.reservation||b.p_reservation_id!==g.reservation)return false;
 if(name==='quick_release_v1')return g.release===0&&b.p_undo===false&&UUID.test(b.p_expected_version??'')&&sameArray(b.p_table_ids,[g.table])&&Object.keys(b).length===4;
 if(name==='change_reservation_status_v3')return g.release===0&&b.p_expected==='seated'&&b.p_status==='released'&&Object.keys(b).length===3;
 return false;
}
function self(){
 const g={role:'fb_admin',marker:'RM382QA-1234567',table:'11111111-1111-4111-8111-111111111111',now:()=>1,deadline:2,install:0,release:0};
 const b={p_name:g.marker,p_guests:10,p_type:'exterieur',p_room:null,p_confirmation:null,p_tables:[g.table],p_revision:'123'};
 assert(allowedMutation('express_named_walkin_v1',b,g));
 for(const patch of [{p_name:'autre'},{p_guests:9},{p_tables:['autre']},{p_confirmation:'x'},{p_room:'12'},{p_revision:''},{extra:1}])assert(!allowedMutation('express_named_walkin_v1',{...b,...patch},g));
 assert(!allowedMutation('set_guest_mentions_v1',b,g));assert(!allowedMutation('express_named_walkin_v1',b,{...g,role:'reception'}));
 assert(!allowedMutation('express_named_walkin_v1',b,{...g,install:1}));assert(!allowedMutation('express_named_walkin_v1',b,{...g,deadline:0}));
 const q={p_reservation_id:g.table,p_expected_version:g.table,p_table_ids:[g.table],p_undo:false};
 assert(!allowedMutation('quick_release_v1',q,g));g.reservation=g.table;assert(allowedMutation('quick_release_v1',q,g));
 assert(!allowedMutation('quick_release_v1',{...q,p_undo:true},g));assert(!allowedMutation('quick_release_v1',{...q,p_reservation_id:'autre'},g));
 console.log('PASS : mutations bornées au seul passage fictif, refus des badges, de la Réception et des doubles appels.');
}
async function run(root){
 need(process.env.GITHUB_ACTIONS==='true'&&process.env.GITHUB_REPOSITORY==='DylanL-Dev/RestoManager'&&process.env.GITHUB_REF==='refs/heads/alfred/rm-release-04-hosted-dev'&&process.env.GITHUB_EVENT_NAME==='push'&&process.env.GITHUB_RUN_ATTEMPT==='1','Origine QA non autorisée');
 const run=process.env.GITHUB_RUN_ID;need(/^\d{7,15}$/.test(run??''));
 const marker='RM382QA-'+run;const server=await start(root);
 const headers={};let browser, contexts=[], sessions=[], a;
 const route=(path,opts={})=>fetch(BACKEND+path,{...opts,redirect:'error',signal:AbortSignal.timeout(15000)});
 try{
  phase='Format du secret QA (valeur masquée)';const basic=process.env.RM355_QA_STATION_BASIC??'';need(/^qa:[a-f0-9]{64}$/.test(basic),'Protection QA non configurée');
  const get=path=>fetch(QA+path,{redirect:'error',signal:AbortSignal.timeout(80000)});
  phase='Disponibilité HTTP du poste QA';const health=await get('/healthz');console.log('Prévol santé HTTP '+health.status);need(health.status===200,'Poste QA inaccessible');await health.arrayBuffer();
  phase='Refus anonyme sur le poste QA';const deny=await get('/employee-station.html');console.log('Prévol accès anonyme HTTP '+deny.status);
  need(deny.status===401&&/^Basic /i.test(deny.headers.get('www-authenticate')??''),'Poste QA non protégé');
  await deny.arrayBuffer();phase='Absence du shell complet sur le poste QA';const shell=await get('/v3-connected.html');console.log('Prévol shell QA HTTP '+shell.status);need(shell.status===404,'Le poste QA ne doit pas servir le shell');await shell.arrayBuffer();
  phase='Vérification HTTP Basic authentifiée';const protectedPage=await fetch(QA+'/employee-station.html',{headers:{Authorization:'Basic '+Buffer.from(basic).toString('base64')},redirect:'error',signal:AbortSignal.timeout(15000)});
  console.log('Prévol HTTP Basic '+protectedPage.status+' ; no-store='+String(protectedPage.headers.get('cache-control')==='no-store'));need(protectedPage.status===200&&protectedPage.headers.get('cache-control')==='no-store','Accès protégé non vérifié');await protectedPage.arrayBuffer();
  phase='Lecture du routage DEV exact';
  const key=readFileSync(root+'/restomanager-env.js','utf8').match(/name:'DEV',url:'https:\/\/lykoybacslvmhtzftqsf\.supabase\.co',publishableKey:'(sb_publishable_[a-zA-Z0-9_-]+)'/)?.[1];
  need(key,'Routage exact DEV manquant');headers.apikey=key;
  for(const [role,email,env] of roles){
   phase='Authentification fictive '+role;need(process.env[env]);
   const res=await route('/auth/v1/token?grant_type=password',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({email,password:process.env[env]})});need(res.ok);
   const s=await res.json();need(s.user?.email===email&&UUID.test(s.user?.id??'')&&s.access_token&&s.refresh_token);
   const h={...headers,Authorization:'Bearer '+s.access_token};
   const p=await route('/rest/v1/staff_profiles?select=role,active,restaurant_id&limit=2&user_id=eq.'+s.user.id,{headers:h});need(p.ok);
   const row=await p.json();need(row.length===1&&row[0].restaurant_id===LAB&&row[0].active===true&&row[0].role===role);
   s.expires_at ??= Math.floor(Date.now()/1000)+Number(s.expires_in);need(Number.isFinite(s.expires_at));sessions.push({s,h,role});
  }
  need(sessions[0].s.access_token!==sessions[1].s.access_token&&sessions[0].s.user.id!==sessions[2].s.user.id,'Sessions indépendantes non confirmées');
  const select=async(path,h=sessions[0].h)=>{const r=await route('/rest/v1/'+path,{headers:h});need(r.ok);return r.json();};
  const tableQuery='restaurant_tables?select=id,label,seats,active,restaurant_id&restaurant_id=eq.'+LAB+'&label=eq.Table%20'+NUMBER;
  const fixtureQuery='reservations?select=id,restaurant_id,guest_name,party_size,created_by,status,walkin_type&restaurant_id=eq.'+LAB+'&guest_name=eq.'+marker+'&limit=2';
  need((await select(fixtureQuery)).length===0,'Marqueur déjà présent');
  need((await select(tableQuery)).length===0,'Une table QA précédemment créée doit être nettoyée avant recette');
  console.log('PASS : candidat exact, accès Basic protégé, deux sessions Restaurant et une Réception fictives vérifiées.');
  if(process.env.RM382_MODE==='preflight')return;
  need(process.env.RM382_MODE==='recipe');
  console.log('FENETRE_RM382 '+JSON.stringify({marker,number:NUMBER,run,expires:Date.now()+10*60000}));
  phase='Table fictive et fenêtre de service';let table;
  for(let i=0;i<75;i++){
   const t=await select(tableQuery);if(t.length===1&&t[0].restaurant_id===LAB&&t[0].active&&t[0].seats===10&&UUID.test(t[0].id)){table=t[0].id;break;}
   need(t.length===0,'Table QA ambiguë');await wait(4000);
  }
  need(table,'Table QA non disponible, aucune mutation');let gate={role:'fb_admin',marker,table,now:Date.now,deadline:Date.now()+4*60000,install:0,release:0};
  browser=await require('playwright').chromium.launch();
  async function open(session,index){
   const ctx=await browser.newContext({viewport:index===1?{width:1024,height:768}:{width:1440,height:900},timezoneId:'Europe/Paris',acceptDownloads:false,serviceWorkers:'block'});contexts.push(ctx);
   await ctx.route('**/*',async r=>{
    const req=r.request(),u=new URL(req.url()),m=req.method();
    if(u.origin===server.origin&&['GET','HEAD'].includes(m))return r.continue();
    if(u.origin!==BACKEND||u.username||u.password)return r.abort();
    if(m==='OPTIONS'&&/^\/(auth|rest)\/v1\//.test(u.pathname))return r.continue();
    if(req.headers().authorization!=='Bearer '+session.s.access_token)return r.abort();
    if(m==='GET'&&(u.pathname==='/auth/v1/user'||/^\/rest\/v1\/(?!rpc\/)[a-z0-9_]+$/.test(u.pathname)))return r.continue();
    if(m==='POST'&&u.pathname.startsWith('/rest/v1/rpc/')){
     const name=u.pathname.split('/').pop();if(RO.includes(name))return r.continue();
     let body;try{body=req.postDataJSON();}catch{}
     if(index===0&&allowedMutation(name,body,gate)){if(name==='express_named_walkin_v1')gate.install++;else gate.release++;return r.continue();}
    }
    return r.abort();
   });
   await ctx.routeWebSocket('**/*',ws=>{const u=new URL(ws.url());if(u.protocol==='wss:'&&u.host===new URL(BACKEND).host&&u.pathname==='/realtime/v1/websocket')ws.connectToServer();else ws.close();});
   await ctx.addInitScript(({origin,session})=>{if(location.origin===origin)localStorage.setItem('sb-lykoybacslvmhtzftqsf-auth-token',JSON.stringify(session));},{origin:server.origin,session:session.s});
   const page=await ctx.newPage();await page.goto(server.origin+'/v3-connected.html'+(index===2?'':'#live-floor'),{waitUntil:'domcontentloaded'});
   await page.waitForFunction(({role,lab,id})=>window.RestoNotificationContext?.role===role&&window.RestoNotificationContext?.restaurantId===lab&&window.RestoNotificationContext?.userId===id,{role:session.role,lab:LAB,id:session.s.user.id},{timeout:40000});
   const welcome=page.locator('#restoTourWelcome');if(await welcome.isVisible()&&await welcome.getAttribute('inert')===null)await page.getByRole('button',{name:'Plus tard',exact:true}).click();
   if(index!==2)await page.waitForFunction(()=>window.RestoSharedDataLoaded===true&&window.RestoSupabaseReady===true&&window.RestoPlacement?.capabilities().walkIn===true,null,{timeout:40000});
   return page;
  }
  phase='Chargement des trois véritables vues';const [A,B,R]=await Promise.all(sessions.map(open));a=A;
  need(await R.evaluate(()=>window.RestoNotificationContext.role==='reception'&&window.RestoScreens.current()!=='live-floor'),'Réception non isolée');
  const floor=A.locator('#rmLiveFloor');await floor.locator('#srcBtn').filter({hasText:'Service réel · synchronisé'}).waitFor();
  await floor.locator('#zfull').click();await floor.locator('#fullExit').waitFor();
  const framing=()=>floor.locator('#plan').getAttribute('viewBox');
  const before=await framing();need(before,'Cadrage absent');
  const tableState=page=>page.locator('#rmLiveFloor #plan .tb[data-id="t-'+table+'"]').getAttribute('aria-label');
  const beforeB=await tableState(B);need(beforeB?.includes('Libre'),'Table fictive initialement non libre sur le poste B');
  const covers=async page=>Number((await page.locator('#rmLiveFloor #kpis .kpi strong').first().textContent()).match(/^(\d+) couverts/)?.[1]);
  const initialCovers=await covers(B);need(Number.isInteger(initialCovers),'Compteur de couverts indisponible');
  const bRows=()=>B.evaluate(marker=>(window.RestoSharedReservations??[]).filter(r=>r.client===marker).map(r=>({id:r.id,status:r.status,guests:r.guests,tables:r.tables})),marker);
  need((await bRows()).length===0);
  phase='Passage · ouverture depuis la barre plein écran';await floor.locator('#lfServiceToolbar [data-lfx-welcome]').click();
  phase='Passage · saisie dix couverts';const input=floor.locator('#lfServiceDialog [data-lfx-guests-input]');await input.fill('10');await input.blur();
  phase='Passage · sélection de la seule table fictive';await floor.locator('#lfServiceDialog input[name=lfx-table][value="'+NUMBER+'"]').check();await floor.locator('#lfServiceDialog [data-lfx-pass-name]').fill(marker);
  phase='Passage · absence des mentions persistantes';
  need(await floor.locator('[data-lfx-mentions]').evaluate(el=>el.disabled===true),'Les nouveaux badges doivent rester désactivés');
  phase='Passage · double pression et confirmation';const install=floor.locator('#lfServiceDialog [data-lfx-pass-confirm]');await install.evaluate(el=>{el.click();el.click();});
  await floor.locator('#lfServiceDialog').waitFor({state:'hidden',timeout:35000});
  phase='Passage · convergence deuxième poste';
  await B.waitForFunction(marker=>(window.RestoSharedReservations??[]).some(r=>r.client===marker&&r.status==='seated'&&r.guests===10),marker,{timeout:35000});
  phase='Passage · vérification de la seule réservation fictive';const rows=await select(fixtureQuery);need(rows.length===1&&rows[0].restaurant_id===LAB&&rows[0].guest_name===marker&&rows[0].created_by===sessions[0].s.user.id&&rows[0].status==='seated'&&rows[0].party_size===10&&rows[0].walkin_type==='exterieur'&&UUID.test(rows[0].id),'Installation fictive non vérifiée');
  phase='Passage · conservation du cadrage et du statut';gate.reservation=rows[0].id;need(gate.install===1,'Nombre de mutations inattendu');need(await A.evaluate(()=>window.RestoScreens.current()==='live-floor'),'Redirection interdite');
  need(await framing()===before,'Cadrage modifié');const br=await bRows();need(br.length===1&&br[0].id===gate.reservation&&sameArray(br[0].tables,[NUMBER]));
  phase='Passage · rendu visuel occupé et compteurs';await B.locator('#rmLiveFloor #plan .tb[data-id="t-'+table+'"][aria-label*="Installée"]').waitFor();need(await covers(B)===initialCovers+10,'Compteur B non actualisé');
  console.log('PASS : dix couverts, un seul appel malgré double clic, convergence du second poste et cadrage conservé.');
  phase='Libération de la seule réservation fictive';
  await A.evaluate(({id,number})=>window.RestoQuickRelease.releaseShared({reservationId:id,tables:[number]}),{id:gate.reservation,number:NUMBER});
  await B.waitForFunction(marker=>(window.RestoSharedReservations??[]).some(r=>r.client===marker&&r.status==='released'),marker,{timeout:35000});
  await B.locator('#rmLiveFloor #plan .tb[data-id="t-'+table+'"][aria-label*="Libre"]').waitFor();need(await covers(B)===initialCovers,'Compteur après libération incorrect');
  need(gate.release===1,'Libération non confirmée');console.log('PASS : libération et synchronisation sans rechargement.');
 }catch(e){console.error('NON VALIDÉ : '+phase+'. Détails privés masqués.');process.exitCode=1;}
 finally{
  console.log('NETTOYAGE_REQUIS_RM382 '+marker); // marker synthetic; operator independently verifies and removes only its rows/table and restores QA hours.
  for(const c of contexts)await c.close().catch(()=>{process.exitCode=1});
  if(browser)await browser.close();
  for(const x of sessions){try{need((await route('/auth/v1/logout?scope=local',{headers:x.h,method:'POST'})).ok);}catch{process.exitCode=1;}}
  await server.close();
 }
}
if(process.argv[2]==='--self-test')self();else run(process.argv[2]).catch(()=>{console.error('Prévol non validé, aucun détail sensible.');process.exitCode=1;});
