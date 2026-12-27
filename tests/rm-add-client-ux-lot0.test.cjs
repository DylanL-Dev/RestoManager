'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const R=require('../reservation-engine.js');
const source=fs.readFileSync(require('node:path').join(__dirname,'../service-v3.js'),'utf8');
const find=(start,end)=>{let a=source.indexOf(start),b=source.indexOf(end,a);assert.ok(a>=0&&b>a);return source.slice(a,b)};
function hoursFor(date,hours){globalThis.RestoSharedHours=hours;try{return new Function('ReservationEngine','dateValue',find('const allowedShifts=','const inBookingHours=')+'return allowedShifts;')(R,date).map(x=>[x.start,x.end]);}finally{delete globalThis.RestoSharedHours;}}
const base={lunch:{enabled:true,start:'12:00',end:'14:30'},dinner:{enabled:true,start:'19:00',end:'21:30'}};
const weekly={saturday:{lunch:{enabled:false,start:'12:00',end:'14:30'},dinner:{enabled:true,start:'18:00',end:'21:45'}},sunday:{lunch:{enabled:false,start:'12:00',end:'14:30'},dinner:{enabled:false,start:'19:00',end:'21:30'}}};
test('closed slot explains hours of the selected date, not generic hours',()=>assert.deepEqual(hoursFor('2026-12-26',{shifts:base,weeklySchedule:weekly}),[['18:00','21:45']]));
test('fully closed day suggests no configured time',()=>assert.deepEqual(hoursFor('2026-12-27',{shifts:base,weeklySchedule:weekly}),[]));
test('legacy Saturday lunch closure is not listed as actually open',()=>assert.deepEqual(hoursFor('2026-12-26',{shifts:base,weekend:{supported:true,saturdayLunchClosed:true}}),[['19:00','21:30']]));
function denial(state){const feedback={};new Function('ok','feedback','loadState',find('if(!ok){feedback.textContent=','const fresh=readReservations()'))(false,feedback,state);return feedback.textContent;}
test('pending shared arrival threshold requests retry rather than alternative',()=>assert.match(denial({invalid:true,blocked:true,reason:'shared_limit_pending'}),/seuil.*synchronisation.*Réessayez/i));
test('unknown open capacity requests retry, never asserts no available seats',()=>assert.match(denial({invalid:true,blocked:true,reason:'capacity_pending'}),/capacité ouverte.*vérification.*Réessayez/i));
test('actual alternative/refusal remains unchanged',()=>assert.equal(denial({blocked:true,invalid:false}),'Réservation non enregistrée. Choisissez un autre horaire ou revenez au formulaire.'));
test('existing capacity and threshold unknown preview guards stay before figures',()=>{const preview=find('if(previewTables.length&&window.RestoRush)','if(!total){');assert.match(preview,/if\(rush.invalid\)/);assert.match(preview,/capacity_pending/);assert.match(preview,/shared_limit_pending/);assert.match(preview,/else\{insight.append\(node\('p','rushAvailabilityHint','Charge des arrivées/);});
