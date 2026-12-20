// RM-LIVEFLOOR-UX-FINAL — données ENTIÈREMENT FICTIVES (aucun client, aucune base réelle).
// Lignes au format floorReservations (rm-livefloor-data.mjs) ; minutes depuis l'origine du service.

export const ORIGIN = Date.parse('2032-11-08T18:00:00+01:00'); // minute 0 = 18:00 (Paris)
export const NOW = 150; // 20:30

export const rooms = [{id: 'main', name: 'Salle principale'}, {id: 'salon', name: 'Salon'}, {id: 'terrasse', name: 'Terrasse'}];
export const tables = Array.from({length: 24}, (_, i) => {
  const num = i + 1;
  return {id: 'T' + num, num, room: num <= 8 ? 'main' : num <= 16 ? 'salon' : 'terrasse', seats: num === 16 ? 2 : num > 20 ? 6 : 4,
    x: 40 + ((i % 8) * 120), y: 60 + Math.floor(i / 8) * 150};
});

export const ranks = {
  A: {id: 'A', name: 'Rang A · Lina', color: '#2f7fd0', tables: new Set(['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8'])},
  B: {id: 'B', name: 'Rang B · Noé', color: '#c0802a', tables: new Set(['T9', 'T10', 'T11', 'T12', 'T13', 'T14', 'T15', 'T16'])}
};
const rankOf = t => Object.values(ranks).find(r => t && r.tables.has(t[0]));

const NAMES = ['Arnaud fictif', 'Bérénice fictive', 'Chloé fictive', 'Dorian fictif', 'Élodie fictive', 'Fabrice fictif', 'Gaëlle fictive', 'Hugo fictif',
  'Inès fictive', 'Jules fictif', 'Kenza fictive', 'Léo fictif', 'Maëlys fictive', 'Nathan fictif', 'Océane fictive', 'Paul fictif'];

/** Service chargé : 48 lignes (attendues, retards, arrivées sans table, installées, passages). */
export function busyRows() {
  const rows = [];
  const add = (name, guests, time, table, status, extra = {}) => {
    const t = table ? table.map(n => 'T' + n) : null, rank = rankOf(t);
    rows.push({id: 'r' + (rows.length + 1), rid: String(1000 + rows.length), inService: true, name, guests, time, dur: 90, table: t, status,
      seatedAt: extra.seatedAt ?? time, allergy: extra.allergy ?? '', vip: false, note: '', hotel: Boolean(extra.hotel), walk: Boolean(extra.walk),
      present: Boolean(extra.present), rank: rank ? {id: rank.id, name: rank.name, color: rank.color} : null, mentions: extra.mentions ?? null, forecast: extra.forecast ?? ''});
  };
  add('Allergique VIP fictif', 4, 145, [3], 'booked', {allergy: 'Arachide, sésame', mentions: {vip: true, regular: true, occasion: 'birthday'}});
  add('Retard fictif', 2, 120, [12], 'booked', {forecast: 'T12 libérée vers 21:10'});
  add('Arrivé sans table fictif', 5, 140, null, 'waiting', {present: true, mentions: {occasion: 'wedding'}});
  add('Habitué fictif', 2, 160, [9], 'booked', {mentions: {regular: true}});
  add('Autre occasion fictive', 6, 170, [21, 22], 'booked', {mentions: {occasion: 'other', occasionNote: 'Départ en retraite'}});
  for (let i = 0; i < 28; i++) add(NAMES[i % NAMES.length] + ' ' + (i + 1), 2 + (i % 5), 155 + i * 5, [1 + (i % 20)], i % 3 ? 'booked' : 'seated', {seatedAt: 100 + i * 3});
  add('Passage fictif en attente', 3, 148, null, 'waiting', {walk: true, present: true, seatedAt: 148});
  for (let i = 0; i < 6; i++) add('Client de passage', 2, 90 + i * 10, [17 + (i % 4)], 'seated', {walk: true, seatedAt: 90 + i * 10});
  return rows;
}

export const fictiveMentions = {
  vipOnly: {vip: true}, both: {vip: true, regular: true}, birthday: {occasion: 'birthday'},
  wedding: {occasion: 'wedding'}, other: {occasion: 'other', occasionNote: '  Fête   de  promotion  '},
  withBirthDate: {vip: true, birthDate: '1990-01-01', dateOfBirth: '1990-01-01', occasion: 'birthday'}
};
