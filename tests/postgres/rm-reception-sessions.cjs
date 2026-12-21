'use strict';

// Reuse the #367 fixture: disposable PostgreSQL, weekly schedule and employee sessions v2.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { employeeDatabase, receiver, manager, station, venue, otherVenue, lit, root } = require('./rm-employee-service-support.cjs');
const { start: capacityDatabase } = require('./rm015-hotel-support.cjs');
const { rid } = require('./rm012-support.cjs');

const proposal = 'supabase/proposals/rm-reception-370/reception-gateway-v1.';
const as = (who, query) => `begin;set local role authenticated;set local request.jwt.claim.sub=${lit(who)};${query};commit;`;
const tomorrow = `(now() at time zone 'Europe/Paris')::date+1`;
const at = time => `((${tomorrow})+time '${time}') at time zone 'Europe/Paris'`;

async function sessions() {
  const db = await employeeDatabase();
  try {
    await db.enable();
    await db.apply(proposal + 'PROPOSAL.sql');
    const availability = `select public.reception_availability_v1(2,'318',array[${at('19:30')},${at('03:00')}],60)`;
    const list = 'select public.reception_reservations_v1(null,null)';
    const checks = await db.json(as(receiver,availability));
    assert.deepEqual(checks.map(row=>row.state), ['available','out_of_service']);
    for (const user of [manager,station(1),station(3)]) {
      const { code, stderr } = await db.sql(as(user,list));
      assert.notEqual(code,0);
      assert.match(stderr,/Accès réservé à la Réception/);
    }
    const { reservation, ok } = await db.json(as(receiver,`select public.reception_confirm_booking_v1(
      gen_random_uuid(),'Client hôtel synthétique','318',2,${at('19:30')},60,null)`));
    assert.equal(ok,true);
    assert.equal(await db.ok(`select restaurant_id from public.reservations where id=${lit(reservation.id)}`),venue);
    assert.equal(await db.ok(`select count(*) from public.reservations where hotel_room='318' and restaurant_id=${lit(otherVenue)}`),'0');
    assert.equal((await db.json(as(receiver,'select public.reception_notifications_v1()')))[0].kind,'created');
    await db.apply(proposal + 'ROLLBACK.sql');
    assert.equal(await db.ok(`select status from public.reservations where id=${lit(reservation.id)}`),'reserved');
    assert.equal((await db.database.manage(manager,'list',null,null,null,null,null)).ok,true);
    console.log('PASS Réception avec horaires hebdomadaires et sessions #367 : disponibilité, confirmation, rôles, isolation, notification, repli');
  } finally { await db.stop(); }
}

async function capacity() {
  const db = await capacityDatabase();
  const apply = file => db.ok(fs.readFileSync(path.join(root, 'supabase/proposals', file), 'utf8'));
  try {
    await apply('rm-release-05-capacity/capacity-v1.PROPOSAL.sql');
    await apply('rm-release-05-capacity/channels-v1.PROPOSAL.sql');
    await apply('rm-ops-engine/20261126_rm_ops_engine_v4.PROPOSAL.sql');
    await apply('rm-release-05-capacity/first-installation-v1.PROPOSAL.sql');
    await db.ok(`delete from private.booking_drafts_v3; delete from public.table_holds;
      delete from public.reservation_tables; delete from public.reservations;
      update public.restaurant_tables set seats=6,active=true`);
    await db.ok(`insert into private.rm_release05_qa_control(restaurant_id,enabled) values(${lit(rid(1))},true)`);
    await db.ok(fs.readFileSync(path.join(root, proposal + 'PROPOSAL.sql'), 'utf8'));
    const count = () => db.ok('select count(*) from private.rm_release05_capacity_commitments');
    const slot = "'2032-11-08 19:30 Europe/Paris'::timestamptz";
    assert.equal(await count(),'0');
    const availability = await db.json(db.ctx(3,`select public.reception_availability_v1(2,'318',array[${slot}],90)`));
    assert.equal(availability[0].state,'available');
    assert.equal(await count(),'0','La sonde ne conserve aucun engagement de capacité');
    const booked = await db.json(db.ctx(3,`select public.reception_confirm_booking_v1(gen_random_uuid(),'Client hôtel synthétique','318',2,${slot},90,null)`));
    assert.equal(booked.ok,true);
    assert.equal(booked.reservation.status,'confirmed');
    assert.equal(await db.ok(`select kind from private.rm_release05_capacity_commitments where reservation_id=${lit(booked.reservation.id)}`),'revisable');
    await db.ok(fs.readFileSync(path.join(root, proposal + 'ROLLBACK.sql'), 'utf8'));
    assert.equal(await count(),'1','Le repli Réception conserve les engagements du moteur');
    console.log('PASS capacité RELEASE-05 active : sonde annulée, confirmation et engagement existants, repli sans perte');
  } finally { await db.stop(); }
}

sessions().then(capacity).catch(error => { console.error(error); process.exitCode = 1; });
