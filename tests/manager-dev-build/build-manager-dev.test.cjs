'use strict';
// Unit tests of build-only perimeter/output checks. No external service.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const {allowed,validateManifest,validateProduct,verifyBlobs,outputPaths,acquireLock,installStage}=require('../../scripts/build-manager-dev.cjs');
const spec=require('../../scripts/manager-dev-assets.json');
const root=fs.realpathSync(path.resolve(__dirname,'../..'));
const head=spawnSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).stdout.trim();
const clone=()=>JSON.parse(JSON.stringify(spec));
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
test('exact manifest, strict asset paths and 337 count',()=>{
 assert.equal(validateManifest(spec).length,337);
 for(const p of ["lfcdfr2/service-v3-screens.js","lfcdfr2/v3-connected-auth.js","lfcdfr2/v3-supabase-booking.js"])assert.equal(allowed(p),true,p);
 for(const p of ["lfcdfr3/service-v3-express.mjs","lfcdfr3/service-v3-screens.js"])assert.equal(allowed(p),true,p);
 for(const p of ['lfcdfr3/README.md','lfcdfr3/fake.js','lfcdfr3/nested/service-v3-screens.js','lfcdfr2/README.md','lfcdfr2/fake.js','lfcdfr2/nested/service-v3-screens.js','docs/guide.md','tests/check.js','supabase/proposals/x.sql','scripts/tool.js','deployment/config.json','package.json','README.md','vendor/README.md','../index.html','/index.html','.git/config','asset/.env','ui/../package.json','service-rooms/server-raccord.mjs','service-rooms/release-bundle.mjs','v3-mobile-verification-20261109.html'])assert.equal(allowed(p),false,p);
});
test('refuse bad count, duplicate, extra field, unsafe path and invalid digest',()=>{
 for(const mutate of [m=>m.files.pop(),m=>m.files[1]=m.files[0],m=>m.extra=true,m=>m.files[0].file='docs/test.js',m=>m.files[0].sha256='x']){
  const m=clone();mutate(m);assert.throws(()=>validateManifest(m));
 }
});
test('exact committed product tree accepts three additions and one pinned QA replacement, historical source alone denied',()=>{
 validateProduct(root,head);
 assert.throws(()=>validateProduct(root,spec.sourceCommit));
});
test('reject any mutation of the exact QA perimeter test and exclude all build-only tools',()=>{
 fixture(tmp=>{
  const qa='tests/cdf-b3b-manager.test.cjs',env={...process.env,GIT_INDEX_FILE:path.join(tmp,'index')};
  function git(args,input){const r=spawnSync('git',['-C',root,...args],{env,input,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim()}
  git(['read-tree',head]);
  const changed=git(['hash-object','-w','--stdin'],fs.readFileSync(path.join(root,qa),'utf8')+'\n');
  git(['update-index','--cacheinfo','100644,'+changed+','+qa]);
  assert.throws(()=>validateProduct(root,git(['write-tree'])),/QA perimeter test changed/);
 });
 for(const f of ['scripts/build-manager-dev.cjs','scripts/manager-dev-assets.json','tests/manager-dev-build/build-manager-dev.test.cjs','tests/cdf-b3b-manager.test.cjs'])assert.equal(allowed(f),false,f);
});
test('actual blob digest and mode fail closed',()=>{
 const x=spec.files[0];assert.equal(verifyBlobs(root,head,[x]).length,1);
 assert.throws(()=>verifyBlobs(root,head,[{...x,sha256:'0'.repeat(64)}]));
 assert.throws(()=>verifyBlobs(root,head,[{...x,blob:'0'.repeat(40)}]));
 assert.throws(()=>verifyBlobs(root,head,[{...x,mode:x.mode==='100644'?'100755':'100644'}]));
});
function fixture(fn){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'lf-manager-output-test-'));
 try{fn(tmp)}finally{fs.rmSync(tmp,{recursive:true,force:true})}
}
const bytes=Buffer.from('local synthetic');
const expected=[{file:'index.html',bytes:bytes.length,sha256:hash(bytes)}];
test('fixed output rejects aliases, symlinks and unowned pre-existing directory',()=>{
 fixture(tmp=>{fs.mkdirSync(path.join(tmp,'alien'));fs.symlinkSync(path.join(tmp,'alien'),path.join(tmp,'dist'));assert.throws(()=>outputPaths(tmp,expected));});
 fixture(tmp=>{fs.mkdirSync(path.join(tmp,'dist'));fs.mkdirSync(path.join(tmp,'alien'));fs.symlinkSync(path.join(tmp,'alien'),path.join(tmp,'dist','manager-dev'));assert.throws(()=>outputPaths(tmp,expected));});
 fixture(tmp=>{fs.mkdirSync(path.join(tmp,'dist'));fs.mkdirSync(path.join(tmp,'dist','manager-dev'));assert.throws(()=>outputPaths(tmp,expected));});
 fixture(tmp=>{fs.mkdirSync(path.join(tmp,'dist'));fs.writeFileSync(path.join(tmp,'alien'),'LF-MANAGER-DEV-BUILD-OWNED-v1\n');fs.symlinkSync(path.join(tmp,'alien'),path.join(tmp,'dist','.manager-dev-owner'));assert.throws(()=>outputPaths(tmp,expected));});
});
test('owned output requires exact file inventory/bytes and no symlinks',()=>{
 fixture(tmp=>{const p=outputPaths(tmp,expected);fs.mkdirSync(p.out,{mode:0o755});fs.chmodSync(p.out,0o755);fs.writeFileSync(p.marker,'LF-MANAGER-DEV-BUILD-OWNED-v1\n');
 fs.writeFileSync(path.join(p.out,'index.html'),bytes);fs.chmodSync(path.join(p.out,'index.html'),0o644);assert.deepEqual(outputPaths(tmp,expected),p);
 fs.writeFileSync(path.join(p.out,'index.html'),'wrong');assert.throws(()=>outputPaths(tmp,expected));
 fs.writeFileSync(path.join(p.out,'index.html'),bytes);fs.writeFileSync(path.join(p.out,'extra.txt'),'x');assert.throws(()=>outputPaths(tmp,expected));
 fs.unlinkSync(path.join(p.out,'extra.txt'));fs.unlinkSync(path.join(p.out,'index.html'));fs.symlinkSync(p.marker,path.join(p.out,'index.html'));assert.throws(()=>outputPaths(tmp,expected));});
});
test('CLI rejects arbitrary output argument before build',()=>{
 const r=spawnSync(process.execPath,[path.join(root,'scripts/build-manager-dev.cjs'),'/tmp/arbitrary-output'],{encoding:'utf8'});assert.notEqual(r.status,0);assert.match(r.stderr,/Output path is fixed/);
});

