'use strict';
const fs=require('node:fs');
const {createHash}=require('node:crypto');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const manifest=require('../docs/releases/RMRELEASE05A_PORTAL_MANIFEST_20261220.json');
const assets=require('../scripts/public-connected-assets.cjs');
const read=file=>fs.readFileSync(file,'utf8');
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');

test('05A: all portal deployment assets are allowed, present and pinned',()=>{
  const files=JSON.parse(read(manifest.portalAllowlist));
  assert.deepEqual(files,[...assets.root,...assets.reservation.map(file=>'reservation/'+file)].sort());
  assert.deepEqual(Object.keys(manifest.portalAssets).sort(),files);
  for(const file of files) assert.equal(sha(file),manifest.portalAssets[file],file);
  for(const [file,expected] of Object.entries(manifest.protectedProductionFiles)) assert.equal(sha(file),expected,file);
  assert.equal(manifest.supabaseMigrationRequired,false);
});
test('05A: live host and strict CSP are unchanged, demo has no connected runtime',()=>{
  const runtime=JSON.parse(read('reservation/runtime.json'));
  const live=read('reservation/live.html'),demo=read('reservation/index.html');
  assert.equal(runtime.channel,'production');
  assert.ok(live.includes('connect-src \'self\' '+runtime.allowedApiOrigin+' https://challenges.cloudflare.com;'));
  assert.ok(live.includes('form-action \'none\''));
  assert.doesNotMatch(live,/lykoybacslvmhtzftqsf|Recette DEV|Emails désactivés/);
  assert.doesNotMatch(demo,/runtime\.json|live\.mjs|supabase\.co/);
  assert.match(demo,/démonstration/i);
});
