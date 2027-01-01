'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { start } = require('./rm015-hotel-support.cjs');
const { startNative } = require('./lf452-native-support.cjs');
const proposal = path.resolve(__dirname, '../../supabase/proposals/lf-mail-gate-01a').replaceAll('\\', '/');
const include = file => "\\i '" + proposal.replaceAll("'", "''") + "/" + file + "'\n";

async function main() {
  const [bin, output] = process.argv.slice(2);
  assert.ok(bin && output, 'Pass the native PostgreSQL bin and private evidence directory');
  const cluster = await startNative({ bin: path.resolve(bin), output: path.resolve(output) });
  console.log('Private cluster: ' + cluster.dir);
  try {
    const db = await start({ localCluster: cluster });
    console.log(await db.ok('SELECT version()'));
    // The test fixture database starts with PostgreSQL's public TEMP default.
    // Record it independently from the application-schema ACL audit.
    for (const role of ['lfqa_operator', 'lfqa_worker']) {
      await cluster.addLogin(role);
      const who = await cluster.sqlAs(role, "SELECT session_user, current_user, current_setting('role')");
      assert.equal(who.code, 0, who.stderr);
      assert.equal(who.stdout.trim(), `${role}|${role}|none`);
    }

    const privileges = await db.json(`
      WITH role(name) AS (VALUES ('lfqa_operator'::name), ('lfqa_worker'::name))
      SELECT jsonb_object_agg(name, jsonb_build_object(
        'databaseTemporary', has_database_privilege(name, current_database(), 'TEMP'),
        'memberships', (SELECT count(*) FROM pg_auth_members WHERE member = name::regrole),
        'callable', (
          SELECT coalesce(jsonb_agg(format('%I.%I(%s)', n.nspname, p.proname,
            pg_get_function_identity_arguments(p.oid)) ORDER BY n.nspname, p.proname, p.oid), '[]'::jsonb)
          FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
            AND has_schema_privilege(name, n.oid, 'USAGE')
            AND has_function_privilege(name, p.oid, 'EXECUTE')
        ),
        'tables', (
          SELECT coalesce(jsonb_agg(format('%I.%I', n.nspname, c.relname) ORDER BY n.nspname, c.relname), '[]'::jsonb)
          FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
            AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
            AND (has_table_privilege(name, c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
              OR has_any_column_privilege(name, c.oid, 'SELECT,INSERT,UPDATE,REFERENCES'))
        )
      )) FROM role;
    `);
    console.log(JSON.stringify(privileges, null, 2));
    for (const [role, result] of Object.entries(privileges)) {
      assert.equal(result.memberships, 0, role);
      assert.deepEqual(result.tables, [], `${role} already has business table privileges`);
      // These roles have no explicit grants. New QA ACLs cannot subtract baseline PUBLIC grants.
      assert.deepEqual(result.callable, [], `${role} already has callable application functions`);
      assert.equal(result.databaseTemporary, true, `${role} inherits PostgreSQL's fixture TEMP default`);
    }
    const unsafe = await db.sql(include('audit-acl.sql'));
    assert.match(unsafe.stderr, /Unexpected database ACL/);
    console.log('PASS install preflight rejects the fixture default TEMP grant');
    // Explicit topology of the disposable ACL draft. The installer cannot change these grants.
    await db.ok('REVOKE TEMPORARY, CREATE ON DATABASE rm012 FROM PUBLIC;');
    await db.ok(`DELETE FROM private.booking_drafts_v3;
      DELETE FROM public.table_holds;
      DELETE FROM public.reservation_tables;
      DELETE FROM public.reservations;`);
    const tenant = await db.ok('SELECT restaurant_id FROM public.staff_profiles WHERE user_id = ' + db.lit('20000000-0000-4000-8000-000000000001'));
    assert.match(tenant, /^[a-f0-9-]{36}$/);
    await db.ok(include('baseline-v2.sql'));
    const install = () => db.ok("\\set qa_tenant '" + tenant + "'\n" + include('install.sql'));
    const shared = () => db.json(`SELECT jsonb_agg(jsonb_build_array(oid::regprocedure::text,proowner,proacl::text,proconfig,prosecdef,pg_get_functiondef(oid)) ORDER BY oid)
      FROM pg_proc WHERE oid IN ('private.staff_restaurant()'::regprocedure,
      'private.rm015_scope(uuid)'::regprocedure,'public.rm015_gateway_v1(text,jsonb)'::regprocedure,
      'private.rm015_watch_booking()'::regprocedure)`);
    const baseShared = await shared();
    await install();
    assert.match(await db.ok(include('audit-acl.sql')), /PASS ACL/);
    console.log('PASS GATE-01A installation and effective ACL');

    async function direct(role, query, expectedError) {
      const result = await cluster.sqlAs(role, query);
      if (expectedError) {
        assert.notEqual(result.code, 0);
        assert.match(result.stderr, expectedError);
      } else {
        assert.equal(result.code, 0, result.stderr);
      }
      return result.stdout.trim();
    }

    assert.deepEqual(JSON.parse(await direct('lfqa_worker', "SELECT public.rm015_mail_qa_v1('protocol','{}');")), { version: 1 });
    for (const role of ['lfqa_operator', 'lfqa_worker']) {
      for (const statement of ["SET ROLE service_role", "SET ROLE rm015_public_writer", "SET SESSION AUTHORIZATION postgres",
        "SELECT * FROM private.rm015_mail", "SELECT * FROM auth.users",
        "SELECT public.rm015_gateway_v1('profile','{}')", "SELECT public.rm015_mail_v1('claim','{}')",
        "SELECT * FROM lf_mail_qa_operator.transaction_context", "SELECT lf_mail_qa_operator.bound(NULL::uuid)",
        "CREATE TEMP TABLE rejected(i int)"]) {
        await direct(role, statement, /ERROR:\s+42501:/);
      }
    }
    await direct('lfqa_worker', "SELECT public.rm015_mail_qa_v1('reconcile','{}');", /ERROR:\s+42501:/);
    await direct('lfqa_worker', "SET request.jwt.claims='{}'; SELECT public.rm015_mail_qa_v1('protocol','{}');", /ERROR:\s+42501:/);
    await direct('lfqa_operator', "SELECT public.rm015_mail_qa_v1('protocol','{}');", /ERROR:\s+42501:/);
    console.log('PASS authenticated direct identities, role/table/RPC denials and worker preflight');

    const scope = () => db.json('SELECT to_jsonb(s) FROM private.rm015_mail_qa_scope s');
    const jobs = () => db.json("SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY id),'[]') FROM private.rm015_mail m");
    const legacy = async (name, action, payload, user) => {
      const result = await db.rpc(name, action, payload, user);
      assert.equal(result.error, null, JSON.stringify(result.error));
      return result.data;
    };
    async function rollbackGate() {
      const evidence = await db.json(`SELECT jsonb_build_array(scope_id,
        encode(sha256(convert_to(to_jsonb(s)::text,'UTF8')),'hex'),
        (SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.id),'[]')::text,'UTF8')),'hex')
          FROM private.rm015_mail m WHERE m.restaurant_id=${db.lit(tenant)}))
        FROM private.rm015_mail_qa_scope s`);
      const [id, scopeHash, queueHash] = evidence;
      const script = (hash) => `\\set qa_scope '${id}'\n\\set qa_scope_hash '${scopeHash}'\n\\set qa_queue_hash '${hash}'\n` + include('rollback.sql');
      const invalid = await db.sql(script('0'.repeat(64)));
      assert.match(invalid.stderr, /rollback evidence refused/);
      const before = await jobs();
      await db.ok(script(queueHash));
      assert.deepEqual(await jobs(), before);
      assert.deepEqual(await shared(), baseShared);
      assert.equal(await db.ok("SELECT to_regnamespace('lf_mail_qa_operator') IS NULL AND to_regclass('private.rm015_mail_qa_scope') IS NULL"), 't');
      assert.deepEqual(await legacy('rm015_mail_v1', 'protocol', {}), { version: 2 });
      assert.equal((await db.rpc('rm015_mail_v1', 'claim', {})).error?.code, '55000');
    }

    await rollbackGate();
    console.log('PASS rollback PRISTINE restores shared catalog and keeps normal mail OFF');
    // Reset only the disposable laboratory to exercise a second independent lifecycle.
    await db.ok(include('baseline-v2.sql'));
    await install();
    const otherTenant = await db.ok('SELECT restaurant_id FROM public.staff_profiles WHERE user_id = ' + db.lit('20000000-0000-4000-8000-000000000004'));
    const settings = {version:0, enabled:true, maxParty:12, pendingMinutes:60, horizonDays:60,
      leadMinutes:30, cancellationMinutes:0, privacyNotice:'Données de réservation fictives pour test isolé.',
      privacyContact:'assistance@example.test', cancellationNotice:'Annulation avant le début.'};
    await legacy('rm015_staff_v1','configure',{...settings,slug:'restaurant-fictif-a',operation:randomUUID()},1);
    await legacy('rm015_staff_v1','configure',{...settings,slug:'restaurant-fictif-b',operation:randomUUID()},4);
    const email = 'camille@example.test';
    const hash = value => createHash('sha256').update(value).digest('hex');
    async function book(restaurant) {
      const key = randomUUID(), token = hash(randomUUID()), proof = hash(key);
      const date = new Date(Date.now()+4*86400000).toISOString().slice(0,10);
      const draft = {party:2,date,service:'dinner',time:'19:00'};
      const hold = await legacy('rm015_gateway_v1','hold',{restaurant,key,proof_hash:proof,
        token_hash:token,token_cipher:'synthetic-fixture-cipher',ip_hash:hash('ip'+key),draft});
      const result = await legacy('rm015_gateway_v1','submit',{restaurant,key,proof_hash:proof,draft,
        contact:{firstName:'Camille',lastName:'Fictif',email,phone:'',notes:'',accepted:true},
        operation:randomUUID(),version:hold.data.version});
      assert.equal(result.data.state,'confirmed');
      return db.json('SELECT to_jsonb(r) FROM private.rm015_requests r WHERE token_hash='+db.lit(token));
    }
    const other = await book('restaurant-fictif-b');
    const booking = await book('restaurant-fictif-a');
    assert.equal(other.restaurant_id,otherTenant);
    assert.equal(booking.restaurant_id,tenant);
    const reservedJobs = (await jobs()).filter(j => j.request_id===booking.id).sort((a,b)=>a.version-b.version);
    assert.equal(reservedJobs.length,2);
    const [obsolete,confirm] = reservedJobs;
    const iso = timestamp => new Date(timestamp).toISOString();
    const starts = iso(booking.starts_at);
    const originalScope = await scope();
    const confirmationScope = randomUUID();
    const expiry = iso(Math.floor(Date.now()/1000)*1000+600000);
    const operator = 'lfqa_operator', worker = 'lfqa_worker';
    const method = (name,args) => `SELECT lf_mail_qa_operator.${name}(${args.map(db.lit).join(',')});`;
    const arm = (tid=tenant,version=booking.version,until=expiry) => method('arm_confirmation',[
      originalScope.scope_id,confirmationScope,tid,booking.id,booking.reservation_id,
      confirm.id,obsolete.id,version,obsolete.version,starts,email,until]);
    const seal = (id,job,event,phase) => method('seal',[id,tenant,booking.id,job,booking.version,starts,event,phase]);
    const workerCall = (action,payload) => `SELECT public.rm015_mail_qa_v1(${db.lit(action)},${db.lit(JSON.stringify(payload))}::jsonb);`;
    const beforeArm = await jobs();
    const otherBefore=beforeArm.filter(j=>j.restaurant_id===otherTenant);
    const foreignReservation = () => db.json('SELECT to_jsonb(b) FROM public.reservations b WHERE id='+db.lit(other.reservation_id));
    const beforeForeignReservation = await foreignReservation();
    await direct(operator, arm(otherTenant), /ERROR:\s+42501:/);
    await direct(operator, arm(booking.restaurant_id,booking.version+1), /ERROR:\s+PQA02:/);
    await direct(operator, "SET request.jwt.claim.sub='20000000-0000-4000-8000-000000000004';"+arm(), /ERROR:\s+42501:/);
    await direct(operator, 'BEGIN;'+arm()+'COMMIT;', /ERROR:\s+PQA03:/);
    await direct(operator, 'BEGIN;'+arm()+'ROLLBACK;');
    await direct(operator, 'BEGIN;'+arm()); // EOF disconnects the session with the transaction still open.
    await direct(operator, seal(confirmationScope,confirm.id,'confirmed','ARMED'), /ERROR:\s+PQA02:/);
    const shortExpiry=iso(Date.now()+2200);
    await direct(operator, 'BEGIN;'+arm(tenant,booking.version,shortExpiry)+'SELECT pg_sleep(2.4);'+
      seal(confirmationScope,confirm.id,'confirmed','ARMED'), /ERROR:\s+PQA02:/);
    assert.deepEqual(await jobs(),beforeArm);
    assert.deepEqual(await scope(),originalScope);
    assert.equal(await db.ok('SELECT count(*) FROM lf_mail_qa_operator.transaction_context'),'0');
    console.log('PASS wrong tenant, version, JWT, late seal after real TTL, no seal, rollback, disconnect and context reuse denied');

    async function claim(s) {
      const payload={scope:s.scope_id,id:s.job_id,tenantId:s.restaurant_id,requestId:s.request_id,
        reservationId:s.reservation_id,version:s.version,event:s.event,startsAt:iso(s.starts_at),expiresAt:iso(s.expires_at),email:s.recipient};
      return JSON.parse(await direct(worker,workerCall('claim',payload)));
    }
    const legacyGuc = `SET rm015.restaurant=${db.lit(otherTenant)};`;
    let operatorReady;
    const ready = new Promise(resolve => { operatorReady=resolve; });
    const applyArm = cluster.sqlAs(operator, `BEGIN;${legacyGuc}${arm()}\n\\echo arm_pending\nSELECT pg_sleep(2);\n${seal(confirmationScope,confirm.id,'confirmed','ARMED')}COMMIT;`, {
      onData: output => { if(output.includes('arm_pending')) operatorReady(); }
    });
    await Promise.race([ready,applyArm.then(r => { throw Error(r.stderr||'operator exited before lock marker'); })]);
    const newClaim = claim({...originalScope,scope_id:confirmationScope,job_id:confirm.id,restaurant_id:tenant,
      request_id:booking.id,reservation_id:booking.reservation_id,version:booking.version,starts_at:starts,expires_at:expiry,recipient:email});
    let waiting = false;
    for (let attempt=0; attempt<12 && !waiting; attempt++) {
      waiting = (await db.ok("SELECT EXISTS(SELECT FROM pg_stat_activity WHERE usename='lfqa_worker' AND wait_event='advisory')"))==='t';
      if (!waiting) await delay(50);
    }
    assert.ok(waiting,'worker was observed waiting for the global advisory lock');
    const armResult=await applyArm;
    assert.equal(armResult.code,0,armResult.stderr);
    const confirmation = (await newClaim)[0];
    assert.equal(confirmation.id,confirm.id);
    assert.equal(await db.ok('SELECT count(*) FROM lf_mail_qa_operator.transaction_context'),'0');
    console.log('PASS simultaneous authenticated worker waits for sealed operator COMMIT; historical tenant GUC ignored');
    assert.equal((await legacy('rm015_staff_v1','state',{},1)).restaurantId,tenant);
    assert.equal((await legacy('rm015_staff_v1','state',{},4)).restaurantId,otherTenant);
    assert.equal((await db.rpc('rm015_gateway_v1','read',{
      restaurant:'restaurant-fictif-b', token_hash:booking.token_hash
    })).error?.details,'TOKEN');
    console.log('PASS legacy staff tenant visibility and foreign gateway token refusal during active QA');

    const mockedMta=[];
    async function acknowledge(s,job) {
      const tuple={scope:s.scope_id,id:s.job_id,lease:job.lease};
      const wrong=JSON.parse(await direct(worker,workerCall('verify',{...tuple,lease:randomUUID()})));
      assert.equal(wrong.accepted,false);
      const verified=JSON.parse(await direct(worker,workerCall('verify',tuple)));
      assert.equal(verified.phase,'VERIFIED');
      mockedMta.push({event:job.event,id:job.id});
      const sent=JSON.parse(await direct(worker,workerCall('ack',{...tuple,providerId:'o2s-'+hash('rm015-'+job.id)})));
      assert.equal(sent.phase,'SENT');
    }
    await acknowledge(await scope(),confirmation);
    const originalClock = await db.ok("SELECT pg_get_functiondef('private.rm015_now()'::regprocedure)");
    const clock = iso(Date.parse(starts)-55*60000);
    const reminderExpiry = iso(Date.parse(starts)-45*60000);
    await db.ok(`CREATE OR REPLACE FUNCTION private.rm015_now() RETURNS timestamptz LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=''
      AS $$ SELECT ${db.lit(clock)}::timestamptz $$;`);
    const reminderScope=randomUUID(), reminder=randomUUID();
    const rotate=method('rotate_reminder',[confirmationScope,reminderScope,tenant,booking.id,booking.reservation_id,confirm.id,
      confirmation.lease,obsolete.id,reminder,booking.version,obsolete.version,starts,expiry,email,reminderExpiry]);
    await direct(operator,`BEGIN;${rotate}${seal(reminderScope,reminder,'reminder','ARMED')}COMMIT;`);
    const reminderRow=await scope();
    assert.deepEqual(await claim({...reminderRow,restaurant_id:otherTenant}),[]);
    const contenders=await Promise.all([claim(reminderRow),claim(reminderRow)]);
    const [reminderJob]=contenders.flat();
    assert.equal(contenders.flat().length,1);
    await acknowledge(reminderRow,reminderJob);
    const cleanup=method('cleanup',[reminderScope,tenant,booking.id,booking.reservation_id,confirm.id,confirmation.lease,
      reminder,reminderJob.lease,obsolete.id,randomUUID(),booking.version,obsolete.version,starts,email,booking.token_hash,'restaurant-fictif-a']);
    await direct(operator,`BEGIN;${cleanup}${seal(reminderScope,reminder,'reminder','OFF')}COMMIT;`);
    assert.deepEqual(mockedMta.map(j=>j.event),['confirmed','reminder']);
    const finalJobs=await jobs();
    assert.deepEqual(finalJobs.filter(j=>j.restaurant_id===otherTenant),otherBefore);
    assert.deepEqual(await foreignReservation(),beforeForeignReservation);
    assert.deepEqual(finalJobs.filter(j=>j.restaurant_id===tenant).map(j=>j.event+':'+j.state).sort(),
      ['cancelled:superseded','cancelled:superseded','confirmed:sent','confirmed:superseded','reminder:sent']);
    const available = await legacy('rm015_gateway_v1','availability',{
      restaurant:'restaurant-fictif-a',draft:booking.draft
    });
    assert.ok(available.slots.some(s=>s.time===booking.draft.time && s.available));
    await db.ok(originalClock);
    console.log('PASS confirmation, rotation, concurrent reminder claim and canonical cancellation; foreign queue unchanged');
    await rollbackGate();
    console.log('PASS rollback COMPLETED restores shared catalog and preserves exact queue and normal OFF');
  } finally {
    cluster.stop();
    console.log('Private cluster stopped');
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
