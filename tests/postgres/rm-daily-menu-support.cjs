'use strict';
// #173 lot 1 — PostgreSQL 17 jetable, sans réseau, données fictives.
// Comme sur Supabase, « postgres » n'est PAS superutilisateur et ne peut pas déléguer le schéma auth.
const {spawn}=require('node:child_process'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {uid,rid,lit,waitForPostgresReady}=require('./rm012-support.cjs');
const root=path.resolve(__dirname,'../..'),read=file=>fs.readFileSync(path.join(root,file),'utf8');
const image='postgres:17-bookworm@sha256:665dc7b37ac52a17e298511414c21d23ffa4e6a6ef6225b3e5d59c7afb35e994';
const proposals=process.env.RM_MENU_SQL_DIR||path.join(root,'supabase/proposals/rm-daily-menu');
const proposal=name=>fs.readFileSync(path.join(proposals,'daily-menu-v1.'+name+'.sql'),'utf8');
const migration=suffix=>read('supabase/migrations/'+fs.readdirSync(path.join(root,'supabase/migrations')).find(f=>f.endsWith(suffix)));
const DAYS=['monday','tuesday','wednesday','thursday','friday','saturday','sunday'];
const week=(change=()=>{})=>{const w=Object.fromEntries(DAYS.map(d=>[d,{lunch:{enabled:true,start:'12:00',end:'14:30'},dinner:{enabled:true,start:'19:00',end:'21:30'}}]));change(w);return w};

async function start(){
 const container='rm-menu-tests-'+process.pid+'-'+Math.random().toString(16).slice(2,8),env={...process.env};
 for(const key of ['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH'])delete env[key];
 const docker=(args,input='')=>new Promise((resolve,reject)=>{
  const p=spawn('docker',['--host=unix:///var/run/docker.sock',...args],{env});let stdout='',stderr='';
  const timer=setTimeout(()=>{p.kill();reject(Error('Délai dépassé : '+args[0]))},45000);
  p.stdout.on('data',b=>stdout+=b);p.stderr.on('data',b=>stderr+=b);p.on('error',reject);
  p.on('close',code=>{clearTimeout(timer);resolve({code,stdout,stderr})});p.stdin.end(input);
 });
 const sql=(query,user='postgres')=>docker(['exec','-i',container,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-U',user,'-d','rm_menu'],query);
 const ok=async(query,user)=>{const r=await sql(query,user);assert.equal(r.code,0,r.stderr);return r.stdout.trim()};
 const json=async(query,user)=>JSON.parse((await ok(query,user)).split('\n').at(-1));
 const root_=query=>ok(query,'supabase_admin');
 const stop=()=>docker(['rm','-f','-v',container]);

 // Fichier psql avec variables ; « file » est déposé dans le conteneur, jamais dans le texte SQL.
 const script=async(name,vars={},file)=>{
  if(file!==undefined){const w=await docker(['exec','-i',container,'sh','-c','cat > /tmp/rm-menu-export.json'],file);assert.equal(w.code,0,w.stderr)}
  return docker(['exec','-i','-e','RM_MENU_EXPORT_FILE=/tmp/rm-menu-export.json',container,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose',...Object.entries(vars).flatMap(([k,v])=>['-v',k+'='+v]),'-U','postgres','-d','rm_menu'],proposal(name));
 };

 // Session psql gardée ouverte, pour les essais de concurrence réels. Erreurs et résultats sur un seul
 // flux : sinon le marqueur de fin peut arriver avant l'erreur.
 function session(user='postgres'){
  const p=spawn('docker',['--host=unix:///var/run/docker.sock','exec','-i',container,'sh','-c','exec psql -X -qAt -v VERBOSITY=verbose -U '+user+' -d rm_menu 2>&1'],{env});
  let out='',n=0;const closed=new Promise(r=>p.on('close',r));p.stdin.on('error',()=>{});p.stdout.on('data',b=>out+=b);p.stderr.on('data',b=>out+=b);
  return {
   run(query){const mark='__FIN_'+(++n)+'__';out='';p.stdin.write(query+'\n\\echo '+mark+'\n');
    return new Promise((resolve,reject)=>{const at=Date.now(),t=setInterval(()=>{
     if(out.includes(mark)){clearInterval(t);resolve(out.slice(0,out.indexOf(mark)).trim())}
     else if(Date.now()-at>20000){clearInterval(t);reject(Error('Session bloquée : '+out))}},10)})},
   close(){p.stdin.end();return closed},
  };
 }

 try{
  const run=await docker(['run','-d','--name',container,'--network','none','--tmpfs','/var/lib/postgresql/data:rw','--label','restomanager.mission=rm173-lot1',
   '-e','POSTGRES_HOST_AUTH_METHOD=trust','-e','POSTGRES_USER=supabase_admin','-e','POSTGRES_DB=rm_menu',image]);
  assert.equal(run.code,0,run.stderr);
  await waitForPostgresReady({logs:()=>docker(['logs',container]),probe:()=>sql('select 1','supabase_admin')});
  await root_(`create role postgres login nosuperuser createdb createrole replication bypassrls;
   alter database rm_menu owner to postgres;grant all on schema public to postgres;`);
  // Schéma applicatif réel : mêmes fichiers, même ordre que les bancs RM-012 et RM-015.
  const strip=read('tests/postgres/fixture.sql')
   .replace('create role anon nologin;create role authenticated nologin;create role resto_service_writer nologin nobypassrls;','')
   .replace('create schema auth;create schema private;','create schema private;');
  await root_(`create role supabase_auth_admin nologin noinherit;create role anon nologin;create role authenticated nologin;create role service_role nologin bypassrls;
   create role authenticator login noinherit;grant anon,authenticated,service_role to authenticator;
   create schema auth;grant usage on schema auth to postgres,anon,authenticated,service_role;`);
  await ok('create role resto_service_writer nologin nobypassrls;grant resto_service_writer to postgres with inherit true,set true;');
  await root_('grant anon,authenticated,service_role to postgres;grant usage,create on schema auth to postgres with grant option;grant create on schema public to resto_service_writer;');
  const own="grant usage,create on schema private to resto_service_writer;";
  await ok(strip.replace('create schema private;','create schema private;'+own));
  for(const f of ['mission2_reservation_edits.sql','mission3_validation_integration.sql','reception_right_size_recommendations.sql','platform_owner_foundation.sql','bug01_private_reports.sql'])await ok(read('supabase/scripts/'+f));
  await root_('grant create on schema public,private to resto_service_writer;');
  await ok(read('tests/postgres/dev-snapshot-20261110.sql'));
  await ok('alter table public.restaurant_hours add column saturday_lunch_closed boolean not null default false,add column sunday_lunch_closed boolean not null default false,add column arrival_limit_percent integer not null default 60;');
  for(const s of ['_weekly_schedule_dev.sql','_weekly_hours_rls_dev.sql','_rm012_intelligent_closeout.sql','_rm015_secure_public_booking.sql'])await ok('set check_function_bodies=on;'+migration(s));
  // Définition Supabase de auth.uid() : la fixture commune ne lit que l'ancien réglage.
  await root_(`create or replace function auth.uid() returns uuid language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub'))::uuid$$;
   revoke create on schema public,private from resto_service_writer;
   alter table auth.users owner to supabase_auth_admin;alter function auth.uid() owner to supabase_auth_admin;alter schema auth owner to supabase_auth_admin;
   revoke all on schema auth from postgres cascade;revoke all on schema auth from public,rm015_public_writer;
   grant usage on schema auth to postgres,anon,authenticated,service_role,resto_service_writer;grant select,insert,update,delete,truncate,references on auth.users to postgres;grant all on auth.users to supabase_auth_admin;`);
  await ok(migration('_rm015_backend_auth_permissions.sql'));
  // Droits par défaut ouverts, comme sur un projet hébergé : chaque objet neuf doit être refermé.
  await ok(`alter default privileges for role postgres in schema public,private grant all on functions to anon,authenticated,service_role;
   alter default privileges for role postgres in schema public,private grant all on tables to anon,authenticated,service_role;
   alter default privileges for role postgres in schema public,private grant all on sequences to anon,authenticated,service_role;`);
  await ok(read('tests/postgres/seed.sql').replace('update public.restaurant_hours set lunch_enabled=true,dinner_enabled=true;',
   `update public.restaurant_hours set lunch_enabled=true,dinner_enabled=true,weekly_schedule=${lit(JSON.stringify(week()))}::jsonb,duration=90;`));
  await ok(`insert into private.rm015_settings(restaurant_id,slug,enabled,max_party,privacy_notice,privacy_contact,cancellation_notice)
   select r.id,s.slug,true,12,'Exercice isolé : données intégralement fictives.','fictif@example.test','Annulation fictive, sans aucun envoi.'
   from (values(${lit(rid(1))}::uuid,'resto-fictif'),(${lit(rid(2))}::uuid,'resto-fictif-b')) s(id,slug) join public.restaurants r on r.id=s.id;`);
 }catch(error){await stop();throw error}

 // Appel comme PostgREST : rôle authenticated, identité dans les réglages de requête.
 // « context » : ce que l'écran croit. Par défaut l'établissement d'origine du compte fictif, jamais relu en base ; clé absente = paramètre omis.
 const HOME={4:2,6:9},screen=(user,tenant=HOME[user]??1)=>({restaurantId:rid(tenant),actorId:typeof user==='number'?uid(user):user??uid(1)});
 const args=c=>[['actorId','p_expected_actor'],['restaurantId','p_expected_restaurant']].filter(([k])=>k in c).map(([k,n])=>`,${n}=>${c[k]===null?'null':lit(c[k])+'::uuid'}`).join('');
 const call=(user,action,payload,options={})=>{const {role='authenticated',pre='',context=screen(user)}=options;return `begin;set local role ${role};${user===null?'':`select set_config('request.jwt.claims',${lit(JSON.stringify({sub:typeof user==='number'?uid(user):user,role}))},true);`}${pre}select public.rm_menu_staff_v1(p_action=>${lit(action)},p_payload=>${lit(JSON.stringify(payload))}::jsonb${args(context)});commit;`};
 const parse=r=>{const text=r.stdout??r,err=r.stderr??r;const m=err.match(/ERROR:\s+([A-Z0-9]{5}):\s*([^\n]+)/);
  if(m)return {error:{state:m[1],code:m[2],detail:err.match(/DETAIL:\s*([^\n]+)/)?.[1]??''}};
  const {scope,data,...rest}=JSON.parse(text.trim().split('\n').at(-1));assert.deepEqual(Object.keys(rest),[],'enveloppe exacte');return {data,scope}};
 // Toute réponse acceptée porte l'identité attendue, jamais une autre.
 const staff=async(user,action,payload,options)=>{const r=parse(await sql(call(user,action,payload,options)));if(!r.error)assert.deepEqual(r.scope,options?.context??screen(user));return r};
 return {container,docker,sql,script,ok,json,admin:root_,stop,session,staff,call,parse,screen,
  clock:value=>ok(`begin;grant rm_menu_owner to postgres with set true,inherit true;grant create on schema private to rm_menu_owner;
   create or replace function private.rm_menu_now_v1() returns timestamptz language sql volatile security invoker set search_path='' as $$select ${value===null?'clock_timestamp()':lit(value)+'::timestamptz'}$$;
   revoke create on schema private from rm_menu_owner;revoke rm_menu_owner from postgres granted by postgres;commit;`)};
}
module.exports={start,proposal,proposals,week,uid,rid,lit,root,read};
