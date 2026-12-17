'use strict';

const {createHash} = require('node:crypto');
const {readFileSync} = require('node:fs');
const path = require('node:path');

const proposals = {
  'capacity-v1.PROPOSAL.sql': '473c1618ebb699d0e63d37d5c8e7b93816a0019804a87db61f4d61f7a5973b2c',
  'channels-v1.PROPOSAL.sql': 'b2452672a460beb44dab4a1a50b4c76040a93753b8e222f949472448e6505c14',
  'first-installation-v1.PROPOSAL.sql': '1505429fd66dc6012252bcc29438cc6e49c92850723b186ab7082567effc69f4'
};
const rollbacks = {
  'first-installation-v1.ROLLBACK.sql': '9c721816999037e968b273f3bc28a27466ada1f44b330a0b2ee1d4e4612f6837',
  'channels-v1.ROLLBACK.sql': '08e6d591fd60aeaba72ad2c35e59653ce5e64a023a9ec1223b0b41ac48359b83',
  'capacity-v1.ROLLBACK.sql': '95ee062f284ecd60856e6fdc33146142a329ab8215cf828867f28733b098a3f6'
};
const legacy = {
  'public.booking_draft_v3(uuid,text,timestamptz,timestamptz,integer,uuid[],text,text,text)': 'resto_service_writer',
  'private.rm015_commit(uuid,jsonb)': 'rm015_public_writer',
  'private.rm012_sync_api()': 'resto_service_writer'
};
const transfers = [
  'public.rm_release05_install_v1(text,uuid,uuid,uuid[])',
  'private.rm_release05_guard_install_v1()',
  'private.rm_release05_keep_promise_v1()'
];
const schemaPairs = [
  ['resto_service_writer', 'public'],
  ['resto_service_writer', 'private'],
  ['rm015_public_writer', 'private']
];

function pinned(read, sources) {
  return Object.entries(sources).map(([name, sha]) => {
    const raw = read(name);
    if (typeof raw !== 'string' || createHash('sha256').update(raw).digest('hex') !== sha) {
      throw Error('Divergence avec la proposition épinglée : ' + name);
    }
    return raw.replace(/^begin;\r?\n/m, '').replace(/^commit;\r?\n/m, '')
      .replace(/^set local lock_timeout = '3s';\r?\n/m, '');
  });
}

function replaceOnce(sql, anchor, replacement) {
  if (sql.split(anchor).length !== 2) throw Error('Point de transformation RM05 inattendu');
  return sql.replace(anchor, () => replacement);
}

function transaction(...parts) {
  return [
    'begin;',
    "set local lock_timeout = '2s';",
    "set local statement_timeout = '30s';",
    'set local search_path = pg_catalog;',
    ...parts,
    'commit;',
    ''
  ].join('\n');
}

const schemaAcl = `(
  select jsonb_agg(jsonb_build_array(n.nspname, n.nspowner, a.grantor, a.grantee,
    a.privilege_type, a.is_grantable) order by n.nspname, a.grantor, a.grantee, a.privilege_type)
  from pg_namespace n
  cross join lateral aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
  where n.nspname in ('public', 'private')
)`;
const legacyMetadata = `(
  select jsonb_agg(jsonb_build_array(p.oid, p.proowner, p.proacl, p.prosecdef, p.proconfig) order by p.oid)
  from pg_proc p where p.oid in (${Object.keys(legacy).map(fn => `'${fn}'::regprocedure`).join(', ')})
)`;

