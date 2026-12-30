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

test('Hotel booking opens only on an exact server context and keeps its key while the outcome is unknown', async () => {
  const { openHotelBooking }=await import('../ui/reception-hotel/hotel-reception-booking.mjs');
  const shift={enabled:true,start:'12:00',end:'14:30'};
  const context={version:1,scope:'hotel_reception',booking:true,rights:['edit'],placement:false,tables:false,
    hours:{duration:90,weeklySchedule:null,shifts:{lunch:shift,dinner:shift}}};
  const answer=(data,ok=true)=>({booking:async()=>ok?{ok:true,data}:{ok:false,status:403}});
  for(const station of [{},answer(context,false),answer({...context,booking:false}),answer({...context,rights:[]}),
    answer({...context,rights:['admin']}),answer({...context,tables:true}),answer({...context,hours:null})]){
    assert.equal(await openHotelBooking(station),null);
  }
  const replies=[{ok:false,status:0},{ok:true,data:{ok:false,state:'stale'}},{ok:false,status:403},{ok:false,status:400}],sent=[];
  let n=0;
  const desk=await openHotelBooking({booking:async(action,input,key)=>{
    if(action==='context')return {ok:true,data:context};
    sent.push({action,input,key}); return replies.shift();
  }},{encode:({notes})=>notes,key:()=>'key-'+ ++n});
  assert.deepEqual([desk.can('edit'),desk.can('create'),desk.gateway.canNotify],[true,false,false]);
  const row={id:'r',editVersion:'v',date:'2030-01-02',time:'12:00'},request={name:'A',room:'1',guests:2,date:row.date,time:row.time};
  await assert.rejects(desk.gateway.manage('edit',row,request),{code:'UNAVAILABLE'});
  await assert.rejects(desk.gateway.manage('edit',row,request),{code:'RM001',details:'STALE_VERSION'});
  assert.deepEqual(sent.map(x=>x.key),['key-1','key-1']);
  assert.deepEqual(sent[0].input,{id:'r',version:'v',name:'A',room:'1',guests:2});
  await assert.rejects(desk.gateway.manage('edit',row,request),{code:'42501'});
  assert.equal(sent[2].key,'key-2');
  await assert.rejects(desk.gateway.manage('cancel',row),{code:'22023'});
  await assert.rejects(desk.gateway.manage('notify',row),{code:'22023'});
  assert.equal(sent.length,4);
});
