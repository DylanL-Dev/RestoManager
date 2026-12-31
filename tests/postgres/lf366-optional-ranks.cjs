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
const conflictMigration = 'supabase/migrations/20261228140000_lfops_deterministic_conflicts.sql';
const conflictRollback = 'supabase/rollbacks/20261228140000_lfops_deterministic_conflicts.sql';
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
  // The precise pre405 deployed snapshot (public tables, no data) allows the
  // new post405 proposal's hash fence to be tested rather than bypassed.
  await db.ok(read('tests/postgres/fixtures/lf366-snapshot-before405.sql'));
  await db.ok(read('tests/postgres/fixtures/lf366-work-scope-before405.sql'));
  assert.equal(await db.ok("select md5(pg_get_functiondef('employee_isolation_private.work_scope(bytea,bytea,timestamptz)'::regprocedure))"),'5fdfc2ede9aa7a2f19f01373b29ddc87');
  assert.equal(await db.ok("select md5(pg_get_functiondef('employee_isolation_private.snapshot_at(bytea,bytea,timestamptz)'::regprocedure))"),'88756e1b311a8ec53f186a7b232764d7');
  // The November fixture has no GoTrue tables/session claim helper. These
  // fixtures model the known columns and trusted PostgREST request boundary.
  await db.ok(`
    create table auth.sessions(id uuid primary key,user_id uuid not null references auth.users(id),not_after timestamptz);
    revoke all on auth.sessions from public,anon,authenticated,service_role;
    create function auth.jwt() returns jsonb language sql stable set search_path='' as
      $$ select nullif(current_setting('request.jwt.claims',true),'')::jsonb $$;
  `);
  const reception = read(proposals+'rm-reception-370/reception-gateway-v1.PROPOSAL.sql');
  const mapper = reception.slice(reception.indexOf('create function private.rm_reception_state_v1('),reception.indexOf('-- Consignes :'));
  assert.match(mapper,/grant execute on function private\.rm_reception_state_v1/);
  await db.ok(mapper);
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

