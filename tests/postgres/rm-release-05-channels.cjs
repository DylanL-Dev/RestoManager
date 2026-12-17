'use strict';

const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {start}=require('./rm015-hotel-support.cjs');
const {rid,uid,lit}=require('./rm012-support.cjs');

const proposal=path.join(__dirname,'../../supabase/proposals/rm-release-05-capacity');
const hash=value=>createHash('sha256').update(value).digest('hex');
const enabled="set local restomanager.rm_release05_capacity='on';";
const withGuard=query=>query.replace(/^begin;/i,'begin;'+enabled);
const stamp="('2032-11-08 19:30'::timestamp at time zone 'Europe/Paris')";
const end=stamp+"+interval '90 minutes'";
const guest={firstName:'Camille',lastName:'Fictif',accepted:true};
const venue=lit(rid(1));
const tableId=n=>'40000000-0000-4000-8000-'+String(n).padStart(12,'0');
const table=n=>lit(tableId(n));

async function run(){
 const db=await start();
 const apply=name=>db.ok(fs.readFileSync(path.join(proposal,name),'utf8'));
 const definitions=()=>db.ok(`select pg_get_functiondef(name::regprocedure) from unnest(array[
   'public.booking_draft_v3(uuid,text,timestamptz,timestamptz,integer,uuid[],text,text,text)',
   'private.rm015_commit(uuid,jsonb)','private.rm012_sync_api()']) name`);
 const sqlStaff=(who,query)=>db.json(db.ctx(who,query));
 const web=(action,payload)=>db.json(`begin;set local role service_role;
   select public.rm015_gateway_v1(${lit(action)},${lit(JSON.stringify(payload))}::jsonb);commit;`);
 const reset=async()=>{
  await db.ok(`delete from private.booking_drafts_v3; delete from public.table_holds;
    delete from public.reservation_tables; delete from public.reservations;
    truncate private.rm015_mail,private.rm015_operations,private.rm015_audit,private.rm015_requests,private.rm015_settings,private.rm015_rate cascade;
    update public.restaurant_tables set seats=6,active=true;
    create or replace function private.rm015_now() returns timestamptz language sql volatile
      security invoker set search_path='' as $$select '2032-11-08 14:00 Europe/Paris'::timestamptz$$;`);
  const result=await db.rpc('rm015_staff_v1','configure',{
   version:0,operation:randomUUID(),slug:'restaurant-fictif-a',enabled:true,maxParty:12,horizonDays:60,
   leadMinutes:30,cancellationMinutes:0,privacyNotice:'Exercice isolé : données intégralement fictives, sans envoi réel.',
   privacyContact:'assistance@example.test',cancellationNotice:'Annulation possible avant le début de la réservation fictive.',hotelGuestsEnabled:true
  },1);
  assert.equal(result.error,null,JSON.stringify(result.error));
 };
 const snapshot=async()=>db.json(`select coalesce(jsonb_agg(jsonb_build_object(
   'id',r.id,'status',r.status,'covers',r.party_size,'room',r.hotel_room,'confirmed',r.confirmed_at is not null,
   'kind',c.kind,'seated',r.seated_at is not null,'start',to_char(r.starts_at at time zone 'Europe/Paris','HH24:MI'),
   'tables',(select count(*) from public.reservation_tables a where a.reservation_id=r.id))), '[]')
   from public.reservations r left join private.rm_release05_capacity_commitments c on c.reservation_id=r.id
   where r.restaurant_id=${venue}`);
 const book=async(who,{name='Client fictif capacité',room=null,party=4,table=null,promise=false,start=stamp,finish=end}={})=>{
  const key=lit(randomUUID());
  const selection=table?'array['+[].concat(table).map(lit).join(',')+']::uuid[]':'null';
  await sqlStaff(who,`select public.booking_draft_v3(${key},'hold',${start},${finish},${party},${selection})`);
  const confirm=()=>sqlStaff(who,`select public.booking_draft_v3(${key},${lit(promise?'confirm_promised':'confirm')},p_tables=>${promise?selection:'null'},p_name=>${lit(name)},p_room=>${lit(room)},
    p_notes=>${lit(room?'[RESTOMANAGER:HOTEL]':'[RESTOMANAGER:EXTERIEUR]')})`);
  const booking=await confirm();
  assert.equal((await confirm()).booking,booking.booking);
  return booking.booking;
 };
 const submit=async(party,contact=guest)=>{
  const restaurant='restaurant-fictif-a';
  const key=randomUUID(),proof_hash=hash(key);
  const draft={party,date:'2032-11-08',service:'dinner',time:'19:30'};
  const hold=await web('hold',{restaurant,key,proof_hash,token_hash:hash('fixture:'+key),
   token_cipher:'v1.fictional.cipher',ip_hash:hash('fixture ip'),draft});
  return web('submit',{restaurant,key,proof_hash,draft,contact,operation:randomUUID(),version:hold.data.version});
 };
 const expected=(id,covers=4,room=null)=>({id,status:'confirmed',covers,room,confirmed:true,
   kind:'revisable',seated:false,start:'19:30',tables:1});

 try{
  const before=await definitions();
  await apply('capacity-v1.PROPOSAL.sql');
  if(!process.argv.includes('--foundation-only'))await apply('channels-v1.PROPOSAL.sql');

  await reset();
  const forgedKey=lit(randomUUID());
  await sqlStaff(1,`select public.booking_draft_v3(${forgedKey},'hold',${stamp},${end},4)`);
  await db.ok(withGuard(db.ctx(1,`select public.booking_draft_v3(${forgedKey},'confirm',
    p_name=>'Client fictif hors activation',p_notes=>'[RESTOMANAGER:EXTERIEUR]')`)));
  if(process.argv.includes('--foundation-only'))assert.equal((await snapshot())[0].status,'confirmed');
  assert.equal((await snapshot())[0].status,'reserved','un paramètre de session seul ne peut pas activer le laboratoire');
  assert.equal((await snapshot())[0].kind,null);
  console.log('PASS configuration serveur absente : paramètre de session sans effet');
  await db.ok(`insert into private.rm_release05_qa_control(restaurant_id,enabled) values(${venue},true)`);
  const unauthorized=await db.sql(db.ctx(1,'update private.rm_release05_qa_control set enabled=false'));
  assert.notEqual(unauthorized.code,0);
  assert.match(unauthorized.stderr,/42501/);
  const outside=await book(4);
  assert.equal(await db.ok(`select status from public.reservations where id=${lit(outside)}`),'reserved');
  assert.equal(await db.ok(`select count(*) from private.rm_release05_capacity_commitments where reservation_id=${lit(outside)}`),'0');
  console.log('PASS activation restreinte à la désignation serveur et ACL sans écriture collaborateur');

  for(const [who,room] of [[1,null],[3,'225']]){
   await reset();
   const id=await book(who,{room});
   assert.deepEqual(await snapshot(),[expected(id,4,room)]);
   console.log('PASS '+(who===1?'Restaurant':'Réception hôtel')+' confirme quatre couverts et rejoue le même dossier');
  }
  for(const [party,contact] of [[2,guest],[4,guest],[2,{...guest,guestType:'hotel',hotelRoom:'226'}]]){
   await reset();
   const {data:first}=await submit(party,contact);
   if(party===4){
    assert.equal(first.state,'pending');
    assert.deepEqual(await snapshot(),[]);
    const state=await db.rpc('rm015_staff_v1','state',{},1);
    const {id,version}=state.data.requests[0];
    const payload={id,version};
    assert.equal((await db.rpc('rm015_staff_v1','approve',payload,3)).error.code,'42501');
    for(let i=0;i<2;i++)await sqlStaff(1,`select public.rm015_staff_v1('approve',${lit(JSON.stringify(payload))}::jsonb)`);
   }else assert.equal(first.state,'confirmed');
   const [row,...duplicates]=await snapshot();
   assert.deepEqual(duplicates,[]);
   assert.deepEqual(row,expected(row.id,party,contact.hotelRoom??null));
   assert.equal(await db.ok(`select to_char(confirmed_at at time zone 'Europe/Paris','HH24:MI')
     from public.reservations where id=${lit(row.id)}`),'14:00');
   assert.equal(await db.ok('select count(*) from public.table_holds'),'0');
   console.log('PASS Web '+(party===4?'approbation manuelle':contact.hotelRoom?'hôtel':'automatique')+' et dossier unique');
  }
  await reset();
  await submit(4);
  const pending=(await db.rpc('rm015_staff_v1','state',{},1)).data.requests[0];
  await db.ok(`insert into public.reservations(restaurant_id,guest_name,party_size,starts_at,ends_at,status)
    values(${venue},'Dossier historique sans preuve',2,${stamp},${end},'confirmed');`);
  const approve=`select public.rm015_staff_v1('approve',${lit(JSON.stringify({id:pending.id,version:pending.version}))}::jsonb)`;
  const denied=await db.sql(db.ctx(1,approve));
  assert.match(denied.stderr,/DETAIL:  FULL/);
  assert.equal(await db.ok('select state from private.rm015_requests'),'pending');
  assert.equal(await db.ok('select count(*) from public.table_holds'),'1');
  assert.equal(await db.ok('select count(*) from public.reservations'),'1');
  console.log('PASS refus de capacité : demande et maintien Web conservés');

  await reset();
  await db.ok('update private.rm_release05_qa_control set enabled=false');
  await book(3);
  assert.equal((await snapshot())[0].status,'reserved');
  assert.equal((await snapshot())[0].kind,null);
  for(const [party,contact] of [[2,guest],[4,guest],[2,{...guest,guestType:'hotel',hotelRoom:'227'}]]){
   await reset();
   const {data:first}=await submit(party,contact);
   if(party===4){
    assert.equal(first.state,'pending');
    assert.deepEqual(await snapshot(),[]);
    const {id,version}=(await db.rpc('rm015_staff_v1','state',{},1)).data.requests[0];
    assert.equal((await db.rpc('rm015_staff_v1','approve',{id,version},1)).error,null);
   }else assert.equal(first.state,'confirmed');
   const [legacy,...duplicates]=await snapshot();
   assert.deepEqual(duplicates,[]);
   assert.equal(legacy.kind,null);
   assert.equal(legacy.status,'confirmed');
  }
  console.log('PASS chemin historique désactivé : Réception, Web automatique, Web manuel et hôtel');
  await db.ok('update private.rm_release05_qa_control set enabled=true');
  if(process.argv.includes('--channels-only'))return;

  await db.ok(fs.readFileSync(path.join(proposal,'../rm-ops-engine/20261126_rm_ops_engine_v4.PROPOSAL.sql'),'utf8'));
  if(!process.argv.includes('--without-installation'))await apply('first-installation-v1.PROPOSAL.sql');

  await reset();
  const rejectRollback=async(name,message)=>{
   const result=await db.sql(fs.readFileSync(path.join(proposal,name+'-v1.ROLLBACK.sql'),'utf8'));
   assert.notEqual(result.code,0,result.stdout);
   assert.match(result.stderr,message);
  };
  const fullDefinitions=await definitions();
  await rejectRollback('first-installation',/Désactivez d’abord le laboratoire QA/);
  await rejectRollback('channels',/Désactivez d’abord le laboratoire QA/);
  await rejectRollback('capacity',/Retirez d’abord les propositions/);
  await db.ok('update private.rm_release05_qa_control set enabled=false');
  await rejectRollback('channels',/retirez d’abord la proposition d’installation/);
  assert.equal(await definitions(),fullDefinitions);
  await db.ok('update private.rm_release05_qa_control set enabled=true');
  console.log('PASS désinstallation refusée si QA actif ou ordre incorrect, définitions intactes');
  const zero=(await sqlStaff(1,'select public.service_sync_state_v1()')).revision;
  const id=await book(1,{table:tableId(1)});
  const other=await book(3,{table:null});
  const accounts=await Promise.all([1,3,4].map(who=>sqlStaff(who,
    `select public.service_sync_state_v1()||jsonb_build_object('expected',
      (select coalesce(sum(party_size),0) from public.reservations where starts_at=${stamp} and status='confirmed'))`)));
  assert.notEqual(accounts[0].revision,zero);
  assert.equal(accounts[0].revision,accounts[1].revision);
  for(const scope of accounts.slice(0,2)){
   assert.equal(scope.expected,8);
   assert.deepEqual(new Set(scope.revisable_reservations),new Set([id,other]));
  }
  assert.equal(accounts[2].expected,0);
  assert.deepEqual(accounts[2].revisable_reservations,[]);
  console.log('PASS même révision et mêmes couverts attendus sur Restaurant et Réception');
  const openAllDay=Object.fromEntries(['monday','tuesday','wednesday','thursday','friday','saturday','sunday'].map(day=>[
   day,{lunch:{enabled:false,start:'12:00',end:'14:30'},dinner:{enabled:true,start:'00:00',end:'23:59'}}
  ]));
  await db.ok(`update public.restaurant_hours set weekly_schedule=${lit(JSON.stringify(openAllDay))}::jsonb;
    create or replace function private.rm012_now() returns timestamptz language sql volatile
    security invoker set search_path='' as $$select clock_timestamp()$$;
    update public.reservations set starts_at=clock_timestamp(),ends_at=clock_timestamp()+interval '90 minutes' where id in (${lit(id)},${lit(other)});
    update public.restaurant_tables set seats=2 where id in (${table(5)},${table(6)});`);
  const proposalFor=async(tables,who=1,bookingId=id)=> {
   const state=await sqlStaff(who,'select public.service_sync_state_v1()');
   const version=await db.ok(`select edit_version from public.reservations where id=${lit(bookingId)}`);
   return `select public.rm_release05_install_v1(${lit(state.revision)},${lit(bookingId)},${lit(version)},array[${tables.join(',')}]::uuid[])`;
  };
  const reject=async(who,query,want)=>{
   const result=await db.sql(db.ctx(who,query));
   assert.notEqual(result.code,0);
   assert.match(result.stderr,want);
  };
  await reject(1,`select public.change_reservation_status_v3(${lit(id)},'confirmed','seated')`,/CAPACITY_INSTALL_REQUIRED/);
  const fusion=[table(5),table(6)];
  const invalid=await proposalFor(fusion);
  await reject(1,invalid,/22023/);
  await sqlStaff(1,`select to_json(public.change_fusion_link_v3(null,array[${fusion.join(',')}]::uuid[]))`);
  await reject(1,invalid,/40001/);
  await reject(3,await proposalFor(fusion),/42501/);
  await reject(4,await proposalFor(fusion,4),/42501/);
  const installation=await proposalFor(fusion);
  const confluent=await proposalFor(fusion,2,other);
  let notify;
  const locked=new Promise(resolve=>{notify=resolve});
  const first=db.sql(db.ctx(1,installation+";select 'fixture-locked';select pg_sleep(.5)"),out=>{
   if(out.includes('fixture-locked'))notify();
  });
  await Promise.race([locked,first.then(result=>{assert.equal(result.code,0,result.stderr)})]);
  const [winner,loser]=await Promise.all([first,db.sql(db.ctx(2,confluent))]);
  assert.equal(winner.code,0,winner.stderr);
  assert.match(loser.stderr,/40001/);
  const rows=await snapshot(),row=rows.find(item=>item.id===id);
  assert.equal(rows.find(item=>item.id===other).status,'confirmed');
  assert.equal(row.status,'seated');
  assert.equal(row.tables,2);
  assert.equal(await db.ok('select count(*) from public.placement_events'),'1');
  await reject(2,await proposalFor(fusion,2,other),/40001/);
  console.log('PASS fusion autorisée à la première installation, proposition périmée, droits et deux postes');

  const otherTable=await db.ok(`select table_id from public.reservation_tables where reservation_id=${lit(other)}`);
  await sqlStaff(2,await proposalFor([lit(otherTable)],2,other));
  assert.equal(await db.ok(`select status from public.reservations where id=${lit(other)}`),'seated');
  console.log('PASS première installation sur une table seule');

  const lateSchedule=Object.fromEntries(Object.keys(openAllDay).map(day=>[day,{
   lunch:{enabled:true,start:'12:00',end:'14:00'},
   dinner:{enabled:true,start:'19:00',end:'23:55'}
  }]));
  await db.ok(`update public.restaurant_hours set weekly_schedule=${lit(JSON.stringify(lateSchedule))}::jsonb,
    lunch_enabled=true,lunch_start='12:00',lunch_end='14:00',dinner_enabled=true,dinner_start='19:00',dinner_end='23:55';`);
  const paris=value=>`(${lit(value)}::timestamp at time zone 'Europe/Paris')`;
  const lateStart=paris('2032-11-08 23:45'),lateEnd=paris('2032-11-09 01:15');
  const late=await book(1,{start:lateStart,finish:lateEnd,table:tableId(7)});
  const lunch=await book(1,{start:paris('2032-11-08 13:15'),finish:paris('2032-11-08 14:45'),table:tableId(7)});
  const clock=value=>db.ok(`create or replace function private.rm012_now() returns timestamptz language sql volatile
   security invoker set search_path='' as $$select ${paris(value)}$$;`);
  await clock('2032-11-08 19:05');
  await reject(1,await proposalFor([table(7)],1,lunch),/OUTSIDE_SERVICE/);
  await clock('2032-11-09 02:00');
  await reject(1,await proposalFor([table(7)],1,late),/OUTSIDE_SERVICE/);
  await clock('2032-11-09 00:05');
  await reject(1,await proposalFor([table(7)],1,lunch),/OUTSIDE_SERVICE/);
  await db.ok(`insert into public.service_closures(restaurant_id,service_date,closed_by,close_mode,
    served_covers,served_groups,walkin_covers,hotel_covers,no_show_groups,cancelled_groups)
    values(${venue},'2032-11-08',${lit(uid(1))},'manual',0,0,0,0,0,0)`);
  await reject(1,await proposalFor([table(7)],1,late),/OUTSIDE_SERVICE/);
  await db.ok(`delete from public.service_closures where restaurant_id=${venue} and service_date='2032-11-08'`);
  await sqlStaff(1,await proposalFor([table(7)],1,late));
  assert.equal(await db.ok(`select to_char(seated_at at time zone 'Europe/Paris','HH24:MI')
    from public.reservations where id=${lit(late)}`),'00:05');
  console.log('PASS même dîner Paris à minuit, déjeuner distinct, clôture et fin de service dépassée refusés');

  const promise=await book(1,{name:'Client fictif avec promesse',table:tableId(8),promise:true});
  assert.deepEqual((await snapshot()).find(row=>row.id===promise),{...expected(promise),kind:'promised'});
  const version=await db.ok(`select edit_version from public.reservations where id=${lit(promise)}`);
  await reject(1,`select public.update_reservation_v4(${lit(promise)},${lit(version)},
     'Client fictif avec promesse',null,4,${stamp},${end},array[${table(4)}]::uuid[],'[RESTOMANAGER:EXTERIEUR]')`,/PROMISED_TABLE/);
  assert.equal(await db.ok(`select table_id from public.reservation_tables where reservation_id=${lit(promise)}`),tableId(8));
  const forbiddenKey=lit(randomUUID());
  await sqlStaff(3,`select public.booking_draft_v3(${forbiddenKey},'hold',${stamp},${end},2)`);
  await reject(3,`select public.booking_draft_v3(${forbiddenKey},'confirm_promised',
    p_tables=>array[${table(4)}]::uuid[],p_name=>'Client fictif')`,/42501/);
  await sqlStaff(3,`select public.booking_draft_v3(${forbiddenKey},'release')`);
  await db.ok(`update public.restaurant_tables set seats=2 where id in (${table(3)},${table(4)});`);
  await sqlStaff(1,`select to_json(public.change_fusion_link_v3(null,array[${table(3)},${table(4)}]::uuid[]))`);
  const promisedFusion=await book(1,{name:'Client fictif fusion promise',table:[tableId(3),tableId(4)],promise:true});
  assert.deepEqual((await snapshot()).find(row=>row.id===promisedFusion),{...expected(promisedFusion),kind:'promised',tables:2});
  console.log('PASS table et fusion promises depuis le brouillon Restaurant, refus Réception et protection en édition');
  await reject(1,`select public.change_reservation_status_v3(${lit(promisedFusion)},'confirmed','seated')`,/OUTSIDE_SERVICE/);
  await clock('2032-11-08 19:30');
  await reject(1,await proposalFor([table(1)],1,promisedFusion),/PROMISED_TABLE/);
  await sqlStaff(1,await proposalFor([table(3),table(4)],1,promisedFusion));
  assert.equal((await snapshot()).find(row=>row.id===promisedFusion).status,'seated');

  await rejectRollback('first-installation',/Désactivez d’abord le laboratoire QA/);
  await rejectRollback('capacity',/Retirez d’abord les propositions/);
  await db.ok('update private.rm_release05_qa_control set enabled=false');
  const old=await book(3);
  assert.equal((await snapshot()).find(row=>row.id===old).status,'reserved');
  const blockedReallocation=await db.sql(db.ctx(1,`select public.update_reservation_v4(${lit(promise)},${lit(version)},
     'Client fictif avec promesse',null,4,${stamp},${end},array[${table(1)}]::uuid[],'[RESTOMANAGER:EXTERIEUR]')`));
  assert.match(blockedReallocation.stderr,/PROMISED_TABLE/);
  assert.equal(await db.ok(`select sum(party_size) from public.reservations where id=${lit(promise)}`),'4');
  await sqlStaff(1,`select to_json(public.change_reservation_status_v3(${lit(promise)},'confirmed','seated'))`);
  assert.equal(await db.ok(`select table_id from public.reservation_tables where reservation_id=${lit(promise)}`),tableId(8));
  const beforeRefusal=await snapshot();
  await rejectRollback('first-installation',/repli par désactivation/);
  await rejectRollback('channels',/des promesses existent/);
  await rejectRollback('capacity',/Retirez d’abord les propositions/);
  assert.deepEqual(await snapshot(),beforeRefusal);
  assert.equal(await db.ok(`select kind from private.rm_release05_capacity_commitments where reservation_id=${lit(promise)}`),'promised');
  console.log('PASS repli fonctionnel : promesse conservée, création historique et couverts uniques');

  // A clean uninstall can be verified after discarding fixture bookings.
  await reset();
  await apply('first-installation-v1.ROLLBACK.sql');
  await apply('channels-v1.ROLLBACK.sql');
  await apply('capacity-v1.ROLLBACK.sql');
  assert.equal(await definitions(),before);
  console.log('PASS désinstallation sur base jetable vide et restitution exacte des fonctions');
 }finally{
  await db.stop();
 }
}

run().catch(error=>{console.error(error);process.exitCode=1;});
