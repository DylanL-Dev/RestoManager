'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),read=name=>fs.readFileSync(path.join(root,name),'utf8');
const sources=['v3-connected.html','lfcdfr3/service-v3-screens.js','lfcdfr3/service-v3-express.mjs','employee-station.html','v3-connected-auth.js','v3-supabase-booking.js','service-sync.js','supabase-service-bridge.js','placement-gateway.js','placement-express-adapter.mjs','service-v3-express.mjs','service-v3-express-data.mjs','rm-livefloor-connection.mjs','rm-livefloor.js','rm-livefloor-data.mjs','service-v3-express-simulation.mjs','service-v3-screens.js','service-v3-closeout.js','service-v3-fb-alerts.js','service-v3-public-booking.js','service-v3-shared-closure.js','ui/employee/rm-employee-station.mjs','ui/employee/rm-employee-floor.mjs','ui/employee/rm-employee-ui.mjs','ui/employee/rm-employee-manager.mjs','ui/employee/rm-employee-session.mjs','ui/live-floor/lf-passage.mjs','ui/service-rooms/room-manager-host.mjs','ui/service-rooms/rooms-quick-access.mjs'];
const refs=()=>[...new Set(sources.flatMap(file=>[...read(file).matchAll(/['"]((?:[\w.-]+\/)*[\w.-]+\.(?:mjs|js|css)\?v=(?:[\w.-]+-lf405-claim1(?:-lf366-policy1)?(?:-lfhold1)?(?:-lfconfirm1)?(?:-lfmentions1)?(?:-lf411)?(?:-lfrecfix1(?:-lfdeskguide1)?(?:-lf391desk3(?:-lfrecdoc1)?(?:-lfrecmentions1(?:-lf366resp1(?:-rm173off2(?:-lfcdfr2)?)?)?)?)?)?(?:-lf454ux1)?(?:-lfexpressfocus1)?(?:-lf440future1(?:-lf454fs1(?:-lffiche1)?)?)?|[\w.-]*lf366-policy1(?:-lf411)?(?:-lfrecfix1(?:-lfdeskguide1)?(?:-lf391desk3(?:-lfrecdoc1)?(?:-lfrecmentions1(?:-lf366resp1(?:-rm173off2(?:-lfcdfr2)?)?)?)?)?)?(?:-lf454ux1)?(?:-lfexpressfocus1)?(?:-lf440future1(?:-lf454fs1(?:-lffiche1)?)?)?)(?:-lfcdfr[12])?(?:-lfcdfr3)?)['"]/g)].map(m=>file.endsWith('.html')?m[1]:path.posix.normalize(path.posix.join(path.posix.dirname(file),m[1])))))];
test('current claim assets exact in manager cache and scoped station package',async()=>{
 const paths=refs(),worker=read('sw.js');assert.equal(paths.length,37);assert.match(worker,/const CACHE='[^']+-hours-save1-lf405-claim1-lf366-policy1-lot0fix1-lfhold1-lfconfirm1'/);
 for(const ref of paths){assert.ok(worker.includes(JSON.stringify(ref)),ref);assert.ok(fs.existsSync(path.join(root,ref.split('?')[0])),ref);}
 const {ASSETS}=require('../scripts/build-rm366-station.cjs');
 for(const file of ASSETS.filter(f=>/\.(?:js|mjs|html)$/.test(f))){
  for(const [,ref] of read(file).matchAll(/['"]((?:[\w.-]+\/)*[\w.-]+\.(?:mjs|js|css)\?v=(?:[\w.-]+-lf405-claim1(?:-lf366-policy1)?(?:-lfhold1)?(?:-lfconfirm1)?(?:-lfmentions1)?(?:-lf411)?(?:-lfrecfix1(?:-lfdeskguide1)?(?:-lf391desk3(?:-lfrecdoc1)?(?:-lfrecmentions1(?:-lf366resp1(?:-rm173off2(?:-lfcdfr2)?)?)?)?)?)?(?:-lf454ux1)?(?:-lfexpressfocus1)?(?:-lf440future1(?:-lf454fs1(?:-lffiche1)?)?)?|[\w.-]*lf366-policy1(?:-lf411)?(?:-lfrecfix1(?:-lfdeskguide1)?(?:-lf391desk3(?:-lfrecdoc1)?(?:-lfrecmentions1(?:-lf366resp1(?:-rm173off2(?:-lfcdfr2)?)?)?)?)?)?(?:-lf454ux1)?(?:-lfexpressfocus1)?(?:-lf440future1(?:-lf454fs1(?:-lffiche1)?)?)?)(?:-lfcdfr[12])?(?:-lfcdfr3)?)['"]/g)){
   const target=path.posix.normalize(path.posix.join(path.posix.dirname(file),ref.split('?')[0]));assert.ok(ASSETS.includes(target),file+' → '+target);
  }
 }
 for(const scope of ['/','/RestoManager/']){
  const origin='http://localhost', listeners=new Map(), current=new Map();let offline=false,pending;
  const key=x=>new URL(typeof x==='string'?x:x.url,origin).href;
  vm.runInNewContext(worker,{URL,Response,caches:{open:async()=>({put:async(k,v)=>current.set(key(k),v)}),match:async(k,o)=>o?.cacheName?current.get(key(k)):(key(k).includes('?')?undefined:{old:true})},self:{location:new URL(origin),registration:{scope:origin+scope},addEventListener:(n,f)=>listeners.set(n,f)},fetch:async u=>{if(offline)throw Error('offline');return {ok:true,source:key(u)}}});
  listeners.get('install')({waitUntil:p=>{pending=p}});await pending;offline=true;
  const get=async u=>{pending=undefined;listeners.get('fetch')({request:{url:u,method:'GET',mode:'cors'},respondWith:p=>{pending=p}});return pending?await pending:null};
  for(const entry of paths){const url=origin+scope+entry;assert.equal((await get(url)).source,url);current.delete(url);assert.equal((await get(url)).type,'error',url);}
  assert.equal(await get(origin+scope+'employee-station.html?v=1'),null);
  assert.equal(await get('https://lykoybacslvmhtzftqsf.supabase.co/rest/v1/rpc/express_claims_v2'),null);
 }
});
