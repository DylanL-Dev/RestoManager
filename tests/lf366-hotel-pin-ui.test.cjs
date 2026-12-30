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

const memory = () => { const map=new Map(); return {getItem:k=>map.get(k)??null,setItem:(k,v)=>{map.set(k,String(v));},removeItem:k=>{map.delete(k);},dump:()=>JSON.stringify([...map])}; };
const scopeTag='a'.repeat(64), shift={enabled:true,start:'12:00',end:'14:30'};
const bookingContext={version:1,scope:'hotel_reception',scope_tag:scopeTag,booking:true,rights:['create','edit','cancel'],placement:false,tables:false,
  hours:{duration:90,weeklySchedule:null,shifts:{lunch:shift,dinner:shift}}};
const uuidOf=n=>'36600000-0000-4000-8000-'+String(n).padStart(12,'0');
async function bookingDesk(storage,answers,extra={}){
  const { openHotelBooking }=await import('../ui/reception-hotel/hotel-reception-booking.mjs');
  const sent=[],settled=[]; let n=extra.from??0;
  const desk=await openHotelBooking({booking:async(action,input,key)=>{
    if(action==='context')return {ok:true,data:{...bookingContext,...extra.context}};
    sent.push({action,input,key}); return answers.shift()?.(key)??{ok:false,status:0};
  }},{encode:({notes})=>notes,key:()=>uuidOf(++n),storage,onSettled:issue=>settled.push(issue)});
  return {desk,sent,settled};
}
const reply=data=>()=>({ok:true,data}), lost=()=>({ok:false,status:0}), status=code=>()=>({ok:false,status:code});
const saved={id:'r1',date:'2030-01-02',time:'12:00',status:'reserved'};
const recorded=(operation,reservation=saved)=>reply({ok:true,state:'recorded',operation,reservation});
const demand={name:'Client fictif',room:'101',guests:2,date:'2030-01-02',time:'12:00',notes:'Allergie fictive'};

test('Hotel booking opens only on an exact server context and with a usable local trace', async () => {
  const { openHotelBooking }=await import('../ui/reception-hotel/hotel-reception-booking.mjs');
  const answer=(data,ok=true)=>({booking:async()=>ok?{ok:true,data}:{ok:false,status:403}});
  for(const station of [{},answer(bookingContext,false),...[{booking:false},{rights:[]},{rights:['admin']},{tables:true},{hours:null},{scope_tag:undefined}]
    .map(change=>answer({...bookingContext,...change}))])assert.equal(await openHotelBooking(station,{storage:memory()}),null);
  assert.ok(await openHotelBooking(answer(bookingContext),{storage:memory()}));
  for(const storage of [{getItem(){throw Error('bloqué');}},{getItem:()=>'{illisible'}])assert.equal(await openHotelBooking(answer(bookingContext),{storage}),null);
  // Trace impossible au moment d'écrire : rien ne part.
  const full={getItem:()=>null,setItem(){throw Error('plein');},removeItem(){}}, {desk,sent}=await bookingDesk(full,[]);
  await assert.rejects(desk.gateway.confirm(demand),{code:'ERROR'});
  assert.equal(sent.length,0);
});

test('Hotel booking verifies a lost response before any new write and never re-sends blindly', async () => {
  const storage=memory(), {desk,sent,settled}=await bookingDesk(storage,[lost,lost,recorded('create'),recorded('create'),reply({ok:true,reservation:{...saved,id:'r2'}})]);
  await assert.rejects(desk.gateway.confirm(demand),{code:'UNAVAILABLE'});
  const first=sent[0].key;
  assert.equal(storage.dump().includes(first),true);
  assert.doesNotMatch(storage.dump(),/fictif|101|Allergie|2030/,'aucune donnée client locale');
  await assert.rejects(desk.gateway.confirm({...demand,room:'102'}),{code:'UNAVAILABLE'},'issue inconnue : aucune autre écriture');
  assert.deepEqual(sent.map(x=>x.action),['create','settle']);
  assert.deepEqual(await desk.gateway.confirm(demand),{ok:true,reservation:saved},'retrouvée, non renvoyée');
  assert.deepEqual(sent.map(x=>[x.action,x.key]),[['create',first],['settle',first],['settle',first],['settle',first]]);
  assert.equal(settled[0].state,'recorded'); assert.equal(storage.dump(),'[]');
  assert.equal((await desk.gateway.confirm({...demand,room:'103'})).reservation.id,'r2');
  assert.equal(sent.at(-1).action,'create'); assert.notEqual(sent.at(-1).key,first);
});

