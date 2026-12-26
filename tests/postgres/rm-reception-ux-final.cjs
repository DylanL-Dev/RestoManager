'use strict';
/* RM-RECEPTION-UX-FINAL (#360) — mentions client privées sur PostgreSQL jetable, sans réseau.
 * Même socle que tests/postgres/rm-reception-370.cjs (fixture + scripts + export DEV 10/11 +
 * passerelle Réception), puis supabase/proposals/rm-reception-ux-final/guest-mentions-private-v1
 * et son repli. Données fictives uniquement (seed.sql). Aucune URL de base distante acceptée.
 *  - Docker (par défaut) : conteneur --network none ;  --local : PostgreSQL local, socket Unix temporaire.
 */
const {spawn,spawnSync}=require('node:child_process');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');
const local=process.argv.includes('--local');
const env={...process.env};
for(const name of ['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH','PGHOST','PGPORT','PGDATABASE','PGUSER','PGPASSWORD','DATABASE_URL'])delete env[name];
const container='restomanager-rm-reception-ux-'+process.pid;
const image=process.env.MISSION3_POSTGRES_IMAGE||'postgres:17-bookworm@sha256:665dc7b37ac52a17e298511414c21d23ffa4e6a6ef6225b3e5d59c7afb35e994';
const dir=path.join(root,'supabase/proposals/rm-reception-ux-final');
const gateway=path.join(root,'supabase/proposals/rm-reception-370/reception-gateway-v1.PROPOSAL.sql');
let tmp=null,bin=null;
const asRoot=typeof process.getuid==='function'&&process.getuid()===0;

function run(cmd,args,input=''){
 return new Promise((resolve,reject)=>{
  const proc=spawn(cmd,args,{env});let stdout='',stderr='';
  const timer=setTimeout(()=>{proc.kill();reject(Error('PostgreSQL test timeout'))},120000);
  proc.stdout.on('data',b=>stdout+=b);proc.stderr.on('data',b=>stderr+=b);
  proc.stdin.on('error',()=>{});proc.on('error',reject);proc.on('close',code=>{clearTimeout(timer);resolve({code,stdout,stderr})});proc.stdin.end(input);
 });
}
function sql(query){
 const psql=['-X','-qAt','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-U','postgres','-d','rmrec'];
 return local?run(path.join(bin,'psql'),[...psql,'-h',tmp],query)
  :run('docker',['--host=unix:///var/run/docker.sock','exec','-i',container,'psql',...psql],query);
}
async function ok(query){const r=await sql(query);assert.equal(r.code,0,r.stderr);return r.stdout.trim()}
const id=(prefix,n)=>prefix+'0000000-0000-4000-8000-'+String(n).padStart(12,'0');
const user=n=>id('2',n),res=n=>id('5',n);
const lit=s=>s==null?'null':"'"+String(s).replaceAll("'","''")+"'";
const as=(who,query)=>`begin;set local role authenticated;set local request.jwt.claim.sub=${lit(who==null?'':user(who))};${query};commit;`;
const asAnon=query=>`begin;set local role anon;${query};commit;`;
async function json(who,query){return JSON.parse(await ok(as(who,query)))}
async function refused(query,code='42501'){const r=await sql(query);assert.notEqual(r.code,0,'refus attendu : '+query);assert.match(r.stderr,new RegExp(code),r.stderr)}
const read=ids=>`select public.guest_mentions_read_v1(array[${ids.map(n=>lit(res(n))).join(',')}]::uuid[])`;
const write=(n,revision,mentions)=>`select public.guest_mentions_write_v1(${lit(res(n))},${revision},${mentions==null?'null':lit(JSON.stringify(mentions))}::jsonb)`;
const VIP={v:1,vip:true,regular:true,occasion:null};
const OTHER={v:1,vip:false,regular:false,occasion:'other',occasion_note:'Demande en mariage fictive'};
let passed=0;
async function test(name,fn){
 await ok(fs.readFileSync(path.join(__dirname,'seed.sql'),'utf8'));
 await ok('truncate private.rm_guest_mentions_v1;');
 await fn();passed++;console.log('PASS '+name);
}
async function startLocal(){
 const candidates=[process.env.RMOPS_PG_BIN,...['17','16','15'].map(v=>'/usr/lib/postgresql/'+v+'/bin')].filter(Boolean);
 bin=candidates.find(d=>fs.existsSync(path.join(d,'initdb')));
 assert.ok(bin,'PostgreSQL local introuvable (initdb)');
 tmp=fs.mkdtempSync(path.join(os.tmpdir(),'rmrecux-pg-'));
 fs.chmodSync(tmp,0o777);
 const sh=cmd=>asRoot?spawnSync('su',['postgres','-s','/bin/sh','-c',cmd],{env,encoding:'utf8'}):spawnSync('/bin/sh',['-c',cmd],{env,encoding:'utf8'});
 const init=sh(`${bin}/initdb -D ${tmp}/data -A trust -U postgres`);assert.equal(init.status,0,init.stderr);
 const start=sh(`${bin}/pg_ctl -D ${tmp}/data -l ${tmp}/log -w -o "-c listen_addresses='' -c unix_socket_directories=${tmp} -c fsync=off" start`);
 assert.equal(start.status,0,start.stderr);
 const r=await run(path.join(bin,'psql'),['-X','-qAt','-h',tmp,'-U','postgres','-d','postgres','-c','create database rmrec']);assert.equal(r.code,0,r.stderr);
}
function stopLocal(){
 if(!tmp)return;
 const cmd=`${bin}/pg_ctl -D ${tmp}/data -m immediate stop`;
 spawnSync(asRoot?'su':'/bin/sh',asRoot?['postgres','-s','/bin/sh','-c',cmd]:['-c',cmd],{env});
 fs.rmSync(tmp,{recursive:true,force:true});
}
async function startDocker(){
 const r=await run('docker',['--host=unix:///var/run/docker.sock','run','-d','--name',container,'--network','none','--tmpfs','/var/lib/postgresql/data:rw','-e','POSTGRES_HOST_AUTH_METHOD=trust','-e','POSTGRES_DB=rmrec',image]);
 assert.equal(r.code,0,r.stderr);
 for(let i=0;i<100;i++){
  const logs=await run('docker',['--host=unix:///var/run/docker.sock','logs',container]);
  if((logs.stdout+logs.stderr).includes('PostgreSQL init process complete; ready for start up.')){
   const ready=await run('docker',['--host=unix:///var/run/docker.sock','exec',container,'pg_isready','-U','postgres']);if(ready.code===0)return;
  }
  await new Promise(done=>setTimeout(done,150));
 }
 throw Error('PostgreSQL container not ready');
}

