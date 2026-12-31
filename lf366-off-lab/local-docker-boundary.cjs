'use strict';
// Only the existing local Unix socket. Pure injectable boundary for tests; actual runtime remains dormant.
const assert=require('node:assert/strict');const {spawnSync}=require('node:child_process');
const SOCKET='unix:///var/run/docker.sock',SOURCE_LABEL={key:'restomanager.mission',value:'rm012-isolated'};
function makeLocalDocker(baseEnv=process.env,spawn=spawnSync){
 const env={...baseEnv};for(const k of Object.keys(env))if(k.startsWith('DOCKER_')||k.startsWith('GIT_'))delete env[k];env.DOCKER_HOST=SOCKET;
 return async(args)=>{
  assert.ok(Array.isArray(args)&&args.every(x=>typeof x==='string'));
  assert.ok(!args.some(x=>x==='-H'||x.startsWith('-H=')||x.startsWith('--host')||x.startsWith('--context')),'endpoint override forbidden');
  // This independent boundary is inventory/inspect/remove only. The reviewed fixture uses its own explicit socket for SQL.
  assert.ok((args[0]==='container'&&args[1]==='ls')||(args[0]==='image'&&args[1]==='inspect')||args[0]==='inspect'||(args[0]==='rm'&&args[1]==='-f'&&args.length===3),'local Docker action outside custody boundary');
  const r=spawn('docker',['--host='+SOCKET,...args],{env,encoding:'utf8',timeout:45000,maxBuffer:8*1024*1024});
  return {code:Number.isInteger(r.status)?r.status:1,stdout:r.stdout||'',stderr:r.stderr||''};
 };
}
async function removeExact(docker,name,label){
 assert.match(name,/^[a-z0-9-]+$/);const list=()=>docker(['container','ls','--all','--filter','name=^/'+name+'$','--format','{{.Names}}']);let got=await list();assert.equal(got.code,0,'cleanup inventory');const names=got.stdout.trim().split('\n').filter(Boolean);assert.ok(names.length<=1&&names.every(x=>x===name),'cleanup exact name only');
 if(names.length){const inspected=await docker(['inspect',name]);assert.equal(inspected.code,0,'cleanup inspect');const rows=JSON.parse(inspected.stdout);assert.equal(rows.length,1);const x=rows[0];assert.equal(x.Name,'/'+name);assert.equal(x.Config.Labels?.[label.key],label.value,'cleanup identity label');const removed=await docker(['rm','-f',name]);assert.equal(removed.code,0,'cleanup removal exit');got=await list();assert.equal(got.code,0,'cleanup after inventory');assert.equal(got.stdout.trim(),'','cleanup exact container remains')}
 return {code:0,removed:names.length===1};
}
const prefix=pid=>{assert.ok(Number.isSafeInteger(pid)&&pid>0);return 'rm012-tests-'+pid+'-'};
async function initialInventory(docker,pid){
 const namePrefix=prefix(pid),expected=new RegExp('^'+namePrefix+'[0-9a-f]{1,6}$');
 // Deliberately filter by exact PID prefix regardless of label, so unexpected labels are not hidden.
 const r=await docker(['container','ls','--all','--filter','name=^/'+namePrefix,'--format','{{.Names}}']);assert.equal(r.code,0,'initial fixture inventory');const names=r.stdout.trim().split('\n').filter(Boolean);assert.ok(new Set(names).size===names.length&&names.every(x=>expected.test(x)),'unexpected initial fixture name');return names;
}
async function cleanupInitialFailure(docker,pid){const names=await initialInventory(docker,pid);assert.ok(names.length<=1,'ambiguous initial fixture cleanup, no removal');if(names.length===0)return {code:0,removed:false};return removeExact(docker,names[0],SOURCE_LABEL)}
async function startInitialFixture(start,docker,pid,notice=()=>{}){
 const pre=await initialInventory(docker,pid);assert.equal(pre.length,0,'preexisting initial fixture prefix, STOP without removal');
 try{const source=await start();assert.match(source?.container||'',new RegExp('^'+prefix(pid)+'[0-9a-f]{1,6}$'),'fixture helper returned unexpected name');const names=await initialInventory(docker,pid);assert.deepEqual(names,[source.container],'initial fixture custody not unique');const inspected=await docker(['inspect',source.container]);assert.equal(inspected.code,0);const rows=JSON.parse(inspected.stdout);assert.equal(rows.length,1);assert.equal(rows[0].Name,'/'+source.container);assert.equal(rows[0].Config.Labels?.[SOURCE_LABEL.key],SOURCE_LABEL.value);return source;}
 catch(error){try{const result=await cleanupInitialFailure(docker,pid);notice(result.removed?'CLEANUP initial helper failure: exactly one own disposable container removed and absence verified':'CLEANUP initial helper failure: exact own prefix absent, no removal needed');}catch{notice('CLEANUP initial helper failure: unverified, STOP/manual local socket inventory only for exact process prefix '+prefix(pid));throw Error('initial fixture cleanup failed; no broad removal');}throw error;}
}
module.exports={SOCKET,SOURCE_LABEL,makeLocalDocker,removeExact,initialInventory,cleanupInitialFailure,startInitialFixture};
