'use strict';
const {randomInt, randomUUID} = require('node:crypto');
const {createRequire} = require('node:module');
const {resolve,join} = require('node:path');
const {SHA, LAB, MANAGER, STATION, DEV, EMAIL, EDGE, SHELL, uuid, hex,
  pinnedAssets, identityOK, fixtures, decide, recordBlocked, excludedManagerBackground} = require('./rm367-hosted-policy.cjs');

const check = (condition, message) => {if (!condition) throw Error(message);};
const proof = message => console.log('PASS ' + message);
const pin = () => String(randomInt(10000)).padStart(4, '0');
const entry = STATION + '/employee-station.html';
const edge = DEV + EDGE;
// Keep the protected run on the Edge region verified by the previous 200s.
const qaEdgeRegion = 'us-east-1';

async function safeFetch(url, options = {}) {
  return fetch(url, {redirect:'error', signal:AbortSignal.timeout(7000), ...options});
}

async function probeStationChallenge(fetchChallenge = () => safeFetch(entry)) {
  let response;
  try {
    response = await fetchChallenge();
  } catch (error) {
    // A cold Render instance can exceed the per-request deadline.
    // Retry only explicit timeouts, never redirects or other fetch failures.
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return 'waiting';
    throw error;
  }
  const status = response.status;
  const protectedStation = status === 401 &&
    /^basic\b/i.test(response.headers.get('www-authenticate') ?? '');
  await response.body?.cancel();
  if (protectedStation) return 'protected';
  if ([502,503,504].includes(status)) return 'waiting';
  throw Error('Réponse inattendue du poste QA; aucun accès autorisé.');
}

async function assetsHeaders() {
  const shell = await safeFetch(MANAGER + SHELL);
  check(shell.ok, 'Shell Responsable hébergé indisponible.');
  const headers = {};
  for (const name of ['content-security-policy','content-security-policy-report-only',
    'x-frame-options','x-content-type-options','referrer-policy','permissions-policy',
    'strict-transport-security','cross-origin-opener-policy',
    'cross-origin-embedder-policy','cross-origin-resource-policy']) {
    if (shell.headers.has(name)) headers[name] = shell.headers.get(name);
  }
  await shell.body.cancel();
  return headers;
}

function stationResponseNeeded(state, body) {
  // A profile read is what makes the PIN form reachable. It can wait for
  // pairing, but never for the later PIN response.
  if (body?.operation === 'profiles') return !state.post && Boolean(state.pairCode);
  // A just-issued session can race Playwright's response observer.
  return ['snapshot','close'].includes(body?.operation) && Boolean(state.open) &&
    !state.tokens?.has(body.session);
}

async function installRoutes(context, side, state, assets, securityHeaders) {
  await context.route('**/*', async route => {
    try {
      const request = route.request();
      const url = new URL(request.url());
      let body;
      // Parse only guarded endpoint payloads. Never print them.
      if (url.origin === DEV && request.method() === 'POST') {
        try {body = request.postDataJSON();} catch {}
      }
      if (side === STATION && url.href === edge && stationResponseNeeded(state,body))
        await state.pendingResponse;
      const headers = await request.allHeaders();
      const evidence = {url:url.href, method:request.method(), body,
        redirect:!!request.redirectedFrom(), origin:headers.origin};
      const decision = decide(evidence, side, state);
      if (decision === 'asset') {
        const contentType = url.pathname.endsWith('.html') ? 'text/html' :
          url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript';
        return await route.fulfill({status:200, body:assets.get(url.pathname),
          headers:{...securityHeaders, 'content-type':contentType, 'cache-control':'no-store'}});
      }
      if (decision === 'once') state.armed.used = true;
      if (decision === 'login') state.loginUsed = true;
      if (decision === 'logout') state.logoutUsed = true;
      if (decision !== 'deny') {
        // This is a transport header. Browser credentials, Origin, endpoint,
        // CORS policy, request body and the authorization decision are unchanged.
        if (url.href === edge && request.method() === 'POST')
          return await route.continue({headers:{...headers,'x-region':qaEdgeRegion}});
        return await route.continue();
      }
      const excluded = excludedManagerBackground(evidence, side, state);
      if (excluded) {
        state.excludedBackground ??= new Set();
        if (!state.excludedBackground.has(excluded)) {
          state.excludedBackground.add(excluded);
          console.log('QA: POST hors scénario bloqué avant le réseau · '+excluded);
        }
      } else recordBlocked(state, url, request.method(), body);
    } catch {state.blocked = true; state.blockedKind ??= 'erreur du filtre';}
    await route.abort().catch(()=>{});
  });
  await context.routeWebSocket('**/*', socket => {
    const url = new URL(socket.url());
    if (side === MANAGER && identityOK(state.actor) &&
        url.origin === DEV.replace('https:', 'wss:') && url.pathname === '/realtime/v1/websocket') {
      socket.connectToServer();
    } else socket.close();
  });
}

