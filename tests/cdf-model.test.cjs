'use strict';
// Poste de commande Coup de feu — modèle pur (files, compteurs, prochaine action, tables).
// Aucune règle métier nouvelle : les catégories viennent de service-v3-express-data.mjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const load = async () => ({
  ...(await import('../ui/coupdefeu/cdf-model.mjs')),
  fx: await import('./fixtures/cdf-service-fixture.mjs')
});
const ids = entries => entries.map(e => e.row.id);
const flat = model => [...model.lanes.now, ...model.lanes.soon, ...model.lanes.later.flatMap(g => g.entries), ...model.lanes.seated];

test('CDF modèle : 150 à 200 couverts répartis dans les quatre files, sans état terminal', async () => {
  const {buildCommandModel, fx} = await load();
  const s = fx.rushSnapshot(), m = buildCommandModel(s);
  assert.equal(m.status, 'ready');
  const all = flat(m), covers = all.reduce((n, e) => n + e.row.guests, 0);
  assert.ok(covers >= 150 && covers <= 200, `couverts ${covers}`);
  assert.equal(new Set(ids(all)).size, all.length, 'aucun doublon');
  for (const id of ['res-released', 'res-cancelled', 'res-noshow']) assert.ok(!ids(all).includes(id), id);
  assert.deepEqual(ids(m.lanes.now).slice(0, 2), ['res-lambert', 'res-ch318'], 'arrivés en tête');
  assert.deepEqual(ids(m.lanes.now).slice(2), ['res-duval', 'res-nakamura', 'res-bernard'], 'retards du plus ancien au plus récent');
  assert.ok(m.lanes.soon.every(e => e.kind === 'imminent' && e.minutes >= 0 && e.minutes <= 15));
  assert.ok(m.lanes.later.every(g => /^\d{2}:\d{2}$/.test(g.quarter) && g.entries.every(e => e.kind === 'upcoming')));
  assert.equal(m.lanes.later[0].quarter, '20:30');
});

test('CDF modèle : compteurs réellement calculés et prochaine action', async () => {
  const {buildCommandModel, fx} = await load();
  const s = fx.rushSnapshot(), m = buildCommandModel(s);
  const c = m.counters;
  assert.equal(c.now, 5); assert.equal(c.late, 3); assert.equal(c.arrived, 2);
  assert.equal(c.nowCovers, 4 + 2 + 6 + 2 + 3);
  assert.equal(c.soonCovers, fx.coversOf(m.lanes.soon.map(e => e.row)));
  assert.equal(c.seated, m.lanes.seated.length);
  assert.equal(c.seatedCovers, fx.coversOf(m.lanes.seated.map(e => e.row)));
  assert.equal(c.verify, 4, 'trois fins estimées dépassées + la veille');
  assert.equal(c.scopeLabel, null);
  assert.equal(m.next.row.id, 'res-lambert');
  assert.equal(m.charge, null, 'aucun seuil inventé sans donnée serveur');
});

test('CDF modèle : seuil de charge seulement s’il vient du serveur et si la vue est fraîche', async () => {
  const {buildCommandModel, fx} = await load();
  assert.deepEqual(buildCommandModel(fx.rushSnapshot({charge: {current: 54, limit: 61, blocked: false}})).charge, {current: 54, limit: 61, over: false});
  assert.equal(buildCommandModel(fx.rushSnapshot({charge: {current: 54, limit: 61}, fresh: false})).charge, null);
});

test('CDF modèle : installé au-delà de la durée reste installé ; départ constatable avant la borne', async () => {
  const {buildCommandModel, fx} = await load();
  const m = buildCommandModel(fx.rushSnapshot());
  const t8 = m.lanes.seated.find(e => e.row.tables.includes(8));
  assert.equal(t8.kind, 'seated'); assert.equal(t8.overMinutes, 20);
  const t1 = m.lanes.seated.find(e => e.row.tables.includes(1));
  assert.equal(t1.overMinutes, null, 'pas de « dépassé de -X »');
  assert.equal(t1.departureCheckable, true, 'Constater le départ disponible avant la fin estimée');
  assert.deepEqual(m.lanes.seated.slice(0, 4).map(e => e.overMinutes > 0), [true, true, true, true], 'dépassés en tête');
  assert.ok(m.verify.every(e => e.overMinutes > 0));
});

