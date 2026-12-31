'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const express=fs.readFileSync(path.join(root,'service-v3-express.mjs'),'utf8');
const coup=fs.readFileSync(path.join(root,'rm-coupdefeu.js'),'utf8');
const choose=express.match(/^ +if\(action==='choose'\)\{[\s\S]*?(?=^ +if\(action==='placement-mode')/m)?.[0];assert.ok(choose);
const delayed=coup.match(/^  document\.addEventListener\('click', e => \{\n    if \(!e\.target\.closest\?\.\('#rmExpress \.rmExpressOptions[\s\S]*?^  \}, true\);/m)?.[0];
function execute(scenario){let active,focusCount=0,scrollCount=0,callback,timers=[];const title={id:'rmExpressTitle'},tile={id:'',dataset:{focusKey:'choose-4'},closest(){return this}},install={id:'',dataset:{action:'install'},disabled:scenario==='disabled',closest:()=>scenario==='hidden'?{}:null,getClientRects:()=>scenario==='zero'?[]:[{}],focus(){active=this;focusCount++},scrollIntoView(){scrollCount++}};const doc={addEventListener(_,fn){callback=fn;},get activeElement(){return active;}};active=tile;if(delayed){new Function('document','$','visible','setTimeout',delayed)(doc,()=>install,()=>true,fn=>timers.push(fn));callback({target:tile});}
const result=new Function('scenario','install',`let selectedId='a',scope='tenant',selectedTable=null,selectedPlan=null,open=true,busy=false,employee=scenario==='employee';const action='choose',value='4',snapshot=()=>({}),canPreview=()=>true,placementPreview=()=>({ok:scenario!=='invalid',message:'bad'}),message=()=>{},$=()=>install;let updates=0;function update(){updates++;if(scenario==='stale') selectedPlan=null;if(scenario==='scope')scope='other';if(scenario==='owner')selectedId='b';if(scenario==='closed')open=false;}function handle(){${choose}update();}handle();return {updates,selectedTable,hasPlan:!!selectedPlan};`)(scenario,install);const immediate=active===install;active=title;while(timers.length)timers.shift()();return {...result,immediate,after:active.id,focusCount,scrollCount};}
for(const scenario of ['valid','invalid','stale','scope','owner','closed','disabled','hidden','zero','employee'])test('Express focus: '+scenario,()=>{const v=execute(scenario);assert.equal(v.after,'rmExpressTitle');assert.equal(v.updates,1);assert.equal(v.immediate,scenario==='valid');assert.equal(v.focusCount,scenario==='valid'?1:0);assert.equal(v.scrollCount,scenario==='valid'?1:0);});
test('Express focus: current exact imports cached and old bytes cannot be substituted',async()=>{
 const vm=require('node:vm');
 const suffix='-lfexpressfocus1',worker=fs.readFileSync(path.join(root,'sw.js'),'utf8');
 const refs=new Set();
 for(const file of ['v3-connected.html','employee-station.html','service-v3-screens.js','ui/employee/rm-employee-station.mjs']){
  const content=fs.readFileSync(path.join(root,file),'utf8');
  for(const [,value] of content.matchAll(/['"]((?:[\w.-]+\/)*[\w.-]+\.(?:mjs|js)\?v=[\w.-]+-lfexpressfocus1)['"]/g)){
   const ref=file.endsWith('.html')?value:path.posix.normalize(path.posix.join(path.posix.dirname(file),value));
   refs.add(ref);assert.ok(fs.existsSync(path.join(root,ref.split('?')[0])),ref);
  }
 }
 assert.equal(refs.size,5);assert.match(worker,/const CACHE='[^']+-coupdefeu2027-4-lfexpressfocus1-/);
 for(const ref of refs)assert.ok(worker.includes(JSON.stringify(ref)),ref);
 for(const scope of ['/','/RestoManager/']){
  const origin='http://localhost',listeners=new Map(),current=new Map();let offline=false,pending;
  const key=x=>new URL(typeof x==='string'?x:x.url,origin).href;
  vm.runInNewContext(worker,{URL,Response,caches:{open:async()=>({put:async(k,v)=>current.set(key(k),v)}),match:async(k,o)=>o?.cacheName?current.get(key(k)):(key(k).includes('?')?undefined:{old:true})},self:{location:new URL(origin),registration:{scope:origin+scope},addEventListener:(n,f)=>listeners.set(n,f)},fetch:async u=>{if(offline)throw Error('offline');return {ok:true,source:key(u)}}});
  listeners.get('install')({waitUntil:p=>{pending=p}});await pending;offline=true;
  const get=async u=>{pending=undefined;listeners.get('fetch')({request:{url:u,method:'GET',mode:'cors'},respondWith:p=>{pending=p}});return pending?await pending:null};
  for(const entry of refs){const url=origin+scope+entry;assert.equal((await get(url)).source,url);current.delete(url);assert.equal((await get(url)).type,'error',url);}
 }
});
