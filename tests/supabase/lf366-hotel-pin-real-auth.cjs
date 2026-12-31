'use strict';

// Manual QA for #447. Only local Docker, ephemeral accounts and loopback Auth.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHmac, randomBytes } = require('node:crypto');
const { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');

const postgresImage = 'postgres:17-bookworm@sha256:665dc7b37ac52a17e298511414c21d23ffa4e6a6ef6225b3e5d59c7afb35e994';
const authImage = 'docker.io/supabase/gotrue:v2.197.0@sha256:1736a63078f5922b198c4cbe50f80ab9a2d3b54fe8b7b6cfb2e9dc5dbbc12c6b';
const root = resolve(__dirname, '../..');
const proposal = join(root, 'supabase/proposals/lf366-hotel-reception-pin');
const name = 'lf366-auth-' + randomBytes(6).toString('hex');
const network = name + '-net';
const db = name + '-db';
const auth = name + '-auth';
const password = randomBytes(24).toString('hex');
const secret = randomBytes(40).toString('hex');
const managerOrigin = 'https://dev.livefloor.fr';
const stationOrigin = 'https://hotel-pin-fixture.example.invalid';
const restaurantOrigin = 'https://livefloor-employee-dev.onrender.com';
const edgeProject = 'https://lykoybacslvmhtzftqsf.supabase.co';
const gatewayRole = 'rm_hotel_reception_gateway';
const tenants = ['10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002'];
let stage = 'preflight';
let files;
const created = [];

function docker(args, input) {
  const env = { ...process.env };
  for (const key of ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH']) delete env[key];
  return spawnSync('docker', ['--host=unix:///var/run/docker.sock', ...args], {
    input, env, encoding: 'utf8', timeout: 40000, maxBuffer: 4 * 1024 * 1024,
  });
}
function checked(args, input) {
  const out = docker(args, input);
  assert(out.status === 0, 'Docker ' + args[0] + ': ' + (out.error?.code ?? out.status));
  return out.stdout.trim();
}
function sql(statement) {
  const out = docker(['exec', '-i', db, 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1',
    '-v', 'VERBOSITY=verbose', '-U', 'postgres', '-d', 'postgres'], statement);
  if (out.status !== 0) {
    const code = out.stderr?.match(/^ERROR:\s+([A-Z0-9]{5}):/m)?.[1];
    throw Error('PostgreSQL ' + (code ?? 'process failure'));
  }
  return out.stdout.trim();
}
function container(id, image, config, options = []) {
  const file = join(files, id + '.env');
  writeFileSync(file, Object.entries(config).map(([key, value]) => key + '=' + value).join('\n'), { mode: 0o600 });
  checked(['run', '--pull=never', '-d', '--name', id, '--label', 'restomanager.qa=lf366-hotel-auth',
    '--network', network, '--env-file', file, ...options, image]);
  created.push(['rm', '-f', '-v', id]);
}
async function ready(unit, check) {
  for (let n = 0; n < 180; n++) {
    if (await check().catch(() => false)) return;
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  throw Error(unit + ' timeout');
}
function localKey(role) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = encode({ alg: 'HS256', typ: 'JWT' }) + '.' + encode({
    iss: 'supabase-demo', role, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600,
  });
  return unsigned + '.' + createHmac('sha256', secret).update(unsigned).digest('base64url');
}
const literal = value => value == null ? 'null' : "'" + value.replaceAll("'", "''") + "'";
const hex = value => 'decode(' + literal(value) + ",'hex')";
function call(name, args) {
  return JSON.parse(sql('begin;set local role ' + gatewayRole + ';select hotel_reception_private.' +
    name + '(' + args.join(',') + ');commit;').split('\n').at(-1));
}

async function main() {
  assert(Number(process.versions.node.split('.')[0]) >= 22, 'Node 22+ required');
  assert.notEqual(process.env.NODE_USE_ENV_PROXY, '1', 'disable Node environment proxy');
  checked(['image', 'inspect', '--format', '{{.Id}}', postgresImage, authImage]);
  files = mkdtempSync(join(tmpdir(), name + '-'));
  checked(['network', 'create', '-o', 'com.docker.network.bridge.host_binding_ipv4=127.0.0.1', network]);
  created.push(['network', 'rm', network]);

  stage = 'real GoTrue and PostgreSQL bootstrap';
  container(db, postgresImage, { POSTGRES_PASSWORD: password }, ['--tmpfs', '/var/lib/postgresql/data:rw']);
  await ready('PostgreSQL', async () => {
    const result = docker(['logs', db]);
    return (result.stdout + result.stderr).includes('PostgreSQL init process complete; ready for start up.') &&
      docker(['exec', db, 'pg_isready', '-U', 'postgres']).status === 0;
  });
  sql("create role anon nologin;create role authenticated nologin;create role service_role nologin bypassrls;" +
    "create role supabase_auth_admin login noinherit createrole password '" + password + "';" +
    "alter role supabase_auth_admin set search_path=auth,public,extensions;" +
    "create schema auth authorization supabase_auth_admin;create schema extensions;" +
    "create extension pgcrypto with schema extensions;grant all on schema public to supabase_auth_admin;");
  container(auth, authImage, {
    GOTRUE_API_HOST: '0.0.0.0', GOTRUE_API_PORT: 9999, API_EXTERNAL_URL: 'http://127.0.0.1',
    GOTRUE_SITE_URL: 'http://127.0.0.1', GOTRUE_DB_DRIVER: 'postgres',
    GOTRUE_DB_DATABASE_URL: 'postgres://supabase_auth_admin:' + password + '@' + db + ':5432/postgres',
    GOTRUE_JWT_SECRET: secret, GOTRUE_JWT_ADMIN_ROLES: 'service_role', GOTRUE_JWT_AUD: 'authenticated',
    GOTRUE_JWT_DEFAULT_GROUP_NAME: 'authenticated', GOTRUE_JWT_EXP: 3600,
    GOTRUE_EXTERNAL_EMAIL_ENABLED: true, GOTRUE_MAILER_AUTOCONFIRM: true,
    GOTRUE_DISABLE_SIGNUP: true, GOTRUE_SMTP_HOST: '127.0.0.1', GOTRUE_SMTP_PORT: 1025,
  }, ['-p', '127.0.0.1::9999']);
  const binding = checked(['port', auth, '9999/tcp']);
  assert(/^127\.0\.0\.1:[1-9]\d{0,4}$/.test(binding), 'GoTrue binding must be loopback');
  const local = 'http://' + binding;
  const loopback = (endpoint, options) => fetch(local + endpoint, {
    signal: AbortSignal.timeout(5000), ...options, redirect: 'error',
  });
  await ready('GoTrue', async () => (await loopback('/health')).ok);

  sql("create or replace function auth.uid() returns uuid language sql stable as $$select coalesce(" +
    "nullif(current_setting('request.jwt.claim.sub',true),''),(nullif(current_setting('request.jwt.claims',true),'')::jsonb ->> 'sub'))::uuid$$;" +
    "grant execute on function auth.uid() to public;");
  const fixture = readFileSync(join(root, 'tests/postgres/fixture.sql'), 'utf8')
    .replace('create role anon nologin;create role authenticated nologin;create role resto_service_writer nologin nobypassrls;', 'create role resto_service_writer nologin nobypassrls;')
    .replace('create schema auth;create schema private;', 'create schema private;')
    .replace('create table auth.users(id uuid primary key);', '')
    .replace(/create function auth\.uid\(\) returns uuid language sql stable as \$\$[\s\S]*?\$\$;/, '');
  sql(fixture);
  sql('insert into public.restaurants(id,name) values (' + literal(tenants[0]) + ",'Fictif A'),(" + literal(tenants[1]) + ",'Fictif B');");
  sql(readFileSync(join(proposal, 'hotel-reception-pin-v1.PROPOSAL.sql'), 'utf8'));

  stage = 'GoTrue sign-in for fictional users';
  const adminKey = localKey('service_role');
  const publishableKey = localKey('anon');
  async function account(label, role, tenant) {
    const email = label + '@hotel-pin.example.invalid';
    const userPassword = randomBytes(24).toString('hex');
    const createdUser = await loopback('/admin/users', {
      method: 'POST', headers: { Authorization: 'Bearer ' + adminKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: userPassword, email_confirm: true }),
    });
    assert([200, 201].includes(createdUser.status), 'GoTrue local user creation');
    const { id } = await createdUser.json();
    assert.match(id, /^[a-f0-9-]{36}$/);
    sql('insert into public.staff_profiles(user_id,role,display_name,restaurant_id,active) values (' +
      [id, role, label, tenant].map(literal).join(',') + ',true);');
    async function signIn() {
      const login = await loopback('/token?grant_type=password', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: userPassword }),
      });
      assert.equal(login.status, 200, 'GoTrue local password grant');
      const session = await login.json();
      assert.equal(session.user.id === id, true);
      assert.ok(session.access_token);
      return { id, bearer: 'Bearer ' + session.access_token };
    }
    return { ...await signIn(), signIn };
  }
  const [managerA, managerB, reception] = [
    await account('manager-a', 'fb_admin', tenants[0]),
    await account('manager-b', 'fb_admin', tenants[1]),
    await account('reception-a', 'reception', tenants[0]),
  ];

  const { hotelReceptionVerifyManager, hotelReceptionHandler } = await import(pathToFileURL(join(proposal, 'edge.mjs')).href);
  const fetchAuth = (url, options) => {
    assert.equal(url, edgeProject + '/auth/v1/user');
    return loopback('/user', options);
  };
  const verifyManager = hotelReceptionVerifyManager({ project: edgeProject, publishableKey, fetcher: fetchAuth });
  const strictManager = hotelReceptionVerifyManager({ project: edgeProject, publishableKey, fetcher: fetchAuth, requireAal2: true });
  assert.ok(await verifyManager(managerA.bearer));
  assert.equal(await strictManager(managerA.bearer),null);
  console.log('PASS AAL2 option rejects a verified password-only GoTrue session');
  const journal = readFileSync(join(root,'supabase/proposals/rm-reception-370/reception-gateway-v1.PROPOSAL.sql'),'utf8')
    .match(/create table private\.rm_reception_events_v1\([\s\S]+?revoke all on table private\.rm_reception_events_v1 from public,anon,authenticated;/)?.[0];
  assert.ok(journal, 'historical Reception event schema');
  sql(journal);
  sql(readFileSync(join(proposal,'hotel-reception-desk-v1.PROPOSAL.sql'),'utf8'));
  assert.equal(sql("select has_function_privilege('rm_hotel_reception_gateway','hotel_reception_private.desk_read_v1(bytea,bytea,text)','EXECUTE')"),'f');
  sql(readFileSync(join(proposal,'hotel-reception-desk-v1.ARM.PROPOSAL.sql'),'utf8'));
  const data = {
    manage: (actor, session, op, id, label, proof) => call('manage', [actor, session, op, id, label].map(literal).concat(hex(proof))),
    pair: hash => call('pair', [hex(hash)]),
    open: (post, employee, proof) => call('open_session', [hex(post), literal(employee), hex(proof)]),
    session: (post, token) => call('session_state', [hex(post), hex(token)]),
    desk: (post, token, action) => call('desk_read_v1', [hex(post),hex(token),literal(action)]),
    close: (post, token) => call('close_session', [hex(post), hex(token)]),
    booking: (post, token, action, key, input) => call('desk_booking_v1', [hex(post), hex(token), literal(action), literal(key), literal(JSON.stringify(input)) + '::jsonb']),
    bookingRights: (actor, session, id, rights) => call('booking_rights_v1', [literal(actor), literal(session), literal(id), rights ? 'string_to_array(' + literal(rights.join(',')) + ",',')" : 'null']),
  };
  const config = { enabled:true, managerOrigin, stationOrigin, pepper:randomBytes(32).toString('hex'), verifyManager, db:data };
  const handler = hotelReceptionHandler({ ...config, deskEnabled:true });
  async function invoke(origin, operation, values, bearer, status) {
    const request = new Request('http://127.0.0.1/rm-hotel-reception', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...(bearer ? { Authorization: bearer } : {}) },
      body: JSON.stringify({ operation, ...values }),
    });
    const result = await handler(request);
    assert.equal(result.status, status, operation + ' HTTP status');
    assert.equal(result.headers.get('cache-control'), 'no-store');
    const body = await result.json();
    assert.equal(body.ok, status === 200, operation + ' verdict');
    return body;
  }
  const manage = (user, op, values = {}, status = 200) => invoke(managerOrigin, op, values, user?.bearer, status);
  const station = (op, values, status = 200) => invoke(stationOrigin, op, values, null, status);

  stage = 'manager, role and SQL privilege boundaries';
  await manage(managerA, 'list', {}, 403);
  sql('insert into hotel_reception_private.venues values (' + literal(tenants[0]) + ',true),(' + literal(tenants[1]) + ',true);');
  await manage(null, 'list', {}, 403);
  await manage({ bearer: 'Bearer ' + randomBytes(32).toString('hex') }, 'list', {}, 403);
  await manage(reception, 'create-profile', { label: 'Refus', pin: '3621' }, 403);
  for (const role of ['anon', 'authenticated', 'service_role']) {
    assert.equal(sql("select has_schema_privilege('" + role + "','hotel_reception_private','USAGE')"), 'f');
    assert.equal(sql("select has_function_privilege('" + role +
      "','hotel_reception_private.manage(uuid,uuid,text,uuid,text,bytea)','EXECUTE')"), 'f');
  }
  assert.equal(sql("select has_table_privilege('" + gatewayRole + "','hotel_reception_private.sessions','SELECT')"), 'f');
  assert.equal(sql("select has_table_privilege('" + gatewayRole + "','public.reservations','SELECT')"), 'f');
  const first = await manage(managerA, 'create-profile', { label: 'Réception A', pin: '3468' });
  const second = await manage(managerB, 'create-profile', { label: 'Réception B', pin: '8726' });
  assert.equal((await manage(managerA, 'list')).profiles.map(p => p.id).join() === first.id, true);
  assert.equal((await manage(managerB, 'list')).profiles.map(p => p.id).join() === second.id, true);
  await manage(managerA, 'revoke-profile', { id: second.id }, 403);
  await manage(managerB, 'rotate-pin', { id: first.id, pin: '8395' }, 403);
  await manage(managerA, 'list', { tenant: tenants[1] }, 400);
  console.log('PASS Auth réelle, Responsable actif, Réception refusée, ACL et profils bornés');

  stage = 'two isolated hotel devices';
  const revokedCode = (await manage(managerA, 'issue-post', { label: 'Poste révoqué' })).pairCode;
  const revokedPost = (await manage(managerA, 'list')).posts.find(post => post.label === 'Poste révoqué');
  await manage(managerA, 'revoke-post', { id: revokedPost.id });
  await station('pair', { code: revokedCode }, 403);
  const codeA = (await manage(managerA, 'issue-post', { label: 'Poste A' })).pairCode;
  const codeB = (await manage(managerB, 'issue-post', { label: 'Poste B' })).pairCode;
  await invoke(restaurantOrigin, 'pair', { code: codeA }, null, 404);
  await invoke(stationOrigin, 'pair', { code: codeA }, managerA.bearer, 403);
  const postA = (await station('pair', { code: codeA })).credential;
  await station('pair', { code: codeA }, 403);
  const postB = (await station('pair', { code: codeB })).credential;
  assert.notEqual(postA === postB, true);
  await station('open', { post: postA, employee: second.id, pin: '8726' }, 403);
  await station('open', { post: postB, employee: first.id, pin: '3468' }, 403);
  await station('open', { post: postA, employee: first.id, pin: '0000' }, 403);
  const [tokenA, tokenB] = await Promise.all([
    station('open', { post: postA, employee: first.id, pin: '3468' }),
    station('open', { post: postB, employee: second.id, pin: '8726' }),
  ]);
  const own = await station('session', { post: postA, token: tokenA.token });
  assert.equal(own.scope, 'hotel_reception');
  assert.equal(own.employee.id === first.id, true);
  assert.deepEqual(own.rights, { session:true, booking:false, placement:false, tables:false, install:false,
    release:false, admin:false, rank:false, notifications:false });
  await station('session', { post: postB, token: tokenB.token });
  await station('session', { post: postB, token: tokenA.token }, 403);
  await station('session', { post: postA, token: tokenB.token }, 403);
  for (const operation of ['book', 'place', 'tables', 'install', 'release', 'rank', 'admin', 'notifications']) {
    await station(operation, { post: postA, token: tokenA.token }, 400);
  }
  assert.equal(sql('select count(*) from public.reservations'), '0');
  console.log('PASS deux postes, association unique, preuves non interchangeables et identité seule');

  stage = 'dedicated Reception desk read boundary';
  await station('desk',{post:postA,token:tokenA.token,action:'reservations'},403);
  const disabledHandler = hotelReceptionHandler(config);
  const disabledResponse = await disabledHandler(new Request('http://127.0.0.1/rm-hotel-reception',{
    method:'POST',headers:{ Origin:stationOrigin,'Content-Type':'application/json' },
    body:JSON.stringify({operation:'desk',post:postA,token:tokenA.token,action:'context'}),
  }));
  assert.equal(disabledResponse.status,404);
  sql('insert into hotel_reception_private.desk_venues select restaurant_id,true from hotel_reception_private.venues;');
  for (const [index,label] of ['Fictif alpha Hôtel','Fictif bravo Hôtel'].entries()) {
    const booking = sql("insert into public.reservations(restaurant_id,guest_name,hotel_room,party_size,starts_at,ends_at,status,notes) values ("+
      [literal(tenants[index]),literal(label),literal(String(221+index)),2,
        "now()+interval '1 day'","now()+interval '1 day 90 min'","'confirmed'","'[RESTOMANAGER:HOTEL]'"].join(',')+
      ") returning id;");
    sql("insert into private.rm_reception_events_v1(restaurant_id,reservation_id,kind) values ("+
      [literal(tenants[index]),literal(booking),"'created'"].join(',')+');');
  }
  const inputsA = { post:postA,token:tokenA.token };
  const inputsB = { post:postB,token:tokenB.token };
  const read = (inputs,action,status=200) => station('desk',{...inputs,action},status);
  const [left,right,notes] = await Promise.all([read(inputsA,'reservations'),read(inputsB,'reservations'),read(inputsB,'notifications')]);
  assert.deepEqual(left.data.map(x=>x.client),['Fictif alpha Hôtel']);
  assert.deepEqual(right.data.map(x=>x.client),['Fictif bravo Hôtel']);
  assert.deepEqual(notes.data.map(x=>x.reservation.client),['Fictif bravo Hôtel']);
  assert.equal(left.data.some(x=>['restaurant_id','tableIds','editVersion'].some(k=>k in x)),false);
  assert.equal((await read(inputsA,'context')).data.booking,false);
  await read({post:postA,token:tokenB.token},'reservations',403);
  await read(inputsA,'confirm',400);
  await read(inputsA,'placement',400);
  await read(inputsA,'markRead',400);
  await station('desk',{...inputsA,action:'reservations',tenant:tenants[1]},400);
  assert.equal(sql('select count(*) from public.reservations'),'2');
  assert.equal(sql('select count(*) from private.rm_reception_events_v1 where read_at is not null'),'0');
  console.log('PASS Reception desk PostgreSQL projection, two tenants and mutation refusal');
  stage = 'identity-only Hotel UI transport';
  const { createHotelPinStation } = await import(pathToFileURL(join(root,'ui/reception-hotel/hotel-pin-station.mjs')).href);
  const fetcher = (url, options) => {
    assert.equal(url, edgeProject + '/functions/v1/rm-hotel-reception');
    assert.deepEqual(options.headers, { 'Content-Type':'application/json' });
    assert.equal(options.credentials, 'omit');
    return handler(new Request('http://127.0.0.1/rm-hotel-reception', {
      ...options, headers:{ ...options.headers, Origin:stationOrigin },
    }));
  };
  const stationUiA = createHotelPinStation({ fetcher });
  const stationUiB = createHotelPinStation({ fetcher });
  const uiCodeA = (await manage(managerA, 'issue-post', { label:'Identité poste A' })).pairCode;
  const uiCodeB = (await manage(managerB, 'issue-post', { label:'Identité poste B' })).pairCode;
  assert.deepEqual(await stationUiA.pair(uiCodeA), { ok:true });
  assert.deepEqual(await stationUiB.pair(uiCodeB), { ok:true });
  assert.deepEqual(await stationUiA.open(second.id, '8726'), { ok:false });
  assert.deepEqual(await stationUiB.open(first.id, '3468'), { ok:false });
  assert.equal((await stationUiA.open(first.id, '3468')).profile?.id === first.id, true);
  assert.equal((await stationUiB.open(second.id, '8726')).profile?.id === second.id, true);
  assert.equal(await stationUiA.close(), true);
  assert.equal(stationUiA.identity, null);
  assert.equal((await stationUiB.check())?.id === second.id, true);
  assert.deepEqual((await stationUiB.deskRead('reservations')).data.map(x=>x.client),['Fictif bravo Hôtel']);
  assert.equal((await stationUiA.deskRead('reservations')).ok,false);
  assert.equal(await stationUiB.close(), true);
  console.log('PASS transport identité Hôtel, deux postes GoTrue et verrouillage indépendant');

  stage = 'DEV-like booking engine beside real GoTrue tables';
  // Mêmes sources que les suites PostgreSQL ; le schéma auth reste celui de GoTrue.
  const source = file => readFileSync(join(root, file), 'utf8');
  sql('truncate private.rm_reception_events_v1;delete from public.reservations;');
  sql(['mission2_reservation_edits', 'mission3_validation_integration', 'reception_right_size_recommendations', 'platform_owner_foundation', 'bug01_private_reports']
    .map(name => source('supabase/scripts/' + name + '.sql')).join('\n'));
  sql(source('tests/postgres/dev-snapshot-20261110.sql'));
  sql('alter table public.restaurant_hours add column saturday_lunch_closed boolean not null default false,add column sunday_lunch_closed boolean not null default false,add column arrival_limit_percent integer not null default 60;');
  const proposals = 'supabase/proposals/', migrations = 'supabase/migrations/';
  for (const file of [
    migrations + '20261112211500_weekly_schedule_dev.sql', migrations + '20261112212500_weekly_hours_rls_dev.sql',
    migrations + readdirSync(join(root, migrations)).find(file => file.endsWith('_rm012_intelligent_closeout.sql')),
    migrations + '20261113153000_rm005_walkin_weekly_server_dev.sql', migrations + '20261113164500_rm005_weekly_helper_writer_grant_dev.sql',
    migrations + '20261118190351_rm015_secure_public_booking.sql', migrations + '20261119085721_rm015_backend_auth_permissions.sql',
  ]) { stage = 'booking engine ' + file; sql(source(file)); }
  stage = 'booking engine capacity, rooms and Reception journal';
  const capacity = source(proposals + 'rm-release-05-capacity/capacity-v1.PROPOSAL.sql').match(/create table private\.rm_release05_capacity_commitments\s*\([\s\S]+?\n\);/)?.[0];
  assert.ok(capacity, 'capacity commitments table');
  sql(capacity);
  sql(source(proposals + 'rm-service-rooms/room-state-contract.PROPOSAL.sql'));
  sql('drop table private.rm_reception_events_v1;');
  sql(source(proposals + 'rm-reception-370/reception-gateway-v1.PROPOSAL.sql'));
  // #416 : cette base n'a pas les contrats #405 exigés par la migration entière. Son remplacement exact est
  // appliqué à la seule fonction utilisée ici, puis comparé à l'empreinte relevée sur DEV.
  const swap = source(migrations + '20261228140000_lfops_deterministic_conflicts.sql').match(/\$old\$(p_code in [^$]+)\$old\$, \$new\$([^$]+)\$new\$/);
  assert.ok(swap, 'remplacement #416');
  sql(`do $x$ begin execute replace(pg_get_functiondef('private.rm_reception_state_v1(text,text,text)'::regprocedure),${literal(swap[1])},${literal(swap[2])}); end $x$;`);
  assert.equal(sql("select md5(prosrc) from pg_proc where oid='private.rm_reception_state_v1(text,text,text)'::regprocedure"), 'ced02694dd8a491ab20ec68545f93270');

  stage = 'Hotel PIN booking with real manager sessions';
  sql(readFileSync(join(proposal, 'hotel-reception-booking-v1.PROPOSAL.sql'), 'utf8'));
  sql(readFileSync(join(proposal, 'hotel-reception-booking-v1.ARM.PROPOSAL.sql'), 'utf8'));
  sql("update public.restaurant_hours set weekly_schedule=(select jsonb_object_agg(d,jsonb_build_object('lunch',jsonb_build_object('enabled',true,'start','12:00','end','14:30')," +
    "'dinner',jsonb_build_object('enabled',true,'start','19:00','end','21:30'))) from unnest(array['monday','tuesday','wednesday','thursday','friday','saturday','sunday']) d);" +
    'insert into hotel_reception_private.booking_venues select restaurant_id,true from hotel_reception_private.venues;' +
    tenants.map((tenant, n) => "with r as (insert into public.restaurant_rooms(restaurant_id,name) values(" + literal(tenant) + ",'Salle fictive " + n + "') returning id) " +
      'insert into public.restaurant_tables(restaurant_id,room_id,label,seats) select ' + literal(tenant) + ",id,'Table 9" + n + "',4 from r;").join(''));
  const bookingHandler = hotelReceptionHandler({ ...config, deskEnabled:true, bookingEnabled:true });
  const grant = async (user, id, rights) => (await bookingHandler(new Request('http://127.0.0.1/rm-hotel-reception', {
    method:'POST', headers:{ Origin:managerOrigin,'Content-Type':'application/json',Authorization:user.bearer }, body:JSON.stringify({ operation:'booking-rights', id, rights }),
  }))).status;
  assert.equal(await grant(reception, first.id, 'create'), 403);
  assert.equal(await grant(managerB, first.id, 'create'), 403);
  assert.equal(await grant({ bearer:'Bearer ' + randomBytes(32).toString('hex') }, first.id, 'create'), 403);
  assert.equal(await grant(managerA, first.id, 'create,edit,cancel'), 200);
  assert.equal(await grant(managerB, second.id, 'create'), 200);
  const { openHotelBooking } = await import(pathToFileURL(join(root, 'ui/reception-hotel/hotel-reception-booking.mjs')).href);
  const bookingFetcher = (url, options) => bookingHandler(new Request('http://127.0.0.1/rm-hotel-reception', { ...options, headers:{ ...options.headers, Origin:stationOrigin } }));
  async function reserveAs(user, employee, pin) {
    const trace = new Map();
    const storage = { get length() { return trace.size; }, key:index => [...trace.keys()][index] ?? null, getItem:name => trace.get(name) ?? null,
      setItem:(name, value) => { trace.set(name, value); }, removeItem:name => { trace.delete(name); } };
    const unit = createHotelPinStation({ fetcher:bookingFetcher });
    assert.deepEqual(await unit.pair((await manage(user, 'issue-post', { label:'Réservations' })).pairCode), { ok:true });
    assert.equal((await unit.open(employee, pin)).ok, true);
    return { unit, desk:await openHotelBooking(unit, { encode:({ notes }) => notes, storage, locks:{ request:(_, __, work) => work() } }), trace };
  }
  const [alpha, bravo] = [await reserveAs(managerA, first.id, '3468'), await reserveAs(managerB, second.id, '8726')];
  const nextDay = new Intl.DateTimeFormat('sv-SE', { timeZone:'Europe/Paris' }).format(Date.now() + 2 * 86400000);
  const guest = { name:'Client fictif', room:'410', guests:2, date:nextDay, time:'12:30', notes:'' };
  assert.deepEqual((await alpha.desk.gateway.evaluateSlots(guest, [guest, { date:nextDay, time:'16:00' }])).map(slot => slot.state), ['available', 'out_of_service']);
  const booked = await alpha.desk.gateway.confirm(guest);
  assert.equal(booked.ok, true);
  assert.equal((await bravo.desk.gateway.confirm(guest)).ok, true);
  let [line] = await alpha.desk.gateway.reservations();
  assert.equal(line.id, booked.reservation.id);
  await alpha.desk.gateway.manage('edit', line, { ...guest, guests:3, time:'13:00' });
  [line] = await alpha.desk.gateway.reservations();
  assert.deepEqual([line.guests, line.time], [3, '13:00']);
  const [foreign] = await bravo.desk.gateway.reservations();
  await assert.rejects(alpha.desk.gateway.manage('cancel', foreign), { code:'P0002' });
  await assert.rejects(bravo.desk.gateway.manage('cancel', foreign), { code:'42501' });
  await alpha.desk.gateway.manage('cancel', line);
  assert.equal(alpha.trace.size + bravo.trace.size, 0, 'aucune trace locale après réponse');
  assert.equal(sql('select count(*) from public.reservations where created_by is not null'), '0');
  assert.equal(sql('select count(*) from auth.users'), '3', 'aucun compte créé pour les salariés');
  assert.equal(sql("select string_agg(operation||':'||(employee_id=" + literal(first.id) + ")::text,',' order by created_at) from hotel_reception_private.booking_operations where restaurant_id=" + literal(tenants[0])),
    'create:true,edit:true,cancel:true');
  assert.equal(await grant(managerA, first.id, 'none'), 200);
  await assert.rejects(alpha.desk.gateway.confirm({ ...guest, room:'411' }), { code:'42501' });
  await bravo.unit.close();
  assert.equal((await bravo.unit.booking('context')).ok, false);
  await alpha.unit.close();
  sql("set lf366.rollback_venue=" + literal(tenants[0]) + ';' + readFileSync(join(proposal, 'hotel-reception-booking-v1.ROLLBACK.sql'), 'utf8'));
  assert.equal(sql("select string_agg(enabled::text,',' order by restaurant_id=" + literal(tenants[0]) + " desc) from hotel_reception_private.booking_venues"), 'false,true');
  console.log('PASS réservations au PIN avec GoTrue réel : droits personnels, deux établissements, attribution, révocation et repli');

  stage = 'live account and post revocation';
  sql('update auth.sessions set not_after=clock_timestamp()-interval \'1 second\' where user_id=' + literal(managerA.id) + ';');
  await manage(managerA, 'list', {}, 403);
  await manage(managerB, 'list');
  const toRevoke = (await manage(managerB, 'issue-post', { label: 'Poste émetteur révoqué' })).pairCode;
  sql('update public.staff_profiles set active=false where user_id=' + literal(managerB.id) + ';');
  await manage(managerB, 'list', {}, 403);
  await station('pair', { code: toRevoke }, 403);
  stage = 'logout of a real GoTrue session';
  const freshManager = await managerA.signIn();
  await manage(freshManager, 'list');
  const signout = await loopback('/logout?scope=local', {
    method: 'POST', headers: { Authorization: freshManager.bearer },
  });
  assert.equal(signout.status, 204, 'GoTrue real sign-out');
  await manage(freshManager, 'list', {}, 403);
  stage = 'device close and rollback';
  await station('session', { post: postB, token: tokenB.token });
  const replacement = await station('open', { post: postA, employee: first.id, pin: '3468' });
  await station('close', { post: postA, token: tokenA.token });
  await station('session', { post: postA, token: replacement.token });
  await station('close', { post: postA, token: replacement.token });
  await station('session', { post: postA, token: replacement.token }, 403);
  await read(inputsA,'reservations',403);
  await read(inputsB,'reservations');
  // Replis d'un seul établissement, postes réellement ouverts des deux côtés et vraies sessions Responsable.
  stage = 'scoped rollbacks';
  sql('update public.staff_profiles set active=true where user_id=' + literal(managerB.id) + ';update hotel_reception_private.booking_venues set enabled=true;');
  const undo = (kind, tenant) => sql('set lf366.rollback_venue=' + literal(tenant) + ';' + readFileSync(join(proposal, 'hotel-reception-' + kind + '-v1.ROLLBACK.sql'), 'utf8'));
  const flags = () => sql("select string_agg(concat_ws(':',v.enabled::text,d.enabled::text,b.enabled::text),',' order by v.restaurant_id=" + literal(tenants[0]) + ' desc) from hotel_reception_private.venues v join hotel_reception_private.desk_venues d using(restaurant_id) join hotel_reception_private.booking_venues b using(restaurant_id)');
  const acl = () => sql("select md5(string_agg(oid::regprocedure||coalesce(proacl::text,''),',' order by oid)) from pg_proc where pronamespace='hotel_reception_private'::regnamespace");
  const shared = acl(), managerA2 = await managerA.signIn(), managerB2 = await managerB.signIn();
  const openedA = await station('open', { post: postA, employee: first.id, pin: '3468' });
  const consultAs = (post, token, status) => read({ post, token }, 'reservations', status);
  assert.equal(flags(), 'true:true:true,true:true:true');
  await consultAs(postA, openedA.token); await consultAs(postB, tokenB.token);
  undo('desk', tenants[0]);
  assert.deepEqual([flags(), acl()], ['true:false:false,true:true:true', shared]);
  await station('session', { post: postA, token: openedA.token });
  await consultAs(postA, openedA.token, 403); await consultAs(postB, tokenB.token);
  assert.equal(sql('select count(*) from public.reservations'),'2');
  console.log('PASS repli du suivi : un établissement, identité et voisin intacts');
  const waiting = (await manage(managerA2, 'issue-post', { label: 'Association en attente' })).pairCode;
  undo('pin', tenants[0]);
  assert.deepEqual([flags(), acl()], ['false:false:false,true:true:true', shared]);
  await station('session', { post: postA, token: openedA.token }, 403);
  await station('open', { post: postA, employee: first.id, pin: '3468' }, 403);
  await station('pair', { code: waiting }, 403);
  await manage(managerA2, 'list', {}, 403);
  await manage(managerB2, 'list');
  await station('session', { post: postB, token: tokenB.token }); await consultAs(postB, tokenB.token);
  assert.equal(sql('select count(*) from hotel_reception_private.profiles'), '2');
  console.log('PASS session Auth expirée, logout réel, rôle retiré, fermeture isolée et repli');
}

main().catch(error => {
  // Never print assertions containing request values, response bodies or container arguments.
  console.error('FAIL LF366 Hotel PIN at ' + stage + ' (' + error.name + ')');
  if (error.code === 'ERR_ASSERTION' && typeof error.actual === 'number' && typeof error.expected === 'number') {
    console.error('Numeric assertion actual=' + error.actual + ' expected=' + error.expected);
  } else if (/^(Docker [a-z]+: [\w-]+|PostgreSQL [A-Z0-9]{5})$/.test(error.message)) {
    console.error(error.message);
  }
  process.exitCode = 1;
}).finally(() => {
  for (const args of created.reverse()) {
    if (docker(args).status !== 0) {
      console.error('Cleanup incomplete: Docker resource ' + args.at(-1));
      process.exitCode = 1;
    }
  }
  if (files) rmSync(files, { recursive: true, force: true });
});
