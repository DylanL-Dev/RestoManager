'use strict';
const fs=require('node:fs/promises'), path=require('node:path');
const assert=require('node:assert/strict');
const {createRequire}=require('node:module');
const {MANAGER,DEV,LAB,EMAIL,SHELL,EDGE,decide,recordBlocked,excludedManagerBackground}=require('./rm355-hosted-policy.cjs');
const candidate=path.resolve(process.env.RM355_CANDIDATE??'candidate');
const actor={email:EMAIL,userId:'00000000-0000-4000-8000-000000000003',role:'fb_admin',active:true,restaurant:LAB};
const mockUser={id:actor.userId,email:EMAIL,role:'authenticated',aud:'authenticated',app_metadata:{},user_metadata:{}};
const mockJwt='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.'+Buffer.from(JSON.stringify({sub:actor.userId,exp:Math.floor(Date.now()/1000)+3600,role:'authenticated'})).toString('base64url')+'.c3ludGhldGlj';
const room={id:'mock-main',active:true,name:'Salle fictive',restaurant_id:LAB};
const both = process.argv.includes('--manager-snapshot');
const closeout = both || process.argv.includes('--manager-closeout');
const portal = both || process.argv.includes('--manager-portal');
const managerMode=closeout||portal||process.argv.includes('--manager-snapshot')||process.argv.includes('--manager-missing');
const managerMissing=process.argv.includes('--manager-missing');
const expectedManager={
  service:{day:'2026-12-18',key:'dinner'},
  ranks:[{id:'RM355-QA-A',reservations:['6a753550-0000-4000-8000-000000000101']},
         {id:'RM355-QA-B',reservations:['6a753550-0000-4000-8000-000000000102']}],
  posts:[{id:'00000000-0000-4000-8000-000000000111',name:'RM355-QA-Poste-1'},
         {id:'00000000-0000-4000-8000-000000000112',name:'RM355-QA-Poste-2'}]
};
const rows={
  reservations: managerMode ? expectedManager.ranks.slice(0,managerMissing?1:2).map((rank,index)=>({
    id:rank.reservations[0],restaurant_id:LAB,guest_name:'Fictif '+(index+1),status:'confirmed',party_size:2,
    starts_at:'2026-12-18T19:00:00Z',ends_at:'2026-12-18T20:30:00Z'})) : [],
  restaurant_rooms:[room],
  restaurant_tables:[{id:'mock-table',label:'1',seats:2,active:true,room_id:room.id,restaurant_id:LAB}],
  restaurant_hours:[{restaurant_id:LAB,lunch_start:'12:00:00',lunch_end:'14:30:00',lunch_enabled:true,dinner_start:'19:00:00',dinner_end:'23:59:00',dinner_enabled:true,duration:90}],
};
const readState={revision:'1',server_time:'2026-12-18T19:00:00Z',capabilities:{snapshot:1,reservation_edits:4,booking_recovery:1,
  ...(closeout?{service_regularization:1}:{}),...(portal?{public_booking:1}:{})}};
