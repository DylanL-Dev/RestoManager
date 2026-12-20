'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const {employeeDatabase,token,hash,manager,venue,table,guest,lit} = require('./rm-employee-service-support.cjs');
const proposal = 'supabase/proposals/rm364-employee-reassignment/reassignment-v1';

test('RM364 : une table libre du rang, sans déplacer une promesse ni installer le client',async()=>{
  const db = await employeeDatabase();
  try {
    await db.apply('supabase/proposals/rm-release-05-capacity/capacity-v1.PROPOSAL.sql');
    await db.apply(proposal+'.PROPOSAL.sql');
    const permissions=await db.json(`select jsonb_object_agg(role,has_function_privilege(role,
      'employee_isolation_private.reassignment(bytea,bytea,uuid,uuid,uuid)','EXECUTE'))
      from unnest(array['anon','authenticated','service_role','rm_employee_isolation_service']) role`);
    assert.deepEqual(permissions,{anon:false,authenticated:false,service_role:false,rm_employee_isolation_service:true});
    await db.enable();
    await db.ok(`
      insert into public.restaurant_tables(id,restaurant_id,room_id,label,seats)
        select v.id,t.restaurant_id,t.room_id,v.label,v.seats from public.restaurant_tables t
        cross join (values (${lit(table(24))}::uuid,'Table 24',4),(${lit(table(25))}::uuid,'Table 25',1)) v(id,label,seats)
        where t.id=${lit(table(21))};
      update public.live_floor_service_ranks
        set sections=jsonb_set(sections,'{0,tables}',(sections#>'{0,tables}')||jsonb_build_array(${lit(table(24))}::text,${lit(table(25))}::text))
        where restaurant_id=${lit(venue)};`);
    const api=db.database;
    const pin=token();
    const manage=(op,id=null,name=null,rank=null,address=null,proof=null)=>api.manage(manager,op,id,name,rank,address,proof);
    assert.ok((await manage('create-profile',null,'Serveur fictif',null,null,pin)).ok);
    const list=await manage('list');
    const address=list.service.day+':'+list.service.key;
    assert.ok((await manage('assign-rank',list.profiles[0].id,null,'rang-a',address)).ok);
    const pair=await manage('enroll',null,'Poste fictif');
    const post=hash((await api.pair(hash(pair.pairCode))).credential);
    const session=hash((await api.open(post,list.profiles[0].id,pin)).session.token);
    // #367 Accueil has its own existing establishment-wide access, not a server's rank.
    const hostPin=token();
    const host=await api.manage(manager,'create-profile',null,'Accueil fictif',null,null,hostPin,'host');
    assert.ok(host.ok);
    const hostProfile=(await manage('list')).profiles.find(profile=>profile.role==='host');
    const hostPair=await manage('enroll',null,'Accueil fictif');
    const hostPost=hash((await api.pair(hash(hostPair.pairCode))).credential);
    const hostSession=hash((await api.open(hostPost,hostProfile.id,hostPin)).session.token);
    const hostReservation=guest(2);
    const hostRead=async()=> (await api.snapshot(hostPost,hostSession)).reservations.find(item=>item.id===hostReservation);
    const hostReady=await hostRead();
    assert.ok((await api.action(hostPost,hostSession,'accompany',hostReservation,hostReady.version)).ok,
      'le parcours existant Accueil reste autorisé');
    const hostClaimed=await hostRead();
    assert.equal((await api.reassignment(hostPost,hostSession,hostReservation,hostClaimed.version)).code,'denied',
      'sans rang Serveur, Accueil ne bénéficie pas du nouveau parcours RM364');
    assert.deepEqual((await hostRead()).table_ids,[table(22)]);

    const reservation=guest(1);
    const read=async()=> (await api.snapshot(post,session)).reservations.find(item=>item.id===reservation);
    const initial=await read();
    const change=(version,destination=null)=>api.reassignment(post,session,reservation,version,destination);
    assert.equal((await change(initial.version)).code,'denied','accompagnement requis');
    assert.equal((await api.reassignment(post,token(),reservation,initial.version,table(24))).code,'denied','session requise');
    assert.ok((await api.action(post,session,'accompany',reservation,initial.version)).ok);
    const claimed=await read();
    assert.deepEqual((await change(claimed.version)).choices.map(row=>row.id),[table(24)]);
    assert.equal((await change(claimed.version,table(22))).code,'denied','autre rang');
    assert.equal((await change(claimed.version,table(25))).code,'conflict','capacité insuffisante');

    await db.ok(`insert into private.rm_release05_capacity_commitments(reservation_id,kind,promised_tables)
      values(${lit(reservation)},'promised',array[${lit(table(21))}::uuid]);`);
    assert.equal((await change(claimed.version,table(24))).code,'conflict','affectation promise');
    await db.ok(`delete from private.rm_release05_capacity_commitments where reservation_id=${lit(reservation)};`);

    await db.ok(`insert into public.reservation_tables(reservation_id,restaurant_id,table_id)
      values(${lit(guest(5))},${lit(venue)},${lit(table(24))});`);
    assert.equal((await change(claimed.version,table(24))).code,'conflict','destination prise après sa proposition');
    assert.deepEqual((await read()).table_ids,[table(21)]);
    await db.ok(`delete from public.reservation_tables where reservation_id=${lit(guest(5))};`);

    assert.ok((await change(claimed.version,table(24))).ok);
    const moved=await read();
    assert.deepEqual(moved.table_ids,[table(24)]);
    assert.equal(moved.status,'arrived');
    assert.notEqual(moved.version,claimed.version);
    assert.equal((await change(claimed.version,table(21))).code,'conflict','version périmée');
    assert.ok((await api.action(post,session,'install',reservation,moved.version)).ok);
    const installed=await read();
    assert.equal(installed.status,'seated');
    assert.equal((await change(installed.version,table(21))).code,'denied','client installé');
    assert.equal(await db.ok("select count(*) from employee_isolation_private.employee_actions where action='reassign'"),'1');
    await db.apply(proposal+'.ROLLBACK.sql');
    assert.deepEqual((await read()).table_ids,[table(24)],'repli sans perte de l’écriture déjà confirmée');
  } finally { await db.stop(); }
});
