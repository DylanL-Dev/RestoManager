'use strict';

// The established harness creates PostgreSQL in a Docker container with
// --network none. No DSN, hosted credentials or fixture imports are accepted.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { start, uid, rid, lit } = require('./rm012-support.cjs');

const root = resolve(__dirname,'../..');
const basedIn = 'supabase/proposals/rm-reception-391/reception-booking-v2.';
const reference = n => '39100000-0000-4000-8000-'+String(n).padStart(12,'0');
const tomorrow = "(now() at time zone 'Europe/Paris')::date+1";
const at = time => "(("+tomorrow+")+time "+lit(time)+") at time zone 'Europe/Paris'";
const availability = (type,room,time='20:00',guests=2) =>
  "select public.reception_availability_v2("+[lit(type),guests,lit(room),'array['+at(time)+']',90].join(',')+');';
function confirm(key,type,{name='Client fictif LF391',room=null,time='20:00',guests=2,notes=null}={}){
  return "select public.reception_confirm_booking_v2("+[lit(typeof key==='string'?key:reference(key)),lit(type),lit(name),lit(room),
    guests,at(time),90,lit(notes)].join(',')+');';
}
const command = (action,key=null) => "select public.reception_exterior_command_v1("+lit(action)+","+lit(key)+");";
const projection = "select coalesce(jsonb_agg(x),'[]'::jsonb) from public.reception_reservations_v3("+tomorrow+",1) x;";

