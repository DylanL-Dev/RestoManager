'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const hash=x=>createHash('sha256').update(x).digest('hex');
const isUuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
function entries(dir){
 assert.ok(fs.lstatSync(dir).isDirectory());
 return fs.readdirSync(dir).sort().map(f=>{
  const p=path.join(dir,f), fd=fs.openSync(p,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  try{
   const st=fs.fstatSync(fd);
   assert.ok(st.isFile()&&st.nlink===1);
   assert.ok(st.size<=4096);
   const raw=fs.readFileSync(fd);assert.equal(raw.length,st.size);
   if(f==='.relay.lock')assert.equal(raw.length,0);
   else assert.ok(f.endsWith('.json')&&isUuid(f.slice(0,-5)));
   return {f,raw,size:st.size,mode:st.mode&0o777,evidenceHash:hash(raw)};
  }finally{fs.closeSync(fd)}
 });
}
function snapshot(dir){
 return entries(dir).map(({f,size,mode,evidenceHash})=>({f,size,mode,evidenceHash}));
}
function observe(dir,expected){
 const records=entries(dir).filter(x=>x.f!=='.relay.lock').map(({f,raw,evidenceHash})=>{
  const r=JSON.parse(raw);
  assert.ok(r&&typeof r==='object'&&!Array.isArray(r));
  assert.deepEqual(Object.keys(r).sort(),['event','id','receipt','recipient']);
  assert.ok(isUuid(r.id));assert.equal(f,r.id+'.json');
  assert.ok(['confirmed','reminder'].includes(r.event));
  assert.equal(r.receipt,'o2s-'+hash('rm015-'+r.id));assert.equal(r.recipient,'synthetic@example.test');
  return {id:r.id,event:r.event,receipt:r.receipt,evidenceHash};
 });
 const byId=new Map(records.map(r=>[r.id,r]));
 assert.equal(records.length,expected.length);
 for(const e of expected){const actual=byId.get(e.id);assert.ok(actual);assert.equal(actual.event,e.event);assert.equal(actual.receipt,e.receipt);}
 return records;
}
module.exports={observe,snapshot};
