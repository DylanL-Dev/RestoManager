'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),read=file=>fs.readFileSync(path.join(root,file),'utf8');
const {integrate,LOT,MODULES}=require('../scripts/lf366-hotel-integration.cjs');
const post='../supabase/proposals/lf366-hotel-reception-post/',station='https://hotel-pin.example.invalid',project='https://lykoybacslvmhtzftqsf.supabase.co';
const env={RM_HOTEL_RECEPTION_GATEWAY:'protected-dev',RM_HOTEL_RECEPTION_DESK:'on',RM_HOTEL_RECEPTION_BOOKING:'on',RM_HOTEL_RECEPTION_POST:'on',
 RM_HOTEL_RECEPTION_MANAGER_ORIGIN:'https://dev.livefloor.fr',RM_HOTEL_RECEPTION_STATION_ORIGIN:station,RM_HOTEL_RECEPTION_STATION_PAGE:station+'/reception-hotel-dev.html',
 RM_HOTEL_RECEPTION_PIN_PEPPER:'2'.repeat(64),RM_HOTEL_RECEPTION_DATABASE_URL:'postgresql://rm_hotel_reception_login:fixture-only@db.lykoybacslvmhtzftqsf.supabase.co:5432/postgres',SUPABASE_URL:project,SUPABASE_ANON_KEY:'fixture-only'};
const call=(handler,origin,operation='challenge')=>handler(new Request(project+'/functions/v1/rm-hotel-reception',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({operation})}));

