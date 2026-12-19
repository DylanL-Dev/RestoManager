'use strict';

const assert = require('node:assert/strict');
const {randomBytes} = require('node:crypto');
const test = require('node:test');
const gateway = import('../supabase/functions/_shared/rm-employee-gateway.mjs');

test('employés : la configuration exige un projet DEV et deux origines HTTPS précises',async()=>{
  const {employeeConfig} = await gateway;
  const project = 'dev-employee-fixture';
  const config = {
    RM_EMPLOYEE_GATEWAY:'protected-dev',
    SUPABASE_URL:`https://${project}.supabase.co`,
    RM_EMPLOYEE_MANAGER_ORIGIN:'https://restomanager-v3-supabase-integration.onrender.com',
    RM_EMPLOYEE_STATION_ORIGIN:'https://employee-station.example.test',
    RM_EMPLOYEE_PIN_PEPPER:randomBytes(32).toString('hex')
  };
  const make = changes=>employeeConfig(name=>({...config,...changes})[name],project);
  assert.ok(make({}));
  for (const changes of [
    {RM_EMPLOYEE_GATEWAY:undefined},
    {SUPABASE_URL:'https://different-project.supabase.co'},
    {RM_EMPLOYEE_MANAGER_ORIGIN:'https://unrelated.onrender.com'},
    {RM_EMPLOYEE_STATION_ORIGIN:config.RM_EMPLOYEE_MANAGER_ORIGIN},
    {RM_EMPLOYEE_STATION_ORIGIN:'https://example.github.io'},
    {RM_EMPLOYEE_STATION_ORIGIN:'http://employee-station.example.test'},
    {RM_EMPLOYEE_STATION_ORIGIN:config.RM_EMPLOYEE_STATION_ORIGIN+'/any-path'},
    {RM_EMPLOYEE_PIN_PEPPER:undefined}
  ]) assert.equal(make(changes),null);
});

test('employés : un gateway fermé ne transmet aucune requête au stockage',async()=>{
  const {employeeHandler} = await gateway;
  let calls = 0;
  const handler = employeeHandler({config:null,managerId:()=>{calls++;},database:{profiles:()=>{calls++;}}});
  const result = await handler(new Request('https://employee.example.test/functions/v1/rm-employee',{
    method:'POST',headers:{Origin:'https://employee.example.test','Content-Type':'application/json'},
    body:JSON.stringify({operation:'profiles',post:randomBytes(32).toString('hex')})
  }));
  assert.equal(result.status,404);
  assert.deepEqual(await result.json(),{ok:false,code:'denied'});
  assert.equal(result.headers.get('Cache-Control'),'no-store');
  assert.equal(calls,0);
});

test('employés : le navigateur DEV peut choisir la région sans élargir les origines ou les droits',async()=>{
  const {employeeHandler} = await gateway;
  const managerOrigin = 'https://restomanager-v3-supabase-integration.onrender.com';
  const stationOrigin = 'https://employee-station.example.test';
  const endpoint = 'https://employee.example.test/functions/v1/rm-employee';
  let calls = 0;
  const handler = employeeHandler({
    config:{managerOrigin,stationOrigin},
    managerId:()=>{calls++;},
    database:{manage:()=>{calls++;}},
  });
  for (const origin of [managerOrigin,stationOrigin]) {
    const preflight = await handler(new Request(endpoint,{method:'OPTIONS',headers:{
      Origin:origin,'Access-Control-Request-Method':'POST',
      'Access-Control-Request-Headers':'authorization,content-type,x-region',
    }}));
    assert.equal(preflight.status,204);
    assert.equal(preflight.headers.get('Access-Control-Allow-Origin'),origin);
    assert.deepEqual(preflight.headers.get('Access-Control-Allow-Headers').toLowerCase().split(/, */),
      ['authorization','content-type','x-region']);
  }
  const rejected = await handler(new Request(endpoint,{method:'OPTIONS',headers:{Origin:'https://other.example.test'}}));
  assert.equal(rejected.status,404);
  assert.equal(rejected.headers.get('Access-Control-Allow-Origin'),null);
  const unauthenticated = await handler(new Request(endpoint,{method:'POST',headers:{
    Origin:managerOrigin,'Content-Type':'application/json','x-region':'us-east-1',
  },body:JSON.stringify({operation:'list'})}));
  assert.equal(unauthenticated.status,403);
  assert.equal(calls,0);
});

test('employés : le transport hébergé épingle la région et conserve la route locale',async t=>{
  const {employeeRequest}=await import('../ui/employee/rm-employee-api.mjs');
  const sent=[];
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    sent.push({url,options});
    return Response.json({ok:true});
  });
  const testToken=randomBytes(16).toString('hex');
  assert.equal((await employeeRequest(new URL('https://restomanager-v3-supabase-integration.onrender.com'),
    async()=>testToken)('list')).ok,true);
  assert.equal(sent[0].url,'https://lykoybacslvmhtzftqsf.supabase.co/functions/v1/rm-employee');
  assert.deepEqual(sent[0].options.headers,{'Content-Type':'application/json',Authorization:'Bearer '+testToken,'x-region':'us-east-1'});
  assert.equal(sent[0].options.redirect,'error');
  assert.equal(sent[0].options.credentials,'omit');
  assert.equal((await employeeRequest(new URL('http://127.0.0.1:8089'))('list')).ok,true);
  assert.equal(sent[1].url,'http://127.0.0.1:8089/functions/v1/rm-employee');
  assert.equal(sent[1].options.headers['x-region'],undefined);
  assert.deepEqual(await employeeRequest(new URL('https://example.github.io'))('list'),{ok:false,code:'denied'});
  assert.equal(sent.length,2);
});

test('employés : rôle Serveur / Accueil, déblocage et adresse du poste pour le Responsable',async()=>{
  const {employeeHandler} = await gateway;
  const managerOrigin = 'https://restomanager-v3-supabase-integration.onrender.com';
  const stationOrigin = 'https://employee-station.example.test';
  const endpoint = 'https://employee.example.test/functions/v1/rm-employee';
  const actor = '20000000-0000-4000-8000-000000000039';
  const id = '20000000-0000-4000-8000-000000000001';
  const calls = [];
  const handler = employeeHandler({
    config:{managerOrigin,stationOrigin,pepper:randomBytes(32).toString('hex')},
    managerId:async()=>actor,
    database:{manage:async(...args)=>{calls.push(args);return {ok:true};}}
  });
  const send = body=>handler(new Request(endpoint,{method:'POST',headers:{Origin:managerOrigin,'Content-Type':'application/json',
    Authorization:'Bearer a.b.c'},body:JSON.stringify(body)}));
  const list = await send({operation:'list'});
  assert.equal(list.status,200);
  assert.equal((await list.json()).station,stationOrigin+'/employee-station.html');
  assert.equal((await send({operation:'create-profile',name:'Accueil',pin:'1234',role:'host'})).status,200);
  assert.equal(calls.at(-1)[7],'host');
  assert.match(calls.at(-1)[6],/^[a-f0-9]{64}$/,'PIN remplacé par sa preuve HMAC');
  assert.equal((await send({operation:'create-profile',name:'Sans rôle',pin:'1234'})).status,400);
  assert.equal((await send({operation:'set-role',id,role:'fb_admin'})).status,400);
  assert.equal((await send({operation:'set-role',id,role:'server'})).status,200);
  assert.deepEqual(calls.at(-1).slice(1,3),['set-role',id]);
  assert.equal((await send({operation:'unlock-profile',id})).status,200);
  assert.equal(calls.at(-1)[7],null,'aucun rôle transmis hors création ou changement de rôle');
  assert.equal((await send({operation:'unlock-profile'})).status,400);
  assert.equal((await send({operation:'create-profile',name:'PIN long',pin:'12345',role:'server'})).status,400);
  const station = await handler(new Request(endpoint,{method:'POST',headers:{Origin:stationOrigin,'Content-Type':'application/json'},
    body:JSON.stringify({operation:'set-role',id,role:'host'})}));
  assert.equal(station.status,403,'le poste ne gère jamais les profils');
});
