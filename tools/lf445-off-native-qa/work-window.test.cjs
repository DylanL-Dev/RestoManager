'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {remainingWork,STEP_WORK_MS,CLEANUP_RESERVE_MS}=require('./work-window.cjs');
const now=1798710000000;
test('two independent limiting clocks, exact strict boundaries',()=>{
 assert.equal(STEP_WORK_MS,840000);assert.equal(CLEANUP_RESERVE_MS,60000);
 assert.equal(remainingWork({elapsedMs:0,nowMs:now,leaseUntilMs:now+1200000}),840000);
 assert.equal(remainingWork({elapsedMs:839999,nowMs:now,leaseUntilMs:now+1200000}),1);
 assert.throws(()=>remainingWork({elapsedMs:840000,nowMs:now,leaseUntilMs:now+1200000}),/cleanup reserve/);
 assert.equal(remainingWork({elapsedMs:0,nowMs:now,leaseUntilMs:now+60001}),1);
 assert.throws(()=>remainingWork({elapsedMs:0,nowMs:now,leaseUntilMs:now+60000}),/cleanup reserve/);
 assert.throws(()=>remainingWork({elapsedMs:0,nowMs:now,leaseUntilMs:now-1}),/cleanup reserve/);
});
test('invalid elapsed/lease clocks refuse rather than granting time',()=>{
 for(const bad of [{elapsedMs:-1},{elapsedMs:NaN},{elapsedMs:Infinity},{nowMs:NaN},{leaseUntilMs:Infinity},{leaseUntilMs:now+60000.5}]){
  assert.throws(()=>remainingWork({elapsedMs:0,nowMs:now,leaseUntilMs:now+1200000,...bad}),/invalid work clock/);
 }
});
test('a later time never resets remaining work after an earlier context',()=>{
 assert.equal(remainingWork({elapsedMs:240000,nowMs:now,leaseUntilMs:now+500000}),440000);
 assert.equal(remainingWork({elapsedMs:400000,nowMs:now+160000,leaseUntilMs:now+500000}),280000);
});
