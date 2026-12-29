'use strict';
const assert = require('node:assert/strict');
const {createHmac,randomBytes} = require('node:crypto');
const {setTimeout:wait} = require('node:timers/promises');
const {lit,venue} = require('./rm-employee-service-support.cjs');

// A real GoTrue issuer and PostgREST share the database container's loopback-only
// namespace. GoTrue owns its separate disposable database. Only its verified
// subject and session are projected into the DEV-derived application fixture.
module.exports = async function verifyAuthBoundary(db,expectedRevision,checkManager) {
 const auth = db.container+'-station-auth', rest = db.container+'-station-rest';
 const host='http://127.0.0.1';
 const authUrl=host+':38871',restUrl=host+':38872';
 const secret=randomBytes(32).toString('hex');
 const password=randomBytes(24).toString('hex');
 const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
 const issuedAt=Math.floor(Date.now()/1000);
 const signing=encode({alg:'HS256',typ:'JWT'})+'.'+encode({role:'service_role',iss:'supabase-demo',iat:issuedAt,exp:issuedAt+240});
 const admin=signing+'.'+createHmac('sha256',secret).update(signing).digest('base64url');
 const authImage='docker.io/supabase/gotrue:v2.197.0@sha256:1736a63078f5922b198c4cbe50f80ab9a2d3b54fe8b7b6cfb2e9dc5dbbc12c6b';
 const restImage='postgrest/postgrest:v14.8';
 async function launch(name,image,env) {
  const command=['run','--pull=never','-d','--name',name,'--network','container:'+db.container];
  for(const [k,v] of Object.entries(env))command.push('-e',`${k}=${v}`);
  assert.equal((await db.docker([...command,image])).code,0,`local container ${name}`);
 }
 const curl=async(url,{token,body}={})=>{
  const args=['run','--pull=never','--rm','--network','container:'+db.container,'curlimages/curl:8.12.1',
   '--silent','--max-time','4','--write-out','\n%{http_code}'];
  if(token)args.push('-H','Authorization: Bearer '+token);
  if(body!==undefined)args.push('-H','Content-Type: application/json','--data',JSON.stringify(body));
  const result=await db.docker([...args,url]);
  if(result.code!==0)return {status:0};
  const split=result.stdout.lastIndexOf('\n');
  return {status:Number(result.stdout.slice(split+1)),body:JSON.parse(result.stdout.slice(0,split)||'null')};
 };
 async function ready(url) {
  for(let attempt=0;attempt<8;attempt++) {
   if((await curl(url)).status===200)return;
   await wait(250);
  }
  assert.fail('isolated service did not reach health');
 }
 const previousUid=await db.ok("select pg_get_functiondef('auth.uid()'::regprocedure)");
 try {
  await db.ok(`create role supabase_auth_admin login createrole;
   alter role supabase_auth_admin set search_path=auth,public,extensions;
   create role station_authenticator login noinherit; grant authenticated,anon to station_authenticator;
   create database station_auth owner supabase_auth_admin;`);
  const schema=await db.docker(['exec','-i',db.container,'psql','-X','-v','ON_ERROR_STOP=1','-U','postgres','-d','station_auth'],
   `create schema auth authorization supabase_auth_admin;
    create schema extensions authorization supabase_auth_admin;
    create extension pgcrypto with schema extensions;`);
  assert.equal(schema.code,0,'isolated Auth schema');
  await launch(auth,authImage,{GOTRUE_API_HOST:'127.0.0.1',GOTRUE_API_PORT:38871,API_EXTERNAL_URL:authUrl,
   GOTRUE_SITE_URL:authUrl,GOTRUE_DB_DRIVER:'postgres',GOTRUE_DB_NAMESPACE:'auth',
   GOTRUE_DB_DATABASE_URL:'postgres://supabase_auth_admin@127.0.0.1:5432/station_auth?sslmode=disable',
   GOTRUE_JWT_SECRET:secret,GOTRUE_JWT_ADMIN_ROLES:'service_role',GOTRUE_JWT_AUD:'authenticated',
   GOTRUE_JWT_DEFAULT_GROUP_NAME:'authenticated',GOTRUE_EXTERNAL_EMAIL_ENABLED:'true',GOTRUE_MAILER_AUTOCONFIRM:'true',
   GOTRUE_DISABLE_SIGNUP:'true',GOTRUE_SMTP_HOST:'127.0.0.1',GOTRUE_SMTP_PORT:'1025'});
  await ready(authUrl+'/health');
  const email='station-audit@synthetic.example.org';
  const created=await curl(authUrl+'/admin/users',{token:admin,body:{email,password,email_confirm:true}});
  assert.ok([200,201].includes(created.status),`isolated Auth account: HTTP ${created.status} ${created.body?.error_code??''}`);
  const login=await curl(authUrl+'/token?grant_type=password',{body:{email,password}});
  assert.equal(login.status,200,'real GoTrue password sign-in');
  const token=login.body.access_token;
  const verified=await curl(authUrl+'/user',{token});
  assert.equal(verified.status,200);
  assert.equal(verified.body.id,created.body.id);
  const claims=JSON.parse(Buffer.from(token.split('.')[1],'base64url'));
  assert.equal(claims.sub,verified.body.id);
  await db.ok(`create or replace function auth.uid() returns uuid language sql stable as $$
   select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),
      nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;
   insert into auth.users(id) values(${lit(claims.sub)});
   insert into auth.sessions(id,user_id) values(${lit(claims.session_id)},${lit(claims.sub)});
   insert into public.staff_profiles(user_id,restaurant_id,display_name,role,active)
   values(${lit(claims.sub)},${lit(venue)},'Responsable fictif Auth','fb_admin',true);`);
  await launch(rest,restImage,{PGRST_DB_URI:'postgresql://station_authenticator@127.0.0.1/rm012',PGRST_DB_SCHEMAS:'public',
   PGRST_DB_ANON_ROLE:'anon',PGRST_SERVER_HOST:'127.0.0.1',PGRST_SERVER_PORT:38872,PGRST_JWT_SECRET:secret});
  await ready(restUrl+'/');
  const sync=await curl(restUrl+'/rpc/service_sync_state_v1',{token,body:{}});
  assert.equal(sync.status,200);
  assert.ok(BigInt(sync.body.revision)>=BigInt(expectedRevision));
  for(const route of ['lf366_walkin_exterior','lf366_walkin_hint','lf366_walkin_manager_resolve',
    'lf366_walkin_manager_read_v1','lf366_walkin_manager_finish_v1','act']) {
   const unavailable=await curl(restUrl+'/rpc/'+route,{token,body:{}});
   assert.equal(unavailable.status,404);
   assert.equal(unavailable.body.code,'PGRST202');
  }
  console.log('PASS real isolated Auth + PostgREST v14.8: verified signed-in user, sync revision, no public employee write RPC');
  if(checkManager)await checkManager({actor:claims.sub,bearer:'Bearer '+token,verify:async bearer=>{
   const answer=await curl(authUrl+'/user',{token:bearer.slice(7)});
   return answer.status===200 && answer.body.is_anonymous!==true ? answer.body.id : null;
  }});
 } finally {
  await db.docker(['rm','-f',auth,rest]);
  await db.ok(previousUid);
 }
};
