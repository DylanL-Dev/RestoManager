'use strict';
// #173 lot 1 — chaîne réelle : connexion GoTrue, jeton signé, PostgREST, fonction Gestion.
// Tous les conteneurs partagent un réseau coupé de l'extérieur ; comptes et secret sont tirés au hasard.
const {start,proposal,rid,lit}=require('./rm-daily-menu-support.cjs');
const {randomBytes,randomUUID,createHmac}=require('node:crypto'),assert=require('node:assert/strict');
const AUTH='supabase/gotrue:v2.197.0@sha256:1736a63078f5922b198c4cbe50f80ab9a2d3b54fe8b7b6cfb2e9dc5dbbc12c6b';
const REST='postgrest/postgrest:v14.8@sha256:4173b72e0be29cf15349dc827798c3e464c5f2cc7f9c1697022f9cd1874b4c36';
const CURL='curlimages/curl:8.12.1@sha256:94e9e444bcba979c2ea12e27ae39bee4cd10bc7041a472c4727a558e213744e6';
const secret=randomBytes(32).toString('hex'),password=randomBytes(18).toString('base64url');
const authUrl='http://127.0.0.1:38871',rest='http://127.0.0.1:38872/rpc/',DAY='2027-01-08';
const b64=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
const sign=(claims,key=secret)=>{const t=b64({alg:'HS256',typ:'JWT'})+'.'+b64({iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+600,...claims});return t+'.'+createHmac('sha256',key).update(t).digest('base64url')};
const dish=name=>({id:null,kind:'main',name,desc:'',priceCents:null,allergens:null});
const pass=text=>console.log('PASS '+text);

