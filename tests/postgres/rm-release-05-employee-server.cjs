'use strict';
// RM-RELEASE-05-EMPLOYEE-SERVER — socle serveur profils employés / rangs / PIN.
// Cluster PostgreSQL jetable en socket Unix uniquement, données entièrement fictives,
// aucune base hébergée. Requiert PostgreSQL (initdb) local et node-postgres (pg).
// Exemple : NODE_PATH=/chemin/outils/node_modules node tests/postgres/rm-release-05-employee-server.cjs
const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
const {spawnSync}=require('node:child_process');
const assert=require('node:assert/strict');
const {Client}=require('pg');
const root=path.resolve(__dirname,'../..');
const bin=[process.env.RMOPS_PG_BIN,...['17','16','15'].map(v=>'/usr/lib/postgresql/'+v+'/bin')]
  .filter(Boolean).find(d=>fs.existsSync(path.join(d,'initdb')));
assert.ok(bin,'PostgreSQL local introuvable (initdb)');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'rm-employee-'));
fs.chmodSync(tmp,0o777);
const asRoot=process.getuid&&process.getuid()===0;
const sh=cmd=>{const r=spawnSync(asRoot?'su':'/bin/sh',asRoot?['postgres','-s','/bin/sh','-c',cmd]:['-c',cmd],{encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);};
const id=(g,n)=>g+'0000000-0000-4000-8000-'+String(n).padStart(12,'0');
const RA=id(1,1), RB=id(1,2), clients=[];
const readFile=p=>fs.readFileSync(path.resolve(root,p),'utf8');
const PROPOSAL='supabase/proposals/rm-release-05-employee/employee-server-v1.PROPOSAL.sql';
const ROLLBACK='supabase/proposals/rm-release-05-employee/employee-server-v1.ROLLBACK.sql';
let passed=0;
const step=async(name,fn)=>{await fn();passed++;console.log('PASS '+name);};

async function connect(who) {
  const c=new Client({host:tmp,port:5432,database:'postgres',user:'postgres'});
  await c.connect(); clients.push(c);
  if (who) {
    await c.query('set role authenticated');
    await c.query("select set_config('request.jwt.claim.sub',$1,false)",[id(2,who)]);
  }
  return c;
}
const deny=(promise,code)=>assert.rejects(promise,e=>e.code===code,'attendu '+code);
const one=async(c,sql,args=[])=>(await c.query(sql,args)).rows[0].v;
const open=(c,emp,pin)=>one(c,'select public.employee_open_session_v1($1,$2) as v',[emp,pin]);
const rights=(c,tok)=>one(c,'select public.employee_rights_v1($1) as v',[tok]);
const arrivals=(c,tok,scope)=>one(c,'select public.employee_service_arrivals_v1($1,$2) as v',[tok,scope]);
const saveProfile=(c,tok,emp,name,role,pin)=>one(c,'select public.employee_save_profile_v1($1,$2,$3,$4,$5) as v',[tok,emp,name,role,pin]);
const assignRank=(c,tok,emp,day,key,rank)=>c.query('select public.employee_assign_rank_v1($1,$2,$3,$4,$5)',[tok,emp,day,key,rank]);
const DENIED={ok:false,code:'denied'};

async function run() {
  let started=false;
  try {
    sh(`${bin}/initdb -D ${tmp}/data -A trust -U postgres`);
    sh(`${bin}/pg_ctl -D ${tmp}/data -l ${tmp}/log -w -o "-c listen_addresses='' -c unix_socket_directories=${tmp} -c fsync=off -p 5432" start`);
    started=true;
    const su=await connect();
    await su.query(readFile('tests/postgres/fixture.sql'));
    await su.query('create schema if not exists extensions; grant usage on schema extensions to anon, authenticated');
    for (const f of ['tests/postgres/seed.sql',
      'supabase/migrations/20261210104127_rm_livefloor_persistence_dev.sql',
      'supabase/migrations/20261215084000_rm_livefloor_service_ranks_dev.sql',PROPOSAL]) await su.query(readFile(f));

    const post=await connect(1), post2=await connect(2), reception=await connect(3), postB=await connect(4);

    await step('désactivé par défaut : refus 55000, aucun droit accordé',async()=>{
      await deny(post.query('select public.employee_profiles_v1()'),'55000');
      await deny(open(post,id(9,1),'4826'),'55000');
      await deny(saveProfile(post,null,null,'Sam Fictif','manager','4826'),'55000');
    });
    await su.query('insert into private.employee_module values($1,true),($2,true)',[RA,RB]);

    await step('Réception hôtel et compte anonyme refusés (droits existants inchangés)',async()=>{
      await deny(reception.query('select public.employee_profiles_v1()'),'42501');
      await deny(open(reception,id(9,1),'4826'),'42501');
      const anon=await connect(); await anon.query('set role anon');
      await deny(anon.query('select public.employee_profiles_v1()'),'42501');
    });

    let mgrTok, mgr, host, lea, hugo, zoe;
    await step('amorçage : un seul premier Responsable, codes triviaux refusés',async()=>{
      await deny(saveProfile(post,null,null,'Sam Fictif','server','4826'),'42501');
      await deny(saveProfile(post,null,null,'Sam Fictif','manager','1111'),'22023');
      await deny(saveProfile(post,null,null,'Sam Fictif','manager','1234'),'22023');
      mgr=await saveProfile(post,null,null,'Sam Fictif','manager','4826');
      await deny(saveProfile(post,null,null,'Autre Fictif','manager','4827'),'42501');
      const r=await open(post,mgr,'4826'); assert.equal(r.ok,true); mgrTok=r.session.token;
      assert.match(mgrTok,/^[0-9a-f]{64}$/);
      assert.deepEqual(r.rights.scopes,['all']);
      assert.equal(r.rights.can.manageEmployees,true); assert.equal(r.rights.can.servicePortfolio,true);
      assert.equal(r.rights.rank,null);
      host=await saveProfile(post,mgrTok,null,'Noa Test','host','5937');
      lea=await saveProfile(post,mgrTok,null,'Léa Exemple','server','7148');
      hugo=await saveProfile(post,mgrTok,null,'Hugo Démo','server','2690');
      zoe=await saveProfile(post,mgrTok,null,'Zoé Repli','server','3816');
    });

    // Service courant déterminé par le serveur, rangs persistés réutilisés (aucune copie).
    const svc=(await su.query('select service_day::text as service_day, service_key from private.employee_service_at($1,now())',[RA])).rows[0];
    const day=svc.service_day, key=svc.service_key;
    const t=n=>id(4,n);
    const sections=[{id:'rank-l',name:'Léa',color:'#e9b872',tables:[t(1),t(2)]},
      {id:'rank-h',name:'Hugo',color:'#9cc8b6',tables:[t(3),t(4)]}];
    await su.query('insert into public.live_floor_service_ranks values($1,$2,$3,1,$4)',[RA,day,key,JSON.stringify(sections)]);
    await su.query(`update public.reservations r set starts_at=w.starts_at+interval '30 minutes', ends_at=w.starts_at+interval '120 minutes'
      from private.employee_service_window($1,$2,$3) w`,[RA,day,key]);

    await step('affectation de rang : Responsable uniquement, rang du service obligatoire',async()=>{
      await deny(assignRank(post,mgrTok,lea,day,key,'rank-inconnu'),'22023');
      await deny(assignRank(post,mgrTok,host,day,key,'rank-l'),'42501');
      await assignRank(post,mgrTok,lea,day,key,'rank-l');
      await assignRank(post,mgrTok,hugo,day,key,'rank-h');
      const n=await one(su,'select count(*)::int as v from private.employee_rank_assignments');
      assert.equal(n,2);
      const list=await one(post,'select public.employee_profiles_v1() as v');
      const l=list.find(p=>p.id===lea);
      assert.deepEqual([l.rankName,l.rankColor,l.roleLabel],['Léa','#e9b872','Serveur·se']);
      assert.ok(!JSON.stringify(list).match(/pin|hash|attempt|locked/i),'aucun état sensible dans la liste');
    });

    let leaTok, hugoTok, hostTok;
    await step('serveur : uniquement les dossiers de son rang',async()=>{
      const r=await open(post,lea,'7148'); leaTok=r.session.token;
      assert.deepEqual(r.rights.scopes,['mine']); assert.equal(r.rights.defaultScope,'mine');
      assert.deepEqual(r.rights.rank,{id:'rank-l',name:'Léa',color:'#e9b872'});
      assert.equal(r.rights.can.editLayout,false); assert.equal(r.rights.can.manageEmployees,false);
      assert.deepEqual(r.rights.service,{day,key});
      const mine=await arrivals(post,leaTok,'mine');
      assert.deepEqual(mine.map(a=>a.id).sort(),[id(5,1),id(5,2)]);
      assert.ok(mine.every(a=>JSON.stringify(a.rankIds)==='["rank-l"]'));
      await deny(arrivals(post,leaTok,'all'),'42501');
      hugoTok=(await open(post,hugo,'2690')).session.token;
      assert.deepEqual((await arrivals(post,hugoTok,'mine')).map(a=>a.id).sort(),[id(5,3),id(5,4)]);
    });

    await step('accueil restaurant : opérations du service, sans administration ni autre établissement',async()=>{
      const r=await open(post,host,'5937'); hostTok=r.session.token;
      assert.deepEqual(r.rights.scopes,['all']);
      assert.equal(r.rights.can.walkIn,true); assert.equal(r.rights.can.manageEmployees,false);
      const all=await arrivals(post,hostTok,'all');
      assert.deepEqual(all.map(a=>a.id).sort(),[1,2,3,4].map(n=>id(5,n)));
      assert.ok(!all.some(a=>a.id===id(5,9)),'jamais de dossier de l’établissement B');
      await deny(arrivals(post,hostTok,'mine'),'42501');
    });

    await step('pas de droits admin sur un poste serveur ni accueil',async()=>{
      for (const tok of [leaTok,hostTok]) {
        await deny(saveProfile(post,tok,null,'Intrus Fictif','manager','8402'),'42501');
        await deny(assignRank(post,tok,lea,day,key,'rank-h'),'42501');
        await deny(post.query('select public.employee_revoke_v1($1,$2)',[tok,hugo]),'42501');
      }
    });

    await step('jeton lié au compte Auth et à l’établissement',async()=>{
      await deny(rights(post2,leaTok),'42501');          // autre poste, même établissement
      await deny(rights(postB,leaTok),'42501');          // autre établissement
      assert.deepEqual(await open(postB,lea,'7148'),DENIED); // profil d’un autre établissement
      await deny(rights(post,'abc'),'42501');
      await deny(rights(post,'0'.repeat(64)),'42501');
    });

    await step('PIN faux : retour générique, verrouillage après 5 essais',async()=>{
      for (let i=0;i<4;i++) assert.deepEqual(await open(post,zoe,'9999'),DENIED);
      assert.deepEqual(await open(post,id(9,9),'3816'),DENIED);   // profil inconnu : même réponse
      assert.deepEqual(await open(post,zoe,'38a6'),DENIED);       // format invalide : même réponse
      assert.equal((await su.query('select locked_until from private.employee_profiles where id=$1',[zoe])).rows[0].locked_until!==null,true);
      assert.deepEqual(await open(post,zoe,'3816'),DENIED,'bon code refusé pendant le verrouillage');
      await su.query(`update private.employee_profiles set locked_until=now()-interval '1 second' where id=$1`,[zoe]);
      await su.query('update private.employee_post_throttle set failures=0');
      assert.equal((await open(post,zoe,'3816')).ok,true);
    });

    await step('essais concurrents comptés atomiquement',async()=>{
      const conns=await Promise.all([1,2,3,4,5,6,7].map(()=>connect(2)));
      const res=await Promise.all(conns.map(c=>open(c,hugo,'0000')));
      assert.ok(res.every(r=>JSON.stringify(r)===JSON.stringify(DENIED)));
      const p=(await su.query('select failed_attempts,locked_until from private.employee_profiles where id=$1',[hugo])).rows[0];
      assert.ok(p.locked_until!==null,'verrouillé');
      assert.equal(p.failed_attempts,0,'compteur remis à zéro au verrouillage, 2 essais ignorés pendant le verrou');
      assert.equal(await one(su,'select failures as v from private.employee_post_throttle where auth_user=$1',[id(2,2)]),7);
      await su.query('update private.employee_profiles set locked_until=null where id=$1',[hugo]);
    });

    await step('limitation par poste : 10 échecs bloquent même un bon code',async()=>{
      for (let i=0;i<3;i++) await open(post2,id(9,9),'1357');
      assert.deepEqual(await open(post2,host,'5937'),DENIED);
      await su.query(`update private.employee_post_throttle set window_start=now()-interval '16 minutes' where auth_user=$1`,[id(2,2)]);
      assert.equal((await open(post2,host,'5937')).ok,true);
    });

    await step('repli : serveur sans rang ou rang supprimé => aucune donnée',async()=>{
      const z=await open(post,zoe,'3816');
      assert.deepEqual(z.rights.scopes,[]); assert.equal(z.rights.defaultScope,null);
      assert.ok(Object.values(z.rights.can).every(v=>v===false));
      await deny(arrivals(post,z.session.token,'mine'),'42501');
      await su.query(`update public.live_floor_service_ranks set sections=$1, revision=2`,[JSON.stringify([sections[0]])]);
      const h=await rights(post,hugoTok);
      assert.equal(h.rank,null); assert.deepEqual(h.scopes,[]);
      await deny(arrivals(post,hugoTok,'mine'),'42501');
      await su.query(`update public.live_floor_service_ranks set sections=$1, revision=3`,[JSON.stringify(sections)]);
    });

    await step('révocation, fermeture, expiration, compte Auth désactivé',async()=>{
      await post.query('select public.employee_revoke_v1($1,$2)',[mgrTok,lea]);
      await deny(rights(post,leaTok),'42501');
      assert.deepEqual(await open(post,lea,'7148'),DENIED);
      assert.ok(!(await one(post,'select public.employee_profiles_v1() as v')).some(p=>p.id===lea));
      await post.query('select public.employee_close_session_v1($1)',[hostTok]);
      await deny(rights(post,hostTok),'42501');
      await su.query(`update private.employee_sessions set expires_at=now()-interval '1 second' where employee_id=$1 and revoked_at is null`,[hugo]);
      await deny(rights(post,hugoTok),'42501');
      await su.query('update public.staff_profiles set active=false where user_id=$1',[id(2,1)]);
      await deny(rights(post,mgrTok),'42501');
      await su.query('update public.staff_profiles set active=true where user_id=$1',[id(2,1)]);
      // Changement de code : sessions ouvertes révoquées.
      const tok=(await open(post,hugo,'2690')).session.token;
      await saveProfile(post,mgrTok,hugo,'Hugo Démo','server','6024');
      await deny(rights(post,tok),'42501');
      assert.deepEqual(await open(post,hugo,'2690'),DENIED);
    });

    await step('service après minuit et fenêtres de service',async()=>{
      const at=async ts=>(await su.query(`select service_day::text d, service_key k, ends_at from private.employee_service_at($1,$2::timestamptz)`,[RA,ts])).rows[0];
      const night=await at('2026-12-18 00:30:00 Europe/Paris');
      assert.deepEqual([night.d,night.k],['2026-12-17','dinner']);
      assert.equal(night.ends_at.toISOString(),'2026-12-18T04:00:00.000Z');
      assert.equal((await at('2026-12-18 04:59:00 Europe/Paris')).d,'2026-12-17');
      assert.deepEqual(Object.values(await at('2026-12-18 05:00:00 Europe/Paris')).slice(0,2),['2026-12-18','lunch']);
      assert.equal((await at('2026-12-18 13:00:00 Europe/Paris')).k,'lunch');
      assert.equal((await at('2026-12-18 20:00:00 Europe/Paris')).k,'dinner');
      const exp=await one(su,`select bool_and(expires_at<=(private.employee_service_window(restaurant_id,service_day,service_key)).ends_at
        and expires_at<=created_at+interval '8 hours') as v from private.employee_sessions`);
      assert.equal(exp,true);
    });

    await step('hachage non exposé, jetons jamais stockés en clair, aucune fonction appelable en GET',async()=>{
      await deny(post.query('select * from private.employee_profiles'),'42501');
      await deny(post.query('select * from private.employee_sessions'),'42501');
      await deny(post.query('select private.employee_session_ctx($1)',[mgrTok]),'42501');
      assert.ok((await one(su,`select bool_and(pin_hash like '$2a$10$%') as v from private.employee_profiles`)));
      const leak=await one(su,`select count(*)::int as v from private.employee_sessions s where s::text like '%'||$1||'%'`,[mgrTok]);
      assert.equal(leak,0);
      const vol=await one(su,`select array_agg(p.proname::text order by p.proname) filter (where p.provolatile<>'v') as v
        from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'employee\\_%'`);
      assert.equal(vol,null);
      const anonExec=await one(su,`select count(*)::int as v from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname in ('public','private') and p.proname like 'employee\\_%' and has_function_privilege('anon',p.oid,'execute')`);
      assert.equal(anonExec,0);
    });

    // PREUVE du blocage d'activation : la session employé ne restreint que ce module.
    let directRows=0;
    await step('preuve : le compte fb_admin du poste garde la lecture directe hors module (activation bloquée)',async()=>{
      const tok=(await open(post,zoe,'3816')).session.token; // serveur sans rang : 0 dossier via le module
      await deny(arrivals(post,tok,'mine'),'42501');
      const r=await post.query('select count(*)::int as n from public.reservations');
      directRows=r.rows[0].n;
      assert.ok(directRows>=4,'lecture directe toujours possible : le module ne peut pas être activé seul');
    });

    await step('retour arrière sans perte (rangs, réservations, comptes intacts)',async()=>{
      const before=await one(su,`select jsonb_build_object('r',(select count(*) from public.reservations),
        'ranks',(select jsonb_agg(sections) from public.live_floor_service_ranks),
        'staff',(select count(*) from public.staff_profiles)) as v`);
      await su.query(readFile(ROLLBACK));
      const after=await one(su,`select jsonb_build_object('r',(select count(*) from public.reservations),
        'ranks',(select jsonb_agg(sections) from public.live_floor_service_ranks),
        'staff',(select count(*) from public.staff_profiles)) as v`);
      assert.deepEqual(after,before);
      const left=await one(su,`select count(*)::int as v from pg_class c join pg_namespace n on n.oid=c.relnamespace
        where n.nspname='private' and c.relname like 'employee\\_%'`);
      assert.equal(left,0);
      const fns=await one(su,`select count(*)::int as v from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname in ('public','private') and p.proname like 'employee\\_%'`);
      assert.equal(fns,0);
      await su.query(readFile(PROPOSAL)); // ré-application idempotente après retour arrière
    });
    console.log(`OK ${passed} scénarios — lecture directe hors module observée : ${directRows} réservations (blocage d'activation).`);
  } finally {
    await Promise.all(clients.map(c=>c.end().catch(()=>{})));
    if (started) sh(`${bin}/pg_ctl -D ${tmp}/data -m immediate stop`);
    fs.rmSync(tmp,{recursive:true,force:true});
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
