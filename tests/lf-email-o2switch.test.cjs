'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHmac}=require('node:crypto');
const shared=f=>import('../supabase/functions/_shared/'+f+'.mjs');
const endpoint='https://mail-dev.livefloor.fr/relay.php', key='11'.repeat(32),recipient='test@example.test',
 id='rm015-12345678-1234-4234-8234-123456789abc',now=1798650000000;
const message={to:recipient,fromName:'Restaurant fictif via LiveFloor',subject:'Confirmation fictive',text:'Fictif',html:'<p>Fictif</p>'};
const config=(changes={})=>({url:endpoint,hmacKey:key,testRecipient:recipient,now:()=>now,...changes});

test('o2switch transport binds one exact DEV URL, body, timestamp and idempotency key',async()=>{
 const {o2switchTransport}=await shared('lf-o2switch-mail');let request;
 const send=o2switchTransport(config({fetcher:async(url,options)=>{request={url,options};return new Response(JSON.stringify({id:'o2s-'+'a'.repeat(64)}))}}));
 assert.deepEqual(await send(message,{idempotencyKey:id}),{id:'o2s-'+'a'.repeat(64)});
 const {options:o}=request;assert.equal(request.url,endpoint);assert.equal(o.method,'POST');assert.equal(o.redirect,'error');assert.ok(o.signal);
 assert.deepEqual(JSON.parse(o.body),message);assert.equal(o.headers['X-LF-Timestamp'],String(now/1000));assert.equal(o.headers['Idempotency-Key'],id);
 const expected=createHmac('sha256',Buffer.from(key,'hex')).update('lf-mail-v1\n'+o.headers['X-LF-Timestamp']+'\n'+id+'\n'+o.body,'utf8').digest('hex');
 assert.equal(o.headers['X-LF-Signature'],expected);assert.notEqual(createHmac('sha256',Buffer.from(key,'hex')).update('lf-mail-v1\n'+o.headers['X-LF-Timestamp']+'\n'+id+'\n'+o.body+' ','utf8').digest('hex'),expected);
 assert.ok(!JSON.stringify(request).includes(key));
});

test('relay URL, recipient, secrets and headers fail closed before any HTTP request',async()=>{
 const {o2switchTransport}=await shared('lf-o2switch-mail');let calls=0;
 const fetcher=async()=>{calls++;throw Error('network must not be used')};
 for(const bad of [{url:'http://mail-dev.livefloor.fr/relay.php'},{url:endpoint+'?x=1'},{url:'https://mail-dev.livefloor.fr.evil.test/relay.php'},{hmacKey:''},{hmacKey:'11'},{testRecipient:'a@b.test\r\nBcc: other@c.test'},{testRecipient:''}]){
  await assert.rejects(async()=>o2switchTransport(config({...bad,fetcher}))(message,{idempotencyKey:id}),/configuration/i);
 }
 const send=o2switchTransport(config({fetcher}));
 for(const m of [{...message,to:'other@example.test'},{...message,subject:'bad\nBcc: x'},{...message,fromName:'bad\rname'},{...message,text:'x'.repeat(21000)},{...message,html:'x'.repeat(120000)}]){
  await assert.rejects(send(m,{idempotencyKey:id}),e=>e.permanent===true);
 }
 await assert.rejects(send(message,{idempotencyKey:'../escape'}),e=>e.permanent===true);
 assert.equal(calls,0);
});

test('busy and rate limited relay are retryable, ambiguous handoff never re-submits explicitly',async()=>{
 const {o2switchTransport}=await shared('lf-o2switch-mail');
 const send=(status,body)=>o2switchTransport(config({fetcher:async()=>new Response(JSON.stringify(body),{status})}))(message,{idempotencyKey:id});
 for(const [status,code] of [[409,'BUSY'],[429,'LIMIT_REACHED'],[503,'DISABLED'],[401,'FORBIDDEN'],[403,'FORBIDDEN'],[500,'UNAVAILABLE']])await assert.rejects(send(status,{error:code}),e=>!e.permanent);
 for(const [status,code] of [[409,'UNCERTAIN'],[409,'CONFLICT'],[422,'INVALID']])await assert.rejects(send(status,{error:code}),e=>e.permanent===true);
 await assert.rejects(send(200,{id:'arbitrary'}),e=>!e.permanent);
 await assert.rejects(o2switchTransport(config({fetcher:async()=>{throw Error('sensitive fake secret')}}))(message,{idempotencyKey:id}),e=>!e.permanent&&!e.message.includes('sensitive'));
});

