'use strict';

const assert=require('node:assert/strict');

module.exports=async function verifyCapacityFoundation({test,sql,ok,ctx,user,table,res,lit,restaurant}){
 const enable="set local restomanager.rm_release05_capacity='on';";
 const start="(((now() at time zone 'Europe/Paris')::date+1)+time '19:30') at time zone 'Europe/Paris'";
 const end=`(${start})+interval '90 minutes'`;
 const tables=ids=>'array['+ids.map(lit).join(',')+']::uuid[]';
 const finalize=(id,ids,kind='revisable',venue=restaurant)=>
  `select private.rm_release05_confirm_capacity_v1(${lit(venue)},${id},${tables(ids)},${lit(kind)})`;
 const exercise=query=>`begin;${enable}
select set_config('request.jwt.claim.sub',${lit(user(1))},true);
${query};commit;`;
 const draftKey=n=>`'67000000-0000-4000-8000-${String(n).padStart(12,'0')}'`;
 const hold=(key,ids,guests=4)=>`public.booking_draft_v3(${key},'hold',${start},${end},${guests},${ids?tables(ids):'null'})`;
 const confirm=key=>`public.booking_draft_v3(${key},'confirm',p_name=>'Client fictif capacité',p_notes=>'[RESTOMANAGER:EXTERIEUR]')`;
 const asStaff=(who,query)=>ctx(who,query).replace(/;commit;$/, ';reset role;');
 const accept=(who,n,ids,kind='revisable',specific=true)=>{
  const key=draftKey(n);
  return asStaff(who,`select ${hold(key,specific?ids:null)};select set_config('rm_release05.test_booking',(${confirm(key)})->>'booking',true)`)
   .replace(/^begin;/,'')+finalize("current_setting('rm_release05.test_booking')::uuid",ids,kind);
 };
 const status=async(name)=>JSON.parse(await ok(`select jsonb_agg(jsonb_build_array(r.status,r.confirmed_at is not null,
   r.party_size,to_char(r.starts_at at time zone 'Europe/Paris','HH24:MI'),m.kind,r.seated_at is null))
   from public.reservations r left join private.rm_release05_capacity_commitments m on m.reservation_id=r.id
   where r.restaurant_id=${lit(restaurant)} and r.guest_name=${lit(name)}`));
 async function reject(query,reason){
  const result=await sql(query);
  assert.notEqual(result.code,0,result.stdout);
  assert.match(result.stderr,reason);
 }
 const draftReservations=()=>ok("select count(*) from public.reservations where guest_name='Client fictif capacité'");
 const tag=n=>lit(res(n));
 const clearLunch=()=>ok(`delete from public.reservations where restaurant_id=${lit(restaurant)}`);
 const reserve=(n,ids,phase='reserved',size=4)=>`insert into public.reservations
   (id,restaurant_id,guest_name,party_size,starts_at,ends_at,status,seated_at)
   values(${tag(n)},${lit(restaurant)},'Fixture '||${n},${size},
     ${phase==='seated'?"now()-interval '26 hours'":start},
     ${phase==='seated'?"now()-interval '24 hours'":end},
     ${lit(phase)},${phase==='seated'?"now()-interval '26 hours'":'null'});
   insert into public.reservation_tables(reservation_id,restaurant_id,table_id)
     select ${tag(n)},${lit(restaurant)},unnest(${tables(ids)})`;

 await test('RELEASE-05 disabled by default and unavailable to employee and public roles',async()=>{
  await reject(finalize(tag(1),[table(1)]),/CAPACITY_DISABLED/);
  for(const role of ['authenticated','anon','service_role','resto_service_writer']){
   await reject(`begin;${enable}set local role ${role};${finalize(tag(1),[table(1)])};commit;`,/42501/);
  }
  await reject(`begin;${enable}${finalize(tag(1),[table(1)])};commit;`,/FORBIDDEN/);
  assert.equal(await ok('select count(*) from private.rm_release05_capacity_commitments'),'0');
  assert.equal(await ok(`select status from public.reservations where id=${tag(1)}`),'reserved');
 });

 await test('RELEASE-05 a future 19:30 booking contributes four expected covers in its acceptance transaction',async()=>{
  for(const [who,n,specific] of [[1,1,true],[3,2,false]]){
   await clearLunch();
   // Only one candidate remains, so Reception must select it without supplying a table.
   await ok(`update public.restaurant_tables set active=(id=${lit(table(5))}) where restaurant_id=${lit(restaurant)}`);
   const output=await ok(exercise(accept(who,n,[table(5)],'revisable',specific)+`;
    select coalesce(sum(party_size),0) from public.reservations
    where restaurant_id=${lit(restaurant)} and starts_at=${start}
      and status in ('reserved','confirmed','late','arrived') and seated_at is null`));
   assert.equal(output.split(/\r?\n/).pop(),'4');
   assert.deepEqual(await status('Client fictif capacité'),[['confirmed',true,4,'19:30','revisable',true]]);
   await ok(exercise(finalize("(select id from public.reservations where guest_name='Client fictif capacité')",[table(5)])));
   assert.equal(await draftReservations(),'1');
  }
 });

 await test('RELEASE-05 two unlinked two-tops fail in the existing hold and final capacity check',async()=>{
  await clearLunch();
  await ok(`update public.restaurant_tables set seats=2,active=(id=any(${tables([table(5),table(6)])}))
    where restaurant_id=${lit(restaurant)}`);
  await reject(ctx(3,`select ${hold(draftKey(3),null)}`),/Aucune table|TABLE_CONFLICT/);
  assert.equal(await draftReservations(),'0');
  await ok(reserve(11,[table(5),table(6)]));
  await reject(exercise(finalize(tag(11),[table(5),table(6)])),/CAPACITY_CONFLICT/);
  assert.equal(await ok(`select status from public.reservations where id=${tag(11)}`),'reserved');
  await ok(ctx(1,`select public.change_fusion_link_v3(null,${tables([table(5),table(6)])})`));
  await ok(exercise(finalize(tag(11),[table(5),table(6)])));
  assert.equal(await ok(`select status from public.reservations where id=${tag(11)}`),'confirmed');
 });

 await test('RELEASE-05 a second workstation cannot accept the stale last table or duplicate a retry',async()=>{
  let notify;
  const locked=new Promise(resolve=>{notify=resolve});
  const first=sql(`begin;${enable}${accept(1,4,[table(5)])};
\\echo RM_RELEASE05_CAPACITY_LOCK_HELD
select pg_sleep(0.65);commit;`,output=>{if(output.includes('RM_RELEASE05_CAPACITY_LOCK_HELD'))notify()});
  await Promise.race([locked,first.then(result=>{throw Error(result.stderr||'Transaction terminée avant le signal du verrou')})]);
  const [winner,loser]=await Promise.all([first,sql(exercise(accept(2,5,[table(5)])))]);
  assert.equal(winner.code,0,winner.stderr);
  assert.notEqual(loser.code,0,loser.stdout);
  assert.match(loser.stderr,/23P01/);
  await ok(exercise(accept(1,4,[table(5)])));
  assert.equal(await draftReservations(),'1');
  assert.deepEqual(await status('Client fictif capacité'),[['confirmed',true,4,'19:30','revisable',true]]);
 });

 await test('RELEASE-05 promise, planned fusion and occupied table remain fixed under conflicts',async()=>{
  await ok(reserve(12,[table(5)]));
  await ok(exercise(finalize(tag(12),[table(5)],'promised')));
  await reject(exercise(finalize(tag(12),[table(5)])),/CAPACITY_STALE/);
  await reject(exercise(finalize(tag(12),[table(6)],'promised')),/CAPACITY_STALE/);
  await ok(ctx(1,`select public.change_fusion_link_v3(null,${tables([table(6),table(7)])})`));
  await ok(reserve(13,[table(6),table(7)],'confirmed',8)+';'+reserve(14,[table(8)],'seated'));
  const protectedRows=`select jsonb_agg(jsonb_build_array(r.id,r.status,r.edit_version,rt.table_id) order by r.id,rt.table_id)
   from public.reservations r join public.reservation_tables rt on rt.reservation_id=r.id
   where r.id in (${[12,13,14].map(tag).join(',')})`;
  const before=await ok(protectedRows);
  for(const [step,target] of [[21,5],[22,7],[23,8]]){
   await ok(reserve(step,[table(target)]));
   await reject(exercise(finalize(tag(step),[table(target)])),/CAPACITY_CONFLICT/);
   assert.equal(await ok(`select status from public.reservations where id=${tag(step)}`),'reserved');
  }
  await reject(exercise(finalize(tag(14),[table(8)])),/CAPACITY_STALE/);
  const otherVenue='10000000-0000-4000-8000-000000000002';
  await reject(exercise(finalize(tag(9),[table(9)],'revisable',otherVenue)),/FORBIDDEN/);
  assert.equal(await ok(protectedRows),before);
  assert.equal(await ok('select count(*) from private.rm_release05_capacity_commitments'),'1');
 });
};
