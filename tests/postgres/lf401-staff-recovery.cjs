'use strict';
// Local-only PostgreSQL/GoTrue proof. All credentials are generated for these
// containers. Output is limited to sanitized stages and verdicts.
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {setTimeout:pause} = require('node:timers/promises');
const {createHmac,randomBytes,randomUUID} = require('node:crypto');
const {mkdtempSync,writeFileSync,readFileSync,rmSync} = require('node:fs');
const {join,resolve} = require('node:path');
const assert = require('node:assert/strict');

const postgres = require('postgres');
const docker = promisify(execFile);
const repo = resolve(__dirname,'../..');
const name = 'lf401-'+randomBytes(6).toString('hex');
const scratch = mkdtempSync(join(require('node:os').tmpdir(),'lf401-'));
const dbName = name+'-db', authName = name+'-auth';
const goTrue = 'docker.io/supabase/gotrue:v2.197.0@sha256:1736a63078f5922b198c4cbe50f80ab9a2d3b54fe8b7b6cfb2e9dc5dbbc12c6b';
const pgImage = 'postgres:17-alpine';
const dev = 'https://dev.livefloor.fr';
const otherDev = 'https://restomanager-v3-supabase-integration.onrender.com';
const pgPassword = randomBytes(24).toString('hex');
const oldPassword = randomBytes(24).toString('hex');
const newPassword = randomBytes(24).toString('hex');
const secret = randomBytes(32).toString('hex');
const encode = value=>Buffer.from(JSON.stringify(value)).toString('base64url');
function jwt(role) {
  const data = encode({alg:'HS256',typ:'JWT'})+'.'+encode({role,iss:'supabase-demo',exp:Math.floor(Date.now()/1000)+1800});
  return data+'.'+createHmac('sha256',secret).update(data).digest('base64url');
}
const admin = jwt('service_role');
const anonymous = jwt('anon');

let stage = 'starting', owner, db;
async function command(...args) {
  try { return (await docker('docker',args,{timeout:30000})).stdout.trim(); }
  catch { throw Error('local Docker command failed'); }
}
async function boot(container,image,port,values) {
  const file = join(scratch,container);
  writeFileSync(file,Object.entries(values).map(([k,v])=>k+'='+v).join('\n'),{mode:0o600});
  await command('run','--pull=never','--name',container,'--network',name,'--env-file',file,
    '-p','127.0.0.1::'+port,'-d',image);
  const binding = /^(127\.0\.0\.1):(\d+)$/.exec(await command('port',container,port+'/tcp'));
  assert.ok(binding,'local address only');
  return Number(binding[2]);
}
async function ready(probe) {
  for (let i=0;i<80;i++) {
    try { if (await probe()) return; } catch {}
    await pause(250);
  }
  assert.fail('isolated service did not become ready');
}