test('DEV worker skips non-allowlisted claimed recipient without decrypting, sending or acknowledging it',async()=>{
 const {createMailWorker}=await shared('rm015-mail');const calls=[];
 const handler=createMailWorker({enabled:true,keys:{},workerSecret:'s'.repeat(64),allowRecipient:to=>to===recipient,rpc:async(_,q)=>{calls.push(q.p_action);return {data:q.p_action==='protocol'?{version:2}:q.p_action==='claim'?[{id:'other',email:'other@example.test'}]:{},error:null}},sendMessage:async()=>assert.fail('never send')});
 const r=await handler(new Request('https://worker.example.test/',{method:'POST',headers:{authorization:'Bearer '+'s'.repeat(64)}}));
 assert.equal(r.status,200);assert.deepEqual(await r.json(),{delivered:0,failed:0,skipped:1,blocked:1});assert.deepEqual(calls,['protocol','claim']);
});

test('Edge provider only activates via explicit o2switch flags, never Resend nor arbitrary URL',()=>{
 const entry=fs.readFileSync(path.join(__dirname,'../supabase/functions/rm015-mail/index.ts'),'utf8');
 assert.match(entry,/RM015_EMAIL_ENABLED'\)==='true'&&env\('RM015_EMAIL_PROVIDER'\)==='o2switch'/);
 assert.match(entry,/o2switchTransport/);assert.match(entry,/allowRecipient/);assert.doesNotMatch(entry,/resendTransport|RM015_RESEND_API_KEY/);
});

test('PHP relay, native MIME and private ledger harness',t=>{
 const {spawnSync}=require('node:child_process'),probe=spawnSync('php',['--version'],{encoding:'utf8'});
 if(probe.error?.code==='ENOENT'){assert.notEqual(process.env.CI,'true','PHP CLI required to validate relay in CI');t.skip('PHP CLI absent; run PHP harness separately before deploy');return;}
 assert.equal(probe.status,0,probe.stderr);
 for(const file of ['ops/o2switch-mail-dev/public/relay.php','ops/o2switch-mail-dev/private/relay-core.php','ops/o2switch-mail-dev/private/cron.php','ops/o2switch-mail-dev/private/config.example.php','tests/lf-email-o2switch-relay.php']){
  const lint=spawnSync('php',['-l',file],{encoding:'utf8'});assert.equal(lint.status,0,lint.stderr);
 }
 const result=spawnSync('php',['tests/lf-email-o2switch-relay.php'],{encoding:'utf8'});assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/PASS: PHP relay/);
});

test('PHP sample configuration uses OFF flags with no secrets and cron endpoint is fixed DEV, no database key',()=>{
 const read=f=>fs.readFileSync(path.join(__dirname,'../ops/o2switch-mail-dev',f),'utf8'),cfg=read('private/config.example.php'),cron=read('private/cron.php'),core=read('private/relay-core.php');
 assert.match(cfg,/'environment'=>'DEV'/);assert.match(cfg,/'enabled'=>false/);assert.match(cfg,/'cron_enabled'=>false/);
 for(const field of ['hmac_key','ledger_key','worker_secret','test_recipient'])assert.match(cfg,new RegExp("'"+field+"'=>''"));
 assert.match(cron,/https:\/\/lykoybacslvmhtzftqsf\.supabase\.co\/functions\/v1\/rm015-mail/);assert.match(cron,/PHP_SAPI!==\x27cli\x27/);assert.doesNotMatch(cron,/service_role|SUPABASE_SECRET_KEY|RM015_RESEND/);
 assert.match(core,/const LF_SENDER = 'reservation@livefloor\.fr'/);assert.match(core,/lf_atomic_json\(\$recordPath,\['fingerprint'=>\$fingerprint,'state'=>'sending'\]\)/);
});

test('ambiguous MTA status is distinguishable as terminal for operator review',async()=>{
 const {o2switchTransport}=await shared('lf-o2switch-mail');
 const send=o2switchTransport(config({fetcher:async()=>new Response(JSON.stringify({error:'UNCERTAIN'}),{status:409})}));
 await assert.rejects(send(message,{idempotencyKey:id}),e=>e.permanent===true&&e.deliveryUncertain===true);
});