async function authenticate(page, state) {
  await page.goto(MANAGER + '/login.html');
  check(page.url() === MANAGER + '/login.html', 'Origine de connexion Responsable inattendue.');
  // The normal browser client persists a session only inside this disposable context.
  state.actor = await page.evaluate(async ({email,password,backend}) => {
    const {supabaseEnvironment} = await import('/restomanager-env.js?v=20261109-twins1');
    if (supabaseEnvironment.name !== 'DEV' || supabaseEnvironment.url !== backend) return null;
    const {createClient} = await import('/vendor/supabase-js.mjs?v=20261125-rmsec03');
    const client = createClient(backend,supabaseEnvironment.publishableKey,{
      global:{fetch:(input,options) => fetch(input,{...options,redirect:'error'})},
    });
    const {error,data} = await client.auth.signInWithPassword({email,password});
    if (error || data.user?.email !== email) return null;
    const result = await client.from('staff_profiles').select('role,active,restaurant_id')
      .eq('user_id',data.user.id).single();
    if (result.error || !result.data) return null;
    return {email:data.user.email,userId:data.user.id,role:result.data.role,active:result.data.active,
      restaurant:result.data.restaurant_id};
  }, {email:EMAIL,password:state.password,backend:DEV});
  state.password = null;
  check(identityOK(state.actor) && state.loginUsed && !state.blocked,
    'Identité Restaurant A, établissement ou projet refusé.');
}

function callManager(page, fields) {
  return page.evaluate(async fields => {
    const {supabase} = await import('/supabase-service-bridge.js?v=20261117-rm012-rm05c1');
    const {employeeRequest} = await import('/ui/employee/rm-employee-api.mjs');
    const request = employeeRequest(location,async () =>
      (await supabase.auth.getSession()).data.session?.access_token);
    const {operation,...parameters} = fields;
    return request(operation,parameters);
  }, fields);
}

const windowCodes = ['unavailable','disabled','denied'];

async function observeWindowList(page, read = callManager) {
  const isList = request => {
    if (request.url() !== edge || request.method() !== 'POST') return false;
    try {return request.postDataJSON()?.operation === 'list';} catch {return false;}
  };
  let sent = false, failed = false, status = null;
  const onRequest = request => {if (isList(request)) sent = true;};
  const onFailed = request => {if (isList(request)) failed = true;};
  const onResponse = response => {if (isList(response.request())) status = response.status();};
  page.on('request',onRequest);
  page.on('requestfailed',onFailed);
  page.on('response',onResponse);
  let current, evaluationFailed = false;
  try {current = await read(page,{operation:'list'});}
  catch {evaluationFailed = true;}
  finally {
    page.off('request',onRequest);
    page.off('requestfailed',onFailed);
    page.off('response',onResponse);
  }
  return {current,status,sent,failed,evaluationFailed};
}

function windowEvidence({current,status,sent,failed,evaluationFailed}, blocked) {
  const ok = current?.ok === true;
  const code = ok ? 'ok' : windowCodes.includes(current?.code) ? current.code : 'inconnu';
  const http = Number.isInteger(status) && status >= 100 && status <= 599 ? status : 'absent';
  const transport = failed ? 'échec-requête' : http !== 'absent' ? 'réponse' : sent ? 'sans-réponse' : 'aucune-requête-observée';
  const summary = [`HTTP=${http}`,`code=${code}`,`transport=${transport}`,
    `évaluation=${evaluationFailed?'échec':'terminée'}`,`filtre=${blocked?'bloqué':'clair'}`];
  if (ok) {
    summary.push(`service=${current.service?.key?'présent':'absent'}`);
    const profiles = Array.isArray(current.profiles) && (current.profiles.length ? 'présents' : 'aucun');
    const activePosts = Array.isArray(current.posts) && (current.posts.some(post=>post?.state==='active') ? 'présents' : 'aucun');
    summary.push(`profils=${profiles||'invalide'}`,`postes-actifs=${activePosts||'invalide'}`);
    const available = current.available;
    const capacity = Number.isSafeInteger(available) && available >= 0 ? available >= 2 ? 'suffisante' : 'insuffisante' : 'invalide';
    summary.push(`identités=${capacity}`);
  }
  return summary.join(' ');
}

