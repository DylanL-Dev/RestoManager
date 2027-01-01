'use strict';
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {randomUUID,createHash}=require('node:crypto');
const {observe,snapshot}=require('./observe-spool.cjs');
const [spool,phpRunner]=process.argv.slice(2);
assert.ok(spool&&phpRunner);
const hash=x=>createHash('sha256').update(x).digest('hex');
const job=event=>{const id=randomUUID();return {id,event,receipt:'o2s-'+hash('rm015-'+id),recipient:'synthetic@example.test'}};
const a=job('confirmed'),b=job('reminder');
function invoke(r,success){
 const before=success?null:snapshot(spool);
 const x=spawnSync(phpRunner,[spool],{input:JSON.stringify(r),encoding:'utf8',timeout:30000});
 assert.equal(x.error,undefined);
 assert.equal(x.signal,null);
 if(success){
  assert.equal(x.status,0);
  assert.equal(x.stdout,'PASS synthetic persisted acceptance\n');
  assert.equal(x.stderr,'');
 }else{
  assert.equal(x.status,2);
  assert.equal(x.stdout,'');
  assert.equal(x.stderr,'FAIL synthetic relay request\n');
  assert.deepEqual(snapshot(spool),before,'refusal must not change any spool file bytes/size/mode');
 }
}
assert.deepEqual(observe(spool,[]),[]);
invoke({...a,recipient:'real.invalid'},false);assert.deepEqual(observe(spool,[]),[]);
invoke(a,true);observe(spool,[a]);
invoke(a,false);observe(spool,[a]);
invoke({...b,receipt:'bad'},false);observe(spool,[a]);
invoke(b,true);const evidence=observe(spool,[a,b]);
assert.equal(evidence.length,2);
assert.ok(evidence.every(e=>/^[0-9a-f]{64}$/.test(e.evidenceHash)));
console.log('PASS synthetic PHP acceptance, observed file evidence, exact duplicate rejection and two receipts (not P01, not actual delivery or crash durability)');
