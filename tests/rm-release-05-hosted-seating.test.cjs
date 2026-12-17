'use strict';
const t=require('node:test');
const assert=require('node:assert/strict');
const {readSeatingWitness}=require('./browser/rm-release-05-hosted-seating.cjs');
t('does not overlap scoped REST operations in one authenticated context',async()=>{
 let reading=false;
 const a={async fixture(marker){assert.equal(marker,'fixture');reading=true;await Promise.resolve();reading=false;return ['restaurant'];},
  async rpc(name){assert.equal(name,'service_sync_state_v1');assert.equal(reading,false);return 'revision';}};
 const b={async fixture(marker){assert.equal(marker,'fixture');return ['reception'];}};
 assert.deepEqual(await readSeatingWitness(a,b,'fixture'),[['restaurant'],['reception'],'revision']);
});