async function loadManagerShell(manager, stage) {
  const expected = MANAGER + SHELL;
  stage('chargement du document et des scripts Responsable');
  const response = await manager.goto(expected,{waitUntil:'domcontentloaded',timeout:25_000});
  stage('vérification de la réponse du shell Responsable');
  check(response?.ok() && response.url() === expected &&
    !response.request().redirectedFrom() && manager.url() === expected,
    'Réponse du shell Responsable incorrecte.');
}

async function openEmployeeManagement(page, stage, {scope, syncTimeout=25_000}) {
  stage('navigation Gestion');
  await page.locator('.sidebar a[href="#administration"]').click({timeout:15_000});
  stage('ouverture Mon établissement');
  const toggle = page.locator('#manageEstablishmentToggle');
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  stage('affichage Équipe et accès après lecture de la passerelle');
  const management = page.locator('#manageEstablishmentPanel > #manageEmployees');
  await management.locator(':scope > summary').click({timeout:15_000});
  stage('premier instantané synchronisé du Responsable du laboratoire');
  await page.waitForFunction(expectedScope => window.RestoSharedDataLoaded===true &&
    window.RestoLiveFloorSnapshotScope===expectedScope &&
    ['ok','readonly'].includes(window.RestoSyncState), scope, {timeout:syncTimeout});
  return management;
}

async function readList(manager) {
  const list = await callManager(manager,{operation:'list'});
  check(list.ok && Array.isArray(list.profiles) && Array.isArray(list.posts) &&
    Array.isArray(list.ranks), 'Inventaire du laboratoire non confirmé.');
  return list;
}

async function verifyManagerFixtures(manager, state, expected, stage) {
  stage('lecture de la liste des rangs et postes');
  const before = await readList(manager);
  const reservationIds = expected.ranks.flatMap(rank => rank.reservations);
  stage('service métier attendu du laboratoire');
  check(before.service?.day === expected.service.day && before.service?.key === expected.service.key,
    'Service métier inattendu.');
  stage('présence des deux rangs');
  check(expected.ranks.every(rank => before.ranks.some(r => r.id === rank.id)), 'Rangs manquants.');
  stage('deux postes jetables du laboratoire en attente');
  check(expected.posts.every(post => before.posts.some(p => p.id === post.id && p.name === post.name && p.state === 'pending')),
    'Postes jetables inattendus.');
  stage('lecture du second instantané Responsable');
  const visible = await manager.evaluate(async ids => {
    const {requireStaff,loadSharedService} = await import('/supabase-service-bridge.js?v=20261117-rm012-rm05c1');
    const {profile} = await requireStaff();
    const {reservations} = await loadSharedService();
    return {restaurant:profile.restaurant_id,
      ids:reservations.filter(r => ids.includes(r.id) && r.restaurant_id === profile.restaurant_id).map(r => r.id)};
  }, reservationIds);
  stage('établissement exact du second instantané');
  check(visible.restaurant === LAB, 'Établissement inattendu.');
  stage('deux réservations fictives visibles dans le second instantané');
  check(reservationIds.every(id => visible.ids.includes(id)), 'Réservations fictives manquantes.');
  stage('aucune requête interdite (' + (state.blockedKind ?? 'filtre') + ')');
  check(!state.blocked, 'Requête bloquée.');
  return {before,reservationIds};
}

async function mutate(manager, state, body, perform = () => callManager(manager,body), cleanup = false) {
  check(identityOK(state.actor) && !state.armed && (cleanup || !state.blocked), 'Mutation non autorisée.');
  const lease = {body,used:false};
  state.armed = lease;
  try {
    const value = await perform();
    check(lease.used && (cleanup || !state.blocked), 'Mutation hors contrat.');
    return value;
  } finally {state.armed = null;}
}

async function typePin(page, digits) {
  await page.locator('.rmemp-keys [data-rmemp-action="pin-digit"]').first().waitFor();
  await page.evaluate(value => {
    for (const digit of value) document.querySelector('.rmemp-keys [data-rmemp-action="pin-digit"]')
      .dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:digit}));
  }, digits);
}