(async()=>{
 const db=await start(),names=[],people={};
 const launch=async(name,image,env)=>{names.push(db.container+name);const r=await db.docker(['run','--pull=never','-d','--name',db.container+name,'--network','container:'+db.container,...Object.entries(env).flatMap(([k,v])=>['-e',k+'='+v]),image]);assert.equal(r.code,0,r.stderr)};
 const http=async(url,{token,body}={})=>{
  const r=await db.docker(['run','--pull=never','--rm','--network','container:'+db.container,CURL,'--silent','--max-time','5','--write-out','\n%{http_code}',...(token?['-H','Authorization: Bearer '+token]:[]),...(body===undefined?[]:['-H','Content-Type: application/json','--data',JSON.stringify(body)]),url]);
  const at=r.stdout.lastIndexOf('\n');return r.code?{status:0}:{status:Number(r.stdout.slice(at+1)),body:JSON.parse(r.stdout.slice(0,at)||'null')};
 };
 const ready=async url=>{for(let i=0;i<40;i++)if((await http(url)).status===200)return;throw Error('Service non prêt : '+url)};
 // Contexte attendu : le compte du jeton, ou celui passé à la main ; false = paramètres absents.
 const staff=(token,action,payload,context=Object.values(people).find(x=>x.token===token)?.context??people.a.context)=>http(rest+'rm_menu_staff_v1',{token,body:{p_action:action,p_payload:payload,...(context===false?{}:{p_expected_actor:context.actorId,p_expected_restaurant:context.restaurantId})}}).then(r=>{if(r.status!==200)return r;assert.deepEqual(Object.keys(r.body).sort(),['data','scope']);assert.deepEqual(r.body.scope,context);return {...r,body:r.body.data}});
 try{
  await db.ok(proposal('PROPOSAL'));
  await db.admin('alter role supabase_auth_admin login createrole;alter role supabase_auth_admin set search_path=auth,public,extensions;');
  await db.admin('create database menu_auth owner supabase_auth_admin;');
  const s=await db.docker(['exec','-i',db.container,'psql','-X','-v','ON_ERROR_STOP=1','-U','supabase_admin','-d','menu_auth'],'create schema auth authorization supabase_auth_admin;create schema extensions authorization supabase_auth_admin;create extension pgcrypto with schema extensions;do $$begin if to_regrole(\'postgres\') is null then raise exception \'x\';end if;end$$;');assert.equal(s.code,0,s.stderr);
  await launch('-auth',AUTH,{GOTRUE_API_HOST:'127.0.0.1',GOTRUE_API_PORT:38871,API_EXTERNAL_URL:authUrl,GOTRUE_SITE_URL:authUrl,GOTRUE_DB_DRIVER:'postgres',GOTRUE_DB_NAMESPACE:'auth',
   GOTRUE_DB_DATABASE_URL:'postgres://supabase_auth_admin@127.0.0.1:5432/menu_auth?sslmode=disable',GOTRUE_JWT_SECRET:secret,GOTRUE_JWT_ADMIN_ROLES:'service_role',GOTRUE_JWT_AUD:'authenticated',
   GOTRUE_JWT_DEFAULT_GROUP_NAME:'authenticated',GOTRUE_EXTERNAL_EMAIL_ENABLED:'true',GOTRUE_MAILER_AUTOCONFIRM:'true',GOTRUE_DISABLE_SIGNUP:'true',GOTRUE_SMTP_HOST:'127.0.0.1',GOTRUE_SMTP_PORT:'1025'});
  await launch('-rest',REST,{PGRST_DB_URI:'postgresql://authenticator@127.0.0.1/rm_menu',PGRST_DB_SCHEMAS:'public',PGRST_DB_ANON_ROLE:'anon',PGRST_SERVER_HOST:'127.0.0.1',PGRST_SERVER_PORT:38872,PGRST_JWT_SECRET:secret});
  await ready(authUrl+'/health');await ready('http://127.0.0.1:38872/');
  const admin=sign({role:'service_role',iss:'supabase-demo'});
  for(const [name,tenant,role] of [['a',1,'fb_admin'],['reception',1,'reception'],['b',2,'fb_admin'],['sansprofil',null,null]]){
   const email=name+'@synthetic.example.org',made=await http(authUrl+'/admin/users',{token:admin,body:{email,password,email_confirm:true}});assert.ok([200,201].includes(made.status),name+' '+made.status);
   const login=await http(authUrl+'/token?grant_type=password',{body:{email,password}});assert.equal(login.status,200);people[name]={id:made.body.id,token:login.body.access_token,context:{restaurantId:rid(tenant??1),actorId:made.body.id}};
   await db.ok(`insert into auth.users(id) values(${lit(made.body.id)});`+(role?`insert into public.staff_profiles(user_id,restaurant_id,display_name,role,active) values(${lit(made.body.id)},${lit(rid(tenant))},'Compte fictif','${role}',true);`:''));
  }
  await db.clock('2027-01-08T10:00:00Z');
  pass('GoTrue 2.197.0 : quatre connexions réelles, jetons signés');

  const {a,b,reception,sansprofil}=people,draft={operation:randomUUID(),id:null,expectedDraftRev:0,startsOn:DAY,endsOn:DAY,items:[dish('Bavette fictive')]};
  let r=await staff(a.token,'save_draft',draft);assert.equal(r.status,200,JSON.stringify(r.body));const plan=r.body;
  r=await staff(a.token,'preview',{action:'publish',id:plan.id,draftRev:1,conflicts:'keep'});assert.equal(r.status,200);
  r=await staff(a.token,'publish',{operation:randomUUID(),token:r.body.token});assert.equal(r.status,200);assert.equal(r.body.status,'published');
  r=await staff(a.token,'state',{from:DAY,to:DAY});assert.equal(r.body.services[1].items[0].name,'Bavette fictive');const cell=r.body.services[1];
  pass('Responsable : saisie, aperçu et publication par la chaîne réelle');

  for(const [label,token,status] of [['réception',reception.token,403],['sans profil',sansprofil.token,403],['sans jeton',undefined,401],['service_role',admin,403],['service_role + identité du Responsable',sign({role:'service_role',sub:a.id}),403],['signature fausse',sign({role:'authenticated',sub:a.id},'x'.repeat(64)),401],['identité B dans un jeton',sign({role:'rm_menu_runtime'}),403],['rôle interne dans un jeton',sign({role:'rm_menu_writer',sub:a.id}),403]]){
   const x=await staff(token,'state',{from:DAY,to:DAY});assert.equal(x.status,status,label+' '+JSON.stringify(x));assert.ok(!JSON.stringify(x.body).includes('Bavette'),label);
  }
  pass('Réception, sans profil, anonyme, service_role, jeton falsifié et rôles internes refusés');
  r=await staff(b.token,'state',{from:DAY,to:DAY});assert.equal(r.status,200);assert.ok(!JSON.stringify(r.body).includes(plan.id)&&!JSON.stringify(r.body).includes('Bavette'));
  r=await staff(b.token,'preview',{action:'publish',id:plan.id,draftRev:1,conflicts:'keep'});assert.equal(r.status,404);assert.equal(r.body.message,'NOT_FOUND');
  r=await staff(a.token,'plans',{after:null});assert.equal(r.status,200);assert.deepEqual(r.body.plans.map(p=>p.id),[plan.id]);assert.equal((await staff(a.token,'plan',{id:plan.id})).body.published[0].name,'Bavette fictive');
  assert.equal((await staff(b.token,'plan',{id:plan.id})).status,404);assert.deepEqual((await staff(b.token,'plans',{after:null})).body.plans,[]);assert.equal((await staff(reception.token,'plans',{after:null})).status,403);
  pass('Établissement B : ni lecture ni action sur le menu de A');
  for(const token of [undefined,a.token,admin])for(const [fn,body] of [['rm_menu_public_v1',{p_slug:'resto-fictif'}],['rm_menu_rate_v1',{p_address:'192.0.2.1',p_limit:5}]]){const x=await http(rest+fn,{token,body});assert.ok([401,403,404].includes(x.status),fn+' '+x.status)}
  for(const fn of ['rm_menu_service_v1','rm_menu_export_v1','rm_menu_items_v1'])assert.equal((await http(rest+fn,{token:a.token,body:{}})).status,404,fn);
  pass('Lecture publique et limite : fermées même avec service_role ; fonctions internes introuvables');
  const late={operation:randomUUID(),date:DAY,service:'dinner',dishId:cell.items[0].id,state:'out',expected:{contentRev:cell.contentRev,dishRev:0}};
  assert.equal((await staff(a.token,'set_dish',late)).status,200);r=await staff(a.token,'set_dish',{...late,operation:randomUUID()});assert.equal(r.status,409);assert.equal(r.body.message,'STALE');assert.deepEqual(JSON.parse(r.body.details),{contentRev:cell.contentRev,dishRev:1});
  assert.equal((await staff(a.token,'state',{from:DAY})).status,400);
  // Même compte réaffecté : le jeton reste valide, seul le contexte attendu change le verdict.
  await db.ok(`update public.staff_profiles set restaurant_id=${lit(rid(2))} where user_id=${lit(a.id)}`);const inB={restaurantId:rid(2),actorId:a.id};
  for(const [label,c] of [['écran resté sur A',a.context],['valeurs nulles',{actorId:null,restaurantId:null}],['autre personne',b.context]]){const x=await staff(a.token,'state',{from:DAY,to:DAY},c);assert.equal(x.status,403,label);assert.equal(x.body.message,'CONTEXT',label);assert.ok(!JSON.stringify(x.body).includes('fictive'))}
  for(const c of [false,{actorId:a.id},{restaurantId:rid(2)}])assert.equal((await staff(a.token,'state',{from:DAY,to:DAY},c)).status,404,'Signature incomplète : fonction introuvable');assert.equal((await staff(a.token,'state',{from:DAY,to:DAY},{...inB,restaurantId:'x'})).status,400);
  assert.equal((await staff(a.token,'state',{from:DAY,to:DAY},inB)).status,200);await db.ok(`update public.staff_profiles set restaurant_id=${lit(rid(1))} where user_id=${lit(a.id)}`);
  assert.equal((await staff(a.token,'state',{from:DAY,to:DAY},inB)).body.message,'CONTEXT','Annoncer B ne donne pas B');assert.equal((await staff(a.token,'lookup',{operation:late.operation})).body.status,'done');
  pass('Contexte attendu : nul, faux ou périmé refusé en 403, incomplet introuvable en 404 ; annoncer un établissement ne le donne pas');
  await db.ok(`update public.staff_profiles set active=false where user_id=${lit(a.id)}`);assert.equal((await staff(a.token,'state',{from:DAY,to:DAY})).status,403,'Le jeton encore valide ne suffit plus');
  pass('Codes HTTP 200/400/403/404/409 ; compte désactivé refusé avec un jeton encore valide');
  console.log('RM-DAILY-MENU-AUTH : terminé');
 }finally{for(const n of names)await db.docker(['rm','-f','-v',n]);await db.stop()}
})().catch(e=>{console.error(String(e.stack||e).slice(0,2500));process.exitCode=1});
