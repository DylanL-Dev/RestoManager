'use strict';
// LF-PIN-CAPACITY-01 : promesse de capacité et poste PIN, avec le catalogue final de DEV et la garde v3.
// Tout se joue dans un double de la base jetable ; la base de la suite appelante est rendue intacte.
const assert = require('node:assert/strict');
const {token,hash,lit,table,guest,venue,manager,root} = require('./rm-employee-service-support.cjs');
const scope = 'employee_isolation_private';
const proposals = 'supabase/proposals/';
const claimsContract = proposals+'rm-lf-ops-p0-accompagne/shared-claims-';
const guard = proposals+'rm-release-05-capacity/pin-install-guard-v3.';
const actSignature = `${scope}.act(bytea,bytea,text,uuid,uuid)`;
const nativeHash = raw => hash('rm366-native-v1:'+raw);
const ok = {ok:true}, conflict = {ok:false,code:'conflict'}, denied = {ok:false,code:'denied'};

async function withFinalPinCatalogue(db, run) {
  assert.match(db.container,/^rm012-tests-/,'double réservé aux bases jetables');
  const server = async sql => {
    const r = await db.docker(['exec','-i',db.container,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres'],sql);
    assert.equal(r.code,0,r.stderr);
  };
  await server('alter database rm012 rename to rm012_suite;\ncreate database rm012 template rm012_suite;');
  try {
    const present = name => db.ok(`select to_regclass(${lit(name)}) is not null`).then(value=>value==='t');
    if (!await present(scope+'.lf366_work_permissions')) {
      // Accompagne garde volontairement une projection de fixture : reprendre ici les deux définitions
      // réelles, puis rejouer #405. Prise en charge et révision sont remises à l'identique.
      if (await db.ok(`select md5(pg_get_functiondef('${scope}.snapshot_at(bytea,bytea,timestamptz)'::regprocedure))`) !== 'cd671ec70f4ef47f47f0fcc13c979f72') {
        const held = () => db.ok(`select coalesce(jsonb_agg(to_jsonb(c) order by reservation_id),'[]') from ${scope}.employee_claims c`);
        const claims = await held();
        await db.ok(`create schema fixture_twin;create table fixture_twin.claims as table ${scope}.employee_claims;
          create table fixture_twin.revisions as table public.restaurant_service_changes;
          delete from ${scope}.employee_claims;`);
        await db.ok(`select ${scope}.lf405_set_lab(${lit(venue)},false)`);
        await db.apply(claimsContract+'sync-marker.ROLLBACK.sql'); await db.apply(claimsContract+'v2.ROLLBACK.sql');
        await db.apply('tests/postgres/fixtures/lf366-snapshot-before405.sql');
        await db.apply('tests/postgres/fixtures/lf366-work-scope-before405.sql');
        await db.apply(claimsContract+'v2.PROPOSAL.sql'); await db.apply(claimsContract+'sync-marker.PROPOSAL.sql');
        await db.ok(`select ${scope}.lf405_set_lab(${lit(venue)},true)`);
        await db.ok(`insert into ${scope}.employee_claims select * from fixture_twin.claims;
          update public.restaurant_service_changes c set revision=r.revision from fixture_twin.revisions r where r.restaurant_id=c.restaurant_id;
          drop schema fixture_twin cascade;`);
        assert.equal(await held(),claims,'prises en charge remises à l’identique');
      }
      await db.apply(proposals+'rm-release-05-employee-isolation/employee-optional-ranks-v1.PROPOSAL.sql');
    }
    if (await db.ok("select to_regprocedure('private.rm_reception_state_v1(text,text,text)') is null")==='t') {
      const reception = require('node:fs').readFileSync(require('node:path').join(root,proposals+'rm-reception-370/reception-gateway-v1.PROPOSAL.sql'),'utf8');
      await db.ok(reception.slice(reception.indexOf('create function private.rm_reception_state_v1('),reception.indexOf('-- Consignes :')));
    }
    if (!await present('private.lfops_conflict_backup_v1'))
      await db.apply('supabase/migrations/20261228140000_lfops_deterministic_conflicts.sql');
    if (!await present(scope+'.lf366_walkin_receipts'))
      await db.apply(proposals+'rm-lf366-station-walkin/exterior-v1.PROPOSAL.sql');
    assert.equal(await db.ok(`select md5(pg_get_functiondef(${lit(actSignature)}::regprocedure))`),
      '4f997cc78a81572abd4aee75f15cfdd3','act final, identique à DEV');
    // Appartenances relevées sur DEV : la passerelle prend le rôle, postgres l'administre seulement.
    await db.ok(`grant rm_employee_isolation_service to rm_employee_gateway_login with admin false,inherit false,set true;
      grant rm_employee_isolation_service to postgres with admin true,inherit false,set false;`);
    await db.apply(guard+'PROPOSAL.sql');
    await run();
  } finally {
    await server(`drop database rm012 with (force);\nalter database rm012_suite rename to rm012;
      revoke rm_employee_isolation_service from rm_employee_gateway_login;
      revoke rm_employee_isolation_service from postgres;`);
  }
}

// Heures figées, sans dépendre de l'heure du lancement : la nuit est jouée à chaque exécution.
async function verifyPinCapacityNight(db, {staff}) {
  const id = guest(90), day = '2032-05-07', night = '2032-05-08';
  const freeze = at => db.ok(`set allow_system_table_mods=on;begin;${[['clock_timestamp','volatile'],['statement_timestamp','stable'],
    ['transaction_timestamp','stable'],['now','stable']].map(([name,volatility])=>`create or replace function pg_catalog.${name}()
      returns timestamptz language sql ${volatility} parallel safe return ${lit(at+' Europe/Paris')}::timestamptz;`).join('')}commit;`);
  await withFinalPinCatalogue(db, async () => {
    await freeze(day+' 22:00:00');
    await db.ok(`delete from public.reservations where restaurant_id=${lit(venue)};
      select ${scope}.lf405_set_lab(${lit(venue)},true);
      update private.rm_release05_qa_control set enabled=true where restaurant_id=${lit(venue)};`);
    assert.equal(await db.ok(`select enabled from private.rm_release05_qa_control where restaurant_id=${lit(venue)}`),'t');
    const api = db.database, pin = token(), manage = (op,name=null,proof=null,role=null) => api.manage(manager,op,null,name,null,null,proof,role);
    assert.deepEqual(await manage('create-profile','Accueil de nuit',pin,'host'),ok);
    const employee = (await manage('list')).profiles.find(p=>p.name==='Accueil de nuit').id;
    const post = nativeHash((await api.pair(nativeHash((await manage('enroll','Poste de nuit')).pairCode))).credential);
    const session = nativeHash((await api.open(post,employee,pin)).session.token);
    const version = () => db.ok(`select edit_version from public.reservations where id=${lit(id)}`);
    const act = async op => api.action(post,session,op,id,await version());
    const state = () => db.json(`select jsonb_build_object('dossier',to_jsonb(r),
      'tables',(select jsonb_agg(a.table_id) from public.reservation_tables a where a.reservation_id=r.id),
      'claims',(select jsonb_agg(to_jsonb(c)) from ${scope}.employee_claims c where c.reservation_id=r.id),
      'audit',(select count(*) from ${scope}.employee_actions x where x.reservation_id=r.id),
      'revision',(select revision from public.restaurant_service_changes where restaurant_id=r.restaurant_id))
      from public.reservations r where r.id=${lit(id)}`);
    const book = promised => db.ok(`delete from public.reservations where id=${lit(id)};
      insert into public.reservations(id,restaurant_id,guest_name,party_size,starts_at,ends_at,status) values
        (${lit(id)},${lit(venue)},'Réservation fictive',2,'${day} 23:59 Europe/Paris','${night} 01:29 Europe/Paris','confirmed');
      insert into public.reservation_tables(restaurant_id,reservation_id,table_id) values(${lit(venue)},${lit(id)},${lit(table(21))});
      ${promised ? `insert into private.rm_release05_capacity_commitments(reservation_id,kind,promised_tables)
        values(${lit(id)},'promised',array[${lit(table(promised))}]::uuid[]);` : ''}`);
    // Routes Responsable avec sa vraie identité de test ; chaque essai est annulé après lecture de l'état.
    const revision = `public.service_sync_state_v1()->>'revision'`, tables = `array[${lit(table(21))}]::uuid[]`;
    const manual = async call => {
      const statement = staff(`select public.${call}`);
      assert.match(statement,/commit;\s*$/);
      const r = await db.sql(statement.replace(/commit;\s*$/,`reset role;select 'STATUT '||status from public.reservations where id=${lit(id)};rollback;`));
      if (r.code) return `${r.stderr.match(/ERROR:\s+(\w{5}):/)[1]} ${r.stderr.match(/DETAIL:\s+(\w+)/)?.[1] ?? ''}`.trim();
      return r.stdout.match(/^STATUT (\w+)$/m)[1];
    };
    const routes = async () => {
      const v = lit(await version());
      return [await manual(`change_reservation_status_v3(${lit(id)},'confirmed','seated')`),
        await manual(`express_placement_v3(${revision},'seat',${lit(id)},${tables},'[]'::jsonb,false,null,null)`),
        await manual(`express_seat_v1(${revision},${lit(id)},'confirmed',${lit(table(21))},'[]'::jsonb)`),
        await manual(`express_seat_v2(${revision},${lit(id)},'confirmed',${v},${tables},'[]'::jsonb)`)];
    };
    const pinInstall = async (expected,label) => {
      assert.deepEqual(await act('accompany'),expected===denied?denied:ok,label+' : prise en charge');
      const before = await state();
      assert.deepEqual(await act('install'),expected,label+' : poste PIN');
      const after = await state();
      if (expected===ok) {
        assert.equal(after.dossier.status,'seated',label); assert.equal(after.claims,null,label);
        assert.deepEqual(after.tables,before.tables,label); assert.equal(after.audit,before.audit+1,label);
      } else assert.deepEqual(after,before,label+' : refus sans effet');
    };
    const late = '22023 OUTSIDE_SERVICE', yes = 'seated';
    for (const [at,pinPromise,managerPromise,pinFree] of [
      [day+' 23:59:00',ok,yes,ok],[night+' 01:29:00',ok,yes,ok],[night+' 01:29:01',conflict,late,ok],
      [night+' 02:15:00',conflict,late,ok],[night+' 04:59:59',conflict,late,ok],[night+' 05:00:00',denied,late,denied]]) {
      await freeze(at);
      const legacy = at.startsWith(day) ? yes : late; // seat-v1/v2 comparent la date civile, avec ou sans promesse
      await book(21);
      assert.deepEqual(await routes(),[managerPromise,managerPromise,legacy,legacy],at+' promesse : routes Responsable');
      await pinInstall(pinPromise,at+' promesse');
      await book(null);
      assert.equal(await db.ok(`select count(*) from private.rm_release05_capacity_commitments where reservation_id=${lit(id)}`),'0');
      assert.deepEqual(await routes(),[yes,yes,legacy,legacy],at+' sans engagement : routes Responsable');
      await pinInstall(pinFree,at+' sans engagement');
    }
    console.log('PASS promesse réelle : PIN et Responsable acceptés jusqu’à 01:29:00, refusés à 01:29:01, 02:15 et 04:59:59 sans effet');
    console.log('PASS sans engagement : PIN aligné sur statut et placement-v3 jusqu’à 04:59:59 ; seat-v1/v2 inchangés, cadre PIN fermé à 05:00');
    await freeze(night+' 00:30:00');
    await book(24);
    assert.deepEqual((await routes()).slice(0,2),['23P01 PROMISED_TABLE','23P01 PROMISED_TABLE']);
    await pinInstall(conflict,'table affectée différente de la table promise');
    await book(21); await pinInstall(ok,'installé avant la fin prévue');
    await freeze(night+' 02:15:00');
    assert.equal((await state()).dossier.status,'seated','la fin prévue ne libère pas un client installé');
    assert.deepEqual(await act('release'),ok);
    assert.equal((await state()).dossier.status,'released');
    console.log('PASS table promise différente refusée ; départ réel après la fin prévue conservé');
  });
}

module.exports = {withFinalPinCatalogue,verifyPinCapacityNight};
