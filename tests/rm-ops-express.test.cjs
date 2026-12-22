'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const modules=Promise.all([import('../service-v3-express-data.mjs'),import('../service-v3-express-simulation.mjs')]);
const simulationEnvironment=(hostname='127.0.0.1',channel='dev')=>({
 location:{hostname,origin:`https://${hostname}`},
 document:{querySelector:()=>channel?{content:channel}:null}
});

test('Coup de feu simulation requires the DEV channel and a trusted development host',async()=>{
 const [data,fixture]=await modules;
 assert.equal(data.allowsExpressSimulation(simulationEnvironment('restomanager-v3-supabase-integration.onrender.com')),true);
 assert.equal(data.allowsExpressSimulation(simulationEnvironment('localhost')),true);
 assert.equal(data.allowsExpressSimulation(simulationEnvironment()),true);
 assert.equal(data.allowsExpressSimulation(simulationEnvironment('dev.livefloor.fr')),true);
 for(const source of [
  simulationEnvironment('dylanl-dev.github.io','main'),
  simulationEnvironment('dylanl-dev.github.io','dev'),
  simulationEnvironment('restomanager-v3.onrender.com','dev'),
  simulationEnvironment('localhost','main'),
  simulationEnvironment('dev.livefloor.fr','main'),
  {...simulationEnvironment('dev.livefloor.fr'),location:new URL('http://dev.livefloor.fr')},
  {...simulationEnvironment('dev.livefloor.fr'),location:new URL('https://dev.livefloor.fr:8443')},
  simulationEnvironment('localhost','')
 ]){
  assert.equal(data.allowsExpressSimulation(source),false);
  assert.throws(()=>fixture.createSimulation(source),/réservée à DEV/);
 }
});