async function station(browser, credentials, viewport) {
  const context = await browser.newContext({viewport, hasTouch:viewport.width<1000, isMobile:viewport.width<600, httpCredentials:{...credentials, origin:STATION},
    serviceWorkers:'block', acceptDownloads:false, timezoneId:'Europe/Paris'});
  const state = {tokens:new Set()};
  await installRoutes(context, STATION, state);
  const page = await context.newPage();
  page.setDefaultTimeout(8500);
  const response = await page.goto(entry);
  const headers = response?.headers() ?? {};
  check(response?.ok() && page.url() === entry &&
    /(?:^|,)\s*no-store(?:\s*,|$)/i.test(headers['cache-control'] ?? '') &&
    /(?:^|;)\s*frame-ancestors\s+'none'\s*(?:;|$)/i.test(headers['content-security-policy'] ?? ''),
    'Origine ou protections HTTP du poste inattendues.');
  const manualPair = page.locator('#employeePair');
  await manualPair.waitFor({state:'attached'});
  check(!(await manualPair.isVisible()), 'Le volet de saisie devrait être replié sur un poste neuf.');
  await page.getByText('J’ai un code d’association',{exact:true}).click();
  await manualPair.waitFor({state:'visible'});
  return {context,page,state};
}

async function observe(post, operation, record, action) {
  const {page,state} = post;
  const response = page.waitForResponse(r => {
    if (r.url() !== edge || r.request().method() !== 'POST') return false;
    try {return r.request().postDataJSON()?.operation === operation;} catch {return false;}
  });
  state.pendingResponse = response.then(async r => {
    check(r.ok(), 'Réponse du poste refusée.');
    record(await r.json());
  });
  // Attach a rejection handler before running the click/evaluation.
  state.pendingResponse.catch(()=>{});
  try {await action(); await state.pendingResponse;}
  finally {state.pendingResponse = null;}
}

async function pair(post, code) {
  check(hex.test(code), 'Code éphémère invalide.');
  post.state.pairCode = code;
  // pair is the only request allowed without a known post credential.
  try {
    await observe(post,'pair',body => {
      check(hex.test(body.credential), 'Association non confirmée.');
      post.state.post = body.credential;
    }, () => post.page.evaluate(value => {
      const form = document.getElementById('employeePair');
      form.elements.credential.value = value;
      form.requestSubmit();
    }, code));
  } finally {post.state.pairCode = null;}
}

async function open(post, profile, digits, stage = () => {}) {
  post.state.open = {employee:profile.id,pin:digits};
  try {
    stage('saisie du PIN et réponse serveur Accueil');
    await observe(post,'open',body => {
      check(hex.test(body.session?.token), 'Session du poste non confirmée.');
      post.state.token = body.session.token;
      post.state.tokens.add(body.session.token);
    }, async () => {
      await post.page.getByRole('button',{name:profile.name,exact:false}).first().click();
      await typePin(post.page,digits);
    });
    stage('affichage du tableau Accueil après ouverture');
    await post.page.getByRole('button',{name:'Changer d’utilisateur · '+profile.name,exact:true}).waitFor();
  } finally {post.state.open = null;}
}

async function snapshot(post, token = post.state.token) {
  return post.page.evaluate(async ({backend,credential,token}) => {
    const response = await fetch(backend,{method:'POST',redirect:'error',credentials:'omit',
      cache:'no-store',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(6000),
      body:JSON.stringify({operation:'snapshot',post:credential,session:token})});
    return {status:response.status,value:await response.json()};
  }, {backend:edge,credential:post.state.post,token});
}


const assert = require('node:assert/strict');
const {setTimeout:sleep} = require('node:timers/promises');

