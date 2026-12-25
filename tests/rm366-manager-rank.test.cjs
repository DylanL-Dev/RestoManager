const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const src=fs.readFileSync(require('node:path').resolve(__dirname,'../ui/employee/rm-employee-manager.mjs'),'utf8');
const fragment=src.slice(src.indexOf('export function rankManagement'),src.indexOf('function qrSvg'));
const mod=new Function(fragment.replaceAll('export function','function')+'\nreturn {rankManagement, serviceSelectionAddress:typeof serviceSelectionAddress==="function"?serviceSelectionAddress:null, selectedServiceMatches:typeof selectedServiceMatches==="function"?selectedServiceMatches:null};')();
const rank={id:'rang-a',name:'A'},day='2026-12-30',address=day+':dinner';
const state=(open=true)=>({ok:true,service:{day,key:'dinner',open},ranks:[rank]});
test('selected day/service real calendar validation',()=>{assert.equal(mod.serviceSelectionAddress?.(day,'dinner'),address);assert.equal(mod.serviceSelectionAddress?.('2026-02-31','lunch'),null);assert.equal(mod.serviceSelectionAddress?.('0000-01-01','lunch'),null);assert.equal(mod.serviceSelectionAddress?.(day,'all'),null);});
test('closed service cannot show persisted ranks as assignable',()=>{const r=mod.rankManagement(state(false));assert.equal(r.address,null);assert.deepEqual(r.ranks,[]);assert.match(r.message,/fermé/i);});
test('open actual service preserves existing rank ids',()=>{const r=mod.rankManagement(state());assert.equal(r.address,address);assert.deepEqual(r.ranks,[rank]);});
test('explicit selection response must match date/key and actual boolean open flag',()=>{assert.equal(mod.selectedServiceMatches?.(state(),address),true);assert.equal(mod.selectedServiceMatches?.(state(false),address),true);for(const q of [{...state(),service:{day,key:'lunch',open:true}},{...state(),service:{day,key:'dinner'}},{ok:false,service:{day,key:'dinner',open:true}},{...state(),service:{day:'2026-12-31',key:'dinner',open:true}}])assert.equal(mod.selectedServiceMatches?.(q,address),false);});
test('current default remains compatible with original contract',()=>{assert.equal(mod.selectedServiceMatches?.({ok:true,service:{day,key:'dinner'}},null),true);assert.equal(mod.rankManagement({ok:true,service:{day,key:'dinner'},ranks:[rank]}).address,address);});
test('invalid server date cannot enable assignment',()=>assert.equal(mod.rankManagement({ok:true,service:{day:'2026-02-31',key:'lunch'},ranks:[rank]}).address,null));
test('selected service requests list address, mismatched response clears data and cannot silently fall back',async()=>{const segment=src.slice(src.indexOf('  async function reload('),src.indexOf('  function showCredential('));const calls=[],events=[],next={...state(),service:{day:'2026-12-31',key:'dinner',open:true}};const A=Object.getPrototypeOf(async()=>{}).constructor;
 const run=new A('next','address','calls','events','mod',`let revision=1,selectedService=address,state={ok:true,profiles:[{id:'p'}]},message={textContent:''},data={replaceChildren(){events.push('clear')}};const request=async(...args)=>{calls.push(args);return next},render=()=>events.push(['render',state.ok,state.profiles?.length]),selectedServiceMatches=mod.selectedServiceMatches;
 ${segment}
 await reload();return {state,message:message.textContent};`);
 const out=await run(next,address,calls,events,mod);assert.deepEqual(calls,[['list',{address}]]);assert.equal(out.state.ok,false);assert.equal(out.state.profiles.length,0);assert.ok(out.message);
});
