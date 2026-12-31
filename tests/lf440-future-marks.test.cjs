'use strict';
// Regression: future confirmed reservations need visibly distinct guest mentions, without
// moving a customer, changing availability, or disclosing private notes/allergies.
const test=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const src=fs.readFileSync(path.resolve(__dirname,'../rm-livefloor.js'),'utf8');
test('real projection and plan preserve scope, future mark and selected arrival',async t=>{
  const cut=(a,b)=>{let i=src.indexOf(a),j=src.indexOf(b,i);assert(i>=0&&j>i);return src.slice(i,j)};
  const data=await import('../rm-livefloor-data.mjs'),expected=await import('../ui/live-floor/lf-expected-panel.mjs'),ui=await import('../ui/live-floor/lf-guest-mentions-ui.mjs'),icons=await import('../ui/live-floor/lf-icons.mjs');
  const stateCode=cut('const active = r =>','const freeUntil =');
  const badgeCode=cut(src.includes('function canPreviewGuestMentions(')?'function canPreviewGuestMentions(':'function badges(it, st) {','function render() {');
  const bannerCode=cut('function banner() {',"$('#arrival').addEventListener('click'");
  const make=new Function('floorReservations','splitArrivals','planMarksHTML','badgesHTML','esc',`let NOW=923,T0=NOW,REAL=true,LAY={alert:true,rangs:false},mode='serve',bridge={employee:false,presence:20,scope:()=> 'scope',restaurant:()=>true};let S,snapshot={scope:'scope',fresh:true},rankScope='all',rankTables=new Set(),place,moveRes;const rankContext=()=>({scope:rankScope,rankTables}),live=()=>NOW===T0,hm=t=>String(Math.floor(t/60)).padStart(2,'0')+':'+String(t%60).padStart(2,'0');const el={hidden:true,innerHTML:'',replaceChildren(){this.innerHTML=''}};const $=()=>el,rank=()=>({recs:[],message:''}),roomOf=()=>({name:'fixture'}),I=()=>'',IC={},serviceReady=()=>true;
${stateCode}
${badgeCode}
${bannerCode}
return {setup(rows,options={}){S={res:rows,role:'resp'};T0=options.historical?NOW-5:NOW;REAL=true;mode=options.edit?'edit':'serve';LAY.alert=options.alert!==false;bridge.employee=Boolean(options.employee);bridge.restaurant=()=>!options.nonrestaurant;snapshot.scope=options.foreign?'other':'scope';snapshot.fresh=options.stale!==true;rankScope=options.rank?'mine':'all';rankTables=new Set(options.rank??[]);place=S.res[0]},state,badges,arrival(){banner();return el.innerHTML}};`);
  const api=make(data.floorReservations,expected.splitArrivals,ui.planMarksHTML,ui.badgesHTML,icons.esc);
  const tb={name:'T2',shape:'round',w:80,h:80}, t3={...tb,name:'T3'};const origin=Date.parse('2026-12-31T00:00Z');const frame={origin,s:1140,e:1290,key:'dinner',now:923};
  const row={id:'fixture',status:'confirmed',duration:90,guests:2,tables:[2],guestMentions:{v:1,regular:true}};
  const engine={scheduledStart:r=>origin+(r.minute??1140)*60000};
  const setup=(rows=[row],opt)=>api.setup(data.floorReservations(rows,frame,engine,90),opt);
  const star=s=>s.includes('data-mention="regular"');const mark=t=>api.badges(t,api.state(t));
  await t.test('T2 next reservation remains free but shows future star and hour',()=>{setup();assert.equal(api.state(tb).k,'free');assert(api.state(tb).next.mentions.regular);assert(star(mark(tb)));assert.match(mark(tb),/À venir · 19:00/);assert(!star(mark(t3)))});
  await t.test('revisable or suggested table has no fixed star, selected arrival does',()=>{setup([{...row,capacityRevisable:true}]);assert(!star(mark(tb)));assert(star(api.arrival()))});
  await t.test('current installed client has priority over future',()=>{setup([{...row,id:'cur',status:'seated',seatedAt:new Date(origin+900*60000).toISOString(),minute:900,guestMentions:{v:1,vip:true}},row]);assert.match(mark(tb),/data-mention="vip"/);assert(!star(mark(tb)))});
  await t.test('different service',()=>{setup([{...row,minute:1300}]);assert(!star(mark(tb)))});
  for (const [name,opt] of [['foreign scope',{foreign:true}],['employee',{employee:true}],['no rank',{rank:[]}],['alerts off',{alert:false}],['stale snapshot',{stale:true}],['historical view',{historical:true}],['nonrestaurant',{nonrestaurant:true}],['edit mode',{edit:true}]]) await t.test(name,()=>{setup([row],opt);assert(!star(mark(tb)));assert(!star(api.arrival()))});
  await t.test('own rank retains visible star',()=>{setup([row],{rank:['T2']});assert(star(mark(tb)))});
  await t.test('partial merged rank denied',()=>{setup([{...row,tables:[2,3]}],{rank:['T2']});assert(!star(mark(tb)))});
  await t.test('future cap and no new private details',()=>{setup([{...row,allergies:'SECRET_FIXTURE',guestMentions:{v:1,regular:true,vip:true,occasion:'birthday'}}]);assert(star(mark(tb)));assert.match(mark(tb),/\+1/);assert.doesNotMatch(mark(tb),/SECRET_FIXTURE|data-mention="allergy"/)});
});
test('arrival placement button has explicit high-contrast foreground and keyboard focus',()=>{
  const css=JSON.parse(src.match(/^const LF_CSS = (.*);$/m)[1]);
  assert.match(css,/\.arrival\s*\[data-service-booking\]\s*\{[^}]*background\s*:\s*var\(--panel\)[^}]*color\s*:\s*var\(--ink\)/);
  assert.match(css,/\.arrival\s*\[data-service-booking\]:focus-visible\s*\{[^}]*outline\s*:/);
});

