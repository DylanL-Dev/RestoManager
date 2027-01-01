'use strict';
// Build-only Manager DEV static artifact. No network, runtime rewrites or hosted operations.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const BASE='136a1a524d199e2a0e8738a69831ec0ee4d8184e';
const TREE='272c10ef0569ec4da4d38dc061fe2348770f1a87';
const ADDED=Object.freeze(['scripts/build-manager-dev.cjs','scripts/manager-dev-assets.json','tests/manager-dev-build/build-manager-dev.test.cjs']);
const MARKER='LF-MANAGER-DEV-BUILD-OWNED-v1\n';
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const keys=(o,k)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===k.slice().sort().join(',');
function git(root,args,env={}){
 const r=spawnSync('git',['-C',root,...args],{env:{...Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.startsWith('GIT_'))),...env},maxBuffer:32*1024*1024});
 if(r.status!==0)throw Error('Git source operation failed');
 return r.stdout;
}
function allowed(f){
 if(typeof f!=='string'||f.startsWith('/')||f.includes('\\')||f.split('/').some(v=>!v||v==='..'||v==='.'||v.startsWith('.')))return false;
 if(f==='RestoManager/index.html')return true;
 if(f.startsWith('lfcdfr2/'))return ["lfcdfr2/service-v3-screens.js","lfcdfr2/v3-connected-auth.js","lfcdfr2/v3-supabase-booking.js"].includes(f);
 if(/^service-rooms\//.test(f))return ['capacity.mjs','policy.mjs','placement-scope.mjs','placement-projection.mjs','employee-placement-projection.mjs'].includes(f.slice(14));
 if(f.startsWith('ui/'))return /\.(?:html|css|m?js)$/.test(f);
 if(f.startsWith('reservation/'))return f==='reservation/runtime.json'||/\.(?:html|css|m?js|svg)$/.test(f);
 if(f.startsWith('asset/'))return /\.(?:png|svg|txt)$/.test(f);
 if(f.startsWith('vendor/'))return /\.(?:m?js|txt)$/.test(f)&&f.split('/').length===2;
 if(f.includes('/'))return false;
 if(['v3-mobile-verification-20261109.html','package.json','package-lock.json','README.md','AGENTS.md','CLAUDE.md'].includes(f))return false;
 return ['app-release.json','manifest.json','rm017-runtime.json'].includes(f)||/\.(?:html|css|m?js|png|svg|webmanifest)$/.test(f);
}
function validateManifest(m){
 assert.ok(keys(m,['schema','sourceCommit','sourceTree','files']));
 assert.equal(m.schema,1);assert.equal(m.sourceCommit,BASE);assert.equal(m.sourceTree,TREE);
 assert.ok(Array.isArray(m.files)&&m.files.length===335);
 const seen=new Set();
 for(const x of m.files){
  assert.ok(keys(x,['file','sha256','bytes','mode','blob']));
  assert.ok(allowed(x.file),'Outside Manager DEV perimeter');
  assert.ok(!seen.has(x.file),'Duplicate Manager DEV path');seen.add(x.file);
  assert.match(x.sha256,/^[a-f0-9]{64}$/);assert.match(x.blob,/^[a-f0-9]{40}$/);
  assert.ok(['100644','100755'].includes(x.mode));
  assert.ok(Number.isSafeInteger(x.bytes)&&x.bytes>=0&&x.bytes<=24*1024*1024);
 }
 return m.files;
}
function validateProduct(root,head){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lf-manager-index-'));
 const env={GIT_INDEX_FILE:path.join(dir,'index')};
 try{
  for(const f of ADDED)assert.match(git(root,['ls-tree',head,'--',f]).toString(),/^100(?:644|755) blob [a-f0-9]{40}\t/,'Build-only path absent');
  git(root,['read-tree',head],env);
  git(root,['update-index','--force-remove','--',...ADDED],env);
  assert.equal(git(root,['write-tree'],env).toString().trim(),TREE,'Product tree changed: reconcile explicit manifest first');
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
}
function verifyBlobs(root,head,files){
 return files.map(x=>{
  const entry=git(root,['ls-tree',head,'--',x.file]).toString().trim();
  assert.equal(entry,x.mode+' blob '+x.blob+'\t'+x.file,'Unexpected source blob/mode');
  const bytes=git(root,['show',head+':'+x.file]);
  assert.equal(bytes.length,x.bytes);assert.equal(hash(bytes),x.sha256,'Unexpected source digest');
  return {file:x.file,bytes};
 });
}
function stat(p){try{return fs.lstatSync(p)}catch(e){if(e.code==='ENOENT')return null;throw e}}
function regular(p){const s=stat(p);assert.ok(s?.isFile()&&s.nlink===1&&!s.isSymbolicLink(),'Not regular owned file');return s}
function directory(p){const s=stat(p);assert.ok(s?.isDirectory()&&!s.isSymbolicLink()&&fs.realpathSync(p)===p,'Aliased or non-directory output');return s}
function walk(p,base=p){
 directory(p);
 return fs.readdirSync(p).sort().flatMap(name=>{
  const f=path.join(p,name),s=stat(f);assert.ok(s&&!s.isSymbolicLink(),'Symlink in existing artifact');
  if(s.isDirectory())return walk(f,base);
  regular(f);return [path.relative(base,f).split(path.sep).join('/')];
 });
}
function ensureDist(root){
 assert.equal(fs.realpathSync(root),root);
 const dist=path.join(root,'dist');
 if(!stat(dist)){try{fs.mkdirSync(dist,{mode:0o755})}catch(e){if(e.code!=='EEXIST')throw e}}
 directory(dist);
 return dist;
}
function acquireLock(root){
 const dist=ensureDist(root),lock=path.join(dist,'.manager-dev-build.lock');
 const fd=fs.openSync(lock,'wx',0o600);
 const owned=fs.fstatSync(fd);
 try{directory(dist)}catch(e){fs.closeSync(fd);throw e}
 return ()=>{
  try{
   const current=stat(lock);
   assert.ok(current?.isFile()&&!current.isSymbolicLink()&&current.ino===owned.ino&&current.dev===owned.dev,'Build lock ownership changed');
   fs.unlinkSync(lock);
  }finally{fs.closeSync(fd)}
 };
}
function verifyModes(p,base=p){
 const s=directory(p);assert.equal(s.mode&0o777,0o755,'Artifact directory mode must be 0755');
 for(const name of fs.readdirSync(p)){
  const f=path.join(p,name),st=stat(f);
  assert.ok(st&&!st.isSymbolicLink());
  if(st.isDirectory())verifyModes(f,base);
  else assert.equal(regular(f).mode&0o777,0o644,'Artifact file mode must be 0644');
 }
}
function outputPaths(root,files){
 const dist=ensureDist(root),out=path.join(dist,'manager-dev'),marker=path.join(dist,'.manager-dev-owner');
 if(stat(marker)){regular(marker);assert.equal(fs.readFileSync(marker,'utf8'),MARKER,'Unknown output marker')}
 if(stat(out)){
  directory(out);regular(marker);assert.equal(fs.readFileSync(marker,'utf8'),MARKER);
  verifyModes(out);
  const known=new Map(files.map(x=>[x.file,x]));
  const old=walk(out);assert.equal(old.length,files.length,'Existing output does not match approved artifact');
  for(const p of old){
   const x=known.get(p);assert.ok(x,'Existing output outside approved manifest');
   const raw=fs.readFileSync(path.join(out,p));assert.equal(raw.length,x.bytes);assert.equal(hash(raw),x.sha256);
  }
 }
 return {dist,out,marker};
}
function installStage(stage,out){
 // GNU mv no-clobber, same parent filesystem; never Node rename over an existing directory.
 const source=directory(stage),parent=path.dirname(out);
 directory(parent);assert.equal(path.dirname(stage),parent);assert.equal(source.dev,fs.statSync(parent).dev);
 assert.ok(!stat(out),'Output appeared: refusing to replace it');
 const r=spawnSync('/usr/bin/mv',['--no-clobber','--no-target-directory','--',stage,out],{encoding:'utf8'});
 if(r.status!==0)throw Error('No-clobber installation failed');
 assert.ok(!stat(stage),'Destination appeared: no-clobber preserved it');
 const installed=directory(out);
 assert.equal(installed.ino,source.ino);assert.equal(installed.dev,source.dev);
}
function build(root){
 assert.equal(fs.realpathSync(root),root);
 const head=git(root,['rev-parse','HEAD']).toString().trim();
 validateProduct(root,head);
 const m=JSON.parse(git(root,['show',head+':scripts/manager-dev-assets.json']).toString());
 const files=validateManifest(m),contents=verifyBlobs(root,head,files);
 const release=acquireLock(root);
 try{
  const {dist,out,marker}=outputPaths(root,files);
  if(stat(out)){
   console.log('PASS Manager DEV explicit artifact already exact (unchanged); no cleanup.');
   return;
  }
  const stage=fs.mkdtempSync(path.join(dist,'.manager-dev-stage-'));
  const ownedStage=directory(stage);
  try{
   for(const x of contents){
    const target=path.join(stage,x.file);
    fs.mkdirSync(path.dirname(target),{recursive:true,mode:0o755});
    for(let d=path.dirname(target);d!==stage;d=path.dirname(d))fs.chmodSync(d,0o755);
    fs.writeFileSync(target,x.bytes,{flag:'wx',mode:0o644});fs.chmodSync(target,0o644);
   }
   fs.chmodSync(stage,0o755);
   assert.deepEqual(walk(stage).sort(),files.map(x=>x.file).sort());
   verifyModes(stage);
   const recheck=outputPaths(root,files);assert.deepEqual(recheck,{dist,out,marker});
   assert.ok(!stat(out),'Output appeared; do not replace');
   if(!stat(marker))fs.writeFileSync(marker,MARKER,{flag:'wx',mode:0o600});
   installStage(stage,out);
   outputPaths(root,files);
  }finally{
   const current=stat(stage);
   if(current){
    assert.ok(current.isDirectory()&&!current.isSymbolicLink()&&current.dev===ownedStage.dev&&current.ino===ownedStage.ino,'Stage ownership changed');
    fs.rmSync(stage,{recursive:true,force:false}); // only this build's still-owned temporary staging
   }
  }
 }finally{release()}

 console.log('PASS Manager DEV explicit artifact '+files.length+' files; no runtime rewrite.');
}
if(require.main===module){
 assert.equal(process.argv.length,2,'Output path is fixed; no arguments accepted');
 build(fs.realpathSync(path.resolve(__dirname,'..')));
}
module.exports={allowed,validateManifest,validateProduct,verifyBlobs,outputPaths,acquireLock,installStage,build};
