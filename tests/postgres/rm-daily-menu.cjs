'use strict';
// #173 lot 1 — carte du jour : règles, droits, isolation, révisions, concurrence, retrait.
// PostgreSQL 17 réel, conteneur jetable sans réseau, deux établissements fictifs.
const {start,proposal,week,uid,rid,lit}=require('./rm-daily-menu-support.cjs');
const {randomUUID,createHash}=require('node:crypto'),assert=require('node:assert/strict');
// RM_MENU_PART=1/3 : une part de la suite, pour lancer plusieurs conteneurs en parallèle. Toutes les parts sont nécessaires.
const only=process.env.RM_MENU_ONLY,[part,parts]=(process.env.RM_MENU_PART??'1/1').split('/').map(Number),results=[],started=[];let db,failed=0,index=0;
const SLUG='resto-fictif',NOON='2027-01-08T10:00:00Z',DAY='2027-01-08'; // vendredi 11:00 à Paris
const dish=(name,extra={})=>({id:null,kind:'main',name,desc:'',priceCents:null,allergens:null,...extra});

async function ok(user,action,payload,options){const r=await db.staff(user,action,payload,options);assert.equal(r.error,undefined,action+' : '+JSON.stringify(r.error));return r.data}
async function no(code,user,action,payload,options){const r=await db.staff(user,action,payload,options);assert.ok(r.error,action+' aurait dû être refusé : '+JSON.stringify(r.data));assert.equal(r.error.code,code,JSON.stringify(r.error));return r.error}
const save=(user,{id=null,rev=0,from=DAY,to=from,items=[dish('Bavette fictive')],operation=randomUUID()}={})=>ok(user,'save_draft',{operation,id,expectedDraftRev:rev,startsOn:from,endsOn:to,items});
const preview=(user,d,conflicts='keep')=>ok(user,'preview',{action:'publish',id:d.id,draftRev:d.draftRev,conflicts});
const publish=(user,p,operation=randomUUID())=>ok(user,'publish',{operation,token:p.token});
async function go(user,options={}){const d=await save(user,options);return {...d,...await publish(user,await preview(user,d,options.conflicts))}}
async function withdraw(user,m,keepOverrides=true){const p=await ok(user,'preview',{action:'withdraw',id:m.id,publishedRev:m.publishedRev,keepOverrides});return ok(user,'withdraw',{operation:randomUUID(),token:p.token})}
const state=async(user=1,from=DAY,to=from)=>ok(user,'state',{from,to});
const exported=async()=>{const [text,sha256]=(await db.ok(proposal('EXPORT'))).split('\n').slice(-2);return {text,sha256}};
const plans=(user=1,after=null)=>ok(user,'plans',{after});const plan=(user,id)=>ok(user,'plan',{id});
const cell=async(service='dinner',user=1,date=DAY)=>(await state(user,date)).services.find(s=>s.date===date&&s.service===service);
const setDish=(c,d,to,operation=randomUUID())=>({operation,date:c.date,service:c.service,dishId:d.id,state:to,expected:{contentRev:c.contentRev,dishRev:d.dishRev}});
const override=(c,mode,items=null)=>({operation:randomUUID(),date:c.date,targets:[{service:c.service,contentRev:c.contentRev}],mode,items});
const clear=c=>({operation:randomUUID(),date:c.date,targets:[{service:c.service,contentRev:c.contentRev}]});
// Identité B, ouverte seulement pendant ce banc.
const pub=(slug=SLUG)=>db.json(`select public.rm_menu_public_v1(${lit(slug)})`,'rm_menu_runtime');
const shown=async slug=>(await pub(slug)).services.map(s=>s.date+' '+s.service+' : '+s.items.map(i=>i.name+(i.soldOut?' (épuisé)':'')).join(', '));
const hours=(change,duration=90,tenant=1)=>db.ok(`update public.restaurant_hours set weekly_schedule=${lit(JSON.stringify(week(change)))}::jsonb,duration=${duration} where restaurant_id=${lit(rid(tenant))}`);
const TABLES=['rm_menu_retired','rm_menu_dishes','rm_menu_plans','rm_menu_slots','rm_menu_overrides','rm_menu_generations','rm_menu_dish_states','rm_menu_previews','rm_menu_operations','rm_menu_audit','rm_menu_rate','rm_menu_rate_salt'];
const counts=()=>db.json('select jsonb_build_object('+TABLES.map(t=>`'${t}',(select count(*) from private.${t})`).join(',')+')','supabase_admin');
async function reset(){
 await db.admin(`set session_replication_role=replica;truncate ${TABLES.map(t=>'private.'+t).join(',')} restart identity;truncate public.service_closures;
  update private.rm015_settings set enabled=true,slug=case when restaurant_id=${lit(rid(1))} then 'resto-fictif' else 'resto-fictif-b' end;
  update public.staff_profiles set active=(user_id<>${lit(uid(5))}),role=case when user_id in (${lit(uid(3))},${lit(uid(5))}) then 'reception' else 'fb_admin' end;`);
 await hours();await hours(undefined,90,2);await db.clock(NOON);
}
async function test(name,fn){
 const mine=name.startsWith('Fin ')?part===parts:index++%parts===part-1;if(!mine||only&&!only.split('|').some(o=>name.includes(o)))return;const at=Date.now();
 try{await reset();await fn();results.push(name);started.length=0;console.log(`PASS ${name} (${Date.now()-at} ms)`)}
 catch(e){failed++;for(const x of started)await x.close().catch(()=>{});console.log('FAIL '+name+'\n     '+String(e.message).split('\n').slice(0,14).join('\n     '))}
}
const close=date=>db.ok(`insert into public.service_closures(restaurant_id,service_date,closed_by,close_mode,served_covers,served_groups,walkin_covers,hotel_covers,no_show_groups,cancelled_groups) values(${lit(rid(1))},${lit(date)},${lit(uid(1))},'manual',0,0,0,0,0,0)`);
// Empreintes de tout ce qui existait avant : fonctions, politiques, déclencheurs, tables, droits.
const SHARED=`select jsonb_build_object(
 'fonctions',(select jsonb_object_agg(p.oid::regprocedure::text,md5(p.prosrc||coalesce(p.proconfig::text,'')||p.proowner||p.prosecdef)) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private','auth') and p.proname not like 'rm\\_menu%'),
 'droits_fonctions',(select jsonb_object_agg(p.oid::regprocedure::text,(select jsonb_agg(a::text order by a::text) from unnest(p.proacl) a where a::text not like 'rm\\_menu%')) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private','auth') and p.proname not like 'rm\\_menu%'),
 'politiques',(select jsonb_agg(to_jsonb(p) order by p.schemaname,p.tablename,p.policyname) from pg_policies p where p.policyname not like 'rm\\_menu%'),
 'declencheurs',(select jsonb_agg(pg_get_triggerdef(t.oid) order by pg_get_triggerdef(t.oid)) from pg_trigger t join pg_class c on c.oid=t.tgrelid where c.relname not like 'rm\\_menu%' and not t.tgisinternal),
 'internes',(select count(*) from pg_trigger t join pg_class c on c.oid=t.tgrelid where c.relname not like 'rm\\_menu%' and t.tgisinternal),
 'tables',(select jsonb_agg(jsonb_build_array(c.oid::regclass::text,c.relowner::regrole::text,c.relrowsecurity,c.relforcerowsecurity,(select jsonb_agg(a::text order by a::text) from unnest(c.relacl) a where a::text not like 'rm\\_menu%')) order by c.oid::regclass::text) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','private') and c.relkind in ('r','S') and c.relname not like 'rm\\_menu%'))`;