test('valid arrival selection closes its overlay before detached-row click, safely focuses close',()=>{
  const code=src.slice(src.indexOf('function startPlace(id) {'),src.indexOf('function cancel() {'));
  const scenario=new Function('options',`let NOW=923,S={res:[{id:'one'},{id:'two'}]},place=options.previous?S.res[0]:null,moveRes=null,sel=null,drawerOpen=options.open,roomF='all',innerWidth=834,svg={clientWidth:800},bridge={scope:()=>options.scope?'scope':''},focus='',events=[];
  const pop={hidden:false},button={getClientRects:()=>options.visible?[{}]:[],focus(){focus='close'}},drawerBtn={focus(){focus='drawer'}},$=selector=>selector==='#pop'?pop:selector==='.stage'?{scrollIntoView(){events.push('scroll')}}:button;
  const live=()=>true,setT=()=>{},banner=()=>events.push('banner'),render=()=>events.push('render'),sideRender=()=>events.push('detach-row'),overlayDrawer=()=>options.overlay,setDrawer=(open,focus)=>{drawerOpen=open;events.push('drawer-close')},rank=()=>({recs:[]}),cancel=()=>{place=null;events.push('cancel')};
  ${code}
  startPlace(options.id);return {drawerOpen,focus,events,place:place?.id};`);
  const base={open:true,scope:true,overlay:true,visible:true,id:'one'};
  const selected=scenario(base);assert.equal(selected.drawerOpen,false);assert.equal(selected.focus,'close');assert.equal(selected.place,'one');assert.deepEqual(selected.events,['banner','render','detach-row','drawer-close','scroll']);
  assert.equal(scenario({...base,visible:false}).focus,'drawer');
  for(const opt of [{id:'missing'},{scope:false},{overlay:false},{previous:true}]){const result=scenario({...base,...opt});assert.equal(result.drawerOpen,true);assert.equal(result.focus,'');}
  assert.equal(scenario({...base,open:false}).focus,'');
});
