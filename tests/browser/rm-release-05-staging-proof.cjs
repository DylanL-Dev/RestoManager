'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {assembleOriginal} = require('./rm-release-05-staging-package.cjs');

const root = path.resolve(process.argv[2] || '.');
const candidate = '013896dcb096430dd4804e6af5d9c191a65862b4';
const proposal = path.join(root, 'supabase/proposals/rm-release-05-capacity');
const read = name => fs.readFileSync(path.join(proposal, name), 'utf8');
const signatures = [
  'public.booking_draft_v3(uuid,text,timestamptz,timestamptz,integer,uuid[],text,text,text)',
  'private.rm015_commit(uuid,jsonb)',
  'private.rm012_sync_api()'
];
const migrator = 'rm05_migrator';

function expectFailure(result, code, message) {
  assert.notEqual(result.code, 0, 'SQL should have failed');
  assert.match(result.stderr, new RegExp('ERROR: +'+code+':'));
  assert.match(result.stderr, message);
}

async function run() {
  if (process.env.GITHUB_ACTIONS === 'true') {
    assert.equal(process.env.GITHUB_REPOSITORY, 'DylanL-Dev/RestoManager');
    assert.equal(process.env.GITHUB_REF, 'refs/heads/alfred/rm05-isolated-qa-preflight');
  }
  const git = (...args) => execFileSync('git', ['-C', root, ...args], {encoding: 'utf8'}).trim();
  assert.equal(git('rev-parse', 'HEAD'), candidate);
  assert.equal(git('status', '--porcelain', '--untracked-files=all'), '');
  const {start} = require(path.join(root, 'tests/postgres/rm015-hotel-support.cjs'));
  const db = await start();
  try {
    await db.ok(fs.readFileSync(path.join(root,
      'supabase/proposals/rm-ops-engine/20261126_rm_ops_engine_v4.PROPOSAL.sql'), 'utf8'));
    const migrate = sql => db.docker(['exec', '-i', db.container, 'psql', '-X', '-qAt',
      '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', '-U', migrator, '-d', 'rm012'], sql);
    const schema = async () => {
      const result = await db.docker(['exec', db.container, 'pg_dump', '-U', 'postgres',
        '--schema-only', '--schema=public', '--schema=private', 'rm012']);
      assert.equal(result.code, 0, result.stderr);
      return result.stdout.replace(/^\\(?:un)?restrict .*$/gm, '');
    };
    const legacy = () => db.json(`select jsonb_agg(jsonb_build_object(
      'oid', p.oid, 'owner', p.proowner::regrole, 'acl', p.proacl, 'definer', p.prosecdef,
      'config', p.proconfig, 'definition', pg_get_functiondef(p.oid),
      'execute', (select jsonb_object_agg(role, has_function_privilege(role, p.oid, 'EXECUTE'))
        from unnest(array['anon','authenticated','service_role','resto_service_writer',
                          'rm015_public_writer','${migrator}']) role)
    ) order by s.ordinal)
    from unnest(array[${signatures.map(fn => `'${fn}'`).join(',')}]) with ordinality s(signature,ordinal)
    join pg_proc p on p.oid = s.signature::regprocedure`);
    const data = () => db.json(`select jsonb_build_array(
      (select jsonb_agg(to_jsonb(r) order by id) from public.reservations r),
      (select jsonb_agg(to_jsonb(a) order by reservation_id,table_id) from public.reservation_tables a),
      (select jsonb_agg(to_jsonb(p) order by id) from public.placement_events p),
      (select jsonb_agg(to_jsonb(r) order by to_jsonb(r)) from private.rm015_requests r),
      (select jsonb_agg(to_jsonb(d) order by to_jsonb(d)) from private.booking_drafts_v3 d))`);
    const schemaAcl = () => db.json(`select jsonb_agg(jsonb_build_array(n.nspname, n.nspowner, n.nspacl,
      (select jsonb_object_agg(role,jsonb_build_array(
        has_schema_privilege(role,n.oid,'USAGE'), has_schema_privilege(role,n.oid,'CREATE'),
        has_schema_privilege(role,n.oid,'CREATE WITH GRANT OPTION')))
       from unnest(array['anon','authenticated','service_role','resto_service_writer',
                         'rm015_public_writer','${migrator}']) role)) order by n.nspname)
      from pg_namespace n where n.nspname in ('public','private')`);
    const existingRls = () => db.json(`select jsonb_agg(jsonb_build_array(c.oid, c.relrowsecurity,
      c.relforcerowsecurity, (select jsonb_agg(to_jsonb(p) order by p.oid) from pg_policy p where p.polrelid=c.oid))
      order by c.oid) from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where c.relkind in ('r','p') and n.nspname in ('public','private')
        and c.relname not in ('rm_release05_qa_control','rm_release05_capacity_commitments')`);
    const memberships = () => db.json(`select jsonb_agg(to_jsonb(m) order by oid)
      from pg_auth_members m`);
    const packager = require.resolve('./rm-release-05-staging-package.cjs');
    const packageSql = command => execFileSync(process.execPath, [packager, command, proposal], {encoding: 'utf8'});
    const sql = packageSql('install');
    const undo = packageSql('uninstall');
    const check = execFileSync(process.execPath, [packager, 'check'], {encoding: 'utf8'});

    // Reproduce the observed role names, object owners, SET and absence of CREATE.
    // The bootstrap superuser only prepares the disposable fixture and inspects it.
    await db.ok(`
      create role ${migrator} login noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
      grant resto_service_writer, rm015_public_writer to ${migrator} with inherit false, set true;
      grant create on schema public to resto_service_writer;
      grant create on schema private to resto_service_writer, rm015_public_writer;
      alter function ${signatures[0]} owner to resto_service_writer;
      alter function ${signatures[1]} owner to rm015_public_writer;
      alter function ${signatures[2]} owner to resto_service_writer;
      revoke create on schema public from resto_service_writer;
      revoke create on schema private from resto_service_writer, rm015_public_writer;
    `);
    const initial = await legacy();
    assert.deepEqual(initial.map(fn => fn.owner), ['resto_service_writer','rm015_public_writer','resto_service_writer']);
    const observedSchema = await schema();
    expectFailure(await migrate(check), 'P0001', /USAGE des deux schémas/);
    expectFailure(await migrate(sql), 'P0001', /USAGE des deux schémas/);
    assert.equal(await schema(), observedSchema);
    await db.ok(`grant usage on schema public, private to ${migrator};`);
    const withoutCreate = await schema();
    expectFailure(await migrate(sql), 'P0001', /délégation CREATE ou USAGE manquant/);
    assert.equal(await schema(), withoutCreate);
    console.log('PASS droits observés seuls : préflight fermé sans USAGE ni délégation CREATE, schéma intact');

    // With fixture DDL privileges and inheritance from the service writer, the
    // old SQL reaches the same failing RM015 statement as the recorded DEV run.
    // Inheritance is a reproduction parameter, not a verified DEV fact.
    await db.ok(`
      grant create on schema public, private to ${migrator} with grant option;
      alter table public.reservations owner to ${migrator};
      alter table public.reservation_tables owner to ${migrator};
      grant references(id) on public.restaurants to ${migrator};
      grant execute on function private.signal_restaurant_change(), private.staff_restaurant() to ${migrator};
      grant resto_service_writer to ${migrator} with inherit true, set true;
    `);
    const oldSchema = await schema();
    const oldData = await data();
    const failedOld = await migrate(assembleOriginal(read));
    expectFailure(failedOld, '42501', /must be owner of function rm015_commit/);
    assert.match(failedOld.stderr, /CREATE OR REPLACE FUNCTION private\.rm015_commit/);
    assert.equal(await schema(), oldSchema);
    assert.deepEqual(await data(), oldData);
    console.log('PASS ancien paquet : 42501 sur CREATE OR REPLACE private.rm015_commit(uuid,jsonb), aucun résidu');

    await db.ok(`grant resto_service_writer to ${migrator} with inherit false, set true;`);
    const preflight = await migrate(check);
    assert.equal(preflight.code, 0, preflight.stderr);
    const baseSchema = await schema();
    const baseAcl = await schemaAcl();
    const baseMemberships = await memberships();
    const baseLegacy = await legacy();
    const baseData = await data();
    const baseRls = await existingRls();
    const sameBaseline = async () => {
      assert.equal(await schema(), baseSchema);
      assert.deepEqual(await schemaAcl(), baseAcl);
      assert.deepEqual(await legacy(), baseLegacy);
      assert.deepEqual(await memberships(), baseMemberships);
      assert.deepEqual(await data(), baseData);
      assert.deepEqual(await existingRls(), baseRls);
    };
    const forceLateFailure = sql => sql.replace(/\ncommit;\n$/,
      () => "\ndo $$ begin raise exception 'RM05 forced late failure'; end $$;\ncommit;\n");
    expectFailure(await migrate(forceLateFailure(sql)), 'P0001', /RM05 forced late failure/);
    await sameBaseline();
    console.log('PASS erreur finale forcée : schéma, définitions, propriétaires, ACL et données identiques');

    const result = await migrate(sql);
    assert.equal(result.code, 0, result.stderr);
    assert.doesNotMatch(result.stderr, /WARNING:/);
    assert.deepEqual(await schemaAcl(), baseAcl);
    assert.deepEqual(await memberships(), baseMemberships);
    assert.deepEqual(await data(), baseData);
    const stagedLegacy = await legacy();
    for (const [index, fn] of stagedLegacy.entries()) {
      assert.notEqual(fn.definition, baseLegacy[index].definition);
      assert.deepEqual({...fn, definition: null}, {...baseLegacy[index], definition: null});
    }
    assert.deepEqual(await existingRls(), baseRls);
    await assertStaged(db);
    console.log('PASS installation inactive : propriétaires, ACL effectives, politique RLS et données vérifiés');

    const stagedSchema = await schema();
    expectFailure(await migrate(forceLateFailure(undo)), 'P0001', /RM05 forced late failure/);
    assert.equal(await schema(), stagedSchema);
    assert.deepEqual(await legacy(), stagedLegacy);
    assert.deepEqual(await schemaAcl(), baseAcl);
    assert.deepEqual(await memberships(), baseMemberships);
    assert.deepEqual(await data(), baseData);
    const removed = await migrate(undo);
    assert.equal(removed.code, 0, removed.stderr);
    assert.doesNotMatch(removed.stderr, /WARNING:/);
    await sameBaseline();
    console.log('PASS désinstallation inactive atomique : définitions, propriétaires, ACL, RLS et données restitués');
  } finally {
    await db.stop();
  }
}

