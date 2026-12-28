'use strict';
const assert = require('node:assert/strict');
const {venue,table,room,lit} = require('./rm-employee-service-support.cjs');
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
 const call=async(p,number,key,guests=2,overrides={})=>{
  const result=await handler(new Request('https://function.example.invalid/',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
   body:JSON.stringify({operation:'walkin-exterior',post:p.rawPost,session:p.rawSession,table:table(number),command:uid(key),guests,service:address,...overrides})}));
  return {status:result.status,body:await result.json()};
 };
 const expect=async(p,number,key,status,detail,guests,overrides)=>{
  const response=await call(p,number,key,guests,overrides);
  assert.equal(response.status,status,JSON.stringify(response));
  if(detail)assert.equal(response.body.detail,detail);
  if(status!==200)assert.equal(response.body.reservationId,undefined);
  return response.body;
 };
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
 const racers=[pa,pb];
 const verdicts=await Promise.all(racers.map((p,index)=>call(p,25,812+index)));
 assert.deepEqual(verdicts.map(r=>r.status).sort(),[200,409],`Two stations: ${verdicts.map(r=>`${r.status}/${r.body.detail||r.body.code||'ok'}`).join(', ')}`);
 const index=verdicts.findIndex(r=>r.status===200);
 const winner=racers[index],rival=racers[1-index],key=812+index;
 const ack=verdicts[index].body;
 assert.equal(verdicts[1-index].body.detail,'TABLE_CONFLICT');
 assert.ok(BigInt(await revision())>BigInt(before));
 assert.equal((await snapshot(rival)).reservations.find(r=>r.id===ack.reservationId).status,'seated');
 assert.equal((await snapshot(winner)).reservations.find(r=>r.id===ack.reservationId).walkin_type,'exterieur');
 assert.equal(await db.ok(`select count(*) from ${scope}.lf405_live_claim(${lit(target)},clock_timestamp())`),'1');
 const afterInstall=await revision();
 await roomState('reserve');
 assert.deepEqual(await expect(winner,25,key,200),ack,'lost response receipt wins over later room state');
 await expect(winner,25,key,409,'COMMAND_CHANGED',3);
 await expect(rival,25,key,403);
 assert.equal((await audit()).length,1);
 assert.deepEqual((await audit()).map(r=>[r.employee_id,r.post_id,r.reservation_id,r.guests]),[[winner.emp.id,
  await db.ok(`select auth_user from ${scope}.eligible_post(${bytes(winner.credential)})`),ack.reservationId,2]]);
 const version=await db.ok(`select edit_version from public.reservations where id=${lit(ack.reservationId)}`);
 assert.deepEqual(await api.action(winner.credential,winner.token,'release',ack.reservationId,version),{ok:true});
 assert.equal(await db.ok(`select status from public.reservations where id=${lit(ack.reservationId)}`),'released');
 assert.deepEqual(await expect(winner,25,key,200),ack,'old command cannot install again after release');
 assert.ok(BigInt(await revision())>BigInt(afterInstall));
 await roomState('open');
 await setRanks(true);
 await expect(pa,24,817,403);
 await expect(pb,23,817,403);
 assert.equal((await snapshot(pb)).rights.can.walkinExterior,true);
 await expect(pb,24,817,200);
 await db.ok(`update ${scope}.employee_sessions set expires_at=clock_timestamp()-interval '1 second' where token_hash=${bytes(pa.token)};
  update ${scope}.employee_sessions set revoked_at=clock_timestamp() where token_hash=${bytes(pb.token)};`);
 assert.deepEqual(await snapshot(pa),{ok:false,code:'denied'});
 await expect(pa,25,818,403);
 await expect(pb,24,818,403);
 const receipts=await audit();
 assert.equal(receipts.length,2);
 if (process.argv.includes('--postgrest')) await require('./lf366-station-auth-boundary.cjs')(db,await revision());
 const guarded=await db.sql(require('node:fs').readFileSync(require('node:path').join(__dirname,'../..',proposal+'ROLLBACK.sql'),'utf8'));
 assert.match(guarded.stderr,/désarmement et catalogue original requis/);
 await db.ok(`delete from ${scope}.lf366_walkin_permissions where restaurant_id=${lit(venue)} and (service_day,service_key)=(${addressSql});`);
 await db.apply(proposal+'ROLLBACK.sql');
 assert.deepEqual(await catalogue(),original);
 assert.deepEqual(await audit(),receipts);
 console.log('PASS LF366 Passage: HTTP handler with real PostgreSQL, scoped PIN OFF/ON, private ACL, two-post race, exact retry/release, service/room/capacity conflicts, audit and rollback');
};
