'use strict';
// RM-015 · Portail 2027 — aides de présentation (jours proches, fermetures publiées, alternatives, agenda).
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const load=()=>import('../reservation/experience.mjs');
const day=(name,lunch=true,dinner=true)=>({day:name,lunch:{enabled:lunch,start:'12:00',lastArrival:'13:30'},dinner:{enabled:dinner,start:'19:00',lastArrival:'21:30'}});
const hours=[day('monday'),day('tuesday',false,false),day('wednesday'),day('thursday'),day('friday'),day('saturday'),day('sunday',true,false)];
const profile={today:'2032-11-08',horizonDays:30,openingHours:hours};
test('quick days follow the server day, the horizon and explicit closures only',async()=>{
 const {quickDays}=await load(),days=quickDays(profile);
 assert.equal(days.length,14);assert.equal(days[0].date,'2032-11-08');assert.equal(days[0].top,'Auj.');assert.equal(days[1].top,'Dem.');
 assert.equal(days[1].closed,true,'Tuesday closed for both services');assert.equal(days[6].closed,false,'Sunday lunch remains open');
 assert.match(days[2].label,/mercredi 10 novembre/);
 assert.equal(quickDays({...profile,horizonDays:3}).length,4,'never beyond the published horizon');
 assert.equal(quickDays({...profile,openingHours:undefined}).some(d=>d.closed),false,'no closure invented without published hours');
 assert.deepEqual(quickDays({today:'bad'}),[]);
});
test('alternatives propose the other open service, then the next open day',async()=>{
 const {alternatives}=await load();
 assert.deepEqual(alternatives(profile,{date:'2032-11-12',service:'dinner'}).map(a=>[a.action,a.service,a.date]),[['altService','lunch',undefined],['altDay','dinner','2032-11-13']]);
 const sunday=alternatives(profile,{date:'2032-11-14',service:'lunch'});
 assert.equal(sunday.some(a=>a.action==='altService'),false,'Sunday dinner closed');
 assert.deepEqual(sunday.find(a=>a.action==='altDay'),{action:'altDay',date:'2032-11-15',service:'lunch',label:'Voir le lundi 15 novembre',icon:'calendar-days'});
 assert.equal(alternatives(profile,{date:'2032-11-08',service:'lunch'}).find(a=>a.action==='altDay').date,'2032-11-10','closed Tuesday skipped');
 assert.equal(alternatives({...profile,horizonDays:0},{date:'2032-11-08',service:'lunch'}).some(a=>a.action==='altDay'),false,'no day outside the horizon');
});
test('calendar file converts Paris time, escapes text and never carries a token',async()=>{
 const {calendarFile,parisInstant}=await load();
 assert.equal(parisInstant('2032-11-08','20:00').toISOString(),'2032-11-08T19:00:00.000Z');
 assert.equal(parisInstant('2032-07-14','20:00').toISOString(),'2032-07-14T18:00:00.000Z');
 const ics=calendarFile({reference:'WEB-0A1B2C3D4E5F',name:'Le Jardin, d’Hiver; test',date:'2032-11-08',time:'20:00',party:4,address:'1 rue X\nParis',now:new Date('2032-11-01T10:00:00Z')});
 assert.match(ics,/^BEGIN:VCALENDAR\r\n/);assert.match(ics,/DTSTART:20321108T190000Z\r\n/);assert.match(ics,/UID:WEB-0A1B2C3D4E5F@restomanager\.public/);
 assert.match(ics,/SUMMARY:Table réservée — Le Jardin\\, d’Hiver\\; test/);assert.match(ics,/LOCATION:1 rue X\\nParis/);assert.match(ics,/4 personnes/);
 assert.ok(ics.split('\r\n').every(line=>line.length<=75),'folded lines');
 assert.doesNotMatch(ics,/manage=|token/i);
 assert.throws(()=>calendarFile({date:'08/11/2032',time:'20:00'}));
});
test('portal wiring: assets are shipped, theme is CSP-compatible and motion respects reduced motion',()=>{
 const read=p=>fs.readFileSync(p,'utf8'),live=read('reservation/live.html'),css=read('reservation/portal.css'),mjs=read('reservation/live.mjs');
 assert.match(live,/<script src="theme\.js\?v=20261130-rm015-2027"><\/script>/);assert.doesNotMatch(live,/style=/);assert.doesNotMatch(read('reservation/index.html'),/ style=/);
 assert.match(live,/viewport-fit=cover/);assert.match(live,/id="themeToggle"/);
 for(const file of ['experience.mjs','theme.js'])assert.ok(require('../scripts/public-connected-assets.cjs').reservation.includes(file),file);
 const manifest=JSON.parse(read('deployment/rm015-site-files.json'));for(const file of ['reservation/experience.mjs','reservation/theme.js'])assert.ok(manifest.includes(file),file);
 assert.match(css,/@media\(prefers-reduced-motion:reduce\)\{\n \*,\*::before,\*::after\{animation-duration:\.01ms!important/);
 assert.doesNotMatch(css.match(/@keyframes rm[A-Za-z]+\{[^@]*/g).join(''),/opacity/,'keyframes animate transform only: contrast is constant');
 assert.match(css,/:root\[data-theme=dark\]\{/);assert.match(css,/@media\(prefers-color-scheme:dark\)\{:root:not\(\[data-theme=light\]\)/);
 assert.match(mjs,/calendarFile\(\{reference:record\.reference/);assert.doesNotMatch(mjs,/calendarFile\(\{[^}]*token/);
});
