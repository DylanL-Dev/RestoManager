// DRAFT LOCAL ONLY. No direct table SQL, no runtime SQL construction.
'use strict';
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const receipt=id=>'o2s-'+createHash('sha256').update('rm015-'+id).digest('hex');
const eq=(a,b)=>assert.deepEqual(a,b,'QA cleanup invariant');
const yes=x=>assert.equal(x,true,'QA cleanup invariant');
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
// Trusted STOP attestation interface, LOCAL LAB ONLY. No live adapter exists.
// A verified signature authenticates the attestation, not external facts by itself.
// Signer must be a separately trusted operator-side adapter that actually holds
// admission/lease locks and inspects real runtime/ledger states. Never create a
// production adapter that echoes requested values or claims synthetic inbox proof.
const {createHmac,randomBytes,timingSafeEqual}=require('node:crypto');
const drainVerifiers=new WeakSet();
const hex64=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const absoluteTime=x=>typeof x==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(x)&&Number.isFinite(Date.parse(x));
const canon=value=>{
 if(value===null||typeof value==='boolean'||typeof value==='string')return JSON.stringify(value);
 if(typeof value==='number'&&Number.isSafeInteger(value))return String(value);
 if(Array.isArray(value))return '['+value.map(canon).join(',')+']';
 if(value&&typeof value==='object'&&Object.getPrototypeOf(value)===Object.prototype)return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canon(value[k])).join(',')+'}';
 throw Error('Invalid drain evidence');
};
function requireDrainVerifier(v){if(typeof v!=='function'||!drainVerifiers.has(v))throw Error('Trusted drain verifier required');}
function createDrainVerifier({adapter,attestationKey,stopGeneration,runId,operatorLease,relayCodeHash,cronCodeHash,stopStateHash}){
 if(typeof adapter!=='function'||!Buffer.isBuffer(attestationKey)||attestationKey.length!==32)throw Error('Missing trusted STOP adapter');
 for(const id of [stopGeneration,runId,operatorLease])yes(uuid(id));
 for(const h of [relayCodeHash,cronCodeHash,stopStateHash])yes(hex64(h));
 // Keys supplied only in protected process; never derive from relay/worker HMAC,
 // never pass to adapter as argument or write in logs. Operator signer configured separately.
 const key=Buffer.from(attestationKey);
 const check=async expected=>{
  if(!expected||!uuid(expected.scope)||!uuid(expected.tenant)||!uuid(expected.request)||!uuid(expected.reservation)||!absoluteTime(expected.starts)||
    !Number.isSafeInteger(expected.version)||expected.version<1||!['ARM_CONFIRMATION','ROTATE','CLEANUP'].includes(expected.mode)||
    !['before','beforeCommit'].includes(expected.stage)||!Array.isArray(expected.jobs))throw Error('Invalid drain expectation');
  const requiredCount={ARM_CONFIRMATION:0,ROTATE:1,CLEANUP:2}[expected.mode];eq(expected.jobs.length,requiredCount);
  expected.jobs.forEach((j,i)=>{eq(Object.keys(j).sort(),['event','id','receipt']);yes(uuid(j.id));eq(j.receipt,receipt(j.id));eq(j.event,i===0?'confirmed':'reminder');});
  expected=JSON.parse(canon(expected)); // isolate mutable caller objects from adapter
  const challenge=randomBytes(32).toString('hex'),requestedAt=Date.now();
  const request={protocol:'lf-mail-qa-stop-proof-v1',challenge,requestedAt,runId,operatorLease,stopGeneration,relayCodeHash,cronCodeHash,stopStateHash,expected};
  const wire=canon(request);
  let timer;
  try{
   const proof=await Promise.race([adapter(JSON.parse(wire)),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('STOP attestation timed out')),3500);})]);
   if(!proof||Object.getPrototypeOf(proof)!==Object.prototype||!proof.evidence||!hex64(proof.signature))throw Error('Missing signed STOP proof');
   eq(Object.keys(proof).sort(),['evidence','signature']);
   const e=proof.evidence;
   const digest=createHmac('sha256',key).update('lf-mail-qa-stop-proof-v1\n'+canon(e),'utf8').digest();
   if(!timingSafeEqual(digest,Buffer.from(proof.signature,'hex')))throw Error('Invalid STOP proof signature');
   const now=Date.now();
   eq(Object.keys(e).sort(),['request','observedAt','leaseUntil','admission','cronDisabled','manualAdmissionDisabled','relayLockHeld','cronLockHeld','inflightHttp','inflightSmtp','otherSending','accepted','inbox','armedScope'].sort());
   eq(canon(e.request),wire);
   yes(Number.isSafeInteger(e.observedAt)&&e.observedAt>=requestedAt&&e.observedAt<=now&&now-e.observedAt<=3500&&now-requestedAt<=5000);
   yes(Number.isSafeInteger(e.leaseUntil)&&e.leaseUntil>=now+5000&&e.leaseUntil<=now+120000);
   eq(e.admission,'STOP');eq(e.armedScope,null);yes(e.cronDisabled);yes(e.manualAdmissionDisabled);yes(e.relayLockHeld);yes(e.cronLockHeld);
   eq([e.inflightHttp,e.inflightSmtp,e.otherSending],[0,0,0]);
   // Receipt exact set and durable accepted state, no extra job accepted for this run;
   // unrelated historical ledger entries retained, not exposed or read into output.
   eq(e.accepted,expected.jobs.map(j=>({id:j.id,event:j.event,receipt:j.receipt,state:'accepted'})));
   yes(Array.isArray(e.inbox));eq(e.inbox.length,requiredCount);
   e.inbox.forEach((m,i)=>{
    const j=expected.jobs[i];eq(Object.keys(m).sort(),['id','event','receipt','messageId','evidenceHash'].sort());
    eq([m.id,m.event,m.receipt,m.messageId],[j.id,j.event,j.receipt,'<'+j.receipt+'@livefloor.fr>']);yes(hex64(m.evidenceHash));
   });
   // Never leak attestation signature, proof contents, hash of inbox mail or recipient.
   return {validated:true,stopGeneration,operatorLease};
  }finally{clearTimeout(timer);}
 };
 drainVerifiers.add(check);return check;
}