async function main(){
  const db = await start();
  const { ok, sql, ctx, json } = db;
  const apply = file => ok(readFileSync(resolve(root,file),'utf8'));
  const run = (who,query) => json(ctx(who,query));
  const refuse = async (who,query,code,detail) => {
    const fail = await sql(ctx(who,query,who===0?'anon':'authenticated'));
    assert.notEqual(fail.code,0);
    assert.match(fail.stderr,new RegExp('ERROR:\\s+'+code+':'));
    if(detail) assert.match(fail.stderr,new RegExp('DETAIL:\\s+'+detail+'\\b'));
  };
  const contents = () => json("select jsonb_build_object('reservations',(select jsonb_agg(r order by id) from public.reservations r)," +
    "'holds',(select jsonb_agg(h order by id) from public.table_holds h)," +
    "'drafts',(select jsonb_agg(d order by key) from private.booking_drafts_v3 d)," +
    "'events',(select jsonb_agg(e order by id) from private.rm_reception_events_v1 e)," +
    "'receipts',(select jsonb_agg(b order by command_id) from private.lf391_reception_receipts_v2 b)," +
    "'revision',(select jsonb_agg(s order by restaurant_id) from public.restaurant_service_changes s));");
  const state = records => records.map(row => row.state);
  try {
    await apply('supabase/proposals/rm-reception-370/reception-gateway-v1.PROPOSAL.sql');
    await apply('supabase/migrations/20261113015700_john_exterior_guest_required_dev.sql');
    await apply(basedIn+'PROPOSAL.sql');
    await refuse(3,availability('exterieur',null),'42883');
    await refuse(3,confirm(1,'exterieur'),'42883');
    await refuse(3,projection,'42883');
    await refuse(3,"select private.lf391_reception_room_v2('exterieur',null);",'42501');
    await refuse(3,command('status'),'42883');
    await ok('alter function private.reception_reservations_v3(date,integer) rename to reception_reservations_v2;');
    await apply(basedIn+'UPGRADE.PROPOSAL.sql');
    await refuse(3,'select public.reception_reservations_v2(null,62);','42883');
    await apply(basedIn+'ARM.PROPOSAL.sql');
    await refuse(3,'select public.reception_reservations_v2(null,62);','42883');
    await ok("insert into public.staff_profiles(user_id,restaurant_id,display_name,role,active) values ("+
      [lit(uid(6)),lit(rid(2)),lit('Réception fictive B'),lit('reception'),'true'].join(',')+');');

    const initial = await contents();
    for (const who of [0,1,4,5,7]) {
      await refuse(who,availability('exterieur',null),'42501');
      await refuse(who,confirm(1,'exterieur'),'42501');
      await refuse(who,projection,'42501');
    }
    await refuse(3,"select * from private.lf391_reception_receipts_v2",'42501');
    await refuse(3,availability('hotel','  \t  '),'22023','ROOM_REQUIRED');
    await refuse(3,confirm(1,'hotel'),'22023','ROOM_REQUIRED');
    await refuse(3,confirm(1,'exterieur',{name:'  ' }),'22023','NAME_REQUIRED');
    await refuse(3,confirm(1,'exterieur',{name:'Client extérieur'}),'22023','NAME_REQUIRED');
    await refuse(3,confirm(1,'exterieur',{room:'220'}),'22023','INVALID_INPUT');
    await refuse(3,availability(null,null),'22023','INVALID_INPUT');
    const fakeTables = confirm(1,'exterieur').replace(/\);$/,',p_tables=>array[]::uuid[]);');
    await refuse(3,fakeTables,'42883');
    assert.deepEqual(state(await run(3,availability('hotel','220'))),['available']);
    assert.deepEqual(state(await run(3,availability('exterieur',null))),['available']);
    assert.deepEqual(await contents(),initial,'both probes and rejected requests are side-effect free');
    console.log('PASS role and shape guards, unchanged database after both availability probes');

    const hotel = await run(3,confirm(10,'hotel',{room:'220',name:null}));
    assert.deepEqual(Object.keys(hotel).sort(),['ok','reservation']);
    assert.equal(hotel.ok,true);
    assert.deepEqual(Object.keys(hotel.reservation).sort(),['id','type']);
    assert.equal(hotel.reservation.type,'hotel');
    assert.deepEqual(state(await run(3,availability('hotel','220'))),['room_conflict']);
    assert.deepEqual(await run(3,confirm(10,'hotel',{room:'220',name:null})),hotel);
    await refuse(3,confirm(10,'exterieur'),'PT409','COMMAND_CHANGED');

    const acquisitions = await Promise.all([run(3,command('begin')),run(3,command('begin'))]);
    assert.equal(acquisitions.filter(item=>item.acquired===true).length,1);
    assert.equal(acquisitions[0].key,acquisitions[1].key);
    const exteriorKey = acquisitions[0].key;
    await refuse(3,confirm(11,'exterieur'),'PT409','COMMAND_STATE_CHANGED');
    await refuse(3,command('ack',exteriorKey),'PT409','COMMAND_STATE_CHANGED');
    assert.deepEqual(await run(6,command('status')),{phase:'idle'});
    await refuse(6,command('abandon',exteriorKey),'PT409','COMMAND_STATE_CHANGED');
    const exterior = confirm(exteriorKey,'exterieur',{notes:'Consigne fictive [RESTOMANAGER:HOTEL]'});
    const [first,second] = await Promise.all([run(3,exterior),run(3,exterior)]);
    assert.equal(first.ok,true);
    assert.deepEqual(first,second,'concurrent confirmations return the same booking');
    const sameBooking = await json("select jsonb_build_object('room',hotel_room,'notes',notes) from public.reservations where id="+lit(first.reservation.id));
    assert.equal(sameBooking.room,null);
    assert.equal(sameBooking.notes,'Consigne fictive\n[RESTOMANAGER:EXTERIEUR]');
    const recovered = await run(3,command('status'));
    assert.deepEqual(recovered,{phase:'confirmed',key:exteriorKey,reservationId:first.reservation.id});
    assert.deepEqual(await run(3,command('begin')),recovered,'no new key after a committed but unacknowledged response');
    await refuse(3,command('abandon',exteriorKey),'PT409','COMMAND_STATE_CHANGED');
    await refuse(3,confirm(exteriorKey,'exterieur',{name:'Autre client fictif'}),'PT409','COMMAND_CHANGED');
    await refuse(6,exterior,'42501','FORBIDDEN');
    await ok("update public.staff_profiles set active=true where user_id="+lit(uid(5))+';');
    await refuse(5,exterior,'42501','FORBIDDEN');
    assert.deepEqual(await run(5,command('status')),{phase:'idle'});
    await refuse(5,command('ack',exteriorKey),'PT409','COMMAND_STATE_CHANGED');
    assert.deepEqual(await run(3,command('ack',exteriorKey)),{phase:'idle'});
    assert.deepEqual(await run(3,exterior),first,'acknowledgement keeps the immutable receipt');
    const pending = await run(3,command('begin'));
    assert.deepEqual(await run(3,command('abandon',pending.key)),{phase:'idle'});
    await refuse(3,confirm(pending.key,'exterieur'),'PT409','COMMAND_STATE_CHANGED');
    const after = await contents();
    assert.equal(after.receipts.length,2);
    assert.equal(after.reservations.length,initial.reservations.length+2);
    assert.deepEqual(after.holds,initial.holds);
    const seeA = await run(3,projection);
    const seeB = await run(6,projection);
    const outside = seeA.filter(row=>row.id===first.reservation.id);
    assert.equal(outside.length,1,'an exterior appears exactly once in the extended projection');
    assert.equal(outside[0].type,'exterieur');
    assert.equal(outside[0].hotelRoom,null);
    const extManage = "select public.reception_manage_booking_v1("+lit(outside[0].id)+","+lit(outside[0].editVersion)+",";
    await refuse(3,extManage+"'edit',p_name=>'Autre client',p_room=>'223',p_guests=>2);",'P0002');
    await refuse(3,extManage+"'cancel');",'P0002');
    await refuse(6,extManage+"'cancel');",'P0002');
    assert.deepEqual(await contents(),after,'v1 must not change an exterior or its receipt');
    assert.ok(seeA.some(row=>row.id===hotel.reservation.id && row.type==='hotel'));
    assert.ok(!seeB.some(row=>[first.reservation.id,hotel.reservation.id].includes(row.id)));
    assert.ok(seeA.every(row=>!['tables','tableIds','restaurant_id','restaurantId'].some(key=>key in row)));
    console.log('PASS replay, concurrent exactly-once creation, typed projection, cross-tenant denial and durable account recovery');

    // One free table in B. A hold + confirm for the other type must lose
    // even when both commands are submitted from the same shared account.
    const rivalCommand = await run(6,command('begin'));
    const rival = await Promise.all([
      run(6,confirm(20,'hotel',{room:'401',time:'20:00'})),
      run(6,confirm(rivalCommand.key,'exterieur',{time:'20:00'}))
    ]);
    assert.equal(rival.filter(row=>row.ok).length,1);
    assert.equal(rival.find(row=>!row.ok).state,'fully_booked');
    const beforeDisarm = await contents();
    const pendingBeforeDisarm = await run(6,command('status'));
    await apply(basedIn+'ROLLBACK.sql');
    await refuse(3,availability('exterieur',null),'42883');
    await refuse(3,confirm(99,'exterieur'),'42883');
    await refuse(6,command('status'),'42883');
    await refuse(3,projection,'42883');
    const v1 = await run(3,'select public.reception_availability_v1(2,'+lit('221')+',array['+at('20:00')+'],90);');
    assert.deepEqual(state(v1),['available']);
    await refuse(3,"select private.lf391_reception_notes_v2('exterieur',null);",'42501');
    assert.deepEqual(await contents(),beforeDisarm);
    await apply(basedIn+'ARM.PROPOSAL.sql');
    assert.deepEqual(await run(3,exterior),first,'rearm must recover the original receipt');
    assert.deepEqual(await run(6,command('status')),pendingBeforeDisarm);
    assert.deepEqual(await contents(),beforeDisarm);
    await apply(basedIn+'ROLLBACK.sql');
    console.log('PASS unarmed install, last table, rollback and rearm preserve receipts and v1');

    await apply('supabase/proposals/rm-reception-391/reception-manage-exterior-v1.PROPOSAL.sql');
    const manage = (action, version=outside[0].editVersion, opts='') =>
      'select to_jsonb(public.reception_manage_exterior_v1('+[lit(outside[0].id),lit(version),lit(action)].join(',')+opts+'));';
    await refuse(3,manage('cancel'),'42501');
    await ok('grant execute on function public.reception_manage_exterior_v1(uuid,uuid,text,text,integer,timestamptz,text) to authenticated;');
    await refuse(1,manage('cancel'),'42501');
    await refuse(6,manage('cancel'),'P0002');
    await refuse(3,manage('edit',outside[0].editVersion,",p_name=>'Anonyme'"),'22023','NAME_REQUIRED');
    assert.equal(await run(3,manage('edit',outside[0].editVersion,",p_name=>'Extérieur fictif modifié'")),true);
    await refuse(3,manage('cancel'),'PT409','STALE_VERSION');
    const version = await ok('select edit_version from public.reservations where id='+lit(outside[0].id));
    assert.equal(await run(3,manage('cancel',version)),true);
    const cancelled = await json("select jsonb_build_array(status,hotel_room,guest_name) from public.reservations where id="+lit(outside[0].id));
    assert.deepEqual(cancelled,['cancelled',null,'Extérieur fictif modifié']);
    assert.deepEqual((await contents()).receipts,beforeDisarm.receipts);
    console.log('PASS optional exterior management only via its explicit fixture grant');

    // Additive fixture-only wrapper regression, after every existing #445 assertion.
    // End the earlier explicit management test grant before arming read-only wrappers.
    await ok('revoke execute on function public.reception_manage_exterior_v1(uuid,uuid,text,text,integer,timestamptz,text) from authenticated;');
    await require('./lf445-readonly-qa.cjs').runReadonlyQa(db,[hotel.reservation.id,first.reservation.id]);
  } finally {
    await db.stop();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
