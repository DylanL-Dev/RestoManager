'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.join(__dirname,'..');
const read=f=>fs.readFileSync(path.join(root,f),'utf8');

test('RM-RELEASE-05: offline upgrade resolves the exact candidate import, never the older Express URL',async()=>{
 for(const scope of ['/', '/RestoManager/']){
  const origin='http://localhost', map=new Map(), listeners=new Map(), oldCache=new Map();
  const old=scope+'service-v3-express.mjs?v=2027.4-ops051-lf19-passage3-menu1-arr1';
  const module=read('service-v3-screens.js').match(/\.\/(service-v3-express\.mjs\?v=[^'"]+)/)[1];
  assert.notEqual(scope+module,old);
  const oldPayload='previous DEV Express';oldCache.set(origin+old,oldPayload);
  let interrupted=false;
  const makeKey=value=>new URL(typeof value==='string'?value:value.url,origin).href;
  const fetchCalls=[];
  const caches={
   open:async name=>({put:async(url,response)=>{
    if(!map.has(name))map.set(name,new Map());
    map.get(name).set(makeKey(url),response);
   }}),
   match:async(url,options)=>{
    const key=makeKey(url);
    if(options?.cacheName)return map.get(options.cacheName)?.get(key);
    return oldCache.get(key)??[...map.values()].find(c=>c.has(key))?.get(key);
   }
  };
  vm.runInNewContext(read('sw.js'),{
   URL, caches, self:{location:new URL(origin),registration:{scope:origin+scope},
    addEventListener:(name,fn)=>listeners.set(name,fn)},
   fetch:async url=>{
    fetchCalls.push(makeKey(url));
    if(interrupted)throw Error('fictional network interruption');
    return {ok:true,source:makeKey(url)};
   }
  });
  let installed;listeners.get('install')({waitUntil:value=>{installed=value;}});
  await installed;
  const active=[...map.values()][0];
  const exact=origin+scope+module;
  assert.ok(active.has(exact),'candidate Express imported URL absent from current precache');
  for(const file of ['booking-draft.js','service-sync.js','v3-supabase-booking.js','service-v3-express-data.mjs']){
   assert.ok([...active.keys()].some(url=>url.includes(scope+file+'?v=')&&url.endsWith('-rm05c1')),file);
  }
  assert.equal(fetchCalls.some(url=>/\/rest\/v1\/|\/auth\/v1\/|app-release\.json/.test(url)),false);
  interrupted=true;
  const get=async url=>{
   let response;listeners.get('fetch')({request:{url,method:'GET',mode:'cors'},respondWith:p=>{response=p;}});
   return await response;
  };
  assert.equal((await get(exact)).source,exact);
  assert.equal(await get(origin+old),oldPayload,'old tabs still retain their versioned URL');
 }
});
