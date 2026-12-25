'use strict';

// Real, network-disabled PostgreSQL. Reuses the existing DEV-derived fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {employeeDatabase, token, hash, manager, receiver, venue, otherVenue,
  table, room, guest, lit, root} = require('./rm-employee-service-support.cjs');
const {uid} = require('./rm012-support.cjs');

const contract = 'supabase/proposals/rm-lf-ops-p0-accompagne/shared-claims-v2.';
const proposals = 'supabase/proposals/';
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

async function seed(db) {
  await db.ok(`
    delete from public.reservations where restaurant_id = ${lit(venue)};
    insert into auth.users(id) values (${lit(otherManager)});
    insert into public.staff_profiles(user_id,restaurant_id,display_name,role,active)
      values (${lit(otherManager)},${lit(otherVenue)},'Autre responsable fictif','fb_admin',true);
    insert into auth.sessions(id,user_id) values (${lit(sessionA)},${lit(manager)}),
      (${lit(sessionB)},${lit(manager)}),(${lit(sessionReception)},${lit(receiver)}),(${lit(sessionOther)},${lit(otherManager)});
    insert into private.rm_release05_qa_control(restaurant_id,enabled) values (${lit(venue)},true);
    update public.restaurant_hours set lunch_start='05:00',lunch_end='16:59',dinner_start='18:00',dinner_end='23:59',
      weekly_schedule=(select jsonb_object_agg(d,jsonb_build_object(
        'lunch',jsonb_build_object('enabled',not overnight,'start','05:00','end','16:59'),
        'dinner',jsonb_build_object('enabled',true,'start',case when overnight then '00:00' else '17:00' end,'end','23:59')))
        from unnest(array['monday','tuesday','wednesday','thursday','friday','saturday','sunday']) d
        cross join (select (clock_timestamp() at time zone 'Europe/Paris')::time < time '05:00' overnight) clock)
      where restaurant_id=${lit(venue)};
    insert into public.restaurant_tables(id,restaurant_id,room_id,label,seats)
      values (${lit(table(24))},${lit(venue)},${lit(room(8))},'Table 24',4),
        (${lit(table(25))},${lit(venue)},${lit(room(8))},'Table 25',4);
    update public.live_floor_service_ranks
      set sections=jsonb_set(sections,'{0,tables}',(sections#>'{0,tables}')||jsonb_build_array(${lit(table(24))}::text,${lit(table(25))}::text))
      where restaurant_id=${lit(venue)};
    create or replace function private.rm012_now() returns timestamptz language sql volatile
      security invoker set search_path='' as $$select clock_timestamp()$$;
  `);
  await db.enable();
}