function preflight(install, capture = true) {
  return `do $rm05_preflight$
declare
  target record;
begin
  if current_user <> session_user or exists (
    select from pg_roles where rolname = current_user and (rolsuper or rolbypassrls)
  ) then
    raise exception 'RM05: rôle de migration direct non-superutilisateur requis';
  end if;
  if (select count(*) from pg_roles where rolname in ('resto_service_writer','rm015_public_writer')
      and not (rolsuper or rolbypassrls or rolcanlogin)
      and pg_has_role(current_user, oid, 'SET')) <> 2 then
    raise exception 'RM05: SET ROLE vers les deux propriétaires historiques requis';
  end if;
  if not has_schema_privilege(current_user, 'public', 'USAGE')
    or not has_schema_privilege(current_user, 'private', 'USAGE') then
    raise exception 'RM05: USAGE des deux schémas requis pour le migrateur';
  end if;
  for target in select * from (values
    ${Object.entries(legacy).map(([fn, owner]) => `('${fn}', '${owner}')`).join(',\n    ')}
  ) as required(signature, owner) loop
    if not exists (
      select from pg_proc p where p.oid = to_regprocedure(target.signature)
        and p.proowner = target.owner::regrole
    ) then
      raise exception 'RM05: propriétaire historique inattendu pour %', target.signature;
    end if;
  end loop;
  if exists (
    select from pg_roles r cross join pg_namespace n
    where r.rolname in ('resto_service_writer','rm015_public_writer')
      and n.nspname in ('public','private') and has_schema_privilege(r.oid,n.oid,'CREATE')
  ) then
    raise exception 'RM05: CREATE préexistant sur public ou private';
  end if;
  for target in select * from (values
    ${schemaPairs.map(([role, schema]) => `('${role}', '${schema}')`).join(', ')}
  ) as required(owner, schema_name) loop
    if not has_schema_privilege(current_user, target.schema_name, 'CREATE WITH GRANT OPTION')
      or not has_schema_privilege(target.owner, target.schema_name, 'USAGE') then
      raise exception 'RM05: délégation CREATE ou USAGE manquant sur % pour %',
        target.schema_name, target.owner;
    end if;
  end loop;
  if exists (
    select from pg_class where oid in ('public.reservations'::regclass, 'public.reservation_tables'::regclass)
      and not pg_has_role(current_user, relowner, 'USAGE')
  ) then
    raise exception 'RM05: droits de propriétaire des deux tables de déclencheurs requis';
  end if;
  ${install ? `if not has_column_privilege(current_user, 'public.restaurants', 'id', 'REFERENCES')
    or not has_column_privilege(current_user, 'public.reservations', 'id', 'REFERENCES')
    or not has_table_privilege(current_user, 'public.reservations', 'TRIGGER')
    or not has_table_privilege(current_user, 'public.reservation_tables', 'TRIGGER')
    or not has_function_privilege(current_user, 'private.signal_restaurant_change()', 'EXECUTE')
    or not has_function_privilege(current_user, 'private.staff_restaurant()', 'EXECUTE') then
    raise exception 'RM05: droit REFERENCES, TRIGGER ou EXECUTE requis pour les dépendances';
  end if;` : ''}
  ${capture ? `perform set_config('restomanager.rm05_schema_acl_before', ${schemaAcl}::text, true);
  perform set_config('restomanager.rm05_legacy_before', ${legacyMetadata}::text, true);` : ''}
end
$rm05_preflight$;`;
}

function schemaCreate(grant) {
  return schemaPairs.map(([role, schema]) => grant
    ? `grant create on schema ${schema} to ${role};`
    : `revoke create on schema ${schema} from ${role} restrict;`).join('\n');
}

// These are invoker DO blocks. Only the CREATE OR REPLACE statement runs
// under the historic owner. Everything else uses the migration login.
function asOwner(statement, owner) {
  return `execute 'set local role ${owner}';\n  ${statement}\n  execute 'reset role';`;
}

const inactive = `  if exists (select 1 from private.rm_release05_qa_control)
     or exists (select 1 from private.rm_release05_capacity_commitments) then
    raise exception 'RM05: les deux catalogues doivent être vides';
  end if;`;

// Verify actual ACL entries, including grant options and default ACLs. The
// proofs also query effective access through the fixture's role memberships.
const installedObjects = `  if exists (
    select from (values
      ('private.rm_release05_confirm_capacity_v1(uuid,uuid,uuid[],text)', current_user, 'resto_service_writer,rm015_public_writer'),
      ('private.rm_release05_confirm_qa_v1(uuid,uuid,uuid[],text)', current_user, 'resto_service_writer,rm015_public_writer'),
      ('private.rm_release05_qa_enabled_v1(uuid)', current_user, 'resto_service_writer,rm015_public_writer'),
      ('private.rm_release05_same_service_v1(uuid,timestamptz,timestamptz,timestamptz)', current_user, 'resto_service_writer'),
      ('public.rm_release05_install_v1(text,uuid,uuid,uuid[])', 'resto_service_writer', 'authenticated'),
      ('private.rm_release05_guard_install_v1()', 'resto_service_writer', ''),
      ('private.rm_release05_keep_promise_v1()', 'resto_service_writer', '')
    ) expected(signature, owner, grantees)
    left join pg_proc p on p.oid = to_regprocedure(expected.signature)
    where p.proowner is distinct from expected.owner::regrole
      or coalesce((select string_agg(a.grantee::regrole::text, ',' order by a.grantee::regrole::text collate "C")
        from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee <> p.proowner), '')
        is distinct from expected.grantees
      or exists (select from aclexplode(p.proacl) a where a.grantee <> p.proowner
        and (a.is_grantable or a.grantor <> p.proowner))
  ) or exists (
    select from (values
      ('private.rm_release05_qa_control', ''),
      ('private.rm_release05_capacity_commitments', 'resto_service_writer:INSERT,resto_service_writer:SELECT,rm015_public_writer:INSERT,rm015_public_writer:SELECT')
    ) expected(relation, grants)
    left join pg_class c on c.oid = to_regclass(expected.relation)
    where c.relowner is distinct from current_user::regrole or not c.relrowsecurity or c.relforcerowsecurity
      or coalesce((select string_agg(a.grantee::regrole::text || ':' || a.privilege_type, ','
        order by a.grantee::regrole::text collate "C", a.privilege_type)
        from aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a where a.grantee <> c.relowner), '')
        is distinct from expected.grants
      or exists (select from aclexplode(c.relacl) a where a.grantee <> c.relowner
        and (a.is_grantable or a.grantor <> c.relowner))
  ) or exists (
    select from unnest(array['anon','authenticated','service_role']) role_name
    cross join pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public','private') and starts_with(p.proname, 'rm_release05_')
      and has_function_privilege(role_name,p.oid,'EXECUTE')
        is distinct from (role_name = 'authenticated' and n.nspname = 'public'
          and p.proname = 'rm_release05_install_v1')
  ) or exists (
    select from unnest(array['anon','authenticated','service_role']) role_name
    where has_table_privilege(role_name,'private.rm_release05_qa_control',
          'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      or has_table_privilege(role_name,'private.rm_release05_capacity_commitments',
          'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
  ) then
    raise exception 'RM05: propriétaire, ACL ou RLS inattendu sur un objet installé';
  end if;`;

