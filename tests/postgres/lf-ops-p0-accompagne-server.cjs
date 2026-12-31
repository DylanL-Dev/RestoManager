'use strict';

// Real, network-disabled PostgreSQL. Reuses the existing DEV-derived fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {employeeDatabase, token, hash, manager, receiver, venue, otherVenue,
  table, room, guest, lit, root} = require('./rm-employee-service-support.cjs');
const {uid} = require('./rm012-support.cjs');

const {withFinalPinCatalogue,verifyPinCapacityNight} = require('./pin-capacity-guard.cjs');
const contract = 'supabase/proposals/rm-lf-ops-p0-accompagne/shared-claims-v2.';
const proposals = 'supabase/proposals/';
const marker = 'supabase/proposals/rm-lf-ops-p0-accompagne/shared-claims-sync-marker.';
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const actSignature = 'employee_isolation_private.act(bytea,bytea,text,uuid,uuid)';
const snapshotSignature = 'employee_isolation_private.snapshot_at(bytea,bytea,timestamptz)';
const reassignSignature = 'employee_isolation_private.reassignment(bytea,bytea,uuid,uuid,uuid)';
const roomRoutes = {
  'private.express_check_tables_v2(uuid,uuid[],integer,tstzrange,timestamptz,uuid)': '737bbabc2d8ca17ee171749c6e19daec',
  'public.apply_smart_placement_v4(uuid,jsonb,boolean,boolean)': '8108b15073320e85b2108f142d4c9e57',
  'public.seat_reservation_v1(uuid,text,uuid)': 'e5bb91ddf7062037abd18075fe9ae5af',
  'public.rm_release05_install_v1(text,uuid,uuid,uuid[])': '5f1fa04d0ab93248de67a3623d598efc'
};

async function installBaseline(db) {
  await db.ok('create role rm_employee_gateway_login nologin noinherit;');
  for (const migration of [
    '20261118190351_rm015_secure_public_booking.sql',
    '20261119085721_rm015_backend_auth_permissions.sql'
  ]) await db.apply('supabase/migrations/' + migration);
  for (const file of [
    'rm-ops-04/installed-v1.PROPOSAL.sql',
    'rm-ops-05.1/placement-v3.PROPOSAL.sql',
    'rm-release-04-first-seat/first-seat-v1.PROPOSAL.sql',
    'rm-release-05-capacity/capacity-v1.PROPOSAL.sql',
    'rm-release-05-capacity/channels-v1.PROPOSAL.sql',
    'rm-release-05-capacity/first-installation-v1.PROPOSAL.sql',
    'rm364-employee-reassignment/reassignment-v1.PROPOSAL.sql',
    'rm-service-rooms/room-state-contract.PROPOSAL.sql',
    'rm-service-rooms/room-state-access.PROPOSAL.sql',
    'rm-service-rooms/room-state-employee-projection.PROPOSAL.sql'
  ]) {
    try { await db.apply(proposals + file); }
    catch (error) { throw new Error(file + ': ' + error.message.split('\n')[0]); }
  }
  await db.apply(proposals + 'rm-release-05-employee-isolation/employee-native-post-v1.PROPOSAL.sql');
  const routing = read(proposals + 'rm-service-rooms/full-release.PROPOSAL.sql');
  for (const [signature, expectedMd5] of Object.entries(roomRoutes)) {
    const name = signature.split('(')[0];
    const start = routing.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
    assert.ok(start >= 0, name);
    const end = routing.indexOf('\n$function$;', start);
    assert.ok(end > start, name);
    await db.ok(routing.slice(start, end + '\n$function$;'.length));
    assert.equal(await db.ok(`select md5(pg_get_functiondef(${lit(signature)}::regprocedure))`), expectedMd5, name);
  }
  assert.equal(await db.ok(`select md5(pg_get_functiondef(${lit(actSignature)}::regprocedure))`),
    '31f98bf50ba1bcf13dc0c192b3985b44');
  // Exercise an additional projection using the real #395 helper. The
  // deployed snapshot body is intentionally outside this reconstructed fixture.
  const snapshot = await db.ok(`select pg_get_functiondef(${lit(snapshotSignature)}::regprocedure)`);
  const snapshotAnchor = "'ok',true,'at',p_at,'service',";
  assert.equal(snapshot.split(snapshotAnchor).length,2);
  await db.ok(snapshot.replace(snapshotAnchor,
    "'ok',true,'at',p_at,'room_fixture',private.rm384_employee_room_projection_v1(p_post,p_token,p_at),'service',"));
  // The November fixture has no GoTrue tables/session claim helper. These
  // fixtures model the known columns and trusted PostgREST request boundary.
  await db.ok(`
    create table auth.sessions(id uuid primary key,user_id uuid not null references auth.users(id),not_after timestamptz);
    revoke all on auth.sessions from public,anon,authenticated,service_role;
    create function auth.jwt() returns jsonb language sql stable set search_path='' as
      $$ select nullif(current_setting('request.jwt.claims',true),'')::jsonb $$;
  `);
}

const sessionA = uid(71);
const sessionB = uid(72);
const sessionReception = uid(73);
const sessionOther = uid(74);
const otherManager = uid(76);
const target = guest(1);
const neighbour = guest(2);
const seats = (numbers = [21]) => `array[${numbers.map(n => lit(table(n))).join(',')}]::uuid[]`;
const json = value => `${lit(JSON.stringify(value))}::jsonb`;
const pinSchema = 'employee_isolation_private';
const capTable = 'private.rm_release05_capacity_commitments';
const pass = label => console.log('PASS ' + label);

function staff(statement, {actor = manager, session = sessionA, role = 'authenticated'} = {}) {
  return `begin;
    select set_config('request.jwt.claim.sub',${lit(actor)},true);
    select set_config('request.jwt.claims',${lit(JSON.stringify({sub: actor, session_id: session}))},true);
    set local role ${role};
    ${statement};
    commit;`;
}

async function reject(db, query, expected, label) {
  const result = await db.sql(query);
  assert.ok(result.code !== 0 && expected.test(result.stderr), label + ' ' + result.stderr.split('\n')[0]);
}

