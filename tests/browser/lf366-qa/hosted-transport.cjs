'use strict';

const {readFileSync,realpathSync} = require('node:fs');
const {execFileSync} = require('node:child_process');
const path = require('node:path');
const G = require('./guard.cjs');
const {check} = require('./pilot-contract.cjs');
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css',
  '.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.woff2':'font/woff2'};
const managerMount = '/qa366-manager.html';
const mountScript = '/qa366-manager.mjs';
const managerModule='/ui/employee/rm-employee-manager.mjs';
const rpcPath=name=>`/rest/v1/rpc/${name}`;
const claimsPath=rpcPath('express_claims_v2');
const statePath=rpcPath('service_sync_state_v1');
const edgeUrl=`${G.BACKEND}${G.EDGE}`;
const staffPath='/rest/v1/staff_profiles';
const sessionPath='/auth/v1/token?grant_type=password';
const logoutPath='/auth/v1/logout?scope=local';
const identities={fb_admin:'qa.restaurant.a@example.com',reception:'qa.reception@example.com'};

function candidate(root,input) {
  const cwd=realpathSync(root);
  const git=(...args)=>execFileSync('git',args,{cwd}).toString().trim();
  check(git('rev-parse','HEAD')===input.productSha && !git('status','--porcelain','--untracked-files=no') &&
    git('merge-base',input.productSha,'99a195273938c55ad8d7f51d6fc76768577cea05')==='99a195273938c55ad8d7f51d6fc76768577cea05', 'checkout produit exact');
  const delta=git('diff','--name-only',G.CANDIDATE,input.productSha).split('\n').filter(Boolean);
  check(delta.every(file=>file==='app-release.json' || file==='v3-connected.html' ||
    file==='supabase/functions/rm-employee/index.ts' || file.startsWith('tests/browser/lf366-qa/') || /^docs\/audits\/LF366_/.test(file)), 'périmètre du checkout produit');
  const edgeIndex='supabase/functions/rm-employee/index.ts';
  const originalEdge=execFileSync('git',['show',`${G.CANDIDATE}:${edgeIndex}`],{cwd}).toString();
  const oldJson='${JSON.stringify(settings)}::jsonb', exactJson='${JSON.stringify(settings)}::text::jsonb';
  check(originalEdge.split(oldJson).length===2 && require('node:crypto').createHash('sha256').update(readFileSync(path.join(cwd,edgeIndex))).digest('hex')==='9dfe8ea86edc1b84543b428e5cb0b390223fdff837e7bb4889cf5c55bc660c24','correctif transport JSONB et admission PostgreSQL exact');
  const baseline=execFileSync('git',['show',`${G.CANDIDATE}:v3-connected.html`],{cwd}).toString();
  const meta=/<meta name="restomanager-version" content="[^"]+">/g;
  const file=rel=>readFileSync(path.join(cwd,rel));
  check(baseline.replace(meta,'')===file('v3-connected.html').toString().replace(meta,''),'métadonnée HTML seule');
  const api=file('restomanager-env.js').toString().match(/\{name:'DEV',url:'(https:\/\/[^']+)',publishableKey:'([^']+)'\}/);
  check(api?.[1]===G.BACKEND && api[2].length>20,'projet DEV épinglé');
  const tracked=new Set(git('ls-files','-z').split('\0').filter(Boolean));
  const stationAssets=new Set([...require(path.join(cwd,'scripts/build-rm366-station.cjs')).ASSETS]);
  const managerAssets=new Set([
    'ui/tokens.css','ui/employee/rm-employee-ui.css','ui/employee/rm-employee-manager.css',
    'ui/employee/rm-employee-manager.mjs','ui/employee/rm-employee-api.mjs','ui/employee/rm-employee-session.mjs',
    'ui/employee/rm-employee-ui.mjs','ui/employee/rm-employee-work-policy.mjs','vendor/qrcode-generator-1.4.4.js'
  ]);
  const staticFile=(pathname,station)=>{
    const rel=pathname.slice(1),allow=station?stationAssets:managerAssets;
    check(allow.has(rel) && tracked.has(rel),'actif navigateur exact');
    return {status:200,contentType:mime[path.extname(rel)],body:file(rel)};
  };
  async function verifyPublicAssets() {
    const moduleReferences=file('sw.js').toString().match(/"([\w./-]+\?v=[\w.-]*lf366-policy1)"/g)??[];
    check(moduleReferences.length===17,'versions PWA exactes');
    const references=moduleReferences.map(item=>item.slice(1,-1));
    const matchBytes=async(origin,relative,versions)=>{
      const response=await fetch(`${origin}/${relative}`,{redirect:'error',cache:'no-store',
        signal:AbortSignal.timeout(8000)});
      check(response.ok,'actif hébergé disponible');
      const contents=Buffer.from(await response.arrayBuffer());
      check(versions.some(value=>value.equals(contents)),'actif hébergé identique au candidat');
    };
    for(const origin of G.MANAGERS) {
      const names=['v3-connected.html','app-release.json','sw.js',...references];
      // Limit the number of in-flight asset reads while preserving exact paths.
      for(let start=0;start<names.length;start+=5)await Promise.all(names.slice(start,start+5).map(
        name=>matchBytes(origin,name,[file(name.split('?')[0])])
      ));
    }
    const entry=file('employee-station.html');
    const originMeta='<meta name="rm-manager-origin" content="https://restomanager-v3-supabase-integration.onrender.com">';
    check(entry.toString().split(originMeta).length===2,'métadonnée du poste attendue');
    const stationEntries=[entry,...[...G.MANAGERS].map(origin=>Buffer.from(entry.toString().replace(originMeta,
      `<meta name="rm-manager-origin" content="${origin}">\n  <meta name="rm-station-origin" content="${G.STATION}">`)))];
    await matchBytes(G.STATION,'employee-station.html',stationEntries);
    const stationRefs=references.filter(ref=>stationAssets.has(ref.split('?')[0]));
    for(let start=0;start<stationRefs.length;start+=5)await Promise.all(stationRefs.slice(start,start+5).map(
      name=>matchBytes(G.STATION,name,[file(name.split('?')[0])])
    ));
  }
  return {cwd,staticFile,verifyPublicAssets,apikey:api[2]};
}

