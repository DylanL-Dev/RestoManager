'use strict';

// Réservations Hôtel au PIN sur un PostgreSQL jetable, sans réseau, proche de DEV (RM384 routé, #372, #447).
// Le vrai gestionnaire Edge est exécuté ; seule la connexion postgres.js est remplacée par psql.
// Deux établissements, salariés, postes et réservations entièrement fictifs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { employeeDatabase, manager, receiver, venue, otherVenue, table, room, lit, root } = require('./rm-employee-service-support.cjs');
const { installBaseline } = require('./lf366-optional-ranks.cjs');
const { uid } = require('./rm012-support.cjs');

const prefix = 'supabase/proposals/lf366-hotel-reception-pin/';
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const project = 'https://lykoybacslvmhtzftqsf.supabase.co';
const managerOrigin = 'https://dev.livefloor.fr', stationOrigin = 'https://hotel-pin.example.invalid';
const gateway = 'rm_hotel_reception_gateway', writer = 'rm_hotel_reception_writer';
const otherManager = uid(76), sessions = { [manager]: uid(71), [otherManager]: uid(74), [receiver]: uid(73) };
const unhex = value => `decode(${lit(value)},'hex')`;
const pass = label => console.log('PASS ' + label);
const paris = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const day = paris.format(Date.now() + 3 * 86400000).slice(0, 10);
function at(time, date = day) { // instant UTC d'une heure de Paris
  for (const offset of ['+02:00', '+01:00']) {
    const value = new Date(`${date}T${time}:00${offset}`);
    if (paris.format(value) === `${date} ${time}`) return value.toISOString();
  }
  throw Error('heure civile inexistante');
}