async function main() {
  await command('network','create','-o','com.docker.network.bridge.host_binding_ipv4=127.0.0.1',name);
  const pgPort = await boot(dbName,pgImage,5432,{POSTGRES_PASSWORD:pgPassword});
  owner = postgres({host:'127.0.0.1',port:pgPort,username:'postgres',password:pgPassword,database:'postgres',
    onnotice:()=>{},debug:false,max:4,connect_timeout:1});
  await ready(async()=> (await owner`select 1 as ready`)[0].ready===1);
  await owner.unsafe(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
   create role supabase_auth_admin login createrole password '${pgPassword}';
   alter role supabase_auth_admin set search_path=auth,public,extensions;
   create schema auth authorization supabase_auth_admin;
   create schema extensions; create extension pgcrypto with schema extensions;`);
  stage = 'GoTrue and proposals';
  const port = await boot(authName,goTrue,9999,{
    GOTRUE_API_HOST:'0.0.0.0',GOTRUE_API_PORT:9999,API_EXTERNAL_URL:dev,GOTRUE_SITE_URL:dev,
    GOTRUE_URI_ALLOW_LIST:otherDev+'/staff-recovery.html',GOTRUE_DB_DRIVER:'postgres',
    GOTRUE_DB_DATABASE_URL:`postgres://supabase_auth_admin:${pgPassword}@${dbName}:5432/postgres?sslmode=disable`,
    GOTRUE_DB_NAMESPACE:'auth',GOTRUE_JWT_SECRET:secret,GOTRUE_JWT_ADMIN_ROLES:'service_role',
    GOTRUE_JWT_AUD:'authenticated',GOTRUE_JWT_DEFAULT_GROUP_NAME:'authenticated',GOTRUE_JWT_EXP:3600,
    GOTRUE_EXTERNAL_EMAIL_ENABLED:'true',GOTRUE_DISABLE_SIGNUP:'true',GOTRUE_MAILER_AUTOCONFIRM:'false',
    GOTRUE_MAILER_OTP_EXP:600,GOTRUE_SMTP_HOST:'127.0.0.1',GOTRUE_SMTP_PORT:1025
  });
  const base = 'http://127.0.0.1:'+port;
  await ready(async()=> (await fetch(base+'/health',{signal:AbortSignal.timeout(1000)})).ok);
  await owner.unsafe(`create table public.staff_profiles (user_id uuid primary key references auth.users,
   restaurant_id uuid, role text not null, active boolean not null);
   create table public.platform_admins (user_id uuid primary key references auth.users,active boolean not null);
   alter table public.platform_admins enable row level security; alter table public.platform_admins force row level security;`);
  const proposal = 'supabase/proposals/lf401-staff-recovery';
  const migration = readFileSync(join(repo,proposal,'storage.PROPOSAL.sql'),'utf8');
  await owner.begin(tx=>tx.unsafe(migration.replace(/^begin;$/m,'').replace(/^commit;$/m,'')));
  await owner.unsafe(`create role lf401_local_login login password '${pgPassword}';
    grant lf401_recovery_backend to lf401_local_login;`);
  db = postgres({host:'127.0.0.1',port:pgPort,username:'lf401_local_login',password:pgPassword,database:'postgres',
    onnotice:()=>{},debug:false,max:5});
  const [{ exposed }] = await owner`select has_schema_privilege('authenticated','lf401_private','USAGE')
    or has_schema_privilege('anon','lf401_private','USAGE') or has_schema_privilege('service_role','lf401_private','USAGE')
    or has_function_privilege('authenticated','lf401_private.active_staff(text,uuid,boolean)','EXECUTE')
    or has_table_privilege('lf401_local_login','auth.users','SELECT') as exposed`;
  assert.equal(exposed,false);

  async function provider(path,{payload,token,method='POST'}={}) {
    const response = await fetch(base+path,{
      method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
      body:payload?JSON.stringify(payload):undefined,signal:AbortSignal.timeout(5000)
    });
    let body;
    try { body = await response.json(); } catch {}
    return { status:response.status, body };
  }
  async function user(email,{role='fb_admin',active=true,confirmed=true,root=false}={}) {
    const answer = await provider('/admin/users',{token:admin,payload:{email,password:oldPassword,email_confirm:confirmed}});
    assert.ok([200,201].includes(answer.status),'fictitious user creation');
    const {id} = answer.body;
    if (role) await owner`insert into public.staff_profiles values (${id},${randomUUID()},${role},${active})`;
    if (root) await owner`insert into public.platform_admins values (${id},true)`;
    return {id,email};
  }
  const login = (email,password=oldPassword)=>provider('/token?grant_type=password',{payload:{email,password}});
  const refresh = session=>provider('/token?grant_type=refresh_token',{payload:{refresh_token:session.refresh_token}});
  const readUser = session=>provider('/user',{method:'GET',token:session.access_token});
  const [staff,revocable,expired,noProfile,rootUser,disabled,unverified,alias] = await Promise.all([
    user('staff@lf401.example.org'),user('revocable@lf401.example.org',{role:'reception'}),
    user('expiry@lf401.example.org'),user('outsider@lf401.example.org',{role:null}),
    user('root@lf401.example.org',{root:true}),user('disabled@lf401.example.org',{active:false}),
    user('unverified@lf401.example.org',{confirmed:false}),user('reception@accounts.restomanager.example.com')
  ]);
  const rootSession = (await login(rootUser.email)).body;
  const before = [(await login(staff.email)).body,(await login(staff.email)).body];
  assert.ok(rootSession.access_token && before.every(s=>s.access_token));
  console.log('PASS isolated GoTrue v2.197.0, PostgreSQL 17 and private catalogue booted');

  const { staffRecovery } = await import('../../'+proposal+'/core.mjs');
  const { recoveryAuth } = await import('../../'+proposal+'/gotrue.mjs');
  const { recoveryStore } = await import('../../'+proposal+'/store.mjs');
  const store = recoveryStore(db);
  const real = recoveryAuth({base,adminKey:admin,publishableKey:anonymous});
  const messages = [];
  let updates = 0, mailBroken = false, lookupBroken = false, loseUpdateResponse = false;
  const broker = staffRecovery({
    store:{...store,enqueue:input=>lookupBroken?Promise.reject(Error('fixture outage')):store.enqueue(input)},
    auth:{...real,password:async (...args)=>{
      updates++;
      const result = await real.password(...args);
      return loseUpdateResponse ? null : result;
    }},
    vaultKey:randomBytes(32),budgetKey:randomBytes(32),trustedSource:req=>req.headers.get('x-fixture-source'),
    mail:{async send(message) {
      if (mailBroken) throw Error('fixture transport disconnected');
      messages.push(message);
    }}
  });
  const send = async (data,{origin=dev,source=randomUUID(),token=null}={})=>{
    const response = await broker.handle(new Request('https://broker.example.invalid/',{
      method:'POST',headers:{Origin:origin,'Content-Type':'application/json','x-fixture-source':source,
        ...(token?{Authorization:'Bearer '+token,Cookie:'root-existing=fixture'}:{})},
      body:JSON.stringify(data)
    }));
    assert.equal(response.headers.get('cache-control'),'no-store');
    return {status:response.status,...await response.json()};
  };
  const expected = {status:202,state:'requested'};
  async function drain() { while (await broker.workOne()) {} }
  async function linkFor(profile,options) {
    assert.deepEqual(await send({operation:'request',email:profile.email},options),expected);
    await drain();
    const message = messages.at(-1);
    assert.ok(message?.to===profile.email,'fictitious message for the authorized address');
    const url = new URL(message.href);
    assert.equal(url.origin,options?.origin??dev);
    assert.equal(url.pathname,'/staff-recovery.html');
    assert.equal(url.search,'');
    assert.equal(message.minutes,10);
    return url.hash.slice('#recover='.length);
  }
  const open = (proof,options)=>send({operation:'open',proof},options);
  const finish = (grant,options)=>send({operation:'finish',grant,password:newPassword,confirmation:newPassword},options);
  stage = 'neutral request and rate limits';
  for (const email of ['reception',alias.email,noProfile.email,rootUser.email,disabled.email,unverified.email,'notfound@lf401.example.org']) {
    assert.deepEqual(await send({operation:'request',email}),expected);
  }
  await drain();
  assert.equal(messages.length,0);
  lookupBroken = true;
  assert.deepEqual(await send({operation:'request',email:staff.email}),expected);
  lookupBroken = false;
  assert.equal(await broker.workOne(),false);
  const source = randomUUID();
  await Promise.all(Array.from({length:9},(_,i)=>send({operation:'request',email:'rate'+i+'@lf401.example.org'},{source})));
  assert.equal((await owner`select count(*)::int as n from lf401_private.jobs`)[0].n,6);
  await drain();
  assert.equal(messages.length,0);
  const doubleClick = await Promise.all([
    send({operation:'request',email:staff.email}),
    send({operation:'request',email:staff.email.toUpperCase()})
  ]);
  assert.deepEqual(doubleClick,[expected,expected]);
  assert.equal(messages.length,0,'HTTP completion does not expose job processing');
  await Promise.all([drain(),drain()]);
  assert.equal(messages.length,1);
  const proof = new URL(messages[0].href).hash.slice('#recover='.length);
  console.log('PASS neutral known/unknown/alias/disabled/unverified/non-Staff/Root response and atomic rate limits');

  stage = 'proof and session fencing';
  assert.deepEqual(await open('x'.repeat(43),{token:rootSession.access_token}),{status:200,state:'invalid'});
  assert.deepEqual(await finish(rootSession.access_token),{status:200,state:'invalid'});
  assert.equal((await open(proof,{origin:'https://dev.livefloor.fr.example.org'})).status,403);
  assert.deepEqual(await open(proof,{origin:otherDev}),{status:200,state:'invalid'});
  const openings = await Promise.all([open(proof),open(proof)]);
  assert.deepEqual(openings.map(x=>x.state).sort(),['invalid','ready']);
  const {grant,...browser} = openings.find(x=>x.state==='ready');
  assert.match(grant,/^[a-zA-Z0-9_-]{43}$/);
  assert.deepEqual(browser,{status:200,state:'ready'});
  assert.equal(updates,0);
  assert.deepEqual(await send({operation:'finish',grant,password:'short',confirmation:'short'}),{status:200,state:'password'});
  assert.deepEqual(await send({operation:'finish',grant,password:newPassword,confirmation:oldPassword}),{status:200,state:'password'});
  assert.deepEqual(await finish(grant,{origin:otherDev}),{status:200,state:'invalid'});
  assert.equal(updates,0);
  assert.deepEqual((await Promise.all([finish(grant),finish(grant)])).map(x=>x.state).sort(),['changed','invalid']);
  assert.equal(updates,1);

  stage = 'old credentials and sessions';
  assert.equal((await login(staff.email)).status,400);
  const sessionRows = (await owner`select count(*)::int as n from auth.sessions where user_id=${staff.id}`)[0].n;
  assert.equal(sessionRows,0,'password change and global logout leave no Auth session');
  for(const session of before) {
    assert.ok((await refresh(session)).status>=400,'old refresh credential revoked');
    assert.ok((await readUser(session)).status>=400,'old access refused by GoTrue user API');
  }
  assert.equal((await login(staff.email,newPassword)).status,200);
  assert.equal((await readUser(rootSession)).status,200,'Root preexisting session unaffected');
  console.log('PASS link single use and origin bound, one password mutation, old password and both old Auth sessions rejected');

  stage = 'revocation and expiry';
  const revokeProof = await linkFor(revocable,{origin:otherDev});
  const revokeGrant = (await open(revokeProof,{origin:otherDev})).grant;
  assert.ok(revokeGrant);
  await owner`update public.staff_profiles set active=false where user_id=${revocable.id}`;
  assert.deepEqual(await finish(revokeGrant,{origin:otherDev}),{status:200,state:'invalid'});
  assert.equal((await login(revocable.email)).status,200);
  const expiredProof = await linkFor(expired);
  await owner`update auth.users set recovery_sent_at=clock_timestamp()-interval '11 minutes' where id=${expired.id}`;
  assert.deepEqual(await open(expiredProof),{status:200,state:'invalid'},'real GoTrue OTP expires');
  await owner`delete from lf401_private.budgets where key like 'request:address:%'`;
  const expiredBroker = await linkFor(expired);
  await owner`update lf401_private.proofs set expires=clock_timestamp()-interval '1 second' where kind='link'`;
  assert.deepEqual(await open(expiredBroker),{status:200,state:'invalid'});
  await owner`delete from lf401_private.budgets where key like 'request:address:%'`;
  const expiredGrant = (await open(await linkFor(expired))).grant;
  assert.ok(expiredGrant);
  await owner`update lf401_private.proofs set expires=clock_timestamp()-interval '1 second' where kind='grant'`;
  assert.deepEqual(await finish(expiredGrant),{status:200,state:'invalid'});
  await broker.prune();
  assert.equal(updates,1);
  console.log('PASS revoked Staff, expired native OTP, expired link and grant, no password writes');

  stage = 'delivery and password uncertainty';
  mailBroken = true;
  await owner`delete from lf401_private.budgets where key like 'request:address:%'`;
  assert.deepEqual(await send({operation:'request',email:expired.email}),expected);
  await drain();
  const delivered = messages.length;
  mailBroken = false;
  await drain();
  assert.equal(messages.length,delivered,'no implicit re-delivery');
  await owner`delete from lf401_private.budgets where key like 'request:address:%'`;
  const recovery = (await open(await linkFor(expired))).grant;
  assert.ok(recovery);
  loseUpdateResponse = true;
  assert.deepEqual(await finish(recovery),{status:200,state:'uncertain'});
  assert.deepEqual(await finish(recovery),{status:200,state:'invalid'});
  assert.equal(updates,2);
  assert.equal((await login(expired.email,newPassword)).status,200);
  console.log('PASS mail and update outages, one mutation with lost response, no implicit repeat');

  stage = 'two independently valid grants and a promoted identity';
  const concurrent = await user('concurrent@lf401.example.org');
  const promoted = await user('promoted@lf401.example.org');
  const screen = await user('screen@lf401.example.org');
  loseUpdateResponse = false;
  const firstGrant = (await open(await linkFor(concurrent))).grant;
  await owner`delete from lf401_private.budgets where key like 'request:address:%'`;
  const secondGrant = (await open(await linkFor(concurrent))).grant;
  assert.ok(firstGrant && secondGrant);
  const results = await Promise.all([finish(firstGrant),finish(secondGrant)]);
  assert.equal(results.filter(x=>x.state==='changed').length,1);
  assert.equal(updates,3,'at most one GoTrue write across live grants of the same identity');
  const promotionGrant = (await open(await linkFor(promoted))).grant;
  await owner`insert into public.platform_admins values (${promoted.id},true)`;
  assert.deepEqual(await finish(promotionGrant),{status:200,state:'invalid'});
  assert.equal((await login(promoted.email)).status,200);
  const screenProof = await linkFor(screen);
  await owner`insert into public.platform_admins values (${screen.id},true)`;
  assert.deepEqual(await open(screenProof),{status:200,state:'invalid'});
  assert.equal(updates,3);
  console.log('PASS independent grant race and Root promotion before the form or password change');
}

(async()=>{
  try { await main(); }
  catch (error) {
    console.error('FAIL LF401 at '+stage+' ('+(error.code||error.name)+')');
    const line = error.stack?.split('\n').find(frame=>frame.includes('/lf401-staff-recovery.cjs:'));
    if (line) console.error(line.trim());
    process.exitCode = 1;
  } finally {
    await Promise.allSettled([db?.end({timeout:1}),owner?.end({timeout:1})]);
    await command('rm','-f',authName,dbName).catch(()=>{});
    await command('network','rm',name).catch(()=>{});
    rmSync(scratch,{recursive:true,force:true});
  }
})();