test('worker records ambiguous MTA acceptance as terminal and reports an aggregate',async()=>{
 const [{createMailWorker},{encryptToken},{o2switchTransport}]=await Promise.all([shared('rm015-mail'),shared('rm015-crypto'),shared('lf-o2switch-mail')]),keys={v1:'07'.repeat(32)},calls=[];
 const job={id:id.slice(6),lease:'lease',email:recipient,restaurant:'fixture',event:'confirmed',tokenCipher:await encryptToken(keys,'v1','fixture','a'.repeat(64))};
 const handler=createMailWorker({enabled:true,keys,workerSecret:'s'.repeat(64),allowRecipient:to=>to===recipient,render:()=>message,
  sendMessage:o2switchTransport(config({fetcher:async()=>new Response(JSON.stringify({error:'UNCERTAIN'}),{status:409})})),
  rpc:async(_,q)=>{calls.push(q);return {data:q.p_action==='protocol'?{version:2}:q.p_action==='claim'?[job]:{accepted:true},error:null};}});
 const r=await handler(new Request('https://worker.example.test/',{method:'POST',headers:{authorization:'Bearer '+'s'.repeat(64)}}));
 assert.equal(r.status,200);assert.deepEqual(await r.json(),{delivered:0,failed:1,uncertain:1});
 assert.deepEqual(calls.map(x=>x.p_action),['protocol','claim','verify','fail']);assert.equal(calls.at(-1).p_payload.terminal,true);
});

test('same queue identifier survives lost SQL acknowledgement; simulated relay only hands off once',async()=>{
 const [{createMailWorker},{encryptToken},{o2switchTransport}]=await Promise.all([shared('rm015-mail'),shared('rm015-crypto'),shared('lf-o2switch-mail')]),keys={v1:'07'.repeat(32)};
 const job={id:id.slice(6),lease:'lease',email:recipient,restaurant:'fixture',event:'confirmed',tokenCipher:await encryptToken(keys,'v1','fixture','a'.repeat(64))};
 let calls=0,handoffs=0,acks=0;const receipts=new Map();
 const handler=createMailWorker({enabled:true,keys,workerSecret:'s'.repeat(64),allowRecipient:to=>to===recipient,render:()=>message,
  sendMessage:o2switchTransport(config({fetcher:async(_,o)=>{calls++;const k=o.headers['Idempotency-Key'];if(!receipts.has(k)){handoffs++;receipts.set(k,'o2s-'+'a'.repeat(64));}return new Response(JSON.stringify({id:receipts.get(k)}));}})),
  rpc:async(_,q)=>{if(q.p_action==='ack'&&acks++===0)return {data:null,error:{code:'timeout'}};return {data:q.p_action==='protocol'?{version:2}:q.p_action==='claim'?[job]:{accepted:true},error:null};}});
 const request=()=>new Request('https://worker.example.test/',{method:'POST',headers:{authorization:'Bearer '+'s'.repeat(64)}});
 assert.equal((await (await handler(request())).json()).failed,1);
 assert.equal((await (await handler(request())).json()).delivered,1);
 assert.equal(calls,2);assert.equal(handoffs,1);
});

test('actual Edge configuration assembly defaults OFF for every provider other than explicit o2switch',async()=>{
 const vm=require('node:vm');
 const {createMailWorker}=await shared('rm015-mail');
 const {o2switchTransport,isO2switchDevRecipient,verifyO2switchSettings,O2SWITCH_DEV_SENDER}=await shared('lf-o2switch-mail');
 const entry=fs.readFileSync(path.join(__dirname,'../supabase/functions/rm015-mail/index.ts'),'utf8').replace(/^import .*?;$/gm,'').replace(/\(name:string\)/g,'(name)').replace(/\(to:string\)/g,'(to)');
 for(const [enabled,provider] of [['',''],['true','resend'],['true','smtp'],['false','o2switch'],['TRUE','o2switch'],['true','O2SWITCH'],['true','o2switch']]){
  let handler,rpcCalls=0,sendCalls=0;
  const vars={RM015_EMAIL_ENABLED:enabled,RM015_EMAIL_PROVIDER:provider,RM015_MAIL_WORKER_SECRET:'s'.repeat(64),SUPABASE_URL:'https://lykoybacslvmhtzftqsf.supabase.co',RM015_EMAIL_FROM:O2SWITCH_DEV_SENDER};
  vm.runInNewContext(entry,{
   Deno:{env:{get:name=>vars[name]},serve:h=>{handler=h}},
   createDatabaseRpc:()=>async()=>{rpcCalls++;throw Error('must not read queue without configuration')},
   createMailWorker,mailSettings:()=>{throw Error('missing configuration')},reservationMail:()=>{throw Error('must not render')},
   o2switchTransport:o=>o2switchTransport({...o,fetcher:async()=>{sendCalls++;throw Error('must not send')}}),
   isO2switchDevRecipient,verifyO2switchSettings,O2SWITCH_DEV_SENDER
  });
  const result=await handler(new Request('https://worker.example.test/',{method:'POST',headers:{authorization:'Bearer '+'s'.repeat(64)}}));
  assert.equal(result.status,503);assert.equal((await result.json()).error,enabled==='true'&&provider==='o2switch'?'EMAIL_CONFIGURATION':'EMAIL_NOT_ACTIVATED');
  assert.equal(rpcCalls,0);assert.equal(sendCalls,0);
 }
});