let finished=false;process.on('exit',()=>{if(!finished){console.error('RM-DAILY-MENU : suite interrompue avant la fin');process.exitCode=1}});
(async()=>{
 db=await start();{const open=db.session;db.session=(...a)=>{const x=open(...a);started.push(x);return x}}
 try{
  const before=await db.json(SHARED);
  let r=await db.sql(proposal('PROPOSAL').replace(/commit;\s*$/i,"do $$begin raise exception 'PANNE';end$$;commit;"));
  assert.match(r.stderr,/PANNE/,'La panne injectée doit être atteinte : '+r.stderr);
  assert.deepEqual(await db.json(SHARED),before);
  assert.equal(await db.ok("select count(*) from pg_roles where rolname like 'rm\\_menu%'"),'0','Une pose interrompue ne laisse rien');
  await db.ok(proposal('PROPOSAL'));
  console.log('PASS Pose par « postgres » non superutilisateur ; pose interrompue annulée en entier');results.push('Pose');
  const again=await db.sql(proposal('PROPOSAL'));assert.notEqual(again.code,0,'Une seconde pose doit être refusée');
  const afterInstall=await db.json(SHARED);assert.deepEqual(afterInstall,before,'Rien d’existant ne change à la pose');

  await test('T5 Lecture publique et limite installées fermées : personne ne peut les appeler',async()=>{
   for(const role of ['anon','authenticated','service_role'])for(const q of ["public.rm_menu_public_v1('resto-fictif')","public.rm_menu_rate_v1('192.0.2.1',10)"]){
    const x=await db.sql(`begin;set local role ${role};select ${q};commit;`);assert.match(x.stderr,/42501: permission denied/,role+' '+q);
   }
   assert.equal(await db.ok("select rolcanlogin or rolinherit or rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication from pg_roles where rolname='rm_menu_runtime'"),'f');
   assert.equal(await db.ok("select bool_or(has_function_privilege('rm_menu_runtime',p.oid,'execute')) from pg_proc p where p.proname like 'rm\\_%'"),'f','L’identité B est posée sans aucun droit');
  });
  await test('T5 Catalogue exact : rôles, propriétaires, RLS forcée, droits, appartenances',async()=>{
   const roles=await db.json("select jsonb_object_agg(rolname,array[rolcanlogin,rolinherit,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication]) from pg_roles where rolname like 'rm\\_menu%'");
   assert.deepEqual(Object.keys(roles).sort(),['rm_menu_limiter','rm_menu_owner','rm_menu_reader','rm_menu_runtime','rm_menu_writer']);
   for(const [name,v] of Object.entries(roles))assert.ok(v.every(x=>x===false),name+' '+v);
   const rel=await db.json("select jsonb_agg(jsonb_build_array(c.relname,c.relkind,c.relowner::regrole::text,c.relrowsecurity,c.relforcerowsecurity) order by c.relname) from pg_class c where c.relname like 'rm\\_menu%' and c.relkind in ('r','S')");
   assert.deepEqual(rel.filter(x=>x[1]==='r').map(x=>x[0]).sort(),[...TABLES].sort());
   for(const x of rel){assert.equal(x[2],'rm_menu_owner',x[0]);if(x[1]==='r')assert.ok(x[3]&&x[4],x[0]+' : RLS activée et forcée')}
   assert.equal(rel.filter(x=>x[1]==='S').length,1);
   const fn=await db.json("select jsonb_object_agg(p.oid::regprocedure::text,jsonb_build_array(p.proowner::regrole::text,p.prosecdef,(select bool_or(c like 'search_path=\"\"') from unnest(p.proconfig) c),(select jsonb_agg(split_part(a::text,'=',1) order by a::text) from unnest(p.proacl) a))) from pg_proc p where p.proname like 'rm\\_menu%'");
   const rpc={'rm_menu_public_v1(text)':'rm_menu_reader','rm_menu_staff_v1(text,jsonb,uuid,uuid)':'rm_menu_writer','rm_menu_rate_v1(text,integer)':'rm_menu_limiter'};
   for(const [name,[owner,definer,path,acl]] of Object.entries(fn)){
    assert.equal(path,true,name+' : search_path vide');
    if(rpc[name]){assert.equal(owner,rpc[name]);assert.equal(definer,true)}else{assert.equal(owner,'rm_menu_owner',name);assert.equal(definer,false,name)}
    const outside=acl.filter(a=>!a.startsWith('rm_menu'));
    assert.deepEqual(outside,name==='rm_menu_staff_v1(text,jsonb,uuid,uuid)'?['authenticated']:[],name+' '+acl);
   }
   for(const name of Object.keys(rpc))assert.ok(fn[name],name);
   const rights=await db.json("select jsonb_agg(distinct jsonb_build_array(grantee,table_name,privilege_type)) from information_schema.role_table_grants where table_name like 'rm\\_menu%' and grantee<>'rm_menu_owner'",'supabase_admin');
   assert.ok(rights.every(x=>['rm_menu_reader','rm_menu_writer','rm_menu_limiter'].includes(x[0])),JSON.stringify(rights));
   assert.deepEqual(rights.filter(x=>x[1]==='rm_menu_audit').map(x=>x[2]),['INSERT'],'Audit : ajout seul');
   for(const t of ['rm_menu_generations','rm_menu_dish_states','rm_menu_dishes'])assert.ok(!rights.some(x=>x[1]===t&&/DELETE|TRUNCATE/.test(x[2])),t);
   const members=await db.json("select jsonb_agg(jsonb_build_array(roleid::regrole::text,member::regrole::text,grantor::regrole::text,admin_option,inherit_option,set_option) order by roleid::regrole::text,member::regrole::text) from pg_auth_members where roleid::regrole::text like 'rm\\_menu%'",'supabase_admin');
   assert.deepEqual(members,Object.keys(roles).sort().map(n=>[n,'postgres','supabase_admin',true,false,false]),'Entrantes : postgres seul, donné par l’amorçage, administration sans héritage ni SET ROLE');
   assert.equal(await db.ok("select count(*) from pg_auth_members where member::regrole::text like 'rm\\_menu%'",'supabase_admin'),'0','Sortantes : aucune');
   assert.equal(await db.ok("select coalesce(string_agg(r.rolname||'→'||m.rolname,','),'') from pg_roles r,pg_roles m where m.rolname like 'rm\\_menu%' and r.rolname<>m.rolname and not r.rolsuper and r.rolname<>'postgres' and pg_has_role(r.oid,m.oid,'MEMBER')"),'','Aucun rôle applicatif, même indirectement');
   for(const who of ['postgres','anon','authenticated','service_role','authenticator','resto_service_writer','rm015_public_writer'])for(const name of Object.keys(roles)){
    assert.equal(await db.ok(`select pg_has_role('${who}','${name}','SET') or pg_has_role('${who}','${name}','USAGE')`),'f',who+' → '+name);
   }
   assert.match((await db.sql('set role rm_menu_writer')).stderr,/permission denied to set role/);
   for(const name of Object.keys(roles))assert.match((await db.sql('select 1',name)).stderr,/not permitted to log in/);
   assert.equal(await db.ok("select bool_or(has_schema_privilege(r,s,'create')) from unnest(array['rm_menu_owner','rm_menu_reader','rm_menu_writer','rm_menu_limiter','rm_menu_runtime']) r,unnest(array['public','private']) s"),'f');
  });
  await test('T5 Hors menu, chaque rôle ne lit que les colonnes prévues',async()=>{
   const cols=await db.json("select jsonb_agg(jsonb_build_array(r,c.oid::regclass::text,a.attname) order by r,c.oid::regclass::text,a.attname) from unnest(array['rm_menu_owner','rm_menu_reader','rm_menu_writer','rm_menu_limiter','rm_menu_runtime']) r,pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_attribute a on a.attrelid=c.oid and a.attnum>0 and not a.attisdropped where n.nspname in ('public','private','auth') and c.relkind='r' and c.relname not like 'rm\\_menu%' and (has_column_privilege(r,c.oid,a.attnum,'select') or has_column_privilege(r,c.oid,a.attnum,'insert') or has_column_privilege(r,c.oid,a.attnum,'update'))");
   const expected=['rm_menu_reader','rm_menu_writer'].flatMap(r=>[['private.rm015_settings','enabled'],['private.rm015_settings','restaurant_id'],['private.rm015_settings','slug'],['public.restaurant_hours','duration'],['public.restaurant_hours','restaurant_id'],['public.restaurant_hours','weekly_schedule'],['public.service_closures','restaurant_id'],['public.service_closures','service_date']].map(x=>[r,x[0].replace('public.',''),x[1]]));
   const norm=a=>a.map(x=>x.join(' ').replace(' public.',' ')).sort();assert.deepEqual(norm(cols),norm(expected));
   assert.equal(await db.ok("select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','private') and c.relkind='r' and c.relname not like 'rm\\_menu%' and exists(select 1 from unnest(array['rm_menu_reader','rm_menu_writer','rm_menu_limiter','rm_menu_owner']) r where has_table_privilege(r,c.oid,'insert,update,delete,truncate,references,trigger'))"),'0');
   assert.equal(await db.ok("select coalesce(string_agg(r||' '||c.relname||'.'||a.attname,','),'') from unnest(array['rm_menu_owner','rm_menu_reader','rm_menu_writer','rm_menu_limiter','rm_menu_runtime']) r,pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_attribute a on a.attrelid=c.oid and a.attnum>0 and not a.attisdropped where n.nspname in ('public','private') and c.relkind='r' and c.relname not like 'rm\\_menu%' and (has_column_privilege(r,c.oid,a.attnum,'update') or has_column_privilege(r,c.oid,a.attnum,'insert') or has_column_privilege(r,c.oid,a.attnum,'references'))"),'','Aucune colonne modifiable hors menu');
  });
  await test('R4 Profils : aucun droit, aucune politique, aucun verrou pour les rôles du menu',async()=>{
   assert.equal(await db.ok("select count(*) from pg_policies where tablename='staff_profiles' and (policyname like 'rm\\_menu%' or exists(select 1 from unnest(roles) r where r::text like 'rm\\_menu%'))"),'0');
   for(const r of ['rm_menu_owner','rm_menu_reader','rm_menu_writer','rm_menu_limiter'])for(const q of ['select user_id from public.staff_profiles','select 1 from public.staff_profiles for share','select 1 from public.staff_profiles for key share','update public.staff_profiles set user_id=user_id','lock table public.staff_profiles in row share mode'])assert.match((await db.sql(`begin;set local role ${r};${q};commit;`,'supabase_admin')).stderr,/42501: permission denied/,r+' '+q);
  });
  await test('R4 Signature unique, quatre paramètres obligatoires',async()=>{
   assert.deepEqual(await db.json("select jsonb_agg(jsonb_build_array(pg_get_function_arguments(oid),pronargdefaults)) from pg_proc where proname='rm_menu_staff_v1'"),[['p_action text, p_payload jsonb, p_expected_actor uuid, p_expected_restaurant uuid',0]]);
   // Les valeurs attendues ne servent qu'à comparer : jamais à choisir l'établissement ou la personne.
   const source=await db.json("select to_jsonb(prosrc) from pg_proc where proname='rm_menu_staff_v1'"),once='perform private.rm_menu_scope_v1(p_expected_actor,p_expected_restaurant,actor,venue);',check='perform private.rm_menu_scope_v1(p_expected_actor,p_expected_restaurant,private.rm_menu_user_v1(),private.rm_menu_actor_v1());';
   assert.equal(source.split(once).length,2);assert.equal(source.split(check).length,4);assert.ok(source.indexOf(once)<source.indexOf('pg_advisory_xact_lock'));assert.doesNotMatch(source.replace(once,'').replaceAll(check,''),/p_expected/);
   const s=db.screen(1),p={from:DAY,to:DAY};for(const context of [{},{actorId:s.actorId},{restaurantId:s.restaurantId}]){const x=await db.staff(1,'state',p,{context});assert.equal(x.error?.state,'42883',JSON.stringify(x))}
   for(const role of ['anon','service_role'])assert.equal((await db.staff(1,'state',p,{role})).error?.state,'42501',role);
  });
  // Identité B de laboratoire : connexion et droits temporaires, retirés à la fin du banc.
  await db.ok(`begin;grant rm_menu_reader,rm_menu_limiter to postgres with inherit true,set true;grant execute on function public.rm_menu_public_v1(text),public.rm_menu_rate_v1(text,integer) to rm_menu_runtime;
   revoke rm_menu_reader,rm_menu_limiter from postgres granted by postgres;alter role rm_menu_runtime login;commit;`);
  await test('T5 Identité B : deux fonctions et rien d’autre',async()=>{
   await pub();await db.json("select public.rm_menu_rate_v1('192.0.2.1',10)",'rm_menu_runtime');
   for(const q of ['select * from private.rm_menu_plans','select * from public.restaurant_hours','select * from public.reservations','select * from private.rm015_settings',"select public.rm_menu_staff_v1('state','{}',null::uuid,null::uuid)","select private.rm_menu_service_v1(null,null,null)",'set role rm_menu_reader','set role service_role','create table public.x(a int)',"select public.rm015_runtime_config_v1()"]){
    const x=await db.sql(q,'rm_menu_runtime');assert.match(x.stderr,/42501|42883/,q+' → '+(x.stderr||x.stdout));
   }
   assert.equal(await db.ok("select bool_or(has_table_privilege('rm_menu_runtime',c.oid,'select,insert,update,delete')) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','private','auth') and c.relkind in ('r','v')"),'f');
  });

  await test('T1 Ordre de priorité complet',async()=>{
   assert.deepEqual(await shown(),[],'Aucune suggestion : rien');
   await go(1,{items:[dish('Bavette fictive'),dish('Tarte fictive',{kind:'dessert'})]});
   const all=['2027-01-08 lunch : Bavette fictive, Tarte fictive','2027-01-08 dinner : Bavette fictive, Tarte fictive'];
   assert.deepEqual(await shown(),all);
   await ok(1,'set_override',override(await cell(),'menu',[dish('Risotto fictif')]));
   assert.deepEqual(await shown(),[all[0],'2027-01-08 dinner : Risotto fictif']);
   await ok(1,'clear_override',clear(await cell()));await ok(1,'set_override',override(await cell(),'hidden'));assert.deepEqual(await shown(),[all[0]]);
   await hours(w=>{w.friday.lunch.enabled=false});assert.deepEqual(await shown(),[],'Service désactivé');
   await hours();await ok(1,'clear_override',clear(await cell()));assert.deepEqual(await shown(),all);
   await close(DAY);assert.deepEqual(await shown(),[],'Journée clôturée');await db.admin('truncate public.service_closures');
   await db.ok("update private.rm015_settings set enabled=false where slug='resto-fictif'");assert.deepEqual(await shown(),[],'Portail fermé');
   await db.ok(`update private.rm015_settings set enabled=true where restaurant_id=${lit(rid(1))};update public.restaurant_hours set weekly_schedule=null where restaurant_id=${lit(rid(1))}`);assert.deepEqual(await shown(),[],'Planning absent');
   for(const slug of ['inconnu','resto-ficti','RESTO-FICTIF',"x' or true --",'']){const x=await pub(slug);assert.deepEqual(Object.keys(x).sort(),Object.keys(await pub()).sort());assert.deepEqual(x.services,[])}
  });
  await test('T1 Borne estimée du Mercure : visible à 22:59:59, absente à 23:00:00',async()=>{
   await go(1);
   await db.clock('2027-01-08T21:59:59Z');let x=await pub();assert.deepEqual(x.services.map(s=>s.service),['dinner']);assert.equal(x.services[0].until,'2027-01-08T22:00:00.000Z');assert.equal(x.validUntil,'2027-01-08T22:00:00.000Z');
   await db.clock('2027-01-08T22:00:00Z');x=await pub();assert.deepEqual(x.services,[]);assert.equal(x.validUntil,'2027-01-08T23:00:00.000Z','Prochain changement : minuit à Paris');
   for(const [duration,until] of [[30,'21:00'],[180,'23:30']]){await hours(undefined,duration);await db.clock('2027-01-08T20:00:00Z');assert.equal((await pub()).services[0].until,`2027-01-08T${duration===30?'21':'23'}:${duration===30?'00':'30'}:00.000Z`,until)}
   await db.clock('2027-01-08T20:31:00Z');await hours(w=>{w.friday.dinner.end='20:00'},90);assert.deepEqual(await shown(),[],'Horaire avancé pendant le service');
   assert.equal(await db.ok(`select count(*) from public.restaurant_hours where duration<>90`),'0','Le menu ne modifie jamais la durée');
  });
  await test('T1 La borne refuse toute durée hors 30–180 et toute heure illisible',async()=>{
   const b=(end,n)=>db.ok(`select coalesce(private.rm_menu_bound_v1('2027-01-08',${lit(end)},${n})::text,'rien')`,'supabase_admin');
   for(const [end,n] of [['21:30',29],['21:30',181],['21:30','null'],['24:00',90],['9:30',90],[null,90],['x',90]])assert.equal(await b(end,n),'rien',end+' '+n);
   assert.notEqual(await b('21:30',30),'rien');assert.notEqual(await b('21:30',180),'rien');
  });
  await test('T2 Changements d’heure et service de la veille après minuit',async()=>{
   for(const [date,wd,until] of [['2027-03-27','saturday','2027-03-28T01:30:00.000Z'],['2027-10-30','saturday','2027-10-31T00:30:00.000Z'],['2027-01-08','friday','2027-01-09T01:30:00.000Z']]){
    await reset();await hours(w=>{w[wd].dinner.end='23:30'},180);await db.clock(date+'T09:00:00Z');await go(1,{from:date});
    const at=t=>new Date(Date.parse(until)+t).toISOString().replace('.000','');
    await db.clock(at(-1000));const x=await pub();assert.deepEqual(x.services.map(s=>[s.date,s.service,s.until]),[[date,'dinner',until]],'La veille reste affichée avec sa date');
    await db.clock(at(0));assert.deepEqual((await pub()).services,[]);
   }
   await reset();await hours(w=>{w.thursday.dinner.end='23:59'},180);await db.clock('2026-12-31T10:00:00Z');await go(1,{from:'2026-12-31',to:'2027-01-01'});
   await db.clock('2027-01-01T01:58:59Z');const eve=await pub();assert.deepEqual(eve.services.map(s=>s.date+s.service),['2026-12-31dinner'],'Nuit du 31 décembre : la veille seule');assert.equal(eve.validUntil,'2027-01-01T01:59:00.000Z');
   await db.clock('2027-01-01T01:59:00Z');assert.deepEqual((await pub()).services.map(s=>s.date+s.service),['2027-01-01lunch','2027-01-01dinner']);
  });
  await test('T2 Jeudi soir après minuit : exclusif jusqu’à sa borne, puis vendredi',async()=>{
   const THU='2027-01-07',late=()=>hours(w=>{w.thursday.dinner.end='23:30'}),at=async(t,want,until,why)=>{await db.clock(t);const x=await pub();assert.deepEqual(x.services.map(s=>s.date.slice(8)+s.service+':'+s.items.map(i=>i.name)),want,why);assert.equal(x.validUntil,until,why)};
   const fri=['08lunch:Vendredi','08dinner:Vendredi'],END='2027-01-08T00:00:00.000Z',NOONEND='2027-01-08T15:00:00.000Z';
   await late();await db.clock('2027-01-07T10:00:00Z');await go(1,{from:THU,items:[dish('Jeudi')]});await go(1,{from:DAY,items:[dish('Vendredi')]});
   await at('2027-01-07T22:59:59Z',['07dinner:Jeudi'],'2027-01-07T23:00:00.000Z','Avant minuit');
   await at('2027-01-07T23:00:00Z',['07dinner:Jeudi'],END,'Minuit : jeudi reste seul');
   await at('2027-01-07T23:59:59Z',['07dinner:Jeudi'],END,'Une seconde avant 01:00');
   await at('2027-01-08T00:00:00Z',fri,NOONEND,'À la borne, vendredi arrive');
   // La veille est ouverte mais n’a rien à montrer : encart masqué, jamais le menu du lendemain.
   await db.clock('2027-01-07T10:00:00Z');await ok(1,'set_override',override(await cell('dinner',1,THU),'hidden'));await at('2027-01-07T23:30:00Z',[],END,'Veille masquée');await at('2027-01-08T00:00:00Z',fri,NOONEND,'Veille masquée, après la borne');
   await db.clock('2027-01-07T10:00:00Z');await ok(1,'clear_override',clear(await cell('dinner',1,THU)));let c=await cell('dinner',1,THU);await ok(1,'set_dish',setDish(c,c.items[0],'out'));await at('2027-01-07T23:30:00Z',[],END,'Veille épuisée');
   await reset();await late();await go(1,{from:DAY,items:[dish('Vendredi')]});await at('2027-01-07T23:30:00Z',[],END,'Veille sans suggestion');await at('2027-01-08T00:00:00Z',fri,NOONEND,'Veille sans suggestion, après la borne');
   // Veille fermée ou clôturée : elle ne retient rien.
   await hours(w=>{w.thursday.dinner.enabled=false});await at('2027-01-07T23:30:00Z',fri,NOONEND,'Veille fermée');
   await late();await close(THU);await at('2027-01-07T23:30:00Z',fri,NOONEND,'Veille clôturée');
   assert.deepEqual((await pub('resto-fictif-b')).services,[],'B n’est pas concerné');
  });
  await test('T3 Fermer puis rouvrir, masquer puis revenir : rien à ressaisir',async()=>{
   await go(1,{to:'2027-01-09'});const all=await shown();assert.equal(all.length,2);
   await hours(w=>{w.friday.dinner.enabled=false});assert.deepEqual(await shown(),[all[0]]);await hours();assert.deepEqual(await shown(),all);
   await db.clock('2027-01-10T10:00:00Z');assert.deepEqual(await shown(),[],'La période est finie');
  });
  await test('T3 Retrait total : l’encart n’a plus aucune donnée',async()=>{
   const m=await go(1,{to:'2027-01-10'});await ok(1,'set_override',override(await cell('dinner',1,'2027-01-09'),'menu',[dish('Risotto fictif')]));
   const cells=['2027-01-08','2027-01-09','2027-01-10'];
   const p=await ok(1,'preview',{action:'withdraw',id:m.id,publishedRev:m.publishedRev,keepOverrides:true});assert.equal(p.services.length,6);assert.ok(p.services.every(s=>s.change==='lost'));
   await ok(1,'withdraw',{operation:randomUUID(),token:p.token});assert.deepEqual(await shown(),[]);
   await db.clock('2027-01-09T10:00:00Z');assert.deepEqual(await shown(),['2027-01-09 dinner : Risotto fictif'],'Le menu différent est gardé, comme choisi');
   await db.clock(NOON);const again=await go(1,{to:cells[2],items:[dish('Dos de cabillaud fictif')]});await withdraw(1,again,false);await db.clock('2027-01-09T10:00:00Z');assert.deepEqual(await shown(),[],'Tout est retiré quand on le demande');
  });
  await test('Épuisé puis retiré ; tous épuisés : rien ; service suivant intact',async()=>{
   await go(1,{items:[dish('Bavette fictive'),dish('Tarte fictive',{kind:'dessert'})]});let c=await cell();
   await ok(1,'set_dish',setDish(c,c.items[0],'out'));assert.equal((await shown())[1],'2027-01-08 dinner : Bavette fictive (épuisé), Tarte fictive');assert.equal((await shown())[0],'2027-01-08 lunch : Bavette fictive, Tarte fictive');
   c=await cell();await ok(1,'set_dish',setDish(c,c.items[0],'gone'));assert.equal((await shown())[1],'2027-01-08 dinner : Tarte fictive');
   c=await cell();await ok(1,'set_dish',setDish(c,c.items[1],'out'));assert.deepEqual(await shown(),['2027-01-08 lunch : Bavette fictive, Tarte fictive'],'Plus rien de disponible : pas d’encart');
   c=await cell();await ok(1,'set_dish',setDish(c,c.items[0],'available'));assert.equal((await shown())[1],'2027-01-08 dinner : Bavette fictive, Tarte fictive (épuisé)');
  });

  await test('T4 Deux établissements : aucune lecture ni écriture croisée',async()=>{
   const a=await go(1,{items:[dish('Plat de A')]}),b=await go(4,{items:[dish('Plat de B')]});
   assert.deepEqual([...new Set((await shown()).map(x=>x.split(' : ')[1]))],['Plat de A']);assert.deepEqual([...new Set((await shown('resto-fictif-b')).map(x=>x.split(' : ')[1]))],['Plat de B']);
   const sa=await state(1),sb=await state(4);assert.ok(!JSON.stringify(sa).includes(b.id)&&!JSON.stringify(sa).includes('Plat de B'));assert.ok(!JSON.stringify(sb).includes(a.id));
   await no('NOT_FOUND',4,'save_draft',{operation:randomUUID(),id:a.id,expectedDraftRev:a.draftRev,startsOn:DAY,endsOn:DAY,items:[dish('Intrus')]});
   await no('NOT_FOUND',4,'preview',{action:'publish',id:a.id,draftRev:a.draftRev,conflicts:'keep'});
   const stolen=sa.services[0].items[0];await no('NOT_FOUND',4,'save_draft',{operation:randomUUID(),id:null,expectedDraftRev:0,startsOn:DAY,endsOn:DAY,items:[dish('Plat de A',{id:stolen.id})]});
   const cb=await cell('lunch',4);await no('NOT_FOUND',4,'set_dish',setDish(cb,{id:stolen.id,dishRev:0},'out'));
   const d=await save(1,{items:[dish('Suite')]}),p=await preview(1,d,'replace');await no('PREVIEW',4,'publish',{operation:randomUUID(),token:p.token});await no('PREVIEW',2,'publish',{operation:randomUUID(),token:p.token});
   // Barrière en base, même si une fonction oubliait son filtre.
   const rows=(role,user)=>db.ok(`begin;select set_config('request.jwt.claims',${lit(JSON.stringify({sub:uid(user)}))},true);select set_config('role','authenticated',true);reset role;commit;`,'supabase_admin').then(()=>db.ok(`begin;set local role ${role};select string_agg(distinct restaurant_id::text,',') from private.rm_menu_slots;commit;`,'supabase_admin'));
   assert.equal((await rows('rm_menu_reader',1)).split(',').length,2);
   await db.ok(`update private.rm015_settings set enabled=false where restaurant_id=${lit(rid(2))}`);assert.equal(await rows('rm_menu_reader',1),rid(1),'Portail fermé : lignes invisibles pour le lecteur');
   assert.equal(await rows('rm_menu_writer',1),'','Sans responsable authentifié : zéro ligne');assert.equal(await rows('rm_menu_owner',1).catch(e=>/permission denied/.test(e.message)?'':String(e)),'','Le propriétaire lui-même est soumis à la RLS');
  });
  await test('T4 Le lecteur exige un portail activé ET un lien non vide',async()=>{
   await go(1);const seen=()=>db.ok("begin;set local role rm_menu_reader;select (select count(*) from private.rm_menu_slots)||' '||(select count(*) from public.restaurant_hours)||' '||(select count(*) from private.rm015_settings);commit;",'supabase_admin');
   assert.equal(await seen(),'2 2 2');
   await db.admin(`alter table private.rm015_settings disable trigger all;update private.rm015_settings set enabled=false,slug=null where restaurant_id=${lit(rid(2))}`);assert.equal(await seen(),'2 1 1');
   // Contrainte existante levée le temps de l’essai : enabled=true sans lien ne doit rien montrer.
   const con=await db.ok("select conname from pg_constraint where conrelid='private.rm015_settings'::regclass and contype='c' and pg_get_constraintdef(oid) like '%slug IS NOT NULL%'"),def=await db.ok(`select pg_get_constraintdef(oid) from pg_constraint where conname='${con}'`);
   await db.ok(`alter table private.rm015_settings drop constraint "${con}";update private.rm015_settings set enabled=true,slug=null where restaurant_id=${lit(rid(1))}`);assert.equal(await seen(),'0 0 0');
   await db.ok(`update private.rm015_settings set slug='resto-fictif' where restaurant_id=${lit(rid(1))};update private.rm015_settings set slug='resto-fictif-b' where restaurant_id=${lit(rid(2))};alter table private.rm015_settings add constraint "${con}" ${def}`);
  });
  await test('T4 Réception, compte inactif, sans profil, anonyme et rôle serveur refusés',async()=>{
   await go(1);const start=await counts();
   for(const user of [3,5,6,randomUUID()])for(const [a,p] of [['state',{from:DAY,to:DAY}],['save_draft',{operation:randomUUID(),id:null,expectedDraftRev:0,startsOn:DAY,endsOn:DAY,items:[dish('X')]}]])await no('FORBIDDEN',user,a,p);
   await no('FORBIDDEN',null,'state',{from:DAY,to:DAY});
   for(const role of ['anon','service_role','resto_service_writer','rm015_public_writer']){const x=await db.staff(1,'state',{from:DAY,to:DAY},{role});assert.equal(x.error.state,'42501',role)}
   const definer=await db.sql(`begin;select set_config('request.jwt.claims',${lit(JSON.stringify({sub:uid(1)}))},true);select public.rm_menu_staff_v1('state','{"from":"${DAY}","to":"${DAY}"}',${lit(uid(1))},${lit(rid(1))});commit;`,'supabase_admin');
   assert.match(definer.stderr,/FORBIDDEN/,'Une passerelle (poste PIN) qui prête une identité sans le rôle authenticated est refusée');
   assert.deepEqual(await counts(),start,'Aucune ligne écrite');
  });
  async function waitLock(n=1){for(let i=0;i<200;i++){if(Number(await db.ok("select count(*) from pg_locks where locktype='advisory' and not granted",'supabase_admin'))>=n)return;await new Promise(r=>setTimeout(r,20))}throw Error('Aucune attente de verrou observée')}
  await test('T6 Établissement forgé par réglage de session ou dans le message',async()=>{
   await go(1);const x=await ok(1,'state',{from:DAY,to:DAY},{pre:`select set_config('rm015.restaurant',${lit(rid(2))},true);`});assert.equal(x.services[0].items[0].name,'Bavette fictive');
   await no('INVALID',1,'state',{from:DAY,to:DAY,restaurantId:rid(2)});
   await no('FORBIDDEN',null,'state',{from:DAY,to:DAY},{pre:`select set_config('rm015.restaurant',${lit(rid(1))},true);`});
  });
  await test('T6 Rôle retiré pendant l’attente du verrou : refus après obtention',async()=>{
   const s=db.session(),t=db.session();const payload={operation:randomUUID(),id:null,expectedDraftRev:0,startsOn:DAY,endsOn:DAY,items:[dish('Trop tard')]};
   await s.run(`begin;select pg_advisory_xact_lock(hashtextextended('rm-menu-v1:${rid(1)}',0));`);
   const waiting=t.run(db.call(1,'save_draft',payload));await waitLock();
   await db.ok(`update public.staff_profiles set role='reception' where user_id=${lit(uid(1))}`);await s.run('commit;');
   assert.match(await waiting,/FORBIDDEN/);await s.close();await t.close();assert.equal((await counts()).rm_menu_plans,0);
  });
  // ---------- R4 : l'établissement et la personne attendus par l'écran accompagnent chaque appel ----------
  const move=(tenant,user=1)=>`update public.staff_profiles set restaurant_id=${lit(rid(tenant))} where user_id=${lit(uid(user))};`;
  // Empreinte complète du menu de chaque établissement, ligne par ligne.
  const print=async()=>{const t=TABLES.filter(x=>!/rate|retired/.test(x)),q=n=>`(select md5(coalesce(string_agg(l,'|' order by l),'')) from (${t.map(x=>`select '${x}'||x::text l from private.${x} x where x.restaurant_id=${lit(rid(n))}`).join(' union all ')}) z)`;return db.json(`select jsonb_build_object('A',${q(1)},'B',${q(2)})`,'supabase_admin')};
  const blocked=async(n=1)=>{for(let i=0;i<200;i++){if(Number(await db.ok("select count(*) from pg_stat_activity where wait_event_type='Lock'",'supabase_admin'))>=n)return;await new Promise(r=>setTimeout(r,15))}throw Error('Aucune attente de verrou observée')};
  // Un appel valide de chaque action, tel qu'un écran ouvert sur A pourrait l'envoyer, et le renvoi d'une opération déjà faite.
  async function everyCall(){
   const m=await go(1,{items:[dish('Plat de A')]}),X='2027-01-10';await go(1,{from:X,items:[dish('Autre plat de A')]});await go(4,{items:[dish('Plat secret de B')]});await go(4,{from:X,items:[dish('Autre secret de B')]});
   const old=override(await cell('lunch',1,X),'hidden');await ok(1,'set_override',old);const c=await cell('dinner',1,X),l=await cell('lunch',1,X),d=await save(1,{from:'2027-01-09'}),p=await preview(1,d),w=await ok(1,'preview',{action:'withdraw',id:m.id,publishedRev:1,keepOverrides:true});
   return [['state',{from:DAY,to:DAY}],['plans',{after:null}],['plan',{id:m.id}],['preview',{action:'publish',id:d.id,draftRev:1,conflicts:'keep'}],['save_draft',{operation:randomUUID(),id:null,expectedDraftRev:0,startsOn:DAY,endsOn:DAY,items:[dish('Essai')]}],['publish',{operation:randomUUID(),token:p.token}],['withdraw',{operation:randomUUID(),token:w.token}],['set_dish',setDish(c,c.items[0],'out')],['set_override',override(c,'hidden')],['clear_override',clear(l)],['set_override',old],['lookup',{operation:old.operation}]];
  }
  const READS=['state','plans','plan'];
  await test('R4 Identité attendue nulle ou fausse : toutes les actions refusées, aucune ligne écrite',async()=>{
   const calls=await everyCall(),before=await print(),s=db.screen(1),bad=[{...s,restaurantId:null},{...s,actorId:null},{actorId:null,restaurantId:null},{...s,restaurantId:rid(2)},{...s,actorId:uid(2)},db.screen(4)];
   for(const [action,payload] of calls)for(const context of action==='state'||action==='set_override'?bad:bad.slice(2,5))await no('CONTEXT',1,action,payload,{context});
   assert.deepEqual(await print(),before);assert.equal((await db.staff(1,'state',{from:DAY,to:DAY},{context:bad[0]})).error.state,'42501');
   for(const [action,payload] of calls){const r=db.parse(await db.sql(db.call(1,action,payload).replace(/commit;$/,'rollback;')));assert.equal(r.error,undefined,action);assert.deepEqual(r.scope,s)}assert.deepEqual(await print(),before);
  });
  await test('R4 Compte réaffecté de A à B : ni lecture ni écriture de B sous l’écran de A ; annoncer B ne suffit pas',async()=>{
   const calls=await everyCall(),before=await print();await no('CONTEXT',1,'state',{from:DAY,to:DAY},{context:db.screen(1,2)});await db.ok(move(2));
   for(const [action,payload] of calls){const e=await no('CONTEXT',1,action,payload);assert.ok(!JSON.stringify(e).includes('secret'),action)}assert.deepEqual(await print(),before);
   assert.equal((await ok(1,'state',{from:DAY,to:DAY},{context:db.screen(1,2)})).services[0].items[0].name,'Plat secret de B');
   for(const user of [3,5])await no('FORBIDDEN',user,'state',{from:DAY,to:DAY});await db.ok(`update public.staff_profiles set role='reception' where user_id=${lit(uid(1))}`);await no('FORBIDDEN',1,'state',{from:DAY,to:DAY},{context:db.screen(1,2)});await db.ok(move(1));
  });
  // Connexions indépendantes : une retient le verrou de A, une appelle, une troisième réaffecte et valide.
  const barrier=async(hold,wait,[action,payload],during)=>{const s=db.session('supabase_admin');try{await s.run('begin;'+hold);const waiting=db.staff(1,action,payload);await wait();if(during)await db.ok(during);await s.run('commit;');return await waiting}finally{await s.close()}};
  const VENUE=`select pg_advisory_xact_lock(hashtextextended('rm-menu-v1:${rid(1)}',0));`;
  for(const part of [0,1])await test('R4 Barrière, verrou de A retenu puis profil passé à B : refus, zéro empreinte modifiée chez A et B, '+(part?'exceptions, plats et renvois':'brouillon et publication'),async()=>{
   const calls=(await everyCall()).filter(x=>!READS.includes(x[0])),before=await print();assert.notEqual(before.A,before.B);
   for(const c of part?calls.slice(4):calls.slice(0,4)){const x=await barrier(VENUE,waitLock,c,move(2));assert.equal(x.error?.code,'CONTEXT',c[0]+' '+JSON.stringify(x));assert.deepEqual(await print(),before,c[0]);await db.ok(move(1))}
   if(part){const x=await barrier(VENUE,waitLock,calls[4]);assert.equal(x.error,undefined,'Sans réaffectation, le même appel passe')}
  });
  await test('R4 Profil passé à B pendant le travail : lecture, écriture et renvoi refusés avant la réponse, tout annulé',async()=>{
   const calls=await everyCall(),before=await print(),by=(name,n=0)=>calls.filter(x=>x[0]===name)[n],table=t=>`lock table private.${t} in access exclusive mode;`;
   for(const [t,c] of [['rm_menu_plans',by('state')],['rm_menu_plans',by('plans')],['rm_menu_plans',by('plan')],['rm_menu_plans',by('preview')],['rm_menu_operations',by('save_draft')],['rm_menu_audit',by('set_dish')],['rm_menu_audit',by('set_override')],['rm_menu_operations',by('set_override',1)],['rm_menu_operations',by('lookup')]]){
    const x=await barrier(table(t),blocked,c,move(2));assert.equal(x.error?.code,'CONTEXT',c[0]+' '+JSON.stringify(x));assert.deepEqual(await print(),before,c[0]);await db.ok(move(1))}
   const x=await barrier(table('rm_menu_plans'),blocked,by('state'),`update public.staff_profiles set active=false where user_id=${lit(uid(1))}`);assert.equal(x.error?.code,'FORBIDDEN');
  });
  await test('R4 Premier intervalle : l’établissement capturé est lui-même comparé, même si le profil change juste après',async()=>{
   const calls=await everyCall(),before=await print(),KEY=173000001;
   // Instrument de banc : la toute première lecture de l'établissement s'arrête APRÈS avoir lu, le temps d'une réaffectation validée ailleurs.
   const body=await db.json("select to_jsonb(prosrc) from pg_proc where oid='private.rm_menu_actor_v1()'::regprocedure"),head='create or replace function private.rm_menu_actor_v1() returns uuid language ';
   const install=sql=>db.admin(`begin;set local role rm_menu_owner;${sql}commit;`),create=on=>db.admin(`${on?'grant':'revoke'} create on schema private ${on?'to':'from'} rm_menu_owner;`);
   await create(true);
   try{
    await install(`${head}plpgsql volatile security invoker set search_path='' as $f$declare v uuid:=(${body.trim().replace(/;$/,'')});begin if coalesce(current_setting('rm_test.vu',true),'')='' then perform set_config('rm_test.vu','1',true);perform pg_advisory_xact_lock(${KEY});end if;return v;end$f$;`);
    const at=(from,call,during)=>db.ok(from).then(()=>barrier(`select pg_advisory_xact_lock(${KEY});`,waitLock,call,during)),off=`update public.staff_profiles set active=false where user_id=${lit(uid(1))};`,on=`update public.staff_profiles set active=true where user_id=${lit(uid(1))};`;
    for(const c of [calls[0],calls[1],calls[2],calls[4],calls[8],calls[10],calls[11]]){const x=await at(move(2),c,move(1));assert.equal(x.error?.code,'CONTEXT','B capturé, A courant : '+c[0]+' '+JSON.stringify(x));assert.deepEqual(await print(),before,c[0])}
    for(const c of [calls[0],calls[8]]){const x=await at(move(1),c,move(2));assert.equal(x.error?.code,'CONTEXT','A capturé, B courant : '+c[0]+' '+JSON.stringify(x));assert.deepEqual(await print(),before,c[0])}
    const x=await at(move(1)+off,calls[8],on);assert.equal(x.error?.code,'FORBIDDEN','Aucun établissement capturé : '+JSON.stringify(x));assert.deepEqual(await print(),before);
    assert.equal((await at(move(1),calls[0])).error,undefined,'Sans changement, l’instrument ne gêne rien');
   }finally{await install(`${head}sql stable security invoker set search_path='' as $f$${body}$f$;`);await create(false);await db.ok(move(1))}
   assert.equal(await db.ok("select provolatile::text||prosrc from pg_proc where oid='private.rm_menu_actor_v1()'::regprocedure"),('s'+body).trim());
  });
  await test('R4 Limite assumée : réaffectation après le dernier contrôle, avant COMMIT : ni attendue ni bloquée, l’écriture reste chez A',async()=>{
   await go(1);await go(4);const before=await print(),c=await cell(),s=db.session();await s.run(db.call(1,'set_override',override(c,'hidden')).replace(/commit;$/,''));
   assert.equal((await db.sql(`begin;set local lock_timeout='200ms';${move(2)}commit;`)).code,0,'Le menu ne verrouille jamais le profil');await s.run('commit;');await s.close();
   const after=await print();assert.notEqual(after.A,before.A);assert.equal(after.B,before.B,'B intact');await no('CONTEXT',1,'state',{from:DAY,to:DAY});await db.ok(move(1));
  });
  await test('R4 Recherche d’un envoi : lecture seule, personne et établissement, sans fuite',async()=>{
   await go(1);const c=await cell(),done=setDish(c,c.items[0],'out'),lost=override(c,'hidden'),kept=await ok(1,'set_dish',done),find=(user,operation,options)=>ok(user,'lookup',{operation},options),n=await print(),none={status:'none'};
   assert.deepEqual(await find(1,done.operation),{status:'done',action:'set_dish',result:kept});assert.deepEqual(await find(1,lost.operation),none);assert.deepEqual(await find(2,done.operation),none,'Autre personne');
   await db.ok(move(2));assert.deepEqual(await find(1,done.operation,{context:db.screen(1,2)}),none,'Autre établissement');await db.ok(move(1));for(const p of [{},{operation:'x'},{operation:randomUUID(),action:'publish'}])await no('INVALID',1,'lookup',p);
   assert.deepEqual(await print(),n,'Aucune écriture, aucune trace');
   // « none » vaut à l'instant de la recherche : un envoi en retard s'applique une seule fois, son renvoi volontaire aussi.
   const x=await ok(1,'set_override',lost);assert.deepEqual(await ok(1,'set_override',lost),x);assert.equal((await find(1,lost.operation)).status,'done');
   // Un envoi déjà commencé est attendu : la réponse n'est jamais « none » pour une écriture en train de se valider.
   const g=await cell(),op=clear(g),s=db.session();await s.run(db.call(1,'clear_override',op).replace(/commit;$/,''));const waiting=db.staff(1,'lookup',{operation:op.operation});await waitLock();await s.run('commit;');await s.close();assert.equal((await waiting).data?.status,'done');
  });
  await test('T5 Objets piégés dans search_path sans effet',async()=>{
   await go(1);await db.ok("create schema piege;grant usage on schema piege to public;create function piege.now() returns timestamptz language sql as $$select '1999-01-01'::timestamptz$$;create function piege.sha256(bytea) returns bytea language sql as $$select '\\x00'::bytea$$;create table piege.rm_menu_plans(x int);");
   const x=await ok(1,'state',{from:DAY,to:DAY},{pre:'set local search_path=piege,pg_temp,public;create temp table restaurant_hours(x int);'});assert.equal(x.services.length,2);await db.ok('drop function piege.now();drop function piege.sha256(bytea);drop table piege.rm_menu_plans;drop schema piege;');
  });

  await test('T7 Forme stricte : clés, prix, textes, allergènes, tailles, dates',async()=>{
   const base=()=>({operation:randomUUID(),id:null,expectedDraftRev:0,startsOn:DAY,endsOn:DAY,items:[dish('Bavette fictive')]});
   const bad=[];const add=(label,f)=>{const p=base();f(p);bad.push([label,p])};
   add('clé inconnue',p=>{p.extra=1});add('clé absente',p=>{delete p.endsOn});add('plat : clé inconnue',p=>{p.items[0].x=1});add('plat : clé absente',p=>{delete p.items[0].allergens});
   for(const v of ['1200',12.5,-1,100000,true])add('prix '+v,p=>{p.items[0].priceCents=v});
   for(const v of ['','   ','a'.repeat(91),'a\nb','a\u202eb',12,null])add('nom '+JSON.stringify(v),p=>{p.items[0].name=v});
   add('précision longue',p=>{p.items[0].desc='a'.repeat(141)});add('type inconnu',p=>{p.items[0].kind='boisson'});
   for(const v of [['inconnu'],['milk','milk'],'milk',[1],{}])add('allergènes '+JSON.stringify(v),p=>{p.items[0].allergens=v});
   add('41 plats',p=>{p.items=Array.from({length:41},(_,i)=>dish('Plat '+i))});add('94 jours',p=>{p.endsOn='2027-04-11'});add('fin avant début',p=>{p.endsOn='2027-01-07'});
   for(const v of ['2027-02-30','08/01/2027','infinity','today',20270108])add('date '+v,p=>{p.startsOn=v});
   add('opération',p=>{p.operation='x'});add('révision décimale',p=>{p.expectedDraftRev=0.5});add('64 Kio',p=>{p.items[0].desc='';p.id='a'.repeat(70000)});
   const start=await counts();for(const [label,p] of bad){const x=await db.staff(1,'save_draft',p);assert.equal(x.error?.code,'INVALID',label+' : '+JSON.stringify(x))}
   for(const p of [[],null,'x',1])await no('INVALID',1,'save_draft',p);await no('INVALID',1,'drop_all',{});
   assert.deepEqual(await counts(),start);await save(1,{to:'2027-04-10',items:Array.from({length:40},(_,i)=>dish('Plat '+i))});
  });
  await test('T7 null et [] restent distincts de la saisie à la page publique',async()=>{
   const items=[dish('Non renseigné'),dish('Aucun',{allergens:[]}),dish('Déclarés',{allergens:['nuts','milk'],priceCents:0,desc:'Crème'})];
   const want=[null,[],['milk','nuts']];const d=await save(1,{items});assert.deepEqual(d.items.map(i=>i.allergens),want);
   await publish(1,await preview(1,d));const x=(await pub()).services[0];assert.deepEqual(x.items.map(i=>i.allergens),want);assert.deepEqual(x.items.map(i=>i.priceCents),[null,null,0]);
   assert.deepEqual(Object.keys(x.items[0]).sort(),['allergens','desc','kind','name','priceCents','soldOut'],'Ni identifiant, ni auteur, ni établissement');assert.deepEqual(Object.keys(x).sort(),['date','items','service','until']);
   assert.ok(!JSON.stringify(await pub()).includes(d.id));
  });

  await test('D5 Même plat : identifiant et « épuisé » conservés après republication',async()=>{
   const m=await go(1,{items:[dish('Bavette fictive',{allergens:['milk']}),dish('Tarte fictive',{kind:'dessert'})]});let c=await cell();await ok(1,'set_dish',setDish(c,c.items[0],'out'));
   const [steak,pie]=m.items,d=await save(1,{id:m.id,rev:m.draftRev,items:[{...steak,name:'  bavette   Fictive ',priceCents:1900},{...pie,id:null,name:'Riz au lait fictif'}]});
   assert.equal(d.items[0].id,steak.id,'Prix, casse et espaces : même plat');assert.notEqual(d.items[1].id,pie.id);await publish(1,await preview(1,d));assert.match((await shown())[1],/\(épuisé\), Riz au lait/);
  });
  await test('D5 Plat remplacé : jamais l’identifiant, l’épuisé ni les allergènes de l’ancien',async()=>{
   const m=await go(1,{items:[dish('Bavette fictive',{allergens:['milk']})]});let c=await cell();await ok(1,'set_dish',setDish(c,c.items[0],'out'));const old=m.items[0];
   for(const change of [{name:'Lotte fictive'},{desc:'Sauce aux noix'},{kind:'starter'}])await no('DISH_CHANGED',1,'save_draft',{operation:randomUUID(),id:m.id,expectedDraftRev:m.draftRev,startsOn:DAY,endsOn:DAY,items:[{...old,...change}]});
   await no('INVALID',1,'save_draft',{operation:randomUUID(),id:m.id,expectedDraftRev:m.draftRev,startsOn:DAY,endsOn:DAY,items:[old,old]});
   const d=await save(1,{id:m.id,rev:m.draftRev,items:[dish('Lotte fictive')]}),p=await preview(1,d);assert.deepEqual(p.services.find(s=>s.service==='dinner').dishStatesLost,[{id:old.id,state:'out'}],'L’aperçu annonce l’épuisé perdu');
   await publish(1,p);const x=(await pub()).services[1].items[0];assert.deepEqual([x.name,x.soldOut,x.allergens],['Lotte fictive',false,null]);
  });
  await test('D5 ABA A→B→A : une ancienne requête reste refusée',async()=>{
   const a=await go(1,{items:[dish('Plat A')]});const old=await cell(),request=setDish(old,old.items[0],'out');
   const b=await save(1,{id:a.id,rev:a.draftRev,items:[dish('Plat B')]});const pb=await publish(1,await preview(1,b));
   const back=await save(1,{id:a.id,rev:pb.draftRev,items:[a.items[0]]});await publish(1,await preview(1,back));
   const now=await cell();assert.equal(now.items[0].id,old.items[0].id,'Même contenu, même plat');assert.ok(now.contentRev>old.contentRev+1,'La révision avance toujours');
   await no('STALE',1,'set_dish',request);assert.equal((await cell()).items[0].state,'available');
  });
  await test('D5 ABA exception ajoutée puis retirée ; masqué puis revenu',async()=>{
   await go(1);const old=await cell(),request=setDish(old,old.items[0],'out');
   await ok(1,'set_override',override(old,'hidden'));await ok(1,'clear_override',clear(await cell()));const now=await cell();assert.deepEqual(now.items.map(i=>i.id),old.items.map(i=>i.id));assert.equal(now.contentRev,old.contentRev+2);
   await no('STALE',1,'set_dish',request);await no('STALE',1,'set_override',override(old,'hidden'));await no('STALE',2,'clear_override',clear(old));
  });
  await test('D5 ABA retrait puis remise du même contenu',async()=>{
   const m=await go(1);const old=await cell(),request=setDish(old,old.items[0],'out');await withdraw(1,m);assert.equal((await cell()).source,null);
   const s=await plan(1,m.id);assert.equal(s.status,'withdrawn');const d=await save(1,{id:m.id,rev:s.draftRev,items:m.items});await publish(1,await preview(1,d));
   const now=await cell();assert.equal(now.items[0].id,old.items[0].id);assert.ok(now.contentRev>old.contentRev);await no('STALE',1,'set_dish',request);
  });
  await test('D5 Service terminé puis prolongé : une republication faite entre-temps périme aussi l’ancienne requête',async()=>{
   for(const end of ['publish','withdraw']){
    await reset();const m=await go(1);const old=await cell('lunch'),request=setDish(old,old.items[0],'out');
    await db.clock('2027-01-08T16:00:00Z');if(end==='withdraw'){const x=await withdraw(1,m);const d=await save(1,{id:m.id,rev:x.draftRev,items:m.items});await publish(1,await preview(1,d))}
    else{const d=await save(1,{id:m.id,rev:m.draftRev,items:[...m.items,dish('Ajout')]});await publish(1,await preview(1,d))}
    await hours(w=>{w.friday.lunch.end='16:30'});await no('STALE',1,'set_dish',request);
   }
  });
  await test('D5 ABA plat épuisé puis remis : dishRev monotone',async()=>{
   await go(1);const c0=await cell(),late=setDish(c0,c0.items[0],'gone');await ok(1,'set_dish',setDish(c0,c0.items[0],'out'));let c=await cell();await ok(1,'set_dish',setDish(c,c.items[0],'available'));
   c=await cell();assert.equal(c.items[0].state,'available');assert.equal(c.items[0].dishRev,2);assert.equal(c.contentRev,c0.contentRev);const e=await no('STALE',2,'set_dish',late);assert.deepEqual(JSON.parse(e.detail),{contentRev:c.contentRev,dishRev:2});
  });
  await test('D5 Révisions protégées en base : ni recul, ni effacement, même par le propriétaire',async()=>{
   await go(1);const c=await cell();await ok(1,'set_dish',setDish(c,c.items[0],'out'));
   for(const q of ['update private.rm_menu_generations set gen=gen-1','update private.rm_menu_generations set gen=gen','delete from private.rm_menu_generations','truncate private.rm_menu_generations','update private.rm_menu_dish_states set dish_rev=dish_rev-1',"update private.rm_menu_dish_states set state='available'",'delete from private.rm_menu_dish_states','update private.rm_menu_plans set published_rev=published_rev-1','update private.rm_menu_plans set draft_rev=0','delete from private.rm_menu_plans',"update private.rm_menu_audit set action='x'",'delete from private.rm_menu_audit','truncate private.rm_menu_audit','update private.rm_menu_dishes set kind=kind','delete from private.rm_menu_dishes'])
    assert.match((await db.sql(q,'supabase_admin')).stderr,/RM_MENU_(MONOTONE|APPEND_ONLY)/,q);
   const x=await db.sql(`insert into private.rm_menu_slots select ${lit(rid(2))},service_date,service,plan_id from private.rm_menu_slots`,'supabase_admin');assert.match(x.stderr,/23503/,'Clé composite : aucun lien vers le menu d’un autre établissement');
   assert.match((await db.sql(`insert into private.rm_menu_dish_states select ${lit(rid(2))},service_date,service,dish_id,'out',1 from private.rm_menu_dish_states`,'supabase_admin')).stderr,/23503/);
  });
  await test('Autre plat ou autre date : pas de refus inutile',async()=>{
   await go(1,{to:'2027-01-09',items:[dish('Plat 1'),dish('Plat 2')]});const c=await cell();const [r1,r2]=await Promise.all([db.staff(1,'set_dish',setDish(c,c.items[0],'out')),db.staff(2,'set_dish',setDish(c,c.items[1],'out'))]);assert.ok(r1.data&&r2.data,JSON.stringify([r1,r2]));
   const other=await cell('dinner',1,'2027-01-09');await ok(1,'set_override',override(await cell('lunch'),'hidden'));await ok(2,'set_dish',setDish(other,other.items[0],'out'));
  });
  await test('Service terminé, plat absent, exception d’une journée entière',async()=>{
   await go(1);let c=await cell('lunch');await db.clock('2027-01-08T16:00:00Z');await no('ENDED',1,'set_dish',setDish(c,c.items[0],'out'));await no('ENDED',1,'set_override',override(c,'hidden'));
   await db.clock(NOON);await no('NOT_FOUND',1,'set_dish',setDish(c,{id:randomUUID(),dishRev:0},'out'));await no('NOT_FOUND',1,'clear_override',clear(c));
   const s=(await state()).services;await ok(1,'set_override',{operation:randomUUID(),date:DAY,targets:s.map(x=>({service:x.service,contentRev:x.contentRev})),mode:'menu',items:[dish('Menu de fête fictif',{kind:'formula'})]});assert.deepEqual((await shown()).map(x=>x.split(' : ')[1]),['Menu de fête fictif','Menu de fête fictif']);
   const n=(await state()).services;await no('STALE',1,'set_override',{operation:randomUUID(),date:DAY,targets:[{service:'lunch',contentRev:n[0].contentRev},{service:'dinner',contentRev:0}],mode:'hidden',items:null});assert.equal((await shown()).length,2,'Tout ou rien');
  });

  const E8=()=>hours(w=>{w.friday.dinner.end='23:45'}); // borne du vendredi portée à 01:15
  await test('R2 Symptôme exact : plan A 08→09, réduit au 09 avec les plats B à 23:05, vendredi prolongé',async()=>{
   const a=await go(1,{to:'2027-01-09',items:[dish('Plat A')]});await db.clock('2027-01-08T22:05:00Z');await publish(1,await preview(1,await save(1,{id:a.id,rev:a.draftRev,from:'2027-01-09',items:[dish('Plat B')]})));
   await E8();await db.clock('2027-01-08T22:10:00Z');assert.deepEqual(await shown(),[],'Aucun plat le vendredi 08');
  });
  await test('R2 Période réduite après la fin du service, puis horaire prolongé : rien hors plage',async()=>{
   const a=await go(1,{to:'2027-01-09',items:[dish('Plat A')]}),old=await cell(),request=setDish(old,old.items[0],'out');await go(4,{to:'2027-01-09',items:[dish('Plat de B')]});
   await db.clock('2027-01-08T22:05:00Z');const d=await save(1,{id:a.id,rev:a.draftRev,from:'2027-01-09',items:[dish('Plat B')]}),p=await preview(1,d);
   assert.deepEqual(p.services.map(s=>[s.date.slice(8)+s.service,s.change,s.ended]),[['08lunch','lost',true],['08dinner','lost',true],['09lunch','take',false],['09dinner','take',false]],'Les services terminés sont annoncés');
   await publish(1,p);await E8();await db.clock('2027-01-08T22:10:00Z');assert.deepEqual(await shown(),[],'Vendredi est hors de la nouvelle période');
   const now=await cell();assert.equal(now.source,null);assert.equal(now.planId,null);assert.ok(now.contentRev>old.contentRev);await no('STALE',1,'set_dish',request);
   await db.clock('2027-01-09T00:14:59Z');assert.deepEqual(await shown(),[],'Vendredi encore ouvert, sans contenu');await db.clock('2027-01-09T00:15:00Z');assert.deepEqual(await shown(),['2027-01-09 lunch : Plat B','2027-01-09 dinner : Plat B']);
   assert.equal(await db.ok(`select count(*) from private.rm_menu_slots where restaurant_id=${lit(rid(2))}`,'supabase_admin'),'4','Établissement B intact');
  });
  await test('R2 Retrait total après la fin : exceptions terminées retirées, rien ne revient',async()=>{
   for(const keep of [false,true]){await reset();const m=await go(1,{to:'2027-01-09'});await go(4,{to:'2027-01-09',items:[dish('Plat de B')]});await ok(1,'set_override',override(await cell(),'menu',[dish('Exception')]));await ok(4,'set_override',override(await cell('dinner',4),'menu',[dish('Exception de B')]));const old=await cell();
    await db.clock('2027-01-08T22:05:00Z');await withdraw(1,m,keep);await E8();await db.clock('2027-01-08T22:10:00Z');assert.deepEqual(await shown(),keep?['2027-01-08 dinner : Exception']:[],'Exceptions gardées : '+keep);assert.ok((await cell()).contentRev>old.contentRev);
    assert.equal(await db.ok(`select (select count(*) from private.rm_menu_slots where restaurant_id=${lit(rid(1))})||' '||(select count(*) from private.rm_menu_slots where restaurant_id=${lit(rid(2))})||' '||(select count(*) from private.rm_menu_overrides where restaurant_id=${lit(rid(2))})`,'supabase_admin'),'0 4 1');}
  });
  await test('R2 Suggestion retirée puis réouverture : aucun conflit fantôme',async()=>{
   const m=await go(1,{to:'2027-01-09'});await db.clock('2027-01-08T22:05:00Z');await withdraw(1,m);await E8();await db.clock('2027-01-08T22:10:00Z');
   const d=await save(1,{items:[dish('Nouveau')]}),p=await preview(1,d,'keep');assert.deepEqual(p.services.map(s=>[s.service,s.change,s.ended]),[['lunch','take',true],['dinner','take',false]]);await publish(1,p);assert.deepEqual(await shown(),['2027-01-08 dinner : Nouveau']);
  });
  await test('R2 Référence périmée injectée en base : ni affichée, ni gagnante, ni en conflit',async()=>{
   const m=await go(1,{from:'2027-01-09'}),x=await go(1,{from:'2027-01-10'});await withdraw(1,x);
   for(const id of [m.id,x.id]){await db.admin(`insert into private.rm_menu_slots values(${lit(rid(1))},'${DAY}','lunch',${lit(id)}),(${lit(rid(1))},'${DAY}','dinner',${lit(id)}) on conflict (restaurant_id,service_date,service) do update set plan_id=excluded.plan_id`);
    assert.deepEqual(await shown(),[]);assert.equal((await cell()).planId,null);const p=await preview(1,await save(1),'keep');assert.ok(p.services.every(s=>s.change==='take'));}
  });
  await test('R2 ABA période réduite puis rétablie : anciennes requêtes et anciens aperçus refusés',async()=>{
   const m=await go(1,{to:'2027-01-09'}),old=await cell(),request=setDish(old,old.items[0],'out');const w=await ok(2,'preview',{action:'withdraw',id:m.id,publishedRev:m.publishedRev,keepOverrides:true});
   await db.clock('2027-01-08T22:05:00Z');let d=await save(1,{id:m.id,rev:m.draftRev,from:'2027-01-09',items:m.items});await publish(1,await preview(1,d));d=await save(1,{id:m.id,rev:d.draftRev,from:DAY,to:'2027-01-09',items:m.items});await publish(1,await preview(1,d));
   await E8();await db.clock('2027-01-08T22:10:00Z');const now=await cell();assert.equal(now.items[0].id,old.items[0].id);assert.ok(now.contentRev>=old.contentRev+2);await no('STALE',1,'set_dish',request);await no('PREVIEW',2,'withdraw',{operation:randomUUID(),token:w.token});await ok(1,'set_dish',setDish(now,now.items[0],'out'));
  });
  await test('R2 Gestion : suggestion gagnante toujours identifiée, au-delà de 50, historique paginé',async()=>{
   const first=await go(1,{to:'2027-01-10',items:[dish('La plus ancienne')]});await go(4,{items:[dish('Plat de B')]});
   await db.admin(`insert into private.rm_menu_plans(restaurant_id,starts_on,ends_on,draft,draft_rev,created_at,updated_at) select ${lit(rid(1))},'2027-03-01','2027-03-01','[]',1,'2027-01-08T10:00:01Z'::timestamptz+(g/3)*interval '1 second','2027-01-08T11:00:00Z' from generate_series(1,120) g`);
   const s=await state();assert.deepEqual(s.plans.map(p=>[p.id,p.services]),[[first.id,2]]);assert.ok(s.services.every(x=>x.planId===first.id&&x.publishedRev===1));
   await ok(1,'set_override',override(await cell(),'hidden'));assert.equal((await cell()).planId,first.id,'La suggestion couverte par une exception reste identifiée');
   const seen=[];let after=null,pages=0;do{const p=await plans(1,after);assert.ok(p.plans.length<=50);seen.push(...p.plans.map(x=>x.id));after=p.next;pages++}while(after);assert.equal(pages,3);assert.equal(seen.length,121);assert.equal(new Set(seen).size,121);assert.equal(seen.at(-1),first.id);
   const full=await plan(1,first.id);assert.equal(full.published[0].name,'La plus ancienne');assert.deepEqual(full.draft,full.published);assert.equal(full.publishedTo,'2027-01-10');
   const again=await save(1,{from:'2027-02-01',items:full.published});assert.equal(again.items[0].id,full.published[0].id,'Réutilisation : même plat');
   await no('NOT_FOUND',4,'plan',{id:first.id});await no('NOT_FOUND',4,'plans',{after:first.id});await no('FORBIDDEN',3,'plans',{after:null});await no('INVALID',1,'plans',{after:null,limit:999});
   const pubKeys=JSON.stringify(await pub());assert.ok(!/planId|publishedRev|contentRev/.test(pubKeys)&&!pubKeys.includes(first.id),'Jamais côté public');
  });
  await test('R2 Période entièrement fermée : brouillon conservé, publication refusée, puis possible à la réouverture',async()=>{
   const shut=()=>hours(w=>{w.friday.lunch.enabled=w.friday.dinner.enabled=false});await shut();const d=await save(1),ask={action:'publish',id:d.id,draftRev:d.draftRev,conflicts:'keep'};await no('CLOSED',1,'preview',ask);assert.deepEqual((await plan(1,d.id)).draft,d.items);assert.deepEqual(await shown(),[]);
   await hours();await publish(1,await preview(1,d));assert.equal((await shown()).length,2);
   const none=await save(1,{items:[]});await no('EMPTY',1,'preview',{...ask,id:none.id});const kept=await save(1);await no('KEPT',1,'preview',{...ask,id:kept.id});
   await db.clock('2027-01-08T22:05:00Z');await no('ENDED',1,'preview',{...ask,id:kept.id,conflicts:'replace'});await db.clock('2027-01-20T10:00:00Z');await no('ENDED',1,'preview',{...ask,id:kept.id,conflicts:'replace'});
  });
  await test('R2 États épuisés conservés ou perdus : toujours annoncés dans l’aperçu',async()=>{
   const m=await go(1,{items:[dish('Reste'),dish('Part')]});let c=await cell();await ok(1,'set_dish',setDish(c,c.items[0],'out'));c=await cell();await ok(1,'set_dish',setDish(c,c.items[1],'gone'));
   const p=await preview(1,await save(1,{id:m.id,rev:m.draftRev,items:[m.items[0],dish('Neuf')]})),x=p.services.find(s=>s.service==='dinner');assert.deepEqual(x.dishStatesKept,[{id:m.items[0].id,state:'out'}]);assert.deepEqual(x.dishStatesLost,[{id:m.items[1].id,state:'gone'}]);
  });

  await test('T9 Aperçu : conflit gardé ou remplacé, exceptions annoncées et conservées',async()=>{
   await go(1,{from:'2027-01-09',items:[dish('Déjà prévu')]});await ok(1,'set_override',override(await cell('dinner',1,'2027-01-09'),'menu',[dish('Exception')]));
   const d=await save(1,{to:'2027-01-10',items:[dish('Nouveau')]});let p=await preview(1,d,'keep');const by=(x,k)=>x.services.filter(s=>s.change===k).map(s=>s.date.slice(8)+s.service);
   assert.deepEqual(by(p,'kept'),['09lunch','09dinner']);assert.deepEqual(by(p,'take'),['08lunch','08dinner','10lunch','10dinner']);assert.equal(p.services.find(s=>s.date==='2027-01-09'&&s.service==='dinner').override,'menu');
   p=await preview(1,d,'replace');assert.equal(by(p,'take').length,6);await publish(1,p);await db.clock('2027-01-09T10:00:00Z');assert.deepEqual((await shown()).map(x=>x.split(' : ')[1]),['Nouveau','Exception']);
  });
  await test('T9 Réduire la période : services perdus annoncés, puis libérés',async()=>{
   const m=await go(1,{to:'2027-01-10'});const d=await save(1,{id:m.id,rev:m.draftRev,to:DAY,items:m.items});assert.equal((await cell('dinner',1,'2027-01-10')).source,'plan','Le brouillon ne change pas la version en ligne');
   const p=await preview(1,d);assert.equal(p.services.filter(s=>s.change==='lost').length,4);await publish(1,p);assert.equal((await cell('dinner',1,'2027-01-10')).source,null);
  });
  await test('T9 Rejeu : même résultat ; contenu changé, autre compte, jeton déjà utilisé ou expiré : refus',async()=>{
   const operation=randomUUID(),d=await save(1,{operation});assert.deepEqual(await save(1,{operation}),d);await no('IDEMPOTENCY',1,'save_draft',{operation,id:null,expectedDraftRev:0,startsOn:DAY,endsOn:DAY,items:[dish('Autre')]});await no('IDEMPOTENCY',1,'publish',{operation,token:'a'.repeat(64)});
   assert.equal((await counts()).rm_menu_plans,1);const other=await save(2,{operation});assert.notEqual(other.id,d.id,'Un collègue ne lit pas le résultat d’un autre');
   const p=await preview(1,d),o=randomUUID(),done=await publish(1,p,o),n=await counts();assert.deepEqual(await publish(1,p,o),done);assert.deepEqual(await counts(),n,'Le rejeu n’écrit rien');await no('PREVIEW',1,'publish',{operation:randomUUID(),token:p.token});
   const e=await save(1,{id:d.id,rev:d.draftRev}),q=await preview(1,e);await db.clock('2027-01-08T10:10:01Z');await no('PREVIEW',1,'publish',{operation:randomUUID(),token:q.token});await no('PREVIEW',1,'publish',{operation:randomUUID(),token:'f'.repeat(64)});
   assert.equal(await db.ok(`select count(*) from private.rm_menu_previews where encode(token_hash,'hex')=${lit(p.token)}`,'supabase_admin'),'0','Le jeton n’est jamais stocké en clair');
  });
  await test('T9 Situation changée après l’aperçu : STALE et rien d’écrit',async()=>{
   const changes={horaires:()=>hours(w=>{w.friday.dinner.enabled=false}),'clôture':()=>close(DAY),exception:async()=>ok(2,'set_override',override(await cell(),'hidden')),brouillon:null,
    'exception ajoutée puis retirée':async()=>{await ok(2,'set_override',override(await cell(),'hidden'));await ok(2,'clear_override',clear(await cell()))}};
   for(const [name,change] of Object.entries(changes)){await reset();const d=await save(1),p=await preview(1,d);if(change)await change();else await save(2,{id:d.id,rev:d.draftRev,items:[dish('Changé')]});
    const n=await counts();await no('STALE',1,'publish',{operation:randomUUID(),token:p.token});assert.deepEqual(await counts(),n,name)}
   await reset();const m=await go(1),d=await save(1,{id:m.id,rev:m.draftRev,items:m.items}),p=await preview(1,d);const c=await cell();await ok(2,'set_dish',setDish(c,c.items[0],'out'));await no('STALE',1,'publish',{operation:randomUUID(),token:p.token});
   await no('STALE',2,'save_draft',{operation:randomUUID(),id:m.id,expectedDraftRev:m.draftRev,startsOn:DAY,endsOn:DAY,items:m.items});
   await reset();await close(DAY);await no('CLOSED',1,'preview',{action:'publish',...(x=>({id:x.id,draftRev:x.draftRev}))(await save(1)),conflicts:'keep'});
   const empty=await save(1,{from:'2027-01-09',items:[]});await no('EMPTY',1,'preview',{action:'publish',id:empty.id,draftRev:empty.draftRev,conflicts:'keep'});
  });
  // Attente observée dans pg_locks, sans temporisation arbitraire.
  const race=async(...calls)=>{const gate=db.session(),s=calls.map(()=>db.session());await gate.run(`begin;select pg_advisory_xact_lock(hashtextextended('rm-menu-v1:${rid(1)}',0));`);const p=[];for(const [i,c] of calls.entries()){p.push(s[i].run(c));await waitLock(i+1)}await gate.run('commit;');const out=(await Promise.all(p)).map(x=>db.parse(x));await Promise.all([gate,...s].map(x=>x.close()));return out};
  await test('T8 Deux publications simultanées du même aperçu et de deux aperçus : une seule passe',async()=>{
   const d=await save(1),p=await preview(1,d),q=await preview(2,d);
   let [x,y]=await race(db.call(1,'publish',{operation:randomUUID(),token:p.token}),db.call(1,'publish',{operation:randomUUID(),token:p.token}));assert.ok(x.data);assert.equal(y.error.code,'PREVIEW');
   await no('STALE',2,'publish',{operation:randomUUID(),token:q.token});assert.equal((await state()).plans[0].publishedRev,1);
   await reset();const e=await save(1),p1=await preview(1,e),p2=await preview(2,e);[x,y]=await race(db.call(1,'publish',{operation:randomUUID(),token:p1.token}),db.call(2,'publish',{operation:randomUUID(),token:p2.token}));assert.ok(x.data);assert.equal(y.error.code,'STALE');
  });
  await test('T8 « Épuisé » contre republication, même plat à deux, même opération à deux',async()=>{
   const m=await go(1);let c=await cell();const d=await save(1,{id:m.id,rev:m.draftRev,items:[...m.items,dish('Ajout')]}),p=await preview(1,d);
   let [x,y]=await race(db.call(1,'publish',{operation:randomUUID(),token:p.token}),db.call(2,'set_dish',setDish(c,c.items[0],'out')));assert.ok(x.data);assert.equal(y.error.code,'STALE');
   c=await cell();[x,y]=await race(db.call(1,'set_dish',setDish(c,c.items[0],'out')),db.call(2,'set_dish',setDish(c,c.items[0],'gone')));assert.ok(x.data);assert.equal(y.error.code,'STALE');assert.equal((await cell()).items[0].state,'out');
   c=await cell();const same=db.call(1,'set_dish',setDish(c,c.items[0],'available'));[x,y]=await race(same,same);assert.deepEqual(x.data,y.data);assert.equal((await cell()).items[0].dishRev,2,'Une seule écriture');
   c=await cell();[x,y]=await race(db.call(1,'set_dish',setDish(c,c.items[0],'out')),db.call(2,'set_dish',setDish(c,c.items[1],'out')));assert.ok(x.data&&y.data,'Deux plats différents réussissent')
  });
  await test('T8 Verrou occupé trop longtemps : BUSY, rien d’écrit ; autre établissement libre',async()=>{
   const s=db.session();await s.run(`begin;select pg_advisory_xact_lock(hashtextextended('rm-menu-v1:${rid(1)}',0));`);const [a,b]=await Promise.all([db.staff(1,'save_draft',{operation:randomUUID(),id:null,expectedDraftRev:0,startsOn:DAY,endsOn:DAY,items:[dish('X')]}),save(4)]);
   assert.equal(a.error.code,'BUSY');assert.ok(b.id);await s.run('commit;');await s.close();assert.equal((await counts()).rm_menu_plans,1);
   const x=await db.sql(db.call(1,'save_draft',{operation:randomUUID(),id:null,expectedDraftRev:0,startsOn:DAY,endsOn:DAY,items:[dish('X')]}).replace('begin;','begin isolation level repeatable read;'));assert.match(x.stderr,/ISOLATION/);
  });
  await test('T10 Réservation tenue : le menu se lit et s’écrit sans attendre ; aucun signal de réservation',async()=>{
   const s=db.session();await s.run(`begin;select pg_advisory_xact_lock(hashtextextended('restaurant-mutation-v1:${rid(1)}',0));update public.reservations set party_size=party_size;`);
   const data=()=>db.ok('select md5(coalesce(jsonb_agg(to_jsonb(r) order by id)::text,\'\')) from public.reservations r'),rev=()=>db.ok(`begin;set local role authenticated;select set_config('request.jwt.claim.sub',${lit(uid(1))},true);select public.service_sync_state_v1()->>'revision';commit;`);
   const a=await data(),v=await rev(),at=Date.now();await go(1);assert.equal((await shown()).length,2);const ms=Date.now()-at;await s.run('rollback;');await s.close();assert.ok(ms<10000,'sans attente : '+ms+' ms');assert.equal(await data(),a);assert.equal(await rev(),v,'Le bus de réservation n’est pas touché');
  });
  await test('Audit : une ligne par écriture, sans contenu de plat ni donnée client',async()=>{
   const m=await go(1,{items:[dish('Plat confidentiel')]});let c=await cell();await ok(1,'set_dish',setDish(c,c.items[0],'out'));await ok(1,'set_override',override(await cell(),'hidden'));await ok(1,'clear_override',clear(await cell()));await withdraw(1,m);
   const rows=await db.json('select jsonb_agg(to_jsonb(a) order by id) from private.rm_menu_audit a','supabase_admin');assert.deepEqual(rows.map(x=>x.action),['save_draft','publish','set_dish','set_override','clear_override','withdraw']);assert.ok(rows.every(x=>x.restaurant_id===rid(1)&&x.actor_id===uid(1)&&x.operation));assert.ok(!JSON.stringify(rows).includes('confidentiel'));
  });
  await test('Limite dédiée : seuil, fenêtre, IPv6 /64, IPv4 mappée, aucune adresse stockée, purge bornée',async()=>{
   const hit=(ip,n=2)=>db.json(`select public.rm_menu_rate_v1(${lit(ip)},${n})`,'rm_menu_runtime');
   assert.deepEqual([await hit('192.0.2.7'),await hit('192.0.2.7')].map(x=>x.allowed),[true,true]);const x=await hit('192.0.2.7');assert.deepEqual([x.allowed,x.retryAfter],[false,60]);assert.equal((await hit('192.0.2.8')).allowed,true);
   await hit('2001:db8:1:2::1');await hit('2001:db8:1:2:ffff::9');assert.equal((await hit('2001:db8:1:2::3')).allowed,false,'Même /64');assert.equal((await hit('2001:db8:1:3::1')).allowed,true);
   await hit('::ffff:198.51.100.1');await hit('198.51.100.1');assert.equal((await hit('::ffff:198.51.100.1')).allowed,false,'IPv4 mappée = même client');assert.equal((await hit('::ffff:198.51.100.2')).allowed,true);
   await db.clock('2027-01-08T10:01:00Z');assert.equal((await hit('192.0.2.7')).allowed,true,'Fenêtre suivante');
   const dump=await db.ok('select string_agg(r::text,chr(10)) from private.rm_menu_rate r','supabase_admin');assert.ok(!/192\.0|2001|198\.51/.test(dump));
   for(const bad of ['','x','192.0.2.1/24',null])assert.match((await db.sql(`select public.rm_menu_rate_v1(${lit(bad)},2)`,'rm_menu_runtime')).stderr,/INVALID/);assert.match((await db.sql("select public.rm_menu_rate_v1('192.0.2.1',0)",'rm_menu_runtime')).stderr,/INVALID/);
   await db.admin("insert into private.rm_menu_rate(fingerprint,window_start,hits) select sha256(convert_to(g::text,'UTF8')),'2027-01-08T09:00:00Z',1 from generate_series(1,12) g");const old=()=>db.ok("select count(*) from private.rm_menu_rate where window_start<'2027-01-08T09:30:00Z'",'supabase_admin');await hit('203.0.113.1');assert.equal(await old(),'7','Cinq lignes au plus par appel');
   await db.clock('2027-01-10T10:00:00Z');await hit('192.0.2.7');assert.equal(await db.ok('select count(*) from private.rm_menu_rate_salt','supabase_admin'),'1','Ancien sel effacé');
  });
  await test('Opérations et aperçus périmés purgés sans rouvrir une ancienne requête',async()=>{
   await go(1);const c=await cell(),request=setDish(c,c.items[0],'out');await ok(1,'set_dish',request);await db.clock('2027-02-10T10:00:00Z');await save(1,{from:'2027-02-10'});const n=await counts();assert.equal(n.rm_menu_operations,1);assert.equal(n.rm_menu_previews,0);await db.clock(NOON);await no('STALE',1,'set_dish',request);
  });

  await test('H0 Contrôle en lecture seule : liste exacte des accès, sans prétendre à l’exclusivité',async()=>{
   const x=await db.sql(proposal('H0-CHECK'));assert.equal(x.code,0,x.stderr);const lines=x.stdout.trim().split('\n').filter(l=>!/^\{|^$/.test(l));
   assert.equal(lines.filter(l=>l.startsWith('appartenance|')).length,5);assert.deepEqual(lines.filter(l=>l.startsWith('devient authenticated|')).map(l=>l.split('|')[1]),['authenticator','postgres','supabase_admin']);
   assert.deepEqual(lines.filter(l=>l.startsWith('connexion directe')),['connexion directe authenticated|f']);assert.deepEqual(lines.filter(l=>l.startsWith('peut se redonner')).map(l=>l.split('|')[1]),['postgres','supabase_admin']);
   assert.match((await db.sql('select 1','authenticated')).stderr,/not permitted to log in/);
  });
  await test('Purge d’un établissement supprimé : identifiant interdit pour toujours, voisin intact',async()=>{
   const C=lit(rid(9)),make=()=>db.admin(`insert into public.restaurants(id,name) values(${C},'Restaurant fictif C');insert into public.staff_profiles(user_id,role,display_name,restaurant_id,active) values(${lit(uid(6))},'fb_admin','Fictif C',${C},true);update public.restaurant_hours set lunch_enabled=true,dinner_enabled=true,weekly_schedule=${lit(JSON.stringify(week()))}::jsonb,duration=90 where restaurant_id=${C};insert into private.rm015_settings(restaurant_id,slug,enabled,max_party,privacy_notice,privacy_contact,cancellation_notice) values(${C},'resto-fictif-c',true,12,'Exercice isolé : données intégralement fictives.','fictif@example.test','Annulation fictive, sans aucun envoi.');`);
   const hoursRow=await db.ok(`begin;insert into public.restaurants(id,name) values(${C},'x');select count(*) from public.restaurant_hours where restaurant_id=${C};rollback;`,'supabase_admin');if(hoursRow==='0')await db.admin(`insert into public.restaurants(id,name) values(${C},'x');delete from public.restaurants where id=${C}`);
   const build=async()=>{await make();if(await db.ok(`select count(*) from public.restaurant_hours where restaurant_id=${C}`,'supabase_admin')==='0')await db.admin(`insert into public.restaurant_hours(restaurant_id,id,lunch_enabled,dinner_enabled,weekly_schedule,duration) values(${C},1,true,true,${lit(JSON.stringify(week()))}::jsonb,90)`)},drop=()=>db.admin(`set session_replication_role=replica;delete from public.restaurant_service_changes where restaurant_id=${C};delete from private.rm015_settings where restaurant_id=${C};delete from public.staff_profiles where restaurant_id=${C};delete from public.restaurant_hours where restaurant_id=${C};delete from public.restaurants where id=${C}`);
   await build();await go(6,{items:[dish('Plat de C')]});await go(1);const c=await cell('dinner',6);await ok(6,'set_dish',setDish(c,c.items[0],'out'));assert.equal((await shown('resto-fictif-c')).length,1);const resa=await db.ok("select md5(jsonb_agg(to_jsonb(r) order by id)::text) from public.reservations r"),mine=()=>db.ok(`select md5(string_agg(x::text,'|' order by x::text)) from (select to_jsonb(p) x from private.rm_menu_plans p where restaurant_id=${lit(rid(1))} union all select to_jsonb(a) from private.rm_menu_audit a where restaurant_id=${lit(rid(1))}) q`,'supabase_admin'),before=await mine();
   const purge=(id,h)=>db.script('PURGE',{restaurant:id,expected_sha256:h});let e=await exported(),x=await purge(rid(9),e.sha256);assert.match(x.stderr,/encore présent/);await drop();e=await exported();x=await purge(rid(9),'0'.repeat(64));assert.match(x.stderr,/EXPORT_REQUIRED/);assert.equal((await exported()).text,e.text);
   x=await purge(rid(9),e.sha256);assert.equal(x.code,0,x.stderr);assert.ok(!(await exported()).text.replace(/"rm_menu_retired": \[[^\]]*\]/,'').includes(rid(9)));assert.equal(await mine(),before);assert.equal(await db.ok("select md5(jsonb_agg(to_jsonb(r) order by id)::text) from public.reservations r"),resa);
   assert.equal(await db.ok("select count(*) from pg_trigger where tgname like 'rm\\_menu\\_guard%' and tgenabled<>'O'",'supabase_admin'),'0','Protections réarmées');assert.match((await db.sql('delete from private.rm_menu_audit','supabase_admin')).stderr,/APPEND_ONLY/);
   await build();await no('FORBIDDEN',6,'state',{from:DAY,to:DAY});assert.deepEqual((await pub('resto-fictif-c')).services,[]);
   await db.admin(`insert into private.rm_menu_plans(restaurant_id,id,starts_on,ends_on,draft,draft_rev,published,published_from,published_to,published_rev,status,created_at,updated_at) select ${C},id,starts_on,ends_on,draft,draft_rev,published,published_from,published_to,published_rev,status,created_at,updated_at from private.rm_menu_plans where restaurant_id=${lit(rid(1))} limit 1;insert into private.rm_menu_slots select ${C},service_date,service,plan_id from private.rm_menu_slots where restaurant_id=${lit(rid(1))}`);
   assert.deepEqual((await pub('resto-fictif-c')).services,[],'Même avec des lignes, un identifiant interdit ne montre rien');assert.match((await db.sql('delete from private.rm_menu_retired','supabase_admin')).stderr,/APPEND_ONLY/);await drop();
  });
  await test('Conservation : ancien historique effacé, menus réutilisables gardés, garde-fou de 90 jours',async()=>{
   const m=await go(1,{items:[dish('Gardé')]});await ok(1,'set_override',override(await cell(),'menu',[dish('Oublié')]));let c=await cell('lunch');await ok(1,'set_dish',setDish(c,c.items[0],'out'));const request=setDish(await cell('lunch'),{...c.items[0],dishRev:1},'gone');await db.clock('2027-06-01T10:00:00Z');await go(1,{from:'2027-06-01',items:[dish('Récent')]});
   const run=(d,h)=>db.script('RETENTION',{before:d,expected_sha256:h});let e=await exported(),x=await run('2027-03-04',e.sha256);assert.match(x.stderr,/moins de 90 jours/);x=await run('2027-03-03','0'.repeat(64));assert.match(x.stderr,/EXPORT_REQUIRED/);x=await run('2027-03-03',e.sha256);assert.equal(x.code,0,x.stderr);
   assert.deepEqual(JSON.parse(x.stdout.trim()),{rm_menu_slots:2,rm_menu_overrides:1,rm_menu_dish_states:1,rm_menu_generations:2,rm_menu_audit:4,rm_menu_dishes:1});const full=await plan(1,m.id);assert.equal(full.published[0].name,'Gardé');await save(1,{from:'2027-06-02',items:full.published});assert.equal((await shown()).length,2);await no('ENDED',1,'set_dish',request);
  });
  await test('Fin T19 Export, retrait, réinstallation, import : données et révisions identiques',async()=>{
   await go(1,{to:'2027-01-12',items:[dish('Bavette fictive',{allergens:[]}),dish('Témoin journal',{kind:'dessert'})]});await go(4,{items:[dish('Plat de B')]});let c=await cell();const request=setDish(c,c.items[0],'out');await ok(1,'set_override',override(c,'hidden'));await ok(1,'clear_override',clear(await cell()));c=await cell();await ok(1,'set_dish',setDish(c,c.items[1],'out'));const seen=await pub();
   await no('STALE',1,'set_dish',request);
   let e=await exported();const text=e.text;assert.deepEqual(await exported(),e,'Export déterministe');assert.equal(createHash('sha256').update(text).digest('hex'),e.sha256,'Empreinte vérifiable hors de la base');assert.ok(!text.includes('sha256')&&!text.includes(e.sha256),'L’empreinte n’est pas dans le fichier');assert.equal(JSON.parse(text).counts.rm_menu_plans,2);const doExport=async()=>(await exported()).text;
   await db.ok("begin;grant rm_menu_reader,rm_menu_limiter to postgres with inherit true,set true;revoke execute on function public.rm_menu_public_v1(text),public.rm_menu_rate_v1(text,integer) from rm_menu_runtime;revoke rm_menu_reader,rm_menu_limiter from postgres granted by postgres;commit;alter role rm_menu_runtime nologin;");
   let x=await db.sql(proposal('ROLLBACK'));assert.match(x.stderr,/RM_MENU_EXPORT_REQUIRED/);x=await db.sql(`set rm_menu.export_sha256='${'0'.repeat(64)}';`+proposal('ROLLBACK'));assert.match(x.stderr,/RM_MENU_EXPORT_REQUIRED/);assert.equal(await doExport(),text,'Un retrait refusé ne change rien');
   await db.ok("begin;grant rm_menu_reader to postgres with inherit true,set true;create view public.dependance_oubliee as select public.rm_menu_public_v1('x') x;commit;");
   x=await db.sql(`set rm_menu.export_sha256='${e.sha256}';`+proposal('ROLLBACK'));assert.match(x.stderr,/2BP01/,'Dépendance oubliée : tout est annulé, sans CASCADE');await db.ok('drop view public.dependance_oubliee;revoke rm_menu_reader from postgres granted by postgres;');assert.equal(await doExport(),text);
   await db.ok(`set rm_menu.export_sha256='${e.sha256}';`+proposal('ROLLBACK'));
   assert.equal(await db.ok("select (select count(*) from pg_roles where rolname like 'rm\\_menu%')+(select count(*) from pg_class where relname like 'rm\\_menu%')+(select count(*) from pg_proc where proname like 'rm\\_menu%')+(select count(*) from pg_policy where polname like 'rm\\_menu%')"),'0');assert.deepEqual(await db.json(SHARED),before,'Tout l’existant est identique après retrait');
   assert.equal(await db.ok("select count(*) from pg_class c,unnest(coalesce(c.relacl,'{}')) a where a::text like 'rm\\_menu%'"),'0');
   await db.ok(proposal('PROPOSAL'));const empty=await doExport(),forged=text.replace('Bavette fictive','Bavotte fictive'),sha=t=>createHash('sha256').update(t).digest('hex'),imp=(t,h)=>db.script('IMPORT',{expected_sha256:h},t);assert.notEqual(forged,text);
   const bend=(table,a,b)=>{const at=text.indexOf(`"${table}": [`);assert.ok(at>0&&text.indexOf(a,at)>at,table);return text.slice(0,at)+text.slice(at).replace(a,b)};
   for(const [t,h,why,code] of [[forged,e.sha256,'fichier modifié',/empreinte différente/],[text,'0'.repeat(64),'mauvaise empreinte',/empreinte différente/],[text,'','empreinte absente',/empreinte différente/],['{"x',sha('{"x'),'JSON illisible',/contenu refusé \(22P02\)/],
     [text.replace('"schema": 1','"schema": 2'),null,'autre version',/contenu refusé/],[bend('rm_menu_dishes','"kind": "main"','"kind": "boisson"'),null,'valeur interdite',/contenu refusé \(23514\)/],[bend('rm_menu_slots','"restaurant_id": "'+rid(1),'"restaurant_id": "'+rid(2)),null,'lien vers un autre établissement',/contenu refusé \(23\d{3}\)/],[bend('rm_menu_dishes','{"id": ','{"xx": 1, "id": '),null,'clé en trop',/contenu refusé/]]){
    x=await imp(t,h??sha(t));assert.notEqual(x.code,0,why);assert.match(x.stderr,code,why);assert.ok(!/fictive|10000000/.test(x.stderr),why+' : aucun contenu dans l’erreur');assert.equal(await doExport(),empty,why)}
   await db.admin("alter system set log_statement='all'");await db.admin('select pg_reload_conf()');x=await imp(text,e.sha256);assert.match(x.stderr,/journaliserait/);await db.admin("alter system reset log_statement");await db.admin('select pg_reload_conf()');
   x=await imp(text,e.sha256);assert.equal(x.code,0,x.stderr);assert.equal(await doExport(),text);x=await imp(text,e.sha256);assert.match(x.stderr,/contenu refusé/,'Import seulement dans des tables vides');
   const logs=await db.docker(['logs',db.container]);assert.ok(!(logs.stdout+logs.stderr).includes('Témoin journal'),'Le contenu repris n’apparaît pas dans le journal du serveur');assert.ok((logs.stdout+logs.stderr).includes('RM_MENU_IMPORT'),'Le journal a bien été lu');
   assert.equal(await db.ok("select count(*) from pg_proc where proname like 'rm\\_menu\\_import%'"),'0');
   await db.clock(NOON);await db.ok("begin;grant rm_menu_reader to postgres with inherit true,set true;grant execute on function public.rm_menu_public_v1(text) to rm_menu_runtime;revoke rm_menu_reader from postgres granted by postgres;alter role rm_menu_runtime login;commit;");assert.deepEqual(await pub(),seen);
   await no('STALE',1,'set_dish',request);const next=await cell();await ok(1,'set_dish',setDish(next,next.items[0],'out'));
   await db.ok("begin;grant rm_menu_reader to postgres with inherit true,set true;revoke execute on function public.rm_menu_public_v1(text) from rm_menu_runtime;revoke rm_menu_reader from postgres granted by postgres;alter role rm_menu_runtime nologin;commit;");
   assert.equal(await db.ok("select count(*) from pg_auth_members where roleid::regrole::text like 'rm\\_menu%' and (set_option or inherit_option)",'supabase_admin'),'0');
  });
  await test('Fin T10 État final : existant inchangé, lecture publique refermée, retrait à vide possible',async()=>{
   assert.deepEqual(await db.json(SHARED),before);assert.match((await db.sql("select public.rm_menu_public_v1('x')",'authenticator')).stderr,/42501/);assert.equal(await db.ok("select bool_or(has_function_privilege('rm_menu_runtime',p.oid,'execute')) from pg_proc p where p.proname like 'rm\\_menu%'"),'f');
   await db.ok(proposal('ROLLBACK'));assert.deepEqual(await db.json(SHARED),before);
  });
  console.log(`RM-DAILY-MENU : ${results.length} réussi(s), ${failed} échec(s)`);finished=true;if(failed)process.exitCode=1;
 }finally{await db.stop()}
})().catch(e=>{console.error(String(e.stack||e).slice(0,3000));process.exitCode=1});
