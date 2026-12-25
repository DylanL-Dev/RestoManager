'use strict';
// RM-DESIGN-01-ROOMS-RACCORD — RestoRush threshold on the server's open seats for the exact
// date/service, and the role-gated arrival-basis host. Fictitious data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const js = fs.readFileSync(path.join(root, 'service-v3.js'), 'utf8');
const end = js.indexOf('\n})();\n(function(){');
const rushCode = js.slice(0, end + '\n})();'.length);
const shifts = { lunch: { enabled: true, start: '12:00', end: '14:30' }, dinner: { enabled: true, start: '19:00', end: '23:30' } };
const copy = o => JSON.parse(JSON.stringify(o));
// 100 physical seats (50 tables × 2).
function sandbox({ reader = null, percent = 70, required = false, origin = 'https://dev.livefloor.fr' } = {}) {
 const listeners = {};
 const win = { addEventListener(t, f) { (listeners[t] ||= []).push(f); }, location: { pathname: '/RestoManager/v3-connected.html', origin }, RestoArrivalBasis: reader };
 const context = vm.createContext({ window: win, document: { querySelector(sel) { return required && sel === 'meta[name="restomanager-arrival-basis"]' ? { content: 'required' } : null; }, getElementById() { return null; }, addEventListener() {}, visibilityState: 'visible', documentElement: { classList: { contains() { return false; } } } },
  localStorage: { getItem() { return '{}'; } }, TableStore: { get() { return { tables: Array.from({ length: 50 }, (_, i) => ({ number: i + 1, capacity: 2 })) }; } },
  setInterval() {}, console, Date, Intl, Math, Number, String, Object, Array, JSON, Set, Map, Promise });
 vm.runInContext(fs.readFileSync(path.join(root, 'reservation-engine.js'), 'utf8'), context);
 const weekly = {}; for (const d of ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']) weekly[d] = copy(shifts);
 context.RestoSharedHours = { shifts: copy(shifts), weeklySchedule: weekly, duration: 90, arrivalLimitPercent: percent };
 vm.runInContext(rushCode, context);
 return { rush: win.RestoRush, listeners };
}
const fixedReader = (values, asked = []) => ({ request(day, key, time) { asked.push([day, key, time]); const v = values[day + '|' + key]; return v == null ? { status: 'unknown' } : { status: 'ready', openSeats: v }; } });
const day = '2026-12-30';

test('without reader (standalone / fallback): historical all-tables basis is unchanged', () => {
 const { rush } = sandbox();
 const r = rush.evaluate({ date: day, time: '19:00', guests: 0 }, []);
 assert.deepEqual([r.max, r.limit, r.blocked], [100, 70, false]);
});

test('open capacity of the exact date/service: 100 physical, 60 open, 70 % → 42 (not 70)', () => {
 const asked = [];
 const { rush } = sandbox({ reader: fixedReader({ [day + '|dinner']: 60, [day + '|lunch']: 100 }, asked) });
 const dinner = rush.evaluate({ date: day, time: '19:30', guests: 42 }, []);
 assert.deepEqual([dinner.max, dinner.limit, dinner.blocked], [60, 42, false]);
 assert.equal(rush.evaluate({ date: day, time: '19:30', guests: 43 }, []).blocked, true);
 assert.equal(rush.evaluate({ date: day, time: '12:00', guests: 0 }, []).limit, 70, 'lunch reads its own service');
 assert.deepEqual(asked.map(a => a.slice(0, 2)), [[day, 'dinner'], [day, 'dinner'], [day, 'lunch']]);
});

test('zero real open seats → limit 0 and any arrival blocked; never Math.max(1, …)', () => {
 const { rush } = sandbox({ reader: fixedReader({ [day + '|dinner']: 0 }) });
 const r = rush.evaluate({ date: day, time: '20:00', guests: 1 }, []);
 assert.deepEqual([r.max, r.limit, r.blocked], [0, 0, true]);
});

test('unknown capacity is never available: blocked + invalid, confirm refuses without writing', async () => {
 const { rush } = sandbox({ reader: fixedReader({}) });
 const r = rush.evaluate({ date: day, time: '20:00', guests: 2 }, []);
 assert.deepEqual([r.blocked, r.invalid, r.reason], [true, true, 'capacity_pending']);
 assert.equal(r.limit, undefined, 'no invented limit');
 assert.equal(await rush.confirm({ date: day, time: '20:00', guests: 2 }, []), false);
 assert.equal(rush.suggestions({ date: day, time: '20:00', guests: 2 }, []).length, 0, 'no alternative proposed on unknown capacity');
});

test('RestoRush repaints when the basis settles (restomanager:arrival-basis)', () => {
 const { listeners } = sandbox({ reader: fixedReader({}) });
 assert.equal(listeners['restomanager:arrival-basis']?.length, 1);
});

// --- host: role gate, Reception contract, sign-out ---
const host = import('../ui/service-rooms/arrival-basis-host.mjs');
function hostSource(role, extra = {}) {
 const handlers = {};
 return Object.assign({ handlers, RestoNotificationContext: { role, restaurantId: 'venue-a', userId: 'user-1' }, RestoReception: role === 'reception', RestoSharedDataLoaded: role !== 'reception',
  RestoLiveFloorSnapshotScope: role !== 'reception' ? JSON.stringify(['venue-a','user-1']) : null,
  RestoServiceRevision: role !== 'reception' ? '5' : null, RestoReceptionArrivalState: role === 'reception' ? {scope:JSON.stringify(['venue-a','user-1']),revision:'5'} : null,
  RestoSharedHours:{arrivalLimitPercent:70},RestoSupabaseReady: true, navigator: { onLine: true },
  ReservationEngine: { getShiftsForDate: () => copy(shifts), parisInstant: (d, t) => Date.parse(d + 'T' + t + ':00+01:00') },
  addEventListener(t, f) { (handlers[t] ||= new Set()).add(f); }, removeEventListener(t, f) { handlers[t]?.delete(f); }, dispatchEvent(e) { for (const f of handlers[e.type] ?? []) f(e); } }, extra);
}

test('host: fb_admin reads the #395 manager contract; Reception only the aggregated slot capacity', async () => {
 const { connectArrivalBasis } = await host;
 for (const [role, rpcName] of [['fb_admin', 'rm384_room_states_v1'], ['reception', 'rm384_reception_slot_capacity_v1']]) {
  const calls = [], source = hostSource(role);
  const rpc = async (name, args) => { calls.push(name); return name === 'rm384_room_states_v1' ? { data: { revision: '5', capacity: { physical_seats: 100, open_seats: 60 }, rooms: [] } }
   : { data: [{ start: args.p_starts[0], status: 'known', openSeats: 60, freeSeats: 20, observedAt: new Date().toISOString() }] }; };
  const h = connectArrivalBasis({ source, rpc, identity: { role, restaurantId: 'venue-a', userId: 'user-1' }, enabled: true });
  assert.equal(source.RestoArrivalBasis, h.reader);
  const value = await h.reader.load(day, 'dinner', '20:00');
  assert.deepEqual([value.status, value.openSeats], ['ready', 60], role);
  assert.deepEqual(calls, [rpcName], role + ' never calls the other contract');
  h.stop();
 }
});

test('host: other roles, disabled flag or foreign venue install nothing; sign-out stops and removes the reader', async () => {
 const { connectArrivalBasis } = await host;
 const never = () => assert.fail('rpc');
 for (const role of ['employee', 'creator', undefined]) assert.equal(connectArrivalBasis({ source: hostSource(role), rpc: never, identity: { role, restaurantId: 'venue-a', userId: 'user-1' }, enabled: true }), null);
 assert.equal(connectArrivalBasis({ source: hostSource('fb_admin'), rpc: never, identity: { role: 'fb_admin', restaurantId: 'venue-a', userId: 'user-1' }, enabled: false }), null);
 const foreign = hostSource('fb_admin', { RestoNotificationContext: { role: 'fb_admin', restaurantId: 'venue-b', userId: 'user-1' } });
 const f = connectArrivalBasis({ source: foreign, rpc: never, identity: { role: 'fb_admin', restaurantId: 'venue-a', userId: 'user-1' }, enabled: true });
 assert.equal((await f.reader.load(day, 'dinner')).status, 'unknown', 'foreign venue: no RPC, unknown');
 const source = hostSource('fb_admin'); let release;
 const h = connectArrivalBasis({ source, rpc: () => new Promise(r => { release = r; }), identity: { role: 'fb_admin', restaurantId: 'venue-a', userId: 'user-1' }, enabled: true });
 const late = h.reader.load(day, 'dinner');
 source.RestoNotificationContext = null; source.dispatchEvent({ type: 'restomanager:notification-context' });
 assert.equal(source.RestoArrivalBasis, undefined, 'reader removed at sign-out');
 release({ data: { revision: '5', capacity: { physical_seats: 100, open_seats: 100 }, rooms: [] } });
 assert.equal((await late).status, 'unknown');
 assert.equal(h.reader.peek(day, 'dinner').status, 'unknown');
});

test('host: a synchronisation event drops the cache (room state changed on another post, same revision)', async () => {
 const { connectArrivalBasis } = await host;
 let open = 60; const source = hostSource('fb_admin');
 const h = connectArrivalBasis({ source, rpc: async () => ({ data: { revision: '5', capacity: { physical_seats: 100, open_seats: open }, rooms: [] } }), identity: { role: 'fb_admin', restaurantId: 'venue-a', userId: 'user-1' }, enabled: true });
 assert.equal((await h.reader.load(day, 'dinner')).openSeats, 60);
 open = 40; source.dispatchEvent({ type: 'restomanager:supabase-snapshot' });
 assert.equal(h.reader.peek(day, 'dinner').status, 'unknown', 'old value never shown after a sync');
 assert.equal((await h.reader.load(day, 'dinner')).openSeats, 40);
 h.stop();
});

// Regression: a connected package may not use physical capacity if the required reader never mounts or is removed.
test('required connected capacity reader missing or stopped is unknown, never all physical tables', () => {
 const { rush } = sandbox({ required: true });
 const r = rush.evaluate({ date: day, time: '20:00', guests: 1 }, []);
 assert.deepEqual([r.blocked, r.invalid, r.reason, r.limit], [true, true, 'capacity_pending', undefined]);
});
test('reception basis: an invalid service instant does not leave a permanent pending request', async () => {
 const { createArrivalBasisReader } = await import('../ui/service-rooms/arrival-basis.mjs');
 for (const invalid of [null, 'not-a-date', 'throw']) {
  let value = invalid, calls = 0, events = 0;
  const reader = createArrivalBasisReader({ mode: 'reception', authorized: () => true, scope: () => 'venue-a', revision: () => '1',
   instant() { if (value === 'throw') throw Error('unavailable'); return value; },
   rpc: async (name, args) => { calls++; assert.equal(name, 'rm384_reception_slot_capacity_v1'); return { data: [{ start: args.p_starts[0], status: 'known', openSeats: 60, freeSeats: 20, observedAt: new Date().toISOString() }] }; },
   onChange() { events++; }
  });
  assert.equal((await reader.load(day, 'dinner', '20:00')).status, 'unknown', String(invalid));
  assert.equal(calls, 0); assert.equal(events, 0);
  value = day + 'T20:00:00+01:00';
  const [a, b] = await Promise.all([reader.load(day, 'dinner', '20:00'), reader.load(day, 'dinner', '20:00')]);
  assert.equal(a.status, 'ready'); assert.equal(a.openSeats, 60); assert.deepEqual(a, b); assert.equal(calls, 1);
 }
});

test('timeline uses the threshold of each service and never labels unknown capacity as available', () => {
 const policy=js.slice(js.indexOf('function requiresOpenCapacity('),js.indexOf('function settings('));
 const fragment=policy+js.slice(js.indexOf('function serviceAdvice('),js.indexOf('function dashboard('));
 const windows=[{start:780,end:840},{start:1140,end:1200},{start:1200,end:1260}];
 const node=(tag,cls,value)=>({tag,cls,value,children:[],dataset:{},style:{},setAttribute(){},append(...nodes){this.children.push(...nodes)}});
 const all=[];let limits=[28,56,56],planned=[30,40,10],fresh=true;
 const win={RestoArrivalBasis:{},RestoSyncState:'ok',RestoSupabaseReady:true};
 const clock=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
 const build=()=>new Function('window','document','arrivalWindows','settings','validPercent','arrivalBasis','currentMinutes','rushLocalDate','expectsSharedThreshold','rushArrivalBreakdown','rushNode','relevant','rushStatuses','mins','clock',fragment+'\nreturn arrivalTimeline;')(
  win,{querySelector(){return {content:'required'}}},()=>windows,()=>({percent:70}),()=>true,
  (date,time)=>{const index=windows.findIndex(w=>clock(w.start)===time);const n=limits[index];return {known:n!==null,limit:()=>n}},
  ()=>795,()=>day,()=>true,(date,start)=>{const n=planned[windows.findIndex(w=>w.start===start)];return {planned:n,waiting:n,arrived:0}},
  node,()=>false,{waiting:new Set()},()=>0,clock)(day,all,windows,28);
 const flatten=n=>[n,...n.children.flatMap(flatten)];
 const labels=r=>flatten(r).filter(n=>n.cls==='rmLiveTimelineLabel').map(n=>n.children[1].value);
 const markers=r=>flatten(r).filter(n=>n.cls==='rmLiveTimelineThreshold').map(n=>n.style.left);
 let r=build();
 assert.match(labels(r)[0],/30 \/ 28/);assert.match(labels(r)[1],/40 \/ 56/);assert.match(labels(r)[2],/10 \/ 56/);
 assert.deepEqual(markers(r),['50%','100%','100%']);
 limits=[28,null,56];r=build();assert.match(labels(r)[1],/Seuil à vérifier/);assert.equal(markers(r).length,2);
 limits=[0,56,56];r=build();assert.match(labels(r)[0],/Aucune place ouverte/);assert.equal(markers(r)[0],'0%');
 win.RestoSyncState='offline';r=build();assert.equal(markers(r).length,0);assert.ok(labels(r).every(l=>l.includes('Seuil à vérifier')));
});


test('required reader stays fail-closed on HTTPS aliases or unknown origins, preserving explicitly disabled HTTP loopback fixtures',()=>{
 for(const origin of ['https://dev.livefloor.fr','https://restomanager-v3-supabase-integration.onrender.com','https://restomanager-employee-qa-dev.onrender.com','https://localhost','https://dev.livefloor.fr.attacker.invalid','http://localhost.attacker.invalid','']){
  const {rush}=sandbox({required:true,origin});const r=rush.evaluate({date:day,time:'20:00',guests:1},[]);
  assert.equal(r.invalid,true,origin);assert.equal(r.reason,'capacity_pending',origin);
 }
 for(const origin of ['http://localhost','http://127.0.0.1:8137']){
  const {rush}=sandbox({required:true,origin});const r=rush.evaluate({date:day,time:'20:00',guests:1},[]);
  assert.deepEqual([r.max,r.limit,r.blocked],[100,70,false],origin);
 }
});