'use strict';
// RM-RELEASE-04 — consolidated Coup de feu migration on a disposable database built from the read-only
// PROD catalogue of 17/11 plus the PROD walk-in functions of RM-005 phases A/B/C (14/11, archive #121).
// Network disabled, fictional identities only. Never point this test at a hosted project.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {start,lit,booking}=require('./rm012-support.cjs');
const {buildPreflight,buildMigration,buildDisable,buildRestore,known}=require('../../scripts/prepare-rm-release-04.cjs');

const directory=path.resolve(__dirname,'../../supabase/release/rm-release-04');
const read=name=>fs.readFileSync(path.join(directory,name),'utf8');
const rows=output=>output.trim().split('\n').filter(Boolean).map(line=>line.split('|'));
const verdict=(table,step,item)=>table.find(row=>row[0]===step&&(item===undefined||row[1]===item));
const placementSignature='public.apply_smart_placement_v3(uuid,jsonb)';
const group4='public.install_walkin_group_v4(uuid[],integer,text,text,boolean)';
const confirmSignature='private.confirm_reservation(text,text,integer,timestamp with time zone,timestamp with time zone,uuid[],text)';
// Real hosted definitions read-only on 30/11 (pg_get_functiondef), header comments removed.
const hosted=env=>fs.readFileSync(path.resolve(__dirname,`fixtures/hosted-20261130/confirm_reservation.${env}.sql`),'utf8').replace(/^(?:--[^\n]*\n)+/,'').trim();
const realProd=hosted('prod'),realDev=hosted('dev');
const pad=(prefix,n)=>prefix+String(n).padStart(12,'0');
const [restaurant,user,table]=[n=>pad('10000000-0000-4000-8000-',n),n=>pad('20000000-0000-4000-8000-',n),n=>pad('40000000-0000-4000-8000-',n)];
// confirm_reservation behaviour (hotel room, tenant isolation, second occupant, NULL notes, RM-015 web hold).
// Every attempt runs in a rolled-back transaction: no data left behind.
// PROD (6d2361e6): SQL NULL logic lets an fb_admin double-book a room (notes NULL, or marker without the
// second-occupant confirmation). Another restaurant's room never blocks: forced RLS already hides its rows from
// resto_service_writer; #292 adds the explicit restaurant_id filter (defence in depth) and the NULL-safe guard.
const PROD_BEHAVIOUR={hotel:'ROOM_CONFLICT',free:'OK',otherTenant:'OK',second:'OK',secondUnconfirmed:'OK',secondReception:'ROOM_CONFLICT',nullNotes:'OK',webHold:'TABLE_CONFLICT'};
const LOT_BEHAVIOUR={...PROD_BEHAVIOUR,secondUnconfirmed:'ROOM_CONFLICT',nullNotes:'ROOM_CONFLICT'};
async function behaviour(db){
 const slot=`((current_timestamp at time zone 'Europe/Paris')::date+3+time '20:00') at time zone 'Europe/Paris'`,until=`${slot}+interval '90 minutes'`;
 const attempt=async({by,on,room,notes=null,confirmed=false,webHold=false})=>{
  const result=await db.sql(`begin;
   insert into public.reservations(guest_name,hotel_room,party_size,starts_at,ends_at,notes,restaurant_id) values
    ('Occupant fictif A','801',2,${slot},${until},'[RESTOMANAGER:HOTEL]',${lit(restaurant(1))}),
    ('Occupant fictif B','802',2,${slot},${until},'[RESTOMANAGER:HOTEL]',${lit(restaurant(2))});
   insert into public.table_holds(table_id,held_by,starts_at,ends_at,expires_at,restaurant_id)
    select ${lit(table(on))},${lit(user(by))},${slot},${until},clock_timestamp()+interval '3 minutes',restaurant_id from public.restaurant_tables where id=${lit(table(on))};
   ${webHold?`insert into public.table_holds(table_id,held_by,starts_at,ends_at,expires_at,restaurant_id)
    select ${lit(table(on))},null,${slot},${until},clock_timestamp()+interval '3 minutes',restaurant_id from public.restaurant_tables where id=${lit(table(on))};`:''}
   select set_config('request.jwt.claim.sub',${lit(user(by))},true);
   ${confirmed?"select set_config('restomanager.second_occupant_confirmed','yes',true);":''}
   select private.confirm_reservation('Client fictif',${lit(room)},2,${slot},${until},array[${lit(table(on))}]::uuid[],${lit(notes)}) is not null;
   rollback;`);
  return result.code===0?'OK':(result.stderr.match(/ROOM_CONFLICT|TABLE_CONFLICT|HOLD_EXPIRED|ROOM_REQUIRED|INVALID_INPUT|FORBIDDEN/)||[result.stderr.slice(0,300)])[0];
 };
 const marker='[RM:WALKIN_SEPARATE_OCCUPANT_V1]';
 return {
  hotel:await attempt({by:3,on:5,room:'801',notes:'[RESTOMANAGER:HOTEL]'}),
  free:await attempt({by:3,on:5,room:'803',notes:'[RESTOMANAGER:HOTEL]'}),
  otherTenant:await attempt({by:3,on:5,room:'802',notes:'[RESTOMANAGER:HOTEL]'}),
  second:await attempt({by:1,on:6,room:'801',notes:marker,confirmed:true}),
  secondUnconfirmed:await attempt({by:1,on:6,room:'801',notes:marker}),
  secondReception:await attempt({by:3,on:6,room:'801',notes:marker,confirmed:true}),
  nullNotes:await attempt({by:1,on:6,room:'801'}),
  webHold:await attempt({by:3,on:5,room:null,webHold:true})
 };
}