// A 3-minute live claim must have enough runway before the PIN service closes.
// Wait only in the short boundary band; PostgreSQL's actual clock keeps running.
// Other times, including 00:00–04:50, run immediately.
async function waitForStablePinFrame(db) {
  const remaining = () => db.ok(`with sample as materialized (
    select clock_timestamp() as stamp
  ), local_frame as (
    select stamp,stamp at time zone 'Europe/Paris' as civil from sample
  )
  select extract(epoch from (case when civil::time <time '05:00'
    then civil::date+time '05:00' when civil::time <time '17:00'
    then civil::date+time '17:00' else civil::date+1+time '05:00' end
    at time zone 'Europe/Paris')-stamp)::text from local_frame`).then(Number);
  const minimum = 360;
  const seconds = await remaining();
  assert.ok(Number.isFinite(seconds) && seconds>0,'cadre PIN de la fixture indisponible');
  if (seconds < minimum+2) {
    await new Promise(resolve => setTimeout(resolve,Math.ceil(seconds*1000)+1100));
  }
  assert.ok(await remaining() >= minimum,'fenêtre réelle insuffisante pour la course de trois minutes');
}

async function seed(db) {
  // The PIN frame extends to 05:00; the validated weekly arrival calendar
  // cannot cross midnight. Overnight bookings belong to the previous day.
  await db.ok(`
    delete from public.reservations where restaurant_id = ${lit(venue)};
    insert into auth.users(id) values (${lit(otherManager)});
    insert into public.staff_profiles(user_id,restaurant_id,display_name,role,active)
      values (${lit(otherManager)},${lit(otherVenue)},'Autre responsable fictif','fb_admin',true);
    insert into auth.sessions(id,user_id) values (${lit(sessionA)},${lit(manager)}),
      (${lit(sessionB)},${lit(manager)}),(${lit(sessionReception)},${lit(receiver)}),(${lit(sessionOther)},${lit(otherManager)});
    insert into private.rm_release05_qa_control(restaurant_id,enabled) values (${lit(venue)},true);
    update public.restaurant_hours set lunch_start='05:00',lunch_end='16:59',dinner_start='18:00',dinner_end='23:59',duration=90,
      weekly_schedule=(select jsonb_object_agg(d,jsonb_build_object(
        'lunch',jsonb_build_object('enabled',true,'start','05:00','end','16:59'),
        'dinner',jsonb_build_object('enabled',true,'start','17:00','end','23:59')))
        from unnest(array['monday','tuesday','wednesday','thursday','friday','saturday','sunday']) d)
      where restaurant_id in (${lit(venue)},${lit(otherVenue)});
    update employee_isolation_private.employee_module set enabled=true,autonomous_enroll_per_hour=10
      where restaurant_id in (${lit(venue)},${lit(otherVenue)});
    insert into public.restaurant_rooms(id,restaurant_id,name) values (${lit(room(10))},${lit(otherVenue)},'Salle fictive');
    insert into public.restaurant_tables(id,restaurant_id,room_id,label,seats)
      values (${lit(table(24))},${lit(venue)},${lit(room(8))},'Table 24',4),
        (${lit(table(25))},${lit(venue)},${lit(room(8))},'Table 25',4),
        (${lit(table(26))},${lit(otherVenue)},${lit(room(10))},'Table 26',4),
        (${lit(table(27))},${lit(otherVenue)},${lit(room(10))},'Table 27',4);
    insert into public.live_floor_service_ranks(restaurant_id,service_day,service_key,revision,sections)
      select ${lit(otherVenue)},service_day,service_key,1,jsonb_build_array(
        jsonb_build_object('id','rang-a','name','Rang A','color','#112233','tables',jsonb_build_array(${lit(table(26))},${lit(table(27))})))
      from employee_isolation_private.service_at(${lit(otherVenue)},clock_timestamp());
    update public.live_floor_service_ranks r
      set service_day=s.service_day,service_key=s.service_key,
          sections=jsonb_set(r.sections,'{0,tables}',(r.sections#>'{0,tables}')||jsonb_build_array(${lit(table(24))}::text,${lit(table(25))}::text))
      from employee_isolation_private.service_at(${lit(venue)},clock_timestamp()) s
      where r.restaurant_id=${lit(venue)};
    create or replace function private.rm012_now() returns timestamptz language sql volatile
      security invoker set search_path='' as $$select clock_timestamp()$$;
  `);
  assert.equal(await db.ok(`select count(*) from public.live_floor_service_ranks
    where restaurant_id=${lit(venue)}`),'1','un seul jeu de rangs de fixture');
  assert.equal(await db.ok(`select count(*) from public.live_floor_service_ranks r
    join employee_isolation_private.service_at(${lit(venue)},clock_timestamp()) f
    on r.service_day=f.service_day and r.service_key=f.service_key
    where r.restaurant_id=${lit(venue)} and r.sections@>'[{"id":"rang-a"},{"id":"rang-b"}]'::jsonb`),'1',
    'les deux rangs appartiennent au cadre PIN après réglage des horaires');
}

// Fixture only: the employee service is attributed to the previous day until 05:00.
// A confirmed reservation must also be inside that service's real arrival window.
// Never clamp to civil midnight, which can fall outside the service's last arrival.
function bookingFixtureWindow(tenant, at = 'clock_timestamp()') {
  return `from ${pinSchema}.service_at(${lit(tenant)},${at}) s
    cross join lateral private.rm384_shift_window_v1(${lit(tenant)},s.service_day,s.service_key) w
    cross join lateral (select greatest(s.starts_at,w.starts_at,
      least(w.last_arrival,s.ends_at-interval '1 minute',date_trunc('minute',${at})-interval '10 minutes')) stamp) clock`;
}

async function prepare(db, {destination = 21, capacity = false, twoBookings = false} = {}) {
  await db.ok(`
    delete from public.reservations where id in (${lit(target)},${lit(neighbour)});
    insert into public.reservations(id,restaurant_id,guest_name,party_size,starts_at,ends_at,status)
      select dossiers.id,${lit(venue)},'Réservation fictive',2,stamp,stamp+interval '90 minutes','confirmed'
      ${bookingFixtureWindow(venue)}
      cross join unnest(array[${lit(target)}::uuid${twoBookings ? ',' + lit(neighbour) : ''}]) dossiers(id);
    ${destination == null ? '' : `insert into public.reservation_tables(restaurant_id,reservation_id,table_id)
      values (${lit(venue)},${lit(target)},${lit(table(destination))});`}
    ${twoBookings ? `insert into public.reservation_tables(restaurant_id,reservation_id,table_id)
      values (${lit(venue)},${lit(neighbour)},${lit(table(24))});` : ''}
    ${capacity ? `insert into ${capTable}(reservation_id,kind,promised_tables)
      values (${lit(target)},'promised',${seats()});` : ''}
  `);
}

