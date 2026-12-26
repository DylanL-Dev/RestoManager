'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {waitForPostgresReady}=require('./postgres/rm012-support.cjs');
const init='PostgreSQL init process complete; ready for start up.';
const socketMissing={code:2,stdout:'',stderr:'psql: error: connection to server on socket failed: No such file or directory'};
const ready={code:0,stdout:'1\n',stderr:''};

test('RM012 waits for the final postgres socket after entrypoint initialization',async()=>{
 let logCount=0,probes=0,waits=0;
 await waitForPostgresReady({attempts:5,
  logs:async()=>({stdout:++logCount===1?'initial temporary server':init,stderr:''}),
  probe:async()=>++probes===1?socketMissing:ready,
  wait:async()=>{waits++}});
 assert.equal(logCount,3,'temporary server ignored and final connection checked twice');
 assert.equal(probes,2);
 assert.equal(waits,2);
});
test('RM012 fails closed if the final socket never answers the read-only probe',async()=>{
 let probes=0;
 await assert.rejects(waitForPostgresReady({attempts:3,logs:async()=>({stdout:init,stderr:''}),
  probe:async()=>{probes++;return socketMissing},wait:async()=>{}}),/Disposable PostgreSQL did not start/);
 assert.equal(probes,3);
});
