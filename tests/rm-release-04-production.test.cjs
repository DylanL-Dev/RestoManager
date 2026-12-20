'use strict';
// RM-RELEASE-04 — invariants of the production package (copied into tests/ of the V3/MAIN package by
// scripts/build-rm-release-04-frontend.cjs). Runs with `npm test`, hence in MAIN's release guard.
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict'),test=require('node:test');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');
const exists=name=>fs.existsSync(path.join(root,name));
const switchOn=/document\.querySelector\('meta\[name="restomanager-coupdefeu"\]'\)\?\.content==='on'/;

test('RM-RELEASE-04 : canal, version, cache PWA et origine Supabase de production',()=>{
 const html=read('v3-connected.html'),sw=read('sw.js'),release=JSON.parse(read('app-release.json'));
 assert.equal(release.channel,'main');
 assert.equal(release.currentVersion,require('../docs/releases/RMRELEASE05A1_RELEASE_MANIFEST_20261220.json').version);
 assert.equal(release.releases[0].version,release.currentVersion);
 assert.ok(html.includes(`<meta name="restomanager-version" content="${release.currentVersion}">`));
 const tag='20261205-rmrelease04'; // Le moteur historique n’est pas republié par 05A.
 assert.ok(html.includes(`src="reservation-engine.js?v=${tag}"`));
 assert.ok(html.includes('<meta name="restomanager-channel" content="main"><meta name="restomanager-coupdefeu" content="on">'));
 assert.ok(sw.includes(`const CACHE='restomanager-shell-${release.currentVersion}';`));
 assert.match(html,/connect-src 'self' https:\/\/tnsrkargogckgtsxipwd\.supabase\.co wss:\/\/tnsrkargogckgtsxipwd\.supabase\.co;/);
 for(const file of ['v3-connected.html','sw.js','v3-connected-auth.js','service-v3-screens.js','v3-supabase-booking.js','restomanager-env.js'])
  assert.doesNotMatch(read(file),/lykoybacslvmhtzftqsf/,file);
});

test('RM-RELEASE-04 : la simulation n\'est ni livrée, ni chargeable, ni mise en cache',async()=>{
 assert.equal(exists('service-v3-express-simulation.mjs'),false);
 const sw=read('sw.js');
 assert.match(sw,/const cacheSimulation=!CACHE\.endsWith\('-main'\)&&/);
 assert.match(sw,/if\(url\.pathname===SIMULATION&&!cacheSimulation\)return;/);
 assert.ok(/const CACHE='[^']+-main';/.test(sw));
 const {allowsExpressSimulation}=await import(pathToFileURL(path.join(root,'service-v3-express-data.mjs')).href);
 const page=(channel,hostname)=>({document:{querySelector:()=>({content:channel})},location:{hostname}});
 for(const hostname of ['dylanl-dev.github.io','localhost','127.0.0.1','restomanager-v3-supabase-integration.onrender.com'])
  assert.equal(allowsExpressSimulation(page('main',hostname)),false,hostname);
});

test('RM-RELEASE-04 : activation par interrupteur de page ET capacité serveur, jamais par le nom d\'hôte',()=>{
 const screens=read('service-v3-screens.js'),booking=read('v3-supabase-booking.js');
 assert.doesNotMatch(screens,/onrender|localhost|127\\\.0\\\.0\\\.1|location\.hostname/);
 assert.match(screens,switchOn);
 assert.match(screens,/window\.RestoServiceCapabilities\?\.express_service!==1/);
 const gate=booking.match(/const expressService=\(\)=>[^\n]+/)[0];
 assert.match(gate,switchOn);
 assert.match(gate,/window\.RestoServiceCapabilities\?\.express_service===1;$/);
 assert.doesNotMatch(gate,/allowsExpressSimulation/);
});

test('RM-RELEASE-04 : toutes les ressources de la page, des modules et de la PWA existent',()=>{
 const html=read('v3-connected.html');
 const local=[...html.matchAll(/(?:src|href)="([^"#:]+\.(?:js|mjs|css))(?:\?[^"]*)?"/g)].map(m=>m[1]);
 for(const file of ['rm-coupdefeu.css','rm-coupdefeu.js'])assert.ok(local.includes(file),file);
 for(const file of local)assert.ok(exists(file),file);
 for(const module of ['service-v3-express.mjs','service-v3-express-data.mjs','placement-express-adapter.mjs','placement-gateway.js','v3-supabase-booking.js','v3-connected-auth.js','service-v3-screens.js']){
  const source=read(module);
  const targets=[...source.matchAll(/(?:from\s+|import\(\s*(?:new URL\()?)'\.\/([^'?]+)\?v=/g)].map(m=>m[1]).filter(name=>name!=='service-v3-express-simulation.mjs');
  for(const target of targets)assert.ok(exists(target),module+' → '+target);
 }
 const shell=JSON.parse(read('sw.js').match(/^const SHELL=(\[[^\n]*\])\.map/m)[1]);
 for(const file of shell)assert.ok(exists(file.split('?')[0]),'PWA '+file);
 for(const asset of [...html.matchAll(/(?:src|href)="([^"]+[?]v=05a-ui1)"/g)].map(m=>m[1]))assert.ok(shell.includes(asset),'PWA URL exacte : '+asset);
 for(const asset of ['service-v3-express.css?v=05a-ui1','service-v3-express.mjs?v=05a-ui1'])assert.ok(shell.includes(asset),'PWA Express URL exacte : '+asset);
 for(const file of ['rm-coupdefeu.css','rm-coupdefeu.js','service-v3-express.mjs','service-v3-express-data.mjs','service-v3-express.css','placement-express-adapter.mjs','placement-gateway.js'])
  assert.ok(shell.includes(file),'PWA '+file);
});
