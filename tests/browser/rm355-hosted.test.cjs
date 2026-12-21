'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {randomUUID} = require('node:crypto');
const {MANAGER,STATION,DEV,EMAIL,EDGE,LAB,SHELL,decide,fixtures,identityOK,pinnedAssets,files} =
  require('./rm355-hosted-policy.cjs');
const {runtime,assertScope} = require('./rm355-hosted.cjs');

const actor = {email:EMAIL,userId:randomUUID(),role:'fb_admin',active:true,restaurant:LAB};
const rank = id => {
  const reservation = randomUUID();
  return {id,reservations:[reservation],seated:0,reservationsWithNotifications:[reservation]};
};
const valid = {restaurant:LAB,service:{day:'2040-01-01',key:'dinner'},
  ranks:[rank('rang-a'),rank('rang-b')],posts:[1,2].map(i=>({id:randomUUID(),name:'RM355-QA-Poste-'+i}))};
function get(url) {return {url,method:'GET'};}
function post(body,url = DEV+EDGE) {return {url,method:'POST',body};}

test('the bundle reads static blobs from the pinned commit and denies alternate revisions',()=>{
  assert.throws(()=>pinnedAssets('/'));
  if (process.env.RM355_CANDIDATE) {
    const assets = pinnedAssets(process.env.RM355_CANDIDATE);
    assert.deepEqual([...assets.keys()],files);
    assert.ok(assets.get('/ui/employee/rm-employee-manager.mjs').includes(Buffer.from('Équipe et accès')));
    assert.ok(assets.get(SHELL).includes(Buffer.from(DEV)));
  }
});
test('auth and mutations fail closed unless the strict Restaurant A identity and one body match',()=>{
  assert.ok(identityOK(actor));
  const body = {operation:'revoke-post',id:valid.posts[0].id};
  const state = {actor,armed:{body,used:false}};
  assert.equal(decide(post(body),MANAGER,state),'once');
  for (const wrong of [{...actor,restaurant:randomUUID()},{...actor,email:'other.invalid'},
    {...actor,role:'reception'},{...actor,active:false},null]) {
    assert.equal(decide(post(body),MANAGER,{...state,actor:wrong}),'deny');
    assert.equal(decide(post({operation:'list'}),MANAGER,{actor:wrong}),'deny');
  }
  assert.equal(decide(post({...body,id:randomUUID()}),MANAGER,state),'deny');
  assert.equal(decide(post({...body,extra:true}),MANAGER,state),'deny');
  assert.equal(decide(post(body),MANAGER,{actor,armed:{body,used:true}}),'deny');
  assert.equal(decide({...post(body),redirect:true},MANAGER,state),'deny');
  assert.equal(decide({...post(body),origin:STATION},MANAGER,state),'deny');
  assert.equal(decide(post(body,'https://other.invalid'+EDGE),MANAGER,state),'deny');
  assert.equal(decide(post({},DEV+'/rest/v1/rpc/other'),MANAGER,{actor}),'deny');
  assert.equal(decide(get(DEV+'/rest/v1/reservations?select=*'),MANAGER,{}),'deny');
  assert.equal(decide(get(DEV+'/rest/v1/reservations?select=*'),MANAGER,{actor}),'pass');
});
test('the station may pair, open and read its own session but cannot write business data',()=>{
  const credential = 'a'.repeat(64), token = 'b'.repeat(64), code = 'c'.repeat(64);
  const state = {post:credential,pairCode:code,tokens:new Set([token])};
  assert.equal(decide(post({operation:'pair',code}),STATION,state),'pass');
  assert.equal(decide(post({operation:'pair',code:credential}),STATION,state),'deny');
  assert.equal(decide(post({operation:'snapshot',post:credential,session:token}),STATION,state),'pass');
  assert.equal(decide(post({operation:'snapshot',post:code,session:token}),STATION,state),'deny');
  assert.equal(decide(post({operation:'snapshot',post:credential,session:code}),STATION,state),'deny');
  assert.equal(decide(post({operation:'action',post:credential,session:token}),STATION,state),'deny');
  assert.equal(decide(get(MANAGER+SHELL),STATION,state),'deny');
});
test('the override is limited to listed GET assets on Responsable and blocks workers',()=>{
  assert.equal(decide(get(MANAGER+SHELL),MANAGER),'asset');
  assert.equal(decide(get(MANAGER+'/ui/employee/rm-employee-manager.mjs?v=emp2'),MANAGER),'asset');
  assert.equal(decide(post({},MANAGER+SHELL),MANAGER),'deny');
  assert.equal(decide(get(MANAGER+'/login.html'),MANAGER),'pass');
  assert.equal(decide(get(STATION+'/employee-station.html'),STATION),'pass');
  assert.equal(decide(get(MANAGER+'/sw.js'),MANAGER),'deny');
});
test('the fixture contract rejects unknown lab, missing alerts, duplicates and non-QA posts',()=>{
  assert.deepEqual(fixtures(JSON.stringify(valid)),valid);
  for (const changed of [{...valid,restaurant:randomUUID()},{...valid,posts:[valid.posts[0],valid.posts[0]]},
    {...valid,ranks:[valid.ranks[0],valid.ranks[0]]},
    {...valid,ranks:[{...valid.ranks[0],reservationsWithNotifications:[]},valid.ranks[1]]}]) {
    assert.throws(()=>fixtures(JSON.stringify(changed)));
  }
});
test('a scope proof needs positive expected notifications, cards and exact counters',()=>{
  const [r] = valid.ranks;
  const [id] = r.reservations;
  const value = {rights:{rank:{id:r.id}},counts:{waiting:1,seated:0},
    reservations:[{id}],notifications:[{reservationId:id}]};
  assert.doesNotThrow(()=>assertScope({status:200,value},r,[id]));
  for (const changed of [{...value,counts:{waiting:2,seated:0}},
    {...value,notifications:[]},{...value,reservations:[{id:randomUUID()}]}])
    assert.throws(()=>assertScope({status:200,value:changed},r,[id]));
});
test('review workflow preserves protected activation, secrets scope and workflow permissions',()=>{
  const workflow = readFileSync(new URL('../../.github/workflows/rm355-hosted-employees.yml',
    'file://' + __filename),'utf8');
  const [preflight,hosted] = workflow.split('  hosted:\n');
  assert.match(preflight,/branches: \[alfred\/rm-release-04-hosted-dev\]/);
  assert.match(preflight,/github\.event_name == 'push'/);
  assert.match(preflight,/permissions:\s+contents: read/);
  assert.doesNotMatch(preflight,/secrets\.|environment:|workflow_dispatch|pull_request/);
  assert.match(hosted,/needs: preflight/);
  assert.match(hosted,/environment: rm-qa-render-dev/);
  assert.match(hosted,/secrets\.RM_QA_RESTAURANT_PASSWORD/);
  assert.doesNotMatch(workflow,/upload-artifact|storageState|pull_request_target|write-all|contents: write/);
  assert.throws(()=>runtime('.',{}),/réservée/);
});

