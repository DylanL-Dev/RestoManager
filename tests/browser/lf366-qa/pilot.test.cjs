'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const {spawnSync} = require('node:child_process');
const {stepPayload, frame, deadline, safeEvent, protectedInputs} = require('./pilot-contract.cjs');
const G = require('./guard.cjs');
const {render} = require('./render-sql.cjs');
const uid = number => `6a760000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const ids = {RA: uid(1), RB: uid(2), RC: uid(3)};
const tables = {TA: uid(4), TA2: uid(5), TB: uid(6), TC: uid(7)};
const reference = {address:'2026-12-26:dinner', ranks:['rang-a','rang-b'], tables, reservations:ids,
  start:'2026-12-26T18:00:00Z', end:'2026-12-26T20:00:00Z'};

test('payloads exacts par étape, profil, action, rang et version', () => {
  const ctx = {...reference, prefix:'QA366-123-1', profiles:{A:{id:uid(8),role:'server',pin:'0001'}},
    posts:{P1:{credential:'e'.repeat(64),code:'c'.repeat(64),token:'f'.repeat(64),
      versions:new Map([[ids.RA,uid(18)]])}}};
  assert.deepEqual(stepPayload('create',ctx,'A'),{operation:'create-profile',name:'QA366-123-1-A',role:'server',pin:'0001'});
  assert.deepEqual(stepPayload('rank-a',ctx,'A'),{operation:'assign-rank',id:uid(8),rank:'rang-a',address:ctx.address});
  assert.deepEqual(stepPayload('ranks-on',ctx),{operation:'work-policy-set-ranks',settings:{ranksEnabled:true}});
  assert.deepEqual(stepPayload('allergies-off',ctx,'A'),{operation:'work-policy-set-permissions',id:uid(8),settings:{workWithoutRank:true,allergiesAllowed:false}});
  assert.deepEqual(stepPayload('reinforce-b',ctx,'A'),{operation:'work-policy-set-reinforcement',id:uid(8),settings:{rankId:'rang-b',service:ctx.address,minutes:15}});
  assert.equal(stepPayload('accompany',ctx,'P1','RA').version,uid(18));
  assert.throws(()=>stepPayload('install',ctx,'P1','RC'));
  assert.throws(()=>stepPayload('accompany',ctx,'P2','RA'));
  assert.throws(()=>stepPayload('assign-anything',ctx,'A'));
  assert.throws(()=>stepPayload('create',ctx,'outside'));
});

test('service actuel et durée réelle bornée, sans attente de quinze minutes', () => {
  const serverAt = '2026-12-26T19:48:00Z';
  assert.deepEqual(frame(reference, {day:'2026-12-26',key:'dinner',from:reference.start,to:reference.end},serverAt),
    {end:Date.parse(reference.end),remaining:12*60_000});
  assert.throws(()=>frame(reference,{day:'2026-12-26',key:'lunch',from:reference.start,to:reference.end},serverAt));
  assert.throws(()=>frame(reference,{day:'2026-12-26',key:'dinner',from:reference.start,to:reference.end},reference.end));
  assert.equal(deadline(reference,'2026-12-26T19:59:05Z',serverAt,'2026-12-26T19:47:00Z'),false);
  assert(deadline(reference,reference.end,serverAt,'2026-12-26T19:47:00Z'));
  assert(!deadline(reference,'2026-12-26T20:01:00Z',serverAt,'2026-12-26T19:47:00Z'));
  assert(deadline(reference,'2026-12-26T19:25:00Z','2026-12-26T19:10:02Z','2026-12-26T19:09:59Z'));
});

test('journal par liste blanche et aucune activation implicite', () => {
  const event = safeEvent('acquire','observed',{ref:'RA',version:uid(18),revision:'88',secret:'secret',token:'token',pin:'0001'});
  assert.deepEqual(event,{stage:'acquire',verdict:'observed',ref:'RA',version:uid(18),revision:'88'});
  assert.throws(()=>safeEvent('acquire','observed',{ref:'RA',version:'secret'}));
  assert.throws(()=>protectedInputs({},{}));
  const env={RM366_QA_LIVE:'1',GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:'DylanL-Dev/RestoManager',
    GITHUB_REF:G.PROTECTED_REF,GITHUB_SHA:'a'.repeat(40),GITHUB_RUN_ID:'123',GITHUB_RUN_ATTEMPT:'1',
    RM366_QA_ENVIRONMENT:'rm-qa-render-dev'};
  const config={...reference,repository:env.GITHUB_REPOSITORY,environment:env.RM366_QA_ENVIRONMENT,
    runnerRef:env.GITHUB_REF,approvedRunnerSha:env.GITHUB_SHA,run:'123',attempt:'1',tenant:G.TENANT,backend:G.BACKEND,
    productSha:'d'.repeat(40),edgeVersion:'fixture-version-1',managerDeploys:['deploy-1','deploy-2'],stationDeploy:'deploy-3',
    armedAt:'2026-12-26T19:05:00Z',lf405Before:true,armReceipt:'b'.repeat(64)};
  assert.equal(protectedInputs(env,config).attempt,'1');
  for(const [key,value] of [['GITHUB_REF','refs/heads/main'],['GITHUB_RUN_ATTEMPT','2'],['GITHUB_SHA','f'.repeat(40)]]) {
    assert.throws(()=>protectedInputs({...env,[key]:value},config));
  }
  assert.throws(()=>protectedInputs(env,{...config,tenant:uid(99)}));
});

test('entrée sans armer et self-test accessibles sans Playwright ni réseau', () => {
  const driver = require.resolve('./qa366-hosted.cjs');
  const denied = spawnSync(process.execPath,[driver],{encoding:'utf8',env:{}});
  assert.equal(denied.status,1);
  assert.match(denied.stderr,/prévol du lanceur/);
  const local = spawnSync(process.execPath,[driver,'--self-test'],{encoding:'utf8',env:{}});
  assert.equal(local.status,0,local.stderr);
  assert.match(local.stdout,/réseau désactivé/);
});

test('rendu SQL hors ligne, phases et confirmation distincte pour les audits', () => {
  const input={...reference,tenant:G.TENANT,backend:G.BACKEND,run:'123',attempt:'1',
    productSha:'a'.repeat(40),confirm:'QA366/123/1/arm',token:'never-render-this'};
  const sql=render('arm',input);
  assert.match(sql,/"phase":"arm"/);
  assert.doesNotMatch(sql,/QA366_INPUT\$\{\}|never-render-this|\\gset/);
  assert.throws(()=>render('clean',input));
  assert.throws(()=>render('archive-for-physical-rollback',input));
  assert.throws(()=>render('arm',{...input,address:'$QA366_INPUT$'}));
  assert.match(sql,/if phase='archive-for-physical-rollback' then[\s\S]*delete from employee_isolation_private\.lf366_work_audit/);
  assert.doesNotMatch(sql,/delete from employee_isolation_private\.employee_actions/);
});

test('manifeste #366 inactif et identité de publication PWA concordante', () => {
  const fs=require('node:fs'),path=require('node:path');
  const root=path.resolve(__dirname,'../../..');
  const release=JSON.parse(fs.readFileSync(path.join(root,'app-release.json'),'utf8'));
  const html=fs.readFileSync(path.join(root,'v3-connected.html'),'utf8');
  assert.deepEqual(release.candidate,{version:'2026.12.26-lf366-rangs-facultatifs-dev',status:'validation-required',activation:'inactive-by-default'});
  assert.equal(release.currentVersion,release.releases[0].version);
  assert.equal(release.currentVersion,html.match(/<meta name="restomanager-version" content="([^"]+)">/)[1]);
  assert(release.releases[0].changes.some(change=>change.includes(release.candidate.version)));
});

// Regression at the real postgres.js 3.4.7 binding site: the server infers
// jsonb for a direct ::jsonb cast, whose driver serializer JSON.stringifies.
// Force the already-serialized string to text first, then parse exactly once.
test('Edge work-policy JSONB uses a single serialization and exact text cast', () => {
  const index=require('node:fs').readFileSync(require('node:path').join(__dirname,'../../../supabase/functions/rm-employee/index.ts'),'utf8');
  const unsafe='\${JSON.stringify(settings)}::jsonb', exact='\${JSON.stringify(settings)}::text::jsonb';
  assert.equal(index.split(exact).length,2);
  assert.equal(index.includes(unsafe),false);
  for(const settings of [{},{ranksEnabled:false},{workWithoutRank:true,allergiesAllowed:false},{rankId:'rang-a',service:'2026-12-27:dinner',minutes:15}]){
    const text=JSON.stringify(settings);
    assert.equal(typeof JSON.parse(JSON.stringify(text)),'string','old jsonb serializer re-encodes text');
    assert.deepEqual(JSON.parse(text),settings,'explicit text parameter parses once');
  }
});
