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

test('Réception DEV : le cache sert le shell, le parcours et leurs versions exactes',()=>{
 const html=read('v3-connected.html'),worker=read('sw.js'),auth=read('v3-connected-auth.js');
 assert.match(worker,/const CACHE='[^']+-occ1-rec1-boot27v1-focus1-lf382-recsuite1-rm384-raccord4-mentions2-refresh1-roomsraccord2-rm406rec1-rm366-nav1-hours-save1-lf405-claim1-lf366-policy1-lot0fix1-lfhold1-lfconfirm1'/);
 for(const name of ['v3-connected-auth.js','service-v3-screens.js','service-v3-notification-model.js']){
  const refs=[...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(match=>match[1]).filter(value=>value.replace(/^lfcdfr[23]\//,'').startsWith(name+'?v='));
  assert.ok(refs.length, name);
  assert.equal(new Set(refs).size,1,name+' : preload et import doivent rester alignés');
  assert.match(refs[0],name==='service-v3-notification-model.js'?/-rec1$/:name==='v3-connected-auth.js'?/-rec1-lf382-rm384r4-roomsraccord2-rm406rec1-rm366-nav1-hours-save1-lf405-claim1-lf366-policy1-lf411-lfrecfix1-lfdeskguide1-lf391desk3-lfrecdoc1-lfrecmentions1-lf366resp1-rm173off2-lfcdfr2$/:/-rec1-lf382-rm384r2-lf405-claim1-lf366-policy1-lf454ux1-lfexpressfocus1-lfcdfr2-lfcdfr3$/);
  assert.ok(worker.includes('"'+refs[0]+'"'),refs[0]);
 }
 assert.match(auth,/\.\/ui\/reception\/connected\.mjs\?v=recux2/);
 const files=fs.readdirSync(path.join(root,'ui/reception')).filter(name=>/\.(?:mjs|css)$/.test(name));
 for(const name of files){
  const exact='ui/reception/'+name+(name==='connected.mjs'?'?v=recux2-recsuite1-rm384r4-rm406rec1-lfrecfix1-lf391desk3-lfrecmentions1':name==='reception-space.mjs'?'?v=rm395-refresh1-lfrecfix1-lfrecmentions1':name==='mentions-gateway.mjs'?'?v=lfrecmentions1':['notifications.mjs','slot-board.mjs','reception.css'].includes(name)?'?v=lfrecfix1':'');
  assert.ok(worker.includes('"'+exact+'"'),exact);
 }
 assert.ok(worker.includes('"reservation-details.js?v=20261108-tables-display"'));
});

test('Live Floor DEV : les imports du nouveau lot restent exacts hors connexion',async()=>{
 // Raccord LF-CDF-01 : la page charge auth et écrans sous leurs chemins neufs lfcdfr2/ (octets #467 conservés à la racine).
 const names=['service-v3.js','lfcdfr2/v3-connected-auth.js','lfcdfr3/service-v3-screens.js','service-snapshot.js',
  'lfcdfr3/service-v3-express.mjs','service-v3-express-data.mjs','rm-livefloor-connection.mjs',
  'rm-livefloor.js','rm-livefloor-data.mjs','ui/live-floor/lf-final.css',
  ...['toolbar','expected-panel','passage','guest-mentions','guest-mentions-ui','icons'].map(name=>'ui/live-floor/lf-'+name+'.mjs')];
 const worker=read('sw.js'), html=read('v3-connected.html');
 const sources=['v3-connected.html',...names.filter(name=>!/\.css$/.test(name))];
 const expected=new Map();
 for(const file of sources){
  for(const [,value] of read(file).matchAll(/['"]((?:[\w.-]+\/)*[\w.-]+\.(?:mjs|js|css)\?v=[\w.-]+)['"]/g)){
   const joined=file.endsWith('.html')?value:path.posix.normalize(path.posix.join(path.posix.dirname(file),value));
   const oldLot=joined.replace(/-lfcdfr3$/,'').replace(/-lfcdfr2$/,'').replace(/-lfcdfr1$/,'').replace(/-lffiche1$/,'').replace(/-lf454fs1$/,'').replace(/-lf440future1$/,'').replace(/-rm173off2$/,'').replace(/-lf366resp1$/,'').replace(/-lfexpressfocus1$/,'').replace(/-lfrecmentions1$/,'').replace(/-lf454ux1$/,'').replace(/-lfrecdoc1$/,'').replace(/-lf391desk3$/,'').replace(/-lfdeskguide1$/,'').replace(/-lfrecfix1$/,'').replace(/-lf411$/,'').replace(/-lfdash1$/,'').replace(/-lot0fix1$/,'').replace(/-lf405-claim1(?:-lf366-policy1)?$/,'');
   if(!oldLot.endsWith('-lf382')&&!oldLot.endsWith('-lf382-rm384r2')&&!oldLot.endsWith('-lf382-rm384r3')&&!oldLot.endsWith('-lf382-rm384r4')&&!oldLot.endsWith('-lf382-mentions2')&&!oldLot.endsWith('-roomsraccord2')&&!oldLot.endsWith('-roomsraccord2-rm406rec1-rm366-nav1-hours-save1'))continue;
   const name=joined.split('?')[0];
   assert.ok(names.includes(name),name);
   assert.ok(fs.existsSync(path.join(root,name)),name);
   assert.ok(!expected.has(name)||expected.get(name)===joined,'Une seule version dans le lot : '+name);
   expected.set(name,joined);
  }
 }
 assert.deepEqual([...expected.keys()].sort(),names.sort());
 assert.match(html,/v3-connected-auth\.js\?v=[\w.-]+-rec1-lf382/);
 assert.match(worker,/const CACHE='[^']+-rec1-boot27v1-focus1-lf382-recsuite1-rm384-raccord4-mentions2-refresh1-roomsraccord2-rm406rec1-rm366-nav1-hours-save1-lf405-claim1-lf366-policy1-lot0fix1-lfhold1-lfconfirm1'/);
 for(const scope of ['/','/RestoManager/']){
  const origin='http://localhost', listeners=new Map(), current=new Map();
  const fallback=new Map(names.map(name=>[origin+scope+name,{old:true}]));
  const key=v=>new URL(typeof v==='string'?v:v.url,origin).href;
  let offline=false, pending;
  vm.runInNewContext(worker,{
   URL,Response,caches:{open:async()=>({put:async(k,v)=>current.set(key(k),v)}),
    match:async(k,options)=>options?.cacheName?current.get(key(k)):fallback.get(key(k))},
   self:{location:new URL(origin),registration:{scope:origin+scope},addEventListener:(name,fn)=>listeners.set(name,fn)},
   fetch:async u=>{if(offline)throw Error('offline');return {ok:true,source:key(u)};}
  });
  listeners.get('install')({waitUntil:value=>{pending=value;}}); await pending;
  offline=true;
  for(const url of expected.values()){
   const exact=origin+scope+url;
   assert.ok(current.has(exact),url);
   listeners.get('fetch')({request:{url:exact,method:'GET',mode:'cors'},respondWith:p=>{pending=p;}});
   assert.equal((await pending).source,exact,url);
  }
  const exact=origin+scope+expected.get('rm-livefloor-connection.mjs');
  current.delete(exact);
  listeners.get('fetch')({request:{url:exact,method:'GET',mode:'cors'},respondWith:p=>{pending=p;}});
  assert.equal((await pending).type,'error','Ne pas revenir au module non versionné si le lot est incomplet');
 }
});

test('RM384 inactive candidate: exact room-state helper assets in current DEV shell; no authenticated data cache',async()=>{
 const paths=['service-rooms/placement-scope.mjs?v=rm384-placement2','service-rooms/placement-projection.mjs?v=rm384-placement2','service-rooms/employee-placement-projection.mjs?v=rm384-placement2','ui/service-rooms/room-manager-host.mjs?v=rm384-host3','ui/service-rooms/room-manager.mjs','ui/service-rooms/room-manager.css'];
 for(const scope of ['/','/RestoManager/']){
  const origin='http://localhost', listeners=new Map(), current=new Map();let offline=false, pending;
  const key=x=>new URL(typeof x==='string'?x:x.url,origin).href;
  vm.runInNewContext(read('sw.js'),{URL,Response,caches:{open:async()=>({put:async(k,v)=>current.set(key(k),v)}),match:async(k,options)=>options?.cacheName?current.get(key(k)):undefined},self:{location:new URL(origin),registration:{scope:origin+scope},addEventListener:(name,fn)=>listeners.set(name,fn)},fetch:async u=>{if(offline)throw Error('offline');return {ok:true,source:key(u)};}});
  listeners.get('install')({waitUntil:value=>{pending=value;}});await pending;offline=true;
  for(const name of paths){assert.ok(fs.existsSync(path.join(root,name.split('?')[0])),name);const exact=origin+scope+name;assert.ok(current.has(exact),exact);let response;listeners.get('fetch')({request:{url:exact,method:'GET',mode:'cors'},respondWith:p=>{response=p;}});assert.equal((await response).source,exact);}
  const missing=origin+scope+paths[0];current.delete(missing);
  let response;listeners.get('fetch')({request:{url:missing,method:'GET',mode:'cors'},respondWith:p=>{response=p;}});
  assert.equal((await response).type,'error','Ne jamais charger le helper non versionné à la place du candidat manquant');
  assert.equal([...current.keys()].some(url=>/\/rest\/v1\/|\/auth\/v1\/|app-release\.json|rpc\/rm384/.test(url)),false);
 }
});

test('Mentions privées : le cache sert les imports exacts du snapshot et des RPC sans repli non versionné',async()=>{
 const worker=read('sw.js'), targets=['service-sync.js','service-snapshot.js','supabase-service-bridge.js','lf-guest-mentions.mjs'];
 const paths=new Set();
 for(const file of ['v3-connected-auth.js','supabase-service-bridge.js','rm-livefloor-connection.mjs','rm-livefloor-data.mjs','rm-livefloor.js','ui/reception/mentions-gateway.mjs','ui/live-floor/lf-passage.mjs']){
  for(const [,value] of read(file).matchAll(/['"]((?:[\w.-]+\/)*[\w.-]+\.(?:mjs|js)\?v=[\w.-]+-mentions2(?:-lf405-claim1)?)['"]/g)){
   const joined=path.posix.normalize(path.posix.join(path.posix.dirname(file),value));
   assert.ok(targets.some(name=>joined.split('?')[0].endsWith(name)),joined);
   paths.add(joined);
  }
 }
 for(const target of targets)assert.ok([...paths].some(p=>p.split('?')[0].endsWith(target)),target);
 for(const scope of ['/','/RestoManager/']){
  const origin='http://localhost', listeners=new Map(), current=new Map();let offline=false,pending;
  const key=x=>new URL(typeof x==='string'?x:x.url,origin).href;
  vm.runInNewContext(worker,{URL,Response,caches:{open:async()=>({put:async(k,v)=>current.set(key(k),v)}),match:async(k,options)=>options?.cacheName?current.get(key(k)):(key(k).includes('?')?undefined:{old:true})},self:{location:new URL(origin),registration:{scope:origin+scope},addEventListener:(name,fn)=>listeners.set(name,fn)},fetch:async u=>{if(offline)throw Error('offline');return {ok:true,source:key(u)};}});
  listeners.get('install')({waitUntil:value=>{pending=value;}});await pending;offline=true;
  for(const name of paths){const exact=origin+scope+name;assert.ok(current.has(exact),exact);listeners.get('fetch')({request:{url:exact,method:'GET',mode:'cors'},respondWith:p=>{pending=p;}});assert.equal((await pending).source,exact);}
  const missing=origin+scope+[...paths].find(p=>p.startsWith('service-sync.js?'));current.delete(missing);
  listeners.get('fetch')({request:{url:missing,method:'GET',mode:'cors'},respondWith:p=>{pending=p;}});
  assert.equal((await pending).type,'error');
  assert.equal([...current.keys()].some(url=>/\/rest\/v1\/|\/auth\/v1\/|app-release\.json|rpc\/guest_mentions/.test(url)),false);
 }
});


test('RM406: every connected room asset is cached by exact version, with no stale bare fallback', async()=>{
 const worker=read('sw.js'),html=read('v3-connected.html');
 assert.match(html,/<meta name="restomanager-arrival-basis" content="required">/);
 assert.equal(JSON.parse(read('app-release.json')).currentVersion,html.match(/<meta name="restomanager-version" content="([^"]+)">/)[1]);
 const roomFiles=['room-manager-host.mjs','rooms-board-flag.mjs','rooms-quick-access.mjs','arrival-basis-host.mjs','arrival-basis.mjs','rooms-board.mjs','rooms-board-model.mjs','rooms-board.css','room-manager.mjs','room-manager.css'].map(f=>'ui/service-rooms/'+f+'?v=rm-design-01-raccord2'+(f==='arrival-basis-host.mjs'?'-rec1':'')+(['room-manager-host.mjs','rooms-quick-access.mjs'].includes(f)?'-lf405-claim1':''));
 const entries=[...new Set([...html.matchAll(/(?:src|href)="([^"]+\?v=[^"]+-roomsraccord2(?:-rm406rec1-rm366-nav1-hours-save1)?(?:-lf405-claim1(?:-lf366-policy1)?)?(?:-lot0fix1)?(?:-lfdash1)?(?:-lf411)?(?:-lfrecfix1(?:-lfdeskguide1)?(?:-lf391desk3(?:-lfrecdoc1)?(?:-lfrecmentions1(?:-lf366resp1(?:-rm173off2(?:-lfcdfr2)?)?)?)?)?)?(?:-lf454ux1)?(?:-lf440future1(?:-lf454fs1(?:-lffiche1)?)?)?)"/g)].map(m=>m[1])),read('rm-livefloor-connection.mjs').match(/\.\/(rm-livefloor\.js\?v=[^']+-roomsraccord2-lf405-claim1-lf366-policy1(?:-lf454ux1)?(?:-lf440future1(?:-lf454fs1(?:-lffiche1)?)?)?)/)[1],...roomFiles,'ui/reception/connected.mjs?v=recux2-recsuite1-rm384r4-rm406rec1-lfrecfix1-lf391desk3-lfrecmentions1'];
 assert.equal(entries.length,15);
 for(const p of entries){assert.ok(worker.includes('"'+p+'"'),p);assert.ok(fs.existsSync(path.join(root,p.split('?')[0])),p)}
 for(const scope of ['/','/RestoManager/']){
  const origin='http://localhost', listeners=new Map(), current=new Map();
  let offline=false, pending;
  const key=x=>new URL(typeof x==='string'?x:x.url,origin).href;
  vm.runInNewContext(worker,{URL,Response,caches:{open:async()=>({put:async(k,v)=>current.set(key(k),v)}),match:async(k,o)=>o?.cacheName?current.get(key(k)):(key(k).includes('?')?undefined:{old:true})},self:{location:new URL(origin),registration:{scope:origin+scope},addEventListener:(n,f)=>listeners.set(n,f)},fetch:async u=>{if(offline)throw Error('offline');return {ok:true,source:key(u)}}});
  listeners.get('install')({waitUntil:p=>{pending=p}});await pending;offline=true;
  const get=async u=>{pending=undefined;listeners.get('fetch')({request:{url:u,method:'GET',mode:'cors'},respondWith:p=>{pending=p}});return pending?await pending:null};
  for(const entry of entries){const u=origin+scope+entry;assert.equal((await get(u)).source,u);current.delete(u);assert.equal((await get(u)).type,'error',u)}
  assert.equal(await get(origin+scope+'employee-station.html?v=1'),null);
  assert.equal(await get(origin+scope+'reservation/test.js?v=1'),null);
  assert.equal(await get(origin+scope+'app-release.json'),null);
 }
});