(async()=>{
 try{
  if(local)await startLocal();else await startDocker();
  console.log('PostgreSQL '+await ok('show server_version;')+(local?' (local, socket Unix temporaire)':' (Docker sans réseau)'));
  await ok(fs.readFileSync(path.join(__dirname,'fixture.sql'),'utf8'));
  for(const file of ['mission2_reservation_edits.sql','mission3_validation_integration.sql','reception_right_size_recommendations.sql','platform_owner_foundation.sql','bug01_private_reports.sql'])
   await ok(fs.readFileSync(path.join(root,'supabase/scripts',file),'utf8'));
  await ok("do $$begin if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls;end if;end$$;");
  let snapshot=fs.readFileSync(path.join(__dirname,'dev-snapshot-20261110.sql'),'utf8');
  if(Number(await ok('show server_version_num;'))<170000)snapshot=snapshot.split('\n').filter(line=>!/^grant MAINTAIN on /i.test(line)).join('\n');
  await ok(snapshot);
  await ok(fs.readFileSync(gateway,'utf8'));
  await ok(fs.readFileSync(path.join(dir,'guest-mentions-private-v1.PROPOSAL.sql'),'utf8'));
  console.log('INFO export DEV 10/11 + passerelle Réception + mentions privées appliqués (base locale isolée uniquement)');

  await test('MEN-01 droits : profil actif de l’établissement uniquement, Réception limitée aux clients hôtel',async()=>{
   for(const call of [read([1]),write(1,0,VIP)]){
    for(const who of [5,6,null])await refused(as(who,call));           // Réception inactive, sans profil, sans session
    await refused(asAnon(call));
   }
   await refused(as(3,'select * from private.rm_guest_mentions_v1'));
   await refused(as(3,'select * from private.rm_guest_mentions_actor_v1()'));
   assert.deepEqual((await json(3,read([1,2,3,4,9]))).map(r=>r.id),[res(1),res(2),res(4)],'Réception A : hôtel A seulement');
   assert.deepEqual((await json(1,read([1,3,9]))).map(r=>r.id),[res(1),res(3)],'Restaurant A : toutes les réservations A');
   assert.deepEqual(await json(4,read([1,2,3])),[],'Restaurant B ne voit rien de A');
   await refused(as(3,write(3,0,VIP)),'P0002');                         // client extérieur : hors Réception
   await refused(as(3,write(9,0,VIP)),'P0002');                         // autre établissement
   await refused(as(4,write(1,0,VIP)),'P0002');
   await refused(as(3,`select public.guest_mentions_read_v1(array_fill(${lit(res(1))}::uuid,array[201]))`),'22023');
  });

  await test('MEN-02 création, modification, suppression versionnées ; synchronisation Réception ↔ Restaurant',async()=>{
   const before=await ok("select string_agg(id||':'||edit_version||':'||coalesce(notes,''),',' order by id) from public.reservations");
   let saved=await json(3,write(1,0,VIP));
   assert.deepEqual(saved,{id:res(1),revision:1,mentions:VIP});
   assert.deepEqual((await json(1,read([1])))[0],{id:res(1),revision:1,mentions:VIP},'Le Restaurant lit la mention posée par la Réception');
   saved=await json(1,write(1,1,OTHER));
   assert.equal(saved.revision,2);
   assert.deepEqual((await json(3,read([1])))[0].mentions,OTHER,'La Réception lit la modification du Restaurant');
   await refused(as(3,write(1,1,VIP)),'RM001');                          // révision périmée (poste concurrent)
   assert.deepEqual((await json(3,read([1])))[0].mentions,OTHER,'Rien n’est écrasé');
   saved=await json(3,write(1,2,{v:1,vip:false,regular:false,occasion:null}));
   assert.deepEqual(saved,{id:res(1),revision:3,mentions:null},'Sans mention active : pierre tombale, révision monotone');
   assert.equal(await ok('select count(*) from private.rm_guest_mentions_v1 where mentions is null'),'1');
   assert.deepEqual((await json(1,read([1])))[0],{id:res(1),revision:3,mentions:null},'Effacement visible par le Restaurant');
   assert.deepEqual(await json(3,write(2,0,VIP)),{id:res(2),revision:1,mentions:VIP});
   assert.deepEqual(await json(3,write(2,1,null)),{id:res(2),revision:2,mentions:null});
   assert.deepEqual(await json(3,write(4,0,null)),{id:res(4),revision:0,mentions:null},'Effacer sans mention : aucune écriture');
   assert.equal(await ok(`select count(*) from private.rm_guest_mentions_v1 where reservation_id=${lit(res(4))}`),'0');
   assert.equal(await ok("select string_agg(id||':'||edit_version||':'||coalesce(notes,''),',' order by id) from public.reservations"),before,
    'public.reservations jamais modifiée (ni version, ni consignes, ni allergies)');
  });

  await test('MEN-03 forme stricte : aucune date de naissance, aucune clé inconnue, précision bornée',async()=>{
   for(const bad of [{...VIP,birthdate:'2000-01-01'},{v:2,vip:true,regular:false,occasion:null},{v:1,vip:'oui',regular:false,occasion:null},
    {v:1,vip:false,regular:false,occasion:'birthday',occasion_note:'x'},{v:1,vip:false,regular:false,occasion:'other',occasion_note:'x'.repeat(81)},
    {v:1,vip:true,regular:false,occasion:'party'}])
    await refused(as(3,write(1,0,bad)),'22023');
   assert.equal(await ok('select count(*) from private.rm_guest_mentions_v1'),'0');
  });

  await test('MEN-04 statut : la Réception écrit avant l’installation, le Restaurant jusqu’à l’installation',async()=>{
   await ok(`update public.reservations set status='seated' where id=${lit(res(1))}`);
   await refused(as(3,write(1,0,VIP)),'22023');
   assert.equal((await json(1,write(1,0,VIP))).revision,1);
   assert.deepEqual((await json(3,read([1])))[0].mentions,VIP,'Lecture conservée après installation');
   await ok(`update public.reservations set status='cancelled' where id=${lit(res(1))}`);
   await refused(as(1,write(1,1,null)),'22023');
  });

  await test('MEN-05 isolement Realtime et suppression en cascade',async()=>{
   assert.equal(await ok("select count(*) from pg_publication_tables where schemaname='private' and tablename='rm_guest_mentions_v1'"),'0');
   assert.equal(await ok("select count(*) from information_schema.role_table_grants where table_schema='private' and table_name='rm_guest_mentions_v1' and grantee in ('anon','authenticated','public')"),'0');
   await json(3,write(4,0,VIP));
   await ok(`delete from public.reservation_tables where reservation_id=${lit(res(4))};delete from public.reservations where id=${lit(res(4))}`);
   assert.equal(await ok('select count(*) from private.rm_guest_mentions_v1'),'0');
  });

  await test('MEN-06 repli sûr : RPC retirées, mentions et réservations conservées, ré-application',async()=>{
   const count=await ok('select count(*) from public.reservations');
   await json(3,write(1,0,VIP));
   await ok(fs.readFileSync(path.join(dir,'guest-mentions-private-v1.ROLLBACK.sql'),'utf8'));
   assert.equal(await ok("select to_regprocedure('public.guest_mentions_read_v1(uuid[])') is null and to_regprocedure('public.guest_mentions_write_v1(uuid,integer,jsonb)') is null and to_regprocedure('private.rm_guest_mentions_actor_v1()') is null"),'t');
   assert.equal(await ok("select count(*) from private.rm_guest_mentions_v1 where mentions->>'vip'='true'"),'1','Repli sûr : les mentions sont conservées');
   assert.equal(await ok("select count(*) from information_schema.role_table_grants where table_schema='private' and table_name='rm_guest_mentions_v1' and grantee in ('anon','authenticated','public')"),'0');
   assert.equal(await ok('select count(*) from public.reservations'),count);
   await ok(fs.readFileSync(path.join(dir,'guest-mentions-private-v1.PROPOSAL.sql'),'utf8'));   // ré-application propre
   assert.deepEqual((await json(1,read([1])))[0],{id:res(1),revision:1,mentions:VIP},'Ré-application : mentions retrouvées');
  });

  await test('MEN-07 ABA : suppression puis recréation, un poste resté sur une lecture ancienne est refusé',async()=>{
   const stale=(await json(3,read([1])))[0].revision;                        // poste B lit : jamais de mention (0)
   assert.equal(stale,0);
   await json(1,write(1,0,VIP));                                             // poste A crée (1)
   await json(1,write(1,1,null));                                            // poste A efface (2, pierre tombale)
   await refused(as(3,write(1,stale,OTHER)),'RM001');                        // B réécrit sur 0 : refusé
   assert.deepEqual((await json(1,read([1])))[0],{id:res(1),revision:2,mentions:null},'Rien n’est réécrit');
   assert.deepEqual(await json(3,write(1,2,OTHER)),{id:res(1),revision:3,mentions:OTHER},'Recréation sur la révision relue');
  });

  await test('MEN-08 conflit concurrent : deux postes écrivent la même révision, un seul l’emporte',async()=>{
   const first=sql(as(1,write(1,0,VIP)+';select pg_sleep(1.2)'));
   await new Promise(done=>setTimeout(done,300));
   const second=await sql(as(3,write(1,0,OTHER)));
   const winner=await first;
   assert.equal(winner.code,0,winner.stderr);
   assert.notEqual(second.code,0,'le second poste doit être refusé');
   assert.match(second.stderr,/RM001/);
   assert.deepEqual((await json(3,read([1])))[0],{id:res(1),revision:1,mentions:VIP});
  });

  await test('MEN-09 synchronisation : révision partagée incrémentée, aucune mention dans le signal ni hors fenêtre',async()=>{
   const revision=async()=>BigInt(await ok(`select coalesce((select revision from public.restaurant_service_changes where restaurant_id='10000000-0000-4000-8000-000000000001'),0)`));
   const other=async()=>await ok(`select coalesce((select revision::text from public.restaurant_service_changes where restaurant_id='10000000-0000-4000-8000-000000000002'),'0')`);
   const before=await revision(),otherBefore=await other();
   await json(3,write(1,0,VIP));
   const afterWrite=await revision();
   assert.ok(afterWrite>before,'écriture : révision de l’établissement incrémentée');
   await refused(as(3,write(1,0,VIP)),'RM001');
   assert.equal(await revision(),afterWrite,'refus : aucun signal');
   assert.equal(await other(),otherBefore,'autre établissement : aucun signal');
   const columns=await ok("select string_agg(column_name,',' order by column_name) from information_schema.columns where table_schema='public' and table_name='restaurant_service_changes'");
   assert.ok(!/mention/.test(columns),'le signal Realtime ne porte que la révision');
  });

  await test('MEN-10 aucun accès historique : réservation terminée depuis plus de 24 h ni lue ni écrite',async()=>{
   await json(1,write(2,0,VIP));
   await ok(`update public.reservations set starts_at=now()-interval '3 days',ends_at=now()-interval '3 days'+interval '90 minutes' where id=${lit(res(2))}`);
   assert.deepEqual(await json(1,read([2])),[],'Restaurant : historique non lisible');
   assert.deepEqual(await json(3,read([2])),[],'Réception : historique non lisible');
   await refused(as(1,write(2,1,null)),'P0002');
   assert.equal(await ok(`select count(*) from private.rm_guest_mentions_v1 where reservation_id=${lit(res(2))} and mentions is not null`),'1','Aucune perte : la mention reste conservée');
  });

  console.log(`\n${passed} cas PostgreSQL mentions privées réussis.`);
 }catch(error){console.error(error);process.exitCode=1}
 finally{
  if(local)stopLocal();else await run('docker',['--host=unix:///var/run/docker.sock','rm','-f',container]);
 }
})();
