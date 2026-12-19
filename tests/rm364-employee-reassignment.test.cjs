'use strict';

const assert = require('node:assert/strict');
const {randomUUID,randomBytes,createHash} = require('node:crypto');
const test = require('node:test');
const gateway = import('../supabase/functions/_shared/rm-employee-gateway.mjs');

test('RM364 : la sélection et la confirmation passent exclusivement par la session du poste',async()=>{
  const {employeeHandler} = await gateway;
  const stationOrigin = 'https://employee-station.example.test';
  const managerOrigin = 'https://restomanager-v3-supabase-integration.onrender.com';
  const post = randomBytes(32).toString('hex');
  const session = randomBytes(32).toString('hex');
  const reservation = randomUUID();
  const version = randomUUID();
  const destination = randomUUID();
  const sha = x=>createHash('sha256').update(x).digest('hex');
  const calls = [];
  const handler = employeeHandler({config:{stationOrigin,managerOrigin},
    managerId:()=>assert.fail('Pas d’identité administrateur dans ce parcours'),
    database:{reassignment:(...args)=>{calls.push(args);return {ok:true};}}});
  const send = (payload,origin=stationOrigin)=>handler(new Request(stationOrigin+'/functions/v1/rm-employee',{
    method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
    body:JSON.stringify({operation:'reassignment',post,session,reservation,version,...payload})
  }));
  assert.equal((await send({})).status,200);
  assert.equal((await send({destination})).status,200);
  assert.equal((await send({destination:'invalid'})).status,403);
  assert.equal((await send({destination},managerOrigin)).status,400);
  assert.deepEqual(calls,[
    [sha(post),sha(session),reservation,version,null],
    [sha(post),sha(session),reservation,version,destination]
  ]);
});
