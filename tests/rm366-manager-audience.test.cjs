const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const src=fs.readFileSync(require('node:path').resolve(__dirname,'../ui/employee/rm-employee-manager.mjs'),'utf8');
const A=Object.getPrototypeOf(async()=>{}).constructor;
const legacy='https://restomanager-employee-qa-dev.onrender.com/employee-station.html',native='https://livefloor-employee-dev.onrender.com/employee-station.html',manager='https://dev.livefloor.fr',code='a'.repeat(64),id='test-post';
const hook=src.slice(src.indexOf('/* Lien d\'association'),src.indexOf('function qrSvg'));
const moduleFn=new Function(hook.replaceAll('export function','function')+'\nreturn {stationPairLink, pairingStation:typeof pairingStation==="function"?pairingStation:null, approvedStationUrl:typeof approvedStationUrl==="function"?approvedStationUrl:null}');
const mod=moduleFn();
const oldState={ok:true,station:legacy,available:2,posts:[{id}]},nativeState={ok:true,station:native,autonomousEnrollment:true,canEnroll:true,posts:[{id,postOrigin:'legacy_auth',station:legacy}]};
const response=(postOrigin,station)=>({ok:true,pairCode:code,...(postOrigin===undefined?{}:{postOrigin}),...(station===undefined?{}:{station})});
const get=(state,res,op='enroll',location=manager)=>mod.pairingStation?mod.pairingStation(res,state,op,{id},new URL(location)):state.station;
for(const [name,state,res,op,expected] of [
 ['legacy old contract',oldState,response(), 'enroll',legacy],
 ['native association',nativeState,response('native',native),'enroll',native],
 ['legacy rotation despite native default',nativeState,response('legacy_auth',legacy),'rotate-post',legacy],
 ['legacy rotation without explicit station',nativeState,response('legacy_auth'),'rotate-post',null],
 ['legacy rotation with native station',nativeState,response('legacy_auth',native),'rotate-post',null],
 ['wrong provenance native enrollment',nativeState,response('legacy_auth',legacy),'enroll',null],
 ['unknown provenance',nativeState,response('external',native),'enroll',null],
 ['missing response station on native',nativeState,response('native'),'enroll',null],
 ['missing provenance on native',nativeState,response(undefined,native),'enroll',null],
 ['malicious host',nativeState,response('native','https://livefloor-employee-dev.onrender.com.evil.test/employee-station.html'),'enroll',null],
 ['query injection',nativeState,response('native',native+'?redirect=x'),'enroll',null],
 ['fragment injection',nativeState,response('native',native+'#x'),'enroll',null],
 ['userinfo injection',nativeState,response('native','https://x@livefloor-employee-dev.onrender.com/employee-station.html'),'enroll',null],
 ['wrong page',nativeState,response('native','https://livefloor-employee-dev.onrender.com/login.html'),'enroll',null],
 ['legacy stale list with native response',oldState,response('native',native),'enroll',null],
 ['unspecified rotation target',{...nativeState,posts:[]},response('legacy_auth',legacy),'rotate-post',null],
 ['native rotation after enrollment disabled',{...nativeState,station:legacy,autonomousEnrollment:false,posts:[{id,postOrigin:'native',station:native}]},response('native',native),'rotate-post',native],
 ['new inactive legacy data with provenance',{...oldState,autonomousEnrollment:false},response('legacy_auth',legacy),'enroll',legacy],
])test(name,()=>assert.equal(get(state,res,op),expected));
test('loopback fixture allowed only same origin',()=>{const local='http://127.0.0.1:8089/employee-station.html';assert.equal(get({...oldState,station:local},response(),'enroll','http://127.0.0.1:8089/v3-connected.html'),local);assert.equal(get({...oldState,station:local},response(),'enroll',manager),null);});
test('manager link not exposed on unknown URL',()=>{assert.equal(mod.approvedStationUrl?.('javascript:alert(1)',new URL(manager)),null);assert.equal(mod.approvedStationUrl?.(native,new URL(manager),'native'),native);});
const changeSrc=src.slice(src.indexOf('  async function change('),src.indexOf('  function askPin('));
test('invalid route never shows credential nor signs out',async()=>{
 const events=[],result=response('native','https://evil.test/employee-station.html');const state=nativeState;
 const f=new A('result','state','events','mod','legacy','native','code','id','location',`
 let busy=false,revision=1,confirming=null,editing=null,message={textContent:''},details={open:true},doc={visibilityState:'visible'};
 const request=async()=>result, reload=async()=>events.push('reload'), requiresPad=()=>false, showCredential=(...args)=>events.push('show'),clearCredential=()=>events.push('clear'),stationPairLink=mod.stationPairLink,pairingStation=mod.pairingStation;
 const window={RestoBookingDraft:{close:async()=>events.push('closeDraft')}},supabase={auth:{signOut:async()=>{events.push('logout');return {error:null}},getSession:async()=>({data:{session:null}})}};
 ${changeSrc};return change('enroll',{name:'Appareil fictif'},{here:true});`);
 const out=await f(result,state,events,mod,legacy,native,code,id,{...new URL(manager),origin:manager,href:manager,replace:()=>events.push('navigate')});
 assert.equal(out.ok,false);assert.equal(events.includes('show'),false);assert.equal(events.includes('logout'),false);assert.equal(events.includes('navigate'),false);assert.equal(events.includes('reload'),true);
});
