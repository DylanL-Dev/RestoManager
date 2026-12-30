'use strict';
const assert = require('node:assert/strict');
const {venue,table,room,lit,hash} = require('./rm-employee-service-support.cjs');
const {uid} = require('./rm012-support.cjs');
const {setClock} = require('./controlled-clock.cjs');
const scope = 'employee_isolation_private';
const proposal = 'supabase/proposals/rm-lf366-station-walkin/exterior-v1.';
const origin = 'https://employee-synthetic.example.invalid';
const bytes = hex=>`decode(${lit(hex)},'hex')`;
const sqlAct = (post,token,op,tableId,command) => `begin;set local role rm_employee_isolation_service;
  select ${scope}.act(${bytes(post)},${bytes(token)},${lit(op)},${lit(tableId)},${lit(command)});commit;`;

// The scenario runs during a dinner of the validated calendar (17:00-23:59), whatever
// the wall clock. Late enough for the 8-hour PIN session to reach the end of its frame
// at 05:00. After midnight the PIN frame is still open but arrivals are closed.
const night = '2032-05-07', mealTime = night+' 21:30 Europe/Paris';

module.exports = async function verifyWalkin(db,{pa,pb,ph,po,setRanks,reinforcement,target,actors}) {
 const api = db.database;
 const snapshot = p=>api.snapshot(p.credential,p.token);
 const frame=(await snapshot(pa)).service;
 const address=frame.day+':'+frame.key;
 const addressSql=`${lit(frame.day)}::date,${lit(frame.key)}`;
 const {employeeHandler}=await import('../../supabase/functions/_shared/rm-employee-gateway.mjs');
 const handler=employeeHandler({config:{nativeStationOrigin:origin,stationOrigin:'https://station-legacy.example.invalid',pepper:'0'.repeat(64)},
  managerId:async()=>assert.fail('PIN route called manager auth'),database:{action:async(...args)=>{
   const result=await db.sql(sqlAct(...args));
   if(result.code)throw Object.assign(new Error('isolated SQL refusal'),{
    code:result.stderr.match(/ERROR:\s+(\w{5}):/)?.[1],detail:result.stderr.match(/DETAIL:\s+(\w+)/)?.[1]
   });
   return JSON.parse(result.stdout.trim());
  }}});
 const send=async(p,payload)=>{
  const result=await handler(new Request('https://function.example.invalid/',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
   body:JSON.stringify({post:p.rawPost,session:p.rawSession,...payload})}));
  return {status:result.status,body:await result.json()};
 };
 const call=(p,number,key,guests=2,overrides={})=>send(p,{operation:'walkin-prepare',table:table(number),
  command:uid(key),guests,service:address,contract:2,...overrides});
 const commit=(p,number,key,guests=2)=>call(p,number,key,guests,{operation:'walkin-exterior'});
 const verify=async(p,status=200)=>{
  const result=await send(p,{operation:'walkin-reconcile'});
  assert.equal(result.status,status,JSON.stringify(result));
  return result.body;
 };
 const ack=async(p,key)=>assert.deepEqual(await send(p,{operation:'walkin-ack',command:uid(key)}),{status:200,body:{ok:true}});
 const expect=async(p,number,key,status,detail,guests,overrides)=>{
  const response=await call(p,number,key,guests,overrides);
  assert.equal(response.status,status,JSON.stringify(response));
  if(detail)assert.equal(response.body.detail,detail);
  assert.equal(response.body.reservationId,undefined);
  return response.body;
 };
 const openOn=async(p,emp)=>{
  const opened=await api.open(p.credential,emp.id,emp.pin);
  assert.equal(opened.ok,true);
  return {...p,emp,rawSession:opened.session.token,token:hash('rm366-native-v1:'+opened.session.token)};
 };
 const postLabel=post=>db.ok(`select label from ${scope}.employee_post_identities where auth_user=${lit(post)}`);
 const postId=p=>db.ok(`select auth_user from ${scope}.eligible_post(${bytes(p.credential)})`);
 const ownerResolve=(post,key,phase)=>`select ${scope}.lf366_walkin_manager_resolve(
  ${lit(venue)},${lit(post)},${lit(uid(key))},${lit(phase)})`;
 const revision=()=>db.ok(`select revision from public.restaurant_service_changes where restaurant_id=${lit(venue)}`);
 const audit=()=>db.json(`select coalesce(jsonb_agg(to_jsonb(r) order by command_id),'[]') from ${scope}.lf366_walkin_receipts r`);
 const catalogue=()=>db.json(`select jsonb_agg(jsonb_build_array(oid,proowner,proacl,proconfig,prosecdef,pg_get_functiondef(oid)) order by proname)
  from pg_proc where oid in ('${scope}.act(bytea,bytea,text,uuid,uuid)'::regprocedure,'${scope}.snapshot(bytea,bytea)'::regprocedure)`);
 const original=await catalogue();
 await db.apply(proposal+'PROPOSAL.sql');
 const recovery=await require('./lf366-walkin-manager.cjs')(db,actors);
 if (process.argv.includes('--manager-reactivation-only')) {
  await db.ok(`insert into ${scope}.lf366_walkin_permissions values (${lit(venue)},${lit(pa.emp.id)},${addressSql});`);
  const native=await postId(pa), key=841;
  await expect(pa,25,key,200);
  assert.equal((await recovery.resolve(native,uid(key),'prepared')).status,200);
  await recovery.checkReactivation(native,key,recovery.managerA);
  assert.equal((await commit(pa,25,key)).status,409);
  assert.deepEqual(await audit(),[]);
  await expect(pa,25,key+1,200);
  assert.equal((await recovery.resolve(native,uid(key+1),'prepared')).status,200);
  assert.equal((await recovery.entries()).length,2,'new entries append to the retained journal');
  return;
 }
 await recovery.checkBound();
 await recovery.checkNativeSerialization();
 assert.deepEqual((await catalogue()).map(x=>x.slice(0,-1)),original.map(x=>x.slice(0,-1)));
 assert.equal(await db.ok(`select has_schema_privilege('authenticated','${scope}','USAGE')
  or has_table_privilege('rm_employee_isolation_service','${scope}.lf366_walkin_receipts','SELECT')
  or has_function_privilege('rm_employee_isolation_service','${scope}.lf366_walkin_exterior(bytea,bytea,text,uuid,uuid)','EXECUTE')`),'f');
 assert.equal((await snapshot(pa)).rights.can.walkinExterior,undefined);
 await expect(pa,25,810,403);
 assert.deepEqual(await call(pa,25,810,2,{contract:undefined}),{status:409,body:{ok:false,code:'upgrade'}});
 await db.ok(`insert into ${scope}.lf366_walkin_permissions values ${[pa,pb,ph].map(p=>`(${lit(venue)},${lit(p.emp.id)},${addressSql})`).join(',')};
   select ${scope}.lf405_set_lab(${lit(venue)},true);`);
 assert.equal((await snapshot(pa)).rights.can.walkinExterior,true);
 assert.equal((await snapshot(ph)).rights.can.walkinExterior,undefined);
 const targetVersion=await db.ok(`select edit_version from public.reservations where id=${lit(target)}`);
 assert.deepEqual(await api.action(pa.credential,pa.token,'accompany',target,targetVersion),{ok:true});
 await expect(ph,25,811,403);
 await expect(po,25,811,403);
 await expect(pa,26,811,403);
 await expect(pa,25,811,403,undefined,2,{session:pb.rawSession});
 await expect(pa,25,811,409,'STALE_SERVICE',2,{service:'2033-01-06:dinner'});
 await expect(pa,25,811,409,'INVALID_INPUT',5);
 await expect(pa,22,811,409,'TABLE_CONFLICT');
 const roomState=(state)=>db.ok(`insert into private.rm384_room_states(restaurant_id,room_id,service_day,service_key,state)
  values(${lit(venue)},${lit(room(8))},${addressSql},${lit(state)}) on conflict (restaurant_id,room_id,service_day,service_key)
  do update set state=excluded.state`);
 for(const state of ['reserve','closed']){
  await roomState(state);
  const before=await revision();
  await expect(pa,25,811,409,'ROOM_UNAVAILABLE');
  assert.equal(await revision(),before);
 }
 await roomState('open');
 const before=await revision();
 assert.deepEqual(await audit(),[]);
 assert.equal((await commit(pa,25,810)).status,403,'no business write without prepare');
 assert.equal(await revision(),before);
 // Real closing, end to end: only time moves, on the validated calendar.
 assert.equal(address,night+':dinner');
 const bookings=()=>db.ok(`select count(*) from public.reservations where restaurant_id=${lit(venue)}`);
 const booked=await bookings();
 const arrivals=async(moment,open,service=address)=>{
  await setClock(db,moment+' Europe/Paris');
  const seen=await snapshot(pa);
  assert.equal(seen.ok,true,'la session PIN reste ouverte : '+moment);
  assert.equal(seen.service.day+':'+seen.service.key,service,moment);
  assert.equal(seen.rights.can.walkinExterior,open||undefined,moment);
 };
 await arrivals('2032-05-07 23:59:15',true);
 await expect(pa,25,808,200);
 for(const moment of ['2032-05-08 00:00:00','2032-05-08 00:09:00','2032-05-08 04:58:00']){
  await arrivals(moment,undefined);
  await expect(pb,25,809,403);
  assert.equal((await commit(pa,25,808)).status,403,'fermé entre préparation et confirmation : '+moment);
  await verify(pa,403);
 }
 assert.equal(await db.ok(`select string_agg(${scope}.lf366_walkin_allowed(${lit(venue)},${lit(pa.emp.id)},s.service_day,s.service_key,m.stamp)::text,',' order by n)
  from unnest(array['2032-05-07 17:00 Europe/Paris','2032-05-07 23:59:59 Europe/Paris','2032-05-08 00:00 Europe/Paris',
   '2032-05-08 04:59:59 Europe/Paris','2032-05-08 05:00 Europe/Paris']::timestamptz[]) with ordinality m(stamp,n)
  cross join lateral ${scope}.service_at(${lit(venue)},m.stamp) s`),'true,true,false,false,false','bornes exactes ; le droit du dîner ne passe pas au déjeuner');
 await setClock(db,'2032-05-08 05:00:00 Europe/Paris');
 assert.deepEqual(await snapshot(pa),{ok:false,code:'denied'},'le cadre PIN du dîner se termine à 05:00');
 assert.deepEqual(await audit(),[]);
 assert.equal(await bookings(),booked);
 await arrivals(night+' 21:31:00',undefined);
 assert.deepEqual(await verify(pa),{ok:true,command:uid(808),outcome:'cancelled'});
 await ack(pa,808);
 assert.equal((await snapshot(pa)).rights.can.walkinExterior,true);
 console.log('PASS LF366 Passage : dernière minute, fermeture à minuit, cadre PIN jusqu’à 05:00 et refus sans écriture');
 // One unresolved attempt on the physical post, including concurrent tabs.
 const samePost=await Promise.all([call(pa,25,810),call(pa,25,811)]);
 assert.deepEqual(samePost.map(x=>x.status).sort(),[200,403]);
 const abandoned=810+samePost.findIndex(x=>x.status===200);
 assert.deepEqual(await verify(pa),{ok:true,command:uid(abandoned),outcome:'cancelled'});
 assert.equal((await commit(pa,25,abandoned)).body.detail,'COMMAND_CHANGED','a delayed write cannot revive a cancelled attempt');
 assert.equal((await call(pa,25,819)).status,403,'a result must be acknowledged before another command');
 await ack(pa,abandoned);
 assert.equal((await commit(pa,25,abandoned)).status,409);
 const racers=[pa,pb];
 for(let i=0;i<racers.length;i++)assert.deepEqual(await expect(racers[i],25,812+i,200),{ok:true,outcome:'prepared'});
 const verdicts=await Promise.all(racers.map((p,index)=>commit(p,25,812+index)));
 assert.deepEqual(verdicts.map(r=>r.status).sort(),[200,409],`Two stations: ${verdicts.map(r=>`${r.status}/${r.body.detail||r.body.code||'ok'}`).join(', ')}`);
 const index=verdicts.findIndex(r=>r.status===200);
 const winner=racers[index],rival=racers[1-index],key=812+index,rivalKey=813-index;
 const result=verdicts[index].body;
 assert.deepEqual({...result,proof:undefined},{ok:true,outcome:'installed',employee:winner.emp.id,command:uid(key),proof:undefined});
 assert.match(result.proof,/^[a-f0-9]{64}$/);
 const auto=(p,r=result,patch={})=>send(p,{operation:'walkin-auto-ack',command:r.command,employee:r.employee,proof:r.proof,...patch});
 assert.equal((await auto(rival)).status,403);
 assert.equal((await auto(winner,result,{command:uid(key+1)})).status,403);
 assert.equal((await auto(winner,result,{employee:rival.emp.id})).status,403);
 assert.equal((await auto(winner,result,{proof:'a'.repeat(64)})).status,403);
 assert.equal((await snapshot(winner)).rights.can.reconcileWalkin,true,'proof delivery itself cannot acknowledge');
 const replay={ok:true,outcome:'installed'};
 assert.equal(verdicts[1-index].body.detail,'TABLE_CONFLICT');
 assert.ok(BigInt(await revision())>BigInt(before));
 const [receipt]=await audit();
 assert.equal((await audit()).length,1);
 const booking=receipt.reservation_id;
 assert.equal((await snapshot(rival)).reservations.find(r=>r.id===booking).status,'seated');
 assert.equal((await snapshot(winner)).reservations.find(r=>r.id===booking).walkin_type,'exterieur');
 assert.equal(await db.ok(`select count(*) from ${scope}.lf405_live_claim(${lit(target)},clock_timestamp())`),'1');
 assert.deepEqual([receipt.employee_id,receipt.post_id,receipt.guests],[winner.emp.id,await postId(winner),2]);
 const afterInstall=await revision();
 await roomState('reserve');
 assert.deepEqual((await commit(winner,25,key)).body,replay,'same command returns the known outcome after room change');
 assert.equal((await commit(winner,25,key,3)).body.detail,'COMMAND_CHANGED');
 assert.equal((await commit(rival,25,key)).status,403);

 // A lost response followed by lock and an actual PIN switch on the same
 // native credential reveals no recovery information to the other profile.
 await api.close(winner.credential,winner.token);
 await verify(winner,403);
 assert.equal((await auto(winner)).status,403,'the original verified proof cannot bypass PIN revocation');
 const switched=await openOn(winner,rival.emp);
 const switchedRights=(await snapshot(switched)).rights.can;
 assert.equal(switchedRights.walkinExterior,undefined);
 assert.equal(switchedRights.reconcileWalkin,undefined);
 assert.deepEqual(await verify(switched,403),{ok:false,code:'denied'});
 assert.equal((await call(switched,24,816)).status,403);
 assert.equal((await send(switched,{operation:'walkin-ack',command:uid(key)})).status,403);
 await api.close(switched.credential,switched.token);
 const reopened=await openOn(winner,winner.emp);
 racers[index]=reopened;
 assert.equal((await auto(reopened)).status,403,'proof cannot cross PIN sessions of the same employee');
 assert.equal((await snapshot(reopened)).rights.can.reconcileWalkin,true);
 const recovered=await verify(reopened);
 assert.deepEqual(recovered,{ok:true,command:uid(key),outcome:'installed'});
 assert.deepEqual(await verify(reopened),recovered,'a lost recovery reply does not unlock the fence');
 assert.equal((await call(reopened,24,816)).status,403);
 await ack(reopened,key);
 assert.deepEqual(await verify(rival),{ok:true,command:uid(rivalKey),outcome:'cancelled'});
 await ack(rival,rivalKey);
 const version=await db.ok(`select edit_version from public.reservations where id=${lit(booking)}`);
 assert.deepEqual(await api.action(reopened.credential,reopened.token,'release',booking,version),{ok:true});
 assert.equal(await db.ok(`select status from public.reservations where id=${lit(booking)}`),'released');
 assert.deepEqual((await commit(reopened,25,key)).body,replay,'old command cannot install again after release');
 assert.ok(BigInt(await revision())>BigInt(afterInstall));
 await roomState('open');

 const [currentA,currentB]=racers;
 const nativeB=await postId(currentB);
 // Retain a previous-service prepared operation in the disposable fixture,
 // as would happen after service rollover with an unresolved response.
 await db.ok(`insert into ${scope}.lf366_walkin_attempts
  (restaurant_id,command_id,employee_id,post_id,service_day,service_key,table_id,guests,prepared_at)
  values(${lit(venue)},${lit(uid(820))},${lit(currentB.emp.id)},${lit(nativeB)},${lit(frame.day)}::date-1,${lit(frame.key)},${lit(table(24))},2,clock_timestamp());`);
 assert.equal((await snapshot(currentB)).rights.can.walkinExterior,undefined);
 assert.deepEqual(await verify(currentB,403),{ok:false,code:'denied'});
 assert.equal((await call(currentB,24,821)).status,403);
 const wrongPhase=await db.sql(ownerResolve(nativeB,820,'installed'));
 assert.match(wrongPhase.stderr,/PT409/);
 const blockedRole=await db.sql(`begin;set local role rm_employee_isolation_service;${ownerResolve(nativeB,820,'prepared')};commit;`);
 assert.notEqual(blockedRole.code,0);
 const resolver=await recovery.resolvePriorService(nativeB,820);
 await recovery.checkReactivation(nativeB,820,resolver);
 assert.equal((await snapshot(currentB)).rights.can.walkinExterior,true);

 await setRanks(true);
 await expect(currentA,24,817,403);
 await expect(currentB,23,817,403);
 await reinforcement(currentA.emp.id,address,true);
 assert.equal((await snapshot(currentA)).rights.rank.id,'rang-b');
 await expect(currentA,23,826,200);
 await reinforcement(currentA.emp.id,address,false);
 await verify(currentA,403);
 const nativeA = await postId(currentA);
 assert.deepEqual((await recovery.read()).body.attempts,[{post:nativeA,postLabel:await postLabel(nativeA),command:uid(826),phase:'prepared',receipt:'absent'}]);
 assert.equal((await recovery.resolve(nativeA,uid(826),'prepared')).status,200);
 await expect(currentA,23,827,403);

 // The manager review races a live installation on the same transaction lock.
 await expect(currentB,25,824,200);
 assert.deepEqual((await recovery.read()).body.attempts,[{post:nativeB,postLabel:await postLabel(nativeB),command:uid(824),phase:'prepared',receipt:'absent'}]);
 const [decision,seating]=await Promise.all([recovery.resolve(nativeB,uid(824),'prepared'),commit(currentB,25,824)]);
 assert.deepEqual([decision.status,seating.status].sort(),[200,409]);
 const racedBooking=seating.status===200 ? (await audit()).find(r=>r.command_id===uid(824)).reservation_id : null;
 if(racedBooking){
  assert.deepEqual(decision,recovery.conflict('COMMAND_CHANGED'));
  assert.deepEqual((await recovery.read()).body.attempts,[{post:nativeB,postLabel:await postLabel(nativeB),command:uid(824),phase:'installed',receipt:'confirmed'}]);
  assert.equal((await recovery.resolve(nativeB,uid(824),'installed')).status,200);
  const version=await db.ok(`select edit_version from public.reservations where id=${lit(racedBooking)}`);
  assert.deepEqual(await api.action(currentB.credential,currentB.token,'release',racedBooking,version),{ok:true});
 }else assert.equal((await commit(currentB,25,824)).status,409);

 // A station acknowledgement can win or replay after a manager acknowledgement.
 await expect(currentB,25,825,200);
 assert.equal((await verify(currentB)).outcome,'cancelled');
 const [staffAck,managerAck]=await Promise.all([send(currentB,{operation:'walkin-ack',command:uid(825)}),recovery.resolve(nativeB,uid(825),'cancelled')]);
 assert.deepEqual(staffAck,{status:200,body:{ok:true}});
 assert.ok([200,409].includes(managerAck.status));
 assert.equal((await commit(currentB,25,825)).status,409);
 assert.equal((await snapshot(currentB)).rights.can.walkinExterior,true);

 await expect(currentB,24,817,200);
 const installedResponse=await commit(currentB,24,817);
 assert.equal(installedResponse.status,200);
 const installedReceipt=(await audit()).find(r=>r.command_id===uid(817));
 const installedBooking=installedReceipt.reservation_id;
 const businessState=()=>db.json(`select jsonb_build_object('record',to_jsonb(r),'assignments',
  (select jsonb_agg(to_jsonb(a) order by a.table_id) from public.reservation_tables a where a.reservation_id=r.id))
  from public.reservations r where r.id=${lit(installedBooking)}`);
 const installedBefore=await businessState();
 const revBefore=await revision();
 const receiptWhere=`restaurant_id=${lit(venue)} and command_id=${lit(uid(817))}`;
 await db.ok(`update ${scope}.lf366_walkin_receipts set guests=guests+1 where ${receiptWhere};`);
 assert.deepEqual((await recovery.read()).body.attempts,[{post:nativeB,postLabel:await postLabel(nativeB),command:uid(817),phase:'installed',receipt:'inconsistent'}]);
 assert.deepEqual(await recovery.resolve(nativeB,uid(817),'installed'),recovery.conflict('RECEIPT_MISMATCH'));
 assert.deepEqual(await auto(currentB,installedResponse.body),recovery.conflict('COMMAND_CHANGED'));
 await db.ok(`delete from ${scope}.lf366_walkin_receipts where ${receiptWhere};`);
 assert.deepEqual((await recovery.read()).body.attempts,[{post:nativeB,postLabel:await postLabel(nativeB),command:uid(817),phase:'installed',receipt:'absent'}]);
 assert.deepEqual(await recovery.resolve(nativeB,uid(817),'installed'),recovery.conflict('RECEIPT_MISMATCH'));
 assert.deepEqual(await auto(currentB,installedResponse.body),recovery.conflict('COMMAND_CHANGED'));
 await db.ok(`insert into ${scope}.lf366_walkin_receipts select * from jsonb_populate_record(
  null::${scope}.lf366_walkin_receipts,${lit(JSON.stringify(installedReceipt))}::jsonb);`);
 await db.ok(`update ${scope}.employee_sessions set expires_at=clock_timestamp()-interval '1 second' where token_hash=${bytes(currentA.token)};
  update ${scope}.employee_sessions set revoked_at=clock_timestamp() where token_hash=${bytes(currentB.token)};`);
 assert.deepEqual(await snapshot(currentA),{ok:false,code:'denied'});
 await verify(currentA,403);
 await verify(currentB,403);
 if (process.argv.includes('--postgrest')) await require('./lf366-station-auth-boundary.cjs')(db,revBefore,async({actor,bearer,verify:verifyAuth})=>{
  const real= recovery.transport(verifyAuth);
  const read={operation:'manager-walkin-read'};
  const resolve={operation:'manager-walkin-resolve',post:nativeB,command:uid(817),phase:'installed'};
  assert.equal((await real(bearer.slice(0,bearer.lastIndexOf('.')+1)+'invalid',read)).status,403);
  assert.deepEqual((await real(bearer,read)).body.attempts,[{post:nativeB,postLabel:await postLabel(nativeB),command:uid(817),phase:'installed',receipt:'confirmed'}]);
  assert.deepEqual(await real(bearer,resolve),{status:200,body:{ok:true}});
  assert.deepEqual(await real(bearer,resolve),{status:200,body:{ok:true}});
  const related=(await recovery.entries()).filter(entry=>entry.command_id===uid(817));
  assert.equal(related.length,1);
  assert.equal(related[0].actor_id,actor);
  console.log('PASS manager read and resolve through verified GoTrue bearer; lost response replay audited once');
 });
 else assert.equal((await recovery.resolve(nativeB,uid(817),'installed')).status,200);
 assert.deepEqual(await businessState(),installedBefore,'manager resolution does not touch reservation or allocation');
 assert.equal(await revision(),revBefore);
 const restored=await openOn(currentB,currentB.emp);
 assert.equal((await snapshot(restored)).rights.can.walkinExterior,true);
 assert.equal(await db.ok(`select status from public.reservations where id=${lit(installedBooking)}`),'seated');
 const installedVersion=await db.ok(`select edit_version from public.reservations where id=${lit(installedBooking)}`);
 assert.deepEqual(await api.action(restored.credential,restored.token,'release',installedBooking,installedVersion),{ok:true});
 assert.equal(await db.ok(`select status from public.reservations where id=${lit(installedBooking)}`),'released');
 const receipts=await audit();
 assert.equal(receipts.length,2+Number(Boolean(racedBooking)));
 const guarded=await db.sql(require('node:fs').readFileSync(require('node:path').join(__dirname,'../..',proposal+'ROLLBACK.sql'),'utf8'));
 assert.match(guarded.stderr,/désarmement et catalogue original requis/);
 await db.ok(`delete from ${scope}.lf366_walkin_permissions where restaurant_id=${lit(venue)} and (service_day,service_key)=(${addressSql});`);
 const retained=()=>db.json(`select jsonb_agg(jsonb_build_array(c.oid,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity,
  (select jsonb_agg(jsonb_build_array(oid,pg_get_constraintdef(oid)) order by oid) from pg_constraint where conrelid=c.oid),
  (select jsonb_agg(jsonb_build_array(indexrelid,pg_get_indexdef(indexrelid)) order by indexrelid) from pg_index
    where indrelid=c.oid and indexrelid<>coalesce(to_regclass('${scope}.lf366_walkin_pending_for_manager')::oid,0)))
  order by c.relname) from pg_class c where c.oid in ('${scope}.lf366_walkin_receipts'::regclass,
   '${scope}.lf366_walkin_attempts'::regclass,'${scope}.lf366_walkin_manager_audit'::regclass)`);
 const attempts=()=>db.json(`select jsonb_agg(a order by command_id) from ${scope}.lf366_walkin_attempts a`);
 const evidence=async()=>[await retained(),await attempts(),await audit(),await recovery.entries()];
 const journals=await evidence();
 await recovery.rollback();
 await db.apply(proposal+'ROLLBACK.sql');
 assert.deepEqual(await catalogue(),original);
 assert.deepEqual(await evidence(),journals);
 const source=require('node:fs').readFileSync(require('node:path').join(__dirname,'../..',proposal+'PROPOSAL.sql'),'utf8');
 for(const drift of [
  `alter table ${scope}.lf366_walkin_receipts disable row level security`,
  `alter table ${scope}.lf366_walkin_receipts owner to resto_service_writer`,
  `grant select on ${scope}.lf366_walkin_attempts to authenticated`,
  `grant select (actor_id) on ${scope}.lf366_walkin_manager_audit to authenticated`,
  `alter table ${scope}.lf366_walkin_receipts add column drift text`,
  `alter table ${scope}.lf366_walkin_manager_audit force row level security`,
  `alter table ${scope}.lf366_walkin_attempts add check (guests<100)`,
  `drop index ${scope}.lf366_walkin_one_unresolved_post; create unique index lf366_walkin_one_unresolved_post
    on ${scope}.lf366_walkin_attempts (restaurant_id,post_id) where phase='prepared'`
 ]){
  const blocked=await db.sql(source.replace('begin;',`begin; ${drift};`));
  assert.match(blocked.stderr,/LF366 Passage : (propriétaire, RLS ou ACL|colonnes|contraintes|index) inattendus/);
  assert.deepEqual(await catalogue(),original);
  assert.deepEqual(await evidence(),journals,'catalogue drift in transaction keeps old journal intact');
 }
 await db.apply(proposal+'PROPOSAL.sql');
 await recovery.apply();
 assert.deepEqual(await evidence(),journals,'full proposal reactivation reuses every journal OID and row');
 assert.equal(await db.ok(`select count(*) from ${scope}.lf366_walkin_permissions`),'0');
 assert.equal((await commit(restored,24,817)).status,403);
 await db.ok(`insert into ${scope}.lf366_walkin_permissions values (${lit(venue)},${lit(restored.emp.id)},${addressSql});`);
 assert.deepEqual((await commit(restored,24,817)).body,replay,'an old installed command never issues a new proof');
 assert.equal((await commit(restored,25,825)).body.detail,'COMMAND_CHANGED','a cancelled command cannot be resurrected');
 const freshKey=837;
 await expect(restored,24,freshKey,200);
 const first=await commit(restored,24,freshKey);
 assert.equal(first.status,200);
 const freshReceipt=(await audit()).find(r=>r.command_id===uid(freshKey));
 const revAfterCommit=await revision();
 await db.ok(`delete from ${scope}.lf366_walkin_permissions;`);
 assert.equal((await auto(restored,first.body)).status,403,'an attestation cannot bypass the removed Passage grant');
 await db.ok(`insert into ${scope}.lf366_walkin_permissions values (${lit(venue)},${lit(restored.emp.id)},${addressSql});`);
 const [firstAck,secondAck]=await Promise.all([auto(restored,first.body),auto(restored,first.body)]);
 assert.deepEqual(firstAck,{status:200,body:{ok:true}});
 assert.deepEqual(secondAck,firstAck,'replay of a lost ack response is idempotent');
 assert.equal(await revision(),revAfterCommit,'ack never changes the live reservation');
 assert.equal(await db.ok(`select status from public.reservations where id=${lit(freshReceipt.reservation_id)}`),'seated');
 assert.equal((await snapshot(restored)).rights.can.walkinExterior,true);
 assert.equal((await audit()).length,receipts.length+1);
 console.log('PASS full rollback/reactivation, exact journal metadata and rows, drift refusals, safe receipt-bound auto-ack and replay');
 console.log('PASS LF366 Passage: PIN OFF/ON, tenant/session/role/module gates, two managers and station races, receipt conflicts, native 40001, exact reservation and audit after recovery, real departure and rollback');
};
module.exports.mealTime = mealTime;
