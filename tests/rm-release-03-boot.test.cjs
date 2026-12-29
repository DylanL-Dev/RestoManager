'use strict';
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict'),test=require('node:test');
const read=name=>fs.readFileSync(path.resolve(__dirname,'..',name),'utf8');

test('RM-RELEASE-03: boot assets load after UX styles and immediately after the session status',()=>{
 const html=read('v3-connected.html');
 const css='<link rel="stylesheet" href="rm-boot.css?v=3">';
 const js='<script src="rm-boot.js?v=3"></script>';
 assert.ok(html.indexOf(css)>html.indexOf('href="rm-ux-pack.css?'));
 assert.ok(html.indexOf(css)<html.indexOf('</head>'));
 assert.match(html,/<div id="integrationLoading" role="status">\s*<strong>LiveFloor<\/strong>[\s\S]*?Vérification de la session…[\s\S]*?<\/div>\s*<script src="rm-boot\.js\?v=3"><\/script>/);
 assert.ok(html.indexOf(js)<html.indexOf('<header class="top">'));
 assert.ok(html.indexOf('id="integrationGate"')<html.indexOf(js));
});

test('RM-RELEASE-03: local startup assets ship in the PWA shell and site allowlist',()=>{
 const worker=read('sw.js'),manifest=JSON.parse(read('deployment/rm015-site-files.json'));
 for(const name of ['rm-boot.js','rm-boot.css']){
  assert.ok(worker.includes('"'+name+'"'));
  assert.ok(manifest.includes(name));
  assert.ok(read(name).length>0);
 }
 assert.match(worker,/const CACHE='[^']*-startup1-lfboot3-/);
 assert.match(worker,/const CACHE='[^']*-boot27v1-focus1-lf382-recsuite1-rm384-raccord4-mentions2-refresh1-roomsraccord2-rm406rec1-rm366-nav1-hours-save1-lf405-claim1-lf366-policy1-lot0fix1-lfhold1-lfconfirm1';/);
});

test('RM-RELEASE-03: decoration observes removal without taking over session validation',()=>{
 const js=read('rm-boot.js'),css=read('rm-boot.css');
 assert.match(js,/if \(el\.isConnected\) return;/);
 assert.match(js,/ghost\.setAttribute\('aria-hidden', 'true'\)/);
 assert.match(js,/setTimeout\(done, reduce \? 200 : 400\)/);
 assert.match(css,/pointer-events: none;/);
 assert.match(css,/prefers-reduced-motion: reduce/);
 assert.match(js,/WAIT = \{ soon: 8000, long: 20000, stuck: 45000, limit: 90000, answer: 15000 \}/);
 assert.equal(js.match(/location\.reload\(\)/g).length,1);assert.match(js,/retry\.addEventListener\('click', \(\) => location\.reload\(\)\)/); // jamais automatique
 assert.doesNotMatch(js,/\b(?:fetch|localStorage|sessionStorage|supabase)\s*\(/i);
});

test('RM-DESIGN-01: le démarrage affiche LiveFloor et reflète des états réels, sans pourcentage ni attente ajoutée',()=>{
 const js=read('rm-boot.js'),auth=read('v3-connected-auth.js'),css=read('rm-boot.css');
 // Un seul écrivain retire l'écran : l'application, après requireStaff().
 assert.doesNotMatch(js.replace(/\/\*[\s\S]*?\*\//g,''),/\bel\.remove\(|integrationLoading'\)\?*\.remove|requireStaff|location\.(?:replace|assign|href)/);
 assert.ok(auth.indexOf('await requireStaff()')<auth.indexOf("getElementById('integrationLoading')?.remove()"));
 // L'étape « Session vérifiée » vient de l'événement émis après requireStaff().
 assert.ok(auth.indexOf('await requireStaff()')<auth.indexOf('setNotificationContext(Object.freeze('));
 assert.match(js,/restomanager:notification-context/);
 assert.doesNotMatch(js+css,/\d\s?%\s*['"`]|aria-valuenow|role=.progressbar|setInterval/);
 assert.doesNotMatch(js,/textContent = '[^']*RestoManager/);
 assert.doesNotMatch(css,/url\(|@import/);
 // Charte LiveFloor : couleurs officielles, menthe réservée au fond sombre.
 for(const color of ['#0b2a23','#f3f6f1','#3ddc97'])assert.ok(css.includes(color),color);
 assert.match(js,/viewBox: '0 32 505 284'/);assert.match(js,/cx: 168, cy: 88, r: 56/);
});
