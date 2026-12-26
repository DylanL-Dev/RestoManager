const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname,'..');
const read = f=>fs.readFileSync(path.join(root,f),'utf8');
const manager=read('ui/employee/rm-employee-manager.mjs');
const station=read('ui/employee/rm-employee-station.mjs');
const login=read('supabase-login.js'), auth=read('v3-connected-auth.js'), sw=read('sw.js');
const AsyncFunction=Object.getPrototypeOf(async()=>{}).constructor;
const start=manager.indexOf('        if (here && link) {\n          // Pair ');
const finish=manager.indexOf('        showCredential(result.pairCode,name,link);',start);
assert(start>=0&&finish>start);
const pairing=new AsyncFunction('here','link','supabase','message','location','result','expected','revision','details','doc','window',manager.slice(start,finish));
const pairs=[['success',{nav:true}],['logout error',{signErr:true}],['logout throws',{signThrow:true}],['session retained',{session:{id:'fictif'}}],['getSession error',{sessionErr:true}],['stale',{stale:true}],['hidden',{hidden:true}],['session unknown',{unknown:true}],['closed panel',{closed:true}],['getSession throws',{getThrow:true}],['draft error',{draftThrow:true}],['no draft',{noDraft:true,nav:true}]];
for(const [name,s] of pairs)test('pair '+name,async()=>{
 const calls=[],nav=[];
 const auth={signOut:async opts=>{calls.push(opts?.scope);if(s.signThrow)throw Error('test');return {error:s.signErr?{}:null}},getSession:async()=>{calls.push('get');if(s.getThrow)throw Error('test');return {data:s.unknown?{}:{session:s.session??null},error:s.sessionErr?{}:null}}};
 const msg={textContent:''},loc={replace:x=>nav.push(x),assign:x=>nav.push(x)};
 const result=await pairing(true,'https://station.example.invalid/employee-station.html#pair=test',{auth},msg,loc,{ok:true},5,s.stale?6:5,{open:!s.closed},{visibilityState:s.hidden?'hidden':'visible'},{RestoBookingDraft:s.noDraft?undefined:{close:async()=>{calls.push('draft');if(s.draftThrow)throw Error('test')}}});
 assert.equal(!!nav.length,!!s.nav);assert.equal(result?.ok,!!s.nav);
 if(s.draftThrow)assert.deepEqual(calls,['draft']);else{assert(calls.includes('local'));assert.equal(calls[0],s.noDraft?'local':'draft');}
});
const lockSrc=station.slice(station.indexOf("function lock(reason = '')"),station.indexOf('\nfunction model('));
const lock=new Function('session','lockedProfile','closeBefore','startPin','chooseProfileList','reason','message',lockSrc+'\nlock(reason);');
for(const [name,s,p,want] of [['no profile','token',null,'list'],['known profile','token',{id:'employee'},'pin'],['no session',null,null,'none'],['invalid profile','token',{id:null},'list']])test('lock '+name,async()=>{
 let closures=[],events=[];lock(s,p,fn=>closures.push(fn),(id,opts)=>events.push(opts.locked?'pin':'bad'),()=>events.push('list'),'test','');assert.equal(events.length,0);for(const cb of closures)await cb();assert.equal(events[0]??'none',want);assert.equal(closures.length,want==='none'?0:1);
});
const boot=station.match(/else if \(post && session\) \{([\s\S]*?)\}\s*else void chooseProfileList\(\);/);
assert(boot);
for(const online of [true,false])test('boot '+(online?'online':'offline'),()=>{const fn=new Function('idle','refresh','online','showOfflineSession',boot[1]);let calls=[];fn({arm:()=>calls.push('arm')},()=>{if(online)calls.push('refresh')},()=>online,()=>calls.push('offline'));assert.deepEqual(calls,['arm',online?'refresh':'offline']);});
const permitted=['https://dev.livefloor.fr','https://restomanager-v3-supabase-integration.onrender.com'];
async function paths(){if(fs.existsSync(path.join(root,'ui/employee/rm-employee-navigation.mjs')))return import(path.join(root,'ui/employee/rm-employee-navigation.mjs'));return {managerLoginPath:()=>auth.match(/catch\(error\)\{\n location\.replace\('([^']+)'\);\n\}/)?.[1],managerAfterLoginPath:()=>login.match(/window\.location\.assign\('([^']+)'\)/)?.[1]}}
const routes=[['DEV',permitted[0],'fb_admin','','','',true],['Render',permitted[1],'fb_admin','','','',true],['reception',permitted[0],'reception','','','',true],['normal',permitted[0],'fb_admin','normal','','',false],['lookalike','https://dev.livefloor.fr.example.invalid','fb_admin','','','',false],['prod','https://app.livefloor.fr','fb_admin','','','',false],['arbitrary',permitted[0],'fb_admin','?rm-poste=associer&return=https://example.invalid','','',false],['duplicate',permitted[0],'fb_admin','?rm-poste=associer&rm-poste=x','','',false],['hash',permitted[0],'fb_admin','','#other','',false],['path',permitted[0],'fb_admin','','','/other',false],['case',permitted[0],'fb_admin','?rm-poste=ASSOCIER','','',false],['unknown role',permitted[0],'server','','','',true],['http','http://dev.livefloor.fr','fb_admin','','','',false]];
for(const [name,origin,role,query,hash,pathname,carry] of routes)test('navigation '+name,async()=>{
 const mod=await paths();const u=new URL(origin+(pathname||'/v3-connected.html')+(query==='normal'?'':query||'?rm-poste=associer')+(hash||'#administration'));const login=mod.managerLoginPath(u);
 assert.equal(login,carry?'login.html?rm-poste=associer':'login.html');
 assert.equal(mod.managerAfterLoginPath(new URL(login,origin),role),carry&&role==='fb_admin'?'v3-connected.html?rm-poste=associer#administration':'v3-connected.html');
});
test('new exact cache imports and fail-closed version guard',()=>{
 const exact=['supabase-login.js?v=20261128-rmb4-staff-email-rm366-nav1','v3-connected-auth.js?v=2027.4-minuit3-lf3-emp3-sess2-rm05c1-recux2-rec1-lf382-rm384r4-roomsraccord2-rm406rec1-rm366-nav1-hours-save1','ui/employee/rm-employee-navigation.mjs?v=rm366-nav1','ui/employee/rm-employee-manager.mjs?v=emp3-sess2-rm366-return1','ui/employee/rm-employee-station.mjs?v=sess2-rm364-rm384r2-rm366-lock1','ui/employee/rm-employee-session.mjs?v=sess2-rm366'];
 const guard=sw.match(/if\((\/\(\?:-lf382[^\n]+?\/).test\(url.searchParams/);assert(guard);const regex=new Function('return '+guard[1])();
 for(const url of exact){assert(sw.includes(JSON.stringify(url)),url);assert(regex.test(url.split('?v=')[1]),url);}assert(!regex.test('unrelated'));
 assert(read('login.html').includes(exact[0]));assert(read('v3-connected.html').includes(exact[1]));assert(read('employee-station.html').includes(exact[4]));
});
test('combined candidate: exact employee assets survive only their own cache, never stale fallback',async()=>{
 const vm=require('node:vm');
 const entries=['supabase-login.js?v=20261128-rmb4-staff-email-rm366-nav1','v3-connected-auth.js?v=2027.4-minuit3-lf3-emp3-sess2-rm05c1-recux2-rec1-lf382-rm384r4-roomsraccord2-rm406rec1-rm366-nav1-hours-save1','service-v3-shifts.js?v=20261112-weekly1-hours-save1','v3-connected-auth.js?v=2027.4-minuit3-lf3-emp3-sess2-rm05c1-recux2-rec1-lf382-rm384r4-roomsraccord2-rm406rec1-rm366-nav1','ui/employee/rm-employee-navigation.mjs?v=rm366-nav1','ui/employee/rm-employee-manager.mjs?v=emp3-sess2-rm366-return1','ui/employee/rm-employee-station.mjs?v=sess2-rm364-rm384r2-rm366-lock1','ui/employee/rm-employee-session.mjs?v=sess2-rm366'];
 for(const scope of ['/','/RestoManager/']){
  const origin='http://localhost',listeners=new Map(),current=new Map();
  let offline=false,pending;
  const key=x=>new URL(typeof x==='string'?x:x.url,origin).href;
  vm.runInNewContext(sw,{URL,Response,caches:{open:async()=>({put:async(k,v)=>current.set(key(k),v)}),match:async(k,o)=>o?.cacheName?current.get(key(k)):(key(k).includes('?')?undefined:{old:true})},self:{location:new URL(origin),registration:{scope:origin+scope},addEventListener:(n,f)=>listeners.set(n,f)},fetch:async u=>{if(offline)throw Error('offline');return {ok:true,source:key(u)}}});
  listeners.get('install')({waitUntil:p=>{pending=p}});await pending;offline=true;
  const get=async u=>{pending=undefined;listeners.get('fetch')({request:{url:u,method:'GET',mode:'cors'},respondWith:p=>{pending=p}});return pending?await pending:null};
  for(const entry of entries){const u=origin+scope+entry;assert.equal((await get(u)).source,u);current.delete(u);assert.equal((await get(u)).type,'error',u);}
  assert.equal(await get(origin+scope+'employee-station.html?v=1'),null);
  assert.equal(await get('https://livefloor-employee-dev.onrender.com/employee-station.html'),null);
  assert.equal(await get('https://lykoybacslvmhtzftqsf.supabase.co/functions/v1/rm-employee'),null);
 }
});
