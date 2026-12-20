'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto');
const release05a=require('../docs/releases/RMRELEASE05A_RELEASE_MANIFEST_20261220.json');
const release05a1=require('../docs/releases/RMRELEASE05A1_RELEASE_MANIFEST_20261220.json');
const portal05a=require('../docs/releases/RMRELEASE05A_PORTAL_MANIFEST_20261220.json');
const manifest=JSON.parse(fs.readFileSync('docs/releases/RMRELEASE04_RELEASE_MANIFEST_20261205.json'));
test('RM-015.11 production: reviewed connection files and dependency lock stay immutable',()=>{
 for(const [file,expected] of Object.entries(manifest.protected_production_files))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),release05a1.reviewedChanges[file]?.after??release05a.reviewedChanges[file]?.after??expected,file);
 const environment=fs.readFileSync('restomanager-env.js','utf8');
 assert.match(environment,/location\.origin!=="https:\/\/dylanl-dev\.github\.io"/);
 assert.match(environment,/https:\/\/tnsrkargogckgtsxipwd\.supabase\.co/);
 assert.match(environment,/sb_publishable_/);
 assert.doesNotMatch(environment,/lykoybacslvmhtzftqsf|sb_secret_|service_role/i);
 assert.equal(JSON.parse(fs.readFileSync('package.json')).devDependencies['@supabase/supabase-js'],'2.57.0');
});
test('RM-015.10 production: opened portal, version and all offline dependencies agree',()=>{
 const release=JSON.parse(fs.readFileSync('app-release.json')),html=fs.readFileSync('v3-connected.html','utf8'),sw=fs.readFileSync('sw.js','utf8');
 assert.equal(release.channel,'main');assert.equal(release.currentVersion,release05a1.version);
 assert.ok(html.includes('name="restomanager-channel" content="main"'));assert.ok(html.includes('name="restomanager-version" content="'+release.currentVersion+'"'));
 assert.equal(release.releases.some(r=>r.version==='2026.11.16-rm014'),false,'DEV-only release must not be invented in production history');
 const resources=JSON.parse(sw.match(/const SHELL=(\[.*?\])\.map/)[1]);assert.ok(resources.includes('restomanager-env.js'),'PROD environment must be cached for staff PWA');
 for(const file of resources)assert.ok(fs.existsSync(file.split('?')[0]),'Missing offline dependency: '+file);
 const portal=JSON.parse(fs.readFileSync('reservation/runtime.json','utf8'));
 assert.equal(portal.schema,1);assert.equal(portal.channel,'production');
 assert.equal(portal.projectRef,'tnsrkargogckgtsxipwd');
 assert.equal(portal.activated,true);assert.equal(portal.api,'https://tnsrkargogckgtsxipwd.supabase.co/functions/v1/rm015-public');assert.equal(portal.allowedApiOrigin,'https://tnsrkargogckgtsxipwd.supabase.co');assert.equal(portal.turnstileSiteKey,'0x4AAAAAAGLm9RaVvyWg-GtY');assert.equal(manifest.emailDeliveryEnabled,false);
 assert.equal(portal.publicOrigin,'https://dylanl-dev.github.io');
 assert.match(html,/name="restomanager-public-portal" content="open"/);
 for(const [file,expected] of Object.entries(manifest.runtime))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),release05a1.reviewedChanges[file]?.after??release05a.reviewedChanges[file]?.after??portal05a.portalAssets[file]??expected,file);
 for(const [file,expected] of Object.entries(manifest.promoted_assets))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),release05a1.reviewedChanges[file]?.after??release05a.reviewedChanges[file]?.after??portal05a.portalAssets[file]??expected,'promoted asset '+file);
 // RM-RELEASE-04 : migration consolidée requise, versionnée et vérifiée par empreinte.
 assert.equal(manifest.supabaseMigrationRequired,true);
 assert.equal(crypto.createHash('sha256').update(fs.readFileSync(manifest.supabaseMigration.file)).digest('hex'),manifest.supabaseMigration.sha256);
 assert.equal(manifest.activationSettingsUnchanged,true);
});