function postflight(install) {
  return `do $rm05_postflight$
begin
  if current_user <> session_user
    or ${schemaAcl} is distinct from current_setting('restomanager.rm05_schema_acl_before')::jsonb
    or ${legacyMetadata} is distinct from current_setting('restomanager.rm05_legacy_before')::jsonb then
    raise exception 'RM05: rôle de session, ACL ou propriétaire historique modifié';
  end if;
${install ? installedObjects + '\n' + inactive : ''}
end
$rm05_postflight$;`;
}

function assemble(read) {
  const [capacity, rawChannels, rawInstallation] = pinned(read, proposals);
  const channelStaff = 'execute replace(original,anchor,hook||anchor);';
  const channels = replaceOnce(
    replaceOnce(rawChannels, channelStaff + "\n\n  target := 'private.rm015_commit",
      asOwner(channelStaff, 'resto_service_writer') + "\n\n  target := 'private.rm015_commit"),
    'execute replace(original,anchor,hook||anchor);\nend',
    asOwner(channelStaff, 'rm015_public_writer') + '\nend'
  );
  const ownerBlock = rawInstallation.match(/do \$owner\$[\s\S]*?\$owner\$;\n/)[0];
  const syncAnchor = "execute replace(definition,anchor,'return jsonb_build_object('||hook||'''revision'',');";
  const installation = replaceOnce(
    replaceOnce(rawInstallation, ownerBlock, ''),
    'do $sync$',
    transfers.map(fn => `alter function ${fn} owner to resto_service_writer;`).join('\n') + '\n\ndo $sync$'
  );
  return transaction(preflight(true), capacity, schemaCreate(true), channels,
    replaceOnce(installation, syncAnchor, asOwner(syncAnchor, 'resto_service_writer')),
    schemaCreate(false), postflight(true));
}

function assembleRollback(read) {
  const [rawInstallation, rawChannels, capacity] = pinned(read, rollbacks);
  const syncRestore = rawInstallation.match(/execute split_part\(definition,[\s\S]*?;/)[0];
  let installation = replaceOnce(rawInstallation, 'end $$;', inactive + '\nend $$;');
  installation = replaceOnce(installation, syncRestore, asOwner(syncRestore, 'resto_service_writer'));
  for (const fn of transfers) {
    installation = replaceOnce(installation, `drop function ${fn};`,
      `set local role resto_service_writer;\ndrop function ${fn};\nreset role;`);
  }
  const channels = replaceOnce(
    replaceOnce(rawChannels, '    execute split_part(definition,',
      "    if target = 'private.rm015_commit(uuid,jsonb)'::regprocedure then\n"
      + "      execute 'set local role rm015_public_writer';\n"
      + "    else\n      execute 'set local role resto_service_writer';\n    end if;\n"
      + '    execute split_part(definition,'),
    '  end loop;', "    execute 'reset role';\n  end loop;"
  );
  return transaction(preflight(false), schemaCreate(true), installation, channels, capacity,
    schemaCreate(false), postflight(false));
}

// Negative control on disposable PostgreSQL only. Preserve the old SQL bytes.
function assembleOriginal(read) {
  return [
    'begin;',
    "set local lock_timeout = '2s';",
    "set local statement_timeout = '30s';",
    ...pinned(read, proposals),
    'do $rm05_stage_off$',
    'begin',
    '  if exists (select 1 from private.rm_release05_qa_control)',
    '     or exists (select 1 from private.rm_release05_capacity_commitments) then',
    "    raise exception 'RM05: staging non vide, annulation du paquet';",
    '  end if;',
    'end',
    '$rm05_stage_off$;',
    'commit;',
    ''
  ].join('\n');
}

if (require.main === module) {
  const [operation, directory] = process.argv.slice(2);
  if (operation === 'check' && !directory) {
    process.stdout.write(['begin read only;', 'set local search_path = pg_catalog;',
      preflight(true, false), 'rollback;', ''].join('\n'));
  } else {
    if (!directory || !['install', 'uninstall'].includes(operation)) {
      throw Error('Usage: node rm-release-05-staging-package.cjs check | install|uninstall <répertoire des propositions épinglées>');
    }
    const read = name => readFileSync(path.join(directory, name), 'utf8');
    process.stdout.write(operation === 'install' ? assemble(read) : assembleRollback(read));
  }
}

module.exports = {assemble, assembleRollback, assembleOriginal};
