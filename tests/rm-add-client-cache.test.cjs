const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require('node:path').resolve(__dirname, '../sw.js'),'utf8');
const origin='https://dev.livefloor.fr';
function load({cached={},online=false}={}){
 const listeners={},log=[];
 const self={registration:{scope:origin+'/'},location:{origin,hostname:'dev.livefloor.fr'},addEventListener:(name,fn)=>{listeners[name]=fn}};
 const caches={match:async(req)=>{let key=typeof req==='string'?req:new URL(req.url).pathname+new URL(req.url).search;log.push(key);return cached[key]},open:async()=>({put:async()=>{}})};
 const fresh={ok:true,clone(){return this},kind:'network'},error={kind:'error'};
 vm.runInNewContext(source,{URL,self,caches,fetch:async()=>{if(!online)throw Error('offline');return fresh},Response:{error:()=>error}});
 return {log,async fetch(path,method='GET',mode='cors'){
   let result;listeners.fetch({request:{url:new URL(path,origin).href,method,mode},waitUntil(){},respondWith(p){result=p}});return result;
 }};
}
for (const [module,version] of [['/ui/add-client/add-client-entry.mjs','rmac3'],['/ui/add-client/add-client-entry.mjs','rmac4'],['/ui/add-client/add-client-entry.mjs','rmac5'],['/ui/add-client/booking-mentions-port.mjs','rmac5'],['/ui/add-client/add-client-entry.mjs','rmac6'],['/ui/add-client/booking-mentions-port.mjs','rmac6'],['/ui/add-client/add-client-entry.mjs','rmac7'],['/ui/add-client/booking-mentions-port.mjs','rmac7'],['/service-v3.css','20261124-rmux034b-lfmobile1'],['/rm-ux-pack.css','rmdesign02l2-lfmobile1'],['/rm-ux-pack.css','rmdesign02l2-lfmobile1-paxmotion1']]){
 test(version+' missing exact URL fails closed despite cached bare path',async()=>{
   let e=load({cached:{[module]:{kind:'old'}}});assert.equal((await e.fetch(module+'?v='+version)).kind,'error');assert(!e.log.includes(module));
 });
 test(version+' exact offline and current online resource still work',async()=>{
   let exact=module+'?v='+version;let e=load({cached:{[exact]:{kind:'exact'}}});
   assert.equal((await e.fetch(exact)).kind,'exact');
   e=load({online:true,cached:{[exact]:{kind:'exact'}}});assert.equal((await e.fetch(exact)).kind,'network');
 });
}
test('legacy unversioned fallback remains and private cross-origin requests bypass',async()=>{
 let e=load({cached:{'/service-v3.js':{kind:'legacy'}}});
 assert.equal((await e.fetch('/service-v3.js?v=legacy')).kind,'legacy');
 for(const path of ['/employee-station.html','/reservation/test','/app-release.json','https://lykoybacslvmhtzftqsf.supabase.co/rest/v1/reservations'])assert.equal(await e.fetch(path),undefined);
 assert.equal(await e.fetch('/service-v3.js','POST'),undefined);
});
