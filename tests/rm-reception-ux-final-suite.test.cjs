'use strict';
// RM-RECEPTION-UX-FINAL-SUITE (#360) — jauges #384 (consommation fail-closed), projection des
// mentions privées dans l'instantané partagé, pierre tombale des mentions. Données fictives.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const load = file => (file.endsWith('.js')
  ? import('data:text/javascript;base64,' + Buffer.from(read(file)).toString('base64'))
  : import(path.join(root, file)));

const NOW = Date.parse('2026-12-23T11:00:00Z');
const parisInstant = (date, time) => Date.parse(date + 'T' + time + ':00+01:00');
const iso = (date, time) => new Date(parisInstant(date, time)).toISOString();
const known = (date, time, free, open = 40, observedAt = new Date(NOW).toISOString()) =>
  ({ start: iso(date, time), status: 'known', openSeats: open, freeSeats: free, observedAt });

function capacityRpc(reply) {
  const calls = [];
  const rpc = (name, args) => { calls.push({ name, args }); return Promise.resolve(reply(name, args, calls.length)); };
  return { rpc, calls };
}

test('Capacité #384 : lots de 8 instants, valeurs serveur cohérentes et fraîches seulement', async () => {
  const { createCapacityGateway, CAPACITY_RPC, CAPACITY_LABEL } = await load('ui/reception/capacity-gateway.mjs');
  assert.equal(CAPACITY_RPC, 'rm384_reception_slot_capacity_v1');
  assert.equal(CAPACITY_LABEL, 'Places libres sur tables ouvertes');
  const times = Array.from({ length: 11 }, (_, i) => '12:' + String(i * 5).padStart(2, '0'));
  const { rpc, calls } = capacityRpc((name, { p_starts }) => ({ data: p_starts.map(start => {
    const time = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(new Date(start));
    if (time === '12:05') return { start, status: 'unknown', openSeats: 40, freeSeats: null, observedAt: new Date(NOW).toISOString() };
    if (time === '12:10') return { start, status: 'unavailable', openSeats: null, freeSeats: null, observedAt: new Date(NOW).toISOString() };
    if (time === '12:15') return { start, status: 'known', openSeats: 10, freeSeats: 12, observedAt: new Date(NOW).toISOString() };   // incohérent
    if (time === '12:20') return { start, status: 'known', openSeats: 10, freeSeats: -1, observedAt: new Date(NOW).toISOString() };
    if (time === '12:25') return { start, status: 'known', openSeats: 10, freeSeats: 4, observedAt: new Date(NOW - 600000).toISOString() }; // périmé
    if (time === '12:30') return { start, status: 'known', openSeats: 10, freeSeats: 4.5, observedAt: new Date(NOW).toISOString() };
    if (time === '12:35') return { start: iso('2026-12-23', '19:00'), status: 'known', openSeats: 10, freeSeats: 4, observedAt: new Date(NOW).toISOString() }; // autre instant
    return { start, status: 'known', openSeats: 40, freeSeats: 18, observedAt: new Date(NOW).toISOString() };
  }) }));
  const gateway = createCapacityGateway({ rpc, parisInstant, clock: () => NOW });
  const result = await gateway.read({ date: '2026-12-23', times });
  assert.deepEqual(calls.map(call => [call.name, call.args.p_starts.length]), [[CAPACITY_RPC, 8], [CAPACITY_RPC, 3]]);
  assert.equal(gateway.active, true);
  assert.deepEqual(gateway.entry(result, '12:00'), { state: 'known', open: 40, free: 18, observedAt: NOW });
  for (const time of ['12:05', '12:10', '12:15', '12:20', '12:25', '12:30', '12:35'])
    assert.deepEqual(gateway.entry(result, time), { state: 'unknown' }, time + ' : aucun chiffre');
  assert.equal(Object.keys(calls[0].args).join(), 'p_starts', 'seuls des instants sont transmis (aucun couvert, aucune chambre)');
});

