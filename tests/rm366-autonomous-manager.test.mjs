import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import {readWorkPolicy,renderWorkPolicyChoice,renderWorkProfile} from '../ui/employee/rm-employee-work-policy.mjs';
const manager=(await import('node:fs')).readFileSync('ui/employee/rm-employee-manager.mjs','utf8');
const gateway=(await import('node:fs')).readFileSync('supabase/functions/_shared/rm-employee-gateway.mjs','utf8');
const pureSource=manager.slice(manager.indexOf('export function enrollmentStatus'),manager.indexOf('/* Lien')).replaceAll('export function ','function ');
const {enrollmentStatus,rankManagement}=new Function(pureSource+';return {enrollmentStatus,rankManagement};')();
const {employeeHandler}=await import('data:text/javascript;base64,'+Buffer.from(gateway).toString('base64'));
// Parse complete ESM without linking or activating its real imports.
const kindStub='const bindEmployeeUI=()=>{},esc=x=>String(x),mountPinPad=()=>{},employeeRequest=()=>{},ROLE_LABELS={},svg=()=>{};\n';
const {approvedStationUrl,serviceSelectionAddress}=await import('data:text/javascript;base64,'+Buffer.from(kindStub+manager.replace(/^import .*$/gm,'')).toString('base64'));
const results=[];const test=(name,fn)=>{results.push(Promise.resolve().then(fn).then(()=>({name,pass:true}),e=>({name,pass:false,error:e.message})))};
const c={ok:true,available:0}, rank={id:'a',name:'Terrasse'}, service={day:'2026-12-25',key:'lunch'}, uid='10000000-0000-4000-8000-000000000001', profile='20000000-0000-4000-8000-000000000002', origin='https://dev.livefloor.fr', station='https://station.example.invalid', managerAlias='https://restomanager-v3-supabase-integration.onrender.com';
test('native zero pool permitted only by positive verdict',()=>assert.equal(enrollmentStatus({...c,canEnroll:true,autonomousEnrollment:true}).canEnroll,true));
test('native denial overrides nonzero legacy count',()=>assert.equal(enrollmentStatus({...c,available:9,canEnroll:false,autonomousEnrollment:true}).canEnroll,false));
test('temporary message native denied',()=>assert.match(enrollmentStatus({...c,canEnroll:false,autonomousEnrollment:true}).message,/plus tard/));
test('legacy canEnroll true for positive count',()=>assert.equal(enrollmentStatus({...c,available:1}).canEnroll,true));
test('legacy canEnroll false for zero',()=>assert.equal(enrollmentStatus(c).canEnroll,false));
for(const [desc,value] of [
 ['partial',{...c,available:4,canEnroll:true}],['partial other',{...c,available:4,autonomousEnrollment:true}],['wrong type',{...c,canEnroll:'true',autonomousEnrollment:true}],['both falsy wrong',{...c,canEnroll:null,autonomousEnrollment:false}],['missing count',{ok:true}],['negative count',{ok:true,available:-1}],['numeric string',{ok:true,available:'3'}],['unsafe huge',{ok:true,available:1e100}],['denied',{ok:false,canEnroll:true,autonomousEnrollment:true}]
])test('fail closed '+desc,()=>assert.equal(enrollmentStatus(value).canEnroll,false));
test('new disabled legacy verdict positive remains valid',()=>assert.equal(enrollmentStatus({...c,canEnroll:true,autonomousEnrollment:false}).canEnroll,true));
test('no ranks explains service and action',()=>{let x=rankManagement({service,ranks:[]});assert.equal(x.ranks.length,0);assert.match(x.message,/déjeuner du 25\/12\/2026/);assert.match(x.message,/Rangs du service/);});
test('dinner date',()=>assert.match(rankManagement({service:{...service,key:'dinner'},ranks:[]}).message,/dîner/));
test('missing service denied',()=>assert.equal(rankManagement({ranks:[rank]}).address,null));
test('malformed rank list denied',()=>assert.equal(rankManagement({service,ranks:[rank,{id:'bad id',name:'x'}]}).ranks.length,0));
test('duplicate rank list denied',()=>assert.equal(rankManagement({service,ranks:[rank,rank]}).ranks.length,0));
test('actual saved ranks unchanged',()=>assert.deepEqual(rankManagement({service,ranks:[rank]}).ranks,[rank]));
const nativeStation='https://livefloor-employee-dev.onrender.com/employee-station.html';
const legacyStation='https://restomanager-employee-qa-dev.onrender.com/employee-station.html';
const location={href:origin+'/v3-connected.html'};
const stationFixture=state=>({station:state.autonomousEnrollment===true?nativeStation:legacyStation,...state});
const submit=async({state,operation='assign-rank',fields={rank:'a'},authenticated=true,requestOrigin=origin,dbResult={ok:true},id=profile,busy=false})=>{
 let cb, payload, writes=[],m={textContent:''};
 const fragment=manager.slice(manager.indexOf("body.addEventListener('submit',event=>{"),manager.indexOf('  bindEmployeeUI(data,'));
 new Function('body','FormData','state','requiresPad','change','askPin','message','enrollmentStatus','rankManagement','busy','approvedStationUrl','location','workPolicy','policyPreviouslyAvailable',fragment)({addEventListener:(type,fn)=>cb=fn},class {constructor(){return Object.entries(fields)}},stationFixture(state),()=>false,(op,f)=>payload={operation:op,...f},()=>{},m,enrollmentStatus,rankManagement,busy,approvedStationUrl,location,null,false);
 cb({target:{closest:()=>({dataset:{employeeOperation:operation,...(id?{id}:{})}})},preventDefault(){},submitter:null});
 if(!payload)return {writes,payload,message:m.textContent};
 const handler=employeeHandler({config:{managerOrigin:managerAlias,managerOrigins:[origin],stationOrigin:station},managerId:async()=>authenticated?uid:null,database:{manage:async(...a)=>{writes.push(a);return {...dbResult}}}});
 const r=await handler(new Request('https://qa.example.invalid/employee',{method:'POST',headers:{Origin:requestOrigin,'Content-Type':'application/json',Authorization:'Bearer a.b.c'},body:JSON.stringify(payload)}));return {status:r.status,result:await r.json(),writes,payload,message:m.textContent};
};
const ready={...c,service,ranks:[rank],profiles:[{id:profile,role:'server'}]};
test('empty rank null crosses actual gateway',async()=>{let r=await submit({state:ready,fields:{rank:''}});assert.equal(r.status,200);assert.equal(r.writes[0][4],null);assert.equal(r.writes[0][5],'2026-12-25:lunch')});
test('saved rank exact service crosses actual gateway',async()=>{let r=await submit({state:ready});assert.equal(r.writes[0][4],'a');assert.equal(r.writes[0][5],'2026-12-25:lunch')});
test('legacy manager domain same contract',async()=>assert.equal((await submit({state:ready,requestOrigin:managerAlias})).status,200));
test('station cannot invoke manager',async()=>{let r=await submit({state:ready,requestOrigin:station});assert.equal(r.status,403);assert.equal(r.writes.length,0)});
test('unauthenticated manager rejected',async()=>{let r=await submit({state:ready,authenticated:false});assert.equal(r.status,403);assert.equal(r.writes.length,0)});
test('forged rank blocked by UI',async()=>assert.equal((await submit({state:ready,fields:{rank:'foreign'}})).payload,undefined));
test('zero saved ranks cannot submit empty/guess',async()=>{let r=await submit({state:{...ready,ranks:[]},fields:{rank:''}});assert.equal(r.payload,undefined);assert.match(r.message,/Rangs du service/)});
test('host cannot receive rank',async()=>assert.equal((await submit({state:{...ready,profiles:[{id:profile,role:'host'}]}})).payload,undefined));
test('no service cannot submit',async()=>assert.equal((await submit({state:{...ready,service:null}})).payload,undefined));
test('server refusal on saved rank remains refusal',async()=>assert.equal((await submit({state:ready,dbResult:{ok:false,code:'denied'}})).status,403));
const enrol=(state,extra={})=>submit({state,operation:'enroll',fields:{name:'Tablette'},id:null,...extra});
test('native positive verdict enroll request only',async()=>{let r=await enrol({...c,canEnroll:true,autonomousEnrollment:true});assert.equal(r.status,200);assert.deepEqual(r.writes[0],[uid,'enroll',null,'Tablette',null,null,null,null])});
test('native false prevents direct submit',async()=>assert.equal((await enrol({...c,available:3,canEnroll:false,autonomousEnrollment:true})).payload,undefined));
test('legacy positive enroll preserved',async()=>assert.equal((await enrol({...c,available:1})).status,200));
test('no_station HTTP409 preserved',async()=>assert.equal((await enrol({...c,available:1},{dbResult:{ok:false,code:'no_station'}})).status,409));
test('rate limit HTTP429, no false success',async()=>{let r=await enrol({...c,canEnroll:true,autonomousEnrollment:true},{dbResult:{ok:false,code:'pairing_rate_limited'}});assert.equal(r.status,429);assert.equal(r.result.ok,false)});
test('rate limit scoped to enroll',async()=>assert.equal((await submit({state:ready,dbResult:{ok:false,code:'pairing_rate_limited'}})).status,403));
test('no invented stock / obsolete technical labels',()=>{assert(!manager.includes('opérateur DEV'));assert(!manager.includes('contrat RM-RELEASE-05'));assert(!manager.includes('identité de poste disponible'));assert(!manager.includes('<b>${available}</b>'))});

