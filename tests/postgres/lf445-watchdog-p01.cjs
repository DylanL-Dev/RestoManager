'use strict';
// Proposal-only targeted runner. Copy into tests/postgres/ of the exact reviewed candidate checkout.
// Local Docker socket only via original runner; no hosted URL, DSN, credentials, workflow, scheduler, or mail.
const assert=require('node:assert/strict');
const {readFileSync,readdirSync,lstatSync}=require('node:fs');
const {execFileSync}=require('node:child_process');
const {join,resolve}=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const ROOT=resolve(__dirname,'../..');
const CANDIDATE='2c26c118e8b8e8196dbfe043868b63396486bfbb';
const sha=s=>createHash('sha256').update(s).digest('hex');
const gitBlob=s=>createHash('sha1').update(`blob ${s.length}\0`).update(s).digest('hex');
// Independently selected checkout identity, not calculated from the checkout during recipe invocation.
const pinnedHead=process.env.LF445_EXPECTED_HEAD,pinnedTree=process.env.LF445_EXPECTED_TREE;
const IMAGE='postgres:17-bookworm@sha256:665dc7b37ac52a17e298511414c21d23ffa4e6a6ef6225b3e5d59c7afb35e994';
const ADDED=['tests/postgres/lf445-watchdog-p01.cjs','tests/postgres/proposals/lf445-readonly-arm.PROPOSAL.sql.txt','tests/postgres/proposals/watchdog.PROPOSAL.sql.txt'].sort();
const DEPS=['tests/postgres','supabase/migrations','supabase/scripts','supabase/proposals'];
const cleanEnv={...process.env};
for(const key of Object.keys(cleanEnv))if(key.startsWith('GIT_')||['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH'].includes(key))delete cleanEnv[key];
const git=(...args)=>execFileSync('git',['--no-replace-objects','-c','core.fsmonitor=false','-c','core.untrackedCache=false','-C',ROOT,...args],{env:cleanEnv,encoding:'utf8',maxBuffer:12*1024*1024});
function walk(rel,files){
 const full=join(ROOT,rel),st=lstatSync(full);
 assert.ok(!st.isSymbolicLink(),'dependency symlink: '+rel);
 if(st.isDirectory()){for(const leaf of readdirSync(full))walk(rel+'/'+leaf,files);return}
 assert.ok(st.isFile(),'dependency not regular file: '+rel);files.push(rel);
}
function verifyCheckout(){
 assert.match(pinnedHead||'',/^[a-f0-9]{40}$/,'independently approved HEAD required');
 assert.match(pinnedTree||'',/^[a-f0-9]{40}$/,'independently approved tree required');
 assert.equal(git('rev-parse','--verify','HEAD^{commit}').trim(),pinnedHead);
 assert.equal(git('rev-parse','--verify','HEAD^{tree}').trim(),pinnedTree);
 assert.equal(git('rev-parse','--verify',CANDIDATE+'^{commit}').trim(),CANDIDATE);
 git('merge-base','--is-ancestor',CANDIDATE,pinnedHead);
 const changes=git('diff','--name-status','-z','--no-renames',CANDIDATE,pinnedHead,'--').split('\0').filter(Boolean);
 assert.equal(changes.length,ADDED.length*2,'only exact three addition paths allowed');
 const added=[];for(let i=0;i<changes.length;i+=2){assert.equal(changes[i],'A');added.push(changes[i+1])}
 assert.deepEqual(added.sort(),ADDED);
 assert.equal(git('status','--porcelain=v1','--untracked-files=all').trim(),'','checkout/index must be clean');
 const known=new Map();
 for(const row of git('ls-tree','-r','-z',pinnedHead,'--',...DEPS).split('\0').filter(Boolean)){
  const match=row.match(/^(100644|100755) blob ([a-f0-9]{40})\t(.+)$/s);assert.ok(match,'non-regular dependency in exact tree');
  assert.ok(!known.has(match[3]));known.set(match[3],match[2]);
 }
 for(const parent of ['tests','supabase']){const st=lstatSync(join(ROOT,parent));assert.ok(st.isDirectory()&&!st.isSymbolicLink(),'dependency ancestor must be a physical directory')}
 const actual=[];for(const dir of DEPS)walk(dir,actual);
 assert.deepEqual(actual.sort(),[...known.keys()].sort(),'unexpected ignored/untracked/missing dependency');
 for(const file of actual)assert.equal(gitBlob(readFileSync(join(ROOT,file))),known.get(file),'dependency blob mismatch: '+file);
 // No source module is loaded until identity + actual dependency blobs are verified.
 return {head:pinnedHead,tree:pinnedTree};
}
function verifyLocalImage(){
 const inspected=JSON.parse(execFileSync('docker',['--host=unix:///var/run/docker.sock','image','inspect',IMAGE],{env:cleanEnv,encoding:'utf8',timeout:10000}));
 assert.equal(inspected.length,1);const image=inspected[0];assert.equal(image.Os,'linux');
 assert.ok((image.RepoDigests||[]).some(ref=>/^(?:docker\.io\/library\/|library\/)?postgres@sha256:665dc7b37ac52a17e298511414c21d23ffa4e6a6ef6225b3e5d59c7afb35e994$/.test(ref)),'exact image digest must already be local; no pull');
 assert.match(image.Id||'',/^sha256:[a-f0-9]{64}$/);return image.Id;
}
const checkout=verifyCheckout();
const watchdog=readFileSync(join(__dirname,'proposals','watchdog.PROPOSAL.sql.txt'),'utf8');
const arm=readFileSync(join(__dirname,'proposals','lf445-readonly-arm.PROPOSAL.sql.txt'),'utf8');
assert.equal(sha(watchdog),'1b74af68779c342ffeb87b98e85a5fe16f0cd54c5283c027f3158c1b01f8b924');
assert.equal(sha(arm),'d752f980a66a26e8ea20770534dfe9aa367dc203ba9b355f929461e1d24c530a');
assert.equal(gitBlob(readFileSync(join(__dirname,'rm012-support.cjs'))),'aa989fd011ece7383b75ec8c8216c3d8923e8948');
assert.equal(gitBlob(readFileSync(join(__dirname,'lf445-readonly-qa.cjs'))),'306fded55c3cfc19dc84d8c0d07fb133e6f01dda');
const {start,uid,rid,booking,lit}=require('./rm012-support.cjs');
const manifest=sha(JSON.stringify({base:CANDIDATE,head:checkout.head,tree:checkout.tree,watchdog:sha(watchdog),arm:sha(arm),image:IMAGE}));
const target=rid(1),other=rid(2),actor=uid(3),otherActor=uid(6);
const role='resto_service_writer'; // existing fixture-only NOLOGIN role
const name='private.lf445_watchdog_ledger';
const tick='select private.lf445_watchdog_tick();';
const tickQuery="select jsonb_build_object('pid',pg_backend_pid(),'started',(select backend_start from pg_stat_activity where pid=pg_backend_pid()),'xid',pg_current_xact_id()::text,'result',private.lf445_watchdog_tick());";
const stampValid=v=>{assert.ok(Number.isInteger(v.pid)&&v.pid>0&&typeof v.started==='string'&&/^\d+$/.test(v.xid));return v};
const sameSession=(a,b)=>a.pid===b.pid&&a.started===b.started;
const stamp=async(db,expected,prior=null,executor=null)=>{
 const s=stampValid(await db.json(tickQuery));assert.equal(s.result,expected);
 if(prior){assert.notEqual(s.xid,prior.xid);assert.ok(!sameSession(s,prior),'new observer session expected')}
 if(executor)assert.ok(!sameSession(s,executor),'observer must differ from dedicated executor');
 console.log('TICK_PROOF',JSON.stringify(s));return s;
};
const adm=(token,deadline)=>`select private.lf445_watchdog_admit(${lit(token)}::uuid,${lit(deadline)}::timestamptz);`;
const status="select public.reception_exterior_command_v1('status',null);";
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const exLock="hashtextextended('lf445-readonly-qa-wrapper',0)";
const ids=Array.from({length:8},(_,i)=>booking(i+1));
const uuidArray=`ARRAY[${ids.map(lit).join(',')}]::uuid[]`;
const receipt=(tenant,who,key,res)=>`insert into private.lf391_reception_receipts_v2(command_id,restaurant_id,actor_id,booking_type,request_digest,reservation_id) values(${[key,tenant,who,'exterieur'].map(lit).join(',')},decode(repeat('ab',32),'hex'),${lit(res)});`;
const slot=(tenant,who,key)=>`insert into private.lf391_reception_exterior_slot_v1(restaurant_id,actor_id,command_id) values(${[tenant,who,key].map(lit).join(',')});`;
const fp=tenant=>`select jsonb_build_object('slots',(select coalesce(jsonb_agg(to_jsonb(x) order by command_id),'[]') from private.lf391_reception_exterior_slot_v1 x where restaurant_id=${lit(tenant)}),'receipts',(select coalesce(jsonb_agg(to_jsonb(x) order by command_id),'[]') from private.lf391_reception_receipts_v2 x where restaurant_id=${lit(tenant)}),'reservations',(select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from public.reservations x where restaurant_id=${lit(tenant)}),'mail',(select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from private.rm015_mail x where restaurant_id=${lit(tenant)}));`;
const phase=db=>db.ok(`select phase from ${name} where singleton;`);
const deny=async(db,s,code='')=>{const r=await db.sql(s);assert.notEqual(r.code,0,'expected denial');if(code)assert.match(r.stderr,new RegExp('ERROR:\\s+'+code+':'));return r.stderr};
const apply=(db,path)=>db.ok(readFileSync(join(ROOT,path),'utf8'));
const after=async(db)=>assert.equal(await db.ok("select to_regprocedure('private.lf445_watchdog_tick()') is null and to_regclass('private.lf445_watchdog_ledger') is null;"),'t');
async function isolated(){
 verifyCheckout();const imageId=verifyLocalImage();
 console.log('CHECKOUT_PROOF',JSON.stringify({...checkout,base:CANDIDATE,imageId,image:IMAGE}));
 process.env.RM015_SCHEMA='1';
 const db=await start();
 try{
  assert.match(db.container,/^rm012-tests-[0-9]+-[0-9a-f]+$/);
  const ins=await db.docker(['inspect','--format','{{.HostConfig.NetworkMode}}|{{json .HostConfig.PortBindings}}',db.container]);
  assert.equal(ins.code,0);assert.match(ins.stdout.trim(),/^none\|(null|\{\})$/);
  assert.equal(await db.ok('select current_database()'),'rm012');
  assert.match(await db.ok('show server_version'),/^17\./);
  assert.equal(await db.ok("select (current_user='postgres' and exists(select from public.restaurants where id="+lit(target)+" and name='Restaurant fictif A') and exists(select from public.staff_profiles where user_id="+lit(actor)+" and role='reception' and active))::text"),'true');
  assert.deepEqual(await db.json("select jsonb_agg(rolname order by rolname) from pg_roles where rolsuper;"),['postgres']);
  await apply(db,'supabase/proposals/rm-reception-370/reception-gateway-v1.PROPOSAL.sql');
  await apply(db,'supabase/migrations/20261113015700_john_exterior_guest_required_dev.sql');
  const engine=readFileSync(join(ROOT,'supabase/proposals/rm-reception-391/reception-booking-v2.PROPOSAL.sql'),'utf8');
  assert.equal(sha(engine),'971617cc6d8bdc7add2f9adcf49e2760f4c8ab4f6eb2bf7fea6769d63a30f953');
  await db.ok(engine); // no production ARM; private exact QA source only
  await db.ok(`insert into public.reservations(id,guest_name,hotel_room,party_size,starts_at,ends_at,notes,restaurant_id)
    select ('50000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'Fixture LF445 '||i,(100+i)::text,2,
    (((clock_timestamp() at time zone 'Europe/Paris')::date+1)+time '12:00') at time zone 'Europe/Paris',
    (((clock_timestamp() at time zone 'Europe/Paris')::date+1)+time '13:30') at time zone 'Europe/Paris',
    '[RESTOMANAGER:HOTEL]',${lit(target)} from generate_series(5,8) i;
    insert into public.reservation_tables(reservation_id,table_id,restaurant_id)
    select r.id,('40000000-0000-4000-8000-'||right(r.id::text,12))::uuid,r.restaurant_id from public.reservations r where r.id=any(ARRAY[${ids.slice(4).map(lit).join(',')}]::uuid[]);
    update public.reservations set starts_at=(((clock_timestamp() at time zone 'Europe/Paris')::date+1)+time '12:00') at time zone 'Europe/Paris', ends_at=(((clock_timestamp() at time zone 'Europe/Paris')::date+1)+time '13:30') at time zone 'Europe/Paris' where restaurant_id=${lit(target)};`);
  assert.deepEqual(await db.json(`select jsonb_agg(id order by id) from public.reservations where restaurant_id=${lit(target)};`),ids);
  assert.equal(await db.ok(`select count(*) from private.rm015_mail where restaurant_id=${lit(target)} or restaurant_id=${lit(other)};`),'0');
  return db;
 }catch(e){await db.stop();throw e}
}
const install=watchdog.replaceAll('__VERIFIED_EXISTING_SUPERUSER_ROLES__','postgres'); // exact independent fixture manifest ONLY
// Owner-only fixture diagnostic: no rows or customer fields; actual PG17 privilege and membership matrix.
const intrinsic={pg_read_all_data:{oid:6181,table:['SELECT'],column:['SELECT']},pg_write_all_data:{oid:6182,table:['DELETE','INSERT','UPDATE'],column:['INSERT','UPDATE']},pg_maintain:{oid:6337,table:['MAINTAIN'],column:[]}};
const matrixQuery=relation=>`select jsonb_agg(jsonb_build_object('oid',r.oid::bigint,'name',r.rolname,'login',r.rolcanlogin,
 'table',ARRAY(select v from unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) p(v) where has_table_privilege(r.oid,${lit(relation)}::regclass,v) order by v),
 'column',ARRAY(select v from unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) p(v) where has_any_column_privilege(r.oid,${lit(relation)}::regclass,v) order by v),
 'member',ARRAY(select g::bigint from unnest(ARRAY[10,6181,6182,6337]::oid[]) p(g) where g<>r.oid and pg_has_role(r.oid,g,'MEMBER') order by g),
 'oldBlocker',NOT(r.rolname in ('pg_read_all_data','pg_write_all_data') and not r.rolcanlogin and r.oid<16384) AND
 (pg_has_role(r.oid,'postgres'::regrole::oid,'MEMBER') OR pg_has_role(r.oid,'pg_read_all_data'::regrole::oid,'MEMBER') OR pg_has_role(r.oid,'pg_write_all_data'::regrole::oid,'MEMBER') OR
 has_table_privilege(r.oid,${lit(relation)}::regclass,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') OR has_any_column_privilege(r.oid,${lit(relation)}::regclass,'SELECT,INSERT,UPDATE,REFERENCES'))) order by r.oid)
 from pg_roles r where not r.rolsuper and r.oid<>'postgres'::regrole::oid;`;
