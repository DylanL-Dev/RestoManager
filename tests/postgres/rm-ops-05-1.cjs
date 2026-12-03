'use strict';

const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {booking,rid,lit,uid}=require('./rm012-support.cjs');
const table=n=>'40000000-0000-4000-8000-'+String(n).padStart(12,'0');
const array=values=>'array['+values.map(lit).join(',')+']::uuid[]';
const script=kind=>fs.readFileSync(path.join(__dirname,'../../supabase/proposals/rm-ops-05.1/placement-v3.'+kind+'.sql'),'utf8');
const firstSeatScript=kind=>fs.readFileSync(path.join(__dirname,'../../supabase/proposals/rm-release-04-first-seat/first-seat-v1.'+kind+'.sql'),'utf8');

module.exports=async function verifyOperationalPlacement(db,reset){
 const runAs=sql=>db.ok('set role rm_quick_hosted_admin;'+sql+'reset role;');
 const snapshot=()=>db.snapshot(1);
 const revision=async()=>(await snapshot()).revision;
 const row=async n=>(await snapshot()).reservations.find(item=>item.id===booking(n));
 const assigned=async n=>(await snapshot()).assignments.filter(item=>item.reservation_id===booking(n)).map(item=>item.table_id);
 async function entry(n,from,to){
  const r=await row(n);
  return {id:r.id,from_table:table(from),to_table:table(to),expected_status:r.status,expected_version:r.edit_version};
 }
 const operation=({rev,mode,target=null,tables,moves=[],allow=false,walk=null,token=null})=>
  `select public.express_placement_v3(${lit(rev)},${lit(mode)},${lit(target)},${array(tables.map(table))},
   ${lit(JSON.stringify(moves))}::jsonb,${allow},${walk?lit(JSON.stringify(walk))+'::jsonb':'null'},${lit(token)})`;
 const execute=(sql,user=1)=>db.json(db.ctx(user,sql));
 async function reject(sql,error,user=1,role='authenticated'){
  const result=await db.sql(db.ctx(user,sql,role));
  assert.notEqual(result.code,0,result.stdout);
  assert.match(result.stderr,error);
 }
 async function appointments(){
  await reset();
  await db.ok(`update public.reservations set status='reserved',seated_at=null,walkin_type=null,hotel_room=null,
   starts_at=clock_timestamp()+interval '30 minutes',ends_at=clock_timestamp()+interval '120 minutes' where id in (${lit(booking(1))},${lit(booking(2))});
   update public.reservation_tables set table_id=${lit(table(6))} where reservation_id=${lit(booking(2))};`);
 }

 const baseline=await db.ok("select pg_get_functiondef('public.service_sync_state_v1()'::regprocedure)");
 assert.deepEqual((await db.ok(script('PREFLIGHT'))).split('\n').map(line=>line.split('|').at(-1)),['t','t','t']);
 await runAs(script('PROPOSAL'));
 await runAs(script('PROPOSAL'));
 assert.equal((await snapshot()).capabilities.express_operations,1);
 assert.equal(await db.ok("select has_table_privilege('authenticated','private.express_placement_confirmation','select')"),'f');

 await appointments();
 const swap=async(mode='reassign')=>operation({rev:await revision(),mode,target:booking(1),tables:[6],moves:[await entry(1,1,6),await entry(2,6,1)]});
 await reject(await swap(),/42501/,3);
 await reject(await swap(),/42501/,1,'anon');
 const review=await swap();
 let marker;
 const ready=new Promise(resolve=>{marker=resolve;});
 const winner=db.sql(db.ctx(1,review+";select 'rm051-lock';select pg_sleep(.6)"),output=>{if(output.includes('rm051-lock'))marker();});
 await Promise.race([ready,winner.then(result=>assert.equal(result.code,0,result.stderr))]);
 await reject(review,/40001/,2);
 assert.equal((await winner).code,0);
 assert.deepEqual([...(await assigned(1)),...(await assigned(2))],[table(6),table(1)]);
 assert.deepEqual([(await row(1)).status,(await row(2)).status,(await row(1)).seated_at,(await row(2)).seated_at],['reserved','reserved',null,null]);

 await appointments();
 await execute(await swap('seat'));
 assert.deepEqual([(await row(1)).status,(await row(2)).status],['seated','reserved']);
 assert.deepEqual(await assigned(2),[table(1)]);
 console.log('PASS RM-OPS-05.1 permutation avant arrivée et permutation-installation, droits et deux pupitres');

 await appointments();
 const walk=async(overrides={})=>operation({rev:await revision(),mode:'walk-in',tables:[6],moves:[await entry(2,6,5)],
  walk:{guests:1,type:'exterieur',name:'Passage fictif OPS05.1'},...overrides});
 await reject(await walk({moves:[await entry(1,1,5)]}),/40001/);
 await db.ok(`update public.reservations set status='seated',seated_at=now() where id=${lit(booking(2))};`);
 await reject(await walk(),/40001/);
 assert.deepEqual(await assigned(2),[table(6)]);
 await appointments();
 const installed=await execute(await walk());
 assert.equal(installed.status,'seated');
 assert.deepEqual(await assigned(2),[table(5)]);
 assert.ok((await snapshot()).assignments.some(item=>item.reservation_id===installed.reservation_id&&item.table_id===table(6)));

 await appointments();
 await db.ok(db.ctx(1,[5,6,7].map((n,i)=>`select public.change_fusion_link_v3(null,${array([table(i+5),table(i+6)])})`).join(';')));
 const fusion=await execute(await walk({tables:[5,6,7,8],moves:[await entry(2,6,4)],walk:{guests:9,type:'exterieur'}}));
 assert.equal((await snapshot()).assignments.filter(item=>item.reservation_id===fusion.reservation_id).length,4);
 assert.deepEqual(await assigned(2),[table(4)]);
 console.log('PASS RM-OPS-05.1 passage réaffecté, fusion de quatre tables et refus des installés ou des déplacements indépendants');

 await appointments();
 const extraRoom='30000000-0000-4000-8000-000000000080';
 await db.ok(`insert into public.restaurant_rooms(id,name,restaurant_id) values(${lit(extraRoom)},'Autre salle fictive',${lit(rid(1))});
  update public.restaurant_tables set room_id=${lit(extraRoom)} where id=${lit(table(5))};`);
 await reject(await walk(),/40001/);
 await execute(await walk({allow:true}));
 assert.deepEqual(await assigned(2),[table(5)]);

 await appointments();
 await db.ok(`update public.reservations set hotel_room='42' where id=${lit(booking(1))};`);
 const hotel={guests:1,type:'hotel',room:'42',name:'Occupant fictif'};
 const before=await snapshot();
 const challenge=await execute(await walk({walk:hotel}));
 assert.equal(challenge.status,'room_conflict');
 assert.equal((await snapshot()).revision,before.revision);
 assert.deepEqual(await assigned(2),[table(6)]);
 await reject(await walk({walk:{...hotel,name:'Autre nom'},token:challenge.token}),/40001/);
 await reject(await walk({walk:hotel,token:challenge.token}),/40001/,2);
 assert.equal((await execute(await walk({walk:hotel,token:challenge.token}))).status,'seated');
 assert.deepEqual(await assigned(2),[table(5)]);
 console.log('PASS RM-OPS-05.1 salle confirmée, double occupant lié au plan et aucune écriture avant confirmation');

 await appointments();
 await db.ok(`update public.reservation_tables set table_id=${lit(table(1))} where reservation_id=${lit(booking(2))};
  update public.reservations set starts_at=now()-interval '30 minutes',ends_at=now()+interval '30 minutes' where id=${lit(booking(2))};`);
 await reject(operation({rev:await revision(),mode:'seat',target:booking(1),tables:[1]}),/23P01/);
 assert.equal((await row(1)).status,'reserved');

 await appointments();
 const beforeFirstSeat=await db.ok("select pg_get_functiondef('public.service_sync_state_v1()'::regprocedure)");
 assert.deepEqual((await db.ok(firstSeatScript('PREFLIGHT'))).split('\n').map(line=>line.split('|').at(-1)),['t','t','t']);
 await runAs(firstSeatScript('PROPOSAL'));
 await runAs(firstSeatScript('PROPOSAL'));
 assert.equal((await snapshot()).capabilities.express_first_seat,1);
 const firstSeat=(r,destination,rev)=>`select public.express_first_seat_v1(${lit(rev)},${lit(r.id)},
  ${lit(r.status)},${lit(r.edit_version)},${lit(table(destination))})`;
 const unassign=async()=>db.ok(`delete from public.reservation_tables where reservation_id in (${lit(booking(1))},${lit(booking(2))});`);
 const audit=async n=>db.json(`select coalesce(jsonb_agg(jsonb_build_array(actor_id,action,from_tables,to_tables)), '[]')
  from public.placement_events where reservation_id=${lit(booking(n))} and details->>'first_assignment'='true'`);
 await reject(firstSeat(await row(1),5,await revision()),/STALE_VERSION/);
 await unassign();
 await reject(firstSeat(await row(1),9,await revision()),/INVALID_INPUT/);
 await db.ok(`update public.restaurant_tables set seats=1 where id=${lit(table(5))};`);
 await reject(firstSeat(await row(1),5,await revision()),/INVALID_INPUT/);
 await db.ok(`update public.restaurant_tables set seats=6 where id=${lit(table(5))};`);
 await db.ok(`alter table public.placement_events add constraint rm_first_seat_test_fail
  check ((details->>'first_assignment') is distinct from 'true');`);
 const beforeRejectedAudit=await revision(),untilAudit=await row(1);
 await reject(firstSeat(untilAudit,5,beforeRejectedAudit),/23514/);
 assert.equal(await revision(),beforeRejectedAudit);
 assert.equal((await row(1)).edit_version,untilAudit.edit_version);
 assert.equal((await row(1)).status,'reserved');
 assert.deepEqual(await assigned(1),[]);
 await db.ok('alter table public.placement_events drop constraint rm_first_seat_test_fail;');

 const a=await row(1),b=await row(2),rev=await revision(),request=firstSeat(a,5,rev);
 await reject(request,/42501/,3);
 await reject(request,/42501/,1,'anon');
 await reject(firstSeat(a,5,(await db.snapshot(4)).revision),/42501/,4);
 await reject(firstSeat({...a,edit_version:null},5,rev),/STALE_VERSION/);
 const [one,two]=await Promise.all([db.sql(db.ctx(1,request)),db.sql(db.ctx(2,firstSeat(b,5,rev)))]);
 assert.equal([one,two].filter(result=>result.code===0).length,1,[one.stderr,two.stderr].join('\n'));
 assert.match((one.code?one:two).stderr,/40001/);
 const [winnerNumber,loserNumber,actor]=one.code?[2,1,2]:[1,2,1];
 assert.deepEqual(await assigned(winnerNumber),[table(5)]);
 assert.equal((await row(winnerNumber)).status,'seated');
 assert.deepEqual(await assigned(loserNumber),[]);
 assert.equal((await row(loserNumber)).status,'reserved');
 await reject(firstSeat(await row(loserNumber),5,await revision()),/TABLE_CONFLICT/);
 assert.deepEqual(await audit(winnerNumber),[[uid(actor),'seat',[],[table(5)]]]);
 assert.deepEqual(await audit(loserNumber),[]);
 await reject(firstSeat(await row(winnerNumber),6,await revision()),/STALE_VERSION/);

 // The same unassigned booking can also be requested concurrently on two different tables.
 const freshLoser=await row(loserNumber),secondRev=await revision();
 const repeats=await Promise.all([6,7].map((n,i)=>db.sql(db.ctx(i+1,firstSeat(freshLoser,n,secondRev)))));
 assert.equal(repeats.filter(result=>result.code===0).length,1,repeats.map(result=>result.stderr).join('\n'));
 assert.match(repeats.find(result=>result.code!==0).stderr,/40001/);
 assert.equal((await assigned(loserNumber)).length,1);
 assert.equal((await audit(loserNumber)).length,1);
 const seatedState=(await snapshot()).assignments;
 await runAs(firstSeatScript('ROLLBACK'));
 await runAs(firstSeatScript('ROLLBACK'));
 assert.equal(await db.ok("select pg_get_functiondef('public.service_sync_state_v1()'::regprocedure)"),beforeFirstSeat);
 assert.equal((await snapshot()).capabilities.express_first_seat,undefined);
 assert.deepEqual((await snapshot()).assignments,seatedState);
 assert.equal((await audit(winnerNumber)).length,1);
 console.log('PASS RM-RELEASE-04 première affectation : atomicité, droits, isolation, deux courses et retour arrière');

 const final=await snapshot();
 await runAs(script('ROLLBACK'));
 await runAs(script('ROLLBACK'));
 assert.equal(await db.ok("select pg_get_functiondef('public.service_sync_state_v1()'::regprocedure)"),baseline);
 assert.equal((await snapshot()).capabilities.express_operations,undefined);
 assert.deepEqual((await snapshot()).assignments,final.assignments);
 console.log('PASS RM-OPS-05.1 garde classique et retour RM-OPS-04 sans perte');
};
