'use strict';
// RM-RELEASE-04 — build the targeted V3/MAIN frontend package for Coup de feu in a disposable folder.
// Base: the MAIN tree (git archive). Added/replaced: the reviewed Coup de feu files from DEV.
// Adapted for production: explicit page switch + server capability, PROD CSP and routing kept from MAIN,
// simulation excluded. Reads git objects only: no network, no push, no change to any branch.
//
//   node scripts/build-rm-release-04-frontend.cjs --out <empty dir> [--main origin/main]
//        [--dev origin/feature/v3-supabase-full-clone] [--v3 origin/RestoManager-V3] [--version 2026.12.05-rmrelease04-main] [--date 2026-12-05]
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');

const root=path.resolve(__dirname,'..');
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'buffer',maxBuffer:256*1024*1024});
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');

// Coup de feu files taken verbatim from DEV.
const added=['service-v3-express.mjs','service-v3-express-data.mjs','service-v3-express.css','rm-coupdefeu.js','rm-coupdefeu.css',
 'placement-express-adapter.mjs','placement-gateway.js'];
// Both availability views and the booking form use the same Paris instants (#309).
const replaced=['reservation-engine.js','smart-placement-engine.js','service-v3-quick-release.js','service-snapshot.js','service-v3-table-pressure.js'];
// DEV files adapted for production below.
const adapted=['service-v3-screens.js','v3-supabase-booking.js','sw.js'];
// Never shipped: DEV-only, or MAIN keeps its own production version.
const excluded=['service-v3-express-simulation.mjs','login.html','supabase-login.js','restomanager-env.js','reservation/runtime.json',
 'reservation/environment.mjs','service-v3.css','service-v3.html','service-connected.html','supabase-service-bridge.js','legal.html','legal.css','legal.js'];
const shellAdditions=['rm-coupdefeu.css','rm-coupdefeu.js','placement-express-adapter.mjs','placement-gateway.js',
 'service-v3-express-data.mjs','service-v3-express.css','service-v3-express.mjs'];

function once(text,from,to,label){
 const count=text.split(from).length-1;
 if(count!==1)throw Error(`${label} : motif attendu une seule fois, trouvé ${count} fois.`);
 return text.replace(from,()=>to);
}
function options(argv){
 const value=name=>{const index=argv.indexOf(name);return index>=0?argv[index+1]:undefined;};
 const result={out:value('--out'),main:value('--main')||'origin/main',dev:value('--dev')||'origin/feature/v3-supabase-full-clone',
  version:value('--version')||'2026.12.05-rmrelease04-main',date:value('--date')||'2026-12-05',v3:value('--v3')||'origin/RestoManager-V3'};
 if(!result.out)throw Error('Usage: --out <dossier vide> [--main ref] [--dev ref] [--version x-main] [--date AAAA-MM-JJ]');
 if(!/^\d{4}\.\d{2}\.\d{2}-rmrelease04-main$/.test(result.version))throw Error('Version attendue : AAAA.MM.JJ-rmrelease04-main');
 return result;
}
function shellList(sw){
 const match=sw.match(/^const SHELL=(\[[^\n]*\])\.map\(path=>ROOT\+path\);$/m);
 if(!match)throw Error('Liste SHELL introuvable dans sw.js');
 return JSON.parse(match[1]);
}

