'use strict';
// Protected DEV synthetic lab only. No raw API bodies, tokens, credentials or customer records in logs.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {createHash}=require('node:crypto');
const BACKEND='https://lykoybacslvmhtzftqsf.supabase.co';
const TENANT='6a750000-0000-4000-8000-000000000001';
const DAY='2027-01-05', SERVICE='dinner', START='2027-01-05T17:00:00.000Z', END='2027-01-05T18:30:00.000Z';
const candidate='6994004e699ceb14464fdd5cf9e884d7915a20bb';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const run=process.env.GITHUB_RUN_ID||'',attempt=process.env.GITHUB_RUN_ATTEMPT||'';
const stageName=(s)=>{stage=s;};let stage='preflight';
function check(ok,msg){if(!ok)throw new Error(msg);}
const allowed=new Set(['rm384_room_states_v1','rm384_set_room_state_v1','rm384_reception_slot_capacity_v1','booking_draft_v3','guest_mentions_read_v1','guest_mentions_write_v1','cancel_reservation_v3','delete_cancelled_reservation_v3']);
const keyFor=(r,a)=>{const h=createHash('sha256').update('RM395HOSTED\0'+r+':'+a).digest('hex');return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-8${h.slice(17,20)}-${h.slice(20,32)}`;};
function cfg(src){const m=src.match(/\{name:'DEV',url:'(https:\/\/[^']+)',publishableKey:'([^']+)'\}/);check(m&&m[1]===BACKEND&&m[2].length>20,'DEV configuration mismatch');return m[2];}
if(process.argv.includes('--self-test')){
 assert.match(keyFor('123','1'),uuid);assert.notEqual(keyFor('123','1'),keyFor('123','2'));assert.equal(allowed.has('guest_mentions_write_v1'),true);assert.equal(allowed.has('arbitrary'),false);
 assert.throws(()=>cfg("{name:'DEV',url:'https://prod.invalid',publishableKey:'abcdefghijklmnopqrstuvw'}"));console.log('PASS synthetic guard self-test; no network');process.exit(0);
}
check(process.env.RM395_QA_LIVE==='1'&&process.env.RM395_SHA===candidate&&/^\d{1,20}$/.test(run)&&/^\d{1,8}$/.test(attempt),'activation/ref/run missing');
check(process.env.RM_QA_RESTAURANT_PASSWORD&&process.env.RM_QA_RECEPTION_PASSWORD,'QA credentials missing');
const apikey=cfg(fs.readFileSync('candidate/restomanager-env.js','utf8'));
const marker='RM395QA-'+run+'-'+attempt, draft=keyFor(run,attempt), hotel='990395';
async function req(path,token,body){
 check(/^\/(auth\/v1\/token\?grant_type=password|auth\/v1\/logout|rest\/v1\/(rpc\/[a-z_0-9]+|staff_profiles\?|restaurant_tables\?|reservations\?))/.test(path),'route allowlist');
 const r=await fetch(BACKEND+path,{method:body===undefined?'GET':'POST',headers:{apikey,...(token?{Authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)}),redirect:'error',signal:AbortSignal.timeout(20000)});
 let result=null;try{result=await r.json();}catch{}return {ok:r.ok,status:r.status,result};
}
async function rpc(name,token,args,expected){
 check(allowed.has(name),'RPC allowlist'); const r=await req('/rest/v1/rpc/'+name,token,args);
 if(expected){check(!r.ok&&r.result?.code===expected,'expected exact server refusal');return;}
 check(r.ok,'RPC failed'); return r.result;
}
async function login(email,password,role){const r=await req('/auth/v1/token?grant_type=password',null,{email,password}); check(r.ok&&r.result?.access_token&&uuid.test(r.result?.user?.id),'auth failed');const access=r.result.access_token,id=r.result.user.id;
 const p=await req('/rest/v1/staff_profiles?select=user_id,restaurant_id,role,active&user_id=eq.'+id,access);
 check(p.ok&&p.result.length===1&&p.result[0].user_id===id&&p.result[0].restaurant_id===TENANT&&p.result[0].role===role&&p.result[0].active===true,'QA tenant/role mismatch');return access;}
const args={p_day:DAY,p_key:SERVICE};const slot={p_starts:[START]};const mentions={v:1,vip:true,regular:false,occasion:null};
let admin=null,reception=null,room=null,reservation=null,roomTouched=false,draftTouched=false;
const rooms=()=>rpc('rm384_room_states_v1',admin,args);
async function setRoom(state){const r=await rooms();check(r.rooms.some(x=>x.room_id===room&&x.active),'QA room absent');return rpc('rm384_set_room_state_v1',admin,{...args,p_room:room,p_state:state,p_expected_revision:r.revision});}
async function capacity(token){const a=await rpc('rm384_reception_slot_capacity_v1',token,slot);check(Array.isArray(a)&&a.length===1&&a[0].status==='known'&&Number.isInteger(a[0].openSeats)&&Number.isInteger(a[0].freeSeats)&&a[0].freeSeats>=0&&a[0].freeSeats<=a[0].openSeats&&Date.parse(a[0].start)===Date.parse(START),'real aggregate unknown or invalid');return a[0];}
async function verifyFixture(id){check(uuid.test(id),'fixture id invalid');const p=await req('/rest/v1/reservations?select=id,restaurant_id,guest_name,hotel_room,status&id=eq.'+id+'&restaurant_id=eq.'+TENANT,admin);check(p.ok&&Array.isArray(p.result),'fixture verification unavailable');if(p.result.length===0)return null;check(p.result.length===1&&p.result[0].restaurant_id===TENANT&&p.result[0].guest_name===marker&&p.result[0].hotel_room===hotel,'fixture identity mismatch, no deletion');return p.result[0];}
async function cleanup(){let clean=true;stageName('cleanup');if(!admin)return false;
 if(draftTouched){try{const d=await rpc('booking_draft_v3',admin,{p_key:draft,p_action:'release'});const id=reservation||d?.reservation_id||d?.booking;if(id){const f=await verifyFixture(id);if(f){if(f.status!=='cancelled')await rpc('cancel_reservation_v3',admin,{p_reservation_id:id});await rpc('delete_cancelled_reservation_v3',admin,{p_reservation_id:id});check(await verifyFixture(id)===null,'fixture not deleted');}}}catch{clean=false;}}
 if(roomTouched&&room){try{await setRoom('open');const r=await rooms();check(r.rooms.find(x=>x.room_id===room)?.state==='open','room not restored');}catch{clean=false;}}
 if(reception)await req('/auth/v1/logout?scope=local',reception,{}).catch(()=>{});await req('/auth/v1/logout?scope=local',admin,{}).catch(()=>{});return clean;
}
(async()=>{let passed=false,failedStage='preflight';try{
 stageName('two authenticated roles in fictitious lab');admin=await login('qa.restaurant.a@example.com',process.env.RM_QA_RESTAURANT_PASSWORD,'fb_admin');reception=await login('qa.reception@example.com',process.env.RM_QA_RECEPTION_PASSWORD,'reception');console.log('PASS two real DEV Auth sessions, lab only');
 stageName('initial capacity and rights');const base=await rooms();check(base.rooms.length>=2&&base.rooms.filter(x=>x.active).every(x=>x.state==='open')&&Number.isInteger(base.capacity.open_seats)&&base.capacity.open_seats>0,'lab initial state mismatch');room=base.rooms.filter(x=>x.active).map(x=>x.room_id).sort()[0];check(uuid.test(room),'room invalid');const c0=await capacity(reception);check(c0.openSeats===base.capacity.open_seats,'capacity differs from manager');await rpc('rm384_room_states_v1',reception,args,'42501');await rpc('rm384_set_room_state_v1',reception,{...args,p_room:room,p_state:'reserve',p_expected_revision:base.revision},'42501');console.log('PASS Reception aggregate only, manager room rights enforced');
 stageName('temporarily reserve fictitious room');roomTouched=true;await setRoom('reserve');const state=await rooms();check(state.rooms.find(x=>x.room_id===room)?.state==='reserve'&&state.capacity.open_seats<base.capacity.open_seats&&state.capacity.physical_seats===base.capacity.physical_seats,'room state/capacity mismatch');const c1=await capacity(reception);check(c1.openSeats===state.capacity.open_seats&&c1.openSeats<c0.openSeats,'Reception capacity not updated');console.log('PASS room reserve updates real Reception capacity without changing physical seats');
 stageName('closed/reserve table hold refused');const t=await req('/rest/v1/restaurant_tables?select=id&restaurant_id=eq.'+TENANT+'&room_id=eq.'+room+'&active=eq.true&limit=1',admin);check(t.ok&&t.result.length===1&&uuid.test(t.result[0].id),'QA table absent');draftTouched=true;await rpc('booking_draft_v3',admin,{p_key:draft,p_action:'hold',p_start:START,p_end:END,p_guests:1,p_tables:[t.result[0].id]},'23P01');await setRoom('open');check((await capacity(reception)).openSeats===c0.openSeats,'reopen capacity mismatch');console.log('PASS reserve blocks held table; reopen restores capacity');
 stageName('synthetic hotel reservation');const h=await rpc('booking_draft_v3',admin,{p_key:draft,p_action:'hold',p_start:START,p_end:END,p_guests:1,p_tables:[t.result[0].id]});check(h?.tables?.length===1&&h.tables[0]===t.result[0].id,'fixture hold mismatch');const b=await rpc('booking_draft_v3',admin,{p_key:draft,p_action:'confirm',p_name:marker,p_room:hotel,p_notes:null});check(uuid.test(b?.booking),'fixture confirmation failed');reservation=b.booking;check(await verifyFixture(reservation),'fixture unavailable');console.log('PASS synthetic booking after reopen');
 stageName('private guest mentions');const a=await rpc('guest_mentions_read_v1',reception,{p_ids:[reservation]});check(a?.length===1&&a[0].revision===0&&a[0].mentions===null,'initial mention mismatch');const w=await rpc('guest_mentions_write_v1',reception,{p_id:reservation,p_revision:0,p_mentions:mentions});check(w?.revision===1&&w.mentions?.vip===true,'mention write incorrect');const m=await rpc('guest_mentions_read_v1',admin,{p_ids:[reservation]});check(m?.length===1&&m[0].revision===1&&m[0].mentions?.vip===true,'manager could not read');await rpc('guest_mentions_write_v1',admin,{p_id:reservation,p_revision:0,p_mentions:null},'RM001');const z=await rpc('guest_mentions_write_v1',admin,{p_id:reservation,p_revision:1,p_mentions:null});check(z?.revision===2&&z.mentions===null,'tombstone mismatch');const last=await rpc('guest_mentions_read_v1',reception,{p_ids:[reservation]});check(last[0].revision===2&&last[0].mentions===null,'Reception reread mismatch');console.log('PASS private mentions, two roles, stale write refused and monotonic deletion');passed=true;
 }catch{failedStage=stage;console.error('FAIL controlled step: '+failedStage);}
 finally{const clean=await cleanup();if(clean)console.log('PASS fixture removed and room reopened; verify lab state row and idempotence metadata separately');else console.error('CLEANUP NOT VERIFIED; stop and inspect only this QA marker');if(!passed||!clean)process.exitCode=1;}})().catch(()=>{console.error('FAIL unexpected guard; no raw details');process.exitCode=1;});
