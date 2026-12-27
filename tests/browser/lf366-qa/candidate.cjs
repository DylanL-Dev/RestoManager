'use strict';

// Read Git objects only. --manifest emits the paths and byte hashes needed by
// the operator to compare the three authorized DEV origins in a later run.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const path = require('node:path').posix;
const {CANDIDATE, DEV, PRODUCT_TREE, MANAGERS, STATION} = require('./guard.cjs');
const PREVIOUS = '459a740aa4863cdaccd85efd0fcec6d9bb966dd9';
const FEATURE = '16b6418ad9f33701822781e06f92c20debc3e8ad';
const INTEGRATION = '99a195273938c55ad8d7f51d6fc76768577cea05';
const GUARDS = '0e89d967564301cd406a956e0eeb53592b12b813';
const git = (...args) => execFileSync('git', args, {cwd: `${__dirname}/../../..`});
const value = (...args) => git(...args).toString().trim();
const blob = (ref, file) => git('show', `${ref}:${file}`);
const source = (ref, file) => blob(ref, file).toString();
const list = (...args) => value(...args).split('\n').filter(Boolean);
const digest = buffer => createHash('sha256').update(buffer).digest('hex');

assert.equal(value('rev-parse', `${DEV}^{tree}`), value('rev-parse', `${PREVIOUS}^{tree}`));
assert.equal(value('rev-parse', `${INTEGRATION}^{tree}`), PRODUCT_TREE);
assert.equal(value('rev-parse', `${CANDIDATE}^{tree}`), PRODUCT_TREE);
assert.equal(value('show', '-s', '--format=%P', INTEGRATION), `${CANDIDATE} ${DEV}`);
assert.equal(value('show', '-s', '--format=%P', CANDIDATE), FEATURE);
assert.equal(value('show', '-s', '--format=%P', FEATURE), PREVIOUS);
assert.equal(list('diff-tree', '--no-commit-id', '--name-only', '-r', DEV).length, 49);
const files = list('diff', '--name-only', DEV, INTEGRATION);
assert.equal(files.length, 36);
assert.deepEqual(files, list('diff', '--name-only', PREVIOUS, CANDIDATE));
assert.equal(value('diff', '--name-only', DEV, INTEGRATION, '--', '.github/workflows', 'supabase/migrations',
  'supabase/proposals/rm-lf-ops-p0-accompagne', 'app-release.json'), '');
const inherited = require('node:fs').readFileSync(`${__dirname}/qa407-guard.cjs`);
assert.deepEqual(inherited, blob(GUARDS, 'tests/browser/lf405-qa/qa407-guard.cjs'));
const sw = source(INTEGRATION, 'sw.js');
const imports = sw.match(/const DEV_RELEASE_IMPORTS=\[([\s\S]*?)\]/)?.[1];
assert.ok(imports);
const entries = [...imports.matchAll(/"([^"\n]+\?v=[^"\n]+)"/g)].map(match => match[1]);
const versioned = entries.filter(entry => entry.endsWith('lf366-policy1'));
assert.equal(versioned.length, 17);
assert.equal(new Set(versioned).size, 17);
assert.match(sw, /const CACHE='[^']*-lf405-claim1-lf366-policy1';/);
assert.ok(sw.includes('(?:^|-)lf366-policy1)$/.test') && sw.includes('return exact||Response.error();'));
const references = new Set();
for (const file of files.filter(name => /\.(?:mjs|js|html)$/.test(name) && !name.startsWith('tests/') && name !== 'sw.js')) {
  const content = source(INTEGRATION, file);
  for (const [, ref] of content.matchAll(/["']([.\w/-]+\?v=[.\w-]*lf366-policy1)["']/g)) {
    const resolved = path.normalize(ref.startsWith('.') ? path.join(path.dirname(file), ref) : ref);
    references.add(resolved);
  }
}
assert.deepEqual([...references].sort(), [...versioned].sort());
const versionedAssets = versioned.sort().map(ref => ({path: `/${ref}`, sha256: digest(blob(INTEGRATION, ref.split('?')[0]))}));
const released = value('rev-parse', 'HEAD');
git('merge-base', '--is-ancestor', INTEGRATION, released);
const productPaths = ['employee-station.html', 'v3-connected.html', 'sw.js', 'app-release.json'];
const {verifyReconciled,LOT0}=require('./reconciled-candidate.cjs');
verifyReconciled(`${__dirname}/../../..`,released);
const inventory = [...productPaths.map(file => ({path: `/${file}`, sha256: digest(blob(released, file))})), ...versionedAssets,
  {path:`/${LOT0}`,sha256:digest(blob(released,LOT0.split('?')[0]))}];
const edge = ['supabase/functions/rm-employee/index.ts', 'supabase/functions/_shared/rm-employee-gateway.mjs'];
const oldJson='${JSON.stringify(settings)}::jsonb', exactJson='${JSON.stringify(settings)}::text::jsonb';
const originalEdge=source(INTEGRATION,edge[0]);
assert.equal(originalEdge.split(oldJson).length,2);
assert.equal(digest(blob(released,edge[0])),'9dfe8ea86edc1b84543b428e5cb0b390223fdff837e7bb4889cf5c55bc660c24','exact transport JSONB and bounded connection admission');
assert.deepEqual(blob(released,edge[1]),blob(INTEGRATION,edge[1]));
const sql = ['PROPOSAL', 'ROLLBACK'].map(kind => `supabase/proposals/rm-release-05-employee-isolation/employee-optional-ranks-v1.${kind}.sql`);
const releases = JSON.parse(source(released, 'app-release.json'));
const manifest = {dev: DEV, candidate: CANDIDATE, integration: INTEGRATION, productTree: PRODUCT_TREE, productSha: released,
  releaseLabel: releases.currentVersion, candidateRelease: releases.candidate ?? null,
  managerOrigins: [...MANAGERS], stationOrigin: STATION, assets: inventory,
  files: [...edge, ...sql].map(file => ({file, sha256: digest(blob(file===edge[0]?released:INTEGRATION, file))}))};
if (process.argv.includes('--manifest')) console.log(JSON.stringify(manifest, null, 2));
else console.log('PASS Git : 49 blobs #405, 36 fichiers #366, zéro différence candidat/raccord et 17 URLs PWA exactes');