test('exclusive build lock preserves other owner and releases only own inode',()=>{
 fixture(tmp=>{
  const release=acquireLock(tmp),lock=path.join(tmp,'dist','.manager-dev-build.lock'),st=fs.lstatSync(lock);
  assert.throws(()=>acquireLock(tmp),/EEXIST/);assert.equal(fs.lstatSync(lock).ino,st.ino);
  release();assert.ok(!fs.existsSync(lock));
  const release2=acquireLock(tmp);
  fs.renameSync(lock,lock+'.original');fs.writeFileSync(lock,'other');
  assert.throws(()=>release2(),/ownership changed/);assert.equal(fs.readFileSync(lock,'utf8'),'other');
 });
});
test('existing output never replaced, refused stage preserves both owners; modes enforced',()=>{
 fixture(tmp=>{
  const p=outputPaths(tmp,expected);fs.mkdirSync(p.out,{mode:0o755});fs.chmodSync(p.out,0o755);
  fs.writeFileSync(p.marker,'LF-MANAGER-DEV-BUILD-OWNED-v1\n');
  const f=path.join(p.out,'index.html');fs.writeFileSync(f,bytes);fs.chmodSync(f,0o644);
  const stage=fs.mkdtempSync(path.join(p.dist,'.manager-dev-stage-'));fs.writeFileSync(path.join(stage,'index.html'),'staged');
  assert.throws(()=>installStage(stage,p.out),/refusing to replace/);
  assert.equal(fs.readFileSync(f,'utf8'),bytes.toString());assert.equal(fs.readFileSync(path.join(stage,'index.html'),'utf8'),'staged');
  fs.chmodSync(f,0o600);assert.throws(()=>outputPaths(tmp,expected),/0644/);fs.chmodSync(f,0o644);
  fs.chmodSync(p.out,0o700);assert.throws(()=>outputPaths(tmp,expected),/0755/);
 });
});
test('no-clobber installation moves only fresh same-parent stage',()=>{
 fixture(tmp=>{
  const p=outputPaths(tmp,expected),stage=fs.mkdtempSync(path.join(p.dist,'.manager-dev-stage-'));
  fs.chmodSync(stage,0o755);fs.writeFileSync(path.join(stage,'index.html'),bytes);fs.chmodSync(path.join(stage,'index.html'),0o644);
  const inode=fs.lstatSync(stage).ino;installStage(stage,p.out);
  assert.ok(!fs.existsSync(stage));assert.equal(fs.lstatSync(p.out).ino,inode);assert.equal(fs.readFileSync(path.join(p.out,'index.html'),'utf8'),bytes.toString());
 });
});