async function prepare(db, {destination = 21, capacity = false, twoBookings = false} = {}) {
  await db.ok(`
    delete from public.reservations where id in (${lit(target)},${lit(neighbour)});
    insert into public.reservations(id,restaurant_id,guest_name,party_size,starts_at,ends_at,status)
      select dossiers.id,${lit(venue)},'Réservation fictive',2,stamp,stamp+interval '90 minutes','confirmed'
      from employee_isolation_private.service_at(${lit(venue)},clock_timestamp()) s
      cross join lateral (select greatest(s.starts_at,date_trunc('day',clock_timestamp(),'Europe/Paris'),
        date_trunc('minute',clock_timestamp())-interval '10 minutes') stamp) clock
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
  const names = [actSignature, snapshotSignature, reassignSignature, ...Object.keys(roomRoutes),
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

async function scenarios(db) {
  const api = db.database;
  const call = (expression, options) => db.json(staff(`select to_jsonb(${expression})`, options));
  const revision = tenant => db.ok(`select coalesce((select revision::text from public.restaurant_service_changes
    where restaurant_id=${lit(tenant || venue)}),'0')`);
  const row = (id = target) => db.json(`select to_jsonb(r) from public.reservations r where id=${lit(id)}`);
  const readClaims = (rev, proofs = {}, options) => call(`public.express_claims_v2(${lit(rev)},${json(proofs)})`, options);
  const claimSql = (r, rev, action = 'accompany', proof = null) =>
    `public.express_claim_v2(${lit(rev)},${lit(r.id)},${lit(r.edit_version)},${lit(action)},${lit(proof)})`;
  const claim = async (action, proof, options) => call(claimSql(await row(), await revision(), action, proof), options);
  const auditCount = () => db.ok(`select count(*) from ${pinSchema}.employee_actions where reservation_id=${lit(target)}`);
  const contextCount = () => db.ok(`select count(*) from ${pinSchema}.lf405_context`);
  const guard = /DETAIL:\s+CLAIMED_ELSEWHERE/;
  const free = async () => (await readClaims(await revision())).claims;
  const open = async (name, rank) => {
    const pin = token();
    const manage = (action, id, label, section, address, proof) => api.manage(manager,action,id,label,section,address,proof);
    assert.ok((await manage('create-profile',null,name,null,null,pin)).ok, 'création du profil PIN fictif');
    const list = await manage('list');
    const profile = list.profiles.find(item => item.name === name).id;
    const address = list.service.day + ':' + list.service.key;
    assert.ok((await manage('assign-rank',profile,null,rank,address,null)).ok, 'attribution du rang');
    const enrolled = await manage('enroll',null,name);
    const paired = await api.pair(hash(enrolled.pairCode));
    const post = hash(paired.credential);
    const login = async () => {
      const result = await api.open(post,profile,pin);
      assert.ok(result.ok, 'ouverture de la session PIN fictive');
      return hash(result.session.token);
    };
    return {post, session: await login(), profile, address, login};
  };
  const pin = await open('Serveur fictif A','rang-a');
  const otherPin = await open('Serveur fictif B','rang-b');
  const action = async (actionName, employee = pin) => api.action(employee.post,employee.session,actionName,target,(await row()).edit_version);
  const pinRow = async (employee = pin) => (await api.snapshot(employee.post,employee.session)).reservations?.find(r => r.id === target);

  await prepare(db);
  const original = await row();
  const clearRev = await revision();
  assert.deepEqual(await free(),[]);
  await reject(db,staff(`select public.express_claims_v2(null,'{}')`),/NOT_SYNCED/,'révision inconnue');
  await reject(db,staff(`select public.express_claims_v2(${lit(clearRev)},'[]')`),/NOT_SYNCED/,'projection malformée');
  await reject(db,staff(`select ${claimSql(original, clearRev)}`,{session: null}),/42501/,'JWT sans session');
  await reject(db,staff(`select ${claimSql(original, clearRev)}`,{session: 'inconnue'}),/42501/,'session Auth malformée');
  await reject(db,staff(`select ${claimSql(original, clearRev)}`,{session: uid(99)}),/42501/,'session Auth inconnue');
  await reject(db,staff(`select ${claimSql(original, clearRev)}`,{session: sessionOther}),/42501/,'session Auth d’un autre acteur');
  await reject(db,staff(`select ${claimSql(original, clearRev)}`,{actor: receiver, session: sessionReception}),/42501/,'Réception sans droit Responsable');
  const otherRevision = await revision(otherVenue);
  const otherManagerContext = {actor: otherManager, session: sessionOther};
  await reject(db,staff(`select ${claimSql(original, otherRevision)}`,otherManagerContext),/42501/,'dossier d’un autre tenant');
  assert.deepEqual((await readClaims(otherRevision, {}, otherManagerContext)).claims,[]);
  assert.deepEqual(await row(),original);
  assert.equal(await revision(),clearRev);
  pass('révision inconnue, Auth invalide, Réception et autre tenant sans effet');

  const accessCheck = await db.json(`select coalesce(jsonb_agg(role),'[]') from unnest(array['anon','authenticated','service_role',
    'resto_service_writer','rm_employee_gateway_login','rm_employee_isolation_service']) role
    where has_schema_privilege(role,'employee_isolation_private','CREATE')
      or has_table_privilege(role,'${pinSchema}.lf405_context','SELECT,INSERT,UPDATE,DELETE')
      or has_table_privilege(role,'${pinSchema}.employee_claims','INSERT,UPDATE,DELETE')
      or has_function_privilege(role,'${pinSchema}.lf405_open_context(uuid,uuid,text,${pinSchema}.employee_claims)','EXECUTE')`);
  assert.deepEqual(accessCheck,[]);
  assert.equal(await db.ok("select has_schema_privilege('resto_service_writer','private','CREATE')"),'f');
  assert.equal(await db.ok("select has_schema_privilege('resto_service_writer','public','CREATE')"),'f');
  await reject(db,staff("select public.express_claims_v2('0','{}')",{role:'anon'}),/42501/,'RPC anonyme');
  pass('ACL de la preuve et du contexte fermées aux roles historiques');

  // Two independent psql backends, same account and same Auth session. The
  // first keeps the restaurant lock until the second request has been started.
  let notify;
  const firstHeld = new Promise(resolve => { notify = resolve; });
  const acquire = claimSql(original, clearRev);
  const winner = db.sql(staff(`select ${acquire};\n\\echo LF405_LOCK_HELD\nselect pg_sleep(3)`), output => {
    if (output.includes('LF405_LOCK_HELD')) notify();
  });
  await Promise.race([firstHeld, winner.then(() => assert.fail('Le premier poste n’a pas tenu le verrou'))]);
  const contender = db.sql(staff(`set local application_name='lf405-contender';select ${acquire}`));
  let observedWait = false;
  for (let probe = 0; probe < 8 && !observedWait; probe++) {
    observedWait = await db.ok(`select exists(select from pg_locks l join pg_stat_activity a using(pid)
      where a.application_name='lf405-contender' and l.locktype='advisory' and not l.granted)`) === 't';
  }
  const contenderResult = await contender;
  const winnerResult = await winner;
  assert.ok(observedWait,'verrou restaurant observé sur le second backend');
  assert.ok(contenderResult.code !== 0 && /STALE_VERSION/.test(contenderResult.stderr),'poste concurrent même compte et session');
  assert.equal(winnerResult.code,0,'le poste titulaire termine');
  const receipt = winnerResult.stdout.split('\n').filter(line => line.startsWith('{')).map(JSON.parse).find(x => x.status === 'claimed');
  assert.ok(receipt && /^[0-9a-f]{64}$/.test(receipt.proof),'preuve opaque renvoyée une fois');
  const currentRev = await revision();
  assert.notEqual(currentRev,clearRev);
  assert.deepEqual(await row(),original);
  assert.equal(await auditCount(),'0');
  await reject(db,staff(`select ${claimSql(original, currentRev)}`),guard,'autre poste ne récupère pas la preuve');
  assert.deepEqual((await readClaims(currentRev)).claims,[{reservation_id:target,own:false}]);
  const readOwn = await readClaims(currentRev,{[target]:receipt.proof});
  assert.deepEqual(readOwn.claims,[{reservation_id:target,own:true}]);
  assert.equal(Date.parse(readOwn.valid_until)-Date.parse(readOwn.observed_at),5000);
  assert.deepEqual((await readClaims(currentRev,{[target]:receipt.proof},{session:sessionB})).claims,[{reservation_id:target,own:false}]);
  const pinView = await api.snapshot(pin.post,pin.session);
  assert.deepEqual(pinView.room_fixture.rooms.map(item => item.room_id),[room(8)]);
  const observed = pinView.reservations.find(item => item.id === target);
  assert.equal(observed.claimed,true);
  assert.equal(observed.own_claim,false);
  assert.deepEqual(await action('accompany'),{ok:false,code:'conflict'});
  assert.deepEqual(await action('cancel-claim'),{ok:false,code:'conflict'});
  assert.deepEqual(await action('install'),{ok:false,code:'conflict'});
  await reject(db,staff(`select ${claimSql(original, currentRev,'cancel-claim')}`),guard,'annulation sans preuve');
  await reject(db,staff(`select ${claimSql(original, currentRev,'cancel-claim',receipt.proof)}`,{session:sessionB}),guard,'annulation autre session');
  await reject(db,staff(`select public.express_claims_v2(${lit(clearRev)},'{}')`),/NOT_SYNCED/,'avant le changement de révision');
  const renewed = await claim('accompany',receipt.proof);
  assert.equal(renewed.status,'claimed');
  assert.equal('proof' in renewed,false);
  await claim('cancel-claim',receipt.proof);
  const cancelledRev = await revision();
  await claim('cancel-claim',receipt.proof);
  assert.equal(await revision(),cancelledRev);
  assert.deepEqual(await free(),[]);
  assert.deepEqual(await row(),original);
  pass('deux backends même compte et même session, preuve non récupérable, projection et annulation synchronisées');

  const legacy = (route,r,rev,destination,changes = []) => {
    const revSql = lit(rev), idSql = lit(r.id), versionSql = lit(r.edit_version), statusSql = lit(r.status);
    const choice = seats([destination]), dest = lit(table(destination)), moves = json(changes);
    switch (route) {
      case 'placement-v3': return `express_placement_v3(${revSql},'seat',${idSql},${choice},${moves},false,null,null)`;
      case 'capacity': return `rm_release05_install_v1(${revSql},${idSql},${versionSql},${choice})`;
      case 'first-seat': return `express_first_seat_v1(${revSql},${idSql},${statusSql},${versionSql},${dest})`;
      case 'seat-v2': return `express_seat_v2(${revSql},${idSql},${statusSql},${versionSql},${choice},${moves})`;
      case 'seat-v1': return `express_seat_v1(${revSql},${idSql},${statusSql},${dest},${moves})`;
      default: assert.fail('route inattendue');
    }
  };
  const install = (route,r,rev,proof,destination = 21,changes = []) =>
    `public.express_claim_install_v1(${lit(rev)},${lit(r.id)},${lit(r.edit_version)},${lit(r.status)},
      ${lit(proof)},${lit(route)},${seats([destination])},${json(changes)},false)`;

  for (const route of ['placement-v3','capacity','first-seat','seat-v2','seat-v1']) {
    await prepare(db,{destination:route === 'first-seat' ? null : 21,capacity:route === 'capacity'});
    const r = await row();
    const claimed = await claim('accompany');
    const rev = claimed.revision;
    const old = `select public.${legacy(route,r,rev,21)}`;
    await reject(db,staff(old),guard,route + ' historique sans preuve');
    await reject(db,staff(`select ${install(route,r,rev,claimed.proof)}`,{session:sessionB}),guard,route + ' autre session');
    assert.deepEqual(await row(),r);
    assert.equal(await revision(),rev);
    assert.equal(await contextCount(),'0');
    const receipt = await call(install(route,r,rev,claimed.proof));
    assert.ok(receipt.seated_at,route + ' retour installation');
    const seated = await row();
    assert.equal(seated.status,'seated');
    assert.equal(seated.arrived_at,null);
    assert.deepEqual(await free(),[]);
    assert.equal(await contextCount(),'0');
    assert.ok(await call(`public.quick_release_v1(${lit(target)},${lit(seated.edit_version)},${seats()},false)`));
    assert.equal((await row()).status,'released');
    pass(route + ' historique bloquée, installation prouvée et libération historique autorisée');
  }

  await prepare(db,{destination:null});
  const roomTarget = await row();
  await db.ok(`insert into private.rm384_room_states(restaurant_id,service_day,service_key,room_id,state)
    select ${lit(venue)},service_day,service_key,${lit(room(8))},'reserve'
    from private.rm384_arrival_window_v1(${lit(venue)},${lit(roomTarget.starts_at)})`);
  const roomClaim = await claim('accompany');
  await reject(db,staff(`select ${install('first-seat',roomTarget,roomClaim.revision,roomClaim.proof)}`),/ROOM_UNAVAILABLE/,
    'salle en réserve malgré une preuve valide');
  assert.equal(await contextCount(),'0');
  assert.deepEqual(await row(),roomTarget);
  assert.equal(await revision(),roomClaim.revision);
  await claim('cancel-claim',roomClaim.proof);
  await db.ok(`delete from private.rm384_room_states where restaurant_id=${lit(venue)}`);
  pass('la preuve ne lève pas la protection #395 des salles en réserve');

  await prepare(db,{twoBookings:true});
  const passenger = await row(neighbour);
  const assigned = await row();
  const plan = [
    {id:neighbour,from_table:table(24),to_table:table(21),expected_status:passenger.status,expected_version:passenger.edit_version},
    {id:target,from_table:table(21),to_table:table(24),expected_status:assigned.status,expected_version:assigned.edit_version}
  ];
  const placed = await claim('accompany');
  const pairClaim = await call(claimSql(passenger,placed.revision));
  await reject(db,staff(`select ${install('placement-v3',passenger,pairClaim.revision,pairClaim.proof,21,plan)}`),guard,
    'la preuve du dossier cible ne couvre pas un autre dossier de la permutation');
  assert.deepEqual(await row(),assigned);
  assert.deepEqual(await row(neighbour),passenger);
  assert.equal(await revision(),pairClaim.revision);
  await call(claimSql(passenger,pairClaim.revision,'cancel-claim',pairClaim.proof));
  await claim('cancel-claim',placed.proof);
  assert.equal(await contextCount(),'0');
  pass('la permutation est atomique et sa preuve ne porte que sur la réservation cible');

  await prepare(db);
  const pinBefore = await row();
  const auditBefore = Number(await auditCount());
  assert.deepEqual(await action('accompany',otherPin),{ok:false,code:'denied'});
  assert.deepEqual(await action('accompany'),{ok:true});
  assert.deepEqual(await row(),pinBefore);
  assert.equal((await pinRow()).own_claim,true);
  assert.deepEqual((await readClaims(await revision())).claims,[{reservation_id:target,own:false}]);
  assert.deepEqual(await action('cancel-claim',otherPin),{ok:false,code:'denied'});
  assert.deepEqual(await action('cancel-claim'),{ok:true});
  assert.deepEqual(await action('cancel-claim'),{ok:true});
  assert.equal(Number(await auditCount()),auditBefore+1);
  assert.deepEqual(await row(),pinBefore);
  assert.deepEqual(await action('install'),{ok:false,code:'conflict'});
  assert.deepEqual(await action('accompany'),{ok:true});
  await db.ok(`update ${pinSchema}.employee_rank_assignments set rank_id='rang-a' where employee_id=${lit(otherPin.profile)}`);
  assert.deepEqual(await action('accompany',otherPin),{ok:false,code:'conflict'});
  assert.deepEqual(await action('cancel-claim',otherPin),{ok:false,code:'conflict'});
  assert.deepEqual(await action('install',otherPin),{ok:false,code:'conflict'});
  await db.ok(`update ${pinSchema}.employee_rank_assignments set rank_id='rang-b' where employee_id=${lit(otherPin.profile)}`);
  const otherRankMove = [{id:target,from_table:table(21),to_table:table(22),
    expected_status:pinBefore.status,expected_version:pinBefore.edit_version}];
  await reject(db,staff(`select public.express_placement_v3(${lit(await revision())},'reassign',
    ${lit(target)},${seats([22])},${json(otherRankMove)},true,null,null)`),guard,
    'ancien déplacement tenté avant une installation PIN');
  assert.deepEqual((await pinRow()).table_ids,[table(21)]);
  assert.deepEqual(await api.reassignment(pin.post,pin.session,target,pinBefore.edit_version,table(22)),{ok:false,code:'denied'});
  assert.ok((await api.reassignment(pin.post,pin.session,target,pinBefore.edit_version,table(24))).ok);
  const moved = await pinRow();
  assert.deepEqual(moved.table_ids,[table(24)]);
  assert.equal(moved.status,'confirmed');
  assert.equal(moved.own_claim,true);
  assert.equal(await contextCount(),'0');
  assert.deepEqual(await action('install'),{ok:true});
  assert.equal((await row()).status,'seated');
  assert.equal((await row()).arrived_at,null);
  assert.deepEqual(await action('release'),{ok:true});
  assert.equal((await row()).status,'released');
  assert.deepEqual(await free(),[]);
  assert.equal(await contextCount(),'0');
  pass('PIN rang et annulation idempotente, RM364, installation et libération sans événement Arrivé');

  for (const [label, change, undo] of [
    ['poste révoqué',`update ${pinSchema}.employee_post_identities set revoked_at=clock_timestamp() where credential_hash=decode(${lit(pin.post)},'hex')`,
      `update ${pinSchema}.employee_post_identities set revoked_at=null where credential_hash=decode(${lit(pin.post)},'hex')`],
    ['poste désapparié',`update ${pinSchema}.employee_post_identities set pair_hash=decode(repeat('a',64),'hex'),pair_expires_at=clock_timestamp()+interval '1 minute' where credential_hash=decode(${lit(pin.post)},'hex')`,
      `update ${pinSchema}.employee_post_identities set pair_hash=null,pair_expires_at=null where credential_hash=decode(${lit(pin.post)},'hex')`],
    ['session PIN révoquée',`update ${pinSchema}.employee_sessions set revoked_at=clock_timestamp() where token_hash=decode(${lit(pin.session)},'hex')`,
      `update ${pinSchema}.employee_sessions set revoked_at=null where token_hash=decode(${lit(pin.session)},'hex')`],
    ['session PIN expirée',`update ${pinSchema}.employee_sessions set expires_at=clock_timestamp()-interval '1 second' where token_hash=decode(${lit(pin.session)},'hex')`,
      `update ${pinSchema}.employee_sessions set expires_at=clock_timestamp()+interval '8 minutes' where token_hash=decode(${lit(pin.session)},'hex')`],
    ['rang réattribué',`update ${pinSchema}.employee_rank_assignments set rank_id='rang-b' where employee_id=${lit(pin.profile)}`,
      `update ${pinSchema}.employee_rank_assignments set rank_id='rang-a' where employee_id=${lit(pin.profile)}`],
    ['service fermé',`update public.restaurant_hours set weekly_schedule=(select jsonb_object_agg(d,
      jsonb_set(jsonb_set(day,'{lunch,enabled}','false'),'{dinner,enabled}','false'))
      from jsonb_each(weekly_schedule) schedule(d,day)) where restaurant_id=${lit(venue)}`,
      `update public.restaurant_hours set weekly_schedule=(select hours from lf405_hours_fixture) where restaurant_id=${lit(venue)}`],
    ['claim PIN expirée',`update ${pinSchema}.employee_claims set expires_at=clock_timestamp()-interval '1 second' where reservation_id=${lit(target)}`,null]
  ]) {
    await prepare(db);
    assert.deepEqual(await action('accompany'),{ok:true},label);
    await db.ok(change);
    assert.deepEqual(await free(),[],label);
    const installPin = await action('install');
    assert.equal(installPin.ok,false,label);
    const restored = await row();
    assert.equal(restored.status,'confirmed');
    assert.equal(restored.arrived_at,null);
    if (undo) await db.ok(undo);
    if (undo) await action('cancel-claim');
    else await call(`public.${legacy('placement-v3',restored,await revision(),21)}`);
    pass(label + ' rend la claim non vivante et invalide l’installation PIN');
  }

  await prepare(db);
  const expiredClaim = await claim('accompany');
  await db.ok(`update auth.sessions set not_after=clock_timestamp()-interval '1 second' where id=${lit(sessionA)}`);
  assert.deepEqual((await readClaims(await revision(),{},{session:sessionB})).claims,[]);
  await reject(db,staff(`select ${install('placement-v3',await row(),await revision(),expiredClaim.proof)}`),/42501/,'session Auth expirée');
  await db.ok(`update auth.sessions set not_after=null where id=${lit(sessionA)}`);
  await claim('cancel-claim',expiredClaim.proof);
  const revokedClaim = await claim('accompany');
  await db.ok(`delete from auth.sessions where id=${lit(sessionA)}`);
  assert.deepEqual((await readClaims(await revision(),{},{session:sessionB})).claims,[]);
  await reject(db,staff(`select ${install('placement-v3',await row(),await revision(),revokedClaim.proof)}`),/42501/,'session Auth révoquée');
  await db.ok(`insert into auth.sessions(id,user_id) values (${lit(sessionA)},${lit(manager)})`);
  await claim('cancel-claim',revokedClaim.proof);
  const disabledClaim = await claim('accompany');
  await db.ok(`update public.staff_profiles set active=false where user_id=${lit(manager)}`);
  await reject(db,staff(`select ${install('placement-v3',await row(),await revision(),disabledClaim.proof)}`),/42501/,'profil Responsable inactif');
  await db.ok(`update public.staff_profiles set active=true where user_id=${lit(manager)}`);
  await claim('cancel-claim',disabledClaim.proof);
  pass('session Auth expirée ou retirée et profil Responsable inactif invalident la preuve');

  await prepare(db);
  const active = await claim('accompany');
  const saved = await row();
  const revBefore = await revision();
  await reject(db,read(contract + 'ROLLBACK.sql'),/rollback blocked/,'repli avec une claim Responsable vivante');
  assert.deepEqual((await readClaims(revBefore,{[target]:active.proof})).claims,[{reservation_id:target,own:true}]);
  await db.ok("alter table public.placement_events add constraint lf405_event_test check (action <> 'seat') not valid");
  await reject(db,staff(`select ${install('placement-v3',saved,revBefore,active.proof)}`),/lf405_event_test/,'échec atomique en fin d’installation');
  assert.deepEqual(await row(),saved);
  assert.equal(await revision(),revBefore);
  assert.equal(await contextCount(),'0');
  await reject(db,staff(`select public.${legacy('placement-v3',saved,revBefore,21)}`),guard,'pas de contexte après une écriture avortée');
  await db.ok('alter table public.placement_events drop constraint lf405_event_test');
  await claim('cancel-claim',active.proof);
  assert.deepEqual(await action('accompany'),{ok:true});
  await reject(db,read(contract + 'ROLLBACK.sql'),/rollback blocked/,'repli avec une claim PIN vivante');
  await db.ok(`update ${pinSchema}.employee_claims set expires_at=clock_timestamp()-interval '1 second'`);
  const pinClaimBefore = await db.ok(`select md5(row(reservation_id,token_hash,expires_at)::text) from ${pinSchema}.employee_claims`);
  await db.apply(contract + 'ROLLBACK.sql');
  const pinClaimAfter = await db.ok(`select md5(row(reservation_id,token_hash,expires_at)::text) from ${pinSchema}.employee_claims`);
  assert.equal(pinClaimAfter,pinClaimBefore);
  assert.equal(await db.ok(`select to_regclass('${pinSchema}.lf405_context') is null and to_regprocedure('public.express_claims_v2(text,jsonb)') is null`),'t');
  pass('échec de journal atomique, contexte supprimé, rollback protégé et claim PIN conservée');
}

async function main() {
  const db = await employeeDatabase();
  try {
    await installBaseline(db);
    await seed(db);
    await db.ok(`create table lf405_hours_fixture as select weekly_schedule as hours from public.restaurant_hours where restaurant_id=${lit(venue)}`);
    const before = await catalogue(db);
    await db.apply(contract + 'PROPOSAL.sql');
    assert.match(await db.ok('show server_version'),/^17\./);
    const during = await catalogue(db);
    assert.deepEqual(during.relations,before.relations);
    assert.equal(during.action_check,before.action_check);
    for (const [signature, properties] of Object.entries(during.functions)) {
      if ([actSignature,snapshotSignature,reassignSignature].includes(signature)) {
        assert.deepEqual(properties.slice(0,-1),before.functions[signature].slice(0,-1));
      } else assert.deepEqual(properties,before.functions[signature]);
    }
    assert.equal(await db.ok(staff("select (public.service_sync_state_v1()->'capabilities'->'express_escort_hold') is null")).then(s=>s.split('\n').at(-1)),'t');
    pass('PostgreSQL 17, définitions #395 vérifiées, ACL et moteur historiques préservés, capacité inactive');
    await scenarios(db);
    assert.deepEqual(await catalogue(db),before);
    pass('les définitions, OID, propriétaires, ACL, RLS et contrainte du journal sont identiques après repli');
  } finally {
    await db.stop();
  }
}

main().catch(error => { console.error(error.message.split('\n')[0]); process.exitCode = 1; });