// Attestation boundary unchanged. The real adapter must be independently verified; no live adapter is shipped.
// The caller supplies one fresh direct operator session for the whole transaction.
const identity = `SELECT (
 current_user = session_user AND session_user = 'lfqa_operator'
 AND current_setting('role') = 'none'
 AND current_setting('transaction_isolation') = 'read committed'
 AND nullif(current_setting('request.jwt.claim.sub',true),'') IS NULL
 AND nullif(current_setting('request.jwt.claims',true),'') IS NULL
 AND EXISTS (SELECT FROM pg_catalog.pg_roles r WHERE r.rolname=session_user
   AND r.rolcanlogin AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolinherit OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
   AND NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid))
) AS value`;
const commands=Object.freeze({
 arm:'SELECT lf_mail_qa_operator.arm_confirmation($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8::integer,$9::integer,$10::timestamptz,$11::text,$12::timestamptz) AS value',
 rotate:'SELECT lf_mail_qa_operator.rotate_reminder($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8::uuid,$9::uuid,$10::integer,$11::integer,$12::timestamptz,$13::timestamptz,$14::text,$15::timestamptz) AS value',
 clean:'SELECT lf_mail_qa_operator.cleanup($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8::uuid,$9::uuid,$10::uuid,$11::integer,$12::integer,$13::timestamptz,$14::text,$15::text,$16::text) AS value',
 seal:'SELECT lf_mail_qa_operator.seal($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::timestamptz,$7::text,$8::text) AS value',
});
const expectedResult=Object.freeze({
 arm:{phase:'ARMED',obsoleteConfirmationSuperseded:true,queuedExact:1},
 rotate:{phase:'ARMED',event:'reminder',queueUnchanged:true,confirmationPreserved:true},
 clean:{state:'OFF',reservationCancelled:true,capacityAvailable:true,cancellationJobsSuppressed:2,priorJobsUnchanged:true,outsideQueueUnchanged:true},
});
async function transact(client,kind,args,seal,expectedDrain,checkDrain){
 requireDrainVerifier(checkDrain);
 let started=false,committed=false;
 const q=(sql,params=[])=>client.query(sql,params);
 const one=async(sql,params)=>{const a=await q(sql,params);eq(a.rowCount,1);eq(a.rows.length,1);return a.rows[0].value};
 try{
  await checkDrain({...expectedDrain,stage:'before'});
  await q('BEGIN ISOLATION LEVEL READ COMMITTED');started=true;
  await q("SET LOCAL lock_timeout='5s'");await q("SET LOCAL statement_timeout='30s'");
  eq(await one(identity,[]),true);
  const result=await one(commands[kind],args);eq(result,expectedResult[kind]);
  // The SQL function retains all transaction locks through this second external STOP proof.
  await checkDrain({...expectedDrain,stage:'beforeCommit'});
  eq(await one(commands.seal,seal),true);
  const completion=await q('COMMIT');
  eq(completion?.command,'COMMIT');committed=true;
  return result;
 }catch(error){
  if(started&&!committed){try{await q('ROLLBACK')}catch{}}
  const label={arm:'arming',rotate:'rotation',clean:'cleanup'}[kind];
  // Never expose raw query/recipient/token/SQL error; acknowledgement loss is an uncertain outcome.
  throw Error('QA '+label+' stopped; preserve fence and relay STOP; reconcile exact transaction before any retry');
 }
}
function common(p){
 for(const k of ['scope','tenant','request','reservation','confirmation','obsolete'])yes(uuid(p[k]));
 yes(Number.isSafeInteger(p.version)&&p.version>=2&&p.version<=2147483645);
 yes(Number.isSafeInteger(p.obsoleteVersion)&&p.obsoleteVersion>=1&&p.obsoleteVersion<p.version);
 yes(absoluteTime(p.starts));yes(typeof p.email==='string'&&p.email.trim()===p.email&&p.email.length>=3&&p.email.length<=320);
}
async function armConfirmation(client,p,checkDrain){
 requireDrainVerifier(checkDrain);common(p);yes(uuid(p.sentinel));yes(new Set([p.sentinel,p.scope,p.confirmation,p.obsolete]).size===4);yes(absoluteTime(p.expires));
 p={...p};
 return transact(client,'arm',[p.sentinel,p.scope,p.tenant,p.request,p.reservation,p.confirmation,p.obsolete,p.version,p.obsoleteVersion,p.starts,p.email,p.expires],
  [p.scope,p.tenant,p.request,p.confirmation,p.version,p.starts,'confirmed','ARMED'],
  {scope:p.sentinel,tenant:p.tenant,request:p.request,reservation:p.reservation,version:p.version,starts:p.starts,mode:'ARM_CONFIRMATION',jobs:[]},checkDrain);
}
async function rotateReminder(client,p,checkDrain){
 requireDrainVerifier(checkDrain);common(p);for(const k of ['previousScope','confirmationLease','reminder'])yes(uuid(p[k]));
 yes(new Set([p.previousScope,p.scope,p.confirmation,p.obsolete,p.reminder]).size===5);yes(absoluteTime(p.previousExpiry)&&absoluteTime(p.expires));eq(p.confirmationReceipt,receipt(p.confirmation));
 p={...p};
 return transact(client,'rotate',[p.previousScope,p.scope,p.tenant,p.request,p.reservation,p.confirmation,p.confirmationLease,p.obsolete,p.reminder,p.version,p.obsoleteVersion,p.starts,p.previousExpiry,p.email,p.expires],
  [p.scope,p.tenant,p.request,p.reminder,p.version,p.starts,'reminder','ARMED'],
  {scope:p.previousScope,tenant:p.tenant,request:p.request,reservation:p.reservation,version:p.version,starts:p.starts,mode:'ROTATE',jobs:[{id:p.confirmation,event:'confirmed',receipt:p.confirmationReceipt}]},checkDrain);
}
async function cleanup(client,p,checkDrain){
 requireDrainVerifier(checkDrain);common(p);for(const k of ['confirmationLease','reminder','reminderLease','operation'])yes(uuid(p[k]));
 yes(new Set([p.confirmation,p.reminder,p.obsolete]).size===3);yes(hex64(p.tokenHash));yes(typeof p.slug==='string'&&p.slug.length>0&&p.slug.length<=256);
 eq(p.confirmationReceipt,receipt(p.confirmation));eq(p.reminderReceipt,receipt(p.reminder));
 p={...p};
 return transact(client,'clean',[p.scope,p.tenant,p.request,p.reservation,p.confirmation,p.confirmationLease,p.reminder,p.reminderLease,p.obsolete,p.operation,p.version,p.obsoleteVersion,p.starts,p.email,p.tokenHash,p.slug],
  [p.scope,p.tenant,p.request,p.reminder,p.version,p.starts,'reminder','OFF'],
  {scope:p.scope,tenant:p.tenant,request:p.request,reservation:p.reservation,version:p.version,starts:p.starts,mode:'CLEANUP',jobs:[{id:p.confirmation,event:'confirmed',receipt:p.confirmationReceipt},{id:p.reminder,event:'reminder',receipt:p.reminderReceipt}]},checkDrain);
}
module.exports={armConfirmation,rotateReminder,cleanup,receipt,createDrainVerifier};
