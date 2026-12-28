import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,writeFile,rm,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createQaServer,prepareAssets} from './qa-server.mjs';
const candidate='b6ab3861eaf9ede0e6ac830f1e95852beb489347';
const gitblob=data=>createHash('sha1').update('blob '+Buffer.byteLength(data)+'\0').update(data).digest('hex');
const hash=value=>createHash('sha256').update(value).digest('hex');
const login='<html>Login</html>';
const html='<meta name="restomanager-channel" content="dev"><meta name="restomanager-add-client" content="off"><p>exact</p>';
const manifest={candidate,files:[{path:'login.html',sha:gitblob(login)},{path:'v3-connected.html',sha:gitblob(html)}]};
async function fixture(fn){
 const dir=await mkdtemp(join(tmpdir(),'lf413qa-'));
 await writeFile(join(dir,'login.html'),login);await writeFile(join(dir,'v3-connected.html'),html);
 try{await fn(dir)}finally{await rm(dir,{recursive:true,force:true})}
}
test('candidate exact, fail closed for bad hashes, symlink or unrelated routes',async()=>fixture(async dir=>{
 const a=await prepareAssets(dir,manifest);
 assert.equal(a.get('v3-connected.html').toString(),html);
 await assert.rejects(prepareAssets(dir,{...manifest,files:[{path:'login.html',sha:'0'.repeat(40)}]}),/parity/i);
 await symlink(join(dir,'login.html'),join(dir,'copy.js'));
 await assert.rejects(prepareAssets(dir,{...manifest,files:[{path:'copy.js',sha:gitblob(login)}]}),/regular/i);
 for (const path of ['../login.html','creator.html','admin-auth.js','sw.js','supabase/functions/index.ts','.env','docs/private.md']){
  await assert.rejects(prepareAssets(dir,{...manifest,files:[{path,sha:gitblob(login)}]}),/forbidden/i);
 }
}));
test('protected QA serves exact OFF, only meta ON for authorised query, repli and safety headers, nothing else',async()=>fixture(async dir=>{
 const assets=await prepareAssets(dir,manifest);
 const basic='LF413-fixture:fictional-only';
 const app=createQaServer(assets,hash(basic),candidate);
 await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+app.address().port;
 const headers={Authorization:'Basic '+Buffer.from(basic).toString('base64')};
 try{
  assert.equal((await fetch(origin+'/healthz')).status,200);
  assert.equal((await fetch(origin+'/v3-connected.html?qa-add-client=on')).status,401);
  assert.equal((await fetch(origin+'/v3-connected.html',{headers:{Authorization:'Basic '+Buffer.from('bad').toString('base64')}})).status,401);
  const off=await fetch(origin+'/v3-connected.html',{headers});
  assert.equal(await off.text(),html);
  assert.equal(off.headers.get('cache-control'),'no-store');
  assert.equal(off.headers.get('x-robots-tag'),'noindex, nofollow');
  assert.equal(off.headers.get('x-livefloor-qa-candidate'),candidate);
  assert.equal(off.headers.get('x-livefloor-qa-variant'),'off');
  const on=await fetch(origin+'/v3-connected.html?qa-add-client=on&ajout=historique',{headers});
  assert.equal(on.headers.get('x-livefloor-qa-variant'),'on');
  assert.equal(await on.text(),html.replace('restomanager-add-client" content="off','restomanager-add-client" content="on'));
  assert.equal(await (await fetch(origin+'/v3-connected.html?qa-add-client=off',{headers})).text(),html);
  for (const path of ['/creator.html','/admin-auth.js','/sw.js','/.env','/supabase/migrations/test.sql','/docs/README.md','/%76%33-connected.html']){
   assert.equal((await fetch(origin+path,{headers})).status,404,path);
  }
  assert.equal((await fetch(origin+'/v3-connected.html',{method:'POST',headers})).status,405);
  assert.equal((await fetch(origin+'/v3-connected.html',{method:'HEAD',headers})).status,200);
  const invalid=createQaServer(assets,'bad',candidate);
  await new Promise(resolve=>invalid.listen(0,'127.0.0.1',resolve));
  try{assert.equal((await fetch('http://127.0.0.1:'+invalid.address().port+'/v3-connected.html',{headers})).status,503)}finally{await new Promise(r=>invalid.close(r))}
 }finally{await new Promise(r=>app.close(r))}
}));
test('secondary private QA digest is additive, expires precisely, missing primary still fails closed',async()=>fixture(async dir=>{
 const assets=await prepareAssets(dir,manifest),primary='fixture:original',secondary='lfqa:fixture-temporary';
 let clock=Date.parse('2026-12-28T20:52:59Z');
 const app=createQaServer(assets,hash(primary),candidate,hash(secondary),()=>clock);
 await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+app.address().port;
 const get=(credential,path='/v3-connected.html')=>fetch(origin+path,{headers:{Authorization:'Basic '+Buffer.from(credential).toString('base64')}});
 try{
  assert.equal((await get(primary)).status,200);
  assert.equal((await get(secondary)).status,200);
  assert.equal((await get('lfqa:bad')).status,401);
  assert.equal((await get(secondary,'/creator.html')).status,404);
  assert.equal((await get(secondary,'/sw.js')).status,404);
  clock=Date.parse('2026-12-28T20:53:00Z');
  assert.equal((await get(secondary)).status,401);
  assert.equal((await get(primary)).status,200);
  const invalid=createQaServer(assets,'bad',candidate,hash(secondary),()=>0);
  await new Promise(resolve=>invalid.listen(0,'127.0.0.1',resolve));
  try{assert.equal((await fetch('http://127.0.0.1:'+invalid.address().port+'/v3-connected.html',{headers:{Authorization:'Basic '+Buffer.from(secondary).toString('base64')}})).status,503)}finally{await new Promise(r=>invalid.close(r))}
 }finally{await new Promise(r=>app.close(r))}
}));