function catalogue(db) {
  const names = [actSignature, snapshotSignature, reassignSignature, 'public.service_sync_state_v1()',
    'employee_isolation_private.work_scope(bytea,bytea,timestamptz)',
    'employee_isolation_private.can_accompany_at(bytea,bytea,uuid,timestamptz)',
    'employee_isolation_private.session_context(bytea,bytea,timestamptz)',
    'employee_isolation_private.service_at(uuid,timestamptz)',
    'employee_isolation_private.open_session(bytea,uuid,bytea)',
    'employee_isolation_private.redeem_post(bytea)',
    'private.rm384_shift_window_v1(uuid,date,text)', ...Object.keys(roomRoutes),
    'public.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid)',
    'public.express_seat_v2(text,uuid,text,uuid,uuid[],jsonb)',
    'public.express_seat_v1(text,uuid,text,uuid,jsonb)',
    'public.express_first_seat_v1(text,uuid,text,uuid,uuid)'];
  return db.json(`select jsonb_build_object('functions', (select jsonb_object_agg(x,jsonb_build_array(
      p.oid,p.proowner,p.proacl,p.proconfig,p.prosecdef,md5(pg_get_functiondef(p.oid))))
    from unnest(array[${names.map(lit).join(',')}]) x join pg_proc p on p.oid=x::regprocedure),
    'relations',(select jsonb_object_agg(c.relname,jsonb_build_array(c.oid,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity))
      from pg_class c where c.oid in ('public.reservations'::regclass,'public.reservation_tables'::regclass,
        '${pinSchema}.employee_claims'::regclass,'${pinSchema}.employee_actions'::regclass)),
    'action_check',(select pg_get_constraintdef(oid) from pg_constraint where conname='employee_actions_action_check'))`);
}

const offTarget = guest(6);
const timeoutTarget = guest(7);
const nativeHash = raw => hash('rm366-native-v1:' + raw);
const digest = value => `decode(${lit(value)},'hex')`;
const guard = /DETAIL:\s+CLAIMED_ELSEWHERE/;
const assertCode = (result, code, label) => assert.deepEqual(result, {ok:false,code}, label);
const ok = {ok:true};

function legacy(route,r,revision,destination,changes = []) {
  const rev = lit(revision), id = lit(r.id), version = lit(r.edit_version), status = lit(r.status);
  const tables = seats([destination]), dest = lit(table(destination)), moves = json(changes);
  switch (route) {
    case 'placement-v3': return `express_placement_v3(${rev},'seat',${id},${tables},${moves},false,null,null)`;
    case 'capacity': return `rm_release05_install_v1(${rev},${id},${version},${tables})`;
    case 'first-seat': return `express_first_seat_v1(${rev},${id},${status},${version},${dest})`;
    case 'seat-v2': return `express_seat_v2(${rev},${id},${status},${version},${tables},${moves})`;
    case 'seat-v1': return `express_seat_v1(${rev},${id},${status},${dest},${moves})`;
    default: assert.fail('route inattendue');
  }
}

async function addBooking(db,id,tenant,destination) {
  await db.ok(`insert into public.reservations(id,restaurant_id,guest_name,party_size,starts_at,ends_at,status)
    select ${lit(id)},${lit(tenant)},'Réservation fictive',2,stamp,stamp+interval '90 minutes','confirmed'
    ${bookingFixtureWindow(tenant)};
    insert into public.reservation_tables(restaurant_id,reservation_id,table_id)
    values (${lit(tenant)},${lit(id)},${lit(table(destination))});`);
}

async function waitForLock(db,application) {
  for (let probe=0; probe<20; probe++) {
    if (await db.ok(`select exists(select from pg_locks l join pg_stat_activity a using(pid)
      where a.application_name=${lit(application)} and l.locktype='advisory' and not l.granted)`) === 't') return;
  }
  assert.fail('attente réelle du verrou absente');
}

async function calendar(db,paired) {
  const inWindow = (day,key,stamp) => `${pinSchema}.lf405_booking_in_service(${lit(venue)},${lit(day)},${lit(key)},${lit(stamp)})`;
  // The November fixture check forbids storing overnight legacy hours. Lift
  // it only inside this rolled-back fixture so the real #395 reader sees them.
  const fixture = await db.json(`begin;
    alter table public.restaurant_hours drop constraint restaurant_hours_check;
    update public.restaurant_hours set weekly_schedule=null,dinner_start='18:00',dinner_end='01:30' where restaurant_id=${lit(venue)};
    select jsonb_build_array(${inWindow('2032-05-07','dinner','2032-05-08 01:30:59 Europe/Paris')},
      ${inWindow('2032-05-07','dinner','2032-05-08 01:31 Europe/Paris')},
      ${inWindow('2032-05-08','dinner','2032-05-08 01:30 Europe/Paris')});rollback;`);
  assert.deepEqual(fixture,[true,false,false]);
  const specific = await db.json(`begin;
    update public.restaurant_hours set weekly_schedule=jsonb_set(weekly_schedule,'{friday,dinner}',
      '{"enabled":true,"start":"19:05","end":"20:30"}') where restaurant_id=${lit(venue)};
    select jsonb_build_array(${inWindow('2032-05-07','dinner','2032-05-07 19:04 Europe/Paris')},
      ${inWindow('2032-05-07','dinner','2032-05-07 19:05 Europe/Paris')},
      ${inWindow('2032-05-07','dinner','2032-05-07 20:30:59 Europe/Paris')},
      ${inWindow('2032-05-07','dinner','2032-05-07 20:31 Europe/Paris')},
      ${inWindow('2032-05-08','dinner','2032-05-08 22:00 Europe/Paris')});rollback;`);
  assert.deepEqual(specific,[false,true,true,false,true]);
  // The actual PIN eligibility uses the earlier session boundary and can see
  // a later booking even with the legacy calendar. Only the booking is bounded
  // by the real arrival window.
  const future = guest(8);
  const actualPin = await db.json(`begin;
    insert into public.reservations(id,restaurant_id,guest_name,party_size,starts_at,ends_at,status)
      values (${lit(future)},${lit(venue)},'Réservation fictive anticipée',2,'2032-05-07 19:00 Europe/Paris',
        '2032-05-07 21:00 Europe/Paris','confirmed');
    insert into public.reservation_tables(restaurant_id,reservation_id,table_id)
      values (${lit(venue)},${lit(future)},${lit(table(21))});
    update public.restaurant_hours set weekly_schedule=null,dinner_start='18:00',dinner_end='23:59' where restaurant_id=${lit(venue)};
    update ${pinSchema}.employee_sessions set service_day='2032-05-07',service_key='dinner',expires_at='2032-05-08 05:00 Europe/Paris'
      where token_hash=${digest(paired.session)};
    select jsonb_build_array(
      ${pinSchema}.can_accompany_at(${digest(paired.credential)},${digest(paired.session)},${lit(future)},'2032-05-07 17:15 Europe/Paris'),
      ${pinSchema}.can_accompany_at(${digest(paired.credential)},${digest(paired.session)},${lit(future)},'2032-05-08 00:15 Europe/Paris')
    );rollback;`);
  assert.deepEqual(actualPin,[true,true]);
  pass('calendrier #395 legacy NULL, créneau du jour, dernière minute et attribution du service après minuit');
}

