'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const path=require('node:path');
const id='aa000000-0000-4000-8000-000000000001', other='aa000000-0000-4000-8000-000000000002';
const intent={vip:true,regular:false,occasion:'birthday'};
const storage={v:1,vip:true,regular:false,occasion:'birthday'};
async function fixture({responses=[],owner=()=>true}={}){
 const {createBookingMentionsPort}=await import('../ui/add-client/booking-mentions-port.mjs');
 const calls=[];const port=createBookingMentionsPort({ownerValid:owner,rpc:async(name,args)=>{calls.push([name,args]);const next=responses.shift();if(next instanceof Error)throw next;return {data:next?.data,error:next?.error}}});
 return {port,calls};
}
test('exact capability probe, read own booking and single versioned write',async()=>{
 const {port,calls}=await fixture({responses:[{data:[]},{data:[{id,revision:0,mentions:null}]},{data:{id,revision:1,mentions:storage}}]});
 assert.equal(port.available,false);await port.probe();assert.equal(port.available,true);
 await port.write(id,intent);assert.deepEqual(calls,[
 ['guest_mentions_read_v1',{p_ids:[]}],['guest_mentions_read_v1',{p_ids:[id]}],
 ['guest_mentions_write_v1',{p_id:id,p_revision:0,p_mentions:storage}]]);
});
test('false capability or malformed probe fails closed',async()=>{
 for(const data of [null,[{id}],{}]){const {port}=await fixture({responses:[{data}]});await port.probe();assert.equal(port.available,false);await assert.rejects(port.write(id,intent));}
});
test('missing, foreign, malformed or conflicting row never writes',async()=>{
 for(const data of [[],[{id:other,revision:0,mentions:null}],[{id,revision:-1,mentions:null}],[{id,revision:0,mentions:storage}],[{id,revision:2,mentions:null}],[{id,revision:1,mentions:{...storage,regular:true}}]]){
 const {port,calls}=await fixture({responses:[{data:[]},{data}]});await port.probe();await assert.rejects(port.write(id,intent));assert.equal(calls.length,2);
 }
});
test('already persisted exact revision one does not rewrite',async()=>{
 const {port,calls}=await fixture({responses:[{data:[]},{data:[{id,revision:1,mentions:storage}]}]});await port.probe();await port.write(id,intent);assert.equal(calls.length,2);
});
test('lost response: one bounded read proves saved, never retry write',async()=>{
 const {port,calls}=await fixture({responses:[{data:[]},{data:[{id,revision:0,mentions:null}]},new Error('lost'),{data:[{id,revision:1,mentions:storage}]}]});await port.probe();await port.write(id,intent);assert.equal(calls.filter(x=>x[0].includes('write')).length,1);assert.equal(calls.length,4);
});
test('lost response unproved, no blind retry',async()=>{
 const {port,calls}=await fixture({responses:[{data:[]},{data:[{id,revision:0,mentions:null}]},new Error('lost'),{data:[{id,revision:0,mentions:null}]}]});await port.probe();await assert.rejects(port.write(id,intent));assert.equal(calls.filter(x=>x[0].includes('write')).length,1);
});
test('scope revoked before write, no new call',async()=>{
 let alive=true;const {port,calls}=await fixture({owner:()=>alive,responses:[{data:[]}]});await port.probe();alive=false;await assert.rejects(port.write(id,intent));assert.equal(calls.length,1);
});
test('invalid UUID and empty intent refused after probe',async()=>{
 const {port,calls}=await fixture({responses:[{data:[]}]});await port.probe();await assert.rejects(port.write('fiction',intent));await assert.rejects(port.write(id,{}));assert.equal(calls.length,1);
});