async function seed(db) {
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
      set service_day=s.service_day,service_key=s.service_key,sections=jsonb_set(sections,'{0,tables}',(sections#>'{0,tables}')||jsonb_build_array(${lit(table(24))}::text,${lit(table(25))}::text))
      from employee_isolation_private.service_at(${lit(venue)},clock_timestamp()) s
      where r.restaurant_id=${lit(venue)};
    create or replace function private.rm012_now() returns timestamptz language sql volatile
      security invoker set search_path='' as $$select clock_timestamp()$$;
  `);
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

const optional='supabase/proposals/rm-release-05-employee-isolation/employee-optional-ranks-v1.';
async function optionalScenarios(db,{stationWalkin=false}={}){
 const api=db.database;
 const manage=(a,op,f={})=>api.manage(a,op,f.id??null,f.name??null,f.rank??null,f.address??null,f.proof??null,f.role??null);
 const profile=async(actor,name,role,rank)=>{
  const pin=token();assert.deepEqual(await manage(actor,'create-profile',{name,proof:pin,role}),ok);
  const list=await manage(actor,'list');const id=list.profiles.find(p=>p.name===name).id;
  if(rank)assert.deepEqual(await manage(actor,'assign-rank',{id,rank,address:list.service.day+':'+list.service.key}),ok);
  return {id,pin};
 };
 const post=async(actor,emp,name)=>{
  const e=await manage(actor,'enroll',{name});assert.equal(e.ok,true);
  const paired=await api.pair(nativeHash(e.pairCode));assert.equal(paired.ok,true);
  const credential=nativeHash(paired.credential);
  const opened=await api.open(credential,emp.id,emp.pin);assert.equal(opened.ok,true);
  return {credential,token:nativeHash(opened.session.token),emp,rawPost:paired.credential,rawSession:opened.session.token};
 };
 // Existing support's Edge analogue expects hashes of the raw paired proofs.
 const snapshot=p=>api.snapshot(p.credential,p.token);
 const policy=async(actor,session,op,id,settings)=>{
   return db.json(`begin;set local role rm_employee_isolation_service;
     select employee_isolation_private.lf366_manage_work_v1(${lit(actor)},${lit(session)},${lit(op)},${lit(id)},${json(settings)});commit;`);
 };
 const act=async(p,id,op)=>{
  const ver=await db.ok(`select edit_version::text from public.reservations where id=${lit(id)}`);
  return api.action(p.credential,p.token,op,id,ver);
 };
 const a=await profile(manager,'Serveur sans rang','server',null);
 const b=await profile(manager,'Serveur rang A','server','rang-a');
 const host=await profile(manager,'Accueil test','host',null);
 const other=await profile(otherManager,'Serveur autre établissement','server','rang-a');
 const pa=await post(manager,a,'Poste A'),pb=await post(manager,b,'Poste B'),ph=await post(manager,host,'Poste accueil'),po=await post(otherManager,other,'Poste autre');
 await prepare(db);await addBooking(db,neighbour,venue,22);await addBooking(db,offTarget,otherVenue,26);
 await db.ok(`update public.reservations set notes='Allergie fictive libre et détail test' where id in(${lit(target)},${lit(neighbour)})`);
 const fixed=await db.ok('select clock_timestamp()::text');
 const readFixed=p=>db.json(`select employee_isolation_private.snapshot_at(${digest(p.credential)},${digest(p.token)},${lit(fixed)})`);
 const paLegacy=await readFixed(pa),poLegacy=await readFixed(po);
 assert.equal(paLegacy.ok,true);assert.deepEqual(paLegacy.rights.scopes,[]);assert.deepEqual(paLegacy.reservations,[]);
 await db.apply(contract+'PROPOSAL.sql');await db.apply(marker+'PROPOSAL.sql');
 assert.equal(await db.ok("select md5(pg_get_functiondef('employee_isolation_private.snapshot_at(bytea,bytea,timestamptz)'::regprocedure))"),'cd671ec70f4ef47f47f0fcc13c979f72');
 const offSnapshot=await readFixed(po);
 await db.apply(optional+'PROPOSAL.sql');
 const originalConflictCatalog = await catalogue(db);
 if (!process.argv.includes('--unpatched-conflicts')) {
   await db.ok(`create function private.lfops_unreviewed_fixture() returns void language plpgsql as $$
     begin raise sqlstate '40001' using message='Conflit fictif hors inventaire'; end $$;`);
   await reject(db,read(conflictMigration),/raises 40001 hors inventaire/,'un conflit non examiné annule le lot');
   assert.deepEqual(await catalogue(db),originalConflictCatalog,'le prévol en dérive ne laisse aucune modification');
   await db.ok('drop function private.lfops_unreviewed_fixture();');
   await db.apply(conflictMigration);
   assert.deepEqual(await db.json(`select jsonb_build_array(
     private.rm_reception_state_v1('40001','',''),private.rm_reception_state_v1('PT409','',''),
     private.rm_reception_state_v1('42501','',''))`),['fully_booked','fully_booked','forbidden']);
   pass(`catalogue migré sur ${await db.ok('select count(*) from private.lfops_conflict_backup_v1')} définitions de la fixture`);
 }
 assert.deepEqual(await readFixed(po),offSnapshot,'no new mode without explicit activation');
 assert.equal((await snapshot(pa)).ok,true,'PIN no-rank remains valid');
 const denied={ok:false,code:'denied'};
 assert.deepEqual(await policy(receiver,sessionReception,'read',null,{}),denied);
 assert.deepEqual(await policy(manager,sessionOther,'set-ranks',null,{ranksEnabled:false}),denied);
 assert.deepEqual(await policy(manager,sessionA,'set-permissions',other.id,{workWithoutRank:true,allergiesAllowed:true}),denied);
 assert.deepEqual(await policy(manager,sessionA,'set-ranks',null,{ranksEnabled:false,extra:true}),denied);
 assert.deepEqual(await policy(manager,sessionA,'set-ranks',null,{ranksEnabled:false}),ok);
 assert.deepEqual(await policy(manager,sessionA,'set-permissions',other.id,{workWithoutRank:true,allergiesAllowed:true}),denied);
 await db.ok(`update auth.sessions set not_after=clock_timestamp()-interval '1 second' where id=${lit(sessionA)}`);
 assert.deepEqual(await policy(manager,sessionA,'read',null,{}),denied);
 await db.ok(`update auth.sessions set not_after=null where id=${lit(sessionA)}`);
 let s=await snapshot(pa);assert.equal(s.rights.workPolicy,1);assert.deepEqual(s.rights.scopes,[]);assert.equal(s.rights.can.install,false);assert.equal(s.reservations.length,0);
 assert.deepEqual(await policy(manager,sessionA,'set-permissions',a.id,{workWithoutRank:true,allergiesAllowed:false}),ok);
 if (stationWalkin) {
  assert.deepEqual(await policy(manager,sessionA,'set-permissions',b.id,{workWithoutRank:true,allergiesAllowed:false}),ok);
  await require('./lf366-station-walkin.cjs')(db,{pa,pb,ph,po,target,
   actors:{sessionA,sessionReception,sessionOther,otherManager},
   setRanks:async ranksEnabled=>assert.deepEqual(await policy(manager,sessionA,'set-ranks',null,{ranksEnabled}),ok),
   reinforcement:async (employee,address,enabled)=>assert.deepEqual(await policy(manager,sessionA,
    enabled?'set-reinforcement':'clear-reinforcement',employee,enabled?{rankId:'rang-b',service:address,minutes:15}:{}),ok)
  });
  return;
 }
 s=await snapshot(pa);assert.equal(s.rights.rank,null);assert.deepEqual(s.rights.scopes,['all']);assert.equal(s.rights.defaultScope,'all');
 assert.equal(s.rights.can.release,true);assert.equal(s.rights.can.reassign,true);assert.equal(s.rights.can.allergies,false);
 assert.ok(s.reservations.some(r=>r.id===target)&&s.reservations.some(r=>r.id===neighbour));
 assert.ok(s.reservations.every(r=>r.service_notes===''),'raw health free text not returned');
 assert.ok(s.tables.every(t=>t.id!==table(26)),'tenant scope');
 const h=await snapshot(ph);assert.equal(h.rights.rank,null);assert.equal(h.rights.can.allergies,false);assert.ok(h.reservations.every(r=>r.service_notes===''));
 assert.deepEqual(await policy(manager,sessionA,'set-permissions',a.id,{workWithoutRank:true,allergiesAllowed:true}),ok);
 s=await snapshot(pa);assert.ok(s.reservations.find(r=>r.id===target).service_notes.includes('Allergie fictive'));
 await db.ok(`select employee_isolation_private.lf405_set_lab(${lit(venue)},true)`);
 if (!process.argv.includes('--unpatched-conflicts')) {
   const opened = Promise.withResolvers();
   const latch = enable=>`select ${pinSchema}.lf405_set_lab(${lit(venue)},${enable})`;
   const oldSnapshot = db.sql(`begin isolation level repeatable read;
     select ${pinSchema}.lf405_enabled(${lit(venue)});
     \\echo LFOPS_ENGINE_SNAPSHOT
     select pg_sleep(3);
     select ${pinSchema}.lf405_write_enabled(${lit(venue)}); commit;`,
     output=>{if(output.includes('LFOPS_ENGINE_SNAPSHOT'))opened.resolve();});
   await Promise.race([opened.promise,oldSnapshot.then(()=>assert.fail('instantané REPEATABLE READ absent'))]);
   await db.ok(latch(false));
   const nativeConflict = await oldSnapshot;
   assert.notEqual(nativeConflict.code,0);
   assert.match(nativeConflict.stderr,/40001:.*could not serialize access due to concurrent update/);
   await db.ok(latch(true));
   pass('sérialisation PostgreSQL native préservée : 40001');
 }
 const stale = '999999999999999999';
 const conflictVersion = await db.ok(`select edit_version from public.reservations where id=${lit(target)}`);
 const readRevision = async()=> (await db.json(staff('select public.service_sync_state_v1()'))).revision;
 const beforeConflict = await readRevision();
 const seat = revision=>staff(`select public.express_seat_v2(${lit(revision)},${lit(target)},'confirmed',${lit(conflictVersion)},${seats()},'[]'::jsonb)`);
 const claims = revision=>staff(`select public.express_claims_v2(${lit(revision)})`);
 const replies = await Promise.all([db.sql(claims(stale)),db.sql(seat(stale))]);
 const codes = replies.map(result=>result.stderr.match(/ERROR:\s+([A-Z0-9]+)/)?.[1]);
 assert.deepEqual(codes,['PT409','PT409'],`SQLSTATE claims/placement observés : ${codes.join(', ')}`);
 assert.match(replies[0].stderr,/Révision des accompagnements inconnue\.[\s\S]*DETAIL:\s+NOT_SYNCED/);
 assert.match(replies[1].stderr,/Le service a changé\.[\s\S]*DETAIL:\s+STALE_VERSION/);
 await reject(db,staff(`select set_config('restomanager.rm_release05_capacity','on',true);
   select private.rm_release05_confirm_capacity_v1(${lit(venue)},${lit(target)},${seats([22])},'promised')`,
   {role:'resto_service_writer'}),/PT409:[\s\S]*DETAIL:\s+CAPACITY_STALE/,'affectation de capacité périmée');
 if (process.argv.includes('--postgrest')) {
   await require('./lfops-pt409-http.cjs')(db,{manager,sessionA,receiver,sessionReception,stale,revision:beforeConflict,
     seat:{p_reservation_id:target,p_expected_status:'confirmed',p_version:conflictVersion,p_tables:[table(21)],p_changes:[]}});
 }
 assert.equal(await readRevision(),beforeConflict);
 assert.equal(await db.ok(`select edit_version from public.reservations where id=${lit(target)}`),conflictVersion);
 assert.deepEqual((await db.json(claims(await readRevision()))).claims,[]);
 await reject(db,staff('select public.express_claims_v2(null)',{actor:receiver,session:sessionReception}),/42501/,'Réception sans exposition des claims');
 pass('PT409 RPC Lecture et écriture périmées, détails stables, aucune mutation, révision relue');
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

  assert.equal(await db.ok(`select employee_isolation_private.lf405_booking_in_service(${lit(venue)},s.service_day,s.service_key,r.starts_at) from ${pinSchema}.service_at(${lit(venue)},clock_timestamp()) s cross join public.reservations r where r.id=${lit(target)}`),'t','fixture réservation dans le service PIN réel');
  pass('fixture LF366 : calendrier nocturne réel et déterministe');
 assert.deepEqual(await act(pa,target,'accompany'),ok);
 const expires=await db.ok(`select expires_at from employee_isolation_private.employee_claims where reservation_id=${lit(target)}`);
 assert.equal(await db.ok(`select count(*) from ${pinSchema}.lf405_live_claim(${lit(target)},${lit(expires)}::timestamptz)`),'0','prise exclue à son échéance exacte');
 assert.equal(await db.ok(`select status from public.reservations where id=${lit(target)}`),'confirmed');
 // PIN's frame may remain open after the last meal. Test the real capacity
  // denial, and run the positive capacity path with only the disposable
  // rm012_now fixture clock, restoring it before continuing PIN assertions.
  const booking = await db.json(`select row_to_json(r) from (select starts_at,ends_at,edit_version,status from public.reservations where id=${lit(target)}) r`);
  const eligibleNow = await db.ok(`select private.rm_release05_same_service_v1(${lit(venue)},${lit(booking.starts_at)},${lit(booking.ends_at)},clock_timestamp())`) === 't';
  // Only a real promise carries this denial. Without one, managers may also
  // install after the planned end: see pin-capacity-guard.cjs for both cases.
  if (!eligibleNow) await withFinalPinCatalogue(db, async () => {
    await db.ok(`insert into ${capTable}(reservation_id,kind,promised_tables) values (${lit(target)},'promised',${seats()});`);
    assertCode(await act(pa,target,'install'),'conflict','installation hors service capacité refusée');
    assert.deepEqual(await db.json(`select row_to_json(r) from (select starts_at,ends_at,edit_version,status from public.reservations where id=${lit(target)}) r`),booking);
    assert.equal(await db.ok(`select count(*)::text from ${pinSchema}.lf405_live_claim(${lit(target)},clock_timestamp())`),'1');
  });
  if (!stationWalkin) await verifyPinCapacityNight(db,{staff});
  try {
    if (!eligibleNow) await db.clock(new Date(booking.starts_at).toISOString().replace(/\.\d{3}Z$/,'Z'));
    assert.deepEqual(await act(pa,target,'install'),ok);
    assert.equal(await db.ok(`select status from public.reservations where id=${lit(target)}`),'seated');
    assert.deepEqual(await act(pa,target,'release'),ok);
    assert.equal(await db.ok(`select status from public.reservations where id=${lit(target)}`),'released');
    const version = await db.ok(`select edit_version from public.reservations where id=${lit(target)}`);
    await db.ok(`insert into private.quick_release_receipts
      (reservation_id,restaurant_id,actor_id,release_version,table_context,expires_at)
      values (${lit(target)},${lit(venue)},${lit(manager)},${lit(version)},'{}',clock_timestamp()-interval '1 second');`);
    await reject(db,staff(`select public.quick_release_v1(${lit(target)},${lit(version)},${seats()},true)`),
      /PT409:.*Annulation impossible : cette libération a expiré/,'reçu de libération expiré');
    assert.equal(await db.ok(`select edit_version from public.reservations where id=${lit(target)}`),version);
    await db.ok(`delete from private.quick_release_receipts where reservation_id=${lit(target)};`);
  } finally {
    if (!eligibleNow) await db.ok("create or replace function private.rm012_now() returns timestamptz language sql volatile security invoker set search_path='' as $$select clock_timestamp()$$;");
  }
  assert.equal(await db.ok("select abs(extract(epoch from (private.rm012_now()-clock_timestamp())))<1"),'t','horloge réelle restaurée avant les autres opérations PIN');
  await db.ok(`update public.reservations set status='confirmed',seated_at=null,released_at=null,arrived_at=null where restaurant_id=${lit(venue)} and id=${lit(target)}`);
 console.log('PASS ranks OFF explicit all-service, actual claim/install/release, PIN without permission personal, allergy opt-in only, tenant isolation');
 assert.deepEqual(await policy(manager,sessionA,'set-ranks',null,{ranksEnabled:true}),ok);
 s=await snapshot(pa);assert.equal(s.rights.rank,null);assert.deepEqual(s.rights.scopes,[]);assert.equal(s.rights.can.install,false);
 assert.deepEqual(await act(pa,target,'accompany'),denied);
 let bs=await snapshot(pb);assert.equal(bs.rights.rank.id,'rang-a');assert.ok(bs.reservations.some(r=>r.id===target));assert.ok(!bs.reservations.some(r=>r.id===neighbour));
 const frame=(await manage(manager,'list')).service;const address=frame.day+':'+frame.key;
 const minutes=15;
 assert.deepEqual(await policy(manager,sessionA,'set-reinforcement',a.id,{rankId:'invented',service:address,minutes}),denied);
 assert.deepEqual(await policy(manager,sessionA,'set-reinforcement',a.id,{rankId:'rang-b',service:address,minutes}),ok);
 s=await snapshot(pa);assert.equal(s.rights.rank.id,'rang-b');assert.ok(!s.reservations.some(r=>r.id===target));assert.ok(s.reservations.some(r=>r.id===neighbour));
 const deadline=await db.ok(`select reinforcement_until::text from employee_isolation_private.lf366_work_permissions where restaurant_id=${lit(venue)} and employee_id=${lit(a.id)}`);
 const future=new Date(Date.parse(deadline)+1000).toISOString();
 const after=await db.json(`select employee_isolation_private.snapshot_at(${digest(pa.credential)},${digest(pa.token)},${lit(future)})`);
 assert.ok(after.ok===false||(after.rights.rank===null&&after.rights.scopes.length===0));
 // Reassigning an actual rank while a reinforcement exists clears it.
 assert.deepEqual(await manage(manager,'assign-rank',{id:a.id,rank:'rang-a',address}),ok);
 s=await snapshot(pa);assert.equal(s.rights.rank.id,'rang-a');assert.ok(!s.reservations.some(r=>r.id===neighbour));
 assert.ok(await db.ok(`select reinforcement_until is null from employee_isolation_private.lf366_work_permissions where restaurant_id=${lit(venue)} and employee_id=${lit(a.id)}`)==='t');
 console.log('PASS ranks ON, temporary reinforcement real rank, expiry and live rank reassignment, no global escalation');
 assert.deepEqual(await act(pa,target,'accompany'),ok);
 assertCode(await act(pb,target,'accompany'),'conflict','exclusive other post');
 assert.deepEqual(await policy(manager,sessionA,'set-reinforcement',a.id,{rankId:'rang-b',service:address,minutes:15}),ok);
 assert.deepEqual(await act(pa,target,'install'),denied);
 // A changed scope must not preserve a usable claim. The former holder is now out of scope.
 assert.equal(await db.ok(`select count(*)::text from employee_isolation_private.lf405_live_claim(${lit(target)},clock_timestamp())`),'0');
 assert.deepEqual(await act(pb,target,'accompany'),ok);
 assert.deepEqual(await act(pb,target,'cancel-claim'),ok);
 await db.ok(`select employee_isolation_private.lf405_set_lab(${lit(venue)},false)`);
 console.log('PASS LF405 existing exclusivity and mid-service scope change rechecked server-side');
 // Ensure no broad grants; rollback must refuse to discard actual settings.
 await db.apply(conflictRollback);
 assert.deepEqual(await catalogue(db),originalConflictCatalog,'catalogue exact avant le correctif');
 assert.equal(await db.ok("select has_table_privilege('authenticated','employee_isolation_private.lf366_work_policy','SELECT')"),'f');
 const refusal=await db.sql(read(optional+'ROLLBACK.sql'));assert.notEqual(refusal.code,0);
 // Disposable fictitious records only. No hosted database call.
 await db.ok(`delete from employee_isolation_private.lf366_work_permissions where restaurant_id=${lit(venue)};
 delete from employee_isolation_private.lf366_work_audit where restaurant_id=${lit(venue)};
 delete from employee_isolation_private.lf366_work_policy where restaurant_id=${lit(venue)};`);
 await db.apply(optional+'ROLLBACK.sql');
 assert.equal(await db.ok("select md5(pg_get_functiondef('employee_isolation_private.work_scope(bytea,bytea,timestamptz)'::regprocedure))"),'ee2da4cbb144045b886a44019dd98f7a');
 assert.equal(await db.ok("select md5(pg_get_functiondef('employee_isolation_private.snapshot_at(bytea,bytea,timestamptz)'::regprocedure))"),'cd671ec70f4ef47f47f0fcc13c979f72');
 console.log('PASS precise rollback catalogue after synthetic settings removed; refuses live settings');
}
async function run(stationWalkin){
 const db=await employeeDatabase();
 try{
  await installBaseline(db);
  if(stationWalkin)await require('./controlled-clock.cjs').setClock(db,require('./lf366-station-walkin.cjs').mealTime);
  await seed(db);await optionalScenarios(db,{stationWalkin});}
 finally{await db.stop();}
}
async function main(){
 const stationOnly=process.argv.includes('--station-walkin');
 await run(stationOnly);
 if(!stationOnly&&!process.argv.includes('--postgrest')&&!process.argv.includes('--unpatched-conflicts'))await run(true);
}
module.exports={installBaseline};
if(require.main===module)main().catch(e=>{
  console.error(e.message.split('\n')[0]);
  // Print only this disposable test's stack locations, never its data or credentials.
  for(const frame of String(e.stack||'').split('\n').filter(line=>/^\s+at /.test(line)&&/lf366-(optional-ranks|station-walkin|station-auth-boundary)\.cjs/.test(line))) console.error(frame.trim());
  process.exitCode=1;
});