(async()=>{
 const db=await start({prodLike:true});
 try{
  const migration=read('RM-RELEASE-04.MIGRATION.sql');
  const disable=read('RM-RELEASE-04.DISABLE.sql');
  const restore=read('RM-RELEASE-04.RESTORE.sql');
  for(const [name,build] of [['PREFLIGHT',buildPreflight],['MIGRATION',buildMigration],['DISABLE',buildDisable],['RESTORE',buildRestore]])
   assert.equal(read(`RM-RELEASE-04.${name}.sql`),build(),`${name}.sql doit être régénéré (node scripts/prepare-rm-release-04.cjs --write)`);
  await db.ok("create schema if not exists supabase_migrations;create table if not exists supabase_migrations.schema_migrations(version text primary key,name text);");
  await db.ok('create role rm_quick_hosted_admin login nosuperuser createrole createdb bypassrls;grant postgres to rm_quick_hosted_admin;');
  const asAdmin=sql=>db.sql('set role rm_quick_hosted_admin;'+sql+'reset role;');
  const preflight=async()=>rows(await db.ok(read('RM-RELEASE-04.PREFLIGHT.sql')));
  const postflight=async()=>rows(await db.ok(read('RM-RELEASE-04.POSTFLIGHT.sql')));
  const hash=signature=>db.ok(`select md5(prosrc) from pg_proc where oid=${lit(signature)}::regprocedure`);
  const installed=()=>db.ok("select to_regclass('public.placement_events') is not null or to_regprocedure('public.express_seat_v1(text,uuid,text,uuid,jsonb)') is not null");
  // Full catalogue of every function that existed before the lot: body, ACL, owner, security, settings, comment.
  const catalogue=()=>db.ok(`set search_path to '';select string_agg(p.oid::regprocedure::text||'|'||md5(p.prosrc)||'|'||coalesce(array_to_string(p.proacl,','),'-')||'|'||pg_get_userbyid(p.proowner)||'|'||p.prosecdef||'|'||coalesce(array_to_string(p.proconfig,','),'-')||'|'||coalesce(obj_description(p.oid,'pg_proc'),'-'),E'\\n' order by p.oid::regprocedure::text collate "C") from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private')`);
  const pristine=(await catalogue()).split('\n');
  const pristineNames=new Set(pristine.map(line=>line.split('|')[0]));
  const preexisting=async()=>(await catalogue()).split('\n').filter(line=>pristineNames.has(line.split('|')[0]));
  const definition=async signature=>db.ok(`select pg_get_functiondef(${lit(signature)}::regprocedure)`);

  // 1. Préflight en lecture seule sur l'état PROD reconstitué : GO, toutes les définitions connues en version PROD.
  for(const [signature,entry] of Object.entries(known))assert.equal(await hash(signature),entry.prod,'base PROD reconstituée : '+signature);
  assert.equal(await definition(confirmSignature),realProd,'base reconstituée = définition PROD réelle du 30/11 (RM-015 inclus)');
  assert.deepEqual(await behaviour(db),PROD_BEHAVIOUR,'comportement PROD actuel de confirm_reservation');
  console.log('PASS base PROD = définition réelle 6d2361e6 ; comportement actuel relevé (dont défaut NULL de la garde chambre), verrou web RM-015 bloquant');
  const rm012=rows(await db.ok(read('RM-012-VERIF.sql')));
  assert.ok(rm012.length>0,'RM-012-VERIF exécutable en lecture seule');
  const before=await preflight();
  assert.equal(verdict(before,'Z synthèse')[2],'GO',JSON.stringify(before.filter(row=>row[2]==='ARRÊT')));
  const definitions=before.filter(row=>row[0]==='B définitions connues');
  assert.equal(definitions.length,Object.keys(known).length);
  assert.ok(definitions.every(row=>row[2]==='OK'&&row[3]==='PROD attendue'),JSON.stringify(definitions));
  assert.ok(before.filter(row=>row[0]==='D objets du lot').every(row=>row[2]==='OK'));
  console.log('PASS préflight PROD lecture seule : GO, 7 définitions connues en version PROD (passages RM-005 phases A/B/C), objets du lot absents');

  // 2. Définition inconnue (placement, passage RM-005, garde de confirmation) : NO-GO et refus AVANT tout remplacement.
  for(const signature of [placementSignature,group4,confirmSignature]){
   const original=await definition(signature);
   await db.ok(`do $t$begin execute replace(pg_get_functiondef(${lit(signature)}::regprocedure),'begin','begin -- modifiée hors dépôt'); end$t$;`);
   const report=await preflight();
   assert.equal(verdict(report,'Z synthèse')[2],'NO-GO',signature);
   assert.match(verdict(report,'B définitions connues',signature)[3],/^INCONNUE/);
   const refused=await asAdmin(migration);
   assert.notEqual(refused.code,0,signature);assert.match(refused.stderr,/définition\(s\) inconnue\(s\), aucun remplacement effectué/);
   await db.ok(original);
   assert.equal(await installed(),'f');
   assert.deepEqual(await preexisting(),pristine,'aucun objet préexistant modifié : '+signature);
  }
  console.log('PASS définitions inconnues (placement v3, install_walkin_group_v4, confirm_reservation) : NO-GO, migration refusée sans aucun remplacement');

  // 3. Échec en fin de transaction : tout est annulé.
  const aborted=await asAdmin(migration.replace(/\ncommit;\s*$/,"\ndo $t$begin raise exception 'RM_RELEASE_04_ABORT';end$t$;\ncommit;\n"));
  assert.notEqual(aborted.code,0);assert.match(aborted.stderr,/RM_RELEASE_04_ABORT/);
  assert.equal(await installed(),'f');
  assert.deepEqual(await preexisting(),pristine);
  console.log('PASS atomicité : échec final, aucun objet créé, catalogue préexistant intact');

  // 4. Migration réelle, deux fois, par un administrateur non superutilisateur ; postflight conforme.
  for(let attempt=0;attempt<2;attempt++){const result=await asAdmin(migration);assert.equal(result.code,0,result.stderr);}
  const after=await postflight();
  assert.equal(verdict(after,'9 synthèse')[2],'CONFORME',JSON.stringify(after.filter(row=>row[2]!=='OK')));
  assert.equal(after.filter(row=>row[0]==='1 empreintes').length,31);
  assert.ok(after.filter(row=>row[0]==='5 capacités').length===6&&after.filter(row=>row[0]==='6 confirmations temporaires').every(row=>row[2]==='INFO'));
  const capabilities=(await db.snapshot(1)).capabilities;
  assert.deepEqual([capabilities.quick_release,capabilities.express_service,capabilities.express_service_v2,capabilities.express_installed,capabilities.express_operations,capabilities.express_first_seat],[1,1,1,1,1,1]);
  const changed=(await preexisting()).filter(line=>!pristine.includes(line)).map(line=>line.split('|')[0]).sort();
  assert.deepEqual(changed,[confirmSignature,group4,placementSignature,'public.service_sync_state_v1()'].sort(),'objets préexistants modifiés');
  assert.equal(await hash(group4),known[group4].prod,'passages RM-005 PROD non remplacés');
  assert.equal(await definition(confirmSignature),realDev,'migration sur PROD réelle = définition DEV réelle, octet pour octet');
  assert.deepEqual(await behaviour(db),LOT_BEHAVIOUR,'#292 : cloisonnement par établissement et garde NULL-safe, RM-015 conservé');
  assert.equal(verdict(await preflight(),'Z synthèse')[2],'GO');
  console.log('PASS migration consolidée ×2 (non-superutilisateur) : 31 empreintes conformes (RM-OPS-05.1 et #308 inclus), 4 objets préexistants modifiés seulement, passages PROD conservés');

  // 5. Comportement sur la base PROD : B3 complet puis RM-OPS-04, puis retour B3 → B2 (modules DEV existants).
  await require('./rm-ops-express-v2.cjs')(db);
  for(let attempt=0;attempt<2;attempt++){const result=await asAdmin(migration);assert.equal(result.code,0,result.stderr);}
  assert.equal(verdict(await postflight(),'9 synthèse')[2],'CONFORME');
  console.log('PASS comportement B3 (groupes de 4 tables), RM-OPS-04, RM-OPS-05.1 et première affectation #308 (modules DEV) sur fonctions PROD, puis réinstallation conforme');

  // 5b. RM-OPS-05.1 : confirmation expirée refusée sans écriture ; conservation bornée à une ligne par membre et établissement.
  const placementRows=()=>db.ok('select count(*)||\'/\'||count(*) filter (where expires_at<=clock_timestamp()) from private.express_placement_confirmation');
  await db.reset();
  // Service open all day (same set-up as the DEV module rm-ops-express-v2.cjs).
  const allDay=Object.fromEntries(['monday','tuesday','wednesday','thursday','friday','saturday','sunday'].map(day=>[day,{lunch:{enabled:false,start:'12:00',end:'14:30'},dinner:{enabled:true,start:'00:00',end:'23:59'}}]));
  await db.ok(`update public.restaurant_hours set lunch_enabled=false,dinner_enabled=true,dinner_start='00:00',dinner_end='23:59',weekly_schedule=${lit(JSON.stringify(allDay))}::jsonb;`);
  await db.ok(`update public.reservations set status='reserved',seated_at=null,walkin_type=null,hotel_room=null,
    starts_at=clock_timestamp()+interval '30 minutes',ends_at=clock_timestamp()+interval '120 minutes' where id in (${lit(booking(1))},${lit(booking(2))});
   update public.reservation_tables set table_id=${lit(table(6))} where reservation_id=${lit(booking(2))};
   update public.reservations set hotel_room='42' where id=${lit(booking(1))};`);
  const walkIn=async token=>{
   const state=await db.snapshot(1),moved=state.reservations.find(row=>row.id===booking(2));
   return `select public.express_placement_v3(${lit(state.revision)},'walk-in',null,array[${lit(table(6))}]::uuid[],
    ${lit(JSON.stringify([{id:moved.id,from_table:table(6),to_table:table(5),expected_status:moved.status,expected_version:moved.edit_version}]))}::jsonb,false,
    ${lit(JSON.stringify({guests:1,type:'hotel',room:'42',name:'Occupant fictif'}))}::jsonb,${lit(token)})`;
  };
  const assignedTo=async id=>(await db.snapshot(1)).assignments.filter(row=>row.reservation_id===id).map(row=>row.table_id);
  const challenge=await db.json(db.ctx(1,await walkIn(null)));
  assert.equal(challenge.status,'room_conflict');
  assert.equal(await placementRows(),'1/0');
  await db.ok("update private.express_placement_confirmation set expires_at=clock_timestamp()-interval '1 second'");
  const expired=await db.sql(db.ctx(1,await walkIn(challenge.token)));
  assert.notEqual(expired.code,0);assert.match(expired.stderr,/40001|Confirmation expirée/);
  assert.deepEqual(await assignedTo(booking(2)),[table(6)],'confirmation expirée : aucune écriture');
  assert.equal(await placementRows(),'1/1','confirmation abandonnée conservée jusqu\'à la prochaine action du même membre');
  assert.match(verdict(await postflight(),'6 confirmations temporaires','private.express_placement_confirmation')[3],/^1 ligne\(s\), dont 1 expirée\(s\)/);
  const renewed=await db.json(db.ctx(1,await walkIn(null)));
  assert.notEqual(renewed.token,challenge.token);
  assert.equal(await placementRows(),'1/0','nouvelle demande : ligne écrasée, jamais accumulée');
  assert.equal((await db.json(db.ctx(1,await walkIn(renewed.token)))).status,'seated');
  assert.equal(await placementRows(),'0/0','confirmation utilisée : ligne supprimée');
  console.log('PASS RM-OPS-05.1 : confirmation expirée refusée sans écriture, une ligne au plus par membre, supprimée après usage, comptée par le postflight');

  // Business data and history only (the temporary confirmations are purged on purpose): row counts plus a content digest.
  const counts=()=>db.ok("select (select count(*) from public.reservations)||'/'||(select count(*) from public.reservation_tables)||'/'||(select count(*) from public.placement_events)||'/'||(select count(*) from private.quick_release_audit)||'/'||(select count(*) from private.quick_release_receipts)||'/'||(select md5(coalesce(string_agg(r::text,'|' order by r.id),'')) from public.reservations r)||'/'||(select md5(coalesce(string_agg(t::text,'|' order by t.reservation_id,t.table_id),'')) from public.reservation_tables t)||'/'||(select md5(coalesce(string_agg(e::text,'|' order by e::text),'')) from public.placement_events e)");
  const confirmations=()=>db.ok("select (select count(*) from private.express_placement_confirmation)||'/'||(select count(*) from private.express_installed_confirmation)||'/'||(select count(*) from private.express_occupant_confirmation)");
  // Temporary confirmations (fictional content), one live and one expired, in the three tables.
  const seedConfirmations=()=>db.ok(`insert into private.express_placement_confirmation(restaurant_id,actor_id,request,conflicting_reservation,expires_at)
    values(${lit(restaurant(1))},${lit(user(1))},'["fictif"]',${lit(booking(1))},clock_timestamp()+interval '60 seconds'),
          (${lit(restaurant(1))},${lit(user(3))},'["fictif"]',${lit(booking(1))},clock_timestamp()-interval '1 hour') on conflict do nothing;
   insert into private.express_installed_confirmation(restaurant_id,actor_id,token,draft,expires_at)
    values(${lit(restaurant(1))},${lit(user(1))},gen_random_uuid(),'{"nom":"fictif"}',clock_timestamp()-interval '1 hour') on conflict do nothing;
   insert into private.express_occupant_confirmation(restaurant_id,actor_id,revision,service_date,room,guests,tables,conflicting_reservation,expires_at)
    values(${lit(restaurant(1))},${lit(user(1))},'0',current_date,'42',1,array[${lit(table(5))}]::uuid[],${lit(booking(1))},clock_timestamp()+interval '60 seconds') on conflict do nothing;`);
  const structure=()=>db.ok("select count(*) from pg_attribute where attrelid in ('private.express_occupant_confirmation'::regclass,'private.express_installed_confirmation'::regclass,'private.express_placement_confirmation'::regclass,'public.placement_events'::regclass) and attnum>0 and not attisdropped");
  const closed=async()=>{
   for(const signature of ['public.express_seat_v1(text,uuid,text,uuid,jsonb)','public.express_walkin_v2(text,uuid[],integer,text,text,uuid)',
    'public.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text)','public.quick_release_v1(uuid,uuid,uuid[],boolean)',
    'public.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid)','private.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid)',
    'public.express_first_seat_v1(text,uuid,text,uuid,uuid)','private.express_first_seat_v1(text,uuid,text,uuid,uuid)'])
    assert.equal(await db.ok(`select to_regprocedure(${lit(signature)}) is not null and not has_function_privilege('authenticated',${lit(signature)},'execute') and not has_function_privilege('anon',${lit(signature)},'execute')`),'t',signature);
   const removed=(await db.snapshot(1)).capabilities;
   assert.deepEqual([removed.quick_release,removed.express_service,removed.express_service_v2,removed.express_installed,removed.express_operations,removed.express_first_seat],[undefined,undefined,undefined,undefined,undefined,undefined]);
   // Server-side switch: a client that ignores the page switch (old cache, direct call) is refused by the server.
   for(const role of ['authenticated','anon']){
    for(const call of [`select public.express_placement_v3('0','seat',${lit(booking(1))},array[${lit(table(5))}]::uuid[],'[]'::jsonb,false,null,null)`,
     `select public.express_first_seat_v1('0',${lit(booking(1))},'reserved',gen_random_uuid(),${lit(table(5))})`]){
     const direct=await db.sql(db.ctx(1,call,role));
     assert.notEqual(direct.code,0);assert.match(direct.stderr,/permission denied|42501/,role+' : '+call.slice(7,40));
    }
   }
   assert.equal(await confirmations(),'0/0/0','confirmations temporaires purgées');
   const fallback=await db.sql(db.ctx(1,`select public.apply_smart_placement_v3(${lit('00000000-0000-4000-8000-000000000000')},'[]'::jsonb)`));
   assert.doesNotMatch(fallback.stderr,/permission denied|42501/);
  };

  // 6. DÉSACTIVATION ×2 : Coup de feu fermé, mode complet v3 rétabli, correctif #292 conservé, rien supprimé.
  const kept=await counts(),columns=await structure();
  assert.ok(Number(kept.split('/')[2])>0,'journal de placement attendu non vide après les scénarios');
  await seedConfirmations();
  assert.equal(await confirmations(),'2/1/1');
  for(let attempt=0;attempt<2;attempt++){const result=await asAdmin(disable);assert.equal(result.code,0,result.stderr);}
  await closed();
  assert.deepEqual([await counts(),await structure()],[kept,columns],'réservations, affectations et historique inchangés (contenu compris)');
  assert.equal(await hash(placementSignature),known[placementSignature].prod);
  assert.equal(await hash('public.service_sync_state_v1()'),known['public.service_sync_state_v1()'].prod);
  assert.equal(await hash(confirmSignature),known[confirmSignature].lot[0],'#292 conservé par la désactivation');
  assert.equal(await definition(confirmSignature),realDev);
  assert.deepEqual(await behaviour(db),LOT_BEHAVIOUR,'désactivation : comportement #292 conservé');
  console.log('PASS désactivation ×2 côté serveur (indépendante de l\'interrupteur de la page) : capacités retirées dont express_operations et express_first_seat, express_* fermées, confirmations temporaires purgées, RPC fermées, placement v3 et synchronisation PROD rétablis, #292 conservé, données et structures conservées');

  // 7. Réinstallation après désactivation, puis RESTAURATION COMPLÈTE ×2 : catalogue préexistant identique à l'état PROD d'origine.
  {const result=await asAdmin(migration);assert.equal(result.code,0,result.stderr);}
  assert.equal(verdict(await postflight(),'9 synthèse')[2],'CONFORME');
  const keptBeforeRestore=await counts();
  await seedConfirmations();
  for(let attempt=0;attempt<2;attempt++){const result=await asAdmin(restore);assert.equal(result.code,0,result.stderr);}
  await closed();
  assert.deepEqual(await preexisting(),pristine,'restauration complète : toutes les fonctions préexistantes identiques à PROD (corps, droits, propriétaire, commentaire)');
  assert.deepEqual([await counts(),await structure()],[keptBeforeRestore,columns]);
  assert.equal(verdict(await preflight(),'Z synthèse')[2],'GO');
  assert.equal(await definition(confirmSignature),realProd,'restauration = définition PROD réelle 6d2361e6, octet pour octet');
  assert.deepEqual(await behaviour(db),PROD_BEHAVIOUR,'restauration : comportement PROD d\'origine');
  console.log('PASS restauration complète ×2 : 100 % des fonctions préexistantes revenues à la définition PROD, objets du lot fermés, données conservées');

  // 8. Restauration refusée si une définition a dérivé ; réinstallation après restauration complète.
  const fixedState=await definition(confirmSignature);
  await db.ok(`do $t$begin execute replace(pg_get_functiondef(${lit(confirmSignature)}::regprocedure),'begin','begin -- dérive'); end$t$;`);
  const drift=await asAdmin(restore);
  assert.notEqual(drift.code,0);assert.match(drift.stderr,/confirm_reservation inconnue/);
  await db.ok(fixedState);
  assert.deepEqual(await preexisting(),pristine);
  {const result=await asAdmin(migration);assert.equal(result.code,0,result.stderr);}
  assert.equal(verdict(await postflight(),'9 synthèse')[2],'CONFORME');
  console.log('PASS restauration refusée sur dérive, puis réinstallation après restauration complète : postflight conforme');
 }finally{await db.stop();}
})().catch(error=>{console.error(error);process.exitCode=1;});
