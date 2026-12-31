'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {assertLease,AUTH_FROM,AUTH_UNTIL}=require('./lease.cjs');
const env={GITHUB_RUN_ID:'123456789',GITHUB_RUN_ATTEMPT:'1',LF445_OFF_QA_LEASE_RUN:'123456789-1',LF445_OFF_QA_LEASE_FROM_MS:String(AUTH_FROM),LF445_OFF_QA_LEASE_UNTIL_MS:String(AUTH_UNTIL)};
if(Number.isFinite(AUTH_FROM)&&Number.isFinite(AUTH_UNTIL))test('exact valid lease',()=>assert.equal(assertLease(env,AUTH_FROM+10),true));
else test('dormant lease cannot be opened, even by exact-looking run',()=>assert.throws(()=>assertLease({...env,LF445_OFF_QA_LEASE_FROM_MS:'1798710000000',LF445_OFF_QA_LEASE_UNTIL_MS:'1798710010000'},1798710000001)));
for(const [name,patch,now] of [
 ['expired',{},AUTH_UNTIL],['future',{},AUTH_FROM-1],['wrong run',{LF445_OFF_QA_LEASE_RUN:'123456780-1'},AUTH_FROM+10],['retry',{GITHUB_RUN_ATTEMPT:'2'},AUTH_FROM+10],['overrun',{LF445_OFF_QA_LEASE_UNTIL_MS:String(AUTH_FROM+1200001)},AUTH_FROM+10],['absent',{LF445_OFF_QA_LEASE_FROM_MS:''},AUTH_FROM+10],['before permission',{LF445_OFF_QA_LEASE_FROM_MS:String(AUTH_FROM-1)},AUTH_FROM+10]
])test(name,()=>assert.throws(()=>assertLease({...env,...patch},now)));