test('CDF modèle : occupant de la veille conservé (table toujours occupée)', async () => {
  const {buildCommandModel, fx} = await load();
  const m = buildCommandModel(fx.rushSnapshot());
  const y = m.lanes.seated.find(e => e.row.id === 'res-yesterday');
  assert.ok(y, 'présent dans Installés');
  assert.ok(y.overMinutes > 0);
  assert.ok(!m.free.flatMap(g => g.tables).some(t => t.number === 14), 'table 14 non proposée comme sans client');
});

test('CDF modèle : table fusionnée = un seul dossier, deux tables', async () => {
  const {buildCommandModel, fx} = await load();
  const m = buildCommandModel(fx.rushSnapshot());
  const moreau = flat(m).filter(e => e.row.id === 'res-moreau');
  assert.equal(moreau.length, 1); assert.deepEqual(moreau[0].row.tables, [23, 24]);
});

test('CDF modèle : filtre salle cohérent pour files, compteurs, prochaine action et tables', async () => {
  const {buildCommandModel, fx} = await load();
  const m = buildCommandModel(fx.rushSnapshot(), {roomId: 'room-salon'});
  assert.ok(flat(m).every(e => e.roomId === 'room-salon'));
  assert.equal(m.counters.now, 1); assert.equal(m.next.row.id, 'res-duval');
  assert.ok(m.free.flatMap(g => g.tables).every(t => t.roomId === 'room-salon'));
  assert.equal(m.rooms.find(r => r.id === 'room-main').now, 4);
});

test('CDF modèle : recherche sans résultat ⇒ aucune prochaine action ni CTA hors périmètre', async () => {
  const {buildCommandModel, fx} = await load();
  const m = buildCommandModel(fx.rushSnapshot(), {query: 'zzz'});
  assert.equal(m.searching, true); assert.equal(m.next, null);
  assert.equal(flat(m).length, 0);
  assert.equal(m.counters.scopeLabel, 'Vue du service hors recherche');
});

test('CDF modèle : recherche par chambre et par table', async () => {
  const {buildCommandModel, fx} = await load();
  assert.deepEqual(ids(flat(buildCommandModel(fx.rushSnapshot(), {query: '318'}))), ['res-ch318']);
  const t14 = ids(flat(buildCommandModel(fx.rushSnapshot(), {query: 'table 14'})));
  assert.ok(t14.includes('res-nakamura') && t14.includes('res-yesterday'));
});

test('CDF modèle : mentions #440 et allergies selon autorisation', async () => {
  const {buildCommandModel, fx} = await load();
  const lambert = buildCommandModel(fx.rushSnapshot()).lanes.now[0];
  assert.deepEqual(lambert.badges.map(b => [b.key, b.icon]), [['vip', 'crown'], ['wedding', 'heart']]);
  const ch318 = buildCommandModel(fx.rushSnapshot()).lanes.now[1];
  assert.equal(ch318.badges[0].key, 'allergy'); assert.equal(ch318.badges[0].detail, 'Arachides (sévère)');
  assert.equal(ch318.label, 'Chambre 318'); assert.equal(ch318.anonymous, true); assert.equal(ch318.guestType, 'hotel');
  const hidden = buildCommandModel(fx.rushSnapshot(), {allergiesVisible: false}).lanes.now[1];
  assert.ok(!hidden.badges.some(b => b.key === 'allergy'));
  const fontaine = buildCommandModel(fx.rushSnapshot()).lanes.soon.find(e => e.row.id === 'res-fontaine');
  assert.deepEqual(fontaine.badges.map(b => b.icon), ['cake']);
});

