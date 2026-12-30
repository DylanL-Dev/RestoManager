const test=require('node:test'),assert=require('node:assert/strict');
const {assetResponse}=require('./asset-policy.cjs');
const ORIGIN='https://dev.livefloor.fr';
const off='<meta name="restomanager-add-client" content="off">';
const on=off.replace('off','on');
const a=new Map([['v3-connected.html',Buffer.from(on)],['ui/add-client/add-client-entry.mjs',Buffer.from('js')]]);
test('exact candidate resource, query version, immutable active feature flag',()=>{
 const doc=assetResponse(a,{url:ORIGIN+'/v3-connected.html?ajout=historique',method:'GET',on:true});
 assert.equal(doc.body.toString(),on);
 assert.equal(assetResponse(a,{url:ORIGIN+'/ui/add-client/add-client-entry.mjs?v=rmac3',method:'GET',on:true}).body.toString(),'js');
 assert.equal(assetResponse(a,{url:ORIGIN+'/v3-connected.html',method:'GET',on:false}).body.toString(),on);
});
test('no external, write, private, SW, or unlisted route',()=>{
 for(const [url,method] of [[ORIGIN+'/sw.js','GET'],[ORIGIN+'/creator.html','GET'],[ORIGIN+'/v3-connected.html','POST'],['https://other.invalid/v3-connected.html','GET'],[ORIGIN+'/%76%33-connected.html','GET']])assert.equal(assetResponse(a,{url,method,on:true}),null);
});

test('inactive candidate rejected without alteration',()=>assert.throws(()=>assetResponse(new Map([['v3-connected.html',Buffer.from(off)]]),{url:ORIGIN+'/v3-connected.html',method:'GET',on:true}),/Feature flag mismatch/));
