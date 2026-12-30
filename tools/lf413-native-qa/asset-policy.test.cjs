const test=require('node:test'),assert=require('node:assert/strict');
const {assetResponse}=require('./asset-policy.cjs');
const ORIGIN='https://dev.livefloor.fr';
const off='<meta name="restomanager-tables-v2" content="off">';
const on=off.replace('off','on');
const add='<meta name="restomanager-add-client" content="on">';
const original=off+add;
const a=new Map([['v3-connected.html',Buffer.from(original)],['ui/tables-v2/tables-entry.mjs',Buffer.from('js')]]);
test('candidate OFF verified; explicit browser-only variant changes just Tables manager flag',()=>{
 const response=(url,on)=>assetResponse(a,{url:ORIGIN+url,method:'GET',on});
 assert.equal(response('/v3-connected.html',true).body.toString(),on+add);
 assert.equal(response('/v3-connected.html?tables=historique',true).body.toString(),on+add);
 assert.equal(response('/v3-connected.html?tables=on',false).body.toString(),original);
 assert.equal(a.get('v3-connected.html').toString(),original);
 assert.equal(response('/ui/tables-v2/tables-entry.mjs?v=rmtv1',true).body.toString(),'js');
});
test('no external, write, private, SW, station or unlisted route',()=>{
 for(const [url,method] of [[ORIGIN+'/sw.js','GET'],[ORIGIN+'/employee-station.html','GET'],[ORIGIN+'/creator.html','GET'],[ORIGIN+'/v3-connected.html','POST'],['https://other.invalid/v3-connected.html','GET'],[ORIGIN+'/%76%33-connected.html','GET']])assert.equal(assetResponse(a,{url,method,on:true}),null);
});
test('refuse already-active, missing, duplicated or contradictory flag',()=>{
 for(const html of [on+add,off,off+off+add,off+on+add])assert.throws(()=>assetResponse(new Map([['v3-connected.html',Buffer.from(html)]]),{url:ORIGIN+'/v3-connected.html',method:'GET',on:true}),/Feature flag mismatch/);
});
