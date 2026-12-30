'use strict';
/* LF-EMAIL-02 — file rm015_mail réelle dans un PostgreSQL 17 jetable sans réseau, worker réel, transport simulé. */
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{randomUUID,createHash}=require('node:crypto'),{start}=require('./rm015-hotel-support.cjs'),{rid}=require('./rm012-support.cjs');
const proposal=f=>fs.readFileSync(path.resolve(__dirname,'../../supabase/proposals/lf-email-02-reminder',f),'utf8'),up=proposal('v1.PROPOSAL.sql'),down=proposal('v1.ROLLBACK.sql');
const hash=v=>createHash('sha256').update(v).digest('hex'),MIN=60000,secret='w'.repeat(64),base='https://dev.example.test/';
const settings={version:0,slug:'restaurant-fictif-a',enabled:true,maxParty:12,pendingMinutes:60,horizonDays:60,leadMinutes:30,cancellationMinutes:0,privacyNotice:'Exercice isolé : données intégralement fictives, sans envoi réel.',privacyContact:'assistance@example.test',cancellationNotice:'Annulation possible avant le début de la réservation fictive.'};
const contact={firstName:'Camille',lastName:'Fictif',email:'camille@example.test',phone:'0600000000',notes:'Allergie arachide CONFIDENTIEL',accepted:true};
let db,crypt,mail,render,keys,passed=0;const results=[];
const realNow="create or replace function private.rm015_now() returns timestamptz language sql volatile security invoker set search_path='' as $$select clock_timestamp()$$;";
const clock=at=>db.ok(realNow.replace('clock_timestamp()',"'"+new Date(at).toISOString()+"'::timestamptz"));
const call=async(name,action,payload={},user=null)=>{const r=await db.rpc(name,action,payload,user);assert.equal(r.error,null,JSON.stringify(r.error));return r.data;};
const rows=(event='reminder')=>db.json("select coalesce(jsonb_agg(to_jsonb(m) order by created_at,id),'[]') from private.rm015_mail m where event="+db.lit(event));
const states=async event=>(await rows(event)).map(r=>r.state);
async function reset(){await db.ok(realNow+'delete from private.booking_drafts_v3;delete from public.table_holds;delete from public.reservation_tables;delete from public.reservations;truncate private.rm015_mail,private.rm015_operations,private.rm015_audit,private.rm015_requests,private.rm015_settings,private.rm015_rate cascade;');await call('rm015_staff_v1','configure',{...settings,operation:randomUUID()},1);await call('rm015_staff_v1','configure',{...settings,slug:'restaurant-fictif-b',operation:randomUUID()},4);}
async function book({party=2,who=contact,restaurant=settings.slug,days=3}={}){
 const token=crypt.randomToken(),key=randomUUID(),date=new Date(Date.now()+days*864e5).toISOString().slice(0,10),draft={party,date,service:'dinner',time:'19:00'};
 const held=await call('rm015_gateway_v1','hold',{restaurant,key,proof_hash:hash('p'+key),token_hash:hash(token),token_cipher:await crypt.encryptToken(keys,'v1',restaurant,token),ip_hash:hash(key),draft});
 const done=await call('rm015_gateway_v1','submit',{restaurant,key,proof_hash:hash('p'+key),draft,contact:who,operation:randomUUID(),version:held.data.version});
 const id=await db.ok('select id from private.rm015_requests where token_hash='+db.lit(hash(token)));return {id,token,draft,restaurant,data:done.data};
}
/** Place le dossier fictif à une heure précise, confirmation reçue deux jours avant. */
async function at(b,iso){const t=db.lit(iso);await db.ok(`alter table public.reservations disable trigger user;update public.reservations set starts_at=${t}::timestamptz,ends_at=${t}::timestamptz+interval '90 minutes' where id='${b.id}';alter table public.reservations enable trigger user;update private.rm015_requests set starts_at=${t}::timestamptz,ends_at=${t}::timestamptz+interval '90 minutes',token_expires_at=${t}::timestamptz+interval '7 days' where id='${b.id}';update private.rm015_mail set state='sent',created_at=${t}::timestamptz-interval '2 days' where request_id='${b.id}' and event<>'reminder'`);return Date.parse(iso);}
function worker({send,reminders=true,rpc=db.backendRpc}={}){
 const sent=[],handler=mail.createMailWorker({enabled:true,reminders:()=>reminders,keys,workerSecret:secret,publicBase:base,prepare:()=>render.mailSettings({publicBase:base,assetBase:base+'mail',origins:['https://dev.example.test']}),render:(job,token,s)=>render.reservationMail(job,token,s,0),rpc,sendMessage:async(m,meta)=>{sent.push({...m,key:meta.idempotencyKey});return send?send(m,meta):{id:'fictif-'+sent.length};}});
 return {sent,run:async()=>{const r=await handler(new Request('https://worker.example.test',{method:'POST',headers:{authorization:'Bearer '+secret}}));return {status:r.status,...await r.json()};}};
}
async function test(name,fn){await reset();await fn();passed++;results.push(name);console.log('PASS '+name);}
const EVENING='2032-06-12T18:00:00Z'; // samedi 20 h 00 à Paris
(async()=>{try{
 [crypt,mail,render]=await Promise.all(['rm015-crypto','rm015-mail','lf-reservation-mail'].map(f=>import('../../supabase/functions/_shared/'+f+'.mjs')));
 keys={v1:'07'.repeat(32)};
 db=await start();const definition=()=>db.ok("select md5(prosrc)||proowner::text||coalesce(proacl::text,'')||proconfig::text from pg_proc where oid='public.rm015_mail_v1(text,jsonb)'::regprocedure"),before=await definition();
 const access=()=>db.json(`select jsonb_build_object(
  'members',(select jsonb_agg(jsonb_build_array(roleid::regrole,member::regrole,grantor::regrole,admin_option,inherit_option,set_option) order by roleid,member,grantor) from pg_auth_members),
  'schemas',(select jsonb_agg(jsonb_build_array(nspname,nspowner::regrole,nspacl::text) order by nspname) from pg_namespace where nspname in ('private','public')),
  'tables',(select jsonb_agg(jsonb_build_array(relname,relowner::regrole,relacl::text,relrowsecurity,relforcerowsecurity) order by relname) from pg_class where relnamespace in ('private'::regnamespace,'public'::regnamespace) and relkind='r'),
  'policies',(select jsonb_agg(to_jsonb(p) order by schemaname,tablename,policyname) from pg_policies p),
  'functions',(select jsonb_agg(jsonb_build_array(oid::regprocedure,proowner::regrole,proacl::text,prosecdef,proconfig,case when proname in ('rm015_mail_v1','rm015_now') then null else md5(prosrc) end) order by oid::regprocedure::text) from pg_proc where pronamespace in ('private'::regnamespace,'public'::regnamespace) and proname not like 'rm015_reminder_%'))`);
 const accessBefore=await access();
 await db.ok(up);assert.deepEqual(await access(),accessBefore,'appartenances, droits, propriétaires et RLS inchangés');await db.ok(up);assert.deepEqual(await access(),accessBefore);
 // Horloge fictive : les lignes de la file suivent la même heure que le moteur (base jetable seulement).
 await db.ok('alter table private.rm015_mail alter column created_at set default private.rm015_now(),alter column next_at set default private.rm015_now()');
 await test('Proposition réapplicable, fonctions internes fermées, file non lisible par les clients',async()=>{
  for(const role of ['anon','authenticated','service_role'])for(const f of ['private.rm015_reminder_due(uuid,timestamptz)','private.rm015_reminder_live(private.rm015_mail,timestamptz)'])assert.equal(await db.ok(`select has_function_privilege('${role}','${f}','execute')`),'f');
  assert.equal(await db.ok("select has_schema_privilege('rm015_public_writer','private','create') or has_schema_privilege('rm015_public_writer','public','create')"),'f');
  for(const action of ['remind','verify','claim'])assert.ok((await db.rpc('rm015_mail_v1',action,{},1)).error);
 });
 await test('Rien avant H-1, un seul rappel à H-1, rien ensuite',async()=>{
  const b=await book(),t=await at(b,EVENING),w=worker();
  await clock(t-61*MIN);await w.run();assert.equal(w.sent.length,0);
  await clock(t-60*MIN);assert.deepEqual(await w.run(),{status:200,delivered:1,failed:0,skipped:0,reminderError:false});
  for(const m of [59,45,31,29,5,-10]){await clock(t-m*MIN);await w.run();}
  assert.equal(w.sent.length,1);assert.deepEqual(await states(),['sent']);
  assert.match(w.sent[0].subject,/^Rappel : .* vous attend à 20 h 00$/);assert.match(w.sent[0].text,/Samedi 12 juin 2032/);assert.match(w.sent[0].text,new RegExp('#manage='+b.token));assert.equal(w.sent[0].to,contact.email);
 });
 await test('La base ne transmet ni note, ni allergie, ni chambre, ni téléphone du client',async()=>{
  const b=await book();const [job]=await call('rm015_mail_v1','claim');assert.equal(job.event,'confirmed');assert.equal(job.firstName,'Camille');assert.deepEqual(Object.keys(job.restaurantProfile).sort(),['address','phone']);assert.doesNotMatch(JSON.stringify(job),/CONFIDENTIEL|Allergie|0600000000|Fictif|hotelRoom|contact/);
  assert.match(render.reservationMail(job,b.token,render.mailSettings({publicBase:base,assetBase:base+'mail',origins:['https://dev.example.test']})).text,/votre réservation est confirmée/);
 });
 await test('Annulation, arrivée ou installation avant H-1 : aucun rappel',async()=>{
  let tested=0;for(const status of ['cancelled','arrived','seated','completed','no_show']){
   if(await db.ok(`select count(*) from pg_constraint where conrelid='public.reservations'::regclass and contype='c' and pg_get_constraintdef(oid) like '%''${status}''%'`)==='0')continue;
   const b=await book(),t=await at(b,EVENING);await db.ok(`alter table public.reservations disable trigger user;update public.reservations set status='${status}' where id='${b.id}';alter table public.reservations enable trigger user`);
   await clock(t-60*MIN);const w=worker();await w.run();assert.equal(w.sent.length,0,status);tested++;await db.ok(realNow);
  }
  assert.ok(tested>=4,'statuts testés : '+tested);
 });
 await test('Annulation par le client entre la réservation du message et l’envoi : rappel abandonné',async()=>{
  const b=await book(),t=await at(b,EVENING);await clock(t-59*MIN);
  let cancelled=false;const w=worker({rpc:async(name,args)=>{const r=await db.backendRpc(name,args);if(args.p_action==='claim'&&r.data.length&&!cancelled){cancelled=true;const version=Number(await db.ok(`select version from private.rm015_requests where id='${b.id}'`));await call('rm015_gateway_v1','cancel',{restaurant:b.restaurant,token_hash:hash(b.token),operation:randomUUID(),version});}return r;}});
  const r=await w.run();assert.equal(cancelled,true);assert.equal(r.skipped,1);assert.equal(w.sent.length,0);assert.deepEqual(await states(),['superseded']);
  // L’annulation client écrit deux lignes (déclencheur puis passerelle) : la file n’en envoie qu’une.
  await w.run();await w.run();assert.equal(w.sent.length,1);assert.match(w.sent[0].subject,/^Réservation annulée/);assert.deepEqual((await states('cancelled')).sort(),['sent','superseded']);
 });
 await test('Report : l’ancien rappel est abandonné, un nouveau part une heure avant la nouvelle heure',async()=>{
  const b=await book(),t=await at(b,EVENING);await clock(t-60*MIN);await call('rm015_mail_v1','remind');assert.deepEqual(await states(),['queued']);
  await clock(t-58*MIN);const version=Number(await db.ok(`select version from private.rm015_requests where id='${b.id}'`)),{email,...rest}=contact;
  await call('rm015_gateway_v1','modify',{restaurant:b.restaurant,token_hash:hash(b.token),operation:randomUUID(),version,draft:{party:2,date:'2032-06-12',service:'dinner',time:'21:00'},contact:rest});
  const w=worker();await w.run();assert.deepEqual(w.sent.map(m=>m.subject.split(' — ')[0]),['Réservation modifiée']);assert.match(w.sent[0].text,/21 h 00/);assert.deepEqual(await states(),['superseded']);
  await clock(t-1*MIN);await w.run();assert.equal(w.sent.length,1);await clock(t);await w.run();await w.run();assert.equal(w.sent.length,2);assert.match(w.sent[1].subject,/^Rappel .* 21 h 00/);
 });
 await test('Note ou table modifiée après le rappel : la version change, aucun second rappel',async()=>{
  const b=await book(),t=await at(b,EVENING),w=worker();await clock(t-60*MIN);await w.run();
  await db.ok(`update private.rm015_requests set version=version+3 where id='${b.id}'`);await clock(t-50*MIN);await w.run();assert.equal(w.sent.length,1);
 });
 await test('Réservation faite moins d’une heure avant : la confirmation suffit',async()=>{
  const b=await book(),t=await at(b,EVENING);await db.ok(`update private.rm015_mail set created_at=${db.lit(new Date(t-50*MIN).toISOString())} where request_id='${b.id}'`);
  await clock(t-45*MIN);const w=worker();await w.run();assert.equal(w.sent.length,0);assert.deepEqual(await rows(),[]);
 });
 await test('Demande en attente ou sans adresse : aucun rappel',async()=>{
  const p=await book({party:4});assert.equal(p.data.state,'pending');const {email,...none}=contact,b=await book({who:none});const t=await at(b,EVENING);
  await clock(t-55*MIN);await call('rm015_mail_v1','remind');assert.deepEqual(await rows(),[]);
 });
 await test('Panne du transport : reprise avec la même clé, puis abandon à 30 minutes',async()=>{
  const b=await book(),t=await at(b,EVENING);let down=true;const w=worker({send:()=>{if(down)throw Error('panne simulée');return {id:'ok'};}});
  await clock(t-60*MIN);assert.equal((await w.run()).failed,1);await w.run();assert.equal(w.sent.length,1,'attente avant reprise');
  await clock(t-55*MIN);down=false;await w.run();assert.equal(w.sent.length,2);assert.equal(w.sent[0].key,w.sent[1].key);assert.deepEqual(await states(),['sent']);
  await reset();const d=await book(),u=await at(d,EVENING);down=true;for(let m=60;m>=0;m-=2){await clock(u-m*MIN);await w.run();}assert.deepEqual(await states(),['superseded']);assert.ok((await rows())[0].attempts<=8);
  assert.equal(await db.ok(`select status from public.reservations where id='${d.id}'`),'confirmed','la panne ne change pas la réservation');
 });
 await test('Rappels coupés : rappel en file ou déjà réservé jamais envoyé, confirmations servies, reprise seulement à temps',async()=>{
  const c=await book({who:{...contact,email:'autre@example.test'}}),b=await book(),t=await at(b,EVENING);await clock(t-60*MIN);await call('rm015_mail_v1','remind');
  await db.ok(`update private.rm015_mail set created_at=private.rm015_now(),next_at=private.rm015_now() where request_id='${c.id}'`);
  const off=worker({reminders:false});await off.run();assert.equal(off.sent.length,1);assert.ok(off.sent[0].text.includes(c.token));assert.deepEqual(await states(),['queued']);assert.equal((await rows())[0].attempts,0);
  for(const payload of [{},{reminders:'true'},{reminders:false}])assert.deepEqual(await call('rm015_mail_v1','claim',payload),[]);
  // Déjà réservé par un premier passage, puis coupé : le bail expire sans reprise.
  assert.equal((await call('rm015_mail_v1','claim',{reminders:true})).length,1);await clock(t-57*MIN);await off.run();assert.equal(off.sent.length,1);assert.deepEqual(await states(),['sending']);
  // Réactivé à temps : un seul envoi. Réactivé trop tard : abandon.
  const on=worker();await on.run();await on.run();assert.equal(on.sent.length,1);
  await reset();const d=await book(),u=await at(d,EVENING);await clock(u-60*MIN);await call('rm015_mail_v1','remind');await clock(u-29*MIN);const late=worker();await late.run();assert.equal(late.sent.length,0);assert.deepEqual(await states(),['superseded']);
 });
 await test('Dernier contrôle en erreur, vraie base : la confirmation attend puis part une seule fois',async()=>{
  const b=await book();let broken=true;const w=worker({reminders:false,rpc:async(name,args)=>args.p_action==='verify'&&broken?{data:null,error:{code:'42501'}}:db.backendRpc(name,args)});
  const r=await w.run();assert.equal(r.failed,1);assert.equal(w.sent.length,0);assert.deepEqual((await states('confirmed')).filter(s=>s!=='superseded'),['queued']);
  broken=false;await clock(Date.now()+2*MIN);await w.run();await w.run();assert.equal(w.sent.length,1);assert.ok(w.sent[0].text.includes(b.token));assert.deepEqual((await states('confirmed')).filter(s=>s!=='superseded'),['sent']);
 });
 await test('Deux workers simultanés : un seul rappel',async()=>{
  const b=await book(),t=await at(b,EVENING);await clock(t-60*MIN);const a=worker(),c=worker();await Promise.all([a.run(),c.run(),a.run(),c.run()]);await a.run();assert.equal(a.sent.length+c.sent.length,1);assert.equal((await rows()).length,1);
 });
 await test('Changement d’heure et minuit : toujours 60 minutes réelles',async()=>{
  // 28/03/2032 : 2 h devient 3 h. 31/10/2032 : 3 h redevient 2 h. Dernier cas : table à 0 h 30.
  for(const [iso,time,day] of [['2032-03-28T01:30:00Z','3 h 30','28 mars'],['2032-10-31T01:30:00Z','2 h 30','31 octobre'],['2032-10-31T00:30:00Z','2 h 30','31 octobre'],['2032-06-12T22:30:00Z','0 h 30','13 juin']]){
   await reset();const b=await book(),t=await at(b,iso),w=worker();await clock(t-61*MIN);await w.run();assert.equal(w.sent.length,0,iso);await clock(t-60*MIN);await w.run();assert.equal(w.sent.length,1,iso);assert.match(w.sent[0].text,new RegExp(day+' 2032'));assert.match(w.sent[0].text,new RegExp('Heure : 0?'+time));
  }
 });
 await test('Un rappel ne retire pas une confirmation encore en attente',async()=>{
  const b=await book(),t=await at(b,EVENING);await db.ok(`update private.rm015_mail set state='queued',next_at=${db.lit(new Date(t-58*MIN).toISOString())},created_at=${db.lit(new Date(t-600*MIN).toISOString())};update private.rm015_requests set version=version+1`);
  const w=worker();await clock(t-60*MIN);await w.run();await clock(t-57*MIN);await w.run();assert.deepEqual(w.sent.map(m=>m.subject.split(/ [:—] /)[0]),['Rappel','Réservation confirmée']);
 });
 await test('Établissements isolés : chaque rappel garde son restaurant et son lien',async()=>{
  assert.notEqual(rid(1),rid(2));const list=[await book(),await book({restaurant:'restaurant-fictif-b',who:{...contact,email:'autre@example.test'}})];let t;for(const b of list)t=await at(b,EVENING);await clock(t-60*MIN);const w=worker();await w.run();assert.equal(w.sent.length,list.length);for(const m of w.sent){const b=list.find(x=>m.text.includes(x.token));assert.ok(m.text.includes('restaurant='+b.restaurant+'#'));}
 });
 await test('Retour arrière : définition, propriétaire et droits d’origine ; historique conservé ; réapplication possible',async()=>{
  const b=await book(),t=await at(b,EVENING);await clock(t-60*MIN);await call('rm015_mail_v1','remind');await db.ok(down);
  assert.equal(await definition(),before);assert.deepEqual(await access(),accessBefore);assert.deepEqual(await states(),['superseded']);assert.ok((await db.rpc('rm015_mail_v1','remind',{})).error);
  // Base sans la proposition : le worker s'arrête avant la file, le message attend. Après réapplication, il part une fois.
  await db.ok(realNow);const c=await book(),w=worker(),r=await w.run();assert.deepEqual(r,{status:503,error:'EMAIL_PROTOCOL'});assert.equal(w.sent.length,0);
  assert.equal(await db.ok(`select bool_and(state='queued' and attempts=0) from private.rm015_mail where request_id='${c.id}'`),'t');
  await db.ok(up);await w.run();await w.run();assert.equal(w.sent.filter(m=>m.text.includes(c.token)).length,1);
  await call('rm015_mail_v1','remind');
 });
 await test('Installateur non superutilisateur, comme sur une base hébergée : appartenance et droits rendus à l’identique',async()=>{
  await db.ok("create role lf_installer nologin bypassrls;grant rm015_public_writer to lf_installer with admin false, inherit false, set true;alter schema private owner to lf_installer;alter schema public owner to lf_installer;alter table private.rm015_mail owner to lf_installer;");
  const as=sql=>db.ok('set role lf_installer;'+sql);
  for(const created of [false,true]){
   if(created)await db.ok('grant create on schema private to rm015_public_writer');
   const start=await access();for(const sql of [down,up,up,down,up]){await as(sql);assert.deepEqual(await access(),start,'CREATE préexistant : '+created);}
   if(created)await db.ok('revoke create on schema private from rm015_public_writer');
  }
  await db.ok('create role lf_stranger nologin bypassrls;grant usage on schema private to lf_stranger');const refused=await db.sql('set role lf_stranger;'+up);assert.notEqual(refused.code,0);assert.match(refused.stderr,/SET ROLE rm015_public_writer requis/);
 });
 console.log(JSON.stringify({passed,results,sharedDatabaseWrites:0,realEmailsSent:0}));
}finally{await db?.stop();}})().catch(e=>{console.error(e);process.exitCode=1;});