test('CDF modèle : accompagnement par un autre poste écarté de la prochaine action', async () => {
  const {buildCommandModel, fx} = await load();
  const s = fx.rushSnapshot();
  const claimOf = row => row.id === 'res-lambert' ? 'other' : row.id === 'res-bernard' ? 'own' : null;
  const m = buildCommandModel(s, {claimOf});
  assert.equal(m.next.row.id, 'res-bernard', 'son propre accompagnement d’abord');
  assert.equal(m.lanes.now.find(e => e.row.id === 'res-lambert').claim, 'other');
  const m2 = buildCommandModel(s, {claimOf: row => row.id === 'res-lambert' ? 'other' : null});
  assert.equal(m2.next.row.id, 'res-ch318');
});

test('CDF modèle : chargement, données périmées et service vide', async () => {
  const {buildCommandModel, fx} = await load();
  assert.equal(buildCommandModel(fx.rushSnapshot({loaded: false, reservations: []})).status, 'loading');
  const stale = buildCommandModel(fx.rushSnapshot({fresh: false}));
  assert.equal(stale.status, 'ready'); assert.equal(stale.stale, true);
  const empty = buildCommandModel(fx.rushSnapshot({reservations: [], service: null}));
  assert.equal(empty.next, null); assert.equal(empty.counters.totalCovers, 0);
  assert.equal(empty.free.reduce((n, g) => n + g.tables.length, 0), fx.TABLES.length);
});

test('CDF modèle : après libération (révision serveur), aucun client fantôme', async () => {
  const {buildCommandModel, fx} = await load();
  const s = fx.rushSnapshot();
  const before = buildCommandModel(s);
  const t8 = s.reservations.find(r => r.status === 'seated' && r.tables.includes(8));
  const after = buildCommandModel({...s, revision: 'rev-2', reservations: s.reservations.map(r => r === t8 ? {...r, status: 'released'} : r)});
  assert.ok(!flat(after).some(e => e.row.id === t8.id));
  assert.equal(after.counters.seated, before.counters.seated - 1);
  assert.equal(after.counters.verify, before.counters.verify - 1);
  assert.ok(after.free.flatMap(g => g.tables).some(t => t.number === 8));
});

test('CDF modèle : tables sans client enregistré groupées par places, avec prochaine réservation', async () => {
  const {buildCommandModel, fx} = await load();
  const m = buildCommandModel(fx.rushSnapshot());
  const caps = m.free.map(g => g.capacity);
  assert.deepEqual(caps, [...caps].sort((a, b) => a - b));
  const t7 = m.free.flatMap(g => g.tables).find(t => t.number === 7);
  assert.equal(t7.nextTime, '20:18');
  assert.ok(!m.free.flatMap(g => g.tables).some(t => t.number === 8), 'table occupée exclue');
});

test('CDF modèle : heures toujours au format HH:MM (pas de rupture)', async () => {
  const {formatClock, formatDuration} = await load();
  assert.equal(formatClock('9:05'), '09:05'); assert.equal(formatClock('19:55'), '19:55');
  assert.equal(formatDuration(5), '5\u00a0min'); assert.equal(formatDuration(75), '1\u00a0h\u00a015');
});

// ---------- A1R2 (revue Oscar) ----------
test('CDF R2 modèle : fixture exacte — 50 dossiers, 186 couverts ; hors service et terminaux exclus', async () => {
  const {buildCommandModel, fx} = await load();
  const m = buildCommandModel(fx.rushSnapshot());
  const all = flat(m);
  assert.equal(all.length, 50); assert.equal(all.reduce((n, e) => n + e.row.guests, 0), 186);
  assert.equal(m.counters.totalCovers, 186);
  for (const time of ['22:45', '23:00']) assert.ok(!all.some(e => e.row.time === time), `${time} après la fin du service (22:30)`);
});

