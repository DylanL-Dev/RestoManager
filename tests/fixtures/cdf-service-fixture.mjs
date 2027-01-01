// Service fictif « Poste de commande » Coup de feu : dîner du 31/12/2026, 20:04 à Paris.
// Données inventées (aucun client réel). Forme identique à l'instantané Express
// (liveSnapshot / lecture salarié) : seules les valeurs sont fictives.
export const DAY = '2026-12-31';
export const NOW = '20:04';

const pad = n => String(n).padStart(2, '0');
const toTime = m => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const toMin = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
// Heure de Paris → instant ISO (hiver : UTC+1, vérifié par Intl ci-dessous).
export function parisISO(date, time) {
  const guess = Date.parse(`${date}T${time}:00Z`) - 3600_000;
  const shown = new Intl.DateTimeFormat('en-GB', {timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).format(guess);
  return new Date(guess + (toMin(time) - toMin(shown)) * 60_000).toISOString();
}
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const ROOMS = [
  {id: 'room-main', name: 'Salle principale', active: true},
  {id: 'room-salon', name: 'Salon', active: true},
  {id: 'room-terrace', name: 'Terrasse', active: true}
];
const TABLE_DEFS = [
  ...[[1,2],[2,2],[3,4],[4,4],[5,4],[6,6],[7,2],[8,4],[9,2],[10,4],[11,4],[12,6],[13,4],[14,2],[15,4],[16,8]].map(([n, c]) => [n, c, 'room-main']),
  ...[[20,4],[21,4],[22,6],[23,6],[24,8],[25,2],[26,4]].map(([n, c]) => [n, c, 'room-salon']),
  ...[[30,2],[31,2],[32,2],[33,4],[34,4],[35,4],[36,6],[37,2],[38,4]].map(([n, c]) => [n, c, 'room-terrace'])
];
export const TABLES = TABLE_DEFS.map(([number, capacity, roomId]) => ({id: uuid(1000 + number), number, capacity, roomId, active: true}));
const tableId = n => uuid(1000 + n);

const NAMES = ['Lambert','Rousseau','Duval','Nakamura','Bernard','Moreau','Petit','Okafor','Garnier','Fontaine','Chevalier','Perrin','Morel','Girard','Mercier','Bonnet','Faure','Blanc','Guérin','Muller','Henry','Roussel','Nicolas','Mathieu','Clément','Gauthier','Dumont','Lopez','Robin','Masson','Sanchez','Nguyen','Boyer','Denis','Lemaire','Joly','Gautier','Roche','Noël','Meyer','Lucas','Meunier','Perez','Marchand','Dufour','Blanchard','Barbier','Brun','Dumas','Brunet'];

let seq = 0;
function row(o) {
  seq++;
  const tables = o.tables ?? [o.table];
  return {
    id: o.id ?? `res-${seq}`, date: o.date ?? DAY, time: o.time, guests: o.guests ?? 2,
    status: o.status ?? 'confirmed', tables, tableIds: tables.map(tableId),
    client: o.client ?? '', hotelRoom: o.hotelRoom ?? '', type: o.hotelRoom ? 'hotel' : 'exterieur',
    walkIn: Boolean(o.walkIn), duration: o.duration ?? ((o.guests ?? 2) > 4 ? 120 : 90),
    seatedAt: o.seatedAt ? parisISO(o.seatedDate ?? o.date ?? DAY, o.seatedAt) : null,
    editVersion: o.editVersion ?? uuid(5000 + seq), claimed: Boolean(o.claimed), own_claim: Boolean(o.own_claim),
    allergies: o.allergies ?? '', notes: o.notes ?? '', capacityRevisable: false,
    ...(o.mentions ? {guestMentions: {v: 1, vip: false, regular: false, occasion: null, ...o.mentions}} : {})
  };
}

/** Instantané d'environ 190 couverts. `overrides` remplace des champs de premier niveau. */
export function rushSnapshot(overrides = {}) {
  seq = 0;
  const R = [];
  // Arrivés et retards
  R.push(row({id: 'res-lambert', time: '19:55', client: 'Lambert', hotelRoom: '214', guests: 4, table: 3, status: 'arrived', mentions: {vip: true, occasion: 'wedding'}, notes: 'Table au calme.'}));
  R.push(row({id: 'res-ch318', time: '20:00', hotelRoom: '318', guests: 2, table: 9, status: 'arrived', allergies: 'Arachides (sévère)'}));
  R.push(row({id: 'res-duval', time: '19:45', client: 'Duval', guests: 6, table: 22, status: 'late', mentions: {regular: true}}));
  R.push(row({id: 'res-nakamura', time: '19:50', client: 'Nakamura', hotelRoom: '407', guests: 2, table: 14}));
  R.push(row({id: 'res-bernard', time: '19:58', client: 'Bernard', guests: 3, table: 10, allergies: 'Gluten'}));
  // Dans les 15 minutes
  R.push(row({id: 'res-ch122', time: '20:05', hotelRoom: '122', guests: 2, table: 30}));
  R.push(row({id: 'res-moreau', time: '20:10', client: 'Moreau', guests: 10, tables: [23, 24], mentions: {occasion: 'other', occasionNote: 'Départ en retraite'}}));
  R.push(row({id: 'res-petit', time: '20:10', client: 'Petit', guests: 2, table: 31, mentions: {regular: true}}));
  R.push(row({id: 'res-okafor', time: '20:15', client: 'Okafor', hotelRoom: '509', guests: 4, table: 15, mentions: {vip: true}, allergies: 'Lactose'}));
  R.push(row({id: 'res-garnier', time: '20:15', client: 'Garnier', guests: 5, table: 6, claimed: true}));
  R.push(row({id: 'res-fontaine', time: '20:18', client: 'Fontaine', guests: 2, table: 7, mentions: {occasion: 'birthday'}}));
  // Plus tard : 20 réservations entre 20:30 et 23:00
  const later = [[1230,4,11],[1230,2,1],[1230,4,33],[1245,6,12],[1245,2,25],[1245,4,26],[1260,4,13],[1260,2,2],[1260,4,34],[1275,5,36],[1275,2,32],[1290,4,4],[1290,2,37],[1305,4,35],[1320,6,22],[1320,2,30],[1335,4,20],[1350,8,16],[1365,2,31],[1380,4,38]];
  later.forEach(([m, guests, table], i) => R.push(row({time: toTime(m), client: i % 7 === 3 ? '' : NAMES[11 + i], hotelRoom: i % 4 === 1 ? String(110 + i * 13) : '', guests, table,
    mentions: i % 9 === 2 ? {vip: true} : i % 5 === 4 ? {regular: true} : undefined, allergies: i % 8 === 6 ? 'Fruits à coque' : ''})));
  // Installés (dont trois au-delà de la fin estimée, et un client de la veille)
  const seated = [[1,2,'18:45'],[2,2,'18:50'],[4,3,'19:00'],[5,4,'19:10'],[8,4,'18:14'],[11,4,'19:20'],[12,6,'18:55'],[13,4,'19:30'],[16,7,'19:05'],
    [20,4,'18:40'],[21,3,'19:25'],[25,2,'19:35'],[26,4,'19:40'],[32,2,'18:26'],[33,4,'19:15'],[34,3,'19:20'],[35,4,'19:32'],[36,5,'19:10'],[37,2,'18:31'],[38,4,'19:38']];
  seated.forEach(([table, guests, at], i) => R.push(row({time: at, client: i % 6 === 5 ? '' : NAMES[31 + (i % 19)], walkIn: i % 6 === 5, guests, table, status: 'seated', seatedAt: at, hotelRoom: i % 5 === 2 ? String(200 + i) : ''})));
  // Occupant installé la veille (jamais libéré) : reste installé et libérable.
  R.push(row({id: 'res-yesterday', date: '2026-12-30', time: '23:10', client: 'Veille', guests: 2, table: 14, status: 'seated', seatedDate: '2026-12-30', seatedAt: '23:20'}));
  // Terminaux : ne doivent jamais réapparaître.
  R.push(row({id: 'res-released', time: '19:00', client: 'Parti', guests: 2, table: 7, status: 'released'}));
  R.push(row({id: 'res-cancelled', time: '20:20', client: 'Annulé', guests: 4, table: 5, status: 'cancelled'}));
  R.push(row({id: 'res-noshow', time: '19:30', client: 'Absent', guests: 2, table: 31, status: 'no_show'}));
  return {
    now: {date: DAY, time: NOW}, service: {key: 'dinner', start: '19:00', end: '22:30', enabled: true},
    reservations: R, tables: TABLES.map(t => ({...t})), rooms: ROOMS.map(r => ({...r})), inactiveTables: [],
    loaded: true, fresh: true, updatedAt: Date.parse(parisISO(DAY, '20:03')), catalogInactive: [], fusionLinks: [],
    revision: 'rev-1', scope: JSON.stringify(['tenant-a', 'user-a']), charge: null, roomPlacement: null,
    ...overrides
  };
}
export const coversOf = rows => rows.reduce((s, r) => s + r.guests, 0);