const renderFragment=manager.slice(manager.indexOf('  const rankOf = id'),manager.indexOf('  async function reload('));
const renderFixture=(state,policy=null)=>{
 const build=new Function('state','enrollmentStatus','rankManagement','svg','esc','ROLE_LABELS','HEX','POST_STATES','initials','serviceSelectionAddress','approvedStationUrl','location','workPolicy','policyPreviouslyAvailable','renderWorkPolicyChoice','renderWorkProfile',`
 const details={open:true},data={innerHTML:''}; let confirming=null,editing=null,expandedProfile=null,adding=false,selectedService=null;
 ${renderFragment}
 render();return data.innerHTML;`);
 return build(stationFixture({...state,posts:state.posts??[],profiles:state.profiles??[]}),enrollmentStatus,rankManagement,()=>'',x=>String(x),{server:'Serveur',host:'Accueil'},/^#[0-9a-f]{6}$/i,{},x=>String(x??'?').slice(0,1),serviceSelectionAddress,approvedStationUrl,location,policy,!!policy,renderWorkPolicyChoice,renderWorkProfile)
};
const enrollmentForm=html=>{let i=html.indexOf('id="rmtmEnroll">');return i<0?'':html.slice(i,html.indexOf('</form>',i));};
test('exact render native permission enables both submit controls',()=>{let html=renderFixture({...ready,canEnroll:true,autonomousEnrollment:true});let f=enrollmentForm(html);assert(f);assert(!f.includes('disabled'));assert(!html.includes('<b>0</b>'))});
test('exact render denied disables both controls',()=>{let f=enrollmentForm(renderFixture({...ready,canEnroll:false,autonomousEnrollment:true}));assert.equal((f.match(/disabled/g)||[]).length,2)});
test('exact render empty ranks shows guidance and disabled control',()=>{let html=renderFixture({...ready,ranks:[]});assert.match(html,/Rangs du service/);assert.match(html,/<select name="rank" disabled/);assert.match(html,/<button[^>]+disabled>Attribuer/);});
test('exact render saved ranks option available',()=>{let html=renderFixture(ready);assert.match(html,/<option value="a"[^>]*>Terrasse/);assert(!html.match(/<select name="rank" disabled/))});
test('busy submit cannot send another rank mutation',async()=>assert.equal((await submit({state:ready,busy:true})).payload,undefined));
test('native enrollment rejects an unapproved or legacy station even on positive verdict',async()=>{
 for(const bad of [null,'https://foreign.example.invalid/employee-station.html',legacyStation]){
  const state={...c,canEnroll:true,autonomousEnrollment:true,station:bad};
  const r=await enrol(state);assert.equal(r.payload,undefined);assert.equal(r.writes.length,0);assert.match(r.message,/Adresse du poste indisponible/);
  const form=enrollmentForm(renderFixture(state));assert.equal((form.match(/disabled/g)||[]).length,2);
 }
});
test('legacy enrollment rejects native station',async()=>{
 const state={...c,available:1,station:nativeStation};
 assert.equal((await enrol(state)).payload,undefined);
 assert.equal((enrollmentForm(renderFixture(state)).match(/disabled/g)||[]).length,2);
});
test('explicit OFF policy renders service grant and hides rank assignment, no administrative rights',()=>{
 const policy=readWorkPolicy({ok:true,workPolicy:1,ranksEnabled:false,profiles:[{id:profile,workWithoutRank:true,allergiesAllowed:false,reinforcement:null}]},ready.profiles);
 const html=renderFixture(ready,policy);assert.match(html,/Rangs désactivés/);assert.match(html,/Tout le service/);assert.match(html,/Autoriser l’accès aux allergies/);
 assert(!html.includes('data-employee-operation="assign-rank"'));assert(!html.includes('data-employee-operation="work-policy-set-reinforcement"'));
});
test('explicit ON policy renders bounded reinforcement on actual rank',()=>{
 const policy=readWorkPolicy({ok:true,workPolicy:1,ranksEnabled:true,profiles:[{id:profile,workWithoutRank:false,allergiesAllowed:false,reinforcement:null}]},ready.profiles);
 const html=renderFixture(ready,policy);assert.match(html,/data-employee-operation="assign-rank"/);assert.match(html,/Attribuer le renfort temporaire/);assert.match(html,/15 minutes/);
});
const all=await Promise.all(results);
console.log(JSON.stringify({passed:all.filter(x=>x.pass).length,total:all.length,fail:all.filter(x=>!x.pass)}));
if(all.some(x=>!x.pass))process.exitCode=1;