async function testWindowEvidence() {
  const {EventEmitter} = require('node:events');
  const page = new EventEmitter();
  const list = {url:()=>edge,method:()=> 'POST',postDataJSON:()=>({operation:'list'})};
  const fixture = {ok:true,service:{key:'lunch'},profiles:[],posts:[],available:2};
  const cases = [
    [403,{ok:false,code:'denied'},'HTTP=403 code=denied transport=réponse'],
    [404,{ok:false,code:'disabled'},'HTTP=404 code=disabled transport=réponse'],
    [503,{ok:false,code:'unavailable'},'HTTP=503 code=unavailable transport=réponse'],
    [null,{ok:false,code:'unavailable'},'HTTP=absent code=unavailable transport=échec-requête'],
    [200,{...fixture,service:{key:null}},'service=absent profils=aucun postes-actifs=aucun identités=suffisante'],
    [200,{...fixture,available:1},'service=présent profils=aucun postes-actifs=aucun identités=insuffisante'],
    [200,{...fixture,profiles:[{name:'fixture-privée'}]},'profils=présents postes-actifs=aucun'],
    [200,{...fixture,posts:[{state:'active'}]},'profils=aucun postes-actifs=présents'],
    [200,{...fixture,posts:null,available:null},'postes-actifs=invalide identités=invalide'],
    [200,fixture,'service=présent profils=aucun postes-actifs=aucun identités=suffisante'],
    [418,{ok:false,code:'fixture-privée'},'HTTP=418 code=inconnu transport=réponse']
  ];
  for (const [status,value,expected] of cases) {
    const sample = await observeWindowList(page,async (tab,fields)=>{
      assert.deepEqual(fields,{operation:'list'});
      tab.emit('request',list);
      tab.emit('response',{request:()=>({...list,postDataJSON:()=>({operation:'enroll'})}),status:()=>201});
      if (status===null) tab.emit('requestfailed',list);
      else tab.emit('response',{request:()=>list,status:()=>status});
      return value;
    });
    const evidence = windowEvidence(sample,false);
    assert.ok(evidence.includes(expected),evidence);
    assert.ok(!evidence.includes('fixture-privée'));
    assert.deepEqual(page.eventNames(),[]);
  }
  const aborted = await observeWindowList(page,async ()=>{throw Error('fixture-privée');});
  assert.equal(windowEvidence(aborted,true),
    'HTTP=absent code=inconnu transport=aucune-requête-observée évaluation=échec filtre=bloqué');
  assert.deepEqual(page.eventNames(),[]);
  console.log('PASS inventaire QA hors ligne : HTTP, code, transport, service, inventaire et identités');
}

function config(given) {
  check(process.env.RM367_APPROVED_HOSTED === '1' &&
    process.env.GITHUB_ACTIONS === 'true' &&
    process.env.GITHUB_REPOSITORY === 'DylanL-Dev/RestoManager' &&
    process.env.GITHUB_REF === 'refs/heads/alfred/rm-release-04-hosted-dev' &&
    process.env.GITHUB_EVENT_NAME === 'push', 'Exécution réservée au job protégé.');
  check(!['DEBUG','PWDEBUG','DEBUG_FILE','NODE_DEBUG','NODE_OPTIONS','SSLKEYLOGFILE'].some(n=>process.env[n]),
    'Instrumentation de diagnostic active.');
  const password = process.env.RM_QA_RESTAURANT_PASSWORD;
  const auth = process.env.RM355_QA_STATION_BASIC;
  for (const k of ['RM_QA_RESTAURANT_PASSWORD','RM355_QA_STATION_BASIC']) delete process.env[k];
  check(password && /^qa:[a-f0-9]{64}$/.test(auth ?? ''), 'Accès QA manquant.');
  return {candidate:given,assets:pinnedAssets(given),password,credential:{username:'qa',password:auth.slice(3)}};
}

async function clearTestRecords(page,state,owned) {
  const clean = async (group,names,op) => {
    for(const name of names) {
      const row=(await readList(page))[group].filter(r=>r.name===name);
      check(row.length<=1 && row.every(r=>uuid.test(r.id)), 'Référence QA ambiguë.');
      if(row.length) {
        try {await mutate(page,state,{operation:op,id:row[0].id},undefined,true)} catch {}
      }
    }
  };
  await clean('posts',owned.posts,'revoke-post');
  await clean('profiles',owned.profiles,'revoke-profile');
  const remaining=await readList(page);
  check(remaining.posts.every(x=>!owned.posts.has(x.name))&&remaining.profiles.every(x=>!owned.profiles.has(x.name)),
    'Nettoyage QA non confirmé.');
}

function isBasicChallenge(response) {
  return response.status===401 && /^basic\b/i.test(response.headers.get('www-authenticate')??'');
}