test('CDF R2 modèle : recherche sans résultat ⇒ aucune action ni table hors filtre ; compteurs étiquetés', async () => {
  const {buildCommandModel, fx} = await load();
  const m = buildCommandModel(fx.rushSnapshot(), {query: 'zzz'});
  assert.equal(m.next, null);
  assert.deepEqual(m.verify, [], 'pas de « départ à vérifier » hors recherche');
  assert.deepEqual(m.free, [], 'pas de table proposée hors recherche');
  assert.equal(m.counters.scopeLabel, 'Vue du service hors recherche');
  const t7 = buildCommandModel(fx.rushSnapshot(), {query: 'table 7'});
  assert.deepEqual(t7.free.flatMap(g => g.tables).map(t => t.number), [7], 'seule la table cherchée');
});

test('CDF R2 modèle : vue périmée ⇒ lecture seule, prochaine action visible mais sans geste', async () => {
  const {buildCommandModel, fx} = await load();
  const m = buildCommandModel(fx.rushSnapshot({fresh: false}));
  assert.equal(m.readOnly, true);
  assert.equal(m.next.row.id, 'res-lambert');
  assert.ok(flat(m).every(e => e.actionable === false));
  const live = buildCommandModel(fx.rushSnapshot());
  assert.equal(live.readOnly, false);
  assert.equal(live.next.actionable, true);
});

test('CDF R2 modèle : allergies non autorisées jamais transmises (projection minimale)', async () => {
  const {buildCommandModel, fx} = await load();
  const m = buildCommandModel(fx.rushSnapshot(), {allergiesVisible: false});
  const dump = JSON.stringify(m);
  for (const secret of ['Arachides', 'Gluten', 'Lactose', 'Fruits à coque']) assert.ok(!dump.includes(secret), secret);
  assert.ok(flat(m).every(e => !('allergies' in e.row) && !('guestMentions' in e.row)));
  assert.ok(Object.isFrozen(m.lanes.now[0].row));
  const shown = buildCommandModel(fx.rushSnapshot());
  assert.equal(shown.lanes.now[1].row.allergies, 'Arachides (sévère)');
  assert.ok(!('guestMentions' in shown.lanes.now[1].row), 'mentions transmises seulement en badges');
});

test('CDF R2 modèle : borne de fin estimée alignée sur tableStatus (>=), texte sans libération automatique', async () => {
  const {buildCommandModel, fx} = await load();
  const data = await import('../service-v3-express-data.mjs');
  const s = fx.rushSnapshot();
  const t2 = s.reservations.find(r => r.status === 'seated' && r.tables.includes(2));
  const border = {...s, reservations: s.reservations.map(r => r === t2 ? {...r, seatedAt: fx.parisISO(fx.DAY, '18:34'), duration: 90} : r)};
  assert.equal(data.tableStatus(border, 2).kind, 'departure');
  const e = buildCommandModel(border).lanes.seated.find(x => x.row.tables.includes(2));
  assert.equal(e.estimatedEndReached, true); assert.equal(e.overMinutes, 0);
  assert.equal(e.endLabel, 'Fin estimée atteinte');
  assert.equal(e.kind, 'seated', 'reste installé');
  assert.ok(buildCommandModel(border).verify.some(x => x.id === e.id));
  const before = {...s, reservations: s.reservations.map(r => r === t2 ? {...r, seatedAt: fx.parisISO(fx.DAY, '18:35'), duration: 90} : r)};
  assert.equal(data.tableStatus(before, 2).kind, 'occupied');
  const b = buildCommandModel(before).lanes.seated.find(x => x.row.tables.includes(2));
  assert.equal(b.estimatedEndReached, false); assert.equal(b.overMinutes, null); assert.equal(b.endLabel, 'Fin estimée 20:05');
  const over = buildCommandModel(s).lanes.seated.find(x => x.row.tables.includes(8));
  assert.equal(over.endLabel, 'Fin estimée dépassée de 20\u00a0min');
  for (const x of buildCommandModel(s).lanes.seated) assert.ok(!/libér/i.test(x.endLabel));
});