function build(argv=process.argv.slice(2)){
 const o=options(argv);
 const out=path.resolve(o.out);
 if(fs.existsSync(out)&&fs.readdirSync(out).length)throw Error('Le dossier de sortie doit être vide : '+out);
 fs.mkdirSync(out,{recursive:true});
 const mainSha=git('rev-parse',o.main).toString().trim(),devSha=git('rev-parse',o.dev).toString().trim();
 execFileSync('tar',['-x','-C',out],{input:git('archive','--format=tar',mainSha),maxBuffer:256*1024*1024});
 const fromDev=file=>git('show',`${devSha}:${file}`).toString('utf8');
 const fromMain=file=>git('show',`${mainSha}:${file}`).toString('utf8');
 const write=(file,text)=>{fs.mkdirSync(path.dirname(path.join(out,file)),{recursive:true});fs.writeFileSync(path.join(out,file),text);};
 const manifest={ticket:'RM-RELEASE-04',version:o.version,main:mainSha,dev:devSha,files:{}};
 const record=(file,origin)=>{manifest.files[file]={origin,sha256:sha(fs.readFileSync(path.join(out,file)))};};
 const tag=o.version.replace(/^(\d{4})\.(\d{2})\.(\d{2})-rmrelease04-main$/,'$1$2$3-rmrelease04');

 for(const file of [...added,...replaced]){write(file,fromDev(file));record(file,'DEV '+devSha.slice(0,7));}

 // 1. Mount: explicit page switch AND server capability, never the host name. DEV keeps its own rule.
 // The Express module version is read from the DEV screen (single occurrence), never hard-coded.
 const devScreens=fromDev('service-v3-screens.js');
 const expressVersions=[...new Set(devScreens.match(/service-v3-express\.mjs\?v=[A-Za-z0-9._-]+/g)||[])];
 if(expressVersions.length!==1)throw Error('Version DEV unique attendue pour service-v3-express.mjs : '+expressVersions.join(','));
 const expressVersion=expressVersions[0].split('?v=')[1];
 manifest.devAssets={express:expressVersion};
 const devMount="if(document.currentScript?.src&&/^(localhost|127\\.0\\.0\\.1)$|\\.onrender\\.com$/i.test(location.hostname)){\n"+
  ` import(new URL('./service-v3-express.mjs?v=${expressVersion}',document.currentScript.src))\n`+
  "  .then(({mountExpress})=>mountExpress(main,()=>TableStore.get()))\n"+
  "  .catch(error=>window.RestoErrors?.diagnostic('express-interface',error));\n}";
 const prodMount="// RM-RELEASE-04 PROD : interrupteur de page restomanager-coupdefeu=on ET capacité serveur express_service.\n"+
  "// Sans migration (ou après retour arrière), le Coup de feu ne s'affiche pas et le mode complet reste seul actif.\n"+
  "if(document.currentScript?.src&&document.querySelector('meta[name=\"restomanager-coupdefeu\"]')?.content==='on'){\n"+
  " const expressSource=document.currentScript.src;let attempts=0;\n"+
  " const mountWhenServerReady=()=>{\n"+
  "  if(window.RestoServiceCapabilities?.express_service!==1){if(++attempts<=600)setTimeout(mountWhenServerReady,1000);return;}\n"+
  `  import(new URL('./service-v3-express.mjs?v=${expressVersion}',expressSource))\n`+
  "   .then(({mountExpress})=>mountExpress(main,()=>TableStore.get()))\n"+
  "   .catch(error=>window.RestoErrors?.diagnostic('express-interface',error));\n"+
  " };\n mountWhenServerReady();\n}";
 let screens=devScreens;
 screens=once(screens,'// Express is an optional DEV presentation over the existing screen tree.\n','// Express : présentation optionnelle au-dessus de l\'arbre d\'écrans existant.\n','service-v3-screens.js commentaire');
 screens=once(screens,devMount,prodMount,'service-v3-screens.js montage');
 write('service-v3-screens.js',screens);record('service-v3-screens.js','DEV adapté PROD');

 // 2. Live writes: the same page switch replaces the DEV-only simulation guard; server capability unchanged.
 let booking=fromDev('v3-supabase-booking.js');
 booking=once(booking,"const expressService=()=>allowsExpressSimulation(window)&&window.RestoServiceCapabilities?.express_service===1;",
  "const expressService=()=>document.querySelector('meta[name=\"restomanager-coupdefeu\"]')?.content==='on'&&window.RestoServiceCapabilities?.express_service===1;",
  'v3-supabase-booking.js écritures');
 write('v3-supabase-booking.js',booking);record('v3-supabase-booking.js','DEV adapté PROD');

 // 3. PWA: DEV worker (simulation never cached with a -main cache), PROD cache name, MAIN shell + Coup de feu files.
 const devSw=fromDev('sw.js'),mainSw=fromMain('sw.js');
 const expectedShell=shellList(mainSw);
 const devShell=shellList(devSw);
 const extra=devShell.filter(file=>!expectedShell.includes(file)),missing=expectedShell.filter(file=>!devShell.includes(file));
 if(missing.length||JSON.stringify(extra.sort())!==JSON.stringify([...shellAdditions].sort()))
  throw Error('Liste PWA DEV inattendue (ajouts: '+extra.join(',')+' ; manquants: '+missing.join(',')+')');
 const sw=devSw.replace(/^const CACHE='restomanager-shell-[^']+';$/m,`const CACHE='restomanager-shell-${o.version}';`);
 if(sw===devSw||!sw.includes("const cacheSimulation=!CACHE.endsWith('-main')&&"))throw Error('sw.js DEV inattendu');
 write('sw.js',sw);record('sw.js','DEV adapté PROD');

 // 4. MAIN page: PROD CSP, routing and auth kept; Coup de feu assets, switch, versions.
 // Coup de feu asset versions are read from the DEV page (Codex may bump them), never hard-coded.
 const devHtml=fromDev('v3-connected.html');
 const devVersion=file=>{const found=[...new Set(devHtml.match(new RegExp(file.replace(/\./g,'\\.')+'\\?v=[A-Za-z0-9._-]+','g'))||[])];
  if(found.length!==1)throw Error('Version DEV unique attendue pour '+file+' : '+found.join(','));return found[0];};
 const coupDeFeuCss=devVersion('rm-coupdefeu.css'),coupDeFeuJs=devVersion('rm-coupdefeu.js');
 Object.assign(manifest.devAssets,{css:coupDeFeuCss,js:coupDeFeuJs});
 let html=fromMain('v3-connected.html');
 html=once(html,'<meta name="restomanager-version" content="2026.11.28-rmrelease03a-main">',`<meta name="restomanager-version" content="${o.version}">`,'version');
 html=once(html,'<meta name="restomanager-channel" content="main">','<meta name="restomanager-channel" content="main"><meta name="restomanager-coupdefeu" content="on">','interrupteur');
 html=once(html,'<link rel="stylesheet" href="rm-boot.css?v=1">',`<link rel="stylesheet" href="${coupDeFeuCss}">\n<link rel="stylesheet" href="rm-boot.css?v=1">`,'styles Coup de feu');
 html=once(html,'<script src="rm-ux-pack.js?v=11.1-hotfix1" defer></script>',`<script src="rm-ux-pack.js?v=11.1-hotfix1" defer></script>\n<script src="${coupDeFeuJs}" defer></script>`,'script Coup de feu');
 for(const [file,from] of [['reservation-engine.js','20261112-weekly1'],['smart-placement-engine.js','20261106-preview1'],['service-v3-quick-release.js','20261115-rm011b-midnight1'],
  ['service-v3-screens.js','20261126-rmrelease02'],['v3-supabase-booking.js','20261117-rm016-readonly'],['service-v3-table-pressure.js','20261106-pressure1']])
  html=once(html,`${file}?v=${from}"`,`${file}?v=${tag}"`,'version '+file);
 if(html.split('v3-connected-auth.js?v=20261128-rmrelease03a').length!==3)throw Error('Références v3-connected-auth.js inattendues');
 html=html.split('v3-connected-auth.js?v=20261128-rmrelease03a').join(`v3-connected-auth.js?v=${tag}`);
 if(!html.includes('https://tnsrkargogckgtsxipwd.supabase.co wss://tnsrkargogckgtsxipwd.supabase.co')||html.includes('lykoybacslvmhtzftqsf'))
  throw Error('CSP PROD absente du paquet');
 write('v3-connected.html',html);record('v3-connected.html','MAIN adapté');

 let auth=fromMain('v3-connected-auth.js');
 auth=once(auth,"service-snapshot.js?v=20261118-rm0152'",`service-snapshot.js?v=${tag}'`,'v3-connected-auth.js instantané');
 write('v3-connected-auth.js',auth);record('v3-connected-auth.js','MAIN adapté');

 const release=JSON.parse(fromMain('app-release.json'));
 if(release.channel!=='main')throw Error('app-release.json MAIN attendu');
 release.currentVersion=o.version;
 release.releases.unshift({version:o.version,date:o.date,title:'Le mode Coup de feu arrive en service',
  changes:[
   'Le Restaurant dispose d’un mode Coup de feu pour installer rapidement les arrivées, les passages et les groupes jusqu’à quatre tables, avec une confirmation explicite en cas de conflit de chambre.',
   'Les tables se libèrent en un geste, avec annulation possible, et chaque placement est tracé avec son auteur.',
   'La recherche retrouve un client par nom, chambre ou table, y compris les clients déjà installés, dont la fiche reste modifiable.',
   'Le mode complet reste disponible à tout moment et partage les mêmes règles de conflit et de verrouillage. Les disponibilités tiennent compte de minuit et des changements d’heure.'
  ],
  impact:'Livraison accompagnée d’une migration de base de données autorisée séparément. Aucune réservation existante n’est modifiée. Le Coup de feu ne s’affiche que lorsque le serveur l’a activé ; sans cela, l’application fonctionne comme aujourd’hui. La simulation reste réservée à l’environnement de test.',
  requiresReload:true});
 write('app-release.json',JSON.stringify(release,null,2)+'\n');record('app-release.json','MAIN adapté');

 // 5. MAIN release tests: RM-RELEASE-03 A excluded Express; RM-RELEASE-04 supersedes that clause.
 let t03=fromMain('tests/rm-release-03a-production.test.cjs');
 t03=once(t03,'v3-connected-auth\\.js\\?v=20261128-rmrelease03a">/);\n assert.match(html,/<script type="module" src="v3-connected-auth\\.js\\?v=20261128-rmrelease03a"><\\/script>/);',
  `v3-connected-auth\\.js\\?v=${tag}">/);\n assert.match(html,/<script type="module" src="v3-connected-auth\\.js\\?v=${tag}"><\\/script>/);`,'test 03A version');
 t03=once(t03,"test('RM-RELEASE-03 A: production UI and PWA assets agree, Express is excluded',","test('RM-RELEASE-03 A: production UI and PWA assets agree (Express : voir RM-RELEASE-04)',",'test 03A titre');
 t03=once(t03," assert.doesNotMatch(html+sw+read('service-v3-screens.js'),/service-v3-express|rm-coupdefeu|placement-express-adapter|lykoybacslvmhtzftqsf/);\n for(const name of ['service-v3-express.mjs','service-v3-express-simulation.mjs','rm-coupdefeu.js','rm-coupdefeu.css'])\n  assert.equal(fs.existsSync(path.resolve(__dirname,'..',name)),false,name);\n",
  " // RM-RELEASE-04 : le Coup de feu est livré ; seuls la simulation et l'origine DEV restent exclues.\n assert.doesNotMatch(html+sw+read('service-v3-screens.js'),/lykoybacslvmhtzftqsf/);\n assert.equal(fs.existsSync(path.resolve(__dirname,'..','service-v3-express-simulation.mjs')),false);\n",'test 03A exclusion');
 write('tests/rm-release-03a-production.test.cjs',t03);record('tests/rm-release-03a-production.test.cjs','MAIN adapté');
 write('tests/rm-release-04-production.test.cjs',fs.readFileSync(path.join(__dirname,'rm-release-04/rm-release-04-production.test.cjs'),'utf8'));
 record('tests/rm-release-04-production.test.cjs','RM-RELEASE-04');

 // 6. Version pins in MAIN tests: every release updates them (RM-RELEASE-03 A did the same). Keyed by exact
 // file name, literal and regular-expression forms; no assertion is removed.
 const pins=[
  ['v3-connected-auth.js?v=20261128-rmrelease03a',`v3-connected-auth.js?v=${tag}`],
  ['service-v3-screens.js?v=20261126-rmrelease02',`service-v3-screens.js?v=${tag}`],
  ['v3-supabase-booking.js?v=20261117-rm016-readonly',`v3-supabase-booking.js?v=${tag}`],
  ['smart-placement-engine.js?v=20261106-preview1',`smart-placement-engine.js?v=${tag}`],
  ['service-v3-quick-release.js?v=20261115-rm011b-midnight1',`service-v3-quick-release.js?v=${tag}`],
  ['service-snapshot.js?v=20261118-rm0152',`service-snapshot.js?v=${tag}`],
  ['restomanager-shell-2026.11.28-rmrelease03a-main',`restomanager-shell-${o.version}`]
 ];
 const escape=value=>value.replace(/[.?]/g,match=>'\\'+match);
 manifest.pinnedTests={};
 for(const file of fs.readdirSync(path.join(out,'tests')).filter(name=>/\.test\.c?js$/.test(name)&&name!=='rm-release-04-production.test.cjs')){
  const target=path.join(out,'tests',file),before=fs.readFileSync(target,'utf8');let after=before;
  for(const [from,to] of pins)after=after.split(from).join(to).split(escape(from)).join(escape(to));
  if(after!==before){fs.writeFileSync(target,after);manifest.pinnedTests['tests/'+file]=sha(after);}
 }
 // RM-011-B: the DEV quick-release checks navigator.onLine; DEV's test adds exactly that to the sandbox.
 const devQuickTest=fromDev('tests/rm011b-midnight-quick-release.test.cjs');
 if(devQuickTest.replace("  navigator:{onLine:true},\n",'')!==fromMain('tests/rm011b-midnight-quick-release.test.cjs'))
  throw Error('tests/rm011b-midnight-quick-release.test.cjs : écart DEV inattendu');
 write('tests/rm011b-midnight-quick-release.test.cjs',devQuickTest);record('tests/rm011b-midnight-quick-release.test.cjs','DEV (navigator.onLine)');

 // Regression tests for the shipped calendar and the module that converts the RPC dates.
 for(const file of ['tests/reservation-midnight.test.cjs','tests/booking-write-gate.test.cjs']){
  write(file,fromDev(file));record(file,'DEV (#309)');
 }
 const engineTest='tests/reservation-engine.test.js';
 const engineFixture=once(fromMain(engineTest),'const seatedAt=new Date(2026,10,4,19,15).toISOString();',
  "const seatedAt='2026-11-04T18:15:00Z';",'heure Paris du client installé');
 write(engineTest,engineFixture);record(engineTest,'MAIN adapté');

 // 7. SQL of the lot, for traceability (inert files; applied only on separate written authorisation).
 const sqlFiles=git('ls-tree','--name-only',devSha,'supabase/release/rm-release-04/').toString().trim().split('\n').filter(Boolean);
 for(const file of sqlFiles){write(file,fromDev(file));record(file,'DEV '+devSha.slice(0,7));}

 // 8. Release manifest, same structure as RMRELEASE03A, recomputed on the package.
 const previous=JSON.parse(fromMain('docs/releases/RMRELEASE03A_RELEASE_MANIFEST_20261128.json'));
 const hash=file=>sha(fs.readFileSync(path.join(out,file)));
 const protectedFiles=Object.fromEntries(Object.keys(previous.protected_production_files).map(file=>[file,hash(file)]));
 const changedProtected=Object.fromEntries(Object.entries(protectedFiles).filter(([file,value])=>value!==previous.protected_production_files[file])
  .map(([file,value])=>[file,{before:previous.protected_production_files[file],after:value,reason:'RM-RELEASE-04 : montage du Coup de feu par interrupteur de page et capacité serveur'}]));
 if(JSON.stringify(Object.keys(changedProtected))!==JSON.stringify(['service-v3-screens.js']))
  throw Error('Fichiers protégés modifiés inattendus : '+Object.keys(changedProtected).join(','));
 const runtimeFiles=[...new Set([...Object.keys(previous.runtime),...added,...replaced,...adapted,'tests/rm-release-04-production.test.cjs'])];
 const promoted=Object.fromEntries(Object.keys(previous.promoted_assets).map(file=>[file,hash(file)]));
 for(const [file,value] of Object.entries(promoted))if(value!==previous.promoted_assets[file])throw Error('Actif promu modifié : '+file);
 const releaseManifest={
  version:o.version,channel:'main',sourceDEV:devSha,baseV3:o.v3?git('rev-parse',o.v3).toString().trim():previous.baseV3,baseMAIN:mainSha,
  protected_production_files:protectedFiles,protected_changed_by_this_release:changedProtected,
  runtime:Object.fromEntries(runtimeFiles.map(file=>[file,hash(file)])),
  supabaseMigrationRequired:true,
  supabaseMigration:{file:'supabase/release/rm-release-04/RM-RELEASE-04.MIGRATION.sql',sha256:hash('supabase/release/rm-release-04/RM-RELEASE-04.MIGRATION.sql'),
   disable:'supabase/release/rm-release-04/RM-RELEASE-04.DISABLE.sql',restore:'supabase/release/rm-release-04/RM-RELEASE-04.RESTORE.sql',preflight:'supabase/release/rm-release-04/RM-RELEASE-04.PREFLIGHT.sql',
   postflight:'supabase/release/rm-release-04/RM-RELEASE-04.POSTFLIGHT.sql',authorisation:'autorisation écrite distincte du propriétaire pour Supabase PROD'},
  coupDeFeuActivation:'meta restomanager-coupdefeu=on ET capacité serveur express_service=1 ; simulation exclue',
  portalActivated:previous.portalActivated,emailDeliveryEnabled:previous.emailDeliveryEnabled,publicPortalUrl:previous.publicPortalUrl,
  antiAbuseSiteKey:previous.antiAbuseSiteKey,cspSupabaseOrigin:previous.cspSupabaseOrigin,
  scope:'RM-RELEASE-04 — mode Coup de feu (B2, #292, B3, B4 exclue, RM-OPS-04, RM-OPS-04.1) en une livraison, avec migration consolidée. Simulation, portail RM-015 DEV, inscription RM-017, pages RM-018 et Créateur DEV exclus.',
  promoted_assets:promoted,activationSettingsUnchanged:true,
  protected_unchanged_since_RMRELEASE03A:Object.keys(protectedFiles).filter(file=>!changedProtected[file])
 };
 const manifestName=`docs/releases/RMRELEASE04_RELEASE_MANIFEST_${o.date.replace(/-/g,'')}.json`;
 write(manifestName,JSON.stringify(releaseManifest,null,2)+'\n');
 let t14=fromMain('tests/rm014-production-release.test.cjs');
 t14=once(t14,"docs/releases/RMRELEASE03A_RELEASE_MANIFEST_20261128.json",manifestName,'test RM-014 manifeste');
 t14=once(t14," assert.equal(manifest.supabaseMigrationRequired,false);\n",
  " // RM-RELEASE-04 : migration consolidée requise, versionnée et vérifiée par empreinte.\n assert.equal(manifest.supabaseMigrationRequired,true);\n assert.equal(crypto.createHash('sha256').update(fs.readFileSync(manifest.supabaseMigration.file)).digest('hex'),manifest.supabaseMigration.sha256);\n",'test RM-014 migration');
 write('tests/rm014-production-release.test.cjs',t14);manifest.pinnedTests['tests/rm014-production-release.test.cjs']=sha(t14);
 record(manifestName,'RM-RELEASE-04');

 for(const file of excluded){
  const target=path.join(out,file);
  if(file==='service-v3-express-simulation.mjs'&&fs.existsSync(target))throw Error('La simulation ne doit pas être livrée');
  manifest.files[file]={origin:fs.existsSync(target)?'MAIN inchangé':'absent (non livré)',sha256:fs.existsSync(target)?sha(fs.readFileSync(target)):null};
 }
 return {out,manifest};
}

if(require.main===module){
 const {out,manifest}=build();
 const manifestPath=out.replace(/\/$/,'')+'.manifest.json';
 fs.writeFileSync(manifestPath,JSON.stringify(manifest,null,2)+'\n');
 console.log('Paquet : '+out+'\nManifeste : '+manifestPath+'\nFichiers : '+Object.keys(manifest.files).length);
}
module.exports={build,added,replaced,adapted,excluded};
