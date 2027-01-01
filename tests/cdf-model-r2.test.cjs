'use strict';
// LF-CDF-01 A2R2 — recherche des clients réellement installés (veille, avant service) et
// libellé d'installation daté. Données fictives (cdf-service-fixture.mjs).
const test = require('node:test');
const assert = require('node:assert/strict');

const load = (async () => ({
  ...(await import('../ui/coupdefeu/cdf-model.mjs')),
  fx: await import('./fixtures/cdf-service-fixture.mjs')
}))();
globalThis.window = globalThis;

const ids = m => new Set([...m.lanes.now, ...m.lanes.soon, ...m.lanes.later.flatMap(g => g.entries), ...m.lanes.seated].map(e => e.id));
const seatedIds = m => m.lanes.seated.map(e => e.id);

test('nom d’un client installé depuis la veille : « Veille » le retrouve (installés et à vérifier)', async () => {
  const {buildCommandModel, fx} = await load;
  const m = buildCommandModel(fx.rushSnapshot(), {query: 'Veille'});
  assert.deepEqual(seatedIds(m), ['res-yesterday']);
  assert.deepEqual(m.verify.map(e => e.id), ['res-yesterday']);
  assert.equal(m.searching, true);
});

test('nom + table : « Veille T14 », « veille 14 » le retrouvent ; « T14 » garde aussi l’arrivée en attente', async () => {
  const {buildCommandModel, fx} = await load;
  const s = fx.rushSnapshot();
  for (const q of ['Veille T14', 'veille 14', 'VEILLE table 14']) assert.deepEqual(seatedIds(buildCommandModel(s, {query: q})), ['res-yesterday'], q);
  const t14 = buildCommandModel(s, {query: 'T14'});
  assert.ok(ids(t14).has('res-yesterday')); assert.ok(ids(t14).has('res-nakamura'), 'union avec le résultat actuel');
  assert.deepEqual(seatedIds(buildCommandModel(s, {query: 'Veille T15'})), [], 'nom + mauvaise table : aucun');
});

test('installé réservé avant le service : nom, chambre et nom + table le retrouvent', async () => {
  const {buildCommandModel, fx} = await load;
  const base = fx.rushSnapshot();
  const before = base.reservations.filter(r => r.status === 'seated' && r.date === base.now.date && r.time < base.service.start && r.client);
  assert.ok(before.length >= 2, 'installés réservés avant le service dans la fixture');
  const named = before[0];
  // Client d'hôtel installé avant le service : chambre fictive 512 sur une ligne réelle de la fixture.
  const roomed = {...before[1], hotelRoom: '512', type: 'hotel'};
  const s = fx.rushSnapshot({reservations: base.reservations.map(r => r.id === roomed.id ? roomed : r)});
  assert.ok(seatedIds(buildCommandModel(s, {query: named.client})).includes(named.id));
  assert.ok(seatedIds(buildCommandModel(s, {query: roomed.hotelRoom})).includes(roomed.id), 'numéro de chambre');
  assert.ok(seatedIds(buildCommandModel(s, {query: `${named.client} T${named.tables[0]}`})).includes(named.id));
});

test('contre-exemples : futur, annulé, hors service non installé, autre nom : jamais ajoutés', async () => {
  const {buildCommandModel, fx} = await load;
  const base = fx.rushSnapshot();
  const y = base.reservations.find(r => r.id === 'res-yesterday');
  const s = fx.rushSnapshot({reservations: [...base.reservations,
    {...y, id: 'fut-veille', date: '2027-01-02', time: '20:00', status: 'confirmed', seatedAt: null},
    {...y, id: 'can-veille', date: base.now.date, time: '19:30', status: 'cancelled', seatedAt: null},
    {...y, id: 'out-veille', date: base.now.date, time: '22:45', status: 'confirmed', seatedAt: null}]});
  const m = buildCommandModel(s, {query: 'Veille'});
  assert.deepEqual([...ids(m)], ['res-yesterday'], 'seul l’installé réel');
  const out = base.reservations.find(r => r.time === '22:45');
  assert.ok(out && out.status !== 'seated');
  assert.equal(ids(buildCommandModel(base, {query: out.client || out.hotelRoom})).has(out.id), false, 'arrivée hors service non installée : non ajoutée');
});

test('aucun élargissement : tout résultat de recherche figure déjà dans la vue sans recherche', async () => {
  const {buildCommandModel, fx} = await load;
  const s = fx.rushSnapshot();
  const all = ids(buildCommandModel(s, {}));
  for (const q of ['Veille', 'T14', 'Joly', '214', 'Lambert', 'a', 'Veille T14']) {
    const found = ids(buildCommandModel(s, {query: q}));
    for (const id of found) assert.ok(all.has(id), `${q} : ${id} hors vue`);
  }
  const counters = buildCommandModel(s, {}).counters;
  const searched = buildCommandModel(s, {query: 'Veille'}).counters;
  assert.equal(searched.totalCovers, counters.totalCovers, 'compteurs hors recherche');
});

test('libellé d’installation : jour différent, même jour, absence ou valeur invalide', async () => {
  const {installedLabel, fx} = await load;
  const now = {date: fx.DAY, time: fx.NOW};
  assert.deepEqual(installedLabel({seatedAt: fx.parisISO('2026-12-30', '23:20')}, now),
    {time: '23:20', day: '30 déc.', sameDay: false, text: 'Installé le 30 déc. à 23:20', short: 'installé le 30 déc.'});
  assert.deepEqual(installedLabel({seatedAt: fx.parisISO(fx.DAY, '19:40')}, now),
    {time: '19:40', day: null, sameDay: true, text: 'Installé à 19:40', short: 'installé'});
  assert.equal(installedLabel({seatedAt: null}, now), null, 'aucune heure inventée');
  assert.equal(installedLabel({seatedAt: 'pas-une-date'}, now), null);
  assert.equal(installedLabel({time: '19:00'}, now), null, 'l’heure de réservation n’est pas une heure d’installation');
});