test('Capacité #384 : RPC absente ou refusée → contrat inactif ; réseau → erreur, aucune valeur', async () => {
  const { createCapacityGateway } = await load('ui/reception/capacity-gateway.mjs');
  for (const code of ['PGRST202', '42883', '42501']) {
    const { rpc, calls } = capacityRpc(() => ({ data: null, error: { code } }));
    const gateway = createCapacityGateway({ rpc, parisInstant, clock: () => NOW });
    assert.equal(await gateway.read({ date: '2026-12-23', times: ['12:00'] }), null, code);
    assert.equal(gateway.active, false);
    assert.equal(await gateway.read({ date: '2026-12-23', times: ['12:00'] }), null);
    assert.equal(calls.length, 1, code + ' : plus aucun appel une fois le contrat absent');
  }
  const broken = createCapacityGateway({ rpc: () => Promise.resolve({ data: [{}, {}] }), parisInstant, clock: () => NOW });
  await assert.rejects(broken.read({ date: '2026-12-23', times: ['12:00'] }), { code: 'CAPACITY_CONTRACT' });
  const network = createCapacityGateway({ rpc: () => Promise.resolve({ error: { code: '08006', message: 'réseau' } }), parisInstant, clock: () => NOW });
  await assert.rejects(network.read({ date: '2026-12-23', times: ['12:00'] }));
  const offline = createCapacityGateway({ rpc: () => assert.fail('aucun appel hors connexion'), parisInstant, online: () => false });
  await assert.rejects(offline.read({ date: '2026-12-23', times: ['12:00'] }), { code: 'OFFLINE' });
});

test('Capacité #384 : vieillissement, hors connexion et relecture à mi-vie', async () => {
  const { createCapacityGateway } = await load('ui/reception/capacity-gateway.mjs');
  let now = NOW, net = true;
  const gateway = createCapacityGateway({ rpc: () => Promise.resolve({ data: [known('2026-12-23', '12:00', 6)] }), parisInstant, clock: () => now, online: () => net });
  const result = await gateway.read({ date: '2026-12-23', times: ['12:00'] });
  assert.equal(gateway.entry(result, '12:00').free, 6);
  assert.equal(gateway.shouldRefresh(result), false);
  now += 61000;
  assert.equal(gateway.shouldRefresh(result), true, 'relu avant d’être périmé');
  assert.equal(gateway.entry(result, '12:00').state, 'known');
  net = false;
  assert.equal(gateway.entry(result, '12:00').state, 'unknown', 'hors connexion : à revérifier');
  net = true;
  now = NOW + 121000;
  assert.equal(gateway.entry(result, '12:00').state, 'unknown', 'périmé : à revérifier');
});

