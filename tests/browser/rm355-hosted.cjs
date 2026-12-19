'use strict';
const {randomInt, randomUUID} = require('node:crypto');
const {createRequire} = require('node:module');
const {resolve,join} = require('node:path');
const {SHA, LAB, MANAGER, STATION, DEV, EMAIL, EDGE, SHELL, uuid, hex,
  pinnedAssets, identityOK, fixtures, decide, recordBlocked, excludedManagerBackground} = require('./rm355-hosted-policy.cjs');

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
  await management.locator('summary').click({timeout:15_000});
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
  await page.locator('#employeePair').waitFor();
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

async function open(post, profile, digits) {
  post.state.open = {employee:profile.id,pin:digits};
  try {
    await observe(post,'open',body => {
      check(hex.test(body.session?.token), 'Session du poste non confirmée.');
      post.state.token = body.session.token;
      post.state.tokens.add(body.session.token);
    }, async () => {
      await post.page.getByRole('button',{name:profile.name,exact:false}).first().click();
      await typePin(post.page,digits);
    });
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

async function firstStationRecord(post,rank,service,fixtureIds) {
  const result = await snapshot(post);
  assertScope(result,rank,fixtureIds);
  check(rank.reservations.length===1 && rank.seated===0 &&
    result.value.service?.day===service.day && result.value.service?.key===service.key,
    'Fin de service ou réservation de recette ambiguë.');
  const row = result.value.reservations[0];
  check(uuid.test(row.version) && row.table_ids?.length===1 && uuid.test(row.table_ids[0]) &&
    String(row.guest_name).startsWith('RM355-QA-FICTIF-'),
    'Dossier fictif ou table de recette non confirmé.');
  return row;
}

async function actOnFixture(post,reservation,operation,service,click) {
  const {state} = post;
  const before = await snapshot(post);
  const row = before.value?.reservations?.find(r => r.id===reservation);
  check(before.status===200 && before.value.service?.day===service.day &&
    before.value.service?.key===service.key && row && uuid.test(row.version) &&
    String(row.guest_name).startsWith('RM355-QA-FICTIF-') &&
    ['accompany','install','release'].includes(operation) &&
    !state.blocked && !state.armed && state.actionReservation===reservation,
    'Action limitée au dossier fictif du service confirmé.');
  const armed = {body:{operation:'action',post:state.post,session:state.token,
    action:operation,reservation,version:row.version},used:false};
  state.armed = armed;
  try {
    await observe(post,'action',body=>check(body.ok,'Action fictive refusée par le serveur.'),click);
    check(armed.used && !state.blocked,'Action hors contrat.');
  } finally {state.armed=null;}
}

async function waitFixtureState(post, service, reservation, status) {
  for (let attempt=0;attempt<7;attempt++) {
    const {status:code,value}=await snapshot(post);
    check(code===200 && value.service?.day===service.day && value.service?.key===service.key,
      'Suivi du dossier fictif interrompu.');
    const row=value.reservations?.find(record=>record.id===reservation);
    if ((status==='released' && !row && value.counts?.seated===0 && value.counts?.waiting===0) ||
        (row?.status===status && (status!=='seated' || value.counts?.seated===1))) return;
    await new Promise(resolve=>setTimeout(resolve,450));
  }
  throw Error('Nouvel état du dossier fictif absent.');
}

async function exerciseFixture(post, rank, service, fixtureIds, mode, other) {
  const row = await firstStationRecord(post,rank,service,fixtureIds);
  const {page,state}=post;
  const action=(operation,click)=>actOnFixture(post,row.id,operation,service,click);
  state.actionReservation=row.id;
  try {
    await page.getByRole('button',{name:mode,exact:true}).click();
    if(mode==='Live Floor'){
      await page.getByRole('button',{name:'Ouvrir le plan Live Floor',exact:true}).click();
      const plan=page.locator('#rmLiveFloor');
      await plan.locator('[data-id="t-'+row.table_ids[0]+'"]').first().click();
      await action('accompany',()=>plan.getByRole('button',{name:'Placer la réservation',exact:true}).click());
    }else{
      const rush=page.locator('#rmExpress');
      await rush.waitFor({state:'visible'});
      await rush.getByRole('button',{name:row.guest_name,exact:false}).first().click();
      await action('accompany',()=>rush.getByRole('button',{name:'Je l’accompagne',exact:true}).click());
    }
    await waitFixtureState(post,service,row.id,'arrived');
    await action('install',()=>page.getByRole('button',{name:/^Installer à /}).click());
    await waitFixtureState(post,service,row.id,'seated');
    if(other) {
      await waitFixtureState(other,service,row.id,'seated');
      await other.page.locator('#employeeRoot').getByText(/^0 à installer · [1-9]\d* notifications?$/).waitFor();
    }
    await page.locator('#employeeRoot').getByRole('button',{name:'Libérer',exact:true}).click();
    await action('release',()=>page.locator('#employeeRoot').getByRole('button',{name:'Confirmer le départ',exact:true}).click());
    await waitFixtureState(post,service,row.id,'released');
    if(other) {
      await waitFixtureState(other,service,row.id,'released');
      await other.page.locator('#employeeRoot').getByText('0 à installer · 0 notifications',{exact:true}).waitFor();
    }
  } finally {state.actionReservation=null;}
}

function assertScope(result, rank, fixtureIds) {
  const {value} = result;
  check(result.status === 200 && value.rights?.rank?.id === rank.id &&
    value.reservations?.length === rank.reservations.length &&
    rank.reservations.every(id => value.reservations.some(r => r.id === id)) &&
    Array.isArray(value.notifications) && value.notifications.every(n => rank.reservations.includes(n.reservationId)) &&
    Object.values(value.counts ?? {}).every(Number.isInteger) &&
    value.counts?.waiting === rank.reservations.length - rank.seated && value.counts?.seated === rank.seated &&
    rank.reservationsWithNotifications.every(id => value.notifications.some(n => n.reservationId === id)) &&
    value.reservations.every(r => fixtureIds.includes(r.id)), 'Périmètre du rang différent des fixtures.');
}

async function checkStation(post, rank, reservationIds) {
  const result = await snapshot(post);
  assertScope(result,rank,reservationIds);
  const {counts,notifications} = result.value;
  const label = notifications.length === 1 ? 'notification' : 'notifications';
  await post.page.locator('#employeeRoot').getByText(
    counts.waiting+' à installer · '+notifications.length+' '+label, {exact:true}).waitFor();
}

async function exerciseStationNavigation(post) {
  await post.page.getByRole('button',{name:'Live Floor',exact:true}).click();
  await post.page.getByRole('button',{name:'Ouvrir le plan Live Floor',exact:true}).waitFor();
  await post.page.getByRole('button',{name:'Coup de feu',exact:true}).click();
  const rush = post.page.locator('#rmExpress');
  await rush.waitFor({state:'visible'});
  await rush.getByRole('button',{name:'Retour au poste',exact:true}).click();
  await post.page.getByRole('button',{name:'Passage',exact:true}).click();
  await post.page.waitForFunction(()=>location.hash==='#passage');
}

async function exerciseStationHandoff(stationA, stationB, profiles, ranks, reservationIds, stage, managerState) {
  stage('ouverture PIN sur les deux postes');
  const openings = await Promise.allSettled([
    open(stationA,profiles[0],profiles[0].digits), open(stationB,profiles[1],profiles[1].digits),
  ]);
  const rejected = openings.find(result=>result.status==='rejected');
  if (rejected) throw rejected.reason;
  stage('cartes, compteurs et notifications du rang A');
  await checkStation(stationA,ranks[0],reservationIds);
  stage('cartes, compteurs et notifications du rang B');
  await checkStation(stationB,ranks[1],reservationIds);
  stage('navigation Live Floor, Coup de feu et Passage sur le premier poste');
  await exerciseStationNavigation(stationA);
  stage('navigation Live Floor, Coup de feu et Passage sur le second poste');
  await exerciseStationNavigation(stationB);
  const old = stationA.state.token;
  stage('changement A vers B sur le poste partagé');
  await stationA.page.getByRole('button',{name:/Changer d’utilisateur/}).click();
  await open(stationA,profiles[1],profiles[1].digits);
  stage('rechargement du poste partagé et contrôle du rang B');
  await stationA.page.reload();
  await stationA.page.getByRole('button',{name:'Changer d’utilisateur · '+profiles[1].name,exact:true}).waitFor();
  await stationA.page.getByRole('button',{name:'Live Floor',exact:true}).click();
  await checkStation(stationA,ranks[1],reservationIds);
  stage('refus de l’ancienne session A et contrôle du filtre');
  check((await snapshot(stationA,old)).status === 403 && !stationA.state.blocked &&
    !stationB.state.blocked && !managerState.blocked, 'Ancienne session ou filtrage du harnais non confirmé.');
}

async function cleanupOwned(owned, read, revoke) {
  const inventory = await read();
  const pending = [];
  let ambiguous = false;
  for (const post of owned.posts.values()) {
    const found = inventory.posts.filter(item => item.id === post.id);
    if (found.length > 1 || (found.length === 1 && found[0].name !== post.name)) ambiguous = true;
    else if (found.length === 1) pending.push({operation:'revoke-post',id:post.id});
  }
  for (const name of owned.profileNames) {
    const matches = inventory.profiles.filter(item => item.name === name);
    if (matches.length > 1 || matches.some(item => !uuid.test(item.id))) ambiguous = true;
    else if (matches.length === 1) pending.push({operation:'revoke-profile',id:matches[0].id});
  }
  for (const operation of pending) {
    // A committed operation may lose its reply. Verify by re-reading the server.
    try {await revoke(operation);} catch {}
  }
  const after = await read();
  check(!ambiguous && after.posts.every(item => !owned.posts.has(item.id)) &&
    after.profiles.every(item => !owned.profileNames.has(item.name)), 'Fixtures encore actives ou ambiguës.');
}

function runtime(candidate, secretEnv) {
  check(process.env.RM355_APPROVED_HOSTED === '1' &&
    process.env.GITHUB_ACTIONS === 'true' &&
    process.env.GITHUB_REPOSITORY === 'DylanL-Dev/RestoManager' &&
    process.env.GITHUB_REF === 'refs/heads/alfred/rm-release-04-hosted-dev' &&
    process.env.GITHUB_EVENT_NAME === 'push', 'Exécution réservée au job protégé.');
  check(!['DEBUG','PWDEBUG','DEBUG_FILE','NODE_DEBUG','NODE_OPTIONS','SSLKEYLOGFILE']
    .some(name => process.env[name]), 'Instrumentation de diagnostic active.');
  const {password,rawFixtures,stationBasic} = secretEnv;
  check(password, 'Accès dédié manquant.');
  const credential = stationAccess(stationBasic);
  return {assets:pinnedAssets(candidate), fixture:fixtures(rawFixtures), password, credential};
}

function stationAccess(existing) {
  check(typeof existing === 'string' && /^qa:[a-f0-9]{64}$/.test(existing),
    'Accès Basic QA existant manquant ou invalide.');
  return {username:'qa',password:existing.slice(3)};
}

async function exercise(candidate, config) {
  let phase = 'préflight HTTPS';
  const owned = {posts:new Map(),profileNames:new Set()};
  let prefix;
  const state = {password:config.password};
  config.password = null;
  let browser, manager, error = false, cleanupError = false;
  try {
    const assetPolicy = await assetsHeaders();
    const {chromium} = createRequire(join(candidate,'package.json'))('playwright');
    browser = await chromium.launch();
    const ctx = await browser.newContext({serviceWorkers:'block',acceptDownloads:false,
      timezoneId:'Europe/Paris',viewport:{width:1440,height:950}});
    await installRoutes(ctx,MANAGER,state,config.assets,assetPolicy);
    manager = await ctx.newPage();
    manager.setDefaultTimeout(8500);
    phase = 'authentification et périmètre';
    await authenticate(manager,state);
    phase = 'fenêtre opérateur DEV';
    proof('Identité Restaurant A vérifiée ; attente bornée de la fenêtre QA');
    const {credential} = config;
    config.credential = null;
    const deadline = Date.now() + 720_000;
    let lastProbe;
    while (true) {
      check(Date.now() < deadline, 'Fenêtre opérateur expirée.');
      const probe = await probeStationChallenge();
      const ready = probe === 'protected';
      if (probe !== lastProbe) {
        console.log(ready ? 'QA: protection Basic vérifiée' : 'QA: poste fermé ou indisponible; attente bornée');
        lastProbe = probe;
      }
      const inventory = ready ? await callManager(manager,{operation:'list'}) : {code:'unavailable'};
      if (ready && inventory.ok) break;
      check(!state.blocked && ['unavailable','disabled','denied'].includes(inventory.code),
        'Fenêtre opérateur absente ou inattendue.');
      await new Promise(resolve => setTimeout(resolve,3500));
    }
    proof('Inventaire de la passerelle DEV accessible au Responsable du laboratoire');
    phase = 'chargement du candidat sur le shell Responsable';
    await loadManagerShell(manager, next => {phase = next;});
    const management = await openEmployeeManagement(manager, next => {phase = next;},
      {scope:JSON.stringify([LAB,state.actor.userId])});
    proof('Équipe et accès affiché et premier instantané authentifié synchronisé dans le laboratoire');
    const expected = config.fixture;
    const address = expected.service.day + ':' + expected.service.key;
    const {before,reservationIds} = await verifyManagerFixtures(manager,state,expected,next=>{phase=next;});
    proof('Restaurant A authentifié dans le laboratoire et vue Responsable des deux rangs');

    phase = 'profils et postes jetables';
    const stationA = await station(browser,credential,{width:390,height:844});
    const stationB = await station(browser,credential,{width:834,height:1112});
    prefix = 'RM355-QA-' + randomUUID().slice(0,18);
    const profiles = [];
    for (const [index,rank] of expected.ranks.entries()) {
      const name = prefix + (index ? '-B' : '-A');
      let digits = pin();
      while (profiles.some(profile => profile.digits === digits)) digits = pin();
      check(!before.profiles.some(row => row.name === name), 'Marqueur de profil déjà présent.');
      owned.profileNames.add(name);
      await mutate(manager,state,{operation:'create-profile',name,pin:digits}, async () => {
        await management.getByLabel('Nom du serveur').fill(name);
        await management.getByRole('button',{name:'Créer et définir le PIN'}).click();
        await typePin(manager,digits);
        await management.locator('input[name="name"][value="'+name+'"]').waitFor();
      });
      const created = (await readList(manager)).profiles.filter(row => row.name === name);
      check(created.length === 1 && uuid.test(created[0].id), 'Profil de recette non confirmé.');
      const {id} = created[0];
      const body = {operation:'assign-rank',id,rank:rank.id,address};
      check((await mutate(manager,state,body)).ok, 'Affectation au rang non confirmée.');
      profiles.push({id,name,digits});
    }
    for (const [index,post] of expected.posts.entries()) {
      owned.posts.set(post.id,post);
      const result = await mutate(manager,state,{operation:'rotate-post',id:post.id});
      check(result.ok && hex.test(result.pairCode), 'Rotation du poste de recette non confirmée.');
      await pair(index === 0 ? stationA : stationB,result.pairCode);
      delete result.pairCode;
    }
    await exerciseStationHandoff(stationA,stationB,profiles,expected.ranks,reservationIds,
      next=>{phase=next;},state);
    proof('Deux postes, rangs et compteurs isolés, notifications projetées, A → B après actualisation et session A refusée');
    proof('Navigation Live Floor, Coup de feu et Passage sur les deux postes');
    phase = 'Coup de feu : accompagner, installer et libérer B sur deux postes';
    await exerciseFixture(stationA,expected.ranks[1],expected.service,reservationIds,'Coup de feu',stationB);
    proof('Coup de feu : installation et libération du dossier fictif B observées sur deux postes');
    phase = 'passation vers le rang A pour vérifier Live Floor';
    await stationA.page.getByRole('button',{name:/Changer d’utilisateur/}).click();
    await open(stationA,profiles[0],profiles[0].digits);
    phase = 'Live Floor : accompagner, installer et libérer A';
    await exerciseFixture(stationA,expected.ranks[0],expected.service,reservationIds,'Live Floor');
    proof('Live Floor : installation et libération du dossier fictif A');
  } catch {
    error = true;
    console.error('Échec de la recette à l’étape « '+phase+' ». Détails sensibles masqués.');
  } finally {
    if (owned.posts.size || owned.profileNames.size) {
      try {
        await cleanupOwned(owned, () => readList(manager),
          operation => mutate(manager,state,operation,undefined,true));
        proof('Le serveur confirme la révocation des seules fixtures touchées');
      } catch {
        cleanupError = true;
        console.error('Nettoyage incomplet. Refermer la fenêtre DEV et vérifier les deux postes QA désignés et les profils '+prefix+'.');
      }
    }
    if (identityOK(state.actor) && manager) {
      state.logout = true;
      try {
        const closed = await manager.evaluate(async () => {
          const {supabase} = await import('/supabase-service-bridge.js?v=20261117-rm012-rm05c1');
          const {error} = await supabase.auth.signOut({scope:'local'});
          return !error && !(await supabase.auth.getSession()).data.session;
        });
        check(closed && state.logoutUsed, 'Déconnexion Responsable non confirmée.');
      } catch {
        cleanupError = true;
        console.error('Déconnexion du Responsable QA non confirmée.');
      }
    }
    await browser?.close().catch(()=>{});
  }
  if (error || cleanupError) process.exitCode = 1;
}

async function main() {
  const candidate = resolve(process.argv[2] ?? '');
  const names = ['RM_QA_RESTAURANT_PASSWORD','RM355_QA_FIXTURES_JSON','RM355_QA_STATION_BASIC'];
  const [password,rawFixtures,stationBasic] = names.map(name => process.env[name]);
  for (const name of names) delete process.env[name];
  await exercise(candidate,runtime(candidate,{password,rawFixtures,stationBasic}));
}

if (require.main === module) main().catch(() => {
  console.error('Préflight bloqué. Aucun accès hébergé autorisé.');
  process.exitCode = 1;
});
module.exports = {runtime, assertScope, cleanupOwned, installRoutes, stationAccess, probeStationChallenge, loadManagerShell, openEmployeeManagement, exerciseFixture, verifyManagerFixtures, exerciseStationHandoff, stationResponseNeeded};