function assertIntrinsic(matrix){
 for(const [name,expected] of Object.entries(intrinsic)){
  const r=matrix.find(row=>row.name===name);assert.ok(r,'missing exact PG17 intrinsic role '+name);assert.equal(r.oid,expected.oid);assert.equal(r.login,false);assert.deepEqual(r.table,expected.table);assert.deepEqual(r.column,expected.column);assert.deepEqual(r.member,[]);
 }
}
async function redDiagnostic(db){
 assert.equal(await db.ok('select current_user;'),'postgres');
 const matrix=await db.json(`begin;create table private.lf445_acl_role_probe(probe integer);revoke all on private.lf445_acl_role_probe from public,anon,authenticated,service_role;${matrixQuery('private.lf445_acl_role_probe')}rollback;`);
 assert.equal(await db.ok("select to_regclass('private.lf445_acl_role_probe') is null;"),'t');
 // Reproduce the exact previous predicate without failing or logging any data; no claim about old culprit until observed here.
 console.log('ACL_P02_REDPREDICATE',JSON.stringify(matrix.filter(r=>r.oldBlocker)));
 console.log('ACL_P03_INTRINSIC_PROBE',JSON.stringify(matrix.filter(r=>Object.hasOwn(intrinsic,r.name))));
 assertIntrinsic(matrix);assert.ok(matrix.some(r=>r.name==='pg_maintain'&&r.oldBlocker),'PG17 maintain intrinsic role must reproduce prior predicate');
}
async function installChecks(db){
 await redDiagnostic(db);
 // Focused PG17 regression for the real 22023 failure. No pg_catalog writes.
 assert.equal(await db.ok("select proisstrict from pg_proc where oid='pg_catalog.aclexplode(aclitem[])'::regprocedure;"),'t');
 const probe=v=>`select count(*) from (select ${v} as v) a cross join lateral aclexplode(CASE WHEN cardinality(v)=0 AND coalesce(array_ndims(v),0)<=1 THEN NULL::aclitem[] ELSE v END) x where x.grantee<>'postgres'::regrole::oid or x.grantor<>'postgres'::regrole::oid;`;
 const own="makeaclitem('postgres'::regrole::oid,'postgres'::regrole::oid,'SELECT',false)",foreign=`makeaclitem('${role}'::regrole::oid,'postgres'::regrole::oid,'SELECT',false)`;
 assert.equal(await db.ok(probe('NULL::aclitem[]')),'0');assert.equal(await db.ok(probe("'{}'::aclitem[]")),'0');assert.equal(await db.ok(probe(`ARRAY[${own}]`)),'0');assert.equal(await db.ok(probe(`ARRAY[${foreign}]`)),'1');
 await deny(db,probe(`ARRAY[ARRAY[${own}],ARRAY[${foreign}]]`),'22023');await deny(db,probe('ARRAY[NULL::aclitem]'),'22004');
 const reject=async(source,reason)=>{assert.match(await deny(db,source),reason);await after(db)};
 await reject(watchdog,/existing superuser manifest mismatch/); // placeholder refuses
 await reject(watchdog.replaceAll('__VERIFIED_EXISTING_SUPERUSER_ROLES__','unknown'),/existing superuser manifest mismatch/);
 await reject(`set role ${role};\n${install}`,/exact owner only/);
 // Test-only grant inserted in disposable install transaction; guard must reject before COMMIT, no objects/grants survive.
 const column=install.replace('DO $install_acl$',`grant select(run_token) on table private.lf445_watchdog_ledger to ${role};\nDO $install_acl$`);
 assert.notEqual(column,install);await reject(column,/ledger default\/column ACL exposure/);
 await db.ok(`alter default privileges for role postgres in schema private grant execute on functions to ${role};`);
 try{await reject(install,/helper owner\/default ACL exposure/)}finally{await db.ok(`alter default privileges for role postgres in schema private revoke execute on functions from ${role};`)}
 await db.ok(`alter default privileges for role postgres in schema private grant select on tables to ${role};`);
 try{await reject(install,/ledger default\/column ACL exposure/)}finally{await db.ok(`alter default privileges for role postgres in schema private revoke select on tables from ${role};`)}
 // Test-only memberships to existing fixture role. All three groups rejected; no roles created/altered.
 for(const group of Object.keys(intrinsic)){
  assert.equal(await db.ok(`select pg_has_role(${lit(role)},${lit(group)},'MEMBER');`),'f');
  await db.ok(`grant ${group} to ${role} with inherit true, set true, admin false;`);
  try{const failure=await deny(db,install);assert.match(failure,/effective ledger access outside approved owner/);assert.match(failure,new RegExp('role='+role+' .*unexpected_member_of_oid='+intrinsic[group].oid));await after(db)}
  finally{await db.ok(`revoke ${group} from ${role};`)}
 }
 // A membership with neither INHERIT nor SET still violates the guard's no-membership policy.
 await db.ok(`grant pg_maintain to ${role} with inherit false, set false, admin false;`);
 try{
  assert.deepEqual(await db.json(`select jsonb_build_array(pg_has_role(${lit(role)},'pg_maintain','MEMBER'),pg_has_role(${lit(role)},'pg_maintain','USAGE'),pg_has_role(${lit(role)},'pg_maintain','SET'));`),[true,false,false]);
  const failure=await deny(db,install);assert.match(failure,/effective ledger access outside approved owner/);assert.match(failure,new RegExp('role='+role+' .*unexpected_member_of_oid=6337'));await after(db);
 }finally{await db.ok(`revoke pg_maintain from ${role};`)}
 assert.equal(await db.ok(`select not (pg_has_role(${lit(role)},'pg_read_all_data','MEMBER') or pg_has_role(${lit(role)},'pg_write_all_data','MEMBER') or pg_has_role(${lit(role)},'pg_maintain','MEMBER'));`),'t');
 console.log('PASS PG17 ACL empty/null and malformed arrays, exact install denial reasons');
}
function pollSignal(token,flag){return `do $wait$ declare limit_at timestamptz:=clock_timestamp()+interval '15 seconds'; begin loop exit when exists(select from private.lf445_test_signal where token=${lit(token)} and flag=${lit(flag)}); if clock_timestamp()>limit_at then raise exception 'fixture signal timeout'; end if; perform pg_sleep(.05); end loop; end $wait$;`}
async function until(get,match){const end=Date.now()+12000;do{const value=await get();if(match(value))return value;await sleep(50)}while(Date.now()<end);throw Error('fixture condition timeout')}
async function launch(db,meta,token){
 const render=arm.replaceAll('__LOCAL_FIXTURE_TENANT__',target).replaceAll('__LOCAL_FIXTURE_IDS__',ids.map(lit).join(',')).replaceAll('__QA_UID__',actor).replaceAll('__QA_DAY__',meta.day).replaceAll('__QA_EXPIRY__',meta.deadline).replaceAll('__QA_RUN_TOKEN__',token).replaceAll('__QA_DURATION__','90').replaceAll('__QA_SLOTS__',JSON.stringify([meta.slot])).replaceAll('__QA_CANDIDATE_SHA__',checkout.head).replaceAll('__QA_MANIFEST_SHA__',manifest);
 assert.ok(!/__QA_|__LOCAL_/.test(render));
 await db.ok(`insert into private.lf445_test_signal values(${lit(token)},'WAIT');`);
 let transcript='';
 const pending=db.sql(`select 'EXEC:'||jsonb_build_object('pid',pg_backend_pid(),'started',(select backend_start from pg_stat_activity where pid=pg_backend_pid()))::text;${pollSignal(token,'ARM')}\n${render}\nselect 'ARMED';${pollSignal(token,'EXIT')}`,s=>{transcript=s});
 const identity=await until(()=>Promise.resolve(transcript.split('\n').find(x=>x.startsWith('EXEC:'))),Boolean).then(x=>JSON.parse(x.slice(5)));
 assert.ok(Number.isInteger(identity.pid)&&identity.started);
 return {identity,pending,armed:()=>until(()=>Promise.resolve(transcript),s=>s.split('\n').includes('ARMED')),signal:flag=>db.ok(`update private.lf445_test_signal set flag=${lit(flag)} where token=${lit(token)};`)};
}
async function prepare(db,token,meta,identity){
 const sql=`insert into ${name}(singleton,run_token,candidate_sha,manifest_sha,tenant,actor,fixture_ids,paris_day,close_at,deadline,executor_pid,executor_start,baseline_catalog,baseline_data,phase) values(true,${[token,checkout.head,manifest,target,actor].map(lit).join(',')},${uuidArray},${lit(meta.day)},${lit(meta.close_at)},${lit(meta.deadline)},${identity.pid},${lit(identity.started)},private.lf445_watchdog_catalog(false),private.lf445_watchdog_data(${lit(target)},${uuidArray}),'PREPARED');`;
 await db.ok(sql);const p1=await stamp(db,'PREPARED',null,identity);const p2=await stamp(db,'PREPARED',p1,identity);assert.notEqual(p2.pid,p1.pid,'two distinct live observer backend PIDs expected'); // distinct psql tx, not genuine pg_cron
}
async function expectClosed(db,identity){
 const result=await db.ok(`begin;${tickQuery}${tickQuery}commit;`);
 const [a,again]=result.split('\n').map(line=>stampValid(JSON.parse(line)));assert.equal(a.result,'CLOSED');assert.equal(again.result,'WAIT_COMMIT');
 assert.ok(sameSession(a,again));assert.equal(a.xid,again.xid);assert.ok(!sameSession(a,identity));
 const durable=await db.json(`select jsonb_build_object('phase',phase,'closure_xid',closure_xid::text,'reader_pid',pg_backend_pid(),'reader_xid',pg_current_xact_id()::text) from ${name} where singleton;`);
 assert.equal(durable.phase,'CLOSED');assert.equal(durable.closure_xid,a.xid);assert.notEqual(durable.reader_xid,a.xid);assert.notEqual(durable.reader_pid,a.pid);
 console.log('CLOSURE_PROOF',JSON.stringify({a,again,durable}));return a;
}
async function runCase(mode){
 const db=await isolated();let executor,preparedCall;
 try{
  if(mode==='pristine')await installChecks(db);
  await db.ok(install);
  if(mode==='pristine'){const exact=await db.json(matrixQuery('private.lf445_watchdog_ledger'));assertIntrinsic(exact);console.log('ACL_P03_INTRINSIC_LEDGER',JSON.stringify(exact.filter(r=>Object.hasOwn(intrinsic,r.name))));}
  assert.equal(await db.ok(tick),'INERT');
  await db.ok('create table private.lf445_test_signal(token uuid primary key,flag text not null);');
  const token=randomUUID(),key=randomUUID(),keyB=randomUUID();
  await db.ok(receipt(target,actor,key,booking(3))+receipt(other,otherActor,keyB,booking(9))+slot(other,otherActor,keyB));
  const neighbour=await db.json(fp(other));
  const meta=await db.json("select jsonb_build_object('day',(clock_timestamp() at time zone 'Europe/Paris')::date,'slot',(((clock_timestamp() at time zone 'Europe/Paris')::date+1)+time '20:00') at time zone 'Europe/Paris','close_at',clock_timestamp()+interval '3 minutes','deadline',clock_timestamp()+interval '5 minutes');");
  executor=await launch(db,meta,token);
  await prepare(db,token,meta,executor.identity);
  if(mode==='prepared-pending'){
   await db.ok(slot(target,actor,randomUUID()));assert.equal(await db.ok(tick),'QUARANTINED');
   assert.equal(await db.ok("select to_regprocedure('public.reception_exterior_command_v1(text,uuid)') is null;"),'t');
   await executor.signal('ARM');const result=await executor.pending;assert.notEqual(result.code,0);assert.match(result.stderr,/watchdog admission denied/);
   console.log('PASS PREPARED pending slot refuses heartbeat and ARM');return;
  }
  await executor.signal('ARM');await executor.armed();assert.equal(await phase(db),'ARMED');
  // Valid actual fixture station status through exact wrapper; synthetic claim of existing runner only.
  assert.deepEqual(await db.json(db.ctx(3,status)),{phase:'idle'});
  if(mode==='pristine'){
   for(const heartbeat of ['null',"clock_timestamp()-interval '66 seconds'","clock_timestamp()+interval '5 seconds'"]){
    await db.ok(`update ${name} set heartbeat=${heartbeat} where singleton;`);assert.equal(await db.ok(adm(token,meta.deadline)),'f');await deny(db,db.ctx(3,status),'42883');
   }
   await db.ok(tick);assert.equal(await db.ok(adm(token,meta.deadline)),'t');
   // Hold exclusive lock in another real psql transaction; try-shared wrapper must deny, not wait/deadlock.
   let seen='';const holder=db.sql(`begin;select pg_advisory_xact_lock(${exLock});select 'LOCKED';select pg_sleep(2);commit;`,s=>{seen=s});
   await until(()=>Promise.resolve(seen),s=>s.split('\n').includes('LOCKED'));
   await deny(db,db.ctx(3,`set local lock_timeout='500ms';set local statement_timeout='1000ms';${status}`),'42883');assert.equal((await holder).code,0);
   // Actual prepared statement holds the shared admission lock until COMMIT; watchdog must return BUSY.
   const callToken=randomUUID();await db.ok(`insert into private.lf445_test_signal values(${lit(callToken)},'WAIT');`);
   let callOutput='';const prepared=db.sql(db.ctx(3,`prepare lf445_cached as ${status} execute lf445_cached;select 'SHARED_HELD';select pg_sleep(2);`)+`select 'AFTER_COMMIT';${pollSignal(callToken,'REPLAY')} ${db.ctx(3,'execute lf445_cached;')}`,s=>{callOutput=s});
   preparedCall={pending:prepared,signal:()=>db.ok(`update private.lf445_test_signal set flag='REPLAY' where token=${lit(callToken)};`)};
   await until(()=>Promise.resolve(callOutput),s=>s.split('\n').includes('SHARED_HELD'));
   assert.equal(await db.ok(tick),'BUSY');await until(()=>Promise.resolve(callOutput),s=>s.split('\n').includes('AFTER_COMMIT'));
   // Neighbour changes shall not affect target snapshot; preserve complete neighbour afterwards.
   await db.ok(`update private.lf391_reception_receipts_v2 set request_digest=decode(repeat('cd',32),'hex') where restaurant_id=${lit(other)};`);
  }
  if(mode==='pending')await db.ok(slot(target,actor,randomUUID()));
  if(mode==='confirmed-unacked')await db.ok(slot(target,actor,key));
  if(mode==='receipt-drift')await db.ok(`update private.lf391_reception_receipts_v2 set request_digest=decode(repeat('ef',32),'hex') where restaurant_id=${lit(target)};`);
  const neighbourFinal=await db.json(fp(other));if(mode!=='pristine')assert.deepEqual(neighbourFinal,neighbour);
  // Fixture-only deadline injection; no production mechanism or permanent state change.
  await db.ok(`update ${name} set close_at=clock_timestamp()-interval '1 second' where singleton;`);
  assert.equal(await db.ok(adm(token,meta.deadline)),'f');await deny(db,db.ctx(3,status),'42883');
  const closing=await expectClosed(db,executor.identity);const waiting=await stamp(db,'WAIT_EXECUTOR_EXIT',closing,executor.identity);assert.notEqual(waiting.xid,closing.xid);
  const oldIdentity=executor.identity;await executor.signal('EXIT');assert.equal((await executor.pending).code,0);executor=null;
  if(mode==='pristine'){
   const disarmed=await stamp(db,'DISARMED',waiting,oldIdentity);assert.notEqual(disarmed.xid,closing.xid);await stamp(db,'DISARMED',disarmed,oldIdentity);
   assert.equal(await db.ok(`select baseline_catalog=private.lf445_watchdog_catalog(true) and baseline_data=private.lf445_watchdog_data(tenant,fixture_ids) from ${name};`),'t');
   await deny(db,db.ctx(3,status),'42883');
   await preparedCall.signal();const replay=await preparedCall.pending;assert.notEqual(replay.code,0);assert.match(replay.stderr,/ERROR:\s+42883:/);preparedCall=null;
  }else{
   const targetBefore=await db.json(fp(target));const quarantined=await stamp(db,'QUARANTINED',waiting,oldIdentity);assert.notEqual(quarantined.xid,closing.xid);await stamp(db,'QUARANTINED',quarantined,oldIdentity);
   assert.deepEqual(await db.json(fp(target)),targetBefore);await deny(db,db.ctx(3,status),'42883');
  }
  assert.deepEqual(await db.json(fp(other)),neighbourFinal);
  console.log('PASS P01 real isolated case '+mode);
 }finally{
  if(preparedCall){try{await preparedCall.signal();await preparedCall.pending}catch(_){/* disposable container removed below */}}
  if(executor){try{await executor.signal('EXIT');await executor.pending}catch(_){/* disposable container removed below */}}
  await db.stop();
 }
}
(async()=>{for(const mode of ['pristine','prepared-pending','pending','confirmed-unacked','receipt-drift'])await runCase(mode)})().catch(e=>{console.error(e);process.exitCode=1});
