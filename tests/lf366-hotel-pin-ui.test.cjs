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

const memory = () => { const map=new Map(); return {get length(){return map.size;},key:i=>[...map.keys()][i]??null,getItem:k=>map.get(k)??null,setItem:(k,v)=>{map.set(k,String(v));},removeItem:k=>{map.delete(k);},dump:()=>JSON.stringify([...map])}; };
// Verrou du navigateur : exclusif par nom, commun aux onglets d'un même profil de navigateur.
const browserLocks = () => { const tails=new Map(); return {async request(name,{signal},work){
  const before=tails.get(name)??Promise.resolve(); let release; tails.set(name,before.then(()=>new Promise(done=>{release=done;})));
  await before; if(signal.aborted){release();throw signal.reason;} try{return await work();}finally{release();}
}}; };
const scopeTag='a'.repeat(64), shift={enabled:true,start:'12:00',end:'14:30'};
const bookingContext={version:1,scope:'hotel_reception',scope_tag:scopeTag,booking:true,rights:['create','edit','cancel'],placement:false,tables:false,
  hours:{duration:90,weeklySchedule:null,shifts:{lunch:shift,dinner:shift}}};
const uuidOf=n=>'36600000-0000-4000-8000-'+String(n).padStart(12,'0');
let tickets=0;
async function bookingDesk(storage,answers,extra={}){
  const { openHotelBooking }=await import('../ui/reception-hotel/hotel-reception-booking.mjs');
  const sent=[],settled=[];
  const desk=await openHotelBooking({booking:async(action,input,key)=>{
    if(action==='context')return {ok:true,data:{...bookingContext,...extra.context}};
    if(action==='ticket')return extra.ticket?.()??{ok:true,data:{ok:true,key:uuidOf(++tickets)}};
    sent.push({action,input,key}); return await answers.shift()?.(key)??{ok:false,status:0};
  }},{encode:({notes})=>notes,storage,locks:extra.locks??browserLocks(),onSettled:issue=>settled.push(issue)});
  return {desk,sent,settled,actions:()=>sent.map(x=>x.action)};
}
const reply=data=>()=>({ok:true,data}), lost=()=>({ok:false,status:0}), status=code=>()=>({ok:false,status:code});
const saved={id:'r1',date:'2030-01-02',time:'12:00',status:'reserved'};
const recorded=(operation,reservation=saved)=>reply({ok:true,state:'recorded',operation,reservation});
const demand={name:'Client fictif',room:'101',guests:2,date:'2030-01-02',time:'12:00',notes:'Allergie fictive'};

test('Hotel booking opens only on an exact server context, a usable local trace and a cross-tab lock', async () => {
  const { openHotelBooking }=await import('../ui/reception-hotel/hotel-reception-booking.mjs');
  const locks=browserLocks(), answer=(data,ok=true)=>({booking:async()=>ok?{ok:true,data}:{ok:false,status:403}});
  for(const station of [{},answer(bookingContext,false),...[{booking:false},{rights:[]},{rights:['admin']},{tables:true},{hours:null},{scope_tag:undefined}]
    .map(change=>answer({...bookingContext,...change}))])assert.equal(await openHotelBooking(station,{storage:memory(),locks}),null);
  assert.ok(await openHotelBooking(answer(bookingContext),{storage:memory(),locks}));
  for(const storage of [{get length(){throw Error('bloqué');}},{getItem:()=>null}])assert.equal(await openHotelBooking(answer(bookingContext),{storage,locks}),null);
  assert.equal(await openHotelBooking(answer(bookingContext),{storage:memory(),locks:{}}),null,'sans exclusion entre onglets : consultation');
  // Trace impossible, ticket perdu ou mal formé : rien ne part.
  const full={length:0,key:()=>null,getItem:()=>null,setItem(){throw Error('plein');},removeItem(){}};
  for(const [storage,ticket,code] of [[full,undefined,'ERROR'],[memory(),lost,'UNAVAILABLE'],[memory(),reply({ok:true,key:'x'}),'ERROR']]){
    const {desk,sent}=await bookingDesk(storage,[],{ticket});
    await assert.rejects(desk.gateway.confirm(demand),{code});
    assert.equal(sent.length,0);
  }
});