async function main() {
  const db = await employeeDatabase();
  const { ok, sql } = db;
  const apply = file => ok(read(prefix + file));
  try {
    await installBaseline(db);
    // Le reste du routage RM384 (création, modification, Web) et du contrat #372, tels qu'installés sur DEV.
    const routing = read('supabase/proposals/rm-service-rooms/full-release.PROPOSAL.sql');
    for (const name of ['private.acquire_table_hold', 'private.acquire_table_hold_v2', 'private.confirm_reservation', 'public.booking_draft_v3', 'private.update_reservation_v4', 'private.rm015_slot']) {
      const start = routing.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`), end = routing.indexOf('$function$;', start);
      assert.ok(start >= 0 && end > start, name);
      await ok(routing.slice(start, end + '$function$;'.length));
    }
    const reception = read('supabase/proposals/rm-reception-370/reception-gateway-v1.PROPOSAL.sql');
    const mapper = reception.indexOf('create function private.rm_reception_state_v1('), afterMapper = reception.indexOf('-- Consignes :');
    await ok(reception.slice(0, mapper) + reception.slice(afterMapper));
    for (const part of ['v2', 'sync-marker']) await ok(read(`supabase/proposals/rm-lf-ops-p0-accompagne/shared-claims-${part}.PROPOSAL.sql`)); // #405
    // #416, dernière évolution de ces fonctions sur DEV : la vraie migration, puis les empreintes relevées sur DEV.
    const conflicts = 'supabase/migrations/20261228140000_lfops_deterministic_conflicts.sql', body = signature => ok(`select md5(prosrc) from pg_proc where oid=${lit(signature)}::regprocedure`);
    const stateMapper = 'private.rm_reception_state_v1(text,text,text)';
    assert.equal(await body(stateMapper), '3e91bdc57227d41fd6d1c8357e0736cc', 'avant #416');
    await ok(read(conflicts));
    assert.equal(await body(stateMapper), 'ced02694dd8a491ab20ec68545f93270');
    assert.equal(await body('public.booking_draft_v3(uuid,text,timestamptz,timestamptz,integer,uuid[],text,text,text)'), '67be78a8589afe3230d910d9740541e1');
    await ok(`create schema if not exists extensions;create extension if not exists pgcrypto with schema extensions;
      delete from public.reservations where restaurant_id in (${lit(venue)},${lit(otherVenue)});
      insert into auth.users(id) values(${lit(otherManager)});
      insert into public.staff_profiles(user_id,restaurant_id,display_name,role,active) values(${lit(otherManager)},${lit(otherVenue)},'Autre responsable fictif','fb_admin',true);
      insert into auth.sessions(id,user_id) values ${Object.entries(sessions).map(([user, id]) => `(${lit(id)},${lit(user)})`).join(',')};
      insert into public.restaurant_rooms(id,restaurant_id,name) values(${lit(room(10))},${lit(otherVenue)},'Salle voisine');
      insert into public.restaurant_tables(id,restaurant_id,room_id,label,seats) values(${lit(table(26))},${lit(otherVenue)},${lit(room(10))},'Table 26',12);
      begin;select set_config('request.jwt.claim.sub',${lit(manager)},true);
      insert into public.table_fusion_links(restaurant_id,table_a,table_b) values(${lit(venue)},${lit(table(22))},${lit(table(23))});commit;`);
    await apply('hotel-reception-pin-v1.PROPOSAL.sql');
    const early = await sql(read(prefix + 'hotel-reception-booking-v1.PROPOSAL.sql'));
    assert.ok(early.code !== 0 && /prérequis absent/.test(early.stderr), 'sans le suivi #447, l’installation refuse');
    await apply('hotel-reception-desk-v1.PROPOSAL.sql');
    await apply('hotel-reception-desk-v1.ARM.PROPOSAL.sql');
    const catalogue = () => ok(`select md5(string_agg(pg_get_functiondef(p.oid)||p.proowner,'' order by p.oid)) from pg_proc p
      join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private') and p.prokind='f'`);
    const shared = await catalogue();
    await apply('hotel-reception-booking-v1.PROPOSAL.sql');
    assert.equal(await catalogue(), shared, 'aucune fonction partagée modifiée');

    /* ---------- Vrai Edge, transport SQL local ---------- */
    let sqlState = null;
    const call = async (name, args) => {
      const result = await sql(`begin;set local role ${gateway};select hotel_reception_private.${name}(${args.join(',')});commit;`);
      if (result.code !== 0) { sqlState = result.stderr.match(/^ERROR:\s+([0-9A-Z]{5}):/m)?.[1] ?? result.stderr; throw Error(name + ' ' + sqlState); }
      return JSON.parse(result.stdout.trim().split('\n').at(-1));
    };
    const { hotelReceptionHandler } = await import('../../' + prefix + 'edge.mjs');
    const config = {
      enabled: true, deskEnabled: true, bookingEnabled: true, managerOrigin, stationOrigin, pepper: '2'.repeat(64),
      verifyManager: async bearer => sessions[bearer] ? { actor: bearer, session: sessions[bearer] } : null,
      db: {
        manage: (actor, session, op, id, label, proof) => call('manage', [actor, session, op, id, label].map(lit).concat(unhex(proof))),
        pair: h => call('pair', [unhex(h)]), open: (p, id, proof) => call('open_session', [unhex(p), lit(id), unhex(proof)]),
        session: (p, t) => call('session_state', [unhex(p), unhex(t)]), close: (p, t) => call('close_session', [unhex(p), unhex(t)]),
        desk: (p, t, action) => call('desk_read_v1', [unhex(p), unhex(t), lit(action)]),
        booking: (p, t, action, key, input) => call('desk_booking_v1', [unhex(p), unhex(t), lit(action), lit(key), lit(JSON.stringify(input)) + '::jsonb']),
        bookingRights: (actor, session, id, rights) => call('booking_rights_v1', [lit(actor), lit(session), lit(id), rights ? `string_to_array(${lit(rights.join(','))},',')` : 'null']),
      },
    };
    const handler = hotelReceptionHandler(config);
    const submit = async (origin, input, bearer, fn = handler) => {
      sqlState = null;
      const response = await fn(new Request(project + '/functions/v1/rm-hotel-reception', { method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json', ...(bearer ? { Authorization: bearer } : {}) }, body: JSON.stringify(input) }));
      return { status: response.status, ...await response.json() };
    };
    const manage = (operation, data = {}, actor = manager) => submit(managerOrigin, { operation, ...data }, actor);
    const station = (operation, data) => submit(stationOrigin, { operation, ...data });
    const good = async promise => { const r = await promise; assert.equal(r.status, 200, JSON.stringify(r) + ' ' + sqlState); assert.equal(r.ok, true); return r; };
    const refused = async (promise, status = 403) => { const r = await promise; assert.equal(r.status, status, JSON.stringify(r)); assert.equal(r.ok, false); };
    const ask = ({ post, token }, action, input, key) => station('booking', { post, token, action, key, input });
    // Comme l'écran : une clé délivrée par le serveur avant chaque écriture, sauf clé donnée par le test.
    const desk = async (proof, action, input = {}, key) => {
      if (key === undefined) key = ['create', 'edit', 'cancel', 'settle'].includes(action) ? (await ask(proof, 'ticket', {}, null)).data?.key ?? randomUUID() : null;
      return ask(proof, action, input, key);
    };
    const data = async promise => (await good(promise)).data;
    const ticket = async proof => (await data(ask(proof, 'ticket', {}, null))).key;
    const newPost = async (label, actor = manager) => (await good(station('pair', { code: (await good(manage('issue-post', { label }, actor))).pairCode }))).credential;
    const open = async (post, employee, pin) => ({ post, token: (await good(station('open', { post, employee, pin }))).token });
    const person = async (label, pin, actor = manager) => (await good(manage('create-profile', { label, pin }, actor))).id;
    const booking = (n, extra = {}) => ({ name: 'Client ' + n, room: String(n), guests: 2, start: at('12:00'), notes: '', ...extra });
    const count = (where = 'true') => ok(`select count(*) from public.reservations where restaurant_id=${lit(venue)} and ${where}`);
    const row = id => db.json(`select to_jsonb(r)||jsonb_build_object('tables',(select jsonb_agg(a.table_id order by a.table_id) from public.reservation_tables a where a.reservation_id=r.id)) from public.reservations r where r.id=${lit(id)}`);
    const audit = id => db.json(`select coalesce(jsonb_agg(to_jsonb(o)-'request_digest' order by created_at),'[]') from hotel_reception_private.booking_operations o where reservation_id=${lit(id)}`);

    /* ---------- Fermé par défaut ---------- */
    await ok(`insert into hotel_reception_private.venues values(${lit(venue)},true),(${lit(otherVenue)},true);
      insert into hotel_reception_private.desk_venues values(${lit(venue)},true),(${lit(otherVenue)},true);`);
    const alice = await person('Alice fictive', '1357'), carole = await person('Carole fictive', '2468');
    const bob = await person('Bob voisin', '9753', otherManager), dora = await person('Dora fictive', '8642');
    const postA = await newPost('Comptoir A'), postA2 = await newPost('Comptoir A2'), postB = await newPost('Comptoir B', otherManager);
    let a = await open(postA, alice, '1357');
    const b = await open(postB, bob, '9753');
    await refused(submit(stationOrigin, { operation: 'booking', ...a, action: 'context', key: null, input: {} }, null, hotelReceptionHandler({ ...config, bookingEnabled: false })), 404);
    await refused(submit(managerOrigin, { operation: 'booking-rights', id: alice, rights: 'create' }, manager, hotelReceptionHandler({ ...config, bookingEnabled: false })), 404);
    await refused(desk(a, 'context'), 503);
    assert.equal(sqlState, '42501', 'aucun droit d’exécution avant ARM');
    await apply('hotel-reception-booking-v1.ARM.PROPOSAL.sql');
    await refused(desk(a, 'context'));
    await ok(`insert into hotel_reception_private.booking_venues values(${lit(venue)},true),(${lit(otherVenue)},true)`);
    await refused(desk(a, 'context'));
    await refused(desk(a, 'create', booking(100)));
    assert.deepEqual((await good(manage('booking-rights', { id: alice, rights: 'read' }))).rights, []);
    await refused(manage('booking-rights', { id: bob, rights: 'create' }));
    await refused(manage('booking-rights', { id: alice, rights: 'create' }, receiver));
    await refused(manage('booking-rights', { id: alice, rights: 'tables' }), 400);
    await refused(station('booking-rights', { id: alice, rights: 'create' }), 400);
    assert.deepEqual((await good(manage('booking-rights', { id: alice, rights: 'edit,create,cancel' }))).rights, ['cancel', 'create', 'edit']);
    await good(manage('booking-rights', { id: carole, rights: 'create' }));
    await good(manage('booking-rights', { id: bob, rights: 'create,edit,cancel' }, otherManager));
    await good(manage('booking-rights', { id: dora, rights: 'create' }));
    pass('désarmé par défaut ; droits personnels donnés par le seul responsable de l’établissement');

    /* ---------- Accès directs ---------- */
    for (const role of [gateway, 'anon', 'authenticated', 'service_role']) {
      for (const t of ['booking_venues', 'booking_rights', 'booking_operations', 'booking_tickets']) for (const right of ['SELECT', 'INSERT', 'UPDATE', 'DELETE'])
        assert.equal(await ok(`select has_table_privilege(${lit(role)},'hotel_reception_private.${t}',${lit(right)})`), 'f', role + ' ' + t);
      for (const f of ['booking_slot_v1(uuid,uuid[],integer,timestamptz,timestamptz,text,boolean)', 'booking_write_v1(text,uuid,text,text,integer,timestamptz,timestamptz,text,uuid[])', 'booking_open_v1(public.reservations)'])
        assert.equal(await ok(`select has_function_privilege(${lit(role)},'hotel_reception_private.${f}','EXECUTE')`), 'f', role + ' ' + f);
    }
    for (const t of ['reservations', 'reservation_tables', 'restaurant_tables', 'table_holds', 'staff_profiles', 'fb_reservation_alerts'])
      assert.equal(await ok(`select has_table_privilege('${gateway}','public.${t}','SELECT,INSERT,UPDATE,DELETE')`), 'f', t);
    assert.equal(await ok(`select rolcanlogin or rolsuper or rolbypassrls or rolinherit or rolcreaterole from pg_roles where rolname='${writer}'`), 'f');
    assert.equal(await ok(`select has_schema_privilege('${writer}','hotel_reception_private','CREATE') or has_table_privilege('${writer}','public.staff_profiles','SELECT')
      or has_table_privilege('${writer}','public.restaurant_tables','INSERT,UPDATE,DELETE') or has_table_privilege('${writer}','public.reservations','DELETE') or has_column_privilege('${writer}','public.reservations','created_by','INSERT')`), 'f');
    assert.equal(await ok(`begin;set local role ${writer};select count(*) from public.restaurant_tables;commit;`), '0', 'sans établissement prouvé : aucune ligne');
    assert.equal(await ok(`begin;set local role ${writer};select set_config('lf366.hotel_venue',${lit(otherVenue)},true);select string_agg(distinct restaurant_id::text,',') from public.restaurant_tables;commit;`), otherVenue + '\n' + otherVenue);
    assert.doesNotMatch(read(prefix + 'hotel-reception-booking-v1.PROPOSAL.sql').replace(/--.*$/gm, ''), /request\.jwt|insert into auth\.|disable (?:trigger|row)/i);
    pass('aucun accès direct aux tables, au moteur interne ni aux droits Restaurant');

    /* ---------- Contrat du catalogue ---------- */
    const contract = () => db.json('select to_jsonb(hotel_reception_private.booking_contract_v1())');
    assert.deepEqual(await contract(), []);
    const nine = ['public.restaurant_hours', 'public.service_closures', 'public.restaurant_rooms', 'public.restaurant_tables', 'public.table_fusion_links',
      'public.table_holds', 'public.reservations', 'public.reservation_tables', 'private.rm384_room_states'];
    assert.equal(await ok(`select count(*) from pg_class where oid in (${nine.map(t => lit(t) + '::regclass').join(',')}) and relrowsecurity and relowner='postgres'::regrole`), '9');
    // Chaque dérive du catalogue est nommée et bloque l'armement comme l'activation. Tout est annulé après coup.
    const slotSignature = 'private.ranked_booking_sets(uuid,uuid[],integer,timestamptz,timestamptz)';
    const drifts = [
      ['membre du rôle', `grant ${writer} to authenticated`], ['membre du rôle', `grant ${writer} to service_role`], ['rôle divergent', `grant resto_service_writer to ${writer}`],
      ['rôle divergent', `alter role ${writer} login`], ['rôle divergent', `alter role ${writer} bypassrls`], ['rôle divergent', `alter role ${gateway} inherit`],
      ['relation divergente : public.table_holds', 'alter table public.table_holds disable row level security'],
      ['relation divergente : public.reservations', 'drop policy lf366_hotel_reception_only on public.reservations'],
      ['relation divergente : public.reservations', `alter policy lf366_hotel_reception on public.reservations using (true)`],
      ['relation divergente : public.restaurant_rooms', 'grant select on public.restaurant_rooms to public'],
      ['relation divergente : private.rm384_room_states', `alter table private.rm384_room_states owner to resto_service_writer`],
      ['politique plus large', 'create policy trop_large on public.reservations for select using (true)'],
      ['politique plus large', `create policy trop_large on public.table_holds to ${writer} using (true)`],
      ['droit divergent', `grant select on public.staff_profiles to ${writer}`], ['droit divergent', `grant update(created_by) on public.reservations to ${writer}`],
      ['droit divergent', `grant select on public.reservations to ${gateway}`], ['droit divergent', `revoke select on public.table_holds from ${writer}`],
      ['fonction divergente : ' + slotSignature.split('(')[0], `alter function ${slotSignature} security definer`],
      ['fonction divergente : ' + slotSignature.split('(')[0], `grant execute on function ${slotSignature} to public`],
      ['fonction divergente : private.rm384_open_tables_v1', `do $x$ begin execute replace(pg_get_functiondef('private.rm384_open_tables_v1(uuid,date,text)'::regprocedure),'and t.active',''); end $x$`],
      // Corps d'avant #416, tel que sauvegardé par la migration : l'ancien catalogue est refusé lui aussi.
      ['fonction divergente : ' + stateMapper.split('(')[0], `do $x$ begin execute (select original_definition from private.lfops_conflict_backup_v1 where signature=${lit(stateMapper)}); end $x$`],
      ['fonction absente : private.rm_reception_state_v1', 'alter function private.rm_reception_state_v1(text,text,text) rename to autre'],
      ['table du module ouverte', 'grant select on hotel_reception_private.booking_operations to service_role'],
      ['fonction du module divergente', `grant execute on function hotel_reception_private.booking_open_v1(public.reservations) to ${gateway}`],
      ['fonction du module divergente', 'grant execute on function hotel_reception_private.desk_booking_v1(bytea,bytea,text,uuid,jsonb) to authenticated'],
      ['journal Réception', 'alter table public.reservations disable trigger rm_reception_journal_v1'],
    ];
    const armBody = read(prefix + 'hotel-reception-booking-v1.ARM.PROPOSAL.sql').replace(/^(?:begin|commit);$/gm, '');
    for (const [expected, change] of drifts) {
      const [issues, arm, activation] = await Promise.all(['select to_jsonb(hotel_reception_private.booking_contract_v1())', armBody,
        `insert into hotel_reception_private.booking_venues values(${lit(venue)},true) on conflict (restaurant_id) do update set enabled=true`,
      ].map((step, i) => sql(`begin;set local lock_timeout='20s';select pg_advisory_xact_lock(366);${change};${step};rollback;`)));
      assert.equal(issues.code, 0, change + issues.stderr);
      assert.ok(issues.stdout.includes(expected), `${change} → ${issues.stdout}`);
      assert.ok(arm.code !== 0 && /armement refusé/.test(arm.stderr), change);
      assert.ok(activation.code !== 0 && /activation refusée/.test(activation.stderr), change);
    }
    assert.deepEqual(await contract(), []);
    // Barrière restrictive : même avec une politique ouverte à tous, le rôle ne quitte pas l'établissement prouvé.
    const asWriter = (setup, step) => sql(`begin;${setup};set local role ${writer};select set_config('lf366.hotel_venue',${lit(otherVenue)},true);${step};rollback;`);
    for (const t of ['public.restaurant_tables', 'public.restaurant_hours', 'public.restaurant_rooms']) {
      const seen = await asWriter(`create policy trop_large on ${t} using (true) with check (true)`, `select count(*) filter (where restaurant_id<>${lit(otherVenue)})||' '||(count(*)>0) from ${t}`);
      assert.equal(seen.stdout.trim().split('\n').at(-1), '0 true', t + seen.stderr);
    }
    const crossing = await asWriter('create policy trop_large on public.reservation_tables using (true) with check (true)',
      `insert into public.reservation_tables(restaurant_id,reservation_id,table_id) values(${lit(venue)},gen_random_uuid(),${lit(table(21))})`);
    assert.ok(crossing.code !== 0 && /row-level security/.test(crossing.stderr), crossing.stderr);
    // Rôles non habilités : aucune entrée, même avec le repère d'établissement posé à la main.
    for (const role of ['anon', 'authenticated', 'service_role', 'resto_service_writer', 'rm015_public_writer']) {
      const blocked = await sql(`begin;set local role ${role};select set_config('lf366.hotel_venue',${lit(venue)},true);select hotel_reception_private.desk_booking_v1(null,null,'context',null,'{}');commit;`);
      assert.ok(blocked.code !== 0 && /permission denied/.test(blocked.stderr), role);
    }
    const jump = await sql(`begin;set local role ${gateway};set local role authenticated;commit;`);
    assert.equal(await ok(`select pg_has_role('${gateway}','${writer}','MEMBER')`), 'f', jump.stderr);
    pass(`contrat du catalogue, aligné sur #416 : ${drifts.length} dérives nommées, armement et activation refusés, barrière d’établissement effective`);

    /* ---------- Création ---------- */
    const ctx = await data(desk(a, 'context'));
    assert.deepEqual([ctx.booking, ctx.rights, ctx.placement, ctx.tables, ctx.hours.duration], [true, ['cancel', 'create', 'edit'], false, false, Number(await ok(`select duration from public.restaurant_hours where restaurant_id=${lit(venue)}`))]);
    assert.deepEqual((await data(desk(a, 'availability', { guests: 2, room: '101', starts: [at('12:00'), at('03:00')] }))).map(x => x.state), ['available', 'out_of_service']);
    assert.equal(await count(), '0', 'la vérification n’écrit rien');
    const key = await ticket(a), wanted = booking(101, { notes: 'Près de la baie\n[RESTOMANAGER:HOTEL]' });
    const made = await data(desk(a, 'create', wanted, key));
    assert.deepEqual([made.ok, made.reservation.date, made.reservation.time, made.reservation.status], [true, day, '12:00', 'reserved']);
    const id = made.reservation.id, stored = await row(id);
    assert.deepEqual([stored.restaurant_id, stored.created_by, stored.source_channel, stored.hotel_room, stored.tables.length], [venue, null, 'staff', '101', 1]);
    assert.equal(stored.notes, 'Près de la baie\n\n[RESTOMANAGER:HOTEL]', 'marqueur imposé par le contrat #372');
    const [created] = await audit(id);
    const postIds = await db.json(`select jsonb_object_agg(label,id) from hotel_reception_private.posts where revoked_at is null`);
    assert.deepEqual([created.restaurant_id, created.employee_id, created.post_id, created.operation, created.operation_key, created.before_version, created.after_version, created.after_status], [venue, alice, postIds['Comptoir A'], 'create', key, null, stored.edit_version, 'reserved']);
    assert.equal(await ok(`select restaurant_id||' '||hotel_room from public.fb_reservation_alerts where reservation_id=${lit(id)}`), venue + ' 101');
    assert.equal(await ok(`select string_agg(kind||':'||actor_role,',') from private.rm_reception_events_v1 where reservation_id=${lit(id)}`), 'created:reception');
    assert.deepEqual(await data(desk(a, 'create', wanted, key)), made, 'rejeu : même réponse');
    assert.equal(await count(), '1');
    await refused(desk(a, 'create', { ...wanted, guests: 3 }, key));
    const c = await open(postA2, carole, '2468');
    await refused(desk(c, 'create', wanted, key));
    assert.equal(await count(), '1');
    pass('création : auteur, poste et établissement dans la même transaction ; rejeu sans doublon');

    /* ---------- Refus métier ---------- */
    const state = async (who, action, input) => { const r = await data(desk(who, action, input)); assert.equal(r.ok, false, JSON.stringify(r)); return r.state; };
    assert.equal(await state(a, 'create', booking(101)), 'room_conflict');
    assert.equal(await state(a, 'create', booking(102, { guests: 9 })), 'fully_booked');
    assert.equal(await state(a, 'create', booking(102, { start: at('03:00') })), 'out_of_service');
    assert.equal(await state(a, 'create', booking(102, { start: at('12:00', paris.format(Date.now() - 86400000).slice(0, 10)) })), 'out_of_service');
    assert.equal(await state(a, 'create', booking(102, { notes: 'x'.repeat(501) })), 'invalid');
    for (const bad of [{ guests: 0 }, { guests: '2' }, { room: ' ' }, { restaurant: otherVenue }, { tables: [table(21)] }, { employee: carole }, { start: 'demain' }])
      await refused(desk(a, 'create', { ...booking(102), ...bad }), 400);
    await refused(station('booking', { ...a, action: 'create', key: null, input: booking(102) }), 400);
    await refused(station('booking', { ...a, action: 'place', key: null, input: {} }), 400);
    // Maintien d'un collègue Restaurant sur toutes les tables du créneau 14:00.
    await ok(`insert into public.table_holds(restaurant_id,table_id,held_by,owner_token,starts_at,ends_at,expires_at)
      select ${lit(venue)},id,${lit(manager)},gen_random_uuid(),${lit(at('14:00'))},${lit(at('15:00'))},clock_timestamp()+interval '3 minutes' from public.restaurant_tables where restaurant_id=${lit(venue)}`);
    assert.equal(await state(a, 'create', booking(103, { start: at('14:00') })), 'fully_booked');
    await ok(`delete from public.table_holds where restaurant_id=${lit(venue)}`);
    // Salles fermées pour ce service (RM384), puis journée clôturée.
    await ok(`insert into private.rm384_room_states(restaurant_id,service_day,service_key,room_id,state) select ${lit(venue)},${lit(day)},'dinner',id,'closed' from public.restaurant_rooms where restaurant_id=${lit(venue)}`);
    assert.equal((await data(desk(a, 'availability', { guests: 2, room: '104', starts: [at('19:00')] })))[0].state, 'fully_booked');
    assert.equal(await state(a, 'create', booking(104, { start: at('19:00') })), 'fully_booked');
    await ok(`delete from private.rm384_room_states where restaurant_id=${lit(venue)}`);
    assert.equal(await count(), '1');
    pass('chambre, capacité, horaires, maintiens et salles fermées respectés ; saisies élargies refusées');

    /* ---------- Consultation, modification ---------- */
    const list = async who => data(desk(who, 'reservations'));
    let [shown] = await list(a);
    assert.equal(shown.id, id); assert.equal(shown.editVersion, stored.edit_version);
    assert.doesNotMatch(JSON.stringify([shown, made, ctx]), /40000000-0000|table_id|restaurant_id/i);
    assert.deepEqual(await list(b), [], 'établissement voisin : rien');
    const before = await row(id);
    const renamed = { id, version: shown.editVersion, name: 'Nouveau nom', room: '101', guests: 2 }, editKey = await ticket(a);
    const edited = await data(desk(a, 'edit', renamed, editKey));
    assert.equal(edited.ok, true);
    let now = await row(id);
    assert.deepEqual([now.guest_name, now.tables, now.starts_at, now.notes], ['Nouveau nom', before.tables, before.starts_at, before.notes]);
    assert.deepEqual(await data(desk(a, 'edit', renamed, editKey)), edited, 'rejeu après changement de version');
    assert.equal(await state(a, 'edit', { ...renamed, name: 'Ancienne version' }), 'stale');
    const moved = await data(desk(a, 'edit', { id, version: now.edit_version, name: 'Nouveau nom', room: '201', guests: 7, start: at('19:00'), notes: 'ALLERGIES À VÉRIFIER : noix' }));
    assert.equal(moved.reservation.time, '19:00');
    now = await row(id);
    assert.deepEqual([now.party_size, now.hotel_room, now.tables, now.notes], [7, '201', [table(22), table(23)], 'ALLERGIES À VÉRIFIER : noix\n[RESTOMANAGER:HOTEL]']);
    assert.equal(Date.parse(now.ends_at) - Date.parse(now.starts_at), Date.parse(before.ends_at) - Date.parse(before.starts_at));
    assert.equal(await ok(`select string_agg(event_type||':'||array_to_string(changed_fields,'+'),' ' order by created_at) from public.reservation_change_alerts where reservation_id=${lit(id)}`), 'modified:client modified:chambre+couverts+horaire+consignes');
    assert.equal(await ok(`select count(*) from private.rm_reception_events_v1 where reservation_id=${lit(id)} and kind='time_changed'`), '0', 'jamais attribué au Restaurant');
    assert.equal((await list(a))[0].timeChangedByRestaurant, false);
    assert.equal(await state(a, 'edit', { id, version: now.edit_version, name: '', room: '201', guests: 9 }), 'fully_booked');
    assert.deepEqual((await row(id)).tables, now.tables, 'refus : rien n’a changé');
    assert.deepEqual((await audit(id)).map(o => [o.operation, o.changed_fields, o.after_status]), [['create', [], 'reserved'], ['edit', ['client'], 'reserved'], ['edit', ['chambre', 'couverts', 'horaire', 'consignes', 'table'], 'reserved']]);
    const trail = await audit(id);
    assert.equal(trail[2].before_version, trail[1].after_version, 'révisions chaînées');
    pass('modification : version, table conservée ou réattribuée, alertes et journal corrects');

    /* ---------- Frontières de droits ---------- */
    const neighbour = (await data(desk(b, 'create', booking(101)))).reservation.id, foreign = await row(neighbour);
    assert.equal(foreign.restaurant_id, otherVenue);
    assert.deepEqual(foreign.tables, [table(26)]);
    assert.equal(await state(a, 'edit', { id: neighbour, version: foreign.edit_version, name: 'Vol', room: '1', guests: 2 }), 'not_found');
    assert.equal(await state(a, 'cancel', { id: neighbour, version: foreign.edit_version }), 'not_found');
    await refused(desk(c, 'edit', { id, version: now.edit_version, name: 'Carole', room: '201', guests: 7 }));
    await refused(desk(c, 'cancel', { id, version: now.edit_version }));
    await refused(desk({ post: postB, token: a.token }, 'context'));
    await refused(desk({ post: postA2, token: a.token }, 'create', booking(105)));
    await refused(desk({ post: postA, token: 'f'.repeat(64) }, 'create', booking(105)));
    await refused(desk({ post: 'e'.repeat(64), token: a.token }, 'create', booking(105)));
    await ok(`update public.reservations set status='seated',seated_at=now() where id=${lit(id)}`);
    assert.equal((await list(a))[0].editVersion, undefined);
    assert.equal(await state(a, 'cancel', { id, version: (await row(id)).edit_version }), 'status');
    await ok(`update public.reservations set status='reserved',seated_at=null where id=${lit(id)}`);
    // Extérieur, Web : hors de portée.
    const outsider = randomUUID();
    await ok(`insert into public.reservations(id,restaurant_id,guest_name,party_size,starts_at,ends_at,notes) values(${lit(outsider)},${lit(venue)},'Extérieur fictif',2,${lit(at('20:30'))},${lit(at('21:30'))},'[RESTOMANAGER:EXTERIEUR]')`);
    assert.equal(await state(a, 'cancel', { id: outsider, version: (await row(outsider)).edit_version }), 'not_found');
    await ok(`delete from public.reservations where id=${lit(outsider)}`);
    // Table promise par le Restaurant : mêmes tables acceptées, changement refusé.
    now = await row(id);
    await ok(`insert into private.rm_release05_capacity_commitments(reservation_id,kind,promised_tables) values(${lit(id)},'promised',array[${now.tables.map(lit)}]::uuid[])`);
    assert.equal(await state(a, 'edit', { id, version: now.edit_version, name: '', room: '201', guests: 2 }), 'fully_booked');
    assert.equal((await data(desk(a, 'edit', { id, version: now.edit_version, name: '', room: '201', guests: 7 }))).ok, true);
    now = await row(id);
    assert.equal(now.guest_name, 'Chambre 201');
    await ok(`delete from private.rm_release05_capacity_commitments where reservation_id=${lit(id)}`);
    pass('voisin, droits partiels, mauvaises preuves, installé, Extérieur et table promise refusés');

    /* ---------- Annulation ---------- */
    const cancelKey = await ticket(a), cancel = { id, version: now.edit_version };
    const cancelled = await data(desk(a, 'cancel', cancel, cancelKey));
    assert.equal(cancelled.reservation.status, 'cancelled');
    assert.deepEqual(await data(desk(a, 'cancel', cancel, cancelKey)), cancelled);
    assert.equal(await state(a, 'cancel', { id, version: (await row(id)).edit_version }), 'status');
    assert.equal(await ok(`select count(*) from public.reservation_change_alerts where reservation_id=${lit(id)} and event_type='cancelled'`), '1');
    assert.equal(await ok(`select actor_role from private.rm_reception_events_v1 where reservation_id=${lit(id)} and kind='cancelled'`), 'reception');
    pass('annulation unique, rejouable et tracée');

    /* ---------- Concurrence ---------- */
    const slot = { start: at('16:00'), guests: 4 };
    await ok(`insert into private.rm384_room_states(restaurant_id,service_day,service_key,room_id,state) values(${lit(venue)},${lit(day)},'lunch',${lit(room(9))},'closed')`); // une seule table ouverte : 21
    const race = await Promise.all([desk(a, 'create', booking(301, slot)), desk(c, 'create', booking(302, slot))].map(data));
    assert.deepEqual(race.map(r => r.ok).sort(), [false, true]);
    assert.equal(race.find(r => !r.ok).state, 'fully_booked');
    const same = await ticket(a), twin = booking(303, { start: at('10:00') });
    const twins = await Promise.all([data(desk(a, 'create', twin, same)), data(desk(a, 'create', twin, same))]);
    assert.deepEqual(twins[0], twins[1]);
    assert.equal(await count("hotel_room='303'"), '1');
    // Même table disputée par le parcours Restaurant réel (booking_draft_v3).
    const staffStart = at('08:00'), staffEnd = new Date(Date.parse(staffStart) + 3600000).toISOString(), draft = randomUUID();
    const staff = sql(`begin;select set_config('request.jwt.claim.sub',${lit(manager)},true);set local role authenticated;
      select public.booking_draft_v3(${lit(draft)},'hold',${lit(staffStart)},${lit(staffEnd)},2);
      select public.booking_draft_v3(${lit(draft)},'confirm',p_name=>'Client Restaurant',p_room=>'401');commit;`);
    const [, contested] = await Promise.all([staff, desk(a, 'create', booking(402, { start: staffStart }))]);
    const staffRun = await staff, staffWon = staffRun.code === 0;
    assert.equal(contested.status, 200);
    assert.notEqual(contested.data.ok, staffWon, staffRun.stderr);
    assert.equal(await count(`starts_at=${lit(staffStart)}`), '1', 'une seule des deux réservations sur la table unique');
    assert.equal(await ok(`select count(*) from public.reservation_tables x join public.reservation_tables y on x.table_id=y.table_id and x.reservation_id<y.reservation_id
      join public.reservations p on p.id=x.reservation_id join public.reservations q on q.id=y.reservation_id
      where p.status<>'cancelled' and q.status<>'cancelled' and p.starts_at<q.ends_at and q.starts_at<p.ends_at`), '0');
    // Témoin : le même parcours Restaurant réussit seul, et le poste PIN voit alors le créneau pris.
    const soloStart = at('06:00'), solo = randomUUID();
    await ok(`begin;select set_config('request.jwt.claim.sub',${lit(manager)},true);set local role authenticated;
      select public.booking_draft_v3(${lit(solo)},'hold',${lit(soloStart)},${lit(new Date(Date.parse(soloStart) + 3600000).toISOString())},2);
      select public.booking_draft_v3(${lit(solo)},'confirm',p_name=>'Client Restaurant',p_room=>'403');commit;`);
    assert.equal(await state(a, 'create', booking(404, { start: soloStart })), 'fully_booked');
    await ok(`delete from private.rm384_room_states where restaurant_id=${lit(venue)}`);
    pass('concurrence PIN/PIN, même clé et PIN/Restaurant : aucune double attribution');

    /* ---------- Conflits #416 ---------- */
    assert.deepEqual(await db.json(`select jsonb_build_array(${[['40001', '', ''], ['PT409', '', ''], ['23P01', '', ''], ['PT409', '', 'ROOM_CONFLICT'], ['42501', '', '']]
      .map(v => `private.rm_reception_state_v1(${v.map(lit).join(',')})`).join(',')})`), ['fully_booked', 'fully_booked', 'fully_booked', 'room_conflict', 'forbidden']);
    // Conflit levé pendant l'écriture, ancien ou nouveau code : refus certain, rien d'écrit, clé encore utilisable.
    const totals = () => ok(`select (select count(*) from public.reservations)||' '||(select count(*) from public.reservation_tables)||' '||(select count(*) from public.fb_reservation_alerts)||' '||(select count(*) from hotel_reception_private.booking_operations)`);
    const conflictKey = await ticket(a), conflictInput = booking(406, { start: at('21:00') }), rowsBefore = await totals();
    for (const code of ['PT409', '40001']) {
      await ok(`create function hotel_reception_private.test_conflict() returns trigger language plpgsql as $$begin raise sqlstate '${code}' using message='Conflit fictif';end$$;
        create trigger zz_test_conflict before insert on public.reservations for each row execute function hotel_reception_private.test_conflict();`);
      assert.deepEqual(await data(desk(a, 'create', conflictInput, conflictKey)), { ok: false, state: 'fully_booked' }, code);
      assert.equal(await totals(), rowsBefore, code);
      await ok('drop function hotel_reception_private.test_conflict() cascade');
    }
    const kept406 = (await data(desk(a, 'create', conflictInput, conflictKey))).reservation.id, seen406 = await row(kept406);
    const change406 = guests => data(desk(a, 'edit', { id: kept406, version: seen406.edit_version, name: 'Client 406', room: '406', guests }));
    assert.equal((await change406(3)).ok, true);
    assert.deepEqual(await change406(4), { ok: false, state: 'stale' }, 'version périmée : verdict inchangé');
    assert.equal((await row(kept406)).party_size, 3);
    pass('conflits #416 : PT409 et 40001 refusés sans écriture, version périmée inchangée');

    /* ---------- Hôtel et Extérieur contradictoires ---------- */
    for (const notes of ['[RESTOMANAGER:EXTERIEUR]', 'Baie\n[RESTOMANAGER:HOTEL]\n[RESTOMANAGER:EXTERIEUR]', '[ restomanager : exterieur ]', '[RESTOMANAGER:AUTRE]'])
      assert.equal(await state(a, 'create', booking(450, { notes, start: at('20:00') })), 'invalid', notes);
    const mixed = randomUUID(), clean = (await data(desk(a, 'create', booking(451, { start: at('20:00') })))).reservation.id;
    await ok(`insert into public.reservations(id,restaurant_id,guest_name,hotel_room,party_size,starts_at,ends_at,notes) values(${lit(mixed)},${lit(venue)},'Contradictoire fictif','452',2,${lit(at('20:30'))},${lit(at('21:30'))},E'[RESTOMANAGER:HOTEL]\\n[RESTOMANAGER:EXTERIEUR]')`);
    const mixedRow = await row(mixed);
    assert.equal(await state(a, 'edit', { id: mixed, version: mixedRow.edit_version, name: 'X', room: '452', guests: 2 }), 'not_found');
    assert.equal(await state(a, 'cancel', { id: mixed, version: mixedRow.edit_version }), 'not_found');
    assert.equal(await state(a, 'edit', { id: clean, version: (await row(clean)).edit_version, name: 'X', room: '451', guests: 2, notes: '[RESTOMANAGER:EXTERIEUR]' }), 'invalid');
    for (const action of ['reservations', 'notifications']) assert.doesNotMatch(JSON.stringify((await good(station('desk', { ...a, action }))).data), /Contradictoire/);
    const visible = await list(a);
    assert.ok(visible.some(r => r.id === clean) && !visible.some(r => r.id === mixed));
    await ok(`delete from private.rm_reception_events_v1 where reservation_id=${lit(mixed)};delete from public.reservations where id=${lit(mixed)}`);
    pass('client Extérieur dans les consignes refusé ; dossier contradictoire ni montré, ni modifiable');

    /* ---------- Portail Web réel contre PIN ---------- */
    const rpcAs = (who, fn, action, payload) => sql(`begin;select set_config('request.jwt.claim.sub',${lit(who ?? '')},true);set local role ${who ? 'authenticated' : 'service_role'};select public.${fn}(${lit(action)},${lit(JSON.stringify(payload))}::jsonb);commit;`);
    const webOk = async promise => { const r = await promise; assert.equal(r.code, 0, r.stderr); return JSON.parse(r.stdout.trim().split('\n').at(-1)); };
    const slug = 'hotel-fictif-pin';
    await webOk(rpcAs(manager, 'rm015_staff_v1', 'configure', { version: 0, operation: randomUUID(), slug, enabled: true, maxParty: 12, pendingMinutes: 60, horizonDays: 60, leadMinutes: 30, cancellationMinutes: 0,
      privacyNotice: 'Exercice isolé : données intégralement fictives, sans envoi réel.', privacyContact: 'assistance@example.test', cancellationNotice: 'Annulation possible avant le début de la réservation fictive.' }));
    await ok(`update public.restaurant_hours set arrival_limit_percent=90 where restaurant_id=${lit(venue)};
      insert into private.rm384_room_states(restaurant_id,service_day,service_key,room_id,state) values(${lit(venue)},${lit(day)},'lunch',${lit(room(9))},'closed')`);
    const digestOf = value => require('node:crypto').createHash('sha256').update(value).digest('hex');
    const webHold = (time, ip) => { const k = randomUUID(); const payload = { restaurant: slug, key: k, proof_hash: digestOf('p' + k), token_hash: digestOf('t' + k), token_cipher: 'v1.fictional.cipher', ip_hash: digestOf(ip), draft: { party: 2, date: day, service: 'lunch', time } };
      return { payload, run: () => rpcAs(null, 'rm015_gateway_v1', 'hold', payload) }; };
    // Un client distinct par demande : le portail limite à deux dossiers par adresse et par jour.
    const webSubmit = (h, held) => rpcAs(null, 'rm015_gateway_v1', 'submit', { restaurant: slug, key: h.payload.key, proof_hash: h.payload.proof_hash, draft: h.payload.draft, operation: randomUUID(), version: held.data.version,
      contact: { firstName: 'Camille', lastName: 'Fictif', email: `client-${h.payload.key}@example.test`, phone: '', notes: '', accepted: true } });
    // Le client Web tient la seule table ouverte : le PIN est refusé, puis le Web confirme.
    const first = webHold('06:00', 'ip1');
    await ok(`delete from public.reservation_tables where reservation_id in (select id from public.reservations where hotel_room='403');update public.reservations set status='cancelled' where hotel_room='403'`);
    const held = await webOk(first.run());
    assert.equal(await state(a, 'create', booking(461, { start: at('06:00') })), 'fully_booked', 'maintien Web respecté');
    assert.equal((await webOk(webSubmit(first, held))).data.state, 'confirmed');
    assert.equal(await state(a, 'create', booking(461, { start: at('06:00') })), 'fully_booked');
    const [webId, webVersion] = (await ok(`select id||' '||edit_version from public.reservations where source_channel='web' and restaurant_id=${lit(venue)}`)).split(' ');
    assert.equal(await state(a, 'cancel', { id: webId, version: webVersion }), 'not_found', 'réservation Web hors de portée du PIN');
    // Course réelle sur plusieurs créneaux : jamais deux gagnants, jamais zéro.
    const clash = async time => {
      const h = webHold(time, 'ip' + time);
      const [web, pin] = await Promise.all([h.run(), data(desk(a, 'create', booking(470 + Number(time.slice(0, 2)), { start: at(time) })))]);
      const webWon = web.code === 0;
      assert.notEqual(webWon, pin.ok, time + web.stderr);
      if (webWon) assert.equal((await webOk(webSubmit(h, JSON.parse(web.stdout.trim().split('\n').at(-1))))).data.state, 'confirmed');
      else assert.match(web.stderr, /FULL/);
    };
    for (const time of ['13:00', '14:30']) await clash(time);
    const overlaps = () => ok(`select count(*) from public.reservation_tables x join public.reservation_tables y on x.table_id=y.table_id and x.reservation_id<y.reservation_id
      join public.reservations p on p.id=x.reservation_id join public.reservations q on q.id=y.reservation_id
      where p.status<>'cancelled' and q.status<>'cancelled' and p.starts_at<q.ends_at and q.starts_at<p.ends_at`);
    assert.equal(await overlaps(), '0');
    assert.equal(await ok(`select count(*) from public.table_holds h join public.reservation_tables x on x.table_id=h.table_id join public.reservations r on r.id=x.reservation_id
      where r.status<>'cancelled' and h.expires_at>now() and h.starts_at<r.ends_at and r.starts_at<h.ends_at`), '0', 'aucun maintien actif sur une table vendue');
    assert.equal(await ok(`select count(*) from public.reservations r where r.restaurant_id=${lit(venue)} and r.status='reserved' and r.party_size>(select coalesce(sum(t.seats),0) from public.reservation_tables x join public.restaurant_tables t on t.id=x.table_id where x.reservation_id=r.id)`), '0', 'capacité');
    await ok(`delete from private.rm384_room_states where restaurant_id=${lit(venue)}`);
    pass('portail Web réel et PIN : maintien respecté, un seul gagnant, dossier Web intouchable');

    /* ---------- Réponse perdue, rechargement, nouvelle association ---------- */
    const lostKey = await ticket(a), lostInput = booking(480, { start: at('22:00') });
    const lost = await data(desk(a, 'create', lostInput, lostKey)); // réponse jamais reçue par le navigateur
    const postReloaded = await newPost('Comptoir A rechargé'), again = await open(postReloaded, alice, '1357');
    await refused(desk(again, 'create', lostInput, lostKey)); // rejeu depuis un autre poste : refusé
    const found = await data(desk(again, 'settle', {}, lostKey));
    assert.deepEqual([found.state, found.operation, found.reservation.id], ['recorded', 'create', lost.reservation.id]);
    assert.equal(await state(again, 'create', lostInput), 'room_conflict', 'même sans trace locale : pas de doublon');
    assert.equal(await count("hotel_room='480'"), '1');
    // Demande jamais arrivée, puis arrivée en retard après la vérification.
    const lateKey = await ticket(a), lateInput = booking(481, { start: at('22:00') });
    assert.equal((await data(desk(again, 'settle', {}, lateKey))).state, 'void');
    assert.deepEqual(await data(desk(a, 'create', lateInput, lateKey)), { ok: false, state: 'void' });
    assert.equal((await data(desk(again, 'settle', {}, lateKey))).state, 'void');
    assert.equal(await count("hotel_room='481'"), '0');
    // Course vérification / écriture depuis deux postes : la réponse dit toujours vrai.
    for (let i = 0; i < 4; i++) {
      const slot = ['06:30', '08:00', '09:30', '18:00'][i];
      const k = await ticket(a), roomName = String(490 + i);
      const [write, check] = await Promise.all([data(desk(a, 'create', booking(roomName, { start: at(slot), room: roomName }), k)), data(desk(again, 'settle', {}, k))]);
      assert.ok(write.ok || write.state === 'void', 'course réelle, pas un refus d’horaire ou de place : ' + slot + ' ' + JSON.stringify(write));
      assert.equal(write.ok, check.state === 'recorded');
      assert.equal(await count(`hotel_room='${roomName}'`), check.state === 'recorded' ? '1' : '0', JSON.stringify([write, check]));
    }
    // Annulation perdue : vérifiée, puis impossible à refaire.
    const lostRow = await row(lost.reservation.id), lostCancel = await ticket(a);
    await data(desk(a, 'cancel', { id: lostRow.id, version: lostRow.edit_version }, lostCancel));
    const undone = await data(desk(again, 'settle', {}, lostCancel));
    assert.deepEqual([undone.state, undone.operation, undone.reservation.status], ['recorded', 'cancel', 'cancelled']);
    assert.equal(await state(again, 'cancel', { id: lostRow.id, version: lostRow.edit_version }), 'stale');
    assert.equal(await ok(`select count(*) from public.reservation_change_alerts where reservation_id=${lit(lostRow.id)} and event_type='cancelled'`), '1');
    // Une clé mal formée est refusée.
    await refused(station('booking', { ...again, action: 'settle', key: null, input: {} }), 400);
    await refused(station('booking', { ...again, action: 'settle', key: randomUUID(), input: { id: lostRow.id } }), 400);
    await refused(desk({ ...again, token: 'f'.repeat(64) }, 'settle'));
    pass('réponse perdue puis rechargement : issue prouvée, demande retardée refermée, aucun doublon');

    /* ---------- L'issue n'appartient qu'à son auteur ---------- */
    const unknown = { ok: true, state: 'unknown' };
    {
    const receipts = () => ok('select count(*) from hotel_reception_private.booking_operations');
    const collegue = await open(await newPost('Comptoir Dora'), dora, '8642'), pendingKey = await ticket(again), before = await receipts();
    // Même établissement (deux collègues, deux autres postes) et voisin : ni résultat, ni fermeture, ni indice d'existence.
    for (const other of [collegue, c, b]) {
      for (const k of [lostCancel, pendingKey, randomUUID()]) assert.deepEqual(await data(desk(other, 'settle', {}, k)), unknown);
      await refused(desk(other, 'create', booking(485, { start: at('22:00') }), pendingKey));
    }
    assert.equal(await receipts(), before, 'aucune clé refermée par un autre');
    // Clé jamais délivrée : même son demandeur ne peut ni écrire, ni la réserver en la vérifiant.
    const invented = randomUUID();
    assert.deepEqual(await data(desk(again, 'settle', {}, invented)), unknown);
    await refused(desk(again, 'create', booking(485, { start: at('22:00') }), invented));
    assert.equal(await receipts(), before);
    // L'auteur écrit encore avec sa clé, puis la vérifie depuis un autre poste ; pas d'écriture d'un poste à l'autre.
    await refused(desk(a, 'create', booking(485, { start: at('22:00') }), pendingKey));
    assert.equal((await data(desk(again, 'create', booking(485, { start: at('22:00') }), pendingKey))).ok, true);
    assert.equal((await data(desk(a, 'settle', {}, pendingKey))).state, 'recorded');
    const tags = await Promise.all([a, again, collegue, b].map(async proof => (await data(desk(proof, 'context'))).scope_tag));
    assert.equal(tags[0], tags[1], 'même salarié, autre poste : même repère');
    assert.equal(new Set(tags).size, 3, 'un repère par salarié et par établissement');
    // Droits retirés : l'issue est fermée à l'auteur aussi, puis de nouveau vérifiable si le responsable les rend.
    await good(manage('booking-rights', { id: dora, rights: 'none' }));
    for (const action of ['ticket', 'settle']) await refused(ask(collegue, action, {}, action === 'settle' ? pendingKey : null));
    await good(manage('booking-rights', { id: dora, rights: 'create' }));
    // Un droit précis retiré : son ticket ne permet plus l'action, l'issue reste lisible.
    const early = await ticket(again), target = await row((await data(desk(again, 'settle', {}, pendingKey))).reservation.id);
    await good(manage('booking-rights', { id: alice, rights: 'create' }));
    await refused(desk(again, 'cancel', { id: target.id, version: target.edit_version }, early));
    assert.equal((await data(desk(again, 'settle', {}, lostCancel))).operation, 'cancel');
    await good(manage('booking-rights', { id: alice, rights: 'create,edit,cancel' }));
    }
    pass('issue réservée à son auteur : collègue, autre poste, voisin, droits retirés et clé inventée');

    /* ---------- Délai des clés ---------- */
    {
    const age = (k, delay) => ok(`update hotel_reception_private.booking_tickets set issued_at=clock_timestamp()-interval '${delay}' where operation_key=${lit(k)}`);
    const fresh = await ticket(again), expired = await ticket(again);
    await age(fresh, '4 minutes 30 seconds'); await age(expired, '5 minutes');
    assert.equal((await data(desk(again, 'create', booking(486, { start: at('05:00') }), fresh))).ok, true);
    assert.deepEqual(await data(desk(again, 'create', booking(487, { start: at('05:00') }), expired)), { ok: false, state: 'void' });
    assert.equal(await count("hotel_room='487'"), '0');
    assert.equal((await data(desk(again, 'settle', {}, expired))).state, 'void');
    await age(fresh, '3 days');
    assert.equal((await data(desk(again, 'settle', {}, fresh))).state, 'recorded', 'le délai borne l’écriture, pas la preuve');
    }
    pass('clé datée par le serveur : utilisable avant 5 minutes, jamais après, issue toujours vérifiable');

    /* ---------- Audit sans donnée client ---------- */
    assert.equal(await ok(`select string_agg(attname,',' order by attnum) from pg_attribute where attrelid='hotel_reception_private.booking_operations'::regclass and attnum>0 and not attisdropped`),
      'restaurant_id,operation_key,operation,reservation_id,employee_id,post_id,request_digest,before_version,after_version,before_status,after_status,changed_fields,created_at');
    const everything = await ok('select jsonb_agg(to_jsonb(o)) from hotel_reception_private.booking_operations o');
    assert.doesNotMatch(everything, /Client \d|Nouveau nom|Près de la baie|noix|ALLERG|RESTOMANAGER|guest|room|notes/i);
    pass('audit : identifiants, auteur, révisions et états ; ni nom, ni chambre, ni consigne, ni allergie');

    /* ---------- Atomicité ---------- */
    const total = await count(), alerts = await ok('select count(*) from public.fb_reservation_alerts');
    await ok(`create function hotel_reception_private.test_fail() returns trigger language plpgsql as $$begin raise exception 'panne simulée';end$$;
      create trigger test_fail before insert on hotel_reception_private.booking_operations for each row execute function hotel_reception_private.test_fail();`);
    assert.equal(await state(a, 'create', booking(501, { start: at('20:00') })), 'error');
    assert.deepEqual([await count(), await ok('select count(*) from public.fb_reservation_alerts')], [total, alerts]);
    await ok('drop function hotel_reception_private.test_fail() cascade');
    pass('sans audit, aucune réservation');

    /* ---------- Révocation ---------- */
    const hash = (kind, proof) => `sha256(convert_to(${lit(`lf366-hotel-${kind}-v1:${proof}`)},'UTF8'))`;
    const late = await ticket(c), create = `hotel_reception_private.desk_booking_v1(${hash('post', c.post)},${hash('session', c.token)},'create',${lit(late)},${lit(JSON.stringify(booking(601, { start: at('20:00') })))}::jsonb)`;
    let begun; const started = new Promise(resolve => { begun = resolve; });
    const writing = sql(`begin;set local role ${gateway};select ${create};select 'EN COURS';select pg_sleep(3);commit;`, out => { if (out.includes('EN COURS')) begun(); });
    await Promise.race([started, writing]);
    const t0 = Date.now();
    await good(manage('revoke-profile', { id: carole }));
    assert.ok(Date.now() - t0 > 1000, 'la révocation attend l’écriture en cours');
    assert.equal(JSON.parse((await writing).stdout.split('\n')[0]).data.ok, true);
    assert.equal((await audit(await ok(`select id from public.reservations where hotel_room='601'`)))[0].employee_id, carole);
    await refused(desk(c, 'create', booking(602, { start: at('20:00') })));
    await good(manage('booking-rights', { id: alice, rights: 'none' }));
    await refused(desk(a, 'create', booking(603, { start: at('20:00') })));
    assert.equal((await good(station('desk', { ...a, action: 'context' }))).data.booking, false, 'la consultation #447 reste possible');
    await good(manage('booking-rights', { id: alice, rights: 'create,edit,cancel' }));
    await data(desk(a, 'context'));
    await ok(`update hotel_reception_private.sessions set expires_at=clock_timestamp()-interval '1 second' where employee_id=${lit(alice)}`);
    await refused(desk(a, 'context'));
    a = await open(postA, alice, '1357');
    await data(desk(a, 'context'));
    await good(manage('revoke-post', { id: postIds['Comptoir A'] }));
    await refused(desk(a, 'create', booking(604, { start: at('20:00') })));
    assert.equal(await count("hotel_room in ('602','603','604')"), '0');
    pass('révocation du salarié, du droit, du poste et de la session : effet immédiat et sérialisé');

    /* ---------- Repli ciblé ---------- */
    const kept = () => ok('select (select count(*) from public.reservations)||\' \'||(select count(*) from hotel_reception_private.booking_operations)||\' \'||(select count(*) from hotel_reception_private.booking_rights)');
    const switches = () => ok('select string_agg(restaurant_id||\':\'||enabled,\',\' order by enabled) from hotel_reception_private.booking_venues');
    const rollback = target => sql((target ? `set lf366.rollback_venue=${lit(target)};` : '') + read(prefix + 'hotel-reception-booking-v1.ROLLBACK.sql'));
    const total2 = await kept(), untouched = await switches();
    for (const [target, reason] of [[null, /non précisé/], [randomUUID(), /état inattendu/]]) {
      const run = await rollback(target);
      assert.ok(run.code !== 0 && reason.test(run.stderr), run.stderr);
      assert.equal(await switches(), untouched);
    }
    // Poste déjà ouvert dans l'établissement désarmé ; l'autre établissement continue d'écrire.
    const ouvert = await open(postA2, dora, '8642');
    await data(desk(ouvert, 'context'));
    const run = await rollback(venue);
    assert.equal(run.code, 0, run.stderr);
    assert.equal(await switches(), `${venue}:false,${otherVenue}:true`);
    for (const action of ['context', 'reservations']) await refused(desk(ouvert, action));
    await refused(desk(ouvert, 'create', booking(701, { start: at('20:00') })));
    assert.ok((await good(station('desk', { ...ouvert, action: 'reservations' }))).data.length > 0, 'la consultation #447 continue');
    assert.equal(await kept(), total2);
    assert.equal((await data(desk(b, 'create', booking(702, { start: at('20:00') })))).ok, true, 'établissement voisin intact');
    const twice = await rollback(venue);
    assert.ok(twice.code !== 0 && /état inattendu/.test(twice.stderr));
    pass('repli d’un seul établissement : poste ouvert ramené à la consultation, voisin intact, preuves conservées');

    /* ---------- Purge proposée ---------- */
    const purge = async (rows, digests, target = venue) => sql(`set lf366.purge_venue=${lit(target)};set lf366.purge_rows_before=${lit(rows)};set lf366.purge_digests_before=${lit(digests)};` + read(prefix + 'hotel-reception-booking-v1.PURGE.PROPOSAL.sql'));
    const ago = days => new Date(Date.now() - days * 86400000).toISOString();
    const missing = await sql(read(prefix + 'hotel-reception-booking-v1.PURGE.PROPOSAL.sql'));
    assert.ok(missing.code !== 0 && /à préciser/.test(missing.stderr));
    assert.ok((await purge(ago(1), ago(1))).code !== 0, 'plancher de 48 h');
    await ok(`update hotel_reception_private.booking_operations set created_at=case when operation='cancel' then now()-interval '40 days' else now()-interval '10 days' end where operation_key in (${lit(cancelKey)},${lit(key)})`);
    const neighbours = () => ok(`select count(*)||' '||count(request_digest) from hotel_reception_private.booking_operations where restaurant_id=${lit(otherVenue)}`), beside = await neighbours();
    const purged = await purge(ago(30), ago(5));
    assert.equal(purged.code, 0, purged.stderr);
    assert.match(purged.stderr, /1 ligne\(s\) supprimée\(s\), 1 empreinte\(s\) effacée\(s\)/);
    assert.equal(await neighbours(), beside);
    // Anti-rejeu après purge : la réservation n'existe plus, la preuve non plus, et l'ancienne clé reste refusée.
    await ok(`update hotel_reception_private.booking_venues set enabled=true where restaurant_id=${lit(venue)}`);
    const survivor = await open(postReloaded, alice, '1357'), oldInput = booking(801, { start: at('05:00') });
    const oldKey = await ticket(survivor), voidKey = await ticket(survivor), unusedKey = await ticket(survivor), recentKey = await ticket(survivor);
    const written = await data(desk(survivor, 'create', oldInput, oldKey));
    assert.equal(written.ok, true, JSON.stringify(written));
    const gone = written.reservation.id;
    assert.equal((await data(desk(survivor, 'settle', {}, voidKey))).state, 'void');
    await data(desk(survivor, 'cancel', { id: gone, version: (await row(gone)).edit_version }));
    await ok(`update hotel_reception_private.booking_tickets set issued_at=now()-interval '40 days' where operation_key in (${[oldKey, voidKey, unusedKey, recentKey].map(lit).join(',')});
      update hotel_reception_private.booking_operations set created_at=now()-interval '40 days' where operation_key in (${lit(oldKey)},${lit(voidKey)});`);
    const orphan = await sql(`delete from hotel_reception_private.booking_tickets where operation_key=${lit(oldKey)}`);
    assert.ok(orphan.code !== 0 && /foreign key/.test(orphan.stderr), 'un ticket ne disparaît pas avant son reçu');
    // Vérifiée tard (reçu récent, ticket ancien) : le ticket reste avec son reçu.
    assert.equal((await data(desk(survivor, 'settle', {}, recentKey))).state, 'void');
    const again2 = await purge(ago(30), ago(30));
    assert.equal(again2.code, 0, again2.stderr);
    for (const k of [oldKey, voidKey, unusedKey]) {
      await refused(desk(survivor, 'create', oldInput, k));
      assert.deepEqual(await data(desk(survivor, 'settle', {}, k)), unknown);
      await refused(desk(survivor, 'create', oldInput, k));
    }
    assert.equal((await data(desk(survivor, 'settle', {}, recentKey))).state, 'void');
    assert.equal(await count("hotel_room='801'"), '1', 'aucune recréation');
    assert.equal(await ok(`select count(*) from hotel_reception_private.booking_operations o where not exists (select 1 from hotel_reception_private.booking_tickets t where t.operation_key=o.operation_key)`), '0');
    pass('purge proposée : durées obligatoires, plancher technique, un seul établissement, ancienne clé toujours refusée');

    /* ---------- Replis du suivi et de l'identité PIN, un seul établissement ---------- */
    const H = 'hotel_reception_private.', at2 = (kind, target) => (target === undefined ? '' : `set lf366.rollback_venue=${lit(target)};`) + read(prefix + `hotel-reception-${kind}-v1.ROLLBACK.sql`);
    const undo = (kind, target) => sql(at2(kind, target));
    const names = JSON.parse(await ok(`select jsonb_agg(relname order by relname) from pg_class where relnamespace='hotel_reception_private'::regnamespace and relkind='r'`));
    // Lignes exactes d'un établissement, toutes tables du lot, et réservations.
    const rowsOf = async (target, skip = []) => JSON.parse(await ok('select jsonb_build_object(' + [...names.filter(name => !skip.includes(name)).map(name =>
      `'${name}',(select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from ${H}${name} t where to_jsonb(t)->>'restaurant_id'=${lit(target)})`),
      `'reservations',(select jsonb_agg(to_jsonb(t) order by t.id) from public.reservations t where t.restaurant_id=${lit(target)})`].join(',') + ')'));
    const rights = () => ok(`select md5(coalesce((select string_agg(oid::regprocedure::text||proowner::text||coalesce(proacl::text,''),',' order by oid) from pg_proc where pronamespace='hotel_reception_private'::regnamespace),'')
      ||(select string_agg(relname::text||relowner::text||coalesce(relacl::text,''),',' order by oid) from pg_class where relnamespace='hotel_reception_private'::regnamespace)||(select nspacl::text from pg_namespace where nspname='hotel_reception_private'))`);
    const flagsOf = target => ok(`select concat_ws(',',(select enabled::text from ${H}venues where restaurant_id=${lit(target)}),(select enabled::text from ${H}desk_venues where restaurant_id=${lit(target)}),(select enabled::text from ${H}booking_venues where restaurant_id=${lit(target)}))`);
    const arm = flags => ok(['venues', 'desk_venues', 'booking_venues'].map((name, n) => `update ${H}${name} set enabled=${flags[n]} where restaurant_id=${lit(venue)};`).join(''));
    const consult = proof => station('desk', { ...proof, action: 'reservations' }), whoami = proof => station('session', proof);
    const newCode = async (label, actor) => (await good(manage('issue-post', { label }, actor))).pairCode;
    await ok(`update ${H}posts set issued_at=issued_at-interval '2 hours'`); // plafond horaire d'associations, déjà testé
    const postR = await newPost('Repli A'), codeB = await newCode('Repli B', otherManager);
    let codeA = await newCode('Repli A en attente'), live = await open(postR, alice, '1357');
    const nb = await open(postB, bob, '9753');
    assert.deepEqual([await flagsOf(venue), await flagsOf(otherVenue)], ['true,true,true', 'true,true,true']);
    const grants = await rights();

    // Refus explicites : rien ne change, dans aucun établissement.
    let stateA = await rowsOf(venue), stateB = await rowsOf(otherVenue);
    const unchanged = async why => { assert.deepEqual([await rowsOf(venue), await rowsOf(otherVenue)], [stateA, stateB], why); };
    for (const kind of ['desk', 'pin']) for (const [target, reason] of [[undefined, /non précisé/], ['', /non précisé/], ['pas-un-uuid', /22P02/], [randomUUID(), /état inattendu/]]) {
      const run = await undo(kind, target);
      assert.ok(run.code !== 0 && reason.test(run.stderr), kind + ' ' + run.stderr);
      await unchanged(kind + target);
    }
    // Catalogue divergent : refus nommé. Chaque dérive est annulée avec sa transaction.
    const swaps = [
      ['fonction : pair(bytea)', `grant execute on function ${H}pair(bytea) to authenticated`],
      ['fonction : open_session(bytea,uuid,bytea)', `alter function ${H}open_session(bytea,uuid,bytea) security invoker`],
      ['fonction : session_state(bytea,bytea)', `create or replace function ${H}session_state(p_post bytea,p_token bytea) returns jsonb language sql stable security definer set search_path='' as $f$select '{"ok":true}'::jsonb$f$`],
      ['fonction : desk_read_v1(bytea,bytea,text)', `drop function ${H}desk_read_v1(bytea,bytea,text)`],
      ['fonction : close_session(bytea,bytea)', `alter function ${H}close_session(bytea,bytea) owner to rm_hotel_reception_writer`],
      ['table : sessions', `alter table ${H}sessions disable row level security`],
      ['déclencheur : zz_unexpected', `create trigger zz_unexpected before update on ${H}posts for each row execute function ${H}booking_activation_v1()`],
      ['module inconnu : mentions_venues', `create table ${H}mentions_venues(restaurant_id uuid,enabled boolean)`],
    ];
    for (const kind of ['desk', 'pin']) for (const [label, change] of swaps) {
      const run = await sql(`begin;${change};` + at2(kind, venue).replace('begin;', ''));
      assert.ok(run.code !== 0 && run.stderr.includes('catalogue inattendu') && run.stderr.includes(label), label + ' ' + run.stderr);
    }
    // Opérateur soumis à la RLS : refus, jamais un repli partiel silencieux.
    await ok(`create role lf366_limited nologin; grant usage on schema hotel_reception_private to lf366_limited; grant select,update on all tables in schema hotel_reception_private to lf366_limited;`);
    const limited = await sql(at2('pin', venue).replace('begin;', 'begin;set local role lf366_limited;'));
    assert.ok(limited.code !== 0 && /activation des réservations inattendue, rien n’est changé : table/.test(limited.stderr), limited.stderr);
    await ok('drop owned by lf366_limited; drop role lf366_limited');
    await unchanged('catalogue');
    assert.equal(await rights(), grants);

    pass(`replis #447 : UUID, état et ${swaps.length} dérives du catalogue refusés sans effet`);

    // Déclencheur d'activation : il s'exécute pendant le repli. Chaque dérive est réellement installée, puis réparée.
    const fn = `${H}booking_activation_v1`, onVenues = `on ${H}booking_venues for each row execute function`, kinds = ['booking', 'desk', 'pin'];
    assert.equal(await ok(`select md5(prosrc) from pg_proc where oid='${fn}()'::regprocedure`), 'dfd128408f661611d9a373b5b8ff1456', 'corps mesuré par PostgreSQL');
    const original = await ok(`select pg_get_functiondef('${fn}()'::regprocedure)`), owner = await ok(`select proowner::regrole from pg_proc where oid='${fn}()'::regprocedure`);
    const rebuild = `drop trigger if exists booking_activation_v1 on ${H}booking_venues;create trigger booking_activation_v1 before insert or update ${onVenues} ${fn}();`;
    // Corps piégé : au désarmement de A, il éteint aussi B. Preuve d'abord qu'il agirait vraiment.
    const trap = `create or replace function ${fn}() returns trigger language plpgsql security invoker set search_path='' as $f$begin
      if not new.enabled then update ${H}desk_venues set enabled=false where restaurant_id<>new.restaurant_id; end if; return new; end $f$;`;
    assert.equal((await ok(`begin;${trap}update ${H}booking_venues set enabled=false where restaurant_id=${lit(venue)};select enabled::text from ${H}desk_venues where restaurant_id=${lit(otherVenue)};rollback;`)).split('\n').at(-1), 'false', 'piège efficace sans contrôle');
    const elsewhere = `create function ${H}zz_other() returns trigger language plpgsql set search_path='' as $f$begin return new; end $f$;drop trigger booking_activation_v1 on ${H}booking_venues;`;
    const noOther = `${rebuild}drop function ${H}zz_other();`, retrigger = sqlText => `drop trigger booking_activation_v1 on ${H}booking_venues;create trigger booking_activation_v1 ${sqlText}`;
    const hooks = [
      ['corps remplacé', 'fonction', trap, original + ';'],
      ['autre fonction', 'déclencheur', `${elsewhere}create trigger booking_activation_v1 before insert or update ${onVenues} ${H}zz_other();`, noOther],
      ['absent', 'nombre', `drop trigger booking_activation_v1 on ${H}booking_venues;`, rebuild],
      ['désactivé', 'déclencheur', `alter table ${H}booking_venues disable trigger booking_activation_v1;`, rebuild],
      ['replica', 'déclencheur', `alter table ${H}booking_venues enable replica trigger booking_activation_v1;`, rebuild],
      ['always', 'déclencheur', `alter table ${H}booking_venues enable always trigger booking_activation_v1;`, rebuild],
      ['update seul', 'déclencheur', retrigger(`before update ${onVenues} ${fn}();`), rebuild],
      ['attribut', 'déclencheur', retrigger(`before insert or update of enabled ${onVenues} ${fn}();`), rebuild],
      ['condition', 'déclencheur', retrigger(`before insert or update on ${H}booking_venues for each row when (new.enabled) execute function ${fn}();`), rebuild],
      ['argument', 'déclencheur', retrigger(`before insert or update ${onVenues} ${fn}('x');`), rebuild],
      ['second déclencheur', 'nombre', `create trigger zz_extra before update ${onVenues} ${fn}();`, `drop trigger zz_extra on ${H}booking_venues;`],
      ['droit externe', 'fonction', `grant execute on function ${fn}() to authenticated;`, `revoke execute on function ${fn}() from authenticated;`],
      ['droit public', 'fonction', `grant execute on function ${fn}() to public;`, `revoke execute on function ${fn}() from public;`],
      ['security definer', 'fonction', `alter function ${fn}() security definer;`, `alter function ${fn}() security invoker;`],
      ['search_path', 'fonction', `alter function ${fn}() set search_path=public;`, `alter function ${fn}() set search_path='';`],
      ['propriétaire', 'fonction', `alter function ${fn}() owner to rm_hotel_reception_writer;`, `alter function ${fn}() owner to ${owner};`],
      ['RLS', 'table', `alter table ${H}booking_venues disable row level security;`, `alter table ${H}booking_venues enable row level security;`],
    ];
    for (const [label, reason, drift, repair] of hooks) {
      await ok(drift);
      const drifted = await rights();
      for (const run of await Promise.all(kinds.map(kind => undo(kind, venue)))) assert.ok(run.code !== 0 && run.stderr.includes('activation des réservations inattendue, rien n’est changé : ' + reason), label + ' ' + run.stderr);
      await unchanged(label);
      assert.equal(await rights(), drifted, label);
      await ok(repair);
    }
    assert.equal(await rights(), grants, 'catalogue rétabli');
    const nothing = await sql(`begin;drop table ${H}booking_venues cascade;` + at2('booking', venue).replace('begin;', ''));
    assert.ok(nothing.code !== 0 && /module de réservation absent/.test(nothing.stderr), nothing.stderr);
    await unchanged('module absent');
    pass(`replis : ${hooks.length} dérives du déclencheur d’activation refusées par les trois scripts, avant toute écriture`);

    // Effet exact du repli du suivi : deux interrupteurs de A, rien d'autre.
    const only = (before, after, changes) => { const expected = structuredClone(before); for (const [name, apply] of changes) expected[name] = expected[name].map(apply); assert.deepEqual(after, expected); };
    const off = line => ({ ...line, enabled: false });
    let run2 = await undo('desk', venue);
    assert.equal(run2.code, 0, run2.stderr);
    let after = await rowsOf(venue);
    only(stateA, after, [['desk_venues', off], ['booking_venues', off]]);
    assert.deepEqual(await rowsOf(otherVenue), stateB);
    assert.equal(await rights(), grants);
    await good(whoami(live)); await refused(consult(live)); await refused(desk(live, 'context'));
    await good(consult(nb)); await data(desk(nb, 'context'));
    await arm([true, true, false]); // suivi réarmé seul : les réservations ne reviennent pas d'elles-mêmes
    await good(consult(live)); await refused(desk(live, 'context'));
    await arm([true, true, true]);

    // Effet exact du repli de l'identité : interrupteurs, échéances de sessions et de codes en attente de A.
    stateA = await rowsOf(venue);
    run2 = await undo('pin', venue);
    assert.equal(run2.code, 0, run2.stderr);
    after = await rowsOf(venue);
    const stampOf = (name, key, field) => line => ({ ...line, [field]: after[name].find(x => x[key] === line[key])[field] });
    only(stateA, after, [['venues', off], ['desk_venues', off], ['booking_venues', off], ['sessions', stampOf('sessions', 'post_id', 'expires_at')], ['posts', stampOf('posts', 'id', 'pair_expires_at')]]);
    assert.ok(after.sessions.every(line => Date.parse(line.expires_at) <= Date.now() + 1000) && after.posts.every(line => !line.pair_expires_at || Date.parse(line.pair_expires_at) <= Date.now() + 1000));
    assert.deepEqual(await rowsOf(otherVenue), stateB);
    assert.equal(await rights(), grants);
    for (const attempt of [() => whoami(live), () => consult(live), () => desk(live, 'context'), () => station('open', { post: postR, employee: alice, pin: '1357' }), () => station('pair', { code: codeA }), () => manage('list')]) await refused(attempt());
    await good(whoami(nb)); await good(consult(nb)); await data(desk(nb, 'context'));
    const newB = (await good(station('pair', { code: codeB }))).credential;
    await good(whoami(await open(newB, bob, '9753')));
    const again3 = await undo('pin', venue);
    assert.ok(again3.code !== 0 && /état inattendu/.test(again3.stderr), 'seconde exécution refusée');
    // Identité réarmée seule : anciennes sessions et anciens codes morts, postes et profils conservés, enfants éteints.
    await arm([true, false, false]);
    await refused(whoami(live)); await refused(station('pair', { code: codeA }));
    live = await open(postR, alice, '1357');
    await good(whoami(live)); await refused(consult(live)); await refused(desk(live, 'context'));
    pass('replis #447 : effet exact sur un établissement, voisin et droits partagés identiques, aucun enfant réactivé');

    // Courses. La transaction tenue ouverte signale qu'elle a le verrou, puis valide après un délai.
    const hold = async (body, seconds) => {
      let ready; const taken = new Promise(done => { ready = done; }), started2 = Date.now();
      const done = sql(`${body}select 'EN COURS';select pg_sleep(${seconds});commit;`, out => { if (out.includes('EN COURS')) ready(); }).then(result => ({ ...result, ended: Date.now(), took: Date.now() - started2 }));
      const early = await Promise.race([taken.then(() => null), done]);
      assert.equal(early, null, early?.stderr);
      return { done };
    };
    const timed = async promise => ({ reply: await promise, at: Date.now() });
    const morning = n => booking(n, { start: new Date(Date.parse(at('05:00')) + ((n - 811) % 7 + 1) * 86400000).toISOString() }); // un jour par essai : jamais complet
    const proofs = who => `${hash('post', who.post)},${hash('session', who.token)}`;
    for (const kind of ['desk', 'pin']) {
      await arm([true, true, true]);
      live = await open(postR, alice, '1357');
      codeA = await newCode('Course A ' + kind);
      const spare = await newPost('Course ouverture ' + kind), codeB2 = await newCode('Course B ' + kind, otherManager);
      const keyA = await ticket(live), keyB = await ticket(nb), room2 = kind === 'desk' ? 811 : 821;
      // 1. Le repli tient le verrou : A attend puis reçoit le nouvel état ; B passe sans attendre.
      const held = await hold(at2(kind, venue).replace(/commit;\s*$/, ''), 3);
      const [pairA, openA, readA, writeA, ...besideB] = await Promise.all([station('pair', { code: codeA }), station('open', { post: spare, employee: alice, pin: '1357' }),
        consult(live), desk(live, 'create', morning(room2), keyA),
        station('pair', { code: codeB2 }), station('open', { post: newB, employee: bob, pin: '9753' }), consult(nb), desk(nb, 'create', morning(room2 + 1), keyB)].map(timed));
      const ended = await held.done;
      assert.equal(ended.code, 0, ended.stderr);
      for (const { reply, at: when } of besideB) { assert.equal(reply.status, 200, JSON.stringify(reply)); assert.ok(when < ended.ended, 'voisin sans attente'); }
      assert.equal(besideB[3].reply.data.ok, true, JSON.stringify(besideB[3].reply));
      assert.deepEqual([pairA, openA, readA, writeA].map(x => x.reply.status), kind === 'desk' ? [200, 200, 403, 403] : [403, 403, 403, 403], kind);
      assert.equal(await count(`hotel_room='${room2}'`), '0');
      assert.deepEqual([await flagsOf(venue), await flagsOf(otherVenue)], [kind === 'desk' ? 'true,false,false' : 'false,false,false', 'true,true,true']);
      // 2. Une écriture de A tient le verrou : le repli attend, l'écriture aboutit et reste.
      await arm([true, true, true]);
      live = await open(postR, alice, '1357');
      const key2 = await ticket(live);
      const writing2 = await hold(`begin;set local role ${gateway};select ${H}desk_booking_v1(${proofs(live)},'create',${lit(key2)},${lit(JSON.stringify(morning(room2 + 2)))}::jsonb);`, 2);
      const pending2 = undo(kind, venue).then(result => ({ ...result, at: Date.now() }));
      const wrote2 = await writing2.done, undone = await pending2;
      assert.equal(JSON.parse(wrote2.stdout.split('\n')[0]).data.ok, true, wrote2.stdout);
      assert.equal(undone.code, 0, undone.stderr);
      assert.ok(undone.at >= wrote2.ended - 500, 'le repli attend l’écriture');
      assert.equal(await count(`hotel_room='${room2 + 2}'`), '1');
      await refused(desk(live, 'context'));
    }
    pass('replis #447 : association, ouverture, suivi et écriture sérialisés chez A, sans attente chez B');

    // Attente bornée, et anomalie en plein milieu (sessions verrouillées après les interrupteurs) : tout revient.
    await arm([true, true, true]);
    live = await open(postR, alice, '1357');
    for (const [kind, body] of [['desk', `begin;select pg_advisory_xact_lock(hashtextextended('hotel-reception-pin-v1:'||${lit(venue)},0));`], ['pin', `begin;select 1 from ${H}sessions where restaurant_id=${lit(venue)} for update;`]]) {
      stateA = await rowsOf(venue); stateB = await rowsOf(otherVenue);
      const blocker = await hold(body, 6.5), late2 = await undo(kind, venue);
      assert.ok(late2.code !== 0 && /55P03/.test(late2.stderr), late2.stderr);
      await unchanged('délai ' + kind);
      await blocker.done;
    }
    await good(consult(live)); await data(desk(live, 'context'));
    assert.equal(await rights(), grants);
    pass('replis #447 : délai de 5 s et anomalie en cours de repli, retour complet à l’état initial');
  } finally { await db.stop(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
