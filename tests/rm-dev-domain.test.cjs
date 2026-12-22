'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const test=require('node:test');
const root=path.resolve(__dirname,'..');
const source=fs.readFileSync(path.join(root,'restomanager-env.js'),'utf8').replace('export const supabaseEnvironment','const supabaseEnvironment');
function routing(url){return vm.runInNewContext(source+'\nsupabaseEnvironment',{location:new URL(url)});}
const old='https://restomanager-v3-supabase-integration.onrender.com',alias='https://dev.livefloor.fr';
test('new HTTPS DEV manager alias binds only to existing DEV, never production',()=>{
 const expected=routing(old);
 const candidate=routing(alias);
 assert.equal(candidate.name,'DEV');assert.equal(candidate.url,expected.url);assert.equal(candidate.publishableKey,expected.publishableKey);
 assert.equal(routing('https://dylanl-dev.github.io/RestoManager/').name,'PROD');
 assert.equal(routing('http://localhost:3000').name,'DEV');
 for(const url of ['http://dev.livefloor.fr','https://dev.livefloor.fr:8443','https://livefloor.fr','https://reservation.livefloor.fr','https://dev.livefloor.fr.evil.test','https://evil.dev.livefloor.fr'])assert.throws(()=>routing(url),/non reconnu/);
});
test('employee gateway trusts only two exact manager origins, keeps station separated and authentication required',async()=>{
 const {employeeConfig,employeeHandler}=await import('../supabase/functions/_shared/rm-employee-gateway.mjs');
 const env={RM_EMPLOYEE_GATEWAY:'protected-dev',SUPABASE_URL:'https://fixture.supabase.co',RM_EMPLOYEE_MANAGER_ORIGIN:old,RM_EMPLOYEE_STATION_ORIGIN:'https://station.example.test',RM_EMPLOYEE_PIN_PEPPER:'a'.repeat(64)};
 const make=change=>employeeConfig(name=>({...env,...change})[name],'fixture');const config=make({});assert.ok(config);
 assert.equal(make({RM_EMPLOYEE_STATION_ORIGIN:alias}),null);
 assert.equal(make({RM_EMPLOYEE_MANAGER_ORIGIN:'https://other.livefloor.fr'}),null);
 assert.equal(make({SUPABASE_URL:'https://production.supabase.co'}),null);
 let calls=0;const handler=employeeHandler({config,managerId:async()=>null,database:{manage:async()=>{calls++;return {ok:true};}}});
 const endpoint='https://fixture.supabase.co/functions/v1/rm-employee';
 async function request(origin,method,body,headers={}){return handler(new Request(endpoint,{method,headers:{Origin:origin,'Content-Type':'application/json',...headers},...(body?{body:JSON.stringify(body)}:{})}));}
 for(const origin of [old,alias,env.RM_EMPLOYEE_STATION_ORIGIN]){const r=await request(origin,'OPTIONS');assert.equal(r.status,204);assert.equal(r.headers.get('access-control-allow-origin'),origin);}
 for(const origin of ['http://dev.livefloor.fr','https://dev.livefloor.fr:8443','https://evil.dev.livefloor.fr','https://dev.livefloor.fr.evil.test','https://reservation.livefloor.fr']){const r=await request(origin,'OPTIONS');assert.equal(r.status,404);assert.equal(r.headers.get('access-control-allow-origin'),null);}
 assert.equal((await request(alias,'POST',{operation:'list'})).status,403);
 assert.equal((await request(alias,'POST',{operation:'pair',code:'a'.repeat(64)})).status,400);
 assert.equal((await request(alias,'POST',{operation:'list'},{Authorization:'Bearer a.b.c'})).status,403);assert.equal(calls,0);
});
test('the new manager domain cannot become a personal station',()=>{
 const station=fs.readFileSync(path.join(root,'ui/employee/rm-employee-station.mjs'),'utf8');const declaration=station.match(/const isHistoricOrigin = [\s\S]*?;/)[0];
 const closed=host=>vm.runInNewContext(declaration+'\nisHistoricOrigin',{location:{hostname:host}});
 assert.equal(closed('dev.livefloor.fr'),true);assert.equal(closed('restomanager-v3-supabase-integration.onrender.com'),true);assert.equal(closed('dylanl-dev.github.io'),true);assert.equal(closed('employee-station.example.test'),false);
});