test('Hotel booking verifies a lost response before any new write and never re-sends blindly', async () => {
  const storage=memory(), {desk,sent,settled,actions}=await bookingDesk(storage,[lost,lost,recorded('create'),recorded('create'),reply({ok:true,reservation:{...saved,id:'r2'}})]);
  await assert.rejects(desk.gateway.confirm(demand),{code:'UNAVAILABLE'});
  const first=sent[0].key;
  assert.equal(storage.dump().includes(first),true);
  assert.doesNotMatch(storage.dump(),/fictif|101|Allergie|2030/,'aucune donnée client locale');
  await assert.rejects(desk.gateway.confirm({...demand,room:'102'}),{code:'UNAVAILABLE'},'issue inconnue : aucune autre écriture');
  assert.deepEqual(actions(),['create','settle']);
  assert.deepEqual(await desk.gateway.confirm(demand),{ok:true,reservation:saved},'retrouvée, non renvoyée');
  assert.deepEqual(sent.map(x=>[x.action,x.key]),[['create',first],['settle',first],['settle',first],['settle',first]]);
  assert.equal(settled[0].state,'recorded'); assert.equal(storage.dump(),'[]');
  assert.equal((await desk.gateway.confirm({...demand,room:'103'})).reservation.id,'r2');
  assert.equal(sent.at(-1).action,'create'); assert.notEqual(sent.at(-1).key,first);
});

test('Hotel booking never answers a new identical request with a booking cancelled since', async () => {
  const {desk,actions}=await bookingDesk(memory(),[lost,recorded('create'),recorded('create',{...saved,status:'cancelled'}),reply({ok:true,reservation:{...saved,id:'r3'}})]);
  await assert.rejects(desk.gateway.confirm(demand));
  assert.equal(await desk.verify(),true);
  assert.equal((await desk.gateway.confirm(demand)).reservation.id,'r3');
  assert.deepEqual(actions(),['create','settle','settle','create']);
});

test('Hotel booking stays blocked after an unproven outcome, across reloads and tabs, until its own profile acknowledges', async () => {
  const storage=memory(), unknown=reply({ok:true,state:'unknown'}), one=await bookingDesk(storage,[lost,unknown]);
  await assert.rejects(one.desk.gateway.confirm(demand));
  const key=one.sent[0].key;
  for(let i=0;i<3;i++)await assert.rejects(one.desk.gateway.confirm({...demand,room:String(110+i)}),{code:'UNAVAILABLE'});
  assert.deepEqual([one.actions(),one.settled[0].state,one.desk.unproven()],[['create','settle'],'unknown',[key]],'rien de renvoyé');
  assert.equal(storage.dump(),JSON.stringify([['lf366-hotel-pending-v1:'+key,scopeTag+':unknown']]),'clé, repère et mention seulement');
  // Rechargement ou second onglet : toujours bloqué. Un collègue n'est pas bloqué et ne peut pas acquitter.
  const reloaded=await bookingDesk(storage,[reply({ok:true,reservation:saved})]);
  assert.equal(await reloaded.desk.verify(),true);
  await assert.rejects(reloaded.desk.gateway.manage('cancel',{id:'r',editVersion:'v'}),{code:'UNAVAILABLE'});
  assert.equal(reloaded.sent.length,0);
  const colleague=await bookingDesk(storage,[reply({ok:true,reservation:saved})],{context:{scope_tag:'b'.repeat(64)}});
  assert.deepEqual([colleague.desk.unproven(),colleague.desk.elsewhere()],[[],true]);
  colleague.desk.acknowledge([key]); await colleague.desk.gateway.confirm(demand);
  reloaded.desk.acknowledge([]); reloaded.desk.acknowledge([uuidOf(999)]);
  assert.deepEqual(reloaded.desk.unproven(),[key],'seulement ce qui a été montré');
  reloaded.desk.acknowledge([key]);
  assert.equal(storage.dump(),'[]');
  assert.equal((await reloaded.desk.gateway.confirm(demand)).reservation.id,'r1');
  // Mention impossible à garder : la trace d'origine reste et rien n'est débloqué.
  const stuck=memory(), set=stuck.setItem; const two=await bookingDesk(stuck,[lost,unknown]);
  await assert.rejects(two.desk.gateway.confirm(demand));
  stuck.setItem=()=>{throw Error('plein');};
  await assert.rejects(two.desk.gateway.confirm(demand),{code:'UNAVAILABLE'});
  assert.equal(stuck.dump().includes(two.sent[0].key),true); stuck.setItem=set;
});

