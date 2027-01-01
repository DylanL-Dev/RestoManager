'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const read=p=>fs.readFileSync(p,'utf8');
const rush=read('service-v3.js');
const auth=read('v3-connected-auth.js');
const bridge=read('supabase-service-bridge.js');
const html=read('v3-connected.html');
const sw=read('sw.js');
test('RM-010 connected change is not shown as saved until Supabase confirms',()=>{
 assert.match(rush,/await window\.RestoSaveSharedArrivalLimit\(percent\)/);
 assert.match(rush,/confirmed!==percent\|\|settings\(\)\.percent!==percent/);
 assert.match(rush,/Réglage non confirmé pour l’équipe/);
 assert.match(rush,/Aperçu non encore enregistré/);
 assert.match(rush,/Seuil enregistré pour le Restaurant et la Réception/);
});
test('RM-010 server update validates returned value and refreshed snapshot',()=>{
 assert.match(auth,/\.update\(\{arrival_limit_percent:value\}\)/);
 assert.match(auth,/Number\(data\?\.arrival_limit_percent\)!==value/);
 assert.match(auth,/const snapshot=await window\.RestoRefreshSharedService\(\)/);
 assert.match(auth,/Number\(snapshot\?\.hours\?\.arrival_limit_percent\)!==value/);
 assert.match(auth,/return value;/);
});
test('RM-010 Recéption receives missed updates via visible-tab reconciliation',()=>{
 assert.match(bridge,/onSnapshot\(snapshot\);lastSnapshotAt=Date\.now\(\)/);
 assert.match(bridge,/document\.visibilityState==='visible'&&Date\.now\(\)-lastSnapshotAt>=30000/);
 assert.match(bridge,/postgres_changes/);
});
test('RM-010 JS asset refresh invalidates old code across browser and PWA',()=>{
 assert.match(html,/service-v3\.js\?v=20261116-rm013a1/);
 assert.match(html,/<script type="module" src="lfcdfr2\/v3-connected-auth\.js\?v=2027\.4-minuit3-lf3-emp3-sess2-rm05c1-recux2-rec1-lf382-rm384r4-roomsraccord2-rm406rec1-rm366-nav1-hours-save1-lf405-claim1-lf366-policy1-lf411-lfrecfix1-lfdeskguide1-lf391desk3-lfrecdoc1-lfrecmentions1-lf366resp1-rm173off2-lfcdfr2"><\/script>/);
 assert.match(html,/<link rel="modulepreload" href="lfcdfr2\/v3-connected-auth\.js\?v=2027\.4-minuit3-lf3-emp3-sess2-rm05c1-recux2-rec1-lf382-rm384r4-roomsraccord2-rm406rec1-rm366-nav1-hours-save1-lf405-claim1-lf366-policy1-lf411-lfrecfix1-lfdeskguide1-lf391desk3-lfrecdoc1-lfrecmentions1-lf366resp1-rm173off2-lfcdfr2">/);
 assert.match(auth,/supabase-service-bridge\.js\?v=20261117-rm012-rm05c1-mentions2-lf405-claim1['"]/);
 for(const asset of ['v3-connected-auth.js?v=2027.4-minuit3-lf3-emp3-sess2-rm05c1-recux2-rec1-lf382-rm384r4-roomsraccord2-rm406rec1-rm366-nav1-hours-save1',
  'supabase-service-bridge.js?v=20261117-rm012-rm05c1-mentions2',
  'ui/employee/rm-employee-manager.mjs?v=emp3-sess2','ui/employee/rm-employee-api.mjs?v=sess2',
  'ui/employee/rm-employee-ui.mjs?v=sess2','ui/employee/rm-employee-session.mjs?v=sess2']) {
  assert.ok(sw.includes(JSON.stringify(asset)),`Exact import missing from PWA precache: ${asset}`);
 }
});
