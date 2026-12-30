'use strict';
const fs=require('node:fs');const path=require('node:path');const http=require('node:http');
const assert=require('node:assert/strict');const {chromium}=require('playwright');

module.exports=async function run({url,anonKey,accounts,root,sql,readOnlyPhase=false,webSync,publicHandler,clock,day,devSnapshot=false}){
 assert.equal(new URL(url).hostname,'127.0.0.1');
 const results=[];const contexts=[];let browser;let appUrl;let publicApi;let addClientQA=false;const publicRequests=new Set();
 // 2.119 uses dist/index.cjs; 2.57 used dist/main/index.js. Resolve the
 // same-version browser bundle from the package root, never inject Node CJS.
 const sdkRoot=path.dirname(require.resolve('@supabase/supabase-js/package.json'));
 const sdkVersion=JSON.parse(fs.readFileSync(path.join(sdkRoot,'package.json'),'utf8')).version;
 // RM-SEC-03: the frontend imports the single local entry point vendor/supabase-js.mjs, which
 // names the vendored build version; it must equal the locked SDK injected below.
 const frontendVersion=fs.readFileSync(path.join(root,'vendor/supabase-js.mjs'),'utf8').match(/supabase-js-([0-9.]+)\.umd\.js/)?.[1];
 assert.equal(sdkVersion,frontendVersion,'The real browser harness must use the frontend SDK version');
 for(const file of ['supabase-login.js','supabase-service-bridge.js'])assert.match(fs.readFileSync(path.join(root,file),'utf8'),/from '\.\/vendor\/supabase-js\.mjs\?v=[\w-]+'/,'Frontend must import the local SDK entry point: '+file);
 const sdk=fs.readFileSync(path.join(sdkRoot,'dist/umd/supabase.js'),'utf8');
 const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(webSync&&pathname==='/reservation/runtime.json'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({schema:1,channel:'dev',activated:true,api:appUrl+'/__rm015',allowedApiOrigin:appUrl}));return;}
  if(webSync&&pathname==='/__rm015'){
   const request=(async()=>{const chunks=[];for await(const c of req)chunks.push(c);const body=Buffer.concat(chunks);const response=await publicApi(new Request(appUrl+pathname,{method:req.method,headers:req.headers,...(body.length?{body}:{})}));res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));})();
   publicRequests.add(request);request.then(()=>publicRequests.delete(request),()=>publicRequests.delete(request));return;
  }
  if(pathname==='/__sdk.mjs'){res.setHeader('Content-Type','text/javascript');res.end('export const createClient=globalThis.__RestoAuditSDK.createClient;');return;}
  // The app now derives its endpoint from restomanager-env.js, not from
  // bridge/login literals. Serve a local-only replacement: NEVER allow this
  // disposable browser harness to contact DEV or production Supabase.
  if(pathname==='/restomanager-env.js'){
   res.setHeader('Content-Type','text/javascript');
   res.setHeader('Cache-Control','no-store');
   res.end('export const supabaseEnvironment=Object.freeze('+JSON.stringify({name:'LOCAL_TEST',url, publishableKey:anonKey})+');');
   return;
  }
  const file=path.resolve(root,'.'+decodeURIComponent(pathname));
  if(!file.startsWith(root+path.sep)||/\/\.(git|env)(\/|$)/.test(file)){res.writeHead(404);res.end();return;}
  fs.readFile(file,(error,data)=>{if(error){res.writeHead(404);res.end();return;}
   // RM-SEC-04: pages keep their real CSP; only the DEV Supabase origin is pointed at the
   // disposable local stack (HTTP + WebSocket). The policy itself is never removed or relaxed.
   if(path.extname(file)==='.html'&&/Content-Security-Policy/.test(data.toString())){
    const text=data.toString().replaceAll('https://lykoybacslvmhtzftqsf.supabase.co',url).replaceAll('wss://lykoybacslvmhtzftqsf.supabase.co',url.replace(/^http/,'ws'));
    assert.match(text,/http-equiv="Content-Security-Policy"/);assert.doesNotMatch(text,/lykoybacslvmhtzftqsf|tnsrkargogckgtsxipwd/);
    data=Buffer.from(text);
   }
   if(pathname==='/v3-connected.html'){
    const flag='<meta name="restomanager-add-client" content="on">',text=data.toString();
    assert.equal(text.split(flag).length,2,'Exact activated DEV flag must exist once');
    // The dedicated addClientQA journey uses the actual shipped ON page; the historical
    // engine/regression fixtures continue verifying OFF without rewriting feature code.
    if(!addClientQA)data=Buffer.from(text.replace(flag,flag.replace('"on"','"off"')));
   }
   // The real product keeps its exact approved-DEV origin allowlist. Only this
   // isolated loopback browser journey explicitly enables the existing mentions
   // projection contract; room flags and all authorization/network guards stay unchanged.
   if(addClientQA&&pathname==='/service-rooms/placement-scope.mjs'){
    assert.equal(new URL(appUrl).hostname,'127.0.0.1');
    const exact='export const RM393_MENTIONS_RACCORD=activateDevRelease(true);',text=data.toString();
    assert.equal(text.split(exact).length,2);
    data=Buffer.from(text.replace(exact,'export const RM393_MENTIONS_RACCORD=globalThis.location?.origin==='+JSON.stringify(new URL(appUrl).origin)+';'));
   }
   if(['supabase-service-bridge.js','supabase-login.js'].includes(path.basename(file))){
    data=Buffer.from(data.toString().replace(/https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@[^']+/,appUrl+'/__sdk.mjs').replaceAll('https://tnsrkargogckgtsxipwd.supabase.co',url).replace(/sb_publishable_[A-Za-z0-9_-]+/g,anonKey));
   }
   res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png'})[path.extname(file)]||'application/octet-stream');res.setHeader('Cache-Control','no-store');res.end(data);
  });
 });
 async function open(account,loginUi=false,width=390){
  const context=await browser.newContext({viewport:{width,height:width<768?844:1024},isMobile:width<768,hasTouch:width<=1024,locale:'fr-FR',timezoneId:'Europe/Paris',serviceWorkers:'block'});contexts.push(context);
  // The modern bundle declares a local `var supabase`; Playwright evaluates
  // init scripts inside a wrapper. Publish that actual bundle explicitly.
  await context.addInitScript({content:sdk+'\n;globalThis.__RestoAuditSDK=supabase;'});
  if(!loginUi){const {data:{session}}=await account.client.auth.getSession();await context.addInitScript(session=>localStorage.setItem('sb-127-auth-token',JSON.stringify(session)),session);}
  await context.route('**/*',route=>{const origin=new URL(route.request().url()).origin;return [appUrl,url].includes(origin)?route.continue():route.abort();});
  await context.routeWebSocket('**/*',ws=>{const origin=new URL(ws.url()).origin.replace(/^ws/,'http');if(origin!==url){ws.close();return;}ws.connectToServer();});
  const page=await context.newPage();if(clock)await page.clock.install({time:new Date(clock)});const errors=[],realtimeEvents=[],realtimeSubscriptions=[];page.on('pageerror',error=>errors.push(error.message));
  page.on('websocket',socket=>socket.on('framereceived',frame=>{try{const wire=JSON.parse(String(frame.payload)),message=Array.isArray(wire)?{event:wire[3],payload:wire[4]}:wire,data=message.payload?.data;if(message.event==='phx_reply'&&message.payload?.status==='ok'&&message.payload.response?.postgres_changes?.some(change=>change.schema==='public'&&change.table==='reservations'))realtimeSubscriptions.push({receivedAt:Date.now()});if(message.event==='postgres_changes'&&data?.schema==='public'&&data.table==='reservations')realtimeEvents.push({receivedAt:Date.now(),type:data.type,id:data.record?.id});}catch{}}));
  if(loginUi){
   await page.goto(appUrl+'/login.html');await page.locator('#username').fill(account.role==='reception'?'reception':'admin-fb');await page.locator('#password').fill(account.password);await page.locator('#submit').click();
   try{await page.waitForURL('**/v3-connected.html');}
   catch(error){
    if(process.env.MISSION3_ARTIFACTS){
     fs.mkdirSync(process.env.MISSION3_ARTIFACTS,{recursive:true});
     const stage=await page.locator('#message').textContent().catch(()=>null);
     const diagnostic={path:new URL(page.url()).pathname,hash:new URL(page.url()).hash,loginStage:stage,errors};
     fs.writeFileSync(path.join(process.env.MISSION3_ARTIFACTS,'login-diagnostic.json'),JSON.stringify(diagnostic,null,2));
     await page.locator('#password').fill('').catch(()=>{});
     await page.screenshot({path:path.join(process.env.MISSION3_ARTIFACTS,'login-diagnostic.png')}).catch(()=>{});
    }
    throw error;
   }
  }
  else await page.goto(appUrl+'/v3-connected.html');
  // A snapshot can arrive before the WebSocket handshake. Assert the settled
  // read-only state, not a transient disconnected screen during cold startup.
  await page.waitForFunction(readOnly=>readOnly
   ?window.RestoSharedDataLoaded===true&&window.RestoSyncState==='readonly'
   :window.RestoSupabaseReady===true,readOnlyPhase,{timeout:45000});
  // The first-visit onboarding suggestion is a real, dismissible overlay.
  // Close it through the same user-facing action before testing reservation
  // confirmations; never force clicks or disable the tutorial in the app.
  const welcome=page.locator('#restoTourWelcome');
  await welcome.waitFor({state:'visible',timeout:1500}).catch(()=>{});
  if(await welcome.isVisible()){
   await welcome.locator('.restoTourLater').click();
   await welcome.waitFor({state:'hidden'});
  }
  return {context,page,errors,realtimeEvents,realtimeSubscriptions};
 }
 async function edit(page){await page.evaluate(()=>window.RestoScreens.show('reservations'));await page.locator('#reservationShowAll').click();const card=page.locator('.reservationItem').filter({hasText:'Client fictif 1'});await card.locator('[data-reservation-action=edit]').click();await page.locator('#editForm').waitFor({state:'visible'});}
 function persist(){if(process.env.MISSION3_ARTIFACTS){fs.mkdirSync(process.env.MISSION3_ARTIFACTS,{recursive:true});fs.writeFileSync(path.join(process.env.MISSION3_ARTIFACTS,'real-browser-results.json'),JSON.stringify({passed:results.filter(r=>r.status==='passed').length,failed:results.filter(r=>r.status==='failed').length,results},null,2));}}
 const passed=name=>{results.push({name,status:'passed'});persist();console.log('PASS '+name);};
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));appUrl='http://127.0.0.1:'+server.address().port;
  if(publicHandler)publicApi=publicHandler(appUrl);
  browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
  if(webSync)return await webSync({open,browser,appUrl,passed,results,drain:async()=>{while(publicRequests.size)await Promise.all([...publicRequests]);}});
  if(readOnlyPhase){
   for(const account of [accounts[0],accounts[2]]){
    const view=await open(account,true);
    assert.equal(await view.page.locator('.tableCard').count(),8);
    assert.equal(await view.page.evaluate(()=>window.RestoSupabaseReady),false);
    // RestoSyncState changes before the status banner is repainted.
    // Wait for the real read-only UI instead of asserting the stale
    // intermediary connection-error banner. Do NOT bypass RLS/write checks.
    await view.page.waitForFunction(()=>{
     const banner=document.getElementById('serviceDataStatus');
     return banner&&banner.dataset.state==='readonly';
    },null,{timeout:10000});
    assert.match(await view.page.locator('#serviceDataStatus').innerText(),/mise à jour/);
    await view.page.evaluate(()=>window.RestoScreens.show('reservationForm'));
    assert.match(await view.page.locator('#availabilityInsight').innerText(),/mise à jour|disponibilités ne sont pas actualisées/i);
    assert.equal(await view.page.locator('#bookingForm button[type=submit]').isDisabled(),true);
    assert.deepEqual(view.errors,[]);
    passed('Real pre-migration schema displays tables read-only and blocks writes: '+account.role);
   }
   return {passed:results.length,failed:0,results,backend:'real Auth/REST on original schema, before Mission 2 and Mission 3 migrations'};
  }
  const a=await open(accounts[0],true),b=await open(accounts[2],true);
  passed('Real login UI: Restaurant and Reception use distinct Auth accounts and sessions');
  await edit(a.page);await edit(b.page);
  await b.page.locator('#editClient').fill('Brouillon fictif B');await b.page.locator('#editNotes').fill('Saisie non enregistrée B');
  await a.page.locator('#editAllergies').fill('Arachide fictive ajoutée par A');await a.page.locator('#editHotelRoom').fill('REAL-202');
  await a.page.locator('#editForm button[type=submit]').click();await a.page.waitForFunction(()=>document.getElementById('editForm').hidden);
  // No manual refresh: the independent Reception context must receive Postgres Changes.
  await b.page.locator('#editConflict').waitFor({state:'visible',timeout:45000});
  assert.equal(await b.page.locator('#editNotes').inputValue(),'Saisie non enregistrée B');
  passed('Real WebSocket/Postgres Changes updates the other role and preserves its open draft');
  await b.context.setOffline(true);await b.page.waitForFunction(()=>window.RestoSupabaseReady===false);await b.context.setOffline(false);await b.page.waitForFunction(()=>window.RestoSupabaseReady===true);
  await b.page.locator('#editForm button[type=submit]').click();await b.page.waitForFunction(()=>document.getElementById('reservationMessage').textContent.includes('votre saisie est conservée'));
  assert.equal(await b.page.locator('#editClient').inputValue(),'Brouillon fictif B');
  const record=JSON.parse(await sql("select row_to_json(r) from public.reservations r where id='50000000-0000-4000-8000-000000000001';"));
  assert.equal(record.hotel_room,'REAL-202');assert.match(record.notes,/Arachide fictive ajoutée par A/);assert.equal(record.guest_name,'Client fictif 1');
  passed('Real stale edit after reconnect is refused; room, allergy and unsaved input survive');
  await b.page.locator('#editReviewCurrent').click();await b.page.waitForFunction(()=>document.getElementById('editCurrentValues').textContent.includes('Arachide fictive ajoutée par A'));
  await b.page.locator('#editReloadCurrent').click();await b.page.getByRole('button',{name:'Remplacer ma saisie',exact:true}).click();
  await b.page.waitForFunction(()=>document.getElementById('editConflict').hidden);assert.equal(await b.page.locator('#editHotelRoom').inputValue(),'REAL-202');
  await b.page.locator('#editClient').fill('Nom fictif après consultation');await b.page.locator('#editForm button[type=submit]').click();await b.page.waitForFunction(()=>document.getElementById('editForm').hidden);
  await a.page.waitForFunction(()=>window.RestoSharedReservations.some(r=>r.client==='Nom fictif après consultation'));
  passed('Explicit review/reload confirmation followed by a valid Reception edit synchronizes back');
  const foreign=await open(accounts[5]);
  assert.equal(await foreign.page.evaluate(()=>window.RestoSharedReservations.some(r=>r.id==='50000000-0000-4000-8000-000000000001')),false);
  assert.equal(await foreign.page.evaluate(()=>window.RestoSharedReservations.some(r=>r.id==='50000000-0000-4000-8000-000000000009')),true);
  passed('Independent second-restaurant browser receives only its authorized snapshot');
  for(const instance of [a,b,foreign])assert.deepEqual(instance.errors,[]);
  passed('Real browser contexts have no uncaught JavaScript errors');

  // #413 real-browser QA: this is the existing disposable DEV replay stack,
  // not the hosted DEV database nor the physical pilot lab. The only HTML
  // difference served in this test context is the already designed ON switch.
  if(devSnapshot && fs.existsSync(path.join(root,'ui/add-client/add-client-entry.mjs'))){
   // Replay the existing arrival-threshold fixture used by rm015-bootstrap.cjs.
   // The historical Mission3 fixture predates this column. Keep the product
   // fail-closed guard: supply the real disposable DB setting, never mock it.
   await sql('alter table public.restaurant_hours add column if not exists arrival_limit_percent integer not null default 85;');
   await sql("notify pgrst,'reload schema';");
   let threshold;
   const deadline=Date.now()+15000;
   do {
    threshold=await accounts[0].client.from('restaurant_hours').select('arrival_limit_percent').eq('restaurant_id',accounts[0].restaurantId);
    if(!threshold.error&&threshold.data?.length)break;
    await new Promise(resolve=>setTimeout(resolve,200));
   } while(Date.now()<deadline);
   assert.ifError(threshold.error);
   assert.ok(threshold.data?.length&&threshold.data.every(row=>row.arrival_limit_percent===85),'Real authenticated arrival threshold is 85 in the disposable fixture');
   passed('LF413 real Auth/REST: historical fixture exposes configured arrival threshold');
   // Existing private mentions contract, applied only to the loopback disposable fixture.
   // Do not touch the hosted project; the harness above rejects non-loopback URLs.
   const mentionsRpcExists=await sql("select to_regprocedure('public.guest_mentions_read_v1(uuid[])') is not null;");
   if(String(mentionsRpcExists).trim()==='f')await sql(fs.readFileSync(path.join(root,'supabase/proposals/rm-reception-ux-final/guest-mentions-private-v1.PROPOSAL.sql'),'utf8'));
   await sql("notify pgrst,'reload schema';");
   let mentionProbe;const mentionDeadline=Date.now()+15000;
   do {
    mentionProbe=await accounts[0].client.rpc('guest_mentions_read_v1',{p_ids:[]});
    if(!mentionProbe.error&&Array.isArray(mentionProbe.data)&&mentionProbe.data.length===0)break;
    await new Promise(resolve=>setTimeout(resolve,200));
   }while(Date.now()<mentionDeadline);
   assert.ifError(mentionProbe.error);assert.deepEqual(mentionProbe.data,[]);
   addClientQA=true;
   // The Reception context was loaded before the explicit fixture variant.
   // Reload its real authenticated page so it receives the exact same scoped projection.
   await b.page.reload();
   await b.page.waitForFunction(()=>window.RestoSupabaseReady===true,null,{timeout:45000});
   const candidate=await open(accounts[0],true,1280);
   const p=candidate.page,room='981';
   // Record only operation names, HTTP status, and safe verdict codes from the isolated fixture.
   const wire=[];const pending=[];
   p.on('response',response=>{
    const request=response.request();if(!new URL(response.url()).pathname.endsWith('/rpc/booking_draft_v3'))return;
    const task=(async()=>{let action='unknown',code=null,state=null;
      try{const x=request.postDataJSON();if(['hold','release','confirm','extend','confirm_promised'].includes(x?.p_action))action=x.p_action;}catch{}
      try{const x=await response.json();if(typeof x?.code==='string'&&/^[A-Z0-9_]{2,30}$/.test(x.code))code=x.code;if(['pending','committed','released','expired','missing'].includes(x?.state))state=x.state;}catch{}
      wire.push({action,status:response.status(),code,state});
    })();pending.push(task);
   });
   const records=async account=>{
    const result=await account.client.from('reservations').select('id,restaurant_id,hotel_room,party_size').eq('hotel_room',room);
    assert.ifError(result.error);return result.data;
   };
   assert.equal((await records(accounts[0])).length,0);
   await p.evaluate(()=>window.RestoScreens.show('reservationForm'));
   await p.locator('.rmac-form').waitFor({state:'visible',timeout:15000});
   assert.equal(await p.locator('#bookingForm').isVisible(),false);
   await p.locator('.rmac input[name="room"]').fill(room);
   await p.locator('.rmac [data-mention-flag="vip"]:not(:disabled)').waitFor({state:'visible',timeout:15000});
   await p.locator('.rmac [data-mention-flag="vip"]').click();
   await p.locator('.rmac input[type=radio][value="birthday"]').check();
   assert.equal(await p.locator('.rmac [data-mention-flag="vip"]').getAttribute('aria-pressed'),'true');

   const target=p.locator('.rmac [data-act="date"][data-value="'+day+'"]');
   await target.click();
   await p.locator('.rmac [data-act="service"][data-value="dinner"]:not(:disabled)').click();
   await p.locator('.rmac-slot:not(:disabled)').first().waitFor({state:'visible',timeout:15000});
   await p.locator('.rmac-slot:not(:disabled)').first().click();
   await p.locator('.rmac-table').getByText('Table maintenue pour vous').waitFor({timeout:15000});
   await p.locator('.rmac-submit').dblclick();
   try{await p.locator('.rmac-alert').filter({hasText:'Réservation enregistrée'}).waitFor({timeout:15000});}
   catch(error){
    await Promise.allSettled(pending);
    const count=(await records(accounts[0])).length;
    const screen=await p.evaluate(()=>{
     const labels=[...document.querySelectorAll('.rmac-alert,.rmac-hint,.rmac [role="alert"],.rmac [data-r="error"],#bookingFeedback,#draftMessage')].map(e=>e.textContent.trim()).filter(Boolean);
     return {mounted:!!document.querySelector('.rmac-form'),reason:window.RestoAddClient?.reason??null,sync:window.RestoSyncState,ready:window.RestoSupabaseReady,recovery:window.RestoBookingDraft?.recoveryState?.()??null,labels:labels.map(x=>x.slice(0,200)).slice(0,10)};
    });
    console.log('LF413 DIAGNOSTIC '+JSON.stringify({wire,count,screen}));
    throw error;
   }
   const rows=await records(accounts[0]);assert.equal(rows.length,1);assert.equal(rows[0].restaurant_id,accounts[0].restaurantId);assert.equal(rows[0].party_size,2);
   const assigned=await accounts[0].client.from('reservation_tables').select('table_id,restaurant_id').eq('reservation_id',rows[0].id);
   assert.ifError(assigned.error);assert.ok(assigned.data.length>0&&assigned.data.every(t=>t.restaurant_id===accounts[0].restaurantId));
   await b.page.waitForFunction(id=>window.RestoSharedReservations.some(r=>r.id===id),rows[0].id,{timeout:45000});
   assert.equal((await records(accounts[5])).length,0);
   const expectedMentions={v:1,vip:true,regular:false,occasion:'birthday'}, bookingId=rows[0].id;
   for(const account of [accounts[0],accounts[2]]){
    const read=await account.client.rpc('guest_mentions_read_v1',{p_ids:[bookingId]});
    assert.ifError(read.error);assert.deepEqual(read.data,[{id:bookingId,revision:1,mentions:expectedMentions}]);
   }
   const otherRead=await accounts[5].client.rpc('guest_mentions_read_v1',{p_ids:[bookingId]});
   assert.ifError(otherRead.error);assert.deepEqual(otherRead.data,[]);
   const otherWrite=await accounts[5].client.rpc('guest_mentions_write_v1',{p_id:bookingId,p_revision:1,p_mentions:expectedMentions});assert.ok(otherWrite.error);
   for(const page of [p,b.page])await page.waitForFunction(id=>window.RestoSharedReservations.some(r=>r.id===id&&r.guestMentions?.vip===true&&r.guestMentions?.occasion==='birthday'&&r.guestMentionsRevision===1),bookingId,{timeout:45000});
   passed('LF393 real Auth/REST: initial VIP and occasion saved once, projected to Restaurant and Reception, foreign tenant denied');

   passed('LF413 real Auth/REST: new form holds, confirms once, saves its real table, synchronizes Reception and isolates second restaurant');
   await p.goto(appUrl+'/v3-connected.html?ajout=historique');
   await p.waitForFunction(()=>window.RestoSupabaseReady===true,null,{timeout:45000});
   await p.evaluate(()=>window.RestoScreens.show('reservationForm'));
   await p.locator('#bookingForm').waitFor({state:'visible'});
   assert.equal(await p.locator('.rmac-form').count(),0);
   await p.waitForFunction(id=>window.RestoSharedReservations.some(r=>r.id===id&&r.guestMentions?.vip===true&&r.guestMentions?.occasion==='birthday'&&r.guestMentionsRevision===1),bookingId,{timeout:45000});
   assert.equal((await records(accounts[0])).length,1);
   assert.deepEqual(candidate.errors,[]);
   passed('LF413 authenticated legacy fallback retains the single committed booking');
   await candidate.context.close();
   addClientQA=false;
  }
  return {passed:results.length,failed:0,results,backend:'real Auth/REST/Realtime; application bridge unchanged except local URL/key and same-version SDK source'};
 }catch(error){
  results.push({name:'Remaining real browser flow',status:'failed',code:error.name||'ASSERTION'});persist();
  if(process.env.MISSION3_ARTIFACTS){
   try{const catalog=await sql("select nspname from pg_namespace where nspname like '%realtime%';select current_database();select n.nspname||'.'||p.proname from pg_proc p join pg_namespace n on p.pronamespace=n.oid where p.proname in ('list_changes','apply_rls');");fs.writeFileSync(path.join(process.env.MISSION3_ARTIFACTS,'realtime-test-catalog.txt'),catalog);}catch{/* Diagnostic metadata must never mask the test failure. */}
  }
  throw error;
 }
 finally{for(const context of contexts)await context.close();await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
};
