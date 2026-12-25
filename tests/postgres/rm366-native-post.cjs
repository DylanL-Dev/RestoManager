'use strict';
// RM-366 — disposable PostgreSQL fixture only; no hosted DSN, credentials or network.
const assert=require('node:assert/strict');
const {employeeDatabase,token,hash,hex,manager,receiver,venue,otherVenue,station,guest,lit}=require('./rm-employee-service-support.cjs');
const {uid}=require('./rm012-support.cjs');
const project='supabase/proposals/rm-release-05-employee-isolation/';
const proposal=project+'employee-native-post-v1.PROPOSAL.sql';
const rollback=project+'employee-native-post-v1.ROLLBACK.sql';
const otherManager=uid(55);
const schema='employee_isolation_private';
const denial={ok:false,code:'denied'};
const exhausted={ok:false,code:'no_station'};
const limited={ok:false,code:'pairing_rate_limited'};
const pass=name=>console.log('PASS '+name);
const v1=schema+'.manage(uuid,text,uuid,text,text,text,bytea)';
const v2=schema+'.manage(uuid,text,uuid,text,text,text,bytea,text)';
const redeem=schema+'.redeem_post(bytea)',open=schema+'.open_session(bytea,uuid,bytea)';
const nativeHash=raw=>hash('rm366-native-v1:'+raw);
const expected={v1:'8069a02486b3063a7a5ea1f6157fb818',v2:'6f54bc45170fe642315901aa1d9fe89e',redeem:'51bc386d6f4a341f530332a1a3a72c81',open:'643e6c8042cc4f19bb53396795e639ce'};
(async()=>{
  const db=await employeeDatabase();
  try {
    const d=db.database;
    const manage=(op,f={},actor=manager)=>d.manage(actor,op,f.id??null,f.name??null,f.rank??null,f.address??null,f.proof??null,f.role??null);
    const list=actor=>manage('list',{},actor);
    const metadata=()=>db.json(`select jsonb_build_object(
      'functions',(select jsonb_agg(jsonb_build_array(oid,proowner,proacl::text,prosecdef,proconfig::text) order by oid) from pg_proc
        where oid in (${lit(v1)}::regprocedure,${lit(v2)}::regprocedure,${lit(redeem)}::regprocedure,${lit(open)}::regprocedure)),
      'tables',(select jsonb_agg(jsonb_build_array(oid,relowner,relacl::text,relrowsecurity,relforcerowsecurity) order by oid) from pg_class where oid in
        (${lit(schema+'.employee_module')}::regclass,${lit(schema+'.employee_post_identities')}::regclass,${lit(schema+'.employee_post_pool')}::regclass,
         ${lit(schema+'.employee_sessions')}::regclass,${lit(schema+'.employee_claims')}::regclass,${lit(schema+'.employee_actions')}::regclass)))`);
    const exactHashes=()=>db.json(`select jsonb_build_object('v1',md5(pg_get_functiondef(${lit(v1)}::regprocedure)), 'v2',md5(pg_get_functiondef(${lit(v2)}::regprocedure)), 'redeem',md5(pg_get_functiondef(${lit(redeem)}::regprocedure)), 'open',md5(pg_get_functiondef(${lit(open)}::regprocedure)))`);
    // Fixture source bodies were compared byte-for-byte to the observed hosted definitions.
    // NEVER substitute computed hashes for the expected guard. Fail if the fixture differs.
    assert.deepEqual(await exactHashes(),expected,'exact PostgreSQL function baseline required');
    const before=await metadata();
    // Load only the exact existing #395 calendar function into the isolated historical fixture.
    const releaseSource=require('node:fs').readFileSync(require('node:path').resolve(__dirname,'../..','supabase/proposals/rm-service-rooms/full-release.PROPOSAL.sql'),'utf8');
    const calendar=releaseSource.match(/create function private\.rm384_shift_window_v1\([\s\S]*?\$window\$;/i);
    assert.ok(calendar,'exact #395 helper source present');
    await db.ok(calendar[0]);
    assert.equal(await db.ok("select md5(pg_get_functiondef('private.rm384_shift_window_v1(uuid,date,text)'::regprocedure))"),'a071e55f2eb32b7dca5fa6f266bbef74');
    await db.enable();
    await db.ok(`insert into auth.users(id) values(${lit(otherManager)});
      insert into public.staff_profiles(user_id,restaurant_id,display_name,role,active) values
         (${lit(otherManager)},${lit(otherVenue)},'Autre responsable synthétique','fb_admin',true);
      update ${schema}.employee_module set enabled=true where restaurant_id=${lit(otherVenue)};`);
    const pin=token(), otherPin=token();
    assert.deepEqual(await manage('create-profile',{name:'Serveur synthétique',proof:pin,role:'server'}),{ok:true});
    assert.deepEqual(await manage('create-profile',{name:'Autre accueil',proof:otherPin,role:'host'},otherManager),{ok:true});
    const initial=await list(manager);
    const employee=initial.profiles.find(p=>p.name==='Serveur synthétique');
    const otherEmployee=(await list(otherManager)).profiles.find(p=>p.name==='Autre accueil');
    assert(employee && otherEmployee);
    assert.deepEqual(await manage('assign-rank',{id:employee.id,rank:'rang-a',address:initial.service.day+':'+initial.service.key}),{ok:true});
    assert.equal(initial.available,2);
    const old=await manage('enroll',{name:'Legacy avant migration'});
    const paired=await d.pair(hash(old.pairCode)); assert.equal(paired.ok,true);
    const oldPost=hash(paired.credential);
    const oldSession=await d.open(oldPost,employee.id,pin); assert.equal(oldSession.ok,true);
    const oldToken=hash(oldSession.session.token);
    const priorSnapshot=await d.snapshot(oldPost,oldToken); assert.equal(priorSnapshot.ok,true);
    const reservation=priorSnapshot.reservations.find(r=>r.id===guest(1));assert(reservation);
    assert.deepEqual(await d.action(oldPost,oldToken,'accompany',reservation.id,reservation.version),{ok:true});
    const history=await db.ok(`select count(*) from ${schema}.employee_actions where post_id=${lit(station(1))}`);
    assert.equal(history,'1');
    await db.apply(proposal);
    assert.deepEqual(await metadata(),before);
    assert.equal(await db.ok(`select count(*) from ${schema}.employee_post_identities where post_origin='legacy_auth' and legacy_auth_user=auth_user and native_issued_at is null`),'1');
    assert.equal(await db.ok(`select count(*) from ${schema}.employee_module where autonomous_enroll_per_hour is not null`),'0');
    assert.equal((await d.snapshot(oldPost,oldToken)).ok,true);
    let status=await list(manager);
    assert.equal(status.available,1);assert.equal(status.canEnroll,true);assert.equal(status.autonomousEnrollment,false);
    const futureDay=await db.ok("select ((clock_timestamp() at time zone 'Europe/Paris')::date+1)::text");
    const futureAddress=futureDay+':dinner';
    const currentAddress=initial.service.day+':'+initial.service.key;
    // Ranks only exist after a real persisted service-specific plan; never synthesize from template.
    let plan=await manage('list',{address:futureAddress});
    assert.deepEqual(plan.service,{day:futureDay,key:'dinner',open:true});
    assert.deepEqual(plan.ranks,[]);
    await db.ok(`insert into public.live_floor_service_ranks(restaurant_id,service_day,service_key,revision,sections)
      values(${lit(venue)},${lit(futureDay)},'dinner',1,jsonb_build_array(jsonb_build_object('id','rang-futur','name','Rang futur','color','#112233','tables',jsonb_build_array('40000000-0000-4000-8000-000000000021'))));`);
    plan=await manage('list',{address:futureAddress});
    assert.deepEqual(plan.ranks.map(r=>r.id),['rang-futur']);
    assert.deepEqual((await manage('list',{address:futureAddress},otherManager)).ranks,[]);
    assert.deepEqual(await manage('list',{address:futureAddress},receiver),denial);
    assert.deepEqual(await manage('assign-rank',{id:employee.id,rank:'rang-a',address:futureAddress}),denial);
    assert.deepEqual(await manage('assign-rank',{id:otherEmployee.id,rank:'rang-futur',address:futureAddress}),denial);
    assert.deepEqual(await manage('assign-rank',{id:employee.id,rank:'rang-futur',address:futureAddress}),{ok:true});
    assert.equal((await manage('list',{address:futureAddress})).profiles.find(p=>p.id===employee.id).rank,'rang-futur');
    assert.equal((await manage('list',{address:currentAddress})).profiles.find(p=>p.id===employee.id).rank,'rang-a');
    assert.equal(await db.ok(`select count(*) from ${schema}.employee_claims where token_hash=${hex(oldToken)}`),'1','planning future rank never cancels active claim');
    const weekday=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'][new Date(futureDay+'T12:00:00Z').getUTCDay()];
    await db.ok(`update public.restaurant_hours set weekly_schedule=jsonb_set(weekly_schedule,array[${lit(weekday)},'dinner','enabled'],'false'::jsonb) where restaurant_id=${lit(venue)}`);
    plan=await manage('list',{address:futureAddress});
    assert.deepEqual(plan.service,{day:futureDay,key:'dinner',open:false});assert.deepEqual(plan.ranks,[]);
    assert.deepEqual(await manage('assign-rank',{id:employee.id,rank:'rang-futur',address:futureAddress}),denial);
    await db.ok(`update public.restaurant_hours set weekly_schedule=jsonb_set(weekly_schedule,array[${lit(weekday)},'dinner','enabled'],'true'::jsonb) where restaurant_id=${lit(venue)}`);
    const pastDay=await db.ok("select ((clock_timestamp() at time zone 'Europe/Paris')::date-2)::text");
    assert.deepEqual(await manage('list',{address:pastDay+':dinner'}),denial);
    assert.deepEqual(await manage('list',{address:'2026-02-31:dinner'}),denial);
    assert.equal((await d.snapshot(oldPost,oldToken)).ok,true);
    pass('préparer rang du service réel, fermeture, tenant, aucun rang fictif ni effet sur prise en charge active');
    await db.apply(rollback);
    assert.deepEqual(await exactHashes(),expected);
    assert.deepEqual(await metadata(),before);
    assert.equal((await d.snapshot(oldPost,oldToken)).ok,true);
    await db.apply(proposal);
    assert.deepEqual(await metadata(),before);
    pass('migration inactive, backfill legacy, droits et session préservés, rollback avant natif puis réapplication');

    const second=await manage('enroll',{name:'Legacy après migration'});
    assert.equal(second.ok,true);assert.equal(second.postOrigin,'legacy_auth');assert.equal((await d.pair(nativeHash(second.pairCode))).ok,false,'legacy code cannot be redeemed on native origin');const secondPair=await d.pair(hash(second.pairCode));assert.equal(secondPair.ok,true);
    assert.equal((await d.pair(hash(second.pairCode))).ok,false,'code usage unique');
    assert.equal((await list(manager)).available,0);
    assert.equal((await list(manager)).canEnroll,false);
    assert.deepEqual(await manage('enroll',{name:'Inactif'}),exhausted);
    assert.deepEqual(await manage('enroll',{name:'Réception'},receiver),denial);
    // Exact legacy relationship must survive deletion of Auth user. A separate
    // audit journal survives; the session and its claim are cascaded as historically.
    await db.ok(`delete from auth.users where id=${lit(station(1))}`);
    assert.equal(await db.ok(`select count(*) from ${schema}.employee_post_identities where auth_user=${lit(station(1))}`),'0');
    assert.equal(await db.ok(`select count(*) from ${schema}.employee_post_pool where auth_user=${lit(station(1))}`),'0');
    assert.equal(await db.ok(`select count(*) from ${schema}.employee_sessions where auth_user=${lit(station(1))}`),'0');
    assert.equal(await db.ok(`select count(*) from ${schema}.employee_claims where token_hash=${hex(oldToken)}`),'0');
    assert.equal(await db.ok(`select count(*) from ${schema}.employee_actions where post_id=${lit(station(1))}`),history);
    assert.equal((await d.snapshot(oldPost,oldToken)).ok,false);
    assert.equal((await list(manager)).available,0);
    pass('pool historique, désactivation par défaut, code unique, cascade Auth legacy et journal conservé');

    // 1/hour is ONLY the disposable test policy, not production/default.
    await db.ok(`update ${schema}.employee_module set autonomous_enroll_per_hour=1 where restaurant_id=${lit(venue)}`);
    status=await list(manager);assert.equal(status.available,0);assert.equal(status.canEnroll,true);assert.equal(status.autonomousEnrollment,true);
    const repeatable=await db.json(`begin isolation level repeatable read;set local role rm_employee_isolation_service;
      select ${schema}.manage(${lit(manager)},'enroll',null,'Snapshot ancien',null,null,null,null::text);commit;`);
    assert.deepEqual(repeatable,denial);
    // Two separate psql processes; ensure a real overlap on established tenant lock.
    // Do not change lock code. Holding the lock through a third process makes both
    // enrollments queue on it; their Read Committed statements then see committed rows.
    const holding=db.sql(`begin;select pg_advisory_xact_lock(hashtextextended('restaurant-mutation-v1:'||${lit(venue)}::text,0));select 'held';select pg_sleep(6);commit;`);
    // Use database catalogue to positively identify holder and queued requests.
    let locked=false;
    for(let i=0;i<45;i++){
      const rows=await db.ok(`select count(*) from pg_stat_activity where pid<>pg_backend_pid() and state='active' and btrim(query) like 'select pg_sleep(6)%'`);
      if(Number(rows)>0){locked=true;break;}
      await new Promise(resolve=>setTimeout(resolve,30));
    }
    assert.equal(locked,true,'tenant lock fixture held');
    const pending=Promise.all([manage('enroll',{name:'Appareil A'}),manage('enroll',{name:'Appareil B'})]);
    let queued=false;
    for(let i=0;i<45;i++){
      const rows=await db.ok("select count(*) from pg_locks where locktype='advisory' and not granted");
      if(Number(rows)>=2){queued=true;break;}
      await new Promise(resolve=>setTimeout(resolve,30));
    }
    const both=await pending;
    assert.equal((await holding).code,0);
    assert.equal(queued,true,'both enroll calls waited on the held tenant lock');
    assert.equal(both.filter(x=>x.ok===true).length,1);
    assert.equal(both.filter(x=>x.code==='pairing_rate_limited').length,1);
    const winner=both.find(x=>x.ok===true);
    assert.match(winner.pairCode,/^[a-f0-9]{64}$/);assert.equal(winner.postOrigin,'native');
    assert.equal((await d.pair(hash(winner.pairCode))).ok,false,'native code cannot be redeemed by legacy hash');
    let native=await db.json(`select jsonb_build_object('id',p.auth_user,'legacy',p.legacy_auth_user,
       'native',p.post_origin,'expiry',p.pair_expires_at between clock_timestamp()+interval '9 minutes' and clock_timestamp()+interval '11 minutes',
       'hasAuth',exists(select from auth.users u where u.id=p.auth_user),'hashed',p.pair_hash=${hex(nativeHash(winner.pairCode))})
       from ${schema}.employee_post_identities p where p.restaurant_id=${lit(venue)} and p.post_origin='native'`);
    assert.equal(native.legacy,null);assert.equal(native.native,'native');assert.equal(native.expiry,true);assert.equal(native.hasAuth,false);assert.equal(native.hashed,true);
    assert.equal((await list(manager)).canEnroll,false);
    // Other tenant keeps its own legacy pool; stranger cannot touch native post.
    assert.equal((await list(otherManager)).available,1);
    assert.deepEqual(await manage('rotate-post',{id:native.id},otherManager),denial);
    assert.deepEqual(await manage('revoke-post',{id:native.id},otherManager),denial);
    await db.ok(`update ${schema}.employee_post_identities set pair_expires_at=clock_timestamp()-interval '1 second' where auth_user=${lit(native.id)}`);
    assert.equal((await d.pair(nativeHash(winner.pairCode))).ok,false);
    const rotated=await manage('rotate-post',{id:native.id});assert.equal(rotated.ok,true);assert.equal(rotated.postOrigin,'native');
    assert.equal((await d.pair(nativeHash(winner.pairCode))).ok,false);
    assert.equal((await d.pair(hash(rotated.pairCode))).ok,false,'wrong audience cannot consume rotated code');
    const rp=await d.pair(nativeHash(rotated.pairCode));assert.equal(rp.ok,true);
    assert.equal((await d.pair(nativeHash(rotated.pairCode))).ok,false);
    const post=nativeHash(rp.credential);
    assert.deepEqual(await d.profiles(hash(rp.credential)),[],'unscoped native post does not expose profiles');
    assert.equal((await d.open(hash(rp.credential),employee.id,pin)).ok,false,'unscoped native post cannot open');
    const users=await d.profiles(post);assert.deepEqual(users.map(p=>p.id),[employee.id]);
    assert.equal((await d.open(post,otherEmployee.id,otherPin)).ok,false);
    const session=await d.open(post,employee.id,pin);assert.equal(session.ok,true);
    const sessionToken=nativeHash(session.session.token);
    assert.equal((await d.snapshot(post,hash(session.session.token))).ok,false,'unscoped token denied');
    assert.equal((await d.snapshot(hash(rp.credential),sessionToken)).ok,false,'unscoped post denied');
    const view=await d.snapshot(post,sessionToken);assert.equal(view.ok,true);
    assert.deepEqual(view.tables.map(t=>t.label),['Table 21']);
    pass('concurrence natif, budget technique tenant, UUID sans Auth, pair hash usage unique, expiration/rotation et rang vérifié');

    // Preserve native identity/session and audit without deleting any data. A full
    // rollback after native allocation is forbidden even when allocation disabled.
    await db.ok(`update ${schema}.employee_module set autonomous_enroll_per_hour=null where restaurant_id=${lit(venue)}`);
    assert.equal((await list(manager)).canEnroll,false);
    assert.equal((await d.snapshot(post,sessionToken)).ok,true);
    assert.deepEqual(await manage('enroll',{name:'Blocage préservé'}),exhausted);
    const fs=require('node:fs'),path=require('node:path');
    const rejected=await db.sql(fs.readFileSync(path.resolve(__dirname,'../..',rollback),'utf8'));
    assert.notEqual(rejected.code,0);assert.match(rejected.stderr,/native posts already issued/);
    assert.equal((await d.snapshot(post,sessionToken)).ok,true);
    assert.deepEqual(await metadata(),before);

    // Re-enable fixture policy to prove revocation cannot free the hourly allowance.
    await db.ok(`update ${schema}.employee_module set autonomous_enroll_per_hour=1 where restaurant_id=${lit(venue)}`);
    assert.deepEqual(await manage('revoke-post',{id:native.id}),{ok:true});
    assert.equal((await d.snapshot(post,sessionToken)).ok,false);
    assert.equal((await d.profiles(post)).length,0);
    assert.deepEqual(await manage('rotate-post',{id:native.id}),denial);
    assert.deepEqual(await manage('enroll',{name:'Pas de contournement'}),limited);
    assert.equal(await db.ok(`select count(*) from ${schema}.employee_post_identities where auth_user=${lit(native.id)} and revoked_at is not null`),'1');
    // Move the issuance timestamp only in the synthetic fixture to simulate one
    // hour passing; a new identity may issue, but no revoked identity is recycled.
    await db.ok(`update ${schema}.employee_post_identities set native_issued_at=clock_timestamp()-interval '1 hour 1 second' where auth_user=${lit(native.id)}`);
    const next=await manage('enroll',{name:'Nouvel appareil'});assert.equal(next.ok,true);
    assert.equal(await db.ok(`select count(*) from ${schema}.employee_post_identities where restaurant_id=${lit(venue)} and post_origin='native'`),'2');
    assert.equal(await db.ok(`select count(*) from ${schema}.employee_post_identities where post_origin='native' and auth_user in (select id from auth.users)`),'0');
    for(const role of ['anon','authenticated','service_role','rm_employee_isolation_service']){
      assert.equal(await db.ok(`select has_table_privilege(${lit(role)},${lit(schema+'.employee_post_identities')},'SELECT')`),'f');
      assert.equal(await db.ok(`select has_table_privilege(${lit(role)},${lit(schema+'.employee_post_identities')},'INSERT')`),'f');
    }
    for(const role of ['anon','authenticated','service_role']){
      assert.equal(await db.ok(`select has_function_privilege(${lit(role)},${lit(v2)},'EXECUTE')`),'f');
    }
    assert.equal(await db.ok(`select has_function_privilege('rm_employee_isolation_service',${lit(v2)},'EXECUTE')`),'t');
    assert.deepEqual(await metadata(),before);
    assert.equal(await db.ok(`select count(*) from public.reservations where restaurant_id=${lit(venue)}`),'5');
    // Native-enabled venue with a spare legacy pool must never issue a legacy post.
    await db.ok(`update ${schema}.employee_module set autonomous_enroll_per_hour=1 where restaurant_id=${lit(otherVenue)}`);
    const independent=await manage('enroll',{name:'Appareil autre établissement'},otherManager);
    assert.equal(independent.postOrigin,'native');assert.equal((await list(otherManager)).available,1);
    assert.equal((await list(otherManager)).canEnroll,false,'native rate limit cannot fall back to legacy pool');
    assert.deepEqual(await manage('enroll',{name:'Essai plafond'},otherManager),limited);
    assert.deepEqual(await metadata(),before);
    pass('repli sans perte, rollback refusé après natif, révocation/limite technique, droits et réservations préservés');
  } finally {await db.stop();}
})().catch(error=>{console.error(error.stack||error.message);process.exitCode=1;});