async function scenarios(db, before) {
  const api = db.database;
  const call = (expression, options) => db.json(staff(`select to_jsonb(${expression})`, options));
  const revision = tenant => db.ok(`select coalesce((select revision::text from public.restaurant_service_changes
    where restaurant_id=${lit(tenant || venue)}),'0')`);
  const row = (id = target) => db.json(`select to_jsonb(r) from public.reservations r where id=${lit(id)}`);
  const readClaims = (rev, options) => call(`public.express_claims_v2(${lit(rev)})`, options);
  const expiry = id => db.ok(`select expires_at::text from ${pinSchema}.employee_claims where reservation_id=${lit(id)}`);
  const mode = (enabled,tenant = venue) => `select ${pinSchema}.lf405_set_lab(${lit(tenant)},${enabled})`;
  const manage = (actor, op, f = {}) => api.manage(actor,op,f.id??null,f.name??null,f.rank??null,f.address??null,f.proof??null,f.role??null);
  const profile = async (actor,name,role,rank) => {
    const pin = token();
    assert.deepEqual(await manage(actor,'create-profile',{name,proof:pin,role}),ok);
    const list = await manage(actor,'list');
    const id = list.profiles.find(item => item.name === name).id;
    if (rank) assert.deepEqual(await manage(actor,'assign-rank',{id,rank,address:list.service.day+':'+list.service.key}),ok);
    return {id,pin};
  };
  const post = async (actor,employee,name) => {
    const enrolled = await manage(actor,'enroll',{name});
    assert.equal(enrolled.postOrigin,'native');
    const paired = await api.pair(nativeHash(enrolled.pairCode));
    assert.equal(paired.ok,true);
    const credential = nativeHash(paired.credential);
    const resume = async () => {
      const opened = await api.open(credential,employee.id,employee.pin);
      assert.equal(opened.ok,true);
      return nativeHash(opened.session.token);
    };
    return {credential, session:await resume(), resume, employee};
  };
  const act = async (p,op,id = target) => api.action(p.credential,p.session,op,id,(await row(id)).edit_version);
  const snapshot = p => api.snapshot(p.credential,p.session);
  const observed = async (p,id = target) => (await snapshot(p)).reservations?.find(r => r.id === id);
  const reassignment = async (p,n,id = target) => api.reassignment(p.credential,p.session,id,(await row(id)).edit_version,table(n));
  const employee = await profile(manager,'Accueil commun','host');
  const a = await post(manager,employee,'Appareil A');
  const b = await post(manager,employee,'Appareil B');
  assert.notEqual(a.credential,b.credential);
  const ranked = await post(manager,await profile(manager,'Serveur A','server','rang-a'),'Serveur A');
  const wrongRank = await post(manager,await profile(manager,'Serveur B','server','rang-b'),'Serveur B');
  const off = await post(otherManager,await profile(otherManager,'Serveur OFF','server','rang-a'),'Autre tenant');
  const other = {actor:otherManager,session:sessionOther};

  await prepare(db);
  await addBooking(db,offTarget,otherVenue,26);
  const readFixed = async (p, stamp) => db.json(`select ${pinSchema}.snapshot_at(${digest(p.credential)},${digest(p.session)},${lit(stamp)})`);
  const fixed = await db.ok('select clock_timestamp()::text');
  const beforeOffView = await readFixed(off,fixed);
  await db.apply(contract + 'PROPOSAL.sql');
  assert.deepEqual(await readFixed(off,fixed),beforeOffView,'projection OFF identique, NULL compris');
  assert.deepEqual((await catalogue(db)).relations,before.relations);
  assert.deepEqual((await catalogue(db)).action_check,before.action_check);
  const saved = await db.json(`select jsonb_agg(signature order by signature) from ${pinSchema}.lf405_original_functions`);
  for (const [signature,value] of Object.entries((await catalogue(db)).functions)) {
    assert.deepEqual(saved.includes(signature)?value.slice(0,-1):value,saved.includes(signature)?before.functions[signature].slice(0,-1):before.functions[signature]);
  }
  const stripTime = state => {const {server_time,...rest}=state;return rest;};
  const markerBefore = stripTime(await call('public.service_sync_state_v1()'));
  await db.apply(marker + 'PROPOSAL.sql');
  assert.deepEqual(stripTime(await call('public.service_sync_state_v1()')),markerBefore,'sync wrapper OFF exact');
  assert.equal(await db.ok("select has_function_privilege('anon','private.lf405_claim_capability_v1()','EXECUTE')"),'f');
  assert.equal(await db.ok("select has_schema_privilege('authenticated','employee_isolation_private','USAGE')"),'f');
  assert.equal(await db.ok("select to_regprocedure('public.express_claim_install_v1(text,uuid,uuid,text,text,text,uuid[],jsonb,boolean)') is null and to_regprocedure('public.express_claim_v2(text,uuid,uuid,text,text)') is null"),'t');
  await reject(db,staff(`select public.express_claims_v2(${lit(await revision())})`),/CAPABILITY_REQUIRED/,'RPC OFF par défaut');
  await reject(db,mode(true,otherVenue),/QA tenant required/,'activation d’un autre tenant');
  await reject(db,staff(mode(true)),/42501/,'contrôle inaccessible au role Auth');
  await reject(db,staff(`select count(*) from ${pinSchema}.lf405_context`),/42501/,'contexte inaccessible au role Auth');
  assert.deepEqual(await act(a,'accompany'),ok);
  assert.equal((await row()).status,'arrived');
  await reject(db,mode(true),/drain claims/,'activation avec une ancienne claim active');
  assert.deepEqual(await act(a,'cancel-claim'),ok);
  await prepare(db);
  pass('défaut OFF, ACL conservées et activation réservée au laboratoire après drainage');

  // A transaction opened before arming must not see the old flag on mutation.
  let notify;
  const oldSnapshot = new Promise(resolve => { notify = resolve; });
  const stale = db.sql(`begin isolation level repeatable read;
    select ${pinSchema}.lf405_enabled(${lit(venue)});
    \\echo LF405_OFF_SNAPSHOT
    select pg_sleep(3);
    select ${pinSchema}.lf405_write_enabled(${lit(venue)});commit;`,output => {
      if (output.includes('LF405_OFF_SNAPSHOT')) notify();
    });
  await Promise.race([oldSnapshot,stale.then(() => assert.fail('snapshot avant activation absent'))]);
  await db.ok(mode(true));
  const managerMarker=await call('public.service_sync_state_v1()');
  assert.equal(managerMarker.capabilities.escort_hold,1);
  assert.equal(managerMarker.revision,await revision());
  assert.equal((await call('public.service_sync_state_v1()',other)).capabilities.escort_hold,undefined);
  assert.equal((await call('public.service_sync_state_v1()',{actor:receiver,session:sessionReception})).capabilities.escort_hold,undefined);
  await reject(db,read(marker+'ROLLBACK.sql'),/disable lab after drainage/,'marker rollback pendant activation');
  pass('annonce révisionnée manager laboratoire ON uniquement, OFF et Réception sans nouveau droit');
  const staleResult = await stale;
  assert.ok(staleResult.code !== 0 && /40001/.test(staleResult.stderr),'ancien snapshot OFF rejeté après activation');
  await reject(db,staff(`select public.express_claims_v2(${lit(await revision(otherVenue))})`,other),/CAPABILITY_REQUIRED/,'RPC sur tenant OFF');
  await reject(db,staff(`select public.express_claims_v2(${lit(await revision())})`,{actor:receiver,session:sessionReception}),/42501/,'lecture Réception');
  await reject(db,staff('select public.express_claims_v2(null)'),/NOT_SYNCED/,'lecture inconnue');
  assert.deepEqual((await readClaims(await revision())).claims,[]);

  assert.deepEqual(await act(off,'accompany',offTarget),ok);
  assert.equal((await row(offTarget)).status,'arrived');
  assert.equal((await observed(off,offTarget)).own_claim,true);
  assert.equal((await snapshot(off)).escort_hold,undefined);
  assert.deepEqual(await reassignment(off,27,offTarget),ok);
  const offAssigned = await row(offTarget);
  const offExpiry = await expiry(offTarget);
  assert.equal(await db.ok(`select abs(extract(epoch from (${lit(offAssigned.starts_at)}::timestamptz-clock_timestamp())))<=21600`),'t',
    'fixture OFF éligible à la route placement historique, même pendant le service de la veille');
  await call(`public.${legacy('placement-v3',offAssigned,await revision(otherVenue),27)}`,other);
  assert.equal((await row(offTarget)).status,'seated');
  assert.equal(await expiry(offTarget),offExpiry,'aucun nettoyage automatique côté OFF');
  const offRevision = await revision(otherVenue);
  assert.deepEqual(await act(off,'cancel-claim',offTarget),ok);
  assert.equal(await revision(otherVenue),offRevision,'aucun signal de claim côté OFF');
  pass('tenant OFF intact pendant que le laboratoire est ON, garde temporelle sur ancien snapshot');

  // Deterministic regression of the same fixture query on both sides of civil midnight.
  const midnight = value => `select (stamp at time zone 'Europe/Paris')::text
    ${bookingFixtureWindow(venue, `${lit(value)}::timestamptz`)}`;
  assert.equal(await db.ok(midnight('2032-05-07 23:58 Europe/Paris')),'2032-05-07 23:48:00');
  assert.equal(await db.ok(midnight('2032-05-08 00:04 Europe/Paris')),'2032-05-07 23:54:00');
  assert.equal(await db.ok(midnight('2032-05-08 04:50 Europe/Paris')),'2032-05-07 23:59:00');
  // The independent gates agree during the meal, but the PIN frame remains
  // open after capacity's latest possible meal end. Never assert a fictional
  // midnight arrival window merely to force a positive capacity result.
  const eligible = value => {
    const at = `${lit(value)}::timestamptz`;
    return `select jsonb_build_array(
      ${pinSchema}.lf405_booking_in_service(${lit(venue)},s.service_day,s.service_key,stamp),
      private.rm_release05_same_service_v1(${lit(venue)},stamp,stamp+interval '90 minutes',${at}))
      ${bookingFixtureWindow(venue, at)}`;
  };
  for (const at of ['2032-05-07 23:58 Europe/Paris','2032-05-08 00:04 Europe/Paris']) {
    assert.deepEqual(await db.json(eligible(at)),[true,true],at);
  }
  assert.deepEqual(await db.json(eligible('2032-05-08 04:50 Europe/Paris')),[true,false],
    'PIN de la veille encore ouvert, capacité réellement hors service');
  const closed = await db.json(`begin;
    update public.restaurant_hours set weekly_schedule=jsonb_set(weekly_schedule,'{friday,dinner,end}','"22:35"') where restaurant_id=${lit(venue)};
    select to_jsonb((stamp at time zone 'Europe/Paris')::text)
      ${bookingFixtureWindow(venue, "'2032-05-08 04:50 Europe/Paris'::timestamptz")};rollback;`);
  assert.equal(closed,'2032-05-07 22:35:00');
  // Exercise the fixed service boundaries without shortening any real claim.
  const frame = value => db.json(`select jsonb_build_array(s.service_day,s.service_key)
    from ${pinSchema}.service_at(${lit(venue)},${lit(value)}::timestamptz) s`);
  assert.deepEqual(await frame('2032-05-08 04:59 Europe/Paris'),['2032-05-07','dinner']);
  assert.deepEqual(await frame('2032-05-08 05:00 Europe/Paris'),['2032-05-08','lunch']);
  assert.deepEqual(await frame('2032-05-08 16:59 Europe/Paris'),['2032-05-08','lunch']);
  assert.deepEqual(await frame('2032-05-08 17:00 Europe/Paris'),['2032-05-08','dinner']);
  pass('fixture #405 : calendrier et capacité bornés, cadre PIN 05h/17h, dernière arrivée respectée');

  // Real contention on the 3-minute claim. Wait for its actual DB deadline at the end.
  await addBooking(db,timeoutTarget,venue,25);
  const timeoutBefore = await row(timeoutTarget);
  const claimCommand = p => `select ${pinSchema}.act(${digest(p.credential)},${digest(p.session)},'accompany',
    ${lit(timeoutTarget)},${lit(timeoutBefore.edit_version)})`;
  const raceForClaim = async (winner,loser,checkDisarm = false) => {
    let taken;
    const held = new Promise(resolve => { taken = resolve; });
    const first = db.sql(`begin;set local role rm_employee_isolation_service;${claimCommand(winner)};
      \\echo LF405_LOCK_HELD
      select pg_sleep(4);commit;`,output => { if (output.includes('LF405_LOCK_HELD')) taken(); });
    await Promise.race([held,first.then(() => assert.fail('premier backend absent'))]);
    const competing = db.json(`begin;set local application_name='lf405-contender';set local role rm_employee_isolation_service;
      ${claimCommand(loser)};commit;`);
    const disarming = checkDisarm ? db.sql(`begin;set local application_name='lf405-disarm';${mode(false)};commit;`) : null;
    await waitForLock(db,'lf405-contender');
    if (disarming) {
      await waitForLock(db,'lf405-disarm');
      const result = await disarming;
      assert.ok(result.code !== 0 && /drain claims/.test(result.stderr),'désactivation concurrente refusée');
    }
    assertCode(await competing,'conflict','exclusivité poste');
    assert.equal((await first).code,0);
  };
  await raceForClaim(a,b,true);
  const deadline = await expiry(timeoutTarget);
  assert.equal(await db.ok(`select expires_at between clock_timestamp()+interval '155 seconds' and clock_timestamp()+interval '180 seconds'
    from ${pinSchema}.employee_claims where reservation_id=${lit(timeoutTarget)}`),'t');
  assert.deepEqual(await row(timeoutTarget),timeoutBefore,'aucun Arrivé à la prise');
  assert.equal((await snapshot(a)).escort_hold,1);
  assert.equal((await observed(a,timeoutTarget)).own_claim,true,'même session restaurée côté poste');
  assert.equal((await observed(b,timeoutTarget)).own_claim,false,'même employé, autre poste');
  assert.equal((await snapshot({...a,session:b.session})).ok,false,'association poste/token croisée');
  assert.equal((await observed(a,timeoutTarget)).version,timeoutBefore.edit_version);
  const sameAccount = await readClaims(await revision(),{session:sessionB});
  assert.deepEqual(sameAccount.claims,[{reservation_id:timeoutTarget,own:false}]);
  assert.deepEqual(await act(a,'accompany',timeoutTarget),ok,'clic répété par titulaire');
  assert.equal(await expiry(timeoutTarget),deadline,'lectures et clic répété sans renouvellement');
  await reject(db,mode(false),/drain claims/,'désactivation pendant prise active');
  await reject(db,read(contract + 'ROLLBACK.sql'),/rollback blocked/,'rollback pendant prise active');
  await db.ok(`update private.rm_release05_qa_control set enabled=false`);
  const frozen = await row(timeoutTarget);
  await reject(db,staff(`select public.${legacy('placement-v3',frozen,await revision(),25)}`),guard,'autre interrupteur QA sans effet sur la garde');
  await db.ok('update private.rm_release05_qa_control set enabled=true');
  pass('course observée et reprise immédiate avec la paire #407, sans renouvellement ni désarmement');

  await calendar(db,a);
  await prepare(db,{capacity:true});
  const waiting = await row();
  assertCode(await act(wrongRank,'accompany'),'denied','autre rang');
  assertCode(await act(off,'accompany'),'denied','autre tenant');
  assert.deepEqual(await act(a,'accompany'),ok);
  assert.equal((await observed(a)).own_claim,true);
  assertCode(await act(b,'cancel-claim'),'conflict','annulation croisée');
  assertCode(await act(b,'install'),'conflict','installation croisée');
  assertCode(await reassignment(ranked,24),'denied','RM364 sur prise d’un autre');
  const guardedRevision = await revision();
  // Placement-v3 only limits the start distance to six hours. Both daytime
  // and overnight fixtures must reach the unchanged claim guard.
  await reject(db,staff(`select public.${legacy('placement-v3',waiting,guardedRevision,21)}`),guard,'placement-v3');
  // The existing disposable rm012 helper controls only the capacity clock.
  // Independently exercise its real SQL with a valid booking instant and a
  // deterministic outside-service instant. PIN claims/expiry use the real
  // clock throughout; restore rm012_now before any other scenario.
  const capQuery = staff(`select public.${legacy('capacity',waiting,guardedRevision,21)}`);
  const fixtureClock = value => new Date(value).toISOString().replace(/\.\d{3}Z$/,'Z');
  try {
    await db.clock(fixtureClock(waiting.starts_at));
    await reject(db,capQuery,guard,'capacity : calendrier éligible, garde exclusive');
    await db.clock(fixtureClock(new Date(Date.parse(waiting.starts_at)+24*60*60*1000)));
    await reject(db,capQuery,/22023[\s\S]*DETAIL:\s+OUTSIDE_SERVICE/,'capacity : hors service réel de la fixture');
  } finally {
    await db.ok("create or replace function private.rm012_now() returns timestamptz language sql volatile security invoker set search_path='' as $$select clock_timestamp()$$;");
  }
  assert.equal(await db.ok("select abs(extract(epoch from (private.rm012_now()-clock_timestamp())))<1"),'t',
    'horloge réelle restaurée avant les autres routes');
  // The historical seat-v1/v2 routes reject a previous civil date even when
  // PIN's dinner frame is still open. Capacity has its own live time gate.
  // Assert precisely the observed gate, not a generic alternative error.
  async function expectLiveDenial(route,query,allows) {
    const beforeClock = await allows();
    const result = await db.sql(query);
    const afterClock = await allows();
    const outsideService = /22023[\s\S]*DETAIL:\s+OUTSIDE_SERVICE/;
    const claimDenied = /23514[\s\S]*DETAIL:\s+CLAIMED_ELSEWHERE/;
    assert.notEqual(result.code,0,route+' ne doit jamais installer un dossier pris en charge');
    // Only if a real calendar transition was observed during the call may
    // either exact denial apply. The actual mutation guard is always tested.
    if (beforeClock===afterClock) {
      assert.match(result.stderr,beforeClock?claimDenied:outsideService,route);
    } else {
      assert.ok(claimDenied.test(result.stderr)||outsideService.test(result.stderr),route+' transition horaire '+result.stderr);
    }
    pass(route+' : '+(claimDenied.test(result.stderr)?'garde exclusive':'précondition calendrier'));
  }
  await expectLiveDenial('capacity, horloge réelle',capQuery,() => db.ok(`
    select private.rm_release05_same_service_v1(${lit(venue)},${lit(waiting.starts_at)},${lit(waiting.ends_at)},clock_timestamp())
  `).then(value=>value==='t'));
  const calendarAllows = route => db.ok(`with sampled as materialized (select clock_timestamp() as stamp)
    select (((${lit(waiting.starts_at)}::timestamptz at time zone 'Europe/Paris')::date =
      (stamp at time zone 'Europe/Paris')::date)
      and (${route==='seat-v1'?'true':`abs(extract(epoch from (${lit(waiting.starts_at)}::timestamptz-stamp)))<=21600`}))
    from sampled`).then(value=>value==='t');
  for (const route of ['seat-v2','seat-v1']) {
    await expectLiveDenial(route,staff(`select public.${legacy(route,waiting,guardedRevision,21)}`),()=>calendarAllows(route));
  }
  await reject(db,`update public.reservations set status='seated',seated_at=clock_timestamp() where id=${lit(target)}`,
    guard,'garde réelle de mutation même hors fenêtre des routes historiques');
  await reject(db,staff(`select public.${legacy('first-seat',waiting,guardedRevision,21)}`),/STALE_VERSION/,
    'first-seat n’accepte que les dossiers sans affectation, incompatibles avec une claim PIN');
  assert.deepEqual(await row(),waiting);
  assert.equal(await revision(),guardedRevision);
  // The promise trigger also checks the capacity calendar on PIN installation.
  // After the last possible meal, prove its refusal before the positive path.
  // Only for the positive capacity fixture, reuse rm012_now's existing local
  // test clock; the claim, PIN session, and three-minute expiry remain real.
  const positiveCapacityEligible = await db.ok(`select private.rm_release05_same_service_v1(
    ${lit(venue)},${lit(waiting.starts_at)},${lit(waiting.ends_at)},clock_timestamp())`) === 't';
  // The PIN denial comes with the reviewed guard, absent from this suite's own
  // catalogue: play it on a twin of this database completed up to DEV's final act.
  if (!positiveCapacityEligible) await withFinalPinCatalogue(db, async () => {
    assertCode(await act(a,'install'),'conflict','installation hors service capacité refusée');
    assert.deepEqual(await row(),waiting);
    assert.equal(await revision(),guardedRevision);
    assert.equal((await observed(a)).own_claim,true);
  });
  await verifyPinCapacityNight(db,{staff});
  try {
    if (!positiveCapacityEligible) await db.clock(fixtureClock(waiting.starts_at));
    await db.ok("alter table public.placement_events add constraint lf405_event_test check (action <> 'seat') not valid");
    await db.ok(`alter table ${pinSchema}.employee_actions add constraint lf405_action_test check (action <> 'install') not valid`);
    assertCode(await act(a,'install'),'conflict','échec aval atomique');
    assert.deepEqual(await row(),waiting);
    assert.equal(await revision(),guardedRevision);
    assert.equal((await observed(a)).own_claim,true);
    assert.equal(await db.ok(`select count(*) from ${pinSchema}.lf405_context`),'0');
    await db.ok(`alter table ${pinSchema}.employee_actions drop constraint lf405_action_test;
      alter table public.placement_events drop constraint lf405_event_test`);
    assert.deepEqual(await act(a,'install'),ok);
    assert.equal((await row()).status,'seated');
    assert.equal((await row()).arrived_at,null);
    assert.deepEqual(await act(a,'release'),ok);
    assert.equal((await row()).status,'released');
    assert.equal(await expiry(target),'');
  } finally {
    if (!positiveCapacityEligible) await db.ok("create or replace function private.rm012_now() returns timestamptz language sql volatile security invoker set search_path='' as $$select clock_timestamp()$$;");
  }
  assert.equal(await db.ok("select abs(extract(epoch from (private.rm012_now()-clock_timestamp())))<1"),'t',
    'horloge réelle restaurée avant les autres opérations PIN');
  pass('rang et tenant, quatre routes historiques refusées précisément, garde réelle et first-seat, installation PIN atomique et libération');

  await prepare(db,{destination:null});
  assertCode(await act(a,'accompany'),'denied','PIN sans table');
  const unassigned = await row();
  assert.ok((await call(`public.${legacy('first-seat',unassigned,await revision(),21)}`)).seated_at);
  await prepare(db,{twoBookings:true});
  const primary = await row(neighbour);
  const secondary = await row();
  assert.deepEqual(await act(ranked,'accompany'),ok);
  const swap = [{id:neighbour,from_table:table(24),to_table:table(21),expected_status:primary.status,expected_version:primary.edit_version},
    {id:target,from_table:table(21),to_table:table(24),expected_status:secondary.status,expected_version:secondary.edit_version}];
  await reject(db,staff(`select public.${legacy('placement-v3',primary,await revision(),21,swap)}`),guard,'permutation dossier secondaire');
  await reject(db,`update public.reservation_tables set reservation_id=${lit(target)} where reservation_id=${lit(neighbour)}`,guard,
    'déplacement OLD libre vers NEW réclamé');
  assert.deepEqual(await row(),secondary);
  assert.deepEqual(await row(neighbour),primary);
  assert.deepEqual(await act(ranked,'cancel-claim'),ok);
  assert.deepEqual(await act(ranked,'cancel-claim'),ok);
  await prepare(db);
  assert.deepEqual(await act(ranked,'accompany'),ok);
  assert.deepEqual(await reassignment(ranked,24),ok);
  assert.equal((await observed(ranked)).own_claim,true);
  assert.deepEqual(await act(ranked,'cancel-claim'),ok);
  pass('permutation secondaire refusée, contrôle OLD et NEW, RM364 titulaire et annulation idempotente');

  const putClosure = `insert into public.service_closures(restaurant_id,service_date,closed_by,close_mode,
    served_covers,served_groups,walkin_covers,hotel_covers,no_show_groups,cancelled_groups)
    select ${lit(venue)},service_day,${lit(manager)},'manual',0,0,0,0,0,0
    from ${pinSchema}.service_at(${lit(venue)},clock_timestamp())`;
  for (const [name,mutate,restore] of [
    ['session révoquée',`update ${pinSchema}.employee_sessions set revoked_at=clock_timestamp() where token_hash=${digest(ranked.session)}`,
      `update ${pinSchema}.employee_sessions set revoked_at=null where token_hash=${digest(ranked.session)}`],
    ['session périmée',`update ${pinSchema}.employee_sessions set expires_at=clock_timestamp()-interval '1 second' where token_hash=${digest(ranked.session)}`,
      `update ${pinSchema}.employee_sessions set expires_at=clock_timestamp()+interval '10 minutes' where token_hash=${digest(ranked.session)}`],
    ['poste révoqué',`update ${pinSchema}.employee_post_identities set revoked_at=clock_timestamp() where credential_hash=${digest(ranked.credential)}`,
      `update ${pinSchema}.employee_post_identities set revoked_at=null where credential_hash=${digest(ranked.credential)}`],
    ['fermeture du service',putClosure,`delete from public.service_closures where restaurant_id=${lit(venue)}`]
  ]) {
    assert.deepEqual(await act(ranked,'accompany'),ok,name);
    await db.ok(mutate);
    assert.equal(await observed(ranked),undefined,name);
    assertCode(await act(ranked,'install'),'denied',name);
    assert.ok(!(await readClaims(await revision())).claims.some(c=>c.reservation_id===target),name);
    if (name === 'fermeture du service') await reject(db,mode(false),/drain claims/,'une fermeture temporaire ne permet pas de désarmer');
    await db.ok(restore);
    assert.deepEqual(await act(ranked,'cancel-claim'),ok);
  }
  assert.deepEqual(await act(ranked,'accompany'),ok);
  const old = {...ranked};
  ranked.session = await ranked.resume();
  assert.equal((await snapshot(old)).ok,false);
  assert.equal((await observed(ranked)).own_claim,false);
  assertCode(await act(ranked,'install'),'conflict','nouvelle session sans acquisition');
  pass('révocation, expiration de session, fermeture et changement de token empêchent la reprise');

  // The actual 3-minute deadline must pass in PostgreSQL, without shortening it
  // or using a fake timestamp to test the handover.
  const remaining = () => db.ok(`select greatest(0,extract(epoch from (${lit(deadline)}::timestamptz-clock_timestamp())))::text`).then(Number);
  for (let seconds = await remaining(); seconds > 0; seconds = await remaining()) {
    await new Promise(resolve => setTimeout(resolve,Math.min(seconds*1000+120,20000)));
  }
  assert.equal((await observed(a,timeoutTarget)).own_claim,false);
  assert.equal((await observed(b,timeoutTarget)).claimed,false);
  await raceForClaim(b,a);
  assert.equal((await observed(b,timeoutTarget)).own_claim,true);
  assertCode(await act(a,'cancel-claim',timeoutTarget),'conflict','ancien titulaire après expiration');
  assert.deepEqual(await act(b,'cancel-claim',timeoutTarget),ok);
  pass('expiration réelle des trois minutes et acquisition atomique par le second poste');

  await db.ok(`update public.reservations set status='confirmed',seated_at=null,arrived_at=null where id=${lit(offTarget)}`);
  assert.deepEqual(await act(off,'accompany',offTarget),ok);
  const untouched = await expiry(offTarget);
  await db.ok(mode(false));
  assert.equal(await db.ok(`select ${pinSchema}.lf405_enabled(${lit(venue)})`),'f');
  assert.equal((await call('public.service_sync_state_v1()')).capabilities.escort_hold,undefined);
  await db.apply(marker + 'ROLLBACK.sql');
  await db.apply(contract + 'ROLLBACK.sql');
  assert.equal(await expiry(offTarget),untouched,'claim active OFF conservée');
  assert.equal(await db.ok(`select to_regclass('${pinSchema}.lf405_context') is null and to_regprocedure('public.express_claims_v2(text)') is null`),'t');
  assert.deepEqual(await catalogue(db),before);
  pass('désactivation après drainage et rollback catalogue exact avec claim active OFF intacte');
}

async function main() {
  const db = await employeeDatabase();
  try {
    await installBaseline(db);
    await waitForStablePinFrame(db);
    await seed(db);
    assert.match(await db.ok('show server_version'),/^17\./);
    await scenarios(db,await catalogue(db));
  } finally { await db.stop(); }
}

main().catch(error => { console.error(error.message.split('\n')[0]); process.exitCode = 1; });
