const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');
const parent='lfcdfr2/v3-supabase-booking.js?v=2027.4-minuit3-passage1-rm05c1-rm384r2-lf405-claim1-lfhold1-lfconfirm1-lfmentions1-lfcdfr2';
const child='booking-draft.js?v=20261117-rm016-readonly-rm05c1-lfhold1-lfconfirm1-lfmentions1';
function worker(exactHit=false){
 const listeners={},fetched=[],stored=[],cacheNames=[],lookups=[];
 const exact={ok:true,tag:'exact'};
 const previous={ok:true,tag:'old-unversioned'};
 const response={ok:true,clone(){return this}};
 const context={
  self:{registration:{scope:'https://dev.livefloor.fr/'},location:new URL('https://dev.livefloor.fr/'),addEventListener(type,listener){listeners[type]=listener}},
  URL,Response,fetch:async(url)=>{if(typeof url==='string'){fetched.push(url);return response}throw new Error('offline')},
  caches:{open:async(name)=>{cacheNames.push(name);return{put:async(url)=>stored.push(url)}},
   match:async(request)=>{lookups.push(request.url||request);return typeof request==='string'?previous:exactHit?exact:undefined}},
 };
 vm.runInNewContext(read('sw.js'),context);
 return {listeners,fetched,stored,cacheNames,lookups,exact};
}
test('connected shell imports the corrected booking module and its corrected draft dependency by exact new URLs',()=>{
 assert.ok(read('v3-connected.html').includes('src="'+parent+'"'));
 assert.ok(read('lfcdfr2/v3-supabase-booking.js').includes("'../"+child+"'")); // même module de brouillon (racine)
});
test('new DEV PWA shell installs both new versioned URLs and uses a unique cache generation',async()=>{
 const w=worker();let pending;
 w.listeners.install({waitUntil(p){pending=p}});
 await pending;
 for(const resource of [parent,child]){
  assert.ok(w.fetched.includes('/'+resource),resource+' not fetched');
  assert.ok(w.stored.includes('/'+resource),resource+' not stored');
 }
 assert.ok(w.cacheNames.every(name=>name.endsWith('-lfhold1-lfconfirm1')));
});
test('offline new booking versions cannot fall back to an older unversioned script',async()=>{
 for(const resource of [parent,child]){
  const request={url:'https://dev.livefloor.fr/'+resource,method:'GET',mode:'cors'};
  const w=worker();let pending;
  w.listeners.fetch({request,respondWith(p){pending=p}});
  assert.equal((await pending).type,'error');
  assert.ok(w.lookups.every(url=>url.includes('?v=')));
  const cached=worker(true);
  cached.listeners.fetch({request,respondWith(p){pending=p}});
  assert.equal(await pending,cached.exact);
 }
});