test('only the development PWA precaches the simulation module',async()=>{
 const fs=require('node:fs');
 const path=require('node:path');
 const vm=require('node:vm');
 const worker=fs.readFileSync(path.join(__dirname,'../sw.js'),'utf8');
 const cachedPaths=async(hostname,script)=>{
  const paths=[];
  let installed;
  vm.runInNewContext(script,{
   URL,self:{location:new URL(`https://${hostname}`),registration:{scope:`https://${hostname}/`},addEventListener(type,listener){
    if(type==='install')listener({waitUntil:result=>{installed=result;}});
   }},
   fetch:async()=>({ok:true}),
   caches:{open:async()=>({put:async url=>{paths.push(url);}})}
  });
  await installed;
  assert.ok(paths.includes('/v3-connected.html'));
  return paths;
 };
 const module='/service-v3-express-simulation.mjs';
 assert.ok((await cachedPaths('restomanager-v3-supabase-integration.onrender.com',worker)).includes(module));
 assert.ok(!(await cachedPaths('dylanl-dev.github.io',worker)).includes(module));
 assert.ok((await cachedPaths('dev.livefloor.fr',worker)).includes(module));
 assert.ok(!(await cachedPaths('dev.livefloor.fr.evil.test',worker)).includes(module));
 const packagedWorker=worker.replace(/restomanager-shell-[^'\s]+/,'restomanager-shell-2026.11.28-main');
 assert.ok(!(await cachedPaths('localhost',packagedWorker)).includes(module));
});

test('Express simulates a 200-cover service and keeps unrecorded walk-ins visible as uncertainty',async()=>{
 const [data,fixture]=await modules;
 const snapshot=fixture.simulationSnapshot(fixture.makeSimulation());
 assert.deepEqual(snapshot.fixture,{groups:76,covers:200,unreportedWalkInCovers:30});
 assert.equal(snapshot.reservations.reduce((sum,row)=>sum+row.guests,0),170);
 assert.equal(data.roomViews(snapshot).filter(view=>view.counts.active>0).length,2);
 assert.ok(data.serviceIndicators(snapshot).groups>=12,'multiple arrivals in the same 15-minute window');
 assert.ok(snapshot.charge.blocked);
 assert.deepEqual(data.tableStatus(snapshot,12),{kind:'departure',label:'Départ à vérifier'});
 assert.equal(data.tableStatus(snapshot,16).label,'Aucun client enregistré');
});

test('Express searches the current service and includes other dates only on request',async()=>{
 const [data,fixture]=await modules;
 const snapshot=fixture.simulationSnapshot(fixture.makeSimulation());
 const dupont=snapshot.reservations.find(row=>row.id==='214');
 snapshot.reservations.push({...dupont,id:'tomorrow',date:'2032-11-09',client:'Düpont'});
 assert.deepEqual(data.findArrivals(snapshot,'214 Dupont').map(row=>row.id),['214']);
 assert.deepEqual(data.findArrivals(snapshot,'DUPONT',true).map(row=>row.id),['214','tomorrow']);
 assert.equal(data.findArrivals(snapshot,'inexistant').length,0);
});

test('the simulation proposes the 214/215 swap and protects seated guests, holds and fusions',async()=>{
 const [,fixture]=await modules;
 const snapshot=fixture.simulationSnapshot(fixture.makeSimulation());
 const row=snapshot.reservations.find(item=>item.id==='214');
 const other=snapshot.reservations.find(item=>item.id==='215');
 assert.deepEqual(fixture.suggestions(snapshot,row).primary.map(({table})=>table.number),[21,4]);
 const plan=fixture.previewPlacement(snapshot,'214',4);
 assert.deepEqual([plan.kind,plan.targetTables,plan.changes.map(change=>[change.id,change.from,change.to])],['swap',[4],[['215',[4],[21]]]]);
 const asOfYesterday={...other,date:'2032-11-07',status:'seated'};
 snapshot.reservations.push(asOfYesterday);
 assert.equal(fixture.previewPlacement(snapshot,'214',4).code,'TARGET_OCCUPIED');
 snapshot.reservations.pop();
 other.status='arrived';assert.equal(fixture.previewPlacement(snapshot,'214',4).code,'NO_SAFE_PLAN');
 other.status='reserved';
 snapshot.holds.push({number:4,start:snapshot.clock-60000,end:snapshot.clock+60*60000,expiry:snapshot.clock+60000});
 assert.equal(fixture.previewPlacement(snapshot,'214',4).code,'TARGET_HELD');
 snapshot.holds.pop();row.tables.push(5);
 assert.equal(fixture.previewPlacement(snapshot,'214',4).code,'FUSION_UNSUPPORTED');
});

test('Express retains empty rooms and reports recorded table states, including all-planned rooms and fusions',async()=>{
 const [data,fixture]=await modules;
 const snapshot=fixture.simulationSnapshot(fixture.makeSimulation());
 const activeRooms=data.roomViews(snapshot);
 assert.deepEqual(data.roomViews({...snapshot,rooms:[]}),[]);
 assert.equal(data.roomViews({...snapshot,rooms:[snapshot.rooms[0]]}).length,1);
 assert.deepEqual(activeRooms.find(room=>room.id==='verriere').counts,{configured:0,active:0,planned:0,installed:0,departures:0});
 const salon=activeRooms.find(room=>room.id==='salon');
 assert.equal(salon.counts.departures,1);assert.equal(salon.counts.installed,1);
 const main=activeRooms.find(room=>room.id==='main');
 assert.equal(main.counts.planned,main.counts.active);

 const row=snapshot.reservations.find(item=>item.id==='214');
 assert.deepEqual(fixture.suggestions(snapshot,row,'main').primary.map(({table})=>table.number),[21,4]);
 assert.deepEqual(fixture.suggestions(snapshot,row,'salon').primary.map(({table})=>table.number),[16,17]);
 assert.equal(fixture.previewPlacement(snapshot,'214',16).warnings[0].code,'ROOM_CHANGE');
 assert.deepEqual(fixture.suggestions(snapshot,row,'verriere').primary,[]);

 const occupied={...snapshot,reservations:[...snapshot.reservations,...main.tables.map(({table})=>({
  ...row,id:`installed-${table.number}`,tables:[table.number],status:'seated'
 }))]};
 assert.equal(data.roomViews(occupied).find(room=>room.id==='main').counts.installed,main.counts.active);
 assert.deepEqual(fixture.suggestions(occupied,row,'main').primary,[]);
 assert.deepEqual(fixture.suggestions(occupied,row).primary.map(({table})=>table.number),[16,17]);

 row.tables.push(4);
 assert.equal(data.assignedRoom(snapshot,row),'main');
 assert.deepEqual(fixture.suggestions(snapshot,row,'salon').primary,[]);
 row.tables.push(16);
 assert.equal(data.assignedRoom(snapshot,row),null);
 snapshot.rooms.find(room=>room.id==='salon').active=false;
 assert.ok(!data.roomViews(snapshot).some(room=>room.id==='salon'));
 assert.equal(fixture.previewPlacement(snapshot,'214',16).code,'INACTIVE');
 assert.ok(!fixture.suggestWalkIn(snapshot,2).some(table=>table.roomId==='salon'));
});

test('a live snapshot requires the authorized establishment before reading any plan or settings',async()=>{
 const [data]=await modules;
 const source={navigator:{onLine:true},RestoSharedDataLoaded:true,RestoSyncState:'ok',RestoExpressSnapshotRestaurantId:'a',
  RestoNotificationContext:{role:'fb_admin',restaurantId:'b'}};
 const view=data.liveSnapshot(source,()=>{assert.fail('plan from another establishment');});
 assert.deepEqual([view.loaded,view.fresh,view.rooms,view.reservations,view.charge],[false,false,[],[],null]);
});

test('the mock adapter rejects duplicate and offline confirmation without a partial transfer',async()=>{
 const [,fixture]=await modules;
 const source=Object.assign(new EventTarget(),simulationEnvironment(),{navigator:{onLine:true}});
 const adapter=fixture.createSimulation(source);
 const plan=adapter.preview(adapter.read(),'214',4);
 let updates=0;adapter.subscribe(()=>updates++);
 const competingPlan=adapter.preview(adapter.read(),'215',4);
 assert.equal((await adapter.seat(plan)).alreadyApplied,false);
 assert.equal((await adapter.seat(plan)).alreadyApplied,true);
 await assert.rejects(adapter.seat(competingPlan),{code:'STALE'});
 assert.equal(updates,1);
 assert.deepEqual(adapter.read().reservations.filter(item=>['214','215'].includes(item.id)).map(item=>[item.id,item.status,item.tables]),
  [['215','reserved',[21]],['214','seated',[4]]]);
 source.navigator.onLine=false;
 await assert.rejects(adapter.walkIn({revision:1,guests:2,table:16,type:'external',room:''}),/connexion interrompue/);
 assert.equal(adapter.read().revision,1);adapter.close();
});

test('simulated releases recheck the installed tables and undo cannot displace an installed guest',async()=>{
 const [,fixture]=await modules;
 const source=Object.assign(new EventTarget(),simulationEnvironment(),{navigator:{onLine:true,locks:{request:async(key,action)=>action()}}});
 const saved=fixture.makeSimulation();
 const initial=saved.reservations.find(row=>row.status==='seated');
 initial.tables=[16];
 let stored=JSON.stringify(saved);
 source.localStorage={getItem:()=>stored,setItem:(key,value)=>{stored=value;}};
 const adapter=fixture.createSimulation(source);
 const selection={reservationId:initial.id,tables:initial.tables};
 assert.equal((await adapter.release({...selection,tables:[99]})).code,'STALE');
 const [first,duplicate]=await Promise.all([adapter.release(selection),adapter.release(selection)]);
 assert.deepEqual(first,{ok:true});
 assert.equal(duplicate.code,'STALE');
 assert.equal(adapter.read().revision,1);
 assert.equal(adapter.read().reservations.find(row=>row.id===initial.id).status,'released');
 assert.deepEqual(await adapter.undo(selection),{ok:true});
 assert.deepEqual(adapter.read().reservations.find(row=>row.id===initial.id),initial);
 assert.equal((await adapter.undo(selection)).code,'STALE');
 await adapter.release(selection);
 await adapter.walkIn({revision:3,guests:2,table:initial.tables[0],type:'external',room:''});
 assert.equal((await adapter.undo(selection)).code,'TARGET_OCCUPIED');
 assert.equal(adapter.read().revision,4);
 adapter.close();
});

test('Express shortcuts live in the account and sidebar across screens',()=>{
 const fs=require('node:fs');
 const path=require('node:path');
 const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
 const js=read('service-v3-express.mjs');
 const css=read('service-v3-express.css');
 const html=read('v3-connected.html');
 assert.match(js,/getElementById\('mobileAccountRefresh'\)\?\.before\(mobileLaunch\)/);
 assert.match(js,/querySelector\('\.sidebarSession'\)\?\.before\(launch\)/);
 assert.doesNotMatch(js,/main\.prepend/);
 assert.match(js,/icon\('zap'\).*Mode Coup de feu/);
 assert.match(css,/\.sidebar :is\(\.rmExpressLaunch,\.rmLiveFloorLaunch\)\{display:none!important\}/);
 assert.match(css,/\.mobileAccountMenu:not\(\[hidden\]\)/);
 for(const id of ['mobileAccountSync','mobileAccountRefresh','mobileAccountLogout'])assert.ok(html.includes('id="'+id+'"'));
 assert.match(js,/launch\.hidden=!canOpen\(\)\|\|!styled;/,'role-gated entry remains hidden until ready');
});

test('RM-OPS-04 distingue les fiches de table, les homonymes et les dossiers hors service',async()=>{
 const [{findServiceRecords}]=await modules;
 const first={id:'a',client:'Élodie Martin',hotelRoom:'8',tables:[2,3],status:'seated',date:'2030-01-01',time:'12:10'};
 const second={...first,id:'b',tables:[8,9],status:'arrived'};
 const previous={...first,id:'c',date:'2029-12-31'};
 const cancelled={...first,id:'d',status:'cancelled'};
 const state={now:{date:first.date,time:'12:15'},service:{start:'12:00',end:'14:00'},
  reservations:[first,second,previous,cancelled],rooms:[{id:'R'}],
  tables:[{number:8,roomId:'R'},{number:12,roomId:'R'}]};
 const results=(q,all=false)=>findServiceRecords(state,q,all).map(({row,table})=>row?.id??'T'+table.number);
 assert.deepEqual(results('eloDIE martin'),['a','b']);
 assert.deepEqual(results('8'),['a','b','T8']);
 assert.deepEqual(results('Table 8'),['b','T8']);
 assert.deepEqual(results('t9'),['b']);
 assert.deepEqual(results('T12'),['T12']);
 assert.deepEqual(results('Élodie',true),['c','a','b']);
});

test('arrivées du service : retard durable, fenêtre inclusive et tri par catégorie',async()=>{
 const [{serviceArrivals}]=await modules;
 const now={date:'2032-11-08',time:'19:45'};
 const row=(id,time,status='reserved',date=now.date)=>({id,time,status,date});
 const state={now,service:{start:'19:00',end:'22:00'},reservations:[
  row('later','20:01'),row('edge','20:00'),row('old','19:01'),row('arrived','19:05','arrived'),
  row('late','19:44','late'),row('seated','19:30','seated'),row('now','19:45','confirmed'),
  row('cancelled','19:40','cancelled'),row('tomorrow','19:50','reserved','2032-11-09'),row('other shift','12:15')]};
 const ids=groups=>Object.fromEntries(Object.entries(groups).map(([key,entries])=>[key,entries.map(({row})=>row.id)]));
 assert.deepEqual(ids(serviceArrivals(state)),{arrived:['arrived'],late:['old','late'],imminent:['now','edge'],upcoming:['later'],seated:['seated']});
 state.now={...now,time:'19:46'};
 assert.deepEqual(ids(serviceArrivals(state)),{arrived:['arrived'],late:['old','late','now'],imminent:['edge','later'],upcoming:[],seated:['seated']});
});
