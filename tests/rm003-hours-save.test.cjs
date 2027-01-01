'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),vm=require('node:vm');
const {test}=require('node:test');
const dir=path.resolve(__dirname,'..');
const src=fs.readFileSync(path.join(dir,'v3-connected-auth.js'),'utf8');
const slice=(a,b)=>{const i=src.indexOf(a),j=src.indexOf(b,i);assert(i>=0&&j>i);return src.slice(i,j)};
const hours=slice('window.RestoSaveSharedHours=', ' const idsFor=');
const guard=slice('const allowedForms=', '// Native HTML validation');
const shifts={lunch:{enabled:true,start:'12:00',end:'14:30'},dinner:{enabled:true,start:'19:00',end:'21:30'}};
const weekly=Object.fromEntries(['monday','tuesday','wednesday','thursday','friday','saturday','sunday'].map(d=>[d,structuredClone(shifts)]));
const tenant='qa-tenant', weekend={saturdayLunchClosed:false,sundayLunchClosed:false};
function fixture({ready=true,role='fb_admin',weeklySupported=true,changed={},snapshotMissing=false,queryError=false}={}){
 let values,filters=[],readbacks=0;
 const chain={update(v){values=v;return this},eq(k,v){filters.push([k,v]);return this},select(){return this},single:async()=>queryError?{error:{code:'42501'}}:{data:{id:1}}};
 const window={RestoSupabaseReady:ready,RestoServiceCapabilities:{ok:true},RestoSharedHours:{weeklySchedule:weeklySupported?weekly:null,weekend:{supported:true}},RestoRefreshSharedService:async()=>{readbacks++;return snapshotMissing?null:{hours:{...values,...changed}}}};
 vm.runInNewContext(hours,{window,canWrite:()=>true,profile:{role,restaurant_id:tenant},supabase:{from:t=>{assert.equal(t,'restaurant_hours');return chain}}});
 return {save:(...a)=>window.RestoSaveSharedHours(...a),get:()=>({values,filters,readbacks})};
}
test('exact persisted weekly/legacy/duration and tenant scoped write',async()=>{const f=fixture();await f.save(shifts,90,weekend,weekly);assert.deepEqual(f.get().filters,[['restaurant_id',tenant],['id',1]]);assert.equal(f.get().values.weekly_schedule,weekly);assert.equal(f.get().readbacks,1)});
test('weekly absent from snapshot is not silently discarded',async()=>{const f=fixture({weeklySupported:false});await assert.rejects(f.save(shifts,90,weekend,weekly),/horaires|planning|synchronisation/i);assert.equal(f.get().values,undefined)});
test('readback missing fails closed',async()=>{const f=fixture({snapshotMissing:true});await assert.rejects(f.save(shifts,90,weekend,weekly),/confirm/i)});
test('different actual weekly schedule fails closed',async()=>{const other=structuredClone(weekly);other.monday.dinner.end='21:00';const f=fixture({changed:{weekly_schedule:other}});await assert.rejects(f.save(shifts,90,weekend,weekly),/confirm/i)});
test('raw time with seconds and re-ordered weekly JSON matches',async()=>{const other=Object.fromEntries(Object.entries(weekly).reverse());const f=fixture({changed:{lunch_start:'12:00:00',dinner_end:'21:30:00',weekly_schedule:other}});await f.save(shifts,90,weekend,weekly)});
test('duration mismatch fails closed',async()=>{const f=fixture({changed:{duration:75}});await assert.rejects(f.save(shifts,90,weekend,weekly),/confirm/i)});
test('weekend mismatch fails closed',async()=>{const f=fixture({changed:{saturday_lunch_closed:true}});await assert.rejects(f.save(shifts,90,weekend,weekly),/confirm/i)});
test('only manager and ready session may mutate',async()=>{for(const opts of [{role:'reception'},{ready:false}]){const f=fixture(opts);await assert.rejects(f.save(shifts,90,weekend,weekly));assert.equal(f.get().values,undefined)}});
test('refused database write must reject',async()=>{const f=fixture({queryError:true});await assert.rejects(f.save(shifts,90,weekend,weekly));assert.equal(f.get().readbacks,0)});
test('sync guard reports failure beside hours submit, not reservations',()=>{let prevented=false,stopped=false;const label={textContent:''},feedback={shiftFeedback:{textContent:''},reservationMessage:{textContent:''}};const form={id:'restaurantShiftForm',classList:{contains:()=>false},dataset:{}};const window={RestoReception:false,RestoSupabaseReady:false};const fn=vm.runInNewContext(guard+';forbidden',{window,document:{getElementById:id=>feedback[id]},label});fn({type:'submit',target:{closest:()=>form},preventDefault:()=>{prevented=true},stopImmediatePropagation:()=>{stopped=true}});assert(prevented&&stopped);assert.match(feedback.shiftFeedback.textContent,/synchronisation|connexion|indisponible/i);assert.equal(feedback.reservationMessage.textContent,'')});
const formSource=fs.readFileSync(path.join(dir,'service-v3-shifts.js'),'utf8');
const submitSource=formSource.slice(formSource.indexOf("form.addEventListener('submit',async"),formSource.lastIndexOf('})();'));
function formFixture({fail=false}={}){
 let submit,resolve,reject,writes=0;
 const wait=new Promise((res,rej)=>{resolve=res;reject=rej});
 const feedback={textContent:''},button={disabled:false},els={shiftFeedback:feedback};
 for(const [key,shift] of Object.entries(shifts)){
  els['shift-'+key+'-enabled']={checked:shift.enabled};
  els['shift-'+key+'-start']={value:shift.start};
  els['shift-'+key+'-end']={value:shift.end};
 }
 const form={addEventListener:(type,fn)=>{assert.equal(type,'submit');submit=fn},querySelector:()=>button};
 const window={RestoSharedReservations:[],RestoWeeklyScheduleDraft:()=>weekly,RestoSaveSharedHours:(...args)=>{writes++;assert.equal(args[3],weekly);return wait},RestoErrors:{diagnostic(){},message(e,fallback){return e.business?e.message:fallback}}};
 vm.runInNewContext(submitSource,{form,window,document:{getElementById:id=>els[id]},names:['lunch','dinner'],durationSelect:{value:'90'},weekendFields:{},localStorage:{setItem(){throw Error('Connected state cannot write localStorage')}}});
 const pending=submit({preventDefault(){}});
 return {feedback,button,writes,pending,finish:()=>fail?reject(Object.assign(Error('Enregistrement reçu, mais horaires partagés non confirmés.'),{business:true})):resolve({})};
}
test('hours submit immediately shows real pending state, then confirms and re-enables button',async()=>{
 const x=formFixture();assert.equal(x.button.disabled,true);assert.match(x.feedback.textContent,/Enregistrement des horaires et vérification/);assert.equal(x.writes,1);
 x.finish();await x.pending;assert.match(x.feedback.textContent,/Horaires et durée enregistrés/);assert.equal(x.button.disabled,false);
});
test('hours submit displays an explicit readback refusal and re-enables button',async()=>{
 const x=formFixture({fail:true});x.finish();await x.pending;assert.match(x.feedback.textContent,/non confirmés/);assert.equal(x.button.disabled,false);
});

