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
