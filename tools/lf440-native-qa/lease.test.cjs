'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {assertLease,AUTH_FROM}=require('./lease.cjs');
const env={GITHUB_RUN_ID:'123456789',GITHUB_RUN_ATTEMPT:'1',LF440_QA_LEASE_RUN:'123456789-1',LF440_QA_LEASE_FROM_MS:String(AUTH_FROM),LF440_QA_LEASE_UNTIL_MS:String(AUTH_FROM+1200000)};
test('exact valid lease',()=>assert.equal(assertLease(env,AUTH_FROM+10),true));
for(const [name,patch,now] of [
 ['expired',{},AUTH_FROM+1200000],['future',{},AUTH_FROM-1],['wrong run',{LF440_QA_LEASE_RUN:'123456780-1'},AUTH_FROM+10],['retry',{GITHUB_RUN_ATTEMPT:'2'},AUTH_FROM+10],['overrun',{LF440_QA_LEASE_UNTIL_MS:String(AUTH_FROM+1200001)},AUTH_FROM+10],['absent',{LF440_QA_LEASE_FROM_MS:''},AUTH_FROM+10],['before permission',{LF440_QA_LEASE_FROM_MS:String(AUTH_FROM-1)},AUTH_FROM+10]
])test(name,()=>assert.throws(()=>assertLease({...env,...patch},now)));