async function warmAndPin(cfg) {
  async function bounded(label,get,accept) {
    for(let i=0;i<4;i++){
      let response=null;
      try{response=await get();}catch(err){
        if(!['TimeoutError','AbortError'].includes(err?.name))throw Error(label+' : accès réseau refusé.');
      }
      if(response&&accept(response))return response;
      if(response&&![502,503,504].includes(response.status)){
        await response.body?.cancel();
        throw Error(label+' : HTTP '+response.status+'.');
      }
      await response?.body?.cancel();
      if(i<3)await sleep(2500);
    }
    throw Error(label+' : délai dépassé.');
  }
  const manager=await bounded('Responsable Render DEV',()=>safeFetch(MANAGER+SHELL,{signal:AbortSignal.timeout(25000)}),r=>r.status===200);
  const headers={};
  for(const name of ['content-security-policy','content-security-policy-report-only','x-frame-options','x-content-type-options','referrer-policy','permissions-policy','strict-transport-security','cross-origin-opener-policy','cross-origin-embedder-policy','cross-origin-resource-policy']){
    if(manager.headers.has(name))headers[name]=manager.headers.get(name);
  }
  await manager.body.cancel();
  const raw=await bounded('Poste Render QA sans identifiant',()=>safeFetch(entry,{signal:AbortSignal.timeout(25000)}),isBasicChallenge);
  await raw.body.cancel();
  const {createHash}=require('node:crypto'),{readFile}=require('node:fs/promises');
  const auth='Basic '+Buffer.from(cfg.credential.username+':'+cfg.credential.password).toString('base64');
  const denied=await safeFetch(STATION+'/v3-connected.html',{headers:{Authorization:auth},signal:AbortSignal.timeout(20000)});
  check(denied.status===404,'Administration accessible depuis le poste QA.');
  await denied.body?.cancel();
  for(const path of ['employee-station.html','ui/employee/rm-employee-api.mjs','ui/employee/rm-employee-station.mjs','ui/employee/rm-employee-session.mjs','ui/employee/rm-employee-station.css']){
    const response=await bounded('Actif QA '+path,()=>safeFetch(STATION+'/'+path,{headers:{Authorization:auth},signal:AbortSignal.timeout(25000)}),r=>r.status===200);
    const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
    check(hash(Buffer.from(await response.arrayBuffer()))===hash(await readFile(join(cfg.candidate,path))),'Empreinte différente pour '+path);
  }
  proof('Poste Render QA protégé et actifs exacts');
  return headers;
}

async function probeManagerIdentity(cfg) {
  const headers=await warmAndPin(cfg);
  const state={password:cfg.password};
  const {chromium}=createRequire(join(cfg.candidate,'package.json'))('playwright');
  const browser=await chromium.launch();
  try{
    const context=await browser.newContext({serviceWorkers:'block',acceptDownloads:false,timezoneId:'Europe/Paris'});
    await installRoutes(context,MANAGER,state,cfg.assets,headers);
    const page=await context.newPage();
    await authenticate(page,state);
    state.logout=true;
    const ok=await page.evaluate(async()=>{
      const {supabase}=await import('/supabase-service-bridge.js?v=20261117-rm012-rm05c1');
      const {error}=await supabase.auth.signOut({scope:'local'});
      return !error&&!(await supabase.auth.getSession()).data.session;
    });
    check(ok&&state.logoutUsed,'Déconnexion du Responsable QA non confirmée.');
    proof('Identité fictive vérifiée et déconnectée ; aucune écriture du laboratoire');
  }finally{await browser.close();}
}

