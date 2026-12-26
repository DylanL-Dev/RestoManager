const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');
test('transaction assembly requires complete exact definitions and rejects drift', async()=>{
 const {buildRoomRoutingTransaction}=await import('../service-rooms/routing-transaction.mjs');
 assert.throws(()=>buildRoomRoutingTransaction([]),/incomplete/);
 assert.throws(()=>buildRoomRoutingTransaction(Array(12).fill({schema:'public',name:'other'})),/missing/);
});
test('exact candidates have pre/postflight and inverse hash pairs with no grants',{skip:!process.env.RM384_LIVE_DEFS},async()=>{
 const {buildRoomRoutingTransaction,routingRecords}=await import('../service-rooms/routing-transaction.mjs');
 const defs=JSON.parse(fs.readFileSync(process.env.RM384_LIVE_DEFS,'utf8'));const records=routingRecords(defs);
 for(const rollback of [false,true]){
  const sql=buildRoomRoutingTransaction(defs,{rollback});assert.equal(sql,fs.readFileSync(require('node:path').join(__dirname, '../supabase/proposals/rm-service-rooms/room-state-routing.'+(rollback?'ROLLBACK':'PROPOSAL')+'.sql'),'utf8'));assert.match(sql,/^--[^\n]*\nbegin;/);assert.match(sql,/commit;\n$/);assert.match(sql,/q\.oid is null/);assert.match(sql,/p\.proacl is distinct from q\.proacl/);assert.match(sql,/n\.nspacl is distinct from q\.nspacl/);assert.match(sql,/state <> 'open'/);assert.doesNotMatch(sql,/^\s*(grant|revoke|set role)\b/im);
  for(const d of records)assert.ok(sql.includes((rollback?d.original:d.candidate).trimEnd()));
 }
 const modified=structuredClone(defs);modified[0].definition+='\n';assert.throws(()=>buildRoomRoutingTransaction(modified),/hash drift/);
});