// Adaptation de qa405-hosted.cjs à 0e89d96 : contrôle Auth puis staff sous le
// même bearer, injection contrôlée, assets locaux, refus de toute redirection,
// révision observée et une seule sonde legacy, sur réservation assignée.
function createTransport({source,input,scope,onBlocked,onObserve,fetcher=fetch}) {
  const actors=[];
  const observations=new WeakMap();
  const stationPrior=new WeakMap();
  async function request(endpoint,{method='POST',origin,authorization,body}={}) {
    check(endpoint.startsWith('/') && !endpoint.startsWith('//'),'route client exacte');
    const r=await fetcher(`${G.BACKEND}${endpoint}`,{method,headers:{apikey:source.apikey,
      ...(authorization?{Authorization:authorization}:{}),...(origin?{Origin:origin,'x-region':'us-east-1'}:{}),
      ...(body===undefined?{}:{'Content-Type':'application/json'})},
      ...(body===undefined?{}:{body:JSON.stringify(body)}),redirect:'error',signal:AbortSignal.timeout(6000)});
    return {ok:r.ok,status:r.status,value:await r.json().catch(()=>null)};
  }
  async function signIn(role,password,origin) {
    check(G.MANAGERS.has(origin) && Object.hasOwn(identities,role) && typeof password==='string' && password.length>0,'identité QA requise');
    const login=await request(sessionPath,{body:{email:identities[role],password}});
    check(login.ok && G.UUID.test(login.value?.user?.id) && typeof login.value?.access_token==='string','session Auth vérifiée');
    const uid=login.value.user.id,authorization=`Bearer ${login.value.access_token}`;
    const body=await request(`${staffPath}?select=user_id,restaurant_id,role,active&user_id=eq.${uid}&restaurant_id=eq.${G.TENANT}`,
      {method:'GET',authorization});
    const actor={scope:scope.prefix,origin,uid,authorization,role};
    check(body.ok && G.actorAllowed(scope,actor,login.value.user,body.value),'rôle et tenant fictifs vérifiés');
    actor.verified=true;
    actors.push(actor);
    return actor;
  }
  function manager(actor) {
    check(actors.includes(actor)&&actor.verified&&actor.role==='fb_admin','bearer Restaurant exact');
    return {authorization:actor.authorization,origin:actor.origin};
  }
  async function edge(principal,body,authorization=principal.authorization,origin=principal.origin) {
    const post=principal.post,generation=scope.generation;
    check(G.requestAllowed({url:edgeUrl,method:'POST',origin,authorization,body},scope,principal),'garde Edge et étape');
    const res=await request(G.EDGE,{authorization,origin,body});
    if (body.operation==='snapshot' && post) {
      if (generation!==scope.generation || !post.tokens.has(body.session)) return {status:409,value:{ok:false,code:'unavailable'}};
      check(res.ok && G.observeSnapshot(scope,post,body.session,generation,res.value),'instantané borné');
      observations.set(post,{generation,value:res.value});
    }
    if (!res.ok || res.value?.ok!==true) {
      if (body.operation==='work-policy-read' && principal.role==='reception') return res;
      if (body.operation==='action') return res;
      throw Error('opération Edge refusée');
    }
    if (body.operation==='list') check(G.observeManagerList(scope,res.value),'inventaire manager borné');
    if (body.operation==='profiles') check(Array.isArray(res.value.profiles) &&
      res.value.profiles.every(row=>scope.profileIds.has(row.id)), 'profils proposés bornés');
    if (body.operation==='enroll') {
      const record=scope.posts.get(body.name);
      check(G.HEX.test(res.value.pairCode)&&res.value.postOrigin==='native'&&res.value.station===`${G.STATION}/employee-station.html`, 'code natif exact');
      record.code=res.value.pairCode;
    }
    if (body.operation==='pair') {
      check(G.HEX.test(res.value.credential),'justificatif natif exact');
      post.credential=res.value.credential;
      delete post.code;
    }
    if (body.operation==='open') {
      const token=res.value.session?.token;
      check(G.HEX.test(token) && post.tokens.size===0,'session PIN distincte');
      post.tokens.add(token);
      post.employeeByToken=new Map([[token,body.employee]]);
    }
    if (body.operation==='close') {
      stationPrior.set(post,body.session);
      post.tokens.clear();
      post.employeeByToken.clear();
      post.snapshots.clear();
      observations.delete(post);
    }
    if (body.operation==='assign-rank'||body.operation.startsWith('work-policy-')&&body.operation!=='work-policy-read') G.invalidate(scope);
    onObserve(body,res.value,principal);
    return res;
  }
  async function verifyClosed(principal) {
    const {post}=principal,session=stationPrior.get(post);
    check(principal.scope===scope.prefix && G.HEX.test(post.credential) && G.HEX.test(session) && post.tokens.size===0,'ancienne session du poste exact');
    const res=await request(G.EDGE,{origin:G.STATION,body:{operation:'snapshot',post:post.credential,session}});
    check(res.status===403&&res.value?.ok!==true,'ancien jeton refusé');
    stationPrior.delete(post);
  }
  async function claims(actor) {
    const opts=manager(actor),generation=scope.generation;
    const state=await request(statePath,{...opts,body:{}});
    check(state.ok&&G.observeManagerRevision(scope,actor,generation,state.value),'marqueur #405 et révision exacts');
    const body={p_revision:state.value.revision};
    check(G.requestAllowed({url:G.BACKEND+claimsPath,method:'POST',...opts,body},scope,actor),'lecture de révision observée');
    const result=await request(claimsPath,{...opts,body});
    check(result.ok&&result.value?.revision===body.p_revision&&Array.isArray(result.value.claims)&&
      result.value.claims.every(row=>scope.reservations.has(row.reservation_id)&&row.own===false),'projection des prises du laboratoire');
    return result.value;
  }
  async function rows(actor) {
    const ids=[...scope.reservations].join(',');
    const {ok,value}=await request(`/rest/v1/reservations?select=id,restaurant_id,guest_name,status,edit_version,starts_at,ends_at,party_size,hotel_room,walkin_type&restaurant_id=eq.${G.TENANT}&id=in.(${ids})`,
      {method:'GET',...manager(actor)});
    check(ok&&Array.isArray(value)&&value.length===3&&new Set(value.map(row=>row.id)).size===3&&
      value.every(row=>row.restaurant_id===G.TENANT&&scope.fixtureNames.get(row.id)===row.guest_name&&G.UUID.test(row.edit_version)&&
        row.party_size===2&&row.hotel_room===null&&row.walkin_type===null&&Date.parse(row.starts_at)>=Date.parse(input.start)&&
        Date.parse(row.starts_at)<Date.parse(input.end)&&Date.parse(row.ends_at)-Date.parse(row.starts_at)===90*60_000),'dossiers et versions exacts');
    return value;
  }
  async function legacyNegative(actor,row,projection,table,assignedTables) {
    check(row.id===input.reservations.RA&&row.status==='confirmed'&&G.UUID.test(row.edit_version)&&row.restaurant_id===G.TENANT&&
      table===input.tables.TA&&assignedTables?.length===1&&assignedTables[0]===table&&projection.revision===scope.managerRevisions.get(actor.uid)&&
      projection.claims.some(x=>x.reservation_id===row.id&&x.own===false),'sonde legacy du dossier assigné exact');
    const body={p_revision:projection.revision,p_reservation_id:row.id,p_expected_status:row.status,p_version:row.edit_version,p_tables:[table],p_changes:[]};
    const result=await request(rpcPath('express_seat_v2'),{...manager(actor),body});
    check(!result.ok&&String(result.value?.details??'').includes('CLAIMED_ELSEWHERE'),'refus legacy exact');
  }
  async function guardedContext(browser,{origin,actor,post,width=1200,height=900}) {
    const context=await browser.newContext({viewport:{width,height},isMobile:width<700,hasTouch:width<1100,timezoneId:'Europe/Paris',serviceWorkers:'block'});
    const principal=post?{scope:scope.prefix,origin:G.STATION,post}:actor;
    await context.routeWebSocket('**/*',ws=>{onBlocked('websocket');return ws.close();});
    await context.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url()),method=req.method();
      try {
        if(url.origin===origin&&method==='GET') {
          if(url.pathname==='/favicon.ico')return route.fulfill({status:204});
          if(actor && url.pathname===managerMount&&!url.search) return route.fulfill({status:200,contentType:'text/html',
            body:`<!doctype html><html lang="fr"><head><meta charset="utf-8"></head><body><main id="qa366-root"></main><script type="module" src="${mountScript}"></script></body></html>`});
          if(actor && url.pathname===mountScript&&!url.search) return route.fulfill({status:200,contentType:'text/javascript',
            body:`import {mountEmployeeManagement} from ${JSON.stringify(managerModule)}; window.mountQA366 = session => mountEmployeeManagement(document.querySelector('#qa366-root'),{auth:{getSession:async()=>({data:{session}})}},session.user.id);`});
          const asset=source.staticFile(url.pathname,Boolean(post));
          return route.fulfill(asset);
        }
        const headers=await req.allHeaders();
        const from=headers.origin;
        if(req.url()===edgeUrl && from===origin && method==='OPTIONS') {
          return route.fulfill({status:204,headers:{'access-control-allow-origin':origin,'access-control-allow-methods':'POST',
            'access-control-allow-headers':'authorization,content-type,x-region'}});
        }
        if(req.url()===edgeUrl && from===origin && method==='POST') {
          const body=req.postDataJSON();
          const result=await edge(principal,body,headers.authorization??null,origin);
          return route.fulfill({status:result.status,headers:{'access-control-allow-origin':origin,'content-type':'application/json','cache-control':'no-store'},body:JSON.stringify(result.value)});
        }
      } catch {
        onBlocked('browser-contract');return route.abort();
      }
      onBlocked('browser-route');return route.abort();
    });
    const page=await context.newPage();
    page.setDefaultTimeout(12000);
    if(actor) {
      await page.goto(`${origin}${managerMount}`);
      await page.waitForFunction(()=>typeof window.mountQA366==='function');
      await page.evaluate(session=>window.mountQA366(session),{user:{id:actor.uid},access_token:actor.authorization.slice('Bearer '.length)});
      await page.locator('#manageEmployees > summary').click();
      await page.locator('#rmtmEnroll').waitFor();
    } else await page.goto(`${origin}/employee-station.html`);
    return {context,page,principal,post};
  }
  async function signOut() {
    let ok=true;
    for(const actor of actors) {
      try { const res=await request(logoutPath,{authorization:actor.authorization,body:{}});ok=res.ok&&ok; }
      catch { ok=false; }
      delete actor.authorization;
    }
    return ok;
  }
  return {signIn,edge,verifyClosed,rows,claims,legacyNegative,guardedContext,signOut,
    observed:post=>observations.get(post)?.generation===scope.generation?observations.get(post).value:null};
}

module.exports={candidate,createTransport};