test('Mentions : projection serveur dans l’instantané, fail-closed, par lots autorisés', async () => {
  const { readGuestMentionsProjection, projectGuestMentions, MENTIONS_READ_RPC } = await load('service-sync.js');
  assert.equal(MENTIONS_READ_RPC, 'guest_mentions_read_v1');
  const rows = Array.from({ length: 450 }, (_, i) => ({ id: 'r' + i, guest_name: 'Client fictif ' + i }));
  const calls = [];
  const client = { rpc: async (name, args) => {
    calls.push([name, args.p_ids.length]);
    return { data: args.p_ids.filter(id => id !== 'r3').map(id => ({ id, revision: id === 'r1' ? 3 : 1, mentions: id === 'r1' ? null : { v: 1, vip: true, regular: false, occasion: null } })) };
  } };
  const map = await readGuestMentionsProjection(client, rows);
  assert.deepEqual(calls, [[MENTIONS_READ_RPC, 200], [MENTIONS_READ_RPC, 200], [MENTIONS_READ_RPC, 50]]);
  const projected = projectGuestMentions(rows, map);
  assert.deepEqual(projected[0].guest_mentions, { v: 1, vip: true, regular: false, occasion: null });
  assert.equal(projected[0].guest_mentions_revision, 1);
  assert.equal(projected[1].guest_mentions_revision, 3);
  assert.equal(projected[1].guest_mentions, null, 'pierre tombale : aucune mention');
  assert.equal(Object.hasOwn(projected[3], 'guest_mentions'), false, 'non autorisée par le serveur : aucun champ');
  const stale=[{id:'r3',guest_mentions:{v:1,vip:true},guest_mentions_revision:99}];
  assert.deepEqual(projectGuestMentions(stale,null),[{id:'r3'}]);
  assert.deepEqual(projectGuestMentions(stale,map),[{id:'r3'}]);
  for (const reply of [{ error: { code: 'PGRST202' } }, { error: { code: '42501' } }, { data: null }, { data: [{ id: 'r0', revision: -1, mentions: null }] }, { data: [{ id: 'r0', revision: 1, mentions: [] }] }, { data: [{ id: 'foreign', revision: 0, mentions: null }] }, { data: [{ id: 'r0', revision: 0, mentions: null }, { id: 'r0', revision: 1, mentions: null }] }]) {
    const none = await readGuestMentionsProjection({ rpc: async () => reply }, rows.slice(0, 2));
    assert.equal(none, null, JSON.stringify(reply));
    assert.equal(projectGuestMentions(rows, none), rows, 'aucune projection, aucune valeur supposée');
  }
  assert.equal(await readGuestMentionsProjection({ rpc: async () => { throw new TypeError('offline'); } }, rows), null);
  assert.equal(await readGuestMentionsProjection(client, []), null, 'aucun identifiant : aucun appel');
});

test('Mentions : verrou fermé, aucune RPC privée même si des mentions historiques existent', async () => {
  const { readRevisionSnapshot } = await load('service-sync.js');
  const calls = [];
  const client = {
    rpc: async name => {
      calls.push(name);
      if (name === 'service_sync_state_v1') return { data: { revision: '7', server_time: '2030-01-01T00:00:00Z', capabilities: {} } };
      return { data: [{ id: 'a', revision: 3, mentions: { v: 1, vip: true } }] };
    },
    from(name) {
      const rows = name === 'reservations' ? [{ id: 'a', guest_mentions: { v: 1, vip: true }, guest_mentions_revision: 99 }] : name === 'restaurant_hours' ? [{ id: 'h' }] : [];
      const query = { select() { return query; }, order() { return query; }, range: async () => ({ data: rows, count: rows.length }) };
      return query;
    },
  };
  const snapshot = await readRevisionSnapshot(client);
  assert.deepEqual(calls, ['service_sync_state_v1', 'service_sync_state_v1']);
  assert.deepEqual(snapshot.reservations, [{ id: 'a' }]);
  assert.equal((await load('service-rooms/placement-scope.mjs')).RM393_MENTIONS_RACCORD,false, 'closed outside approved DEV');
  assert.match(read('service-rooms/placement-scope.mjs'), /export const RM393_MENTIONS_RACCORD=activateDevRelease\(true\);/);
  assert.match(read('supabase-service-bridge.js'), /readRevisionSnapshot\(supabase,\{mentionsEnabled:RM393_MENTIONS_RACCORD\}\)/);
  assert.match(read('ui/reception/connected.mjs'), /RM393_MENTIONS_RACCORD\s*\?\s*createMentionsGateway/);
  assert.match(read('rm-livefloor-connection.mjs'), /RM393_MENTIONS_RACCORD && restaurant\(\)\) void floorApi\(current\).guestMentionsEnabled/);
});