test('entrée Edge : sans configuration complète et exacte, aucune connexion et aucune réponse utile',async()=>{
 const {hotelReceptionRuntime,hotelReceptionConfig}=await import(post+'edge-runtime.mjs');
 let opened=0;const build=values=>hotelReceptionRuntime({env:name=>values[name],connect:()=>{opened++;return {begin(){throw Error('aucune base');}};}});
 assert.equal((await call(build(env),station)).status,200);assert.equal(opened,1);
 const bad=[['GATEWAY','on'],['DESK','oui'],['DESK','off'],['BOOKING','true'],['POST','1'],['REQUIRE_AAL2','oui'],['STATION_PAGE',''],['STATION_PAGE','https://autre.example.invalid/reception-hotel-dev.html'],
  ['STATION_PAGE',station+'/reception-hotel-dev.html?x=1'],['DATABASE_URL',''],['DATABASE_URL',env.RM_HOTEL_RECEPTION_DATABASE_URL.replace('rm_hotel_reception_login','postgres')],['DATABASE_URL',env.RM_HOTEL_RECEPTION_DATABASE_URL+'?sslmode=disable']];
 for(const [key,value] of bad){const values={...env,['RM_HOTEL_RECEPTION_'+key]:value};assert.equal(hotelReceptionConfig(name=>values[name]),null,key+'='+value);assert.equal((await call(build(values),station)).status,404,key+'='+value);}
 for(const key of ['SUPABASE_URL','SUPABASE_ANON_KEY'])assert.equal((await call(build({...env,[key]:''}),station)).status,404,key);
 assert.equal((await call(build({}),station)).status,404);assert.equal(opened,1,'base jamais ouverte si la configuration est fermée');
 for(const key of ['PIN_PEPPER','MANAGER_ORIGIN'])assert.equal((await call(build({...env,['RM_HOTEL_RECEPTION_'+key]:''}),station)).status,404,key);
});
test('origines existantes du poste Restaurant et de la gestion : refusées comme poste Réception',async()=>{
 const {hotelReceptionRuntime}=await import(post+'edge-runtime.mjs');
 for(const origin of ['https://livefloor-employee-dev.onrender.com','https://restomanager-employee-qa-dev.onrender.com','https://dev.livefloor.fr','https://restomanager-v3-supabase-integration.onrender.com']){
  const values={...env,RM_HOTEL_RECEPTION_STATION_ORIGIN:origin,RM_HOTEL_RECEPTION_STATION_PAGE:origin+'/reception-hotel-dev.html'};
  assert.equal((await call(hotelReceptionRuntime({env:name=>values[name],connect:()=>({})}),origin)).status,404,origin);
 }
 assert.equal(require('../scripts/build-rm366-station.cjs').ASSETS.some(name=>/hotel/.test(name)),false,'paquet du poste Restaurant : aucune page Hôtel');
});
test('admission : seul un refus de connexion avant transaction est rejoué',async()=>{
 const {boundedAdmission}=await import(post+'edge-runtime.mjs');const full=()=>Object.assign(Error('x'),{code:'53300'}),waits=[];
 let n=0;assert.equal(await boundedAdmission({begin:async body=>{if(n++<2)throw full();return body({});}},async ms=>waits.push(ms)).begin(async()=>'ok'),'ok');assert.deepEqual(waits,[250,650]);
 n=0;await assert.rejects(boundedAdmission({begin:async body=>{n++;await body({});throw full();}},async()=>{}).begin(async()=>1));assert.equal(n,1,'opération commencée : jamais rejouée');
 n=0;await assert.rejects(boundedAdmission({begin:async()=>{n++;throw full();}},async()=>{}).begin(async()=>1));assert.equal(n,4);
});
test('homonymes : repère court, commun aux deux écrans, complet si les fins sont égales',async()=>{
 const {distinctLabels,nameKey}=await import('../ui/reception-hotel/hotel-post-names.mjs');
 assert.equal(nameKey('  Hélène-Martin '),nameKey('helene MARTIN'));
 const id=(a,b)=>`${a}0000000-0000-4000-8000-00000000${b}`,labels=distinctLabels([{id:id(1,'ab12'),label:'Hélène Martin'},{id:id(2,'cd34'),label:'helene martin'},{id:id(3,'cd34'),label:'Paul'}]);
 assert.deepEqual([...labels.values()],['Hélène Martin (repère AB12)','helene martin (repère CD34)','Paul']);
 const same=distinctLabels([{id:id(1,'ab12'),label:'A'},{id:id(2,'ab12'),label:'a'}]);assert.equal(new Set(same.values()).size,2);
});
const done=read('sw.js').includes(LOT),files=done?new Map():integrate(root),after=file=>files.get(file)??read(file);
test('raccord : drapeaux éteints, Responsable et canal DEV seulement, formulaires autorisés, une seule version',()=>{
 const auth=after('v3-connected-auth.js'),html=after('v3-connected.html');
 for(const flag of ['reception','post'])assert.equal(html.split(`<meta name="restomanager-hotel-${flag}" content="off">`).length,2);
 const guard=auth.lastIndexOf("if(profile.role==='fb_admin'&&employeeChannel==='dev'",auth.indexOf('mountHotelReceptionManagement'));
 assert.ok(guard>0&&auth.slice(guard,auth.indexOf('mountHotelReceptionManagement')).split('\n').length<12);
 assert.match(auth,/permittedHotel=!window\.RestoReception&&form\?\.dataset\?\.form&&form\.closest\('#manageHotelReception'\)/);assert.match(auth,/permittedEmployees\|\|permittedHotel\);/);
 assert.equal(new Set([...html.matchAll(/v3-connected-auth\.js\?v=([\w.-]+)/g)].map(m=>m[1])).size,1);
 if(!done){const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'lf366-'));try{ // seconde application : arrêt sans écriture
  for(const file of ['v3-connected-auth.js','v3-connected.html','sw.js',...MODULES.map(x=>x.split('?')[0])]){fs.mkdirSync(path.dirname(path.join(dir,file)),{recursive:true});fs.writeFileSync(path.join(dir,file),after(file));}
  assert.throws(()=>integrate(dir),/déjà raccordé/);}finally{fs.rmSync(dir,{recursive:true,force:true});}}
});
for(const scope of ['/','/RestoManager/'])test('raccord : hors ligne, version exacte ou refus, jamais une ancienne sous '+scope,async()=>{
 const origin='http://localhost',listeners=new Map(),stores=new Map();let offline=false,pending;const key=x=>new URL(typeof x==='string'?x:x.url,origin).href;
 vm.runInNewContext(after('sw.js'),{URL,Response,self:{location:new URL(origin),registration:{scope:origin+scope},addEventListener:(n,f)=>listeners.set(n,f)},
  caches:{open:async n=>{if(!stores.has(n))stores.set(n,new Map());return {put:async(k,v)=>void stores.get(n).set(key(k),v)};},match:async(k,o)=>{for(const [n,s] of stores)if((!o?.cacheName||o.cacheName===n)&&s.has(key(k)))return s.get(key(k));}},
  fetch:async x=>{if(offline)throw Error('offline');return {ok:true,source:key(x),clone(){return this}};}});
 listeners.get('install')({waitUntil:p=>{pending=p}});await pending;offline=true;const current=[...stores.values()][0];
 const get=async url=>{listeners.get('fetch')({request:{url,method:'GET',mode:'cors'},respondWith:p=>{pending=p},waitUntil(){}});return pending;};
 const auth=after('v3-connected.html').match(/((?:lfcdfr2\/)?v3-connected-auth\.js\?v=[\w.-]+)/)[1]; // raccord LF-CDF-01 : chemin neuf lfcdfr2/
 for(const ref of [...MODULES,auth]){const url=origin+scope+ref;assert.equal((await get(url))?.source,url,ref);current.delete(url);stores.set('ancien',new Map([[url.split('?')[0],{old:true}]]));assert.equal((await get(url)).type,'error',ref);stores.delete('ancien');}
});