test('cleanup recovers a lost reply and never revokes unknown or renamed fixtures',async()=>{
  const {cleanupOwned} = require('./rm355-hosted.cjs');
  const [post] = valid.posts;
  const ownedProfile = {id:randomUUID(),name:'exact-owned'};
  const foreignProfile = {id:randomUUID(),name:'unrelated'};
  const owned = {posts:new Map([[post.id,post]]),profileNames:new Set([ownedProfile.name])};
  let inventory = {posts:[{...post,name:'renamed'}],profiles:[ownedProfile,foreignProfile]};
  const operations = [];
  const read = async () => inventory;
  const revoke = async operation => {
    operations.push(operation);
    inventory = {...inventory,profiles:[foreignProfile]};
    throw Error('reply lost');
  };
  await assert.rejects(cleanupOwned(owned,read,revoke),/ambiguës/);
  assert.deepEqual(operations,[{operation:'revoke-profile',id:ownedProfile.id}]);
  inventory = {posts:[],profiles:[ownedProfile,foreignProfile]};
  await assert.doesNotReject(cleanupOwned(owned,read,revoke));
  assert.deepEqual(inventory.profiles,[foreignProfile]);
});

test('Chromium serves the pinned override on the exact origin and stops foreign traffic', {
  skip:!process.env.RM355_OFFLINE_CHROMIUM,
}, async () => {
  const {installRoutes} = require('./rm355-hosted.cjs');
  const {createRequire} = require('node:module');
  const {resolve} = require('node:path');
  const candidate = resolve(process.env.RM355_CANDIDATE);
  const {chromium} = createRequire(candidate+'/package.json')('playwright');
  const browser = await chromium.launch({executablePath:process.env.RM355_OFFLINE_CHROMIUM,
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  try {
    const ctx = await browser.newContext({serviceWorkers:'block'});
    const assets = pinnedAssets(candidate);
    await installRoutes(ctx,MANAGER,{},assets,{
      'content-security-policy':"default-src 'none'; connect-src https://denied.invalid",
    });
    const page = await ctx.newPage();
    const response = await page.goto(MANAGER+SHELL,{waitUntil:'domcontentloaded',timeout:8500});
    assert.equal(page.url(),MANAGER+SHELL);
    assert.equal(response.status(),200);
    assert.equal(response.headers()['cache-control'],'no-store');
    assert.deepEqual(await response.body(),assets.get(SHELL));
    assert.equal(await page.evaluate(()=>fetch('https://denied.invalid/').then(()=>false,()=>true)),true);
  } finally {await browser.close();}
});

test('station access requires an existing Basic QA credential without generating one',()=>{
  const {stationAccess} = require('./rm355-hosted.cjs');
  const mock = 'a'.repeat(64);
  assert.deepEqual(stationAccess('qa:'+mock),{username:'qa',password:mock});
  for (const invalid of [undefined,'','other:'+mock,'qa:'+mock+'\n','qa:invalid'])
    assert.throws(()=>stationAccess(invalid),/existant manquant ou invalide/);
});

test('cold Render station can time out before proving Basic, and always fails closed',async()=>{
  const {probeStationChallenge}=require('./rm355-hosted.cjs');
  const response=(status,scheme='')=>new Response(null,{status,headers: scheme ? {'WWW-Authenticate':scheme} : {}});
  for (const status of [502,503,504]) {
    assert.equal(await probeStationChallenge(async()=>response(status)),'waiting');
  }
  for(const name of ['TimeoutError','AbortError']) {
    assert.equal(await probeStationChallenge(async()=>{throw new DOMException('mock',name)}),'waiting');
  }
  assert.equal(await probeStationChallenge(async()=>response(401,'Basic realm="QA"')),'protected');
  for(const [status,scheme] of [[200,''],[302,''],[403,''],[404,''],[401,'Bearer realm="QA"']]) {
    await assert.rejects(()=>probeStationChallenge(async()=>response(status,scheme)));
  }
  await assert.rejects(()=>probeStationChallenge(async()=>{throw new TypeError('mock redirect')}));
});

test('Gestion opens the authorized establishment panel using the current navigation contract',async()=>{
  const {openEmployeeManagement}=require('./rm355-hosted.cjs');
  for(const expanded of ['true','false']) {
    const calls=[];
    const toggle={getAttribute:async name=>{assert.equal(name,'aria-expanded');return expanded;},click:async()=>calls.push('toggle')};
    const management={locator:selector=>{assert.equal(selector,'summary');return {click:async()=>calls.push('employees')};}};
    const page={waitForFunction:async()=>calls.push('ready'),locator:selector=>{
      if(selector==='.sidebar a[href="#administration"]')return {click:async()=>calls.push('management')};
      if(selector==='#manageEstablishmentToggle')return toggle;
      if(selector==='#manageEstablishmentPanel > #manageEmployees')return management;
      throw new Error('Legacy or overly broad selector');
    }};
    assert.strictEqual(await openEmployeeManagement(page,()=>{},{scope:'synthetic-scope'}),management);
    assert.deepEqual(calls,['management',...(expanded==='true'?[]:['toggle']),'employees','ready']);
  }
});

test('one armed employee action requires the exact owned reservation, version, session, and post',()=>{
  const credential='d'.repeat(64), token='e'.repeat(64);
  const reservation=valid.ranks[0].reservations[0], version=randomUUID();
  const body={operation:'action',post:credential,session:token,action:'install',reservation,version};
  const state={post:credential,token,tokens:new Set([token]),actionReservation:reservation,armed:{body,used:false}};
  assert.equal(decide({...post(body),origin:STATION},STATION,state),'once');
  for(const changed of [{...body,reservation:valid.ranks[1].reservations[0]},
    {...body,version:randomUUID()},{...body,action:'release'},{...body,session:'f'.repeat(64)},
    {...body,post:'a'.repeat(64)},{...body,extra:true}]) {
    assert.equal(decide(post(changed),STATION,state),'deny');
  }
  assert.equal(decide(post(body),STATION,{...state,armed:null}),'deny');
  assert.equal(decide(post(body),STATION,{...state,actionReservation:valid.ranks[1].reservations[0]}),'deny');
  assert.equal(decide(post(body),STATION,{...state,token:'a'.repeat(64)}),'deny');
  assert.equal(decide(post(body),STATION,{...state,armed:{body,used:true}}),'deny');
  assert.equal(decide({...post(body),origin:MANAGER},STATION,state),'deny');
});

test('blocked diagnostics only emit fixed categories and preserve the first denial',()=>{
  const {recordBlocked} = require('./rm355-hosted-policy.cjs');
  const cases = [
    ['/rest/v1/rpc/rm012_services_v1?private=marker', {}, 'RM012 · lecture des services à régulariser'],
    ['/rest/v1/rpc/rm015_staff_v1', {p_action:'state',p_payload:{private:'marker'}}, 'RM015 · état des réservations en ligne'],
    ['/rest/v1/rpc/rm015_staff_v1', {p_action:'unknown-marker'}, 'RM015 · autre opération du portail'],
    ['/auth/v1/token?grant_type=refresh_token&private=marker', {private:'marker'}, 'Auth · renouvellement de session'],
    ['/rest/v1/rpc/unknown-marker', {}, 'RPC DEV non identifié'],
  ];
  for(const [path,body,kind] of cases){
    const state = {};
    recordBlocked(state,new URL(DEV+path),'POST',body);
    recordBlocked(state,new URL(DEV+'/auth/v1/logout'),'POST',{});
    assert.deepEqual(state,{blocked:true,blockedKind:kind});
  }
});

test('the two explicit background reads remain denied, and only exact requests are nonfatal',()=>{
  const {excludedManagerBackground} = require('./rm355-hosted-policy.cjs');
  const body = {p_action:'state',p_payload:{}};
  const request = {url:DEV+'/rest/v1/rpc/rm015_staff_v1',method:'POST',origin:MANAGER,body};
  const state = {actor};
  assert.equal(decide(request,MANAGER,state),'deny');
  assert.match(excludedManagerBackground(request,MANAGER,state),/^RM015/);
  const closeout = {...request,url:DEV+'/rest/v1/rpc/rm012_services_v1',
    body:{p_date:null,p_before:null,p_limit:30}};
  assert.equal(decide(closeout,MANAGER,state),'deny');
  assert.match(excludedManagerBackground(closeout,MANAGER,state),/^RM012/);
  for (const invalid of [{...request,origin:STATION},{...request,redirect:true},
    {...request,url:request.url+'?x=1'},{...request,body:{...body,p_action:'configure'}},
    {...request,body:{...body,p_payload:{another:true}}},{...request,body:{...body,p_payload:[]}},
    {...closeout,body:{...closeout.body,p_date:'2040-01-01'}}]) {
    assert.equal(decide(invalid,MANAGER,state),'deny');
    assert.equal(excludedManagerBackground(invalid,MANAGER,state),null);
  }
  assert.equal(excludedManagerBackground(request,MANAGER,{}),null);
  assert.equal(excludedManagerBackground(request,STATION,state),null);
});

test('the real route interceptor aborts acknowledged background requests and still flags variants',async()=>{
  const {installRoutes} = require('./rm355-hosted.cjs');
  let intercept;
  const state = {actor,excludedBackground:new Set(['RM015 · réservations en ligne'])};
  const context = {route:async (_pattern,callback)=>{intercept=callback;},routeWebSocket:async()=>{}};
  await installRoutes(context,MANAGER,state);
  let aborted=0, forwarded=0;
  async function send(body) {
    await intercept({
      request:()=>({
        url:()=>DEV+'/rest/v1/rpc/rm015_staff_v1',method:()=>'POST',
        redirectedFrom:()=>null,postDataJSON:()=>body,allHeaders:async()=>({origin:MANAGER}),
      }),
      continue:async()=>{forwarded++;},
      abort:async()=>{aborted++;},
    });
  }
  await send({p_action:'state',p_payload:{}});
  assert.equal(state.blocked,undefined);
  await send({p_action:'configure',p_payload:{}});
  assert.equal(state.blocked,true);
  assert.deepEqual([aborted,forwarded],[2,0]);
});

test('reading the station roster never waits for the PIN response it enables',async()=>{
  const {installRoutes} = require('./rm355-hosted.cjs');
  let intercept;
  const post='a'.repeat(64);
  const known='b'.repeat(64);
  const next='c'.repeat(64);
  const state={post,open:{employee:randomUUID()},tokens:new Set([known])};
  let publishToken;
  state.pendingResponse=new Promise(resolve=>{
    publishToken=()=>{state.tokens.add(next);resolve();};
  });
  const context={route:async (_pattern,callback)=>{intercept=callback;},routeWebSocket:async()=>{}};
  await installRoutes(context,STATION,state);
  const observed=[];
  const request = body => intercept({
    request:()=>({
      url:()=>DEV+EDGE,method:()=>'POST',redirectedFrom:()=>null,
      postDataJSON:()=>({post,...body}),allHeaders:async()=>({origin:STATION}),
    }),
    continue:async()=>{observed.push(body.operation);},
    abort:async()=>assert.fail('expected request was blocked'),
  });
  const roster=request({operation:'profiles'});
  const oldSnapshot=request({operation:'snapshot',session:known});
  const newSnapshot=request({operation:'snapshot',session:next});
  try {
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(observed.sort(),['profiles','snapshot']);
  } finally {publishToken();}
  await Promise.all([roster,oldSnapshot,newSnapshot]);
  assert.equal(observed.length,3);
});

test('regional routing applies only to allowed Edge POSTs and preserves Origin',async()=>{
  const {installRoutes} = require('./rm355-hosted.cjs');
  let intercept;
  const state={actor};
  const context={route:async (_pattern,callback)=>{intercept=callback;},routeWebSocket:async()=>{}};
  await installRoutes(context,MANAGER,state);
  const original={origin:MANAGER,'content-type':'application/json'};
  const observed=[];
  async function send(url,method,body) {
    await intercept({
      request:()=>({
        url:()=>url,method:()=>method,redirectedFrom:()=>null,
        postDataJSON:()=>body,allHeaders:async()=>original,
      }),
      continue:async options=>{observed.push(options);},
      abort:async()=>{observed.push('blocked');},
    });
  }
  await send(DEV+EDGE,'POST',{operation:'list'});
  await send(DEV+EDGE,'OPTIONS');
  await send(DEV+'/rest/v1/rpc/service_sync_state_v1','POST',{});
  await send(DEV+EDGE,'POST',{operation:'enroll',name:'synthetic'});
  assert.deepEqual(observed,[{headers:{...original,'x-region':'us-east-1'}},undefined,undefined,'blocked']);
});
