'use strict';
const test=require('node:test'), assert=require('node:assert/strict');

test('Hotel PIN exposes only verified identity and erases it while closing', async () => {
  const { createHotelPinStation }=await import('../ui/reception-hotel/hotel-pin-station.mjs');
  const employee='24400000-0000-4000-8000-000000000001';
  const credential='a'.repeat(64), token='b'.repeat(64), code='c'.repeat(64);
  const flags={session:true,booking:false,placement:false,tables:false,install:false,release:false,admin:false,rank:false,notifications:false};
  const clock=1900000000000, expiresAt=new Date(clock+60000).toISOString();
  let permitClose=false, unsafe=false, unblock, suspend=false;
  const calls=[];
  const station=createHotelPinStation({ now:()=>clock, fetcher:async (url, init)=>{
    assert.match(url,/\/functions\/v1\/rm-hotel-reception$/);
    assert.deepEqual(init.headers,{'Content-Type':'application/json'});
    assert.equal(init.credentials,'omit');
    const {operation,...values}=JSON.parse(init.body);
    calls.push(operation);
    if(operation==='pair') { assert.equal(values.code,code); return Response.json({ok:true,credential}); }
    if(operation==='open') {
      if(suspend) await new Promise(resolve=>{unblock=resolve;});
      assert.deepEqual(values,{post:credential,employee,pin:'1234'});
      return Response.json({ok:true,token});
    }
    assert.deepEqual(values,{post:credential,token});
    if(operation==='close') return Response.json({ok:permitClose},{status:permitClose?200:503});
    return Response.json({ok:true,scope:'hotel_reception',employee:{id:employee,label:'Fictif'},expiresAt,
      rights:{...flags,tables:unsafe}});
  }});
  assert.deepEqual(await station.open(employee,'1234'),{ok:false});
  assert.deepEqual(await station.pair(code),{ok:true});
  assert.deepEqual(await station.open(employee,'1234'),{ok:true,profile:{id:employee,displayName:'Fictif',expiresAt}});
  assert.equal('token' in station,false);
  assert.deepEqual(calls,['pair','open','session']);
  unsafe=true;
  assert.equal(await station.check(),null);
  assert.equal(await station.close(),false);
  assert.equal(station.identity,null);
  assert.deepEqual(await station.open(employee,'1234'),{ok:false});
  permitClose=true;
  assert.equal(await station.close(),true);
  unsafe=false; suspend=true;
  const delayed=station.open(employee,'1234');
  assert.equal(await station.close(),false);
  unblock();
  assert.deepEqual(await delayed,{ok:false});
  assert.equal(station.identity,null);
  assert.equal(calls.at(-1),'close');
});
