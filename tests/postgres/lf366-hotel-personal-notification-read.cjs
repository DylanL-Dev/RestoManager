'use strict';

// Contract for personal reads on the exact #372 event table. PostgreSQL network disabled.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { start, uid, rid, booking, lit } = require('./rm012-support.cjs');
const root = resolve(__dirname, '../..');
const load = path => readFileSync(resolve(root, path), 'utf8');
const uuid = n => '36644000-0000-4000-8000-' + String(n).padStart(12, '0');
const digest = n => "decode('" + n.toString(16).padStart(64, '0') + "','hex')";
const role = 'rm_hotel_reception_gateway';
const signature = 'hotel_reception_private.notification_read_v1(bytea,bytea,text,uuid[])';
const array = ids => 'array[' + ids.map(lit).join(',') + ']::uuid[]';

async function main() {
  const db = await start({ applyMigration: false });
  const { ok, json } = db;
  const statement = (post, token, action, ids) =>
    'select hotel_reception_private.notification_read_v1(' +
    [digest(post), digest(token), lit(action), array(ids)].join(',') + ');';
  const call = (post, token, action, ids) =>
    json('begin;set local role ' + role + ';' + statement(post, token, action, ids) + 'commit;');
  const readCount = () => ok('select count(*) from hotel_reception_private.personal_notification_reads');
  try {
    await ok(load('supabase/proposals/lf366-hotel-reception-pin/hotel-reception-pin-v1.PROPOSAL.sql'));
    const source = load('supabase/proposals/rm-reception-370/reception-gateway-v1.PROPOSAL.sql');
    const ddl = source.match(/create table private\.rm_reception_events_v1\([\s\S]+?revoke all on table private\.rm_reception_events_v1 from public,anon,authenticated;/)?.[0];
    assert.ok(ddl, 'assert the fixture uses the original event table DDL');
    await ok(ddl);
    await ok(load('supabase/proposals/lf366-hotel-personal-notification-read/notification-read-v1.PROPOSAL.sql'));

    const employeeA = uuid(11), employeeB = uuid(12), outsider = uuid(13);
    const eventA = uuid(31), eventB = uuid(32), expired = uuid(33), internal = uuid(34), alreadyRead = uuid(35);
    await ok('insert into hotel_reception_private.venues values (' + lit(rid(1)) + ',true),(' + lit(rid(2)) + ',true);');
    for (const [n, employee, tenant] of [[1, employeeA, 1], [2, employeeB, 1], [3, outsider, 2]]) {
      const tuple = [lit(uuid(20 + n)), lit(rid(tenant)), lit(employee)];
      await ok('insert into hotel_reception_private.profiles(id,restaurant_id,label,pin_hash,created_by) values (' +
        [tuple[2], tuple[1], "'Profil fictif'", "'fixture-only'", lit(uid(1))].join(',') + ');' +
        'insert into hotel_reception_private.posts(id,restaurant_id,label,credential_hash,issued_by) values (' +
        [tuple[0], tuple[1], "'Poste fictif'", digest(n), lit(uid(1))].join(',') + ');' +
        'insert into hotel_reception_private.sessions(post_id,restaurant_id,employee_id,token_hash,expires_at) values (' +
        [...tuple, digest(10 + n), "clock_timestamp()+interval '1 hour'"].join(',') + ');');
    }
    for (const [id, tenant, reservation, kind, time, read] of [
      [eventA, 1, 1, 'created', '1 hour', false], [eventB, 2, 9, 'created', '1 hour', false],
      [expired, 1, 1, 'created', '8 days', false], [internal, 1, 1, 'reception_changed', '1 hour', false],
      [alreadyRead, 1, 1, 'cancelled', '1 hour', true],
    ]) {
      await ok('insert into private.rm_reception_events_v1(id,restaurant_id,reservation_id,kind,created_at,read_at) values (' +
        [lit(id), lit(rid(tenant)), lit(booking(reservation)), lit(kind), 'clock_timestamp()-interval ' + lit(time),
          read ? "clock_timestamp()-interval '30 min'" : 'null'].join(',') + ');');
    }

    const unchanged = 'select jsonb_build_object(' +
      "'events',(select jsonb_agg(to_jsonb(e) order by e.id) from private.rm_reception_events_v1 e)," +
      "'reservations',(select jsonb_agg(to_jsonb(r) order by r.id) from public.reservations r));";
    const before = await ok(unchanged);
    for (const caller of ['anon', 'authenticated', 'service_role', role]) {
      assert.equal(await ok('select has_function_privilege(' + lit(caller) + ',' + lit(signature) + ",'EXECUTE')"), 'f');
      assert.equal(await ok('select has_table_privilege(' + lit(caller) +
        ",'hotel_reception_private.personal_notification_reads','SELECT')"), 'f');
    }
    // This grant exists only in the fixture; the proposed install is inaccessible.
    await ok('grant execute on function ' + signature + ' to ' + role + ';');

    const unavailable = { ok: false, code: 'unavailable' };
    assert.deepEqual(await call(1, 11, 'mark-read', [eventA, eventB]), unavailable);
    assert.deepEqual(await call(1, 11, 'status', [expired]), unavailable);
    assert.deepEqual(await call(1, 11, 'mark-read', [internal]), unavailable);
    assert.deepEqual(await call(3, 13, 'mark-read', [eventA]), unavailable);
    assert.deepEqual(await call(1, 13, 'status', [eventA]), { ok: false, code: 'denied' });
    assert.deepEqual(await call(1, 11, 'archive', [eventA]), { ok: false, code: 'invalid' });
    assert.equal(await readCount(), '0');

    const priorShared = await call(1, 11, 'status', [alreadyRead]);
    assert.deepEqual(priorShared, { ok: true, reads: [{ eventId: alreadyRead, readAt: null }] });
    const results = await Promise.all([call(1, 11, 'mark-read', [eventA, eventA]), call(1, 11, 'mark-read', [eventA])]);
    assert.deepEqual(results[0], results[1]);
    assert.ok(results[0].reads[0].readAt);
    assert.equal(await readCount(), '1');
    assert.deepEqual(await call(2, 12, 'status', [eventA]), { ok: true, reads: [{ eventId: eventA, readAt: null }] });
    assert.ok((await call(2, 12, 'mark-read', [eventA])).reads[0].readAt);
    assert.equal(await readCount(), '2');
    await ok("update hotel_reception_private.sessions set expires_at=clock_timestamp()-interval '1 second' where post_id=" + lit(uuid(21)));
    assert.deepEqual(await call(1, 11, 'status', [eventA]), { ok: false, code: 'denied' });
    await ok('update hotel_reception_private.venues set enabled=false where restaurant_id=' + lit(rid(1)));
    assert.deepEqual(await call(2, 12, 'status', [eventA]), { ok: false, code: 'denied' });
    await ok('revoke execute on function ' + signature + ' from ' + role + ';');
    assert.equal(await readCount(), '2');
    assert.equal((await ok(unchanged)) === before, true, 'legacy event and booking rows must be identical');
    console.log('PASS personal receipt, idempotency, strict visibility, disabled ACL and source preservation');
  } finally {
    await db.stop();
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
