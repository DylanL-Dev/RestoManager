'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {SHA,HOST,requestPath,candidate}=require('./browser/rm-release-05-candidate.cjs');
const host=HOST+':2134';
test('serves allowed assets only from the runner loopback host',()=>{
 const path=(url,method='GET',h=host)=>requestPath(url,method,h,host);
 assert.equal(path('/'),'login.html');
 assert.equal(path('/service-v3-express.mjs?v=cache'),'service-v3-express.mjs');
 assert.equal(path('/ui/component.css','HEAD'),'ui/component.css');
 for(const url of ['//elsewhere/x.js','/../login.html','/%2e%2e/login.html','/.github/x.js','/tests/x.js','/supabase/x.js','/docs/x.js','/a.sql','http://external/a.js'])assert.equal(path(url),null,url);
 assert.equal(path('/login.html','POST'),null);
 assert.equal(path('/login.html','GET','unrelated.example'),null);
});
const required=['login.html','v3-connected.html','restomanager-env.js','v3-connected-auth.js','supabase-service-bridge.js','service-v3-express.mjs','sw.js'];
const oid='a'.repeat(40);
function git(head,paths=required,body='https://lykoybacslvmhtzftqsf.supabase.co'){
 return argv=>{
  if(argv[0]==='rev-parse')return head+'\n';
  if(argv[0]==='ls-tree'){
   assert.equal(argv.at(-1),SHA);
   return paths.map(p=>'100644 blob '+oid+'\t'+p+'\0').join('')+'120000 blob '+oid+'\tsymbolic.js\0';
  }
  assert.deepEqual(argv,['cat-file','blob',oid]);
  return Buffer.from(body);
 };
}
test('rejects wrong commit, missing file and wrong backend; ignores symlinks',()=>{
 assert.throws(()=>candidate('.',git('0'.repeat(40))),/inattendu/);
 assert.throws(()=>candidate('.',git(SHA,required.slice(1))),/incomplets/);
 assert.throws(()=>candidate('.',git(SHA,required,'https://incorrect.invalid')),/Cible DEV/);
 const read=candidate('.',git(SHA));
 assert.equal(read('symbolic.js'),null);
 assert.equal(read('untracked.js'),null);
 assert.ok(Buffer.isBuffer(read('login.html')));
});
