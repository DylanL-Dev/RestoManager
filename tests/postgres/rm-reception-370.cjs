'use strict';
/* RM-RECEPTION-370-SERVER — passerelle Réception sur PostgreSQL jetable, sans réseau.
 * Aucune URL de base distante n'est acceptée. Deux moteurs, comme tests/postgres/rm-ops-engine.cjs :
 *  - Docker (par défaut) : conteneur --network none ;
 *  - --local : PostgreSQL installé localement, socket Unix temporaire, listen_addresses=''.
 * Schéma : fixture + scripts mission2/3 + export DEV 10/11 (fonctions, RLS, ACL, triggers),
 * puis supabase/proposals/rm-reception-370/reception-gateway-v1.PROPOSAL.sql et son repli.
 * Données fictives (seed.sql). Aucun envoi de notification : flux interne uniquement.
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
const container='restomanager-rm-reception-'+process.pid;
const image=process.env.MISSION3_POSTGRES_IMAGE||'postgres:17-bookworm@sha256:665dc7b37ac52a17e298511414c21d23ffa4e6a6ef6225b3e5d59c7afb35e994';
const proposal=path.join(root,'supabase/proposals/rm-reception-370/reception-gateway-v1.PROPOSAL.sql');
const rollback=path.join(root,'supabase/proposals/rm-reception-370/reception-gateway-v1.ROLLBACK.sql');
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
const user=n=>id('2',n),res=n=>id('5',n),table=n=>id('4',n),key=n=>id('6',n);
const A='10000000-0000-4000-8000-000000000001',B='10000000-0000-4000-8000-000000000002';
const lit=s=>s==null?'null':"'"+String(s).replaceAll("'","''")+"'";
// Appel ordinaire d'un compte authentifié (rôle PostgREST « authenticated » + sub du JWT).
const as=(who,query)=>`begin;set local role authenticated;set local request.jwt.claim.sub=${lit(who==null?'':user(who))};${query};commit;`;
const asAnon=query=>`begin;set local role anon;${query};commit;`;
async function json(who,query){return JSON.parse(await ok(as(who,query)))}
async function refused(query,code='42501'){const r=await sql(query);assert.notEqual(r.code,0,'refus attendu : '+query);assert.match(r.stderr,new RegExp(code),r.stderr)}
// Instants Europe/Paris relatifs à demain (J+1) : 12:00 est occupé par le seed (chambres 101,102,104).
const at=(time,day=1)=>`(((now() at time zone 'Europe/Paris')::date+${day})+time '${time}') at time zone 'Europe/Paris'`;
const avail=(guests,room,times,day=1)=>`select public.reception_availability_v1(${guests},${lit(room)},array[${times.map(t=>at(t,day)).join(',')}]::timestamptz[],90)`;
const confirm=(k,{name='Client fictif Réception',room='214',guests=2,time='20:00',day=1,notes='Allergie fictive [RESTOMANAGER:EXTERIEUR]'}={})=>
 `select public.reception_confirm_booking_v1(${lit(key(k))},${lit(name)},${lit(room)},${guests},${at(time,day)},90,${lit(notes)})`;
const states=rows=>rows.map(r=>r.state);
const count=q=>ok(`select count(*) from ${q}`);
let passed=0;
async function test(name,fn){
 await ok('delete from public.service_closures;');
 await ok(fs.readFileSync(path.join(__dirname,'seed.sql'),'utf8'));
 await ok('truncate private.rm_reception_events_v1;truncate private.booking_drafts_v3;delete from public.table_holds;');
 await fn();passed++;console.log('PASS '+name);
}

async function startLocal(){
 const candidates=[process.env.RMOPS_PG_BIN,...['17','16','15'].map(v=>'/usr/lib/postgresql/'+v+'/bin')].filter(Boolean);
 bin=candidates.find(dir=>fs.existsSync(path.join(dir,'initdb')));
 assert.ok(bin,'PostgreSQL local introuvable (initdb)');
 tmp=fs.mkdtempSync(path.join(os.tmpdir(),'rmrec-pg-'));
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
  await ok(fs.readFileSync(proposal,'utf8'));
  console.log('INFO export DEV 10/11 + proposition RM-RECEPTION-370 appliqués (base locale isolée uniquement)');

  await test('REC-01 droits : seuls les comptes Réception actifs accèdent aux RPC Réception',async()=>{
   const calls=[avail(2,'214',['20:00']),confirm(1),'select public.reception_reservations_v1(null,null)',
    'select public.reception_notifications_v1()',`select public.reception_mark_notifications_read_v1(array[${lit(key(9))}]::uuid[])`,
    `select public.reception_manage_booking_v1(${lit(res(1))},null,'cancel')`];
   for(const call of calls){
    for(const who of [1,4,5,6,null])await refused(as(who,call));     // Restaurant A, Restaurant B, Réception inactive, sans profil, sans session
    await refused(asAnon(call));                                      // visiteur public
   }
   for(const fn of ['private.rm_reception_events_v1'])await refused(as(3,`select * from ${fn}`));
   assert.equal(await count("public.reservations where guest_name='Client fictif Réception'"),'0');
  });

  await test('REC-02 disponibilités réelles : verdicts du chemin de réservation existant, sans écriture durable',async()=>{
   const before=await ok("select count(*)||'/'||(select count(*) from public.table_holds)||'/'||(select count(*) from private.booking_drafts_v3) from public.reservations");
   const rows=await json(3,avail(2,'214',['20:00','03:00','12:30']));
   assert.deepEqual(states(rows),['available','out_of_service','available']);
   assert.deepEqual(states(await json(3,avail(2,'101',['12:30']))),['room_conflict'],'Chambre 101 déjà réservée à 12:00');
   assert.deepEqual(states(await json(3,avail(2,'',['20:00']))),['invalid']);
   assert.equal(await ok("select count(*)||'/'||(select count(*) from public.table_holds)||'/'||(select count(*) from private.booking_drafts_v3) from public.reservations"),before);
   assert.equal(await count('private.rm_reception_events_v1'),'0','Une vérification ne crée aucune notification');
   assert.doesNotMatch(JSON.stringify(rows),/table|40000000-|rank|fusion/i);
   await refused(as(3,`select public.reception_availability_v1(2,'214',array_fill(${at('20:00')},array[9]),90)`),'22023');
  });

  await test('REC-03 capacité et alternatives : seuls les créneaux réellement libres sont proposés',async()=>{
   // Une seule table active pour A, occupée de 19:00 à 20:30 : 19:00-20:00 complets, 20:30 libre (moteur existant).
   await ok(`update public.restaurant_tables set active=(id=${lit(table(5))}) where restaurant_id=${lit(A)};
    insert into public.reservations(id,restaurant_id,guest_name,party_size,starts_at,ends_at,notes) values(${lit(res(20))},${lit(A)},'Occupant fictif',2,${at('19:00')},${at('20:30')},'[RESTOMANAGER:EXTERIEUR]');
    insert into public.reservation_tables(reservation_id,table_id,restaurant_id) values(${lit(res(20))},${lit(table(5))},${lit(A)});`);
   assert.deepEqual(states(await json(3,avail(2,'214',['19:30','19:00','20:00','20:30']))),['fully_booked','fully_booked','fully_booked','available']);
   assert.deepEqual(states(await json(3,avail(7,'214',['20:30']))),['fully_booked'],'Table de 6 : 7 couverts impossibles');
   // Clôture du service : la confirmation existante refuse, le verdict aussi.
   await ok(`insert into public.service_closures(id,restaurant_id,service_date,closed_at,closed_by,close_mode,served_covers,served_groups,walkin_covers,hotel_covers,no_show_groups,cancelled_groups)
    values(gen_random_uuid(),${lit(A)},(now() at time zone 'Europe/Paris')::date+1,now(),${lit(user(1))},'manual',0,0,0,0,0,0)`);
   assert.deepEqual(states(await json(3,avail(2,'214',['20:30']))),['out_of_service']);
  });

  await test('REC-04 confirmation : revalidation serveur, idempotence, aucune donnée de salle',async()=>{
   const first=await json(3,confirm(1));
   assert.equal(first.ok,true);
   assert.deepEqual(Object.keys(first.reservation).sort(),['client','date','editVersion','guests','hotelRoom','id','status','time','timeChangedByRestaurant','type']);
   assert.equal(first.reservation.time,'20:00');assert.equal(first.reservation.hotelRoom,'214');
   const retry=await json(3,confirm(1));
   assert.equal(retry.reservation.id,first.reservation.id,'Réessai : même réservation');
   const roomOnly=await json(3,confirm(11,{name:'',room:'217',time:'19:30'}));
   assert.equal(roomOnly.reservation.client,'Chambre 217','Même libellé hôtel que la saisie existante');
   assert.equal(await count("public.reservations where guest_name='Client fictif Réception'"),'1');
   assert.equal(await ok(`select notes from public.reservations where id=${lit(first.reservation.id)}`),'Allergie fictive\n[RESTOMANAGER:HOTEL]');
   assert.equal(await ok(`select restaurant_id from public.reservations where id=${lit(first.reservation.id)}`),A);
   // Créneau pris depuis un autre poste entre la vérification et la confirmation.
   assert.deepEqual(await json(3,confirm(3,{room:'101',time:'12:00'})),{ok:false,state:'room_conflict'});
   assert.deepEqual(await json(3,confirm(4,{room:'216',time:'03:00'})),{ok:false,state:'out_of_service'});
   await ok(`update public.restaurant_tables set active=false where restaurant_id=${lit(A)}`);
   assert.deepEqual(await json(3,confirm(2,{room:'215',time:'21:00'})),{ok:false,state:'fully_booked'});
   assert.equal(await count("public.reservations where guest_name='Client fictif Réception'"),'1');
   assert.equal(await count('public.table_holds'),'0','Aucun maintien orphelin après refus');
  });

  await test('REC-05 isolation : jamais une table, une réservation ni une notification d’un autre établissement',async()=>{
   // A n'a plus aucune table active ; la table libre de B ne doit jamais être utilisée.
   await ok(`update public.restaurant_tables set active=false where restaurant_id=${lit(A)}`);
   assert.deepEqual(states(await json(3,avail(2,'214',['20:00']))),['fully_booked']);
   assert.deepEqual(await json(3,confirm(5)),{ok:false,state:'fully_booked'});
   assert.equal(await count(`public.reservation_tables where table_id=${lit(table(9))}`),'1','Seule la réservation fictive de B occupe sa table');
   const list=(await ok(as(3,'select public.reception_reservations_v1(null,null)'))).split('\n').map(line=>JSON.parse(line));
   assert.ok(list.length>=3);
   assert.ok(list.every(r=>r.id!==res(9)),'Réservation de B invisible');
   assert.ok(list.every(r=>r.id!==res(3)),'Client extérieur hors du suivi Réception');
   assert.doesNotMatch(JSON.stringify(list),/table|rank|fusion|40000000-/i);
   // Événement de B : invisible et non acquittable par la Réception de A.
   await ok(`insert into private.rm_reception_events_v1(id,restaurant_id,reservation_id,kind) values(${lit(key(90))},${lit(B)},${lit(res(9))},'created')`);
   assert.deepEqual(await json(3,'select public.reception_notifications_v1()'),[]);
   assert.equal(await ok(as(3,`select public.reception_mark_notifications_read_v1(array[${lit(key(90))}]::uuid[])`)),'0');
   assert.equal(await ok(`select read_at is null from private.rm_reception_events_v1 where id=${lit(key(90))}`),'t');
  });

  await test('REC-06 notifications essentielles : création, heure modifiée, arrivée, annulation, lecture',async()=>{
   const booked=(await json(3,confirm(6,{time:'19:30'}))).reservation.id;
   // Le restaurant (compte A1) décale l'heure : la Réception est prévenue et le suivi l'indique.
   await ok(`begin;set local request.jwt.claim.sub=${lit(user(1))};
    update public.reservations set starts_at=starts_at+interval '30 minutes',ends_at=ends_at+interval '30 minutes' where id=${lit(booked)};commit;`);
   let feed=await json(3,'select public.reception_notifications_v1()');
   assert.deepEqual(feed.map(n=>n.kind).sort(),['created','time_changed']);
   const changed=feed.find(n=>n.kind==='time_changed');
   assert.equal(changed.reservation.previousTime,'19:30');assert.equal(changed.reservation.time,'20:00');
   const row=()=>ok(as(3,'select x from public.reception_reservations_v1(null,null) x where x->>\'id\'='+lit(booked))).then(JSON.parse);
   assert.equal((await row()).timeChangedByRestaurant,true);
   // La Réception reprend la main sur l'heure : l'indication disparaît, sans notification.
   await ok(`begin;set local request.jwt.claim.sub=${lit(user(3))};
    update public.reservations set starts_at=starts_at+interval '15 minutes',ends_at=ends_at+interval '15 minutes' where id=${lit(booked)};commit;`);
   assert.equal((await row()).timeChangedByRestaurant,false);
   // Arrivée puis installation : une seule notification d'arrivée. Une réservation d'un client extérieur n'en crée aucune.
   await ok(`begin;set local request.jwt.claim.sub=${lit(user(1))};
    update public.reservations set status='arrived' where id=${lit(booked)};update public.reservations set status='seated' where id=${lit(booked)};
    update public.reservations set status='cancelled' where id=${lit(res(1))};update public.reservations set status='cancelled' where id=${lit(res(3))};commit;`);
   feed=await json(3,'select public.reception_notifications_v1()');
   assert.deepEqual(feed.map(n=>n.kind).sort(),['arrived','cancelled','created','time_changed']);
   assert.ok(feed.every(n=>n.readAt===null));
   assert.doesNotMatch(JSON.stringify(feed),/table|rank|fusion|40000000-|reception_changed/i);
   assert.equal(await ok(as(3,`select public.reception_mark_notifications_read_v1(array(select (x->>'id')::uuid from jsonb_array_elements(public.reception_notifications_v1()) x))`)),'4');
   assert.ok((await json(3,'select public.reception_notifications_v1()')).every(n=>n.readAt));
   await refused(as(1,'select public.reception_notifications_v1()'));
  });

  await test('REC-07 suivi : édition versionnée, notification interne, annulation et refus hors établissement',async()=>{
   const booked=(await json(3,confirm(7))).reservation;
   const manage=(row,action,fields='')=>`select public.reception_manage_booking_v1(${lit(row.id)},${lit(row.editVersion)},${lit(action)}${fields})`;
   await refused(as(3,manage({id:res(9),editVersion:booked.editVersion},'cancel')),'P0002');
   await refused(as(3,manage({id:res(3),editVersion:booked.editVersion},'cancel')),'P0002');
   assert.equal(await ok(as(3,manage(booked,'edit',`, 'Nom corrigé','216',2,null`))),'t');
   await refused(as(3,manage(booked,'cancel')),'RM001');
   const read=()=>ok(as(3,`select x from public.reception_reservations_v1(null,null) x where x->>'id'=${lit(booked.id)}`)).then(JSON.parse);
   let current=await read();
   assert.equal(current.time,booked.time);
   assert.equal(current.hotelRoom,'216');
   assert.equal(await ok(`select notes from public.reservations where id=${lit(booked.id)}`),'Allergie fictive\n[RESTOMANAGER:HOTEL]');
   assert.equal(await ok(as(3,manage(current,'edit',`, 'Nom corrigé','216',2,null,${lit('Nouvelle consigne\nALLERGIES À VÉRIFIER : Noix\n[RESTOMANAGER:EXTERIEUR]')}`))),'t');
   current=await read();
   assert.equal(current.details,'Nouvelle consigne\nALLERGIES À VÉRIFIER : Noix\n[RESTOMANAGER:HOTEL]');
   for(let i=0;i<2;i++)assert.equal(await ok(as(3,manage(current,'notify'))),'t');
   const alerts=`select count(*) from public.reservation_change_alerts where reservation_id=${lit(booked.id)} and event_type='reception_request'`;
   assert.equal(await ok(as(1,alerts)),'1');
   assert.equal(await ok(as(4,alerts)),'0');
   assert.equal(await ok(as(3,alerts)),'0');
   assert.equal(await ok(as(3,manage(current,'cancel'))),'t');
   assert.equal(await ok(`select status from public.reservations where id=${lit(booked.id)}`),'cancelled');
  });

  await test('REC-08 concurrence : deux sessions sur la dernière place, une seule réservation',async()=>{
   await ok(`update public.restaurant_tables set active=(id=${lit(table(5))}) where restaurant_id=${lit(A)};
    update public.staff_profiles set active=true where user_id=${lit(user(5))};`);
   const results=await Promise.all([
    json(3,confirm(81,{room:'301',time:'20:00'})),
    json(5,confirm(82,{room:'302',time:'20:00'})),
   ]);
   assert.equal(results.filter(result=>result.ok).length,1);
   assert.deepEqual(results.find(result=>!result.ok),{ok:false,state:'fully_booked'});
   assert.equal(await count('public.table_holds'),'0');
  });

  await test('REC-09 repli : objets Réception retirés, réservations conservées',async()=>{
   const booked=(await json(3,confirm(7))).reservation.id;
   await ok(fs.readFileSync(rollback,'utf8'));
   assert.equal(await ok("select count(*) from pg_proc where proname in ('reception_availability_v1','reception_confirm_booking_v1','reception_reservations_v1','reception_notifications_v1','reception_mark_notifications_read_v1','reception_manage_booking_v1') or proname like 'rm\\_reception\\_%'"),'0');
   assert.equal(await ok("select to_regclass('private.rm_reception_events_v1') is null"),'t');
   assert.equal(await ok(`select status from public.reservations where id=${lit(booked)}`),'reserved');
   assert.equal(await ok("select count(*) from pg_trigger where tgname='rm_reception_journal_v1'"),'0');
   await ok(fs.readFileSync(proposal,'utf8'));            // réapplicable après repli
  });

  console.log('\n'+passed+' cas PostgreSQL Réception réussis.');
 }catch(error){
  console.error(error);process.exitCode=1;
 }finally{
  if(local)stopLocal();else await run('docker',['--host=unix:///var/run/docker.sock','rm','-f',container]).catch(()=>{});
 }
})();
