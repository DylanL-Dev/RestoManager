'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const auth=fs.readFileSync('v3-connected-auth.js','utf8');
const css=fs.readFileSync('service-v3-weekly-schedule.css','utf8');
const html=fs.readFileSync('v3-connected.html','utf8');
test('Reception can see weekly hours without editing the restaurant schedule',()=>{
 assert.match(auth,/if\(window\.RestoReception\)/);
 assert.match(auth,/receptionWeeklyReadOnly/);
 assert.match(auth,/window\.RestoSharedHours\?\.weeklySchedule/);
 assert.match(auth,/Lecture seule/);
 assert.match(auth,/rmReceptionWeeklyDay/);
 assert.match(auth,/restomanager:supabase-snapshot/);
 assert.doesNotMatch(auth.slice(auth.indexOf('const receptionManagement='),auth.indexOf(" window.RestoSharedReservations=[]")),/RestoSaveSharedHours|supabase\.from\('restaurant_hours'\)\.update/);
 assert.match(css,/\.rmReceptionWeeklyReadonly/);
 assert.match(css,/@media\(max-width:700px\)/);
 assert.match(html,/<script type="module" src="lfcdfr2\/v3-connected-auth\.js\?v=2027\.4-minuit3-lf3-emp3-sess2-rm05c1-recux2-rec1-lf382-rm384r4-roomsraccord2-rm406rec1-rm366-nav1-hours-save1-lf405-claim1-lf366-policy1-lf411-lfrecfix1-lfdeskguide1-lf391desk3-lfrecdoc1-lfrecmentions1-lf366resp1-rm173off2-lfcdfr2"><\/script>/);
});
