'use strict';
// RM-ADD-CLIENT-UX-LOT0 — « Charge des arrivées » never prints undefined and
// never claims an exceeded threshold the engine could not compute.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const source=fs.readFileSync(require('node:path').join(__dirname,'../service-v3.js'),'utf8');
const end=source.indexOf('})();\n(function(){const k=');
assert.ok(end>0,'Rush logic IIFE exists');
const first=source.slice(0,end+5);
const elem=tag=>({tag,className:'',children:[],attrs:{},dataset:{},style:{},append(...x){this.children.push(...x)},replaceChildren(...x){this.children=x},setAttribute(k,v){this.attrs[k]=v},addEventListener(){}});
function load({shared,open=true}={}){
 globalThis.RestoSharedHours=shared===undefined?undefined:{arrivalLimitPercent:shared};
 const doc={createElement:elem,getElementById:()=>null,addEventListener(){},documentElement:{classList:{contains(){return false}}}};
 const win={addEventListener(){},location:{pathname:'/v3-connected.html'}};
 const shifts={dinner:{enabled:true,start:'19:00',end:'21:30'}};
 const engine={getShifts:()=>shifts,getShiftsForDate:()=>shifts,isServiceOpen:(d,t)=>open&&t>='19:00'&&t<='21:30',
  isBlocking:r=>['reserved','confirmed'].includes(r.status),getDefaultDuration:()=>90,rankedTableChoices:()=>[]};
 const tables={get:()=>({tables:[{number:1,capacity:4},{number:2,capacity:4},{number:3,capacity:2}]})};
 const store={getItem:()=>null};
 return new Function('document','window','ReservationEngine','TableStore','localStorage','setInterval',first+'\nreturn window.RestoRush;')(doc,win,engine,tables,store,()=>{});
}
const date='2030-01-15',cand={date,time:'19:30',guests:1};
test('shared threshold pending: no undefined, no « seuil dépassé » for one guest',()=>{
 const rush=load();const r=rush.evaluate(cand,[]);
 assert.equal(r.invalid,true);assert.equal(r.reason,'shared_limit_pending');
 const d=rush.describeLoad(r);
 assert.equal(d.kind,'pending');assert.equal(d.warning,'');
 assert.doesNotMatch(d.hint,/undefined|NaN/);assert.match(d.hint,/pas encore synchronisé/);
});
test('no service window: explanation without inventing a closure or availability',()=>{
 const rush=load({shared:60});const r=rush.evaluate({...cand,time:'16:00'},[]);
 assert.equal(r.invalid,true);
 const d=rush.describeLoad(r);
 assert.equal(d.kind,'unavailable');assert.equal(d.warning,'');assert.doesNotMatch(d.hint,/undefined|ferm/i);
});
test('valid evaluation keeps the existing figures and warning rule',()=>{
 const rush=load({shared:60});// 10 places → limit 6
 const ok=rush.describeLoad(rush.evaluate(cand,[]));
 assert.equal(ok.kind,'ok');assert.equal(ok.hint,'Charge des arrivées : 0 / 6 déjà attendus entre 19:00 – 20:00.');assert.equal(ok.warning,'');
 const busy=[{id:'a',date,time:'19:15',guests:6,status:'reserved',tables:[1]}];
 const r=rush.evaluate(cand,busy);assert.equal(r.blocked,true);
 const d=rush.describeLoad(r);assert.equal(d.kind,'blocked');assert.match(d.warning,/Seuil conseillé d’arrivées dépassé/);
});
test('malformed evaluations are hidden',()=>{
 const rush=load({shared:60});
 assert.equal(rush.describeLoad(null),null);assert.equal(rush.describeLoad({blocked:false}),null);
});
test('booking form uses describeLoad and the date’s own services',()=>{
 assert.match(source,/load=window\.RestoRush\.describeLoad\?\.\(rush\)/);
 assert.doesNotMatch(source,/node\('p','rushAvailabilityHint','Charge des arrivées : '\+rush\.current/);
 assert.match(source,/allowedShifts=Object\.values\(\(ReservationEngine\.getShiftsForDate\|\|ReservationEngine\.getShifts\)\(dateValue\)\)/);
});
