const test=require('node:test'),assert=require('node:assert/strict');
const {assetResponse}=require('./asset-policy.cjs');
const ORIGIN='https://dev.livefloor.fr';
const off='<meta name="restomanager-add-client" content="off">';
const a=new Map([['v3-connected.html',Buffer.from(off)],['ui/add-client/add-client-entry.mjs',Buffer.from('js')]]);
test('exact candidate resource, query version, only unique feature meta changes',()=>{
 const doc=assetResponse(a,{url:ORIGIN+'/v3-connected.html?ajout=historique',method:'GET',on:true});
 assert.equal(doc.body.toString(),off.replace('off','on'));
 assert.equal(assetResponse(a,{url:ORIGIN+'/ui/add-client/add-client-entry.mjs?v=rmac3',method:'GET',on:true}).body.toString(),'js');
 assert.equal(assetResponse(a,{url:ORIGIN+'/v3-connected.html',method:'GET',on:false}).body.toString(),off);
});
test('no external, write, private, SW, or unlisted route',()=>{
 for(const [url,method] of [[ORIGIN+'/sw.js','GET'],[ORIGIN+'/creator.html','GET'],[ORIGIN+'/v3-connected.html','POST'],['https://other.invalid/v3-connected.html','GET'],[ORIGIN+'/%76%33-connected.html','GET']])assert.equal(assetResponse(a,{url,method,on:true}),null);
});