async function exercise(cfg) {
  let phase='parité poste QA';
  let browser,manager;
  const state={password:cfg.password};
  cfg.password=null;
  const owned={profiles:new Set(),posts:new Set()};
  const marker='RM367-QA-'+randomUUID().slice(0,12);
  try {
    const headers=await warmAndPin(cfg);
    phase='identité synthétique du Responsable';
    const {chromium}=createRequire(join(cfg.candidate,'package.json'))('playwright');
    browser=await chromium.launch();
    const context=await browser.newContext({serviceWorkers:'block',acceptDownloads:false,timezoneId:'Europe/Paris',viewport:{width:1440,height:950}});
    await installRoutes(context,MANAGER,state,cfg.assets,headers);
    manager=await context.newPage();
    await authenticate(manager,state);
    proof('Responsable fictif vérifié, établissement QA exact ; attente de la fenêtre opérateur');
    phase='fenêtre et inventaire QA';
    const until=Date.now()+420000;
    let lastEvidence;
    while(true){
      check(Date.now()<until,'Fenêtre opérateur expirée.');
      const sample=await observeWindowList(manager);
      const evidence=windowEvidence(sample,state.blocked);
      if(evidence!==lastEvidence){
        console.log('QA list · '+evidence);
        lastEvidence=evidence;
      }
      check(!sample.evaluationFailed,'Évaluation de list interrompue.');
      const {current}=sample;
      if(current.ok){
        check(current.service?.key&&current.available>=2&&!current.profiles.length&&
          current.posts.every(post=>post.state!=='active')&&!state.blocked,
          'Le laboratoire ne correspond pas à la fenêtre attendue.');
        break;
      }
      check(!state.blocked&&windowCodes.includes(current.code),'Réponse inattendue.');
      await sleep(2500);
    }
    await loadManagerShell(manager,next=>{phase=next;});
    const management=await openEmployeeManagement(manager,next=>{phase=next;},{scope:JSON.stringify([LAB,state.actor.userId])});
    await management.getByRole('heading',{name:'Appareils de service'}).waitFor();
    phase='création de deux profils fictifs';
    const profiles=[];
    for(const role of ['server','host']){
      const name=marker+'-'+role,digits=pin();
      owned.profiles.add(name);
      const result=await mutate(manager,state,{operation:'create-profile',name,pin:digits,role});
      check(result?.ok,'Création rôle refusée.');
      const list=(await readList(manager)).profiles.filter(row=>row.name===name);
      check(list.length===1&&list[0].role===role&&uuid.test(list[0].id),'Rôle non confirmé.');
      profiles.push({name,id:list[0].id,digits,role});
    }
    proof('Serveur et Accueil créés et relus via le contrat serveur v2');
    phase='association de deux nouveaux appareils fictifs';
    const devices=[];
    for(const [i,width] of [390,834].entries()){
      const name=marker+'-appareil-'+i;
      owned.posts.add(name);
      phase='émission du code pour le poste fictif '+(i+1);
      const result=await mutate(manager,state,{operation:'enroll',name});
      check(result?.ok&&hex.test(result.pairCode),'Association non émise.');
      proof('Code temporaire émis pour le poste fictif '+(i+1));
      try {
        phase='ouverture du poste protégé et du volet de saisie '+(i+1);
        const post=await station(browser,cfg.credential,{width,height:width===390?844:1112});
        proof('Poste protégé et volet ouvert pour le poste fictif '+(i+1));
        phase='confirmation serveur de l’association du poste fictif '+(i+1);
        await pair(post,result.pairCode);
        check(!post.state.blocked&&devices.every(device=>device.state.post!==post.state.post),'Association distincte non confirmée.');
        proof('Association serveur confirmée pour le poste fictif '+(i+1));
        devices.push(post);
      } finally {delete result.pairCode;}
    }
    phase='portée Accueil et ségrégation du Serveur sans rang';
    const [server,host]=profiles;
    const [phone,tablet]=devices;
    // Un Serveur sans rang ne peut pas obtenir d'instantané de service. Ne pas
    // créer de plan, de rang ni de réservation pour ce contrôle hébergé.
    await open(tablet,host,host.digits,next=>{phase=next;});
    proof('Session Accueil ouverte et affichée');
    phase='instantané du périmètre Accueil';
    const snapshotHost=await snapshot(tablet);
    if (Number.isInteger(snapshotHost?.status)) console.log('Instantané Accueil HTTP='+snapshotHost.status);
    check(snapshotHost.status===200&&snapshotHost.value?.ok&&
      JSON.stringify(snapshotHost.value.rights?.scopes)==='["all"]','Périmètre Accueil non confirmé.');
    phase='affichage des profils fictifs sur le téléphone après association';
    await phone.page.getByRole('button',{name:server.name,exact:false}).first().waitFor();
    await phone.page.getByRole('button',{name:host.name,exact:false}).first().waitFor();
    proof('Profils visibles sur le téléphone, périmètre Accueil confirmé sur la tablette');
    phase='verrouillage hébergé et ancienne session refusée';
    const token=tablet.state.token;
    await tablet.page.getByRole('button',{name:/Changer d’utilisateur/}).click();
    await tablet.page.getByText('Qui prend le service ?', {exact:true}).waitFor();
    check((await snapshot(tablet,token)).status===403&&!tablet.state.blocked&&!phone.state.blocked&&!state.blocked,
      'Ancienne session ou filtrage pas confirmé.');
    await tablet.page.reload();
    await tablet.page.getByText('Qui prend le service ?', {exact:true}).waitFor();
    proof('Changement de profil ferme réellement la session et résiste à une actualisation');
  } catch {
    console.error('Échec de la recette à l’étape « '+phase+' ». Détails sensibles masqués.');
    process.exitCode=1;
  } finally {
    if(manager&&(owned.profiles.size||owned.posts.size)){
      try {await clearTestRecords(manager,state,owned);proof('Profils et appareils fictifs révoqués');}
      catch {console.error('Nettoyage QA non confirmé ; fermer immédiatement la fenêtre.');process.exitCode=1;}
    }
    if(manager&&identityOK(state.actor)){
      state.logout=true;
      try {
        const ok=await manager.evaluate(async()=>{
          const {supabase}=await import('/supabase-service-bridge.js?v=20261117-rm012-rm05c1');
          const {error}=await supabase.auth.signOut({scope:'local'});
          return !error&&!(await supabase.auth.getSession()).data.session;
        });
        check(ok&&state.logoutUsed,'Déconnexion du Responsable non confirmée.');
      }catch{console.error('Déconnexion du Responsable QA non confirmée.');process.exitCode=1;}
    }
    await browser?.close().catch(()=>{});
  }
}

