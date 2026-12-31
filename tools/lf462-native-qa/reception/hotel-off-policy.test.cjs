'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {checkOffHTML,hotelForbidden,ackPath,claimPath}=require('./hotel-off-policy.cjs');
const {BACKEND}=require('./guard.cjs');
const {assetResponse,ORIGIN}=require('./asset-policy.cjs');
const html='<meta name="restomanager-hotel-reception" content="off">\n<meta name="restomanager-hotel-post" content="off">';
test('exact two OFF flags, no duplicate/on/missing',()=>{
 assert.doesNotThrow(()=>checkOffHTML(html));
 for(const input of [html.replace('off','on'),html.split('\n')[0],html+'\n'+html,html+'\n<meta content="on" name="restomanager-hotel-reception">'])assert.throws(()=>checkOffHTML(input),/exact OFF/);
});
test('hotel destination denied regardless HTTP method/query, no authenticated station/modules',()=>{
 for(const method of ['GET','POST','OPTIONS','DELETE','PATCH'])for(const tail of ['','?x=1'])assert.equal(hotelForbidden(new URL(BACKEND+'/functions/v1/rm-hotel-reception'+tail),{method}),true);
 for(const p of ['/ui/reception-hotel/hotel-pin-station.mjs','/reception-hotel-dev.html'])assert.equal(hotelForbidden(new URL(ORIGIN+p)),true);
 assert.equal(hotelForbidden(new URL(ORIGIN+'/reception-hotel-dev.html'),{authenticated:false}),false);
 assert.equal(hotelForbidden(new URL(BACKEND+'/functions/v1/rm-hotel-reception'),{authenticated:false}),true);
 assert.equal(hotelForbidden(new URL(ORIGIN+'/v3-connected.html')),false);
 assert.equal(ackPath,'/rest/v1/rpc/reception_mark_notifications_read_v1');assert.equal(claimPath,'/rest/v1/rpc/express_claims_v2');
});
test('asset route denies external, OPTIONS, sw and non-exact OFF station',()=>{
 const assets=new Map([['reception-hotel-dev.html',Buffer.from(html)],['sw.js',Buffer.from('x')]]);
 assert.equal(assetResponse(assets,{url:ORIGIN+'/sw.js',method:'GET'}),null);
 assert.equal(assetResponse(assets,{url:BACKEND+'/reception-hotel-dev.html',method:'GET'}),null);
 assert.equal(assetResponse(assets,{url:ORIGIN+'/reception-hotel-dev.html',method:'OPTIONS'}),null);
 assert.equal(assetResponse(assets,{url:ORIGIN+'/reception-hotel-dev.html',method:'GET'}).status,200);
 assert.throws(()=>assetResponse(new Map([['reception-hotel-dev.html',Buffer.from(html.replace('off','on'))]]),{url:ORIGIN+'/reception-hotel-dev.html',method:'GET'}),/exact OFF/);
});
