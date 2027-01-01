'use strict';
// Unit exercise of the test harness, NOT of PHP, Docker, the candidate or a mail transport.
const {test}=require('node:test');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const script=path.join(__dirname,'shim-test.cjs');
const simulatedRunner=`#!/usr/bin/env node
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const spool=process.argv[2],r=JSON.parse(fs.readFileSync(0,'utf8')),mode=process.env.QA_SIMULATED_MODE;
const reject=()=>{process.stderr.write('FAIL synthetic relay request\\n');process.exit(2)};
if(mode==='launch-failure')process.exit(125);
if(mode==='signal')process.kill(process.pid,'SIGTERM');
if(mode==='wrong-stderr'){process.stderr.write('other\\n');process.exit(2)}
if(mode==='wrong-stdout'){process.stdout.write('unexpected\\n');reject()}
if(mode==='mutated-refusal'){fs.writeFileSync(path.join(spool,'.relay.lock'),'');reject()}
const expected='o2s-'+crypto.createHash('sha256').update('rm015-'+r.id).digest('hex');
const file=path.join(spool,r.id+'.json');
if(r.recipient!=='synthetic@example.test'||r.receipt!==expected||fs.existsSync(file))reject();
fs.writeFileSync(path.join(spool,'.relay.lock'),'');
fs.writeFileSync(file,JSON.stringify(r)+'\\n',{flag:'wx'});
process.stdout.write('PASS synthetic persisted acceptance\\n');
`;
for(const mode of ['launch-failure','signal','wrong-stderr','wrong-stdout','mutated-refusal','simulated-ok']){
 test('shim test contract: '+mode,()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lf452-contract-')),spool=path.join(dir,'spool'),runner=path.join(dir,'runner');
  try{
   fs.mkdirSync(spool);fs.writeFileSync(runner,simulatedRunner,{mode:0o700});
   const result=spawnSync(process.execPath,[script,spool,runner],{encoding:'utf8',env:{...process.env,QA_SIMULATED_MODE:mode},timeout:15000});
   assert.equal(result.error,undefined);
   assert.equal(result.status===0,mode==='simulated-ok');
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
 });
}
test('Docker cleanup uses only validated CID and exact run label; no real Docker',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lf452-cleanup-mock-'));
 try{
  const cids=path.join(dir,'cids'),calls=path.join(dir,'calls'),own='a'.repeat(64),foreign='b'.repeat(64),gone='c'.repeat(64),preexisting='d'.repeat(64);
  fs.mkdirSync(cids);fs.mkdirSync(path.join(cids,'php.fake'));
  fs.writeFileSync(path.join(cids,'php.fake','owned.cid'),own);
  fs.writeFileSync(path.join(cids,'foreign.cid'),foreign);
  fs.writeFileSync(path.join(cids,'gone.cid'),gone);
  fs.writeFileSync(path.join(cids,'empty.cid'),'');
  fs.writeFileSync(path.join(cids,'collision.cid'),'lf452-integration.random-pg');
  fs.symlinkSync(path.join(cids,'foreign.cid'),path.join(cids,'link.cid'));
  const all=fs.readFileSync(path.join(__dirname,'run-integrated.sh'),'utf8');
  const functions=all.split('# BEGIN OWNED CLEANUP\n')[1].split('# END OWNED CLEANUP')[0];
  const mock=`
set -euo pipefail
cid_root="$1"; calls="$2"; lab_tag="lf452-integration.random"
docker(){
 [[ "$1" = --host && "$2" = unix:///var/run/docker.sock ]] || return 99
 shift 2
 local id="\${!#}"
 if [[ "$1" = container && "$2" = inspect ]]; then
   case "$id" in
      ${own}) printf '%s|%s\\n' "$id" "$lab_tag";;
      ${foreign}) printf '%s|%s\\n' "$id" "other-run";;
      ${preexisting}) printf '%s|%s\\n' "$id" "$lab_tag";;
      *) return 1;;
   esac
 elif [[ "$1" = rm ]]; then printf '%s\\n' "$id" >> "$calls"
 else return 99
 fi
}
${functions}
cleanup_owned
`;
  const r=spawnSync('bash',['-ec',mock,'--',cids,calls],{encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);
  assert.deepEqual(fs.readFileSync(calls,'utf8').trim().split('\n'),[own]);
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
});
