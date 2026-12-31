'use strict';
// Proposal-only targeted runner. Copy into tests/postgres/ of the exact reviewed candidate checkout.
// Local Docker socket only via original runner; fixture-only cron and HTTP, no hosted URL, DSN, credentials, workflow or mail.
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
async function isolated(withPolicy=false){
 verifyCheckout();const imageId=verifyLocalImage();
 console.log('CHECKOUT_PROOF',JSON.stringify({...checkout,base:CANDIDATE,imageId,image:IMAGE}));
 process.env.RM015_SCHEMA='1';
 const db=await start({withPolicy});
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
function pollSignal(token,flag){const seconds=flag==='EXIT'?35:15;return `do $wait$ declare limit_at timestamptz:=clock_timestamp()+interval '${seconds} seconds'; begin loop exit when exists(select from private.lf445_test_signal where token=${lit(token)} and flag=${lit(flag)}); if clock_timestamp()>limit_at then raise exception 'fixture signal timeout'; end if; perform pg_sleep(.05); end loop; end $wait$;`}
async function until(get,match,timeout=12000){const end=Date.now()+timeout;do{const value=await get();if(match(value))return value;await sleep(50)}while(Date.now()<end);throw Error('fixture condition timeout')}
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

// P04 only: no re-running the prior P03 ACL, drift or cached SQL cases.
const POSTGREST='postgrest/postgrest@sha256:4173b72e0be29cf15349dc827798c3e464c5f2cc7f9c1697022f9cd1874b4c36';
const CURL='curlimages/curl@sha256:94e9e444bcba979c2ea12e27ae39bee4cd10bc7041a472c4727a558e213744e6';
const {createHmac,randomBytes}=require('node:crypto');
function localDependencyPins(){
  for(const image of [POSTGREST,CURL]){
    const [info]=JSON.parse(execFileSync('docker',['--host=unix:///var/run/docker.sock','image','inspect',image],{env:cleanEnv,encoding:'utf8',timeout:10000}));
    assert.equal(info.Os,'linux');assert.equal(info.Architecture,'amd64');
    assert.ok(info.RepoDigests.some(x=>x===image||x==='docker.io/'+image),'independently pinned local image required: '+image);
    console.log('IMAGE_PIN',image,info.Id);
  }
  const deb=join(process.env.TMPDIR||'/tmp','restomanager-pg-cron-1.6.4-bookworm','pg-cron.deb');
  assert.equal(sha(readFileSync(deb)),'d224cb6f347feccacaef92ed850913d1aa9f726ff1417e478b68690c31b9d262','exact cached cron package required; no network fetch');
  // Debian package semver and SQL extension catalogue version are distinct.
  for(const [field,expected] of Object.entries({Package:'postgresql-17-cron',Version:'1.6.4-2.pgdg120+1',Architecture:'amd64'})){
    assert.equal(execFileSync('dpkg-deb',['-f',deb,field],{env:cleanEnv,encoding:'utf8',timeout:10000}).trim(),expected);
  }
  console.log('CRON_DEB_PACKAGE_PROOF','postgresql-17-cron','1.6.4-2.pgdg120+1','amd64');
}
const makeMeta=(db,seconds)=>db.json("select jsonb_build_object('day',(clock_timestamp() at time zone 'Europe/Paris')::date,'slot',(((clock_timestamp() at time zone 'Europe/Paris')::date+1)+time '20:00') at time zone 'Europe/Paris','close_at',clock_timestamp()+interval '"+seconds+" seconds','deadline',clock_timestamp()+interval '"+(seconds+10)+" seconds');");
const initSignal=db=>db.ok('create table private.lf445_test_signal(token uuid primary key,flag text not null);');
const seedLedger=async(db,token,meta,identity)=>{
 await db.ok(`insert into ${name}(singleton,run_token,candidate_sha,manifest_sha,tenant,actor,fixture_ids,paris_day,close_at,deadline,executor_pid,executor_start,baseline_catalog,baseline_data,phase) values(true,${[token,checkout.head,manifest,target,actor].map(lit).join(',')},${uuidArray},${lit(meta.day)},${lit(meta.close_at)},${lit(meta.deadline)},${identity.pid},${lit(identity.started)},private.lf445_watchdog_catalog(false),private.lf445_watchdog_data(${lit(target)},${uuidArray}),'PREPARED');`);
};
async function lateArm(){
 const db=await isolated(); let ex,holder;
 try{
  await db.ok(install);await initSignal(db);
  const meta=await makeMeta(db,6),token=randomUUID();
  ex=await launch(db,meta,token);await prepare(db,token,meta,ex.identity); // only prerequisite ticks, not scheduler proof
  // Start holder in last 2.4s; release AFTER close_at, but before ARM's 4s lock timeout.
  await db.ok(`select pg_sleep(greatest(0,extract(epoch from (${lit(meta.close_at)}::timestamptz-clock_timestamp()))-2.4));`);
  let seen='';
  holder=db.sql(`begin;select pg_advisory_xact_lock(${exLock});select 'LOCKED';select pg_sleep(greatest(0,extract(epoch from (${lit(meta.close_at)}::timestamptz-clock_timestamp()))+.3));commit;`,s=>{seen=s});
  await until(()=>Promise.resolve(seen),s=>s.split('\n').includes('LOCKED'),1500);
  await ex.signal('ARM');
  const waiting=await until(()=>db.json(`select jsonb_build_object('waiting',exists(select from pg_locks where pid=${ex.identity.pid} and locktype='advisory' and not granted),'before',clock_timestamp()<close_at) from ${name};`),x=>x.waiting&&x.before,1800);
  assert.equal((await holder).code,0);holder=null;
  const rejected=await ex.pending;ex=null;
  assert.notEqual(rejected.code,0);assert.match(rejected.stderr,/watchdog admission denied/);assert.doesNotMatch(rejected.stderr,/lock timeout/);
  assert.equal(await phase(db),'PREPARED');
  assert.equal(await db.ok("select to_regprocedure('public.reception_exterior_command_v1(text,uuid)') is null"),'t');
  assert.equal(await db.ok(`select private.lf445_watchdog_catalog(true)=baseline_catalog and private.lf445_watchdog_data(tenant,fixture_ids)=baseline_data from ${name}`),'t');
  console.log('LATE_ARM_PROOF',JSON.stringify(waiting),'exact post-lock admission denial; no public wrappers or data drift');
 }finally{
  if(holder)await holder.catch(()=>{});
  if(ex){try{await ex.signal('EXIT');await ex.pending}catch(_){}}
  assert.equal((await db.stop()).code,0,'fixture cleanup');
 }
}
async function restStart(db){
 const name=db.container+'-lf445-p04-rest',secret=randomBytes(32).toString('hex');
 const jwt=(sub,role)=>{
  const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
  const data=enc({alg:'HS256',typ:'JWT'})+'.'+enc({sub,role,exp:Math.floor(Date.now()/1000)+180});
  return data+'.'+createHmac('sha256',secret).update(data).digest('base64url');
 };
 // Fixture-only authenticator plus exact local auth.uid claim bridge used by existing PostgREST smoke.
 // No production Auth or tokens. No role reaches owner or built-in global groups.
 await db.ok(`create role lf445_p04_authenticator login noinherit;
 grant authenticated,anon,service_role to lf445_p04_authenticator;
 create or replace function auth.uid() returns uuid language sql stable as $$
 select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),
 nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;`);
 const stop=async()=>{const r=await db.docker(['rm','-f',name]);assert.equal(r.code,0,'REST fixture cleanup')};
 try{
  const started=await db.docker(['run','--pull=never','-d','--name',name,'--network','container:'+db.container,
  '-e','PGRST_DB_URI=postgresql://lf445_p04_authenticator@127.0.0.1/rm012','-e','PGRST_DB_SCHEMAS=public',
  '-e','PGRST_DB_ANON_ROLE=anon','-e','PGRST_SERVER_HOST=127.0.0.1','-e','PGRST_SERVER_PORT=38909',
  '-e','PGRST_JWT_SECRET='+secret,POSTGREST]);
  assert.equal(started.code,0,'REST fixture startup');
  const request=async(route,body,sub=actor,role='authenticated')=>{
   const args=['run','--pull=never','--rm','--network','container:'+db.container,CURL,'--silent','--show-error','--max-time','3','--write-out','\n%{http_code}','-H','Content-Type: application/json'];
   if(role!=='anon')args.push('-H','Authorization: Bearer '+jwt(sub,role));
   args.push('--data',JSON.stringify(body),'http://127.0.0.1:38909/rpc/'+route);
   const r=await db.docker(args);if(r.code!==0)return {status:0,body:null};
   const lines=r.stdout.trim().split('\n'),status=Number(lines.pop());
   return {status,body:JSON.parse(lines.join('\n'))};
  };
  return {request,stop};
 }catch(e){await db.docker(['rm','-f',name]);throw e}
}
const statusBody={p_action:'status',p_key:null};
function deniedHTTP(result){return [401,403,404].includes(result.status)&&['42501','42883','PGRST202'].includes(result.body?.code)}
async function schedulerAndHttp(){
 const db=await isolated(true);let ex,rest,job;
 try{
  // rm012-support copies the verified package files into the disposable container (not dpkg-install).
  // Prove actual copied bytes, then compare the SQL version declared by that exact control file.
  const cronControl='/usr/share/postgresql/17/extension/pg_cron.control',cronLibrary='/usr/lib/postgresql/17/lib/pg_cron.so';
  const installed=await db.docker(['exec',db.container,'sha256sum',cronControl,cronLibrary]);
  assert.equal(installed.code,0,'fixture cron installed artifact check');
  assert.deepEqual(installed.stdout.trim().split('\n').map(s=>s.trim().split(/\s+/)),[
    ['4f040fceed11594458269d3c0db688fd4164f92bae0455c047323d68a3f71e1b',cronControl],
    ['ad59baf7e5c0eb682198caf5db80d94e07a6fa0ddc87e4a40552db84aff65ea8',cronLibrary],
  ]);
  assert.equal(await db.ok("select extversion from pg_extension where extname='pg_cron'"),'1.6');
  assert.equal(await db.ok("select default_version from pg_available_extensions where name='pg_cron'"),'1.6');
  console.log('CRON_INSTALLED_ARTIFACT_PROOF',installed.stdout.trim(),'catalogue 1.6 / package 1.6.4-2.pgdg120+1');
  assert.equal(await db.ok("show cron.launch_active_jobs"),'off');
  assert.equal(await db.ok("show cron.use_background_workers"),'on');
  assert.equal(await db.ok("show cron.database_name"),'rm012');
  // Existing isolated RM012 fixture has one unrelated disabled-by-config job. Remove it before starting scheduler.
  assert.deepEqual(await db.json("select jsonb_agg(jobname order by jobname) from cron.job"),['rm012-safe-automatic-close']);
  assert.equal(await db.ok("select cron.unschedule('rm012-safe-automatic-close')"),'t');
  assert.equal(await db.ok("select count(*) from cron.job"),'0');
  rest=await restStart(db);
  await until(()=>rest.request('reception_exterior_command_v1',statusBody),x=>x.status===404&&x.body?.code==='PGRST202');
  await db.ok(install);await initSignal(db);
  await db.ok("create table private.lf445_p04_cron_proof(seq bigint generated always as identity,pid integer,xid xid8,started timestamptz,result text);revoke all on private.lf445_p04_cron_proof from public,anon,authenticated,service_role;");
  const meta=await makeMeta(db,27),token=randomUUID();
  ex=await launch(db,meta,token);await seedLedger(db,token,meta,ex.identity);
  const command="insert into private.lf445_p04_cron_proof(pid,xid,started,result) values(pg_backend_pid(),pg_current_xact_id(),clock_timestamp(),private.lf445_watchdog_tick());";
  job=Number(await db.ok(`select cron.schedule('lf445-p04-watchdog','1 second',${lit(command)});`));
  assert.ok(Number.isInteger(job)&&job>0);
  assert.equal(await db.ok(`select count(*) from cron.job where jobid=${job} and database='rm012' and username='postgres' and command=${lit(command)} and active;`),'1');
  await db.ok("alter system set cron.launch_active_jobs='on';select pg_reload_conf();");
  const proof=()=>db.json("select coalesce(jsonb_agg(jsonb_build_object('seq',seq,'pid',pid,'xid',xid::text,'result',result,'started',started) order by seq),'[]') from private.lf445_p04_cron_proof;");
  const p=await until(proof,x=>x.filter(r=>r.result==='PREPARED').length>=2);
  const [a,b]=p.filter(r=>r.result==='PREPARED');assert.notEqual(a.pid,b.pid);assert.notEqual(a.xid,b.xid);assert.notEqual(a.pid,ex.identity.pid);assert.notEqual(b.pid,ex.identity.pid);
  await until(()=>db.ok(`select count(distinct job_pid)=2 from cron.job_run_details where jobid=${job} and status='succeeded' and job_pid in (${a.pid},${b.pid})`),x=>x==='t');
  await ex.signal('ARM');await ex.armed();assert.equal(await phase(db),'ARMED');
  const positive=await until(()=>rest.request('reception_exterior_command_v1',statusBody),x=>x.status===200);
  assert.deepEqual(positive.body,{phase:'idle'});console.log('HTTP_ARMED_POSITIVE',positive.status);
  const wrong=await rest.request('reception_exterior_command_v1',statusBody,otherActor);
  assert.equal(wrong.status,404,'foreign actor must reach exact wrapper denial');assert.equal(wrong.body?.code,'42883');
  for(const role of ['anon','service_role']){
    const r=await rest.request('reception_exterior_command_v1',statusBody,actor,role);
    assert.ok([401,403].includes(r.status)&&r.body?.code==='42501','ARMED privilege denial '+role);
    console.log('HTTP_ARMED_PRIVILEGE_DENIAL',role,r.status,r.body.code);
  }
  const exactArmed=await db.json(`select jsonb_build_object('same',private.lf445_watchdog_catalog(true)=armed_catalog,
   'wrappers', (select jsonb_agg(oid::regprocedure::text order by oid::regprocedure::text) from pg_proc where oid in (
    'public.reception_exterior_command_v1(text,uuid)'::regprocedure,
    'public.reception_reservations_v3(date,integer)'::regprocedure,
    'public.reception_availability_v2(text,integer,text,timestamptz[],integer)'::regprocedure)),
   'alive',exists(select from pg_stat_activity where pid=executor_pid and backend_start=executor_start)) from ${name}`);
  assert.equal(exactArmed.same,true);assert.equal(exactArmed.alive,true);assert.equal(exactArmed.wrappers.length,3);
  // Real wall clock, no close_at injection, no manual tick. Keep executor alive during committed A.
  const closed=await until(proof,x=>x.some(r=>r.result==='CLOSED')&&x.some(r=>r.result==='WAIT_EXECUTOR_EXIT'),35000);
  const closure=closed.find(r=>r.result==='CLOSED'),wait=closed.find(r=>r.result==='WAIT_EXECUTOR_EXIT');
  assert.notEqual(closure.xid,wait.xid);assert.notEqual(closure.pid,wait.pid);
  const durable=await db.json(`select jsonb_build_object('phase',phase,'xid',closure_xid::text,'closed_at',closed_at,'close_at',close_at,'alive',exists(select from pg_stat_activity where pid=executor_pid and backend_start=executor_start)) from ${name}`);
  assert.equal(durable.phase,'CLOSED');assert.equal(durable.xid,closure.xid);assert.ok(Date.parse(durable.closed_at)>=Date.parse(durable.close_at));assert.equal(durable.alive,true);
  // Cached HTTP schema still present at A, wrapper itself must deny before executor exits.
  const closedHttp=await rest.request('reception_exterior_command_v1',statusBody);
  assert.equal(closedHttp.status,404);assert.equal(closedHttp.body?.code,'42883','CLOSED must execute exact wrapper, never PGRST202');
  const closedCatalog=await db.json(`select jsonb_build_object('phase',phase,'same',private.lf445_watchdog_catalog(true)=armed_catalog,
   'wrappers',(select jsonb_agg(oid::regprocedure::text order by oid::regprocedure::text) from pg_proc where oid in (
    'public.reception_exterior_command_v1(text,uuid)'::regprocedure,
    'public.reception_reservations_v3(date,integer)'::regprocedure,
    'public.reception_availability_v2(text,integer,text,timestamptz[],integer)'::regprocedure)),
   'alive',exists(select from pg_stat_activity where pid=executor_pid and backend_start=executor_start)) from ${name}`);
  assert.equal(closedCatalog.phase,'CLOSED');assert.equal(closedCatalog.same,true);assert.equal(closedCatalog.alive,true);
  assert.deepEqual(closedCatalog.wrappers,exactArmed.wrappers);
  console.log('HTTP_CLOSED_WRAPPER_PROOF',JSON.stringify({status:closedHttp.status,code:closedHttp.body.code,closedCatalog}));
  const oldExecutor=ex.identity;await ex.signal('EXIT');assert.equal((await ex.pending).code,0);ex=null;
  assert.equal(await db.ok(`select not exists(select from pg_stat_activity where pid=${oldExecutor.pid} and backend_start=${lit(oldExecutor.started)}::timestamptz)`),'t');
  const done=await until(proof,x=>x.some(r=>r.result==='DISARMED'));
  const rollback=done.find(r=>r.result==='DISARMED');assert.notEqual(rollback.xid,closure.xid);assert.notEqual(rollback.pid,closure.pid);assert.equal(await phase(db),'DISARMED');
  assert.equal(await db.ok(`select baseline_catalog=private.lf445_watchdog_catalog(true) and baseline_data=private.lf445_watchdog_data(tenant,fixture_ids) from ${name}`),'t');
  const routes=[['reception_exterior_command_v1',statusBody],['reception_reservations_v3',{p_from:null,p_days:62}],['reception_availability_v2',{p_type:'exterieur',p_guests:2,p_room:null,p_starts:[meta.slot],p_duration_minutes:90}]];
  for(const [route,body] of routes){
   for(const [sub,role] of [[actor,'authenticated'],[otherActor,'authenticated'],[actor,'anon'],[actor,'service_role']]){
    const r=await rest.request(route,body,sub,role);assert.ok(deniedHTTP(r),'postrollback denial '+route+' '+role);
    console.log('HTTP_DISARMED_DENIAL',route,role,r.status,r.body.code);
   }
   await until(()=>rest.request(route,body),x=>x.status===404&&x.body?.code==='PGRST202');
  }
  const pids=[a.pid,b.pid,closure.pid,wait.pid,rollback.pid];
  await until(()=>db.ok(`select count(distinct job_pid)=${new Set(pids).size} from cron.job_run_details where jobid=${job} and status='succeeded' and job_pid in (${pids.join(',')})`),x=>x==='t');
  console.log('CRON_PROOF',JSON.stringify({a,b,closure,wait,rollback,durable}));
 }finally{
  try{if(job){await db.ok("alter system set cron.launch_active_jobs='off';select pg_reload_conf();");assert.equal(await db.ok(`select cron.unschedule(${job})`),'t');assert.equal(await db.ok("select count(*) from cron.job"),'0');}}
  finally{try{if(ex){try{await ex.signal('EXIT');await ex.pending}catch(_){}}if(rest)await rest.stop()}finally{assert.equal((await db.stop()).code,0,'fixture cleanup')}}
 }
}
(async()=>{verifyCheckout();verifyLocalImage();localDependencyPins();await schedulerAndHttp();console.log('PASS P04-R2 real isolated pg_cron scheduling and PostgREST denial (late ARM in prior P04-R1 run52954713811)')})().catch(e=>{console.error(e.message);process.exitCode=1});