test('Hotel booking never answers a new identical request with a booking cancelled since', async () => {
  const {desk,sent}=await bookingDesk(memory(),[lost,recorded('create'),recorded('create',{...saved,status:'cancelled'}),reply({ok:true,reservation:{...saved,id:'r3'}})]);
  await assert.rejects(desk.gateway.confirm(demand));
  assert.equal(await desk.verify(),true);
  assert.equal((await desk.gateway.confirm(demand)).reservation.id,'r3');
  assert.deepEqual(sent.map(x=>x.action),['create','settle','settle','create']);
});

test('Hotel booking settles after reload, keeps another venue apart and clears only certain refusals', async () => {
  const storage=memory(), first=await bookingDesk(storage,[lost]);
  const row={id:'r',editVersion:'v',date:'2030-01-02',time:'12:00'};
  await assert.rejects(first.desk.gateway.manage('cancel',row),{code:'UNAVAILABLE'});
  const elsewhere=await bookingDesk(storage,[],{context:{scope_tag:'b'.repeat(64)}});
  assert.equal(await elsewhere.desk.verify(),true); assert.equal(elsewhere.sent.length,0); assert.equal(elsewhere.desk.elsewhere(),true);
  const reloaded=await bookingDesk(storage,[reply({ok:true,state:'void'}),reply({ok:false,state:'stale'}),status(403),status(400),status(503)],{from:10});
  assert.equal(await reloaded.desk.verify(),true);
  assert.deepEqual(reloaded.sent,[{action:'settle',input:{},key:uuidOf(1)}]); assert.equal(reloaded.settled[0].state,'void');
  await assert.rejects(reloaded.desk.gateway.manage('cancel',row),{code:'RM001'});
  await assert.rejects(reloaded.desk.gateway.manage('cancel',row),{code:'42501'});
  await assert.rejects(reloaded.desk.gateway.manage('cancel',row),{code:'22023'});
  assert.equal(storage.dump(),'[]','refus certains : rien à vérifier');
  await assert.rejects(reloaded.desk.gateway.manage('cancel',row),{code:'UNAVAILABLE'});
  assert.notEqual(storage.dump(),'[]','503 : issue inconnue');
  await assert.rejects(reloaded.desk.gateway.manage('notify',row),{code:'22023'});
});

test('Hotel station reports a write interrupted by a lock as unknown, never as refused', async () => {
  const { createHotelPinStation }=await import('../ui/reception-hotel/hotel-pin-station.mjs');
  let release; const employee=uuidOf(77), rights={session:true}; for(const k of ['booking','placement','tables','install','release','admin','rank','notifications'])rights[k]=false;
  const station=createHotelPinStation({fetcher:async(_,options)=>{
    const {operation}=JSON.parse(options.body);
    const data={pair:{ok:true,credential:'a'.repeat(64)},open:{ok:true,token:'b'.repeat(64)},close:{ok:true},
      session:{ok:true,scope:'hotel_reception',employee:{id:employee,label:'Agent fictif'},expiresAt:new Date(Date.now()+60000).toISOString(),rights}}[operation];
    if(operation==='booking')await new Promise(resolve=>{release=resolve;});
    return Response.json(data??{ok:true,data:{ok:true}});
  }});
  await station.pair('c'.repeat(64)); assert.equal((await station.open(employee,'1234')).ok,true);
  const flying=station.booking('create',{},uuidOf(5));
  await new Promise(resolve=>setImmediate(resolve));
  await station.close(); release();
  assert.deepEqual(await flying,{ok:false,status:0});
});