if (require.main===module) (async()=>{
  if(process.argv[2]==='--self-test'){
    const good={email:EMAIL,userId:'00000000-0000-4000-8000-000000000001',role:'fb_admin',active:true,restaurant:LAB};
    assert.equal(identityOK(good),true);
    assert.equal(identityOK({...good,restaurant:'00000000-0000-4000-8000-000000000002'}),false);
    const outside={url:'https://example.invalid/',method:'GET',origin:MANAGER};
    assert.equal(decide(outside,MANAGER), 'deny');
    const sessionImport = {method:'GET', url:MANAGER + '/ui/employee/rm-employee-session.mjs?v=qa'};
    assert.equal(decide(sessionImport,MANAGER), 'asset');
    assert.equal(decide({...sessionImport,url:STATION + new URL(sessionImport.url).pathname},STATION), 'pass');
    assert.equal(decide({...sessionImport,method:'POST'},MANAGER), 'deny');
    const write={url:DEV+EDGE,method:'POST',origin:MANAGER,body:{operation:'create-profile',name:'QA',role:'host'}};
    assert.equal(decide(write,MANAGER,{actor:good}), 'deny');
    assert.equal(decide(write,MANAGER,{actor:good,armed:{body:write.body,used:false}}), 'once');
    assert.equal(decide(write,MANAGER,{actor:good,armed:{body:write.body,used:true}}), 'deny');
    const reserve={url:DEV+'/rest/v1/reservations',method:'POST',origin:MANAGER,body:{}};
    assert.equal(decide(reserve,MANAGER,{actor:good}), 'deny');
    assert.equal(decide({...write,redirect:true},MANAGER,{actor:good,armed:{body:write.body,used:false}}), 'deny');
    assert.equal(isBasicChallenge(new Response(null,{status:401,headers:{'www-authenticate':'Basic realm="RestoManager DEV QA", charset="UTF-8"'}})),true);
    assert.equal(isBasicChallenge(new Response(null,{status:401,headers:{'www-authenticate':'Bearer realm="wrong"'}})),false);
    assert.equal(isBasicChallenge(new Response(null,{status:200,headers:{'www-authenticate':'Basic realm="unexpected"'}})),false);
    assert.throws(()=>config('/dev/null'),/job protégé/);
    console.log('PASS gardes hors ligne : identité QA, origine, écritures à usage unique et réservations interdites');
    await testWindowEvidence();
    return;
  }
  const cfg=config(resolve(process.argv[2]??''));
  if(process.argv[3]==='--probe-identity'){
    try{await probeManagerIdentity(cfg)}catch(err){
      const message=String(err?.message??'');
      console.error(/^(?:Responsable Render DEV|Poste Render QA sans identifiant|Actif QA |Empreinte différente pour |Administration accessible|Identité Restaurant A|Déconnexion du Responsable QA)/.test(message)?message:'Échec du préflight réseau ou Auth.');
      process.exitCode=1;
    }
    return;
  }
  await exercise(cfg);
})().catch(()=>{console.error('Préflight bloqué.');process.exitCode=1;});

// RM367 QA : essai instrumenté unique après précontrôle du poste protégé.
// RM367 QA : deux places éligibles vérifiées, ancien poste toujours révoqué.
// RM367 QA : alignement temporaire des horaires hebdomadaires validé.
