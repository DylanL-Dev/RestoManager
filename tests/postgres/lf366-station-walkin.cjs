'use strict';
const assert = require('node:assert/strict');
const {venue,table,room,lit,hash} = require('./rm-employee-service-support.cjs');
const {uid} = require('./rm012-support.cjs');
const scope = 'employee_isolation_private';
const proposal = 'supabase/proposals/rm-lf366-station-walkin/exterior-v1.';
const origin = 'https://employee-synthetic.example.invalid';
const bytes = hex=>`decode(${lit(hex)},'hex')`;
const sqlAct = (post,token,op,tableId,command) => `begin;set local role rm_employee_isolation_service;
  select ${scope}.act(${bytes(post)},${bytes(token)},${lit(op)},${lit(tableId)},${lit(command)});commit;`;

module.exports = async function verifyWalkin(db,{pa,pb,ph,po,setRanks,target}) {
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
  command:uid(key),guests,service:address,...overrides});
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
 const postId=p=>db.ok(`select auth_user from ${scope}.eligible_post(${bytes(p.credential)})`);
 const ownerResolve=(post,key,phase)=>`select ${scope}.lf366_walkin_manager_resolve(
  ${lit(venue)},${lit(post)},${lit(uid(key))},${lit(phase)})`;
 const revision=()=>db.ok(`select revision from public.restaurant_service_changes where restaurant_id=${lit(venue)}`);
 const audit=()=>db.json(`select coalesce(jsonb_agg(to_jsonb(r) order by command_id),'[]') from ${scope}.lf366_walkin_receipts r`);
 const catalogue=()=>db.json(`select jsonb_agg(jsonb_build_array(oid,proowner,proacl,proconfig,prosecdef,pg_get_functiondef(oid)) order by proname)
  from pg_proc where oid in ('${scope}.act(bytea,bytea,text,uuid,uuid)'::regprocedure,'${scope}.snapshot(bytea,bytea)'::regprocedure)`);
 const original=await catalogue();
 await db.apply(proposal+'PROPOSAL.sql');
 assert.deepEqual((await catalogue()).map(x=>x.slice(0,-1)),original.map(x=>x.slice(0,-1)));
 assert.equal(await db.ok(`select has_schema_privilege('authenticated','${scope}','USAGE')
  or has_table_privilege('rm_employee_isolation_service','${scope}.lf366_walkin_receipts','SELECT')
  or has_function_privilege('rm_employee_isolation_service','${scope}.lf366_walkin_exterior(bytea,bytea,text,uuid,uuid)','EXECUTE')`),'f');
 assert.equal((await snapshot(pa)).rights.can.walkinExterior,undefined);
 await expect(pa,25,810,403);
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
 assert.deepEqual(result,{ok:true,outcome:'installed'});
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
 assert.deepEqual((await commit(winner,25,key)).body,result,'same command returns the known outcome after room change');
 assert.equal((await commit(winner,25,key,3)).body.detail,'COMMAND_CHANGED');
 assert.equal((await commit(rival,25,key)).status,403);

 // A lost response followed by lock and an actual PIN switch on the same
 // native credential reveals no recovery information to the other profile.
 await api.close(winner.credential,winner.token);
 await verify(winner,403);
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
 assert.deepEqual((await commit(reopened,25,key)).body,result,'old command cannot install again after release');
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
 await db.ok(ownerResolve(nativeB,820,'prepared'));
 assert.equal((await snapshot(currentB)).rights.can.walkinExterior,true);

 await setRanks(true);
 await expect(currentA,24,817,403);
 await expect(currentB,23,817,403);
 await expect(currentB,24,817,200);
 assert.equal((await commit(currentB,24,817)).status,200);
 await db.ok(`update ${scope}.employee_sessions set expires_at=clock_timestamp()-interval '1 second' where token_hash=${bytes(currentA.token)};
  update ${scope}.employee_sessions set revoked_at=clock_timestamp() where token_hash=${bytes(currentB.token)};`);
 assert.deepEqual(await snapshot(currentA),{ok:false,code:'denied'});
 await verify(currentA,403);
 await verify(currentB,403);
 await db.ok(ownerResolve(nativeB,817,'installed'));
 const receipts=await audit();
 assert.equal(receipts.length,2);
 if (process.argv.includes('--postgrest')) await require('./lf366-station-auth-boundary.cjs')(db,await revision());
 const guarded=await db.sql(require('node:fs').readFileSync(require('node:path').join(__dirname,'../..',proposal+'ROLLBACK.sql'),'utf8'));
 assert.match(guarded.stderr,/désarmement et catalogue original requis/);
 await db.ok(`delete from ${scope}.lf366_walkin_permissions where restaurant_id=${lit(venue)} and (service_day,service_key)=(${addressSql});`);
 await db.apply(proposal+'ROLLBACK.sql');
 assert.deepEqual(await catalogue(),original);
 assert.deepEqual(await audit(),receipts);
 assert.equal(await db.ok(`select count(*) from ${scope}.lf366_walkin_attempts where manager_resolved`),'2');
 console.log('PASS LF366 Passage: HTTP handler with real PostgreSQL, scoped PIN OFF/ON, private ACL, two-post race, exact retry/release, service/room/capacity conflicts, audit and rollback');
};
