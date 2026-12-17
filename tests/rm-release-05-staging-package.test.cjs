'use strict';

const fs = require('node:fs');
const t = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const packager = require('./browser/rm-release-05-staging-package.cjs');

const fixtures = process.env.RM05_SQL_FIXTURES;
const read = name => fs.readFileSync(path.join(fixtures, name), 'utf8');

t('packages the pinned proposals in one bounded transaction with activation off', () => {
  const sql = packager.assemble(read);
  assert.deepEqual(sql.match(/^(begin|commit|rollback);$/gmi), ['begin;', 'commit;']);
  assert.match(sql, /set local lock_timeout = '2s'/);
  assert.match(sql, /set local statement_timeout = '30s'/);
  assert.ok(sql.indexOf('create table private.rm_release05_capacity_commitments')
    < sql.indexOf('create table private.rm_release05_qa_control'));
  assert.ok(sql.indexOf('grant execute on function public.rm_release05_install_v1')
    < sql.indexOf('alter function public.rm_release05_install_v1'));
  assert.match(sql, /if exists \(select 1 from private\.rm_release05_qa_control\)/);
  assert.throws(() => packager.assemble(name => read(name).replace('lock_timeout','different_name')), /Divergence/);
});

t('packages the pinned rollback in one bounded transaction and balances schema CREATE', () => {
  for (const sql of [packager.assemble(read), packager.assembleRollback(read)]) {
    assert.deepEqual(sql.match(/^(begin|commit|rollback);$/gmi), ['begin;', 'commit;']);
    const grants = [...sql.matchAll(/^grant create on schema (\w+) to (\w+);$/gm)].map(([,schema,role]) => [schema,role]);
    const revokes = [...sql.matchAll(/^revoke create on schema (\w+) from (\w+) restrict;$/gm)].map(([,schema,role]) => [schema,role]);
    assert.deepEqual(grants, [['public','resto_service_writer'],['private','resto_service_writer'],['private','rm015_public_writer']]);
    assert.deepEqual(revokes, grants);
    assert.doesNotMatch(sql, /^(grant|revoke) \w+ (to|from) /gmi);
  }
  assert.throws(() => packager.assembleRollback(name => read(name) + '\n'), /Divergence/);
});

t('offline CLI emits the same installers and uninstallers as the database proof', () => {
  const entry = require.resolve('./browser/rm-release-05-staging-package.cjs');
  for (const [command, build] of [['install',packager.assemble],['uninstall',packager.assembleRollback]]) {
    assert.equal(execFileSync(process.execPath,[entry,command,fixtures],{encoding:'utf8'}), build(read));
  }
});
