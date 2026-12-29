'use strict';
const assert = require('node:assert/strict');
const {venue,otherVenue,manager,receiver,lit} = require('./rm-employee-service-support.cjs');
const {uid} = require('./rm012-support.cjs');
const scope = 'employee_isolation_private';
const proposal = 'supabase/proposals/rm-lf366-station-walkin/manager-recovery-v1.';
const primitive = `${scope}.lf366_walkin_manager_resolve(uuid,uuid,uuid,text)`;
const journal = `${scope}.lf366_walkin_manager_audit`;
const origin = 'https://manager-synthetic.example.invalid';
const jwt = (actor,session)=>['fixture',Buffer.from(JSON.stringify({sub:actor,session_id:session})).toString('base64url'),'verified'].join('.');

module.exports = async function managerRecovery(db,actors) {
 const {employeeHandler}=await import('../../supabase/functions/_shared/rm-employee-gateway.mjs');
 const primitiveDefinition=()=>db.json(`select jsonb_build_array(pg_get_functiondef(oid),proowner,proacl)
  from pg_proc where oid=${lit(primitive)}::regprocedure`);
 const before=await primitiveDefinition();
 const apply=()=>db.apply(proposal+'PROPOSAL.sql');
 await apply();
 assert.deepEqual(await primitiveDefinition(),before);
 assert.equal(await db.ok(`select has_function_privilege('rm_employee_isolation_service',${lit(primitive)},'EXECUTE')
  or has_table_privilege('rm_employee_isolation_service','${scope}.lf366_walkin_manager_audit','SELECT')
  or has_function_privilege('authenticated','${scope}.lf366_walkin_manager_read_v1(uuid,uuid)','EXECUTE')
  or has_function_privilege('service_role','${scope}.lf366_walkin_manager_finish_v1(uuid,uuid,uuid,uuid,text)','EXECUTE')`),'f');

 const otherLocal=uid(802), otherLocalSession=uid(803), noStaff=uid(804), noStaffSession=uid(805);
 await db.ok(`insert into auth.users(id) values(${lit(otherLocal)}),(${lit(noStaff)});
  insert into auth.sessions(id,user_id) values(${lit(otherLocalSession)},${lit(otherLocal)}),(${lit(noStaffSession)},${lit(noStaff)});
  insert into public.staff_profiles(user_id,restaurant_id,display_name,role,active)
   values(${lit(otherLocal)},${lit(venue)},'Responsable fictif B','fb_admin',true);`);
 const managerA=[manager,actors.sessionA], managerB=[otherLocal,otherLocalSession];
 const other=[actors.otherManager,actors.sessionOther];
 const reception=[receiver,actors.sessionReception], employee=[noStaff,noStaffSession];
 const authorization=identity=>'Bearer '+jwt(...identity);
 const known=new Map([managerA,managerB,other,reception,employee,[manager,actors.sessionOther]]
  .map(identity=>[authorization(identity),identity[0]]));

 const sqlTo=(fn,...args)=>`select ${scope}.lf366_walkin_manager_${fn}_v1(${args.map(lit).join(',')})`;
 const execute=async(fn,...args)=>{
  const response=await db.sql(`begin;set local role rm_employee_isolation_service;${sqlTo(fn,...args)};commit;`);
  if(response.code)throw Object.assign(Error('isolated SQL verdict'),{
   code:response.stderr.match(/ERROR:\s+(\w{5}):/)?.[1],detail:response.stderr.match(/DETAIL:\s+(\w+)/)?.[1]
  });
  return JSON.parse(response.stdout.trim());
 };
 function transport(verified = async bearer=>known.get(bearer)??null) {
  const handler=employeeHandler({config:{managerOrigin:origin,stationOrigin:'https://station-synthetic.example.invalid'},
   managerId:verified,database:{
    managerWalkinRead:(...args)=>execute('read',...args),
    managerWalkinResolve:(...args)=>execute('finish',...args)
   }});
  return async (bearer,body,site=origin)=>{
   const headers={Origin:site,'Content-Type':'application/json',...(bearer?{Authorization:bearer}:{})};
   const result=await handler(new Request('https://gateway-synthetic.example.invalid/',{method:'POST',headers,body:JSON.stringify(body)}));
   return {status:result.status,body:await result.json()};
  };
 }
 const send=transport();
 const read=(actor=managerA)=>send(authorization(actor),{operation:'manager-walkin-read'});
 const resolve=(post,command,phase,actor=managerA)=>send(authorization(actor),{operation:'manager-walkin-resolve',post,command,phase});
 const conflict=detail=>({status:409,body:{ok:false,code:'conflict',detail}});
 const denied={status:403,body:{ok:false,code:'denied'}};
 const entries=()=>db.json(`select coalesce(jsonb_agg(a order by command_id),'[]') from ${scope}.lf366_walkin_manager_audit a`);

 async function resolvePriorService(post,key) {
  const command=uid(key);
  const postLabel=await db.ok(`select label from ${scope}.employee_post_identities where auth_user=${lit(post)}`);
  const sample={post,postLabel,command,phase:'prepared',receipt:'absent'};
  assert.deepEqual(await read(),{status:200,body:{ok:true,hasMore:false,attempts:[sample]}});
  assert.deepEqual(await send(null,{operation:'manager-walkin-read'}),denied);
  for (const actor of [reception,employee,[manager,actors.sessionOther],[manager,uid(999)]])assert.deepEqual(await read(actor),denied);
  assert.deepEqual(await read(other),{status:200,body:{ok:true,hasMore:false,attempts:[]}});
  assert.deepEqual(await resolve(post,command,'prepared',other),conflict('COMMAND_CHANGED'));
  assert.deepEqual(await resolve(uid(999),command,'prepared'),conflict('COMMAND_CHANGED'));
  assert.deepEqual(await resolve(post,uid(999),'prepared'),conflict('COMMAND_CHANGED'));
  assert.deepEqual(await resolve(post,command,'installed'),conflict('COMMAND_CHANGED'));

  await db.ok(`update public.staff_profiles set active=false where user_id=${lit(manager)};`);
  assert.deepEqual(await read(),denied);
  assert.deepEqual(await resolve(post,command,'prepared'),denied);
  await db.ok(`update public.staff_profiles set active=true where user_id=${lit(manager)};
   update auth.sessions set not_after=clock_timestamp()-interval '1 minute' where id=${lit(actors.sessionA)};`);
  assert.deepEqual(await read(),denied);
  assert.deepEqual(await resolve(post,command,'prepared'),denied);
  await db.ok(`update auth.sessions set not_after=null where id=${lit(actors.sessionA)};
   update ${scope}.employee_module set enabled=false where restaurant_id=${lit(venue)};`);
  assert.deepEqual(await read(),denied);
  assert.deepEqual(await resolve(post,command,'prepared'),denied);
  await db.ok(`update ${scope}.employee_module set enabled=true where restaurant_id=${lit(venue)};`);
  assert.deepEqual(await entries(),[]);
  const results=await Promise.all([managerA,managerB].map(actor=>resolve(post,command,'prepared',actor)));
  assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
  const winner=results[0].status===200?managerA:managerB;
  assert.deepEqual(await resolve(post,command,'prepared',winner),{status:200,body:{ok:true}});
  const [event]=await entries();
  assert.deepEqual([event.actor_id,event.restaurant_id,event.post_id,event.command_id,event.observed_phase],
   [winner[0],venue,post,command,'prepared']);
  assert.ok(event.recorded_at);
  assert.deepEqual((await read()).body.attempts,[]);
  return winner;
 }

 async function checkBound() {
  await db.ok(`insert into ${scope}.lf366_walkin_attempts
   (restaurant_id,command_id,employee_id,post_id,service_day,service_key,table_id,guests,prepared_at)
   select v.id,('40000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,${lit(uid(940))},
    ('50000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,current_date,'lunch',${lit(uid(941))},2,clock_timestamp()
   from (values (${lit(venue)}::uuid,22),(${lit(otherVenue)}::uuid,1)) v(id,total)
   cross join lateral generate_series(900,899+v.total) n;`);
  const bounded=await read();
  assert.equal(bounded.status,200);
  assert.equal(bounded.body.hasMore,true);
  assert.equal(bounded.body.attempts.length,20);
  assert.ok(bounded.body.attempts.every(row=>Object.keys(row).sort().join(',')==='command,phase,post,postLabel,receipt' && row.postLabel==='Poste sans nom'));
  const isolated=await read(other);
  assert.equal(isolated.body.attempts.length,1);
  assert.equal(isolated.body.hasMore,false);
  await db.ok(`delete from ${scope}.lf366_walkin_attempts where employee_id=${lit(uid(940))}
    and restaurant_id in (${lit(venue)},${lit(otherVenue)});`);
 }

 async function checkNativeSerialization() {
  const ready=Promise.withResolvers();
  const reader=db.sql(`begin isolation level repeatable read;
   select active from public.staff_profiles where user_id=${lit(manager)};
   \\echo LF366_MANAGER_SNAPSHOT
   select pg_sleep(2);
   set local role rm_employee_isolation_service;
   ${sqlTo('read',...managerA)};commit;`,output=>{
   if(output.includes('LF366_MANAGER_SNAPSHOT'))ready.resolve();
  });
  await Promise.race([ready.promise,reader.then(()=>assert.fail('repeatable-read fixture did not acquire a snapshot'))]);
  await db.ok(`update public.staff_profiles set display_name='Responsable SQL fictif' where user_id=${lit(manager)};`);
  const verdict=await reader;
  assert.match(verdict.stderr,/40001:[^\n]*could not serialize/);
 }

 async function rollback() {
  const history=await entries();
  await db.apply(proposal+'ROLLBACK.sql');
  assert.deepEqual(await entries(),history);
  assert.deepEqual(await primitiveDefinition(),before);
  assert.deepEqual(await read(),{status:503,body:{ok:false,code:'unavailable'}});
 }

 async function checkReactivation(post,key,winner) {
  const command=uid(key);
  const oid=()=>db.ok(`select ${lit(journal)}::regclass::oid`);
  const attempt=()=>db.json(`select to_jsonb(a) from ${scope}.lf366_walkin_attempts a
   where restaurant_id=${lit(venue)} and command_id=${lit(command)}`);
  const tableOid=await oid(), history=await entries(), tombstone=await attempt();
  assert.equal(tombstone.phase,'cancelled');
  await rollback();
  const sql=require('node:fs').readFileSync(require('node:path').join(__dirname,'../..',proposal+'PROPOSAL.sql'),'utf8');
  const drifts=[
   [`alter table ${journal} rename observed_phase to changed_phase`, `alter table ${journal} rename changed_phase to observed_phase`,/structure inattendue/],
   [`alter table ${journal} owner to resto_service_writer`, `alter table ${journal} owner to postgres`,/propriétaire, RLS ou ACL inattendus/],
   [`alter table ${journal} disable row level security`, `alter table ${journal} enable row level security`,/propriétaire, RLS ou ACL inattendus/],
   [`create policy lf366_fixture on ${journal} using (true)`, `drop policy lf366_fixture on ${journal}`,/propriétaire, RLS ou ACL inattendus/],
   [`grant select on ${journal} to authenticated`, `revoke select on ${journal} from authenticated`,/propriétaire, RLS ou ACL inattendus/],
   [`grant select (actor_id) on ${journal} to authenticated`, `revoke select (actor_id) on ${journal} from authenticated`,/propriétaire, RLS ou ACL inattendus/]
  ];
  for(const [drift,restore,expected] of drifts){
   await db.ok(drift);
   try{
    const refusal=await db.sql(sql);
    assert.notEqual(refusal.code,0);
    assert.match(refusal.stderr,expected);
    assert.equal(await db.ok(`select to_regprocedure('${scope}.lf366_walkin_manager_read_v1(uuid,uuid)') is null`),'t');
   }finally{await db.ok(restore);}
   assert.deepEqual(await entries(),history);
  }
  await apply();
  assert.equal(await oid(),tableOid);
  assert.deepEqual(await primitiveDefinition(),before);
  assert.deepEqual((await read()).body.attempts,[]);
  assert.deepEqual(await resolve(post,command,'prepared',winner),{status:200,body:{ok:true}});
  assert.deepEqual(await entries(),history);
  assert.deepEqual(await attempt(),tombstone);
  console.log('PASS LF366 manager reactivation: exact retained audit OID, unchanged rows and tombstone, owner/RLS/ACL/schema drift rejected, idempotent replay');
 }
 return {managerA,read,resolve,resolvePriorService,checkBound,checkNativeSerialization,checkReactivation,apply,rollback,conflict,transport,entries};
};