test('hours release: exact versions, readback fix cannot use stale unversioned assets',async()=>{
 const html=fs.readFileSync(path.join(dir,'v3-connected.html'),'utf8'),sw=fs.readFileSync(path.join(dir,'sw.js'),'utf8');
 const release=JSON.parse(fs.readFileSync(path.join(dir,'app-release.json'),'utf8'));
 assert.equal(release.currentVersion,html.match(/<meta name="restomanager-version" content="([^"]+)">/)[1]);
 const refs=[...html.matchAll(/(?:src|href)="([^"]+\?v=[^"]+-hours-save1(?:-lf405-claim1(?:-lf366-policy1)?)?(?:-lf411)?(?:-lfrecfix1(?:-lfdeskguide1)?(?:-lf391desk3(?:-lfrecdoc1)?(?:-lfrecmentions1(?:-lf366resp1(?:-rm173off2(?:-lfcdfr2)?)?)?)?)?)?)"/g)].map(m=>m[1]);
 assert.equal(refs.length,3);
 const exact=[...new Set(refs)];assert.equal(exact.length,2);
 for(const entry of exact)assert.ok(sw.includes(JSON.stringify(entry)),entry);
 for(const scope of ['/','/RestoManager/']){
  const origin='http://localhost', listeners=new Map(), current=new Map();
  let offline=false, pending;
  const key=v=>new URL(typeof v==='string'?v:v.url,origin).href;
  vm.runInNewContext(sw,{URL,Response,caches:{open:async()=>({put:async(k,v)=>current.set(key(k),v)}),match:async(k,o)=>o?.cacheName?current.get(key(k)):(key(k).includes('?')?undefined:{old:true})},self:{location:new URL(origin),registration:{scope:origin+scope},addEventListener:(n,f)=>listeners.set(n,f)},fetch:async u=>{if(offline)throw Error('offline');return {ok:true,source:key(u)}}});
  listeners.get('install')({waitUntil:p=>{pending=p}});await pending;offline=true;
  const get=async u=>{pending=undefined;listeners.get('fetch')({request:{url:u,method:'GET',mode:'cors'},respondWith:p=>{pending=p}});return pending?await pending:null};
  for(const entry of exact){const u=origin+scope+entry;assert.equal((await get(u)).source,u);current.delete(u);assert.equal((await get(u)).type,'error',u);}
  assert.equal(await get(origin+scope+'employee-station.html?v=1'),null);
  assert.equal(await get('https://lykoybacslvmhtzftqsf.supabase.co/functions/v1/rm-employee'),null);
 }
});