const extensions={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.json':'application/json','.png':'image/png'};
(async()=>{
  const {chromium}=createRequire(path.join(candidate,'package.json'))('playwright');
  const browser=await chromium.launch({executablePath:process.env.RM355_OFFLINE_CHROMIUM||undefined,
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  const context=await browser.newContext({serviceWorkers:'block',timezoneId:'Europe/Paris',viewport:{width:1440,height:950}});
  const report={reads:{},socket:[],denials:[],errors:[]};
  const socketMode=process.argv.includes('--no-realtime')?'closed':'ready';
  const page=await context.newPage();
  const late=process.argv.includes('--late');
  const lateAsset=process.argv.includes('--late-asset');
  const redirectShell=process.argv.includes('--redirect-shell');
  const badShell=process.argv.includes('--bad-shell');
  let delaying=false, assetLoaded=false;
  const phases=[]; let finished=false;
  page.setDefaultTimeout(8500);
  page.on('pageerror',err=>report.errors.push(err.name+': '+err.message.slice(0,125)));
  page.on('console',m=>{if(m.type()==='error'&&/Content Security Policy|not a valid|dynamically imported|MIME/.test(m.text()))report.errors.push(m.text().slice(0,135));});
  try {
  await context.routeWebSocket('**/*',socket=>{
    const url=new URL(socket.url());report.socket.push(url.pathname);
    if(socketMode==='closed'||url.origin!==DEV.replace('https','wss')||url.pathname!=='/realtime/v1/websocket')return socket.close();
    socket.onMessage(input=>{
      const frame=JSON.parse(input); const msg=Array.isArray(frame)?{join_ref:frame[0],ref:frame[1],topic:frame[2],event:frame[3],payload:frame[4]}:frame;
      const bindings=msg.payload?.config?.postgres_changes??[];
      const response=msg.event==='phx_join'?{postgres_changes:bindings.map((b,i)=>({...b,id:i+1}))}:{};
      const reply={status:'ok',response}; const send=()=>socket.send(JSON.stringify(Array.isArray(frame)?[msg.join_ref,msg.ref,msg.topic,'phx_reply',reply]:{topic:msg.topic,event:'phx_reply',ref:msg.ref,payload:reply}));
      if(late&&msg.event==='phx_join')setTimeout(()=>{if(!finished)send()},9500);else send();
    });
  });
  const state={password:'this-is-not-a-real-password'};
  await context.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url()), method=req.method();
    let body;
    if(u.origin===DEV&&method==='POST')try { body=req.postDataJSON() }catch{}
    const evidence={url:u.href,method,body,redirect:!!req.redirectedFrom(),origin:(await req.allHeaders()).origin};
    const d=decide(evidence,MANAGER,state);
    if(u.origin===MANAGER && d!=='deny'){
      try{
        if(u.pathname===SHELL && redirectShell)
          return await route.fulfill({status:302,headers:{location:MANAGER+'/login.html'}});
        if(u.pathname===SHELL && badShell)
          return await route.fulfill({status:503,body:'QA unavailable',contentType:'text/html'});
        const file=path.resolve(candidate,'.'+u.pathname);
        if(lateAsset && u.pathname==='/rm-boot.js' && !delaying){
          delaying=true;
          await new Promise(resolve=>setTimeout(resolve,9500));
          assetLoaded=true;
        }
        if(!file.startsWith(candidate+path.sep))throw Error();
        return await route.fulfill({body:await fs.readFile(file), contentType:extensions[path.extname(file)]??'application/octet-stream'});
      }catch{return route.fulfill({status:404});}
    }
    if(u.origin!==DEV || d==='deny'){
      if(u.origin===DEV){
        if(!excludedManagerBackground(evidence,MANAGER,state))recordBlocked(state,u,method,body);
        if(method==='POST' && u.pathname==='/rest/v1/rpc/rm012_services_v1')
          report.closeoutRead = body?.p_date===null && body?.p_before===null && body?.p_limit===30;
        if(method==='POST' && u.pathname==='/rest/v1/rpc/rm015_staff_v1')
          report.portalState = body?.p_action==='state' && Object.keys(body?.p_payload??{missing:true}).length===0;
        report.denials.push([method,u.pathname]);
      }
      return route.abort();
    }
    const p=u.pathname;
    const cors={'access-control-allow-origin':MANAGER,'access-control-allow-methods':'GET,POST,OPTIONS',
      'access-control-allow-headers':(await req.allHeaders())['access-control-request-headers']??'*',
      'access-control-expose-headers':'content-range'};
    if(method==='OPTIONS')return route.fulfill({status:204,headers:cors});
    report.reads[p]=(report.reads[p]??0)+1;
    const name=p.split('/').pop();
    const mode=process.argv.at(-1);
    if(p===EDGE && (mode==='--unavailable' || (mode==='--once' && report.reads[p]===1)))
      return route.fulfill({status:503,json:{ok:false,code:'unavailable'},headers:cors});
    if(p===EDGE && mode==='--denied')
      return route.fulfill({status:403,json:{ok:false,code:'denied'},headers:cors});
    const res=p==='/auth/v1/token'?{access_token:mockJwt,refresh_token:'mock-refresh-token',token_type:'bearer',expires_in:3600,user:mockUser}:
      p==='/auth/v1/user'?mockUser:
      p==='/rest/v1/staff_profiles'?{role:'fb_admin',active:true,restaurant_id:LAB,display_name:'Responsable fictif'}:
      p==='/rest/v1/restaurants'?{name:'Laboratoire fictif'}:
      p===EDGE?{ok:true,profiles:[],posts:managerMode?expectedManager.posts.map(p=>({...p,state:'pending'})):[],
        ranks:managerMode?expectedManager.ranks.map(r=>({id:r.id,name:r.id})):[],service:{day:'2026-12-18',key:'dinner'}}:
      p.endsWith('/rpc/service_sync_state_v1')?readState:rows[name]??[];
    return route.fulfill({status:200,json:res,headers:{...cors,...(Array.isArray(res)?{'content-range':res.length?'0-'+(res.length-1)+'/'+res.length:'*/0'}:{})}});
  });
  await page.goto(MANAGER+'/login.html');
  await page.evaluate(async ({email,password})=>{
    const {supabaseEnvironment}=await import('/restomanager-env.js?v=20261109-twins1');
    const {createClient}=await import('/vendor/supabase-js.mjs?v=20261125-rmsec03');
    const c=createClient(supabaseEnvironment.url,supabaseEnvironment.publishableKey);
    const {error}=await c.auth.signInWithPassword({email,password});if(error)throw Error('Synthetic login failed: '+error.code);
  },{email:EMAIL,password:state.password});
  state.actor=actor;
  const {loadManagerShell}=require('./rm355-hosted.cjs');
  if(redirectShell||badShell){
    await assert.rejects(loadManagerShell(page,p=>phases.push(p)));
    assert.equal(report.reads['/rest/v1/rpc/service_sync_state_v1'],undefined);
    console.log('PASS : le shell inattendu est refusé avant la recette.');
    return;
  }
  await loadManagerShell(page,p=>phases.push(p));
  if(lateAsset) assert.equal(assetLoaded,true);
  try {
    await require('./rm355-hosted.cjs').openEmployeeManagement(page, p=>phases.push(p), {scope:JSON.stringify([LAB,actor.userId]),syncTimeout:process.argv.includes('--no-realtime')?2000:25000});
    assert.equal(await page.locator('#manageEmployees').getAttribute('open'),'');
    report.result='passed';
  }catch{report.result='failed';}
  report.app=await page.evaluate(()=>({path:location.pathname,shared:window.RestoSharedDataLoaded??null,sync:window.RestoSyncState??null,
      boot:!!document.querySelector('#manageEstablishmentToggle'),panel:!!document.querySelector('#manageEstablishmentPanel'),
      employees:!!document.querySelector('#manageEmployees'),navigation:!!document.querySelector('.sidebar a[href="#administration"]')}));
  if(process.argv.includes('--unavailable') || process.argv.includes('--denied')){
    assert.equal(report.result,'failed');
    assert.equal(report.reads[EDGE],process.argv.includes('--denied')?1:2);
    assert.equal(report.app.employees,false);
    console.log('PASS : pas d’interface employé sur échec répété ou refus explicite.');
  }else if(process.argv.includes('--once')){
    assert.equal(report.result,'passed',JSON.stringify(report));
    // The native details toggle queues an event; network sync can finish before its list read.
    // Wait for the editable UI that only renders after the expansion refresh, not a sleep.
    await page.locator('#manageEmployees').getByRole('button',{name:'Créer et définir le PIN',exact:true})
      .waitFor({state:'visible',timeout:6000});
    assert.equal(report.reads[EDGE],3); // Initial failure, mount retry, then the normal expansion refresh.
    assert.equal(report.app.sync,'ok');
    console.log('PASS : le menu s’ouvre après un seul nouvel appel de lecture, sans relâcher la synchronisation.');
  }else if(managerMode){
    assert.equal(report.result,'passed',JSON.stringify(report));
    const {verifyManagerFixtures}=require('./rm355-hosted.cjs');
    const run=verifyManagerFixtures(page,state,expectedManager,p=>phases.push(p));
    if(managerMissing){
      await assert.rejects(run,/Réservations fictives manquantes/);
      assert.equal(phases.at(-1),'deux réservations fictives visibles dans le second instantané');
    }else{
      const data=await run;
      assert.equal(data.reservationIds.length,2);
      assert.equal(phases.at(-1),'aucune requête interdite (filtre)');
    }
    assert.equal(report.reads['/rest/v1/rpc/service_sync_state_v1'],4);
    if(managerMissing)console.log('PASS : la recette refuse une réservation fictive absente');
    else{
      if(closeout)assert.equal(report.closeoutRead,true);
      if(portal)assert.equal(report.portalState,true);
      console.log('PASS : second instantané vérifié ; les POST hors scénario ont été bloqués sans transmission.');
    }
  }else if(socketMode==='closed'){
    assert.equal(report.result,'failed');
    assert.equal(report.app.shared,false);
    assert.equal(report.app.employees,true);
    assert.equal(report.reads['/rest/v1/rpc/service_sync_state_v1'],undefined);
    assert.equal(phases.at(-1),'premier instantané synchronisé du Responsable du laboratoire');
    console.log('PASS : le menu est accessible mais le contrôle reste bloquant sans synchronisation');
  }else{
    assert.equal(report.result,'passed',JSON.stringify(report));
    assert.equal(report.app.sync,'ok');
    assert.equal(report.reads['/rest/v1/rpc/service_sync_state_v1'],2);
    console.log(lateAsset?'PASS : retard du script bloquant de 9,5 s absorbé avant le contrôle synchronisé':late?'PASS : retard Realtime de 9,5 s absorbé sans sauter le contrôle':'PASS : ouverture normale et instantané attendu');
  }
  } finally {finished=true; await browser.close();}
})().catch(err=>{console.error(err.message);process.exitCode=2;});