async function assertStaged(db) {
  const functions = await db.json(`select jsonb_object_agg(p.proname,jsonb_build_array(
    p.proowner::regrole::text, p.prosecdef,
    (select jsonb_object_agg(role,has_function_privilege(role,p.oid,'EXECUTE'))
      from unnest(array['anon','authenticated','service_role','resto_service_writer','rm015_public_writer']) role),
    (select coalesce(jsonb_agg(a.grantee::regrole::text order by a.grantee::regrole::text),'[]')
      from aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a where a.grantee <> p.proowner)
  )) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public','private') and p.proname like 'rm_release05_%'`);
  const rights = (...roles) => Object.fromEntries(
    ['anon','authenticated','service_role','resto_service_writer','rm015_public_writer']
      .map(role => [role,roles.includes(role)]));
  const channels = rights('resto_service_writer','rm015_public_writer');
  const grants = ['resto_service_writer','rm015_public_writer'].sort();
  assert.deepEqual(functions, {
    rm_release05_confirm_capacity_v1: [migrator,false,channels,grants],
    rm_release05_confirm_qa_v1: [migrator,false,channels,grants],
    rm_release05_qa_enabled_v1: [migrator,true,channels,grants],
    rm_release05_same_service_v1: [migrator,false,rights('resto_service_writer'),['resto_service_writer']],
    rm_release05_install_v1: ['resto_service_writer',true,rights('resto_service_writer','authenticated'),['authenticated']],
    rm_release05_guard_install_v1: ['resto_service_writer',true,rights('resto_service_writer'),[]],
    rm_release05_keep_promise_v1: ['resto_service_writer',true,rights('resto_service_writer'),[]]
  });
  const tables = await db.json(`select jsonb_object_agg(c.relname,jsonb_build_array(
    c.relowner::regrole::text, c.relrowsecurity, c.relforcerowsecurity,
    (select coalesce(jsonb_agg(jsonb_build_array(a.grantee::regrole::text,a.privilege_type,a.is_grantable)
      order by a.grantee::regrole::text,a.privilege_type),'[]')
      from aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a where a.grantee <> c.relowner),
    (select jsonb_object_agg(role,(select coalesce(jsonb_agg(priv order by priv),'[]')
       from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) priv
       where has_table_privilege(role,c.oid,priv)))
      from unnest(array['anon','authenticated','service_role','resto_service_writer','rm015_public_writer']) role)
  )) from pg_class c where c.oid in ('private.rm_release05_qa_control'::regclass,
                                       'private.rm_release05_capacity_commitments'::regclass)`);
  const closed = {anon:[],authenticated:[],service_role:[],resto_service_writer:[],rm015_public_writer:[]};
  const writerAccess = {resto_service_writer:['INSERT','SELECT'],rm015_public_writer:['INSERT','SELECT']};
  assert.deepEqual(tables, {
    rm_release05_qa_control: [migrator,true,false,[],closed],
    rm_release05_capacity_commitments: [migrator,true,false,
      grants.flatMap(role => ['INSERT','SELECT'].map(priv => [role,priv,false])), {...closed,...writerAccess}]
  });
  const policies = await db.json(`select jsonb_agg(jsonb_build_array(p.polname, p.polrelid::regclass::text,
    p.polpermissive,p.polcmd,(select jsonb_agg(r::regrole::text order by r::regrole::text) from unnest(p.polroles) r),
    pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)))
    from pg_policy p where p.polrelid in ('private.rm_release05_qa_control'::regclass,
                                         'private.rm_release05_capacity_commitments'::regclass)`);
  const predicate = `(EXISTS ( SELECT 1
   FROM reservations r
  WHERE ((r.id = rm_release05_capacity_commitments.reservation_id) AND (r.restaurant_id = ( SELECT private.staff_restaurant() AS staff_restaurant)))))`;
  assert.deepEqual(policies, [['rm_release05_channel_scope','private.rm_release05_capacity_commitments',
    true,'*',grants,predicate,predicate]]);
  assert.deepEqual(await db.json(`select jsonb_build_array(
    (select count(*) from private.rm_release05_qa_control),
    (select count(*) from private.rm_release05_capacity_commitments))`), [0,0]);
}

run().catch(error => { console.error(error); process.exitCode = 1; });
