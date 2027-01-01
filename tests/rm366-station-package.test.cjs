'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {ASSETS,stationOrigin,buildStation}=require('../scripts/build-rm366-station.cjs');
const root=path.resolve(__dirname,'..');
const candidate='https://station-livefloor-dev.example.invalid';
test('exclusive station package: exact origin and 48 assets, no manager login, SW, or secrets',()=>{
 const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'rm366-station-test-')),out=path.join(scratch,'dist');
 try{
  const result=buildStation({source:root,output:out,origin:candidate});
  // LF-CDF-01 raccord : +5 modules du Poste (station OFF, importés à la demande) ⇒ 48.
  assert.equal(ASSETS.length,48);assert.equal(result.files.length,49);
  assert.deepEqual(result.files.map(x=>x.path).sort(),[...ASSETS,'robots.txt'].sort());
  assert.equal(result.requiredHeaders['Cache-Control'],'no-store');
  assert.match(result.requiredHeaders['Content-Security-Policy'],/frame-ancestors 'none'/);
  const html=fs.readFileSync(path.join(out,'employee-station.html'),'utf8');
  assert.match(html,/name="rm-station-origin" content="https:\/\/station-livefloor-dev\.example\.invalid"/);
  assert.match(html,/name="rm-manager-origin" content="https:\/\/dev\.livefloor\.fr"/);
  assert.match(html,/<title>Poste du service · LiveFloor<\/title>/);
  assert.match(result.assetVersion,/^[a-f0-9]{20}$/);
  // LF366 : interface actuelle par défaut, V2 seulement sur demande explicite, imports versionnés.
  assert.equal(result.ui,'classic');assert.match(html,/name="rm-employee-ui" content="classic"/);
  const next=buildStation({source:root,output:path.join(scratch,'v2'),origin:candidate,ui:'v2'});
  assert.equal(next.ui,'v2');assert.match(fs.readFileSync(path.join(scratch,'v2','employee-station.html'),'utf8'),/name="rm-employee-ui" content="v2"/);
  assert.match(fs.readFileSync(path.join(scratch,'v2','ui/employee/rm-employee-station.mjs'),'utf8'),new RegExp(`import\\('\\.\\./employee-v2/station-v2\\.mjs\\?v=stn2&station=${next.assetVersion}'\\)`));
  assert.throws(()=>buildStation({source:root,output:path.join(scratch,'autre'),origin:candidate,ui:'autre'}),/Unknown station interface/);
  assert.ok(html.includes(`&amp;station=${result.assetVersion}"`));
  assert.ok(html.includes(`href="ui/tokens.css?station=${result.assetVersion}"`));
  const module=asset=>fs.readFileSync(path.join(out,asset),'utf8');
  assert.match(module('ui/employee/rm-employee-station.mjs'),new RegExp(`import\\('\\./rm-employee-floor\\.mjs\\?[^']+&station=${result.assetVersion}'\\)`));
  assert.match(module('ui/employee/rm-employee-floor.mjs'),new RegExp(`from '\\.\\./\\.\\./rm-livefloor\\.js\\?[^']+&station=${result.assetVersion}'`));
  assert.match(module('service-v3-express.mjs'),new RegExp(`new URL\\('\\./service-v3-express\\.css\\?[^']+&station=${result.assetVersion}'`));
  assert.equal(buildStation({source:root,output:path.join(scratch,'repeat'),origin:candidate}).assetVersion,result.assetVersion);
  const copied=path.join(scratch,'source');
  for(const asset of ASSETS){
   const dest=path.join(copied,asset);
   fs.mkdirSync(path.dirname(dest),{recursive:true});
   fs.copyFileSync(path.join(root,asset),dest);
  }
  fs.appendFileSync(path.join(copied,'rm-livefloor.js'),'\n// fixture with changed transitive module\n');
  const updated=buildStation({source:copied,output:path.join(scratch,'updated'),origin:candidate});
  assert.notEqual(updated.assetVersion,result.assetVersion);
  assert.ok(fs.readFileSync(path.join(scratch,'updated','employee-station.html'),'utf8').includes(`&amp;station=${updated.assetVersion}"`));
  for(const name of ['v3-connected.html','login.html','sw.js','restomanager-env.js','app-release.json','manifest.json','.git','index.html'])assert.equal(fs.existsSync(path.join(out,name)),false,name);
  assert.match(fs.readFileSync(path.join(out,'robots.txt'),'utf8'),/Disallow: \//);
  assert.throws(()=>buildStation({source:root,output:out,origin:candidate}),/already exists/);
 }finally{fs.rmSync(scratch,{recursive:true,force:true})}
});
test('refuse unsafe, manager, laboratory, path and lookalike origins, exact HTTPS marker required',async()=>{
 for(const raw of ['http://station.example.invalid','https://dev.livefloor.fr','https://restomanager-v3-supabase-integration.onrender.com','https://restomanager-employee-qa-dev.onrender.com','https://a.github.io','https://station.example.invalid/path','https://station.example.invalid/','https://login@station.example.invalid','https://localhost'])assert.throws(()=>stationOrigin(raw));
 assert.equal(stationOrigin(candidate),candidate);
 const {stationOriginAllowed}=await import('../ui/employee/rm-employee-session.mjs');
 const doc=value=>({querySelector:()=>value===null?null:{content:value}});
 assert.equal(stationOriginAllowed(doc(candidate),{origin:candidate,protocol:'https:'}),true);
 for(const origin of [candidate+'.attacker.invalid','https://dev.livefloor.fr','https://restomanager-employee-qa-dev.onrender.com'])assert.equal(stationOriginAllowed(doc(candidate),{origin,protocol:'https:'}),false);
 assert.equal(stationOriginAllowed(doc(candidate),{origin:candidate,protocol:'http:'}),false);
 assert.equal(stationOriginAllowed(doc('nonsense'),{origin:candidate,protocol:'https:'}),false);
 assert.equal(stationOriginAllowed(doc(null),{origin:'https://existing-lab.example.invalid',protocol:'https:'}),true,'legacy QA entry remains supported');
});
const source=fs.readFileSync(path.join(root,'ui/employee/rm-employee-station.mjs'),'utf8');
const redeemSource=source.slice(source.indexOf('async function redeem(candidate)'),source.indexOf('  if (closing.pending()) {clearSession()'));
function build(src,{startPost=null,online=true,session=null,shown='visible',closing=false}={}){
 let factory=new Function("startPost","net","startSession","shown","startClosing",`
 let post=startPost,session=startSession,pending=false,generation=0,tab='restaurant',message='',isOnline=net,isClosing=startClosing,calls=0,shows=0,selects=0,writes=[],resolves=[];
 const postKey='post',switchKey='switch';
 const crypto={randomUUID:()=> 'dummy-switch-uuid'};
 const document={visibilityState:shown};
 const localStorage={setItem:(k,v)=>writes.push([k,v])};
 const closing={pending:()=>isClosing};
 const online=()=>isOnline;
 const olderResponse=expected=>expected!==generation;
 const closeBefore=async next=>{session=null;generation++;await next();};
 const request=async()=>{calls++;return await new Promise((resolve,reject)=>resolves.push({resolve,reject}));};
 const showPairing=()=>shows++;
 const chooseProfileList=async()=>{selects++;};
 ${src}
 return {redeem,snapshot:()=>({post,session,pending,generation,tab,message,calls,shows,selects,writes:[...writes]}),
  finish:r=>resolves.shift()?.resolve(r),reject:()=>resolves.shift()?.reject(Error('mock')),
  changePost:p=>{post=p;generation++;},newSession:s=>{session=s;generation++;},
  offline:()=>{isOnline=false;generation++;},hide:()=>{document.visibilityState='hidden';generation++;},startClosing:()=>{isClosing=true;generation++;}};
 `);return factory(startPost,online,session,shown,closing)
}
const code='1'.repeat(64),cred='2'.repeat(64),newer='3'.repeat(64);
test('pairing code success, invalid input, denial and malformed credential',async()=>{
 let f=build(redeemSource),p=f.redeem(code);f.finish({ok:true,credential:cred});await p;
 assert.equal(f.snapshot().post,cred);assert.equal(f.snapshot().writes.length,2);assert.equal(f.snapshot().selects,1);
 f=build(redeemSource);await f.redeem('malformed');assert.equal(f.snapshot().calls,0);
 for(const result of [{ok:false,code:'denied'},{ok:true,credential:'bad'}]){f=build(redeemSource);p=f.redeem(code);f.finish(result);await p;assert.equal(f.snapshot().post,null);assert.equal(f.snapshot().writes.length,0);assert.equal(f.snapshot().shows,1)}
});
test('late association response never overwrites a different post, session, closing or hidden/offline tab',async()=>{
 for(const action of [f=>f.changePost(newer),f=>f.newSession('other-session'),f=>f.startClosing(),f=>f.hide(),f=>f.offline()]){
  const f=build(redeemSource);const p=f.redeem(code);action(f);f.finish({ok:true,credential:cred});await p;
  assert.equal(f.snapshot().writes.length,0);assert.notEqual(f.snapshot().post,cred);assert.equal(f.snapshot().pending,false)
 }
});
test('pairing single-flight, immediate offline and failed network never automatically retry',async()=>{
 let f=build(redeemSource),p=f.redeem(code),q=f.redeem(code);f.finish({ok:true,credential:cred});await Promise.all([p,q]);assert.equal(f.snapshot().calls,1);
 f=build(redeemSource,{online:false});await f.redeem(code);assert.equal(f.snapshot().calls,0);
 f=build(redeemSource);p=f.redeem(code);f.reject();await p;assert.equal(f.snapshot().pending,false);assert.equal(f.snapshot().writes.length,0);assert.equal(f.snapshot().calls,1);
});
