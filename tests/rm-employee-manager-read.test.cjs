'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

test('Gestion réessaie la seule lecture initiale indisponible, jamais un refus', async t => {
  const {mountEmployeeManagement} = await import('../ui/employee/rm-employee-manager.mjs');
  const actor = 'synthetic-manager';
  const client = {auth:{getSession:async () => ({data:{session:{user:{id:actor},access_token:'synthetic-session'}}})}};
  const locationBefore = Object.getOwnPropertyDescriptor(globalThis,'location');
  Object.defineProperty(globalThis,'location',{configurable:true,value:new URL('http://127.0.0.1/')});
  t.after(() => {
    if (locationBefore) Object.defineProperty(globalThis,'location',locationBefore);
    else delete globalThis.location;
  });
  const cases = [
    {name:'reprise après indisponibilité', replies:['unavailable','success'], expected:2},
    {name:'indisponibilité persistante', replies:['unavailable','unavailable'], expected:2},
    {name:'refus explicite', replies:['denied'], expected:1},
    {name:'panneau détaché', replies:['unavailable'], detach:true, expected:1},
  ];
  for (const {name,replies,detach,expected} of cases) await t.test(name, async sub => {
    let calls = 0;
    const body = {isConnected:true};
    sub.mock.method(globalThis,'fetch',async (url,options) => {
      assert.equal(new URL(url).pathname,'/functions/v1/rm-employee');
      assert.deepEqual(JSON.parse(options.body),{operation:'list'});
      assert.equal(options.headers.Authorization,'Bearer synthetic-session');
      const code = replies[calls++];
      // No DOM is needed: the browser regression covers mounting;
      // stopping on detachment also proves this read cannot add a stale panel.
      if (detach || code === 'success') body.isConnected = false;
      return Response.json(code === 'success' ? {ok:true} : {ok:false,code},
        {status:code === 'success' ? 200 : code === 'denied' ? 403 : 503});
    });
    await mountEmployeeManagement(body,client,actor);
    assert.equal(calls,expected);
  });
});