test('Another profile editing its traces during the scan never hides an unproven operation', async () => {
  const other='b'.repeat(64), slot='lf366-hotel-pending-v1:';
  // Juste après la lecture d'une position, un autre onglet retire l'entrée déjà lue : les suivantes reculent.
  const shifting=(entries,times)=>{const base=memory(); for(const [k,v] of entries)base.setItem(k,v); let left=times;
    return Object.create(base,{length:{get:()=>base.length},key:{value:i=>{const name=base.key(i);if(left>0&&name&&!name.endsWith(uuidOf(1))){left--;base.removeItem(name);}return name;}},base:{value:base}});};
  const mine=[slot+uuidOf(1),scopeTag+':unknown'], foreign=n=>[slot+uuidOf(700+n),other], alien=n=>['autre-'+n,'x'];
  for(const before of [[foreign(1)],[foreign(1),foreign(2)],[alien(1),alien(2)],[alien(1),foreign(1)]]){
    const storage=shifting([...before,mine],0), {desk,sent}=await bookingDesk(storage,[reply({ok:true,reservation:saved})]);
    const live=shifting([...before,mine],before.length);
    const {createPendingOperations}=await import('../ui/reception-hotel/hotel-reception-pending.mjs');
    assert.deepEqual(createPendingOperations(live).all(),[{key:uuidOf(1),scope:scopeTag,unknown:true}]);
    await assert.rejects(desk.gateway.confirm(demand),{code:'UNAVAILABLE'}); assert.equal(sent.length,0);
  }
  // Journal qui ne se stabilise jamais : rien ne part, rien n'est annoncé vérifié, aucun acquittement.
  const base=memory(), {desk,sent}=await bookingDesk(base,[reply({ok:true,reservation:saved})]);
  base.setItem(...mine); let n=0; const key=base.key;
  base.key=i=>{if(i===0)base.setItem(slot+uuidOf(800+n++),other);return key(i);};
  await assert.rejects(desk.gateway.confirm(demand),{code:'UNAVAILABLE'});
  assert.equal(await desk.verify(),false); assert.throws(()=>desk.unproven(),{code:'UNAVAILABLE'}); assert.throws(()=>desk.acknowledge([uuidOf(1)]));
  assert.equal(sent.length,0); base.key=key;
  assert.deepEqual(desk.unproven(),[uuidOf(1)]);
});

test('Hotel booking settles after reload, keeps another profile apart and clears only certain refusals', async () => {
  const storage=memory(), first=await bookingDesk(storage,[lost]);
  const row={id:'r',editVersion:'v',date:'2030-01-02',time:'12:00'};
  await assert.rejects(first.desk.gateway.manage('cancel',row),{code:'UNAVAILABLE'});
  const colleague=await bookingDesk(storage,[reply({ok:true,reservation:saved})],{context:{scope_tag:'b'.repeat(64)}});
  assert.equal(await colleague.desk.verify(),true); assert.equal(colleague.sent.length,0); assert.equal(colleague.desk.elsewhere(),true);
  await colleague.desk.gateway.confirm(demand);
  assert.equal(storage.dump().includes(first.sent[0].key),true,'la trace du collègue survit');
  const reloaded=await bookingDesk(storage,[reply({ok:true,state:'void'}),reply({ok:false,state:'stale'}),status(403),status(400),status(503)]);
  assert.equal(await reloaded.desk.verify(),true);
  assert.deepEqual(reloaded.sent,[{action:'settle',input:{},key:first.sent[0].key}]); assert.equal(reloaded.settled[0].state,'void');
  await assert.rejects(reloaded.desk.gateway.manage('cancel',row),{code:'RM001'});
  await assert.rejects(reloaded.desk.gateway.manage('cancel',row),{code:'42501'});
  await assert.rejects(reloaded.desk.gateway.manage('cancel',row),{code:'22023'});
  assert.equal(storage.dump(),'[]','refus certains : rien à vérifier');
  await assert.rejects(reloaded.desk.gateway.manage('cancel',row),{code:'UNAVAILABLE'});
  assert.notEqual(storage.dump(),'[]','503 : issue inconnue');
  await assert.rejects(reloaded.desk.gateway.manage('notify',row),{code:'22023'});
});

test('Two tabs keep both traces, never settle a write in flight and never repeat a settled one', async () => {
  const storage=memory(), locks=browserLocks(); let answer; const flying=new Promise(resolve=>{answer=resolve;});
  const one=await bookingDesk(storage,[()=>flying,recorded('create'),recorded('create')],{locks}), two=await bookingDesk(storage,[recorded('create'),lost],{locks});
  const writing=one.desk.gateway.confirm(demand); writing.catch(()=>{});
  while(!one.sent.length)await new Promise(resolve=>setImmediate(resolve));
  const checking=two.desk.verify();
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(two.sent.length,0,'l’autre onglet attend la fin de l’écriture');
  answer({ok:false,status:0});
  await assert.rejects(writing,{code:'UNAVAILABLE'});
  assert.equal(await checking,true);
  assert.deepEqual([two.actions(),two.settled[0].state,storage.dump()],[['settle'],'recorded','[]']);
  // Déjà vérifiée ailleurs : le premier onglet la retrouve quand même, sans second envoi.
  assert.deepEqual(await one.desk.gateway.confirm(demand),{ok:true,reservation:saved});
  assert.equal(one.actions().filter(action=>action==='create').length,1);
  // Traces écrites au même instant par deux onglets de deux profils : aucune perdue.
  const { createPendingOperations }=await import('../ui/reception-hotel/hotel-reception-pending.mjs');
  const [x,y]=[createPendingOperations(storage),createPendingOperations(storage)];
  x.add(uuidOf(901),scopeTag); y.add(uuidOf(902),'b'.repeat(64)); x.remove(uuidOf(901));
  assert.deepEqual(y.all(),[{key:uuidOf(902),scope:'b'.repeat(64),unknown:false}]);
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