test('Mentions : lecture dans la même barrière de révision que l’instantané', async () => {
  const { readRevisionSnapshot } = await load('service-sync.js');
  let revision = 7, order = [];
  const client = {
    rpc: async name => {
      order.push(name);
      if (name === 'service_sync_state_v1') return { data: { revision: String(revision), server_time: '2030-01-01T00:00:00Z', capabilities: {} } };
      // Une mention écrite pendant la lecture fait avancer la révision : nouvel essai complet.
      if (order.filter(n => n === name).length === 1) revision++;
      return { data: [{ id: 'a', revision: 2, mentions: { v: 1, vip: false, regular: true, occasion: null } }] };
    },
    from(name) {
      const rows = name === 'reservations' ? [{ id: 'a' }] : name === 'restaurant_hours' ? [{ id: 'h' }] : [];
      const query = { select() { return query; }, order() { return query; }, range: async () => ({ data: rows, count: rows.length }) };
      return query;
    },
  };
  const snapshot = await readRevisionSnapshot(client,{mentionsEnabled:true});
  assert.deepEqual(order, ['service_sync_state_v1', 'guest_mentions_read_v1', 'service_sync_state_v1', 'service_sync_state_v1', 'guest_mentions_read_v1', 'service_sync_state_v1']);
  assert.equal(snapshot.revision, '8');
  assert.deepEqual(snapshot.reservations[0].guest_mentions, { v: 1, vip: false, regular: true, occasion: null });
});

test('Mentions : la Réception retient la révision d’une pierre tombale et la renvoie à l’écriture', async () => {
  const { createMentionsGateway } = await load('ui/reception/mentions-gateway.mjs');
  const calls = [];
  const gateway = createMentionsGateway({ rpc: async (name, args) => {
    calls.push([name, args]);
    if (name === 'guest_mentions_read_v1') return { data: [{ id: 'a', revision: 4, mentions: null }] };
    return { data: { id: 'a', revision: 5, mentions: { v: 1, vip: true, regular: false, occasion: null } } };
  } });
  await gateway.load(['a']);
  assert.equal(gateway.entry('a').revision, 4);
  assert.equal(gateway.entry('a').mentions.vip, false);
  await gateway.write('a', null, { vip: true, regular: false, occasion: null }, 4);
  assert.equal(calls[1][1].p_revision, 4, 'jamais 0 après une suppression (pas d’ABA)');
  assert.equal(gateway.entry('a').revision, 5);
});

test('Périmètre : jauges et salles partagent le verrou DEV de release', async () => {
  const connected = read('ui/reception/connected.mjs');
  assert.match(connected, /export const RM384_CAPACITY_RACCORD = RM384_ROOM_STATE_RACCORD;/);
  assert.equal((await load('service-rooms/placement-scope.mjs')).RM384_ROOM_STATE_RACCORD,false, 'closed outside approved DEV');
  assert.match(read('service-rooms/placement-scope.mjs'), /export const RM384_ROOM_STATE_RACCORD=activateDevRelease\(true\);/);
  assert.match(connected, /RM384_CAPACITY_RACCORD\s*\?\s*createCapacityGateway/);
  const space = read('ui/reception/reception-space.mjs');
  assert.doesNotMatch(space, /guests[^\n]*capacity\.read|capacity\.read\([^)]*guests/, 'la capacité ne dépend pas des couverts');
  const css = read('ui/reception/reception.css');
  assert.match(css, /animation: rmReceptionFill 720ms cubic-bezier\(\.22, 1, \.36, 1\) both; animation-delay: calc\(var\(--i, 0\) \* 35ms\);/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\n  \.rmReceptionMeterFill, \.rmReceptionSlots\.is-filling \.rmReceptionMeterFill \{ animation: none; transition: none; \}/);
  const sql = read('supabase/proposals/rm-reception-ux-final/guest-mentions-private-v1.PROPOSAL.sql');
  assert.match(sql, /pierre tombale/i);
  assert.doesNotMatch(sql, /delete from private\.rm_guest_mentions_v1/, 'aucune suppression de ligne : révision monotone');
  const rollback = read('supabase/proposals/rm-reception-ux-final/guest-mentions-private-v1.ROLLBACK.sql');
  assert.doesNotMatch(rollback, /drop table/i, 'le repli ne détruit pas les mentions');
  assert.equal(fs.readdirSync(path.join(root, 'supabase/migrations')).some(name => /mention|rm384/i.test(name)), false, 'aucune migration activée');
});
