'use strict';
const {test}=require('node:test');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto');
const {observe,snapshot}=require('./observe-spool.cjs');
const hash=x=>createHash('sha256').update(x).digest('hex');
test('observer reads exact observed bytes and rejects tampering/extra entries',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lf452-observer-fixture-'));
 try{
  const id=randomUUID(),r={id,event:'confirmed',receipt:'o2s-'+hash('rm015-'+id),recipient:'synthetic@example.test'};
  assert.deepEqual(observe(dir,[]),[]);
  const p=path.join(dir,id+'.json'), raw=JSON.stringify(r)+'\n';fs.writeFileSync(p,raw);
  assert.deepEqual(observe(dir,[r]),[{id,event:'confirmed',receipt:r.receipt,evidenceHash:hash(raw)}]);
  assert.throws(()=>observe(dir,[]));
  fs.writeFileSync(p,JSON.stringify({...r,receipt:'wrong'}));
  assert.throws(()=>observe(dir,[r]));
  fs.writeFileSync(p,JSON.stringify({...r,extra:true}));assert.throws(()=>observe(dir,[r]));
  fs.writeFileSync(p,JSON.stringify({...r,event:'other'}));assert.throws(()=>observe(dir,[r]));
  fs.writeFileSync(p,JSON.stringify({...r,recipient:'wrong@example.test'}));assert.throws(()=>observe(dir,[r]));
  fs.writeFileSync(p,raw); const lock=path.join(dir,'.relay.lock');
  fs.mkdirSync(lock);assert.throws(()=>observe(dir,[r]));assert.throws(()=>snapshot(dir));fs.rmdirSync(lock);
  fs.symlinkSync(p,lock);assert.throws(()=>observe(dir,[r]));fs.unlinkSync(lock);
  fs.writeFileSync(lock,'x');assert.throws(()=>snapshot(dir));fs.writeFileSync(lock,'');
  const before=snapshot(dir);fs.writeFileSync(p,raw+' ');assert.notDeepEqual(snapshot(dir),before);
  fs.writeFileSync(p,raw);fs.writeFileSync(path.join(dir,'.pending-invalid'),'x');
  assert.throws(()=>observe(dir,[r]));
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
});
