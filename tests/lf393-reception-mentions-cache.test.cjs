'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
test('Réception mentions: tous les imports exacts sont précachés, aucun ancien fichier de secours',async()=>{
 const paths=new Set(),sources=['v3-connected.html','v3-connected-auth.js','ui/reception/connected.mjs','ui/reception-desk/desk-host.mjs','ui/reception-desk/reception-desk.mjs'];
 for(const file of sources)for(const [,r] of read(file).matchAll(/['"]((?:[\w.-]+\/)*[\w.-]+\.(?:mjs|js|css)\?v=[\w.-]*lfrecmentions1(?:-lf366resp1(?:-rm173off2(?:-lfcdfr2)?)?)?)['"]/g)){
  paths.add(file.endsWith('.html')?r:path.posix.normalize(path.posix.join(path.posix.dirname(file),r)));
 }
 assert.equal(paths.size,9);
 assert.deepEqual([...paths].filter(p=>p.endsWith('-lf366resp1-rm173off2-lfcdfr2')),['lfcdfr2/v3-connected-auth.js?v=2027.4-minuit3-lf3-emp3-sess2-rm05c1-recux2-rec1-lf382-rm384r4-roomsraccord2-rm406rec1-rm366-nav1-hours-save1-lf405-claim1-lf366-policy1-lf411-lfrecfix1-lfdeskguide1-lf391desk3-lfrecdoc1-lfrecmentions1-lf366resp1-rm173off2-lfcdfr2']);
 assert.ok([...paths].some(p=>p==='ui/reception/mentions-gateway.mjs?v=lfrecmentions1'));
 const worker=read('sw.js');
 for(const p of paths){assert.ok(worker.includes('"'+p+'"'),p);assert.ok(fs.existsSync(path.join(root,p.split('?')[0])),p)}
 for(const scope of ['/','/RestoManager/']){
  const origin='http://localhost',listeners=new Map(),current=new Map();let offline=false,pending;
  const key=x=>new URL(typeof x==='string'?x:x.url,origin).href;
  vm.runInNewContext(worker,{URL,Response,caches:{open:async()=>({put:async(k,v)=>current.set(key(k),v)}),match:async(k,o)=>o?.cacheName?current.get(key(k)):(key(k).includes('?')?undefined:{old:true})},self:{location:new URL(origin),registration:{scope:origin+scope},addEventListener:(n,f)=>listeners.set(n,f)},fetch:async u=>{if(offline)throw Error('offline');return {ok:true,source:key(u)}}});
  listeners.get('install')({waitUntil:p=>{pending=p}});await pending;offline=true;
  const get=async u=>{pending=undefined;listeners.get('fetch')({request:{url:u,method:'GET',mode:'cors'},respondWith:p=>{pending=p}});return pending?await pending:null};
  for(const entry of paths){const url=origin+scope+entry;assert.equal((await get(url)).source,url);current.delete(url);assert.equal((await get(url)).type,'error',url)}
 }
});
