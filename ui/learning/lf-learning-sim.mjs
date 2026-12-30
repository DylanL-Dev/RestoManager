/* LF-ONBOARDING-01 — salle d'entraînement fictive.
 * Fonctions pures : un état, une action, un nouvel état. Aucun réseau, aucun stockage, aucune
 * donnée du service. Les règles reprennent celles déjà livrées (#366, #405, #406, #417, #420, RM-012) ;
 * elles sont simulées ici et n'appellent jamais le vrai moteur. */

export const PIN_DEMO = '2580';
const TABLES = [['1', 2, 'A'], ['2', 2, 'A'], ['3', 4, 'A'], ['4', 4, 'A'], ['5', 2, 'B'], ['6', 6, 'B'], ['7', 4, 'B'], ['8', 2, 'B']];
/** Salle de chaque table de l'exercice : la Véranda n'a aucun client attendu. */
const ROOM_OF = {6: 'veranda', 8: 'veranda'};
/** Situations de passage : ce que fait un serveur habilité, ce qui revient au Responsable (#417). */
export const CASES = Object.freeze([
  {id: 'couple', text: 'Deux clients extérieurs, une table suffit', self: true},
  {id: 'hotel', text: 'Un client de la chambre 204, sans réservation', self: false},
  {id: 'group', text: 'Huit personnes, il faut réunir deux tables', self: false},
  {id: 'second', text: 'Un second occupant rejoint la chambre 118', self: false}
]);
export const PROFILES = Object.freeze([
  {id: 'lea', name: 'Léa', role: 'server', label: 'Serveuse, rang A'},
  {id: 'hugo', name: 'Hugo', role: 'server', label: 'Serveur, rang B'},
  {id: 'ines', name: 'Inès', role: 'host', label: 'Accueil Restaurant'}
]);

export function createSim(start = {}) {
  return {
    screen: 'service', actor: 'manager', pin: '', pinTries: 0, ranks: true, offline: false, note: '', arrival: null, choice: null, confirm: null, table: null,
    tables: TABLES.map(([id, seats, rank]) => ({id, seats, rank, guest: null})),
    arrivals: [
      {id: 'r1', name: 'Exemple Martin', room: '204', pax: 2, time: '19:30', rank: 'A', table: '1', status: 'waiting'},
      {id: 'r2', name: 'Exemple Durand', room: '', pax: 4, time: '19:45', rank: 'B', table: '7', status: 'waiting'}
    ],
    team: [{id: 'lea', name: 'Léa', role: 'server'}, {id: 'ines', name: 'Inès', role: 'host'}], draft: {name: '', role: 'server', pin: ''},
    device: 'none', rooms: [{id: 'main', name: 'Salle principale', seats: 26, state: 'open'}, {id: 'veranda', name: 'Véranda', seats: 20, state: 'open'}, {id: 'salon', name: 'Petit salon', seats: 12, state: 'closed'}], room: null,
    stale: false, walkin: [], walk: {table: null, pax: 2}, cases: [],
    booking: {room: '', pax: 2, slot: null, done: false}, closed: false, forgotten: [{id: 'f1', table: '3', pax: 2, done: false}],
    ...structuredClone(start)
  };
}

export const profileOf = s => PROFILES.find(p => p.id === s.actor) || null;
/** Rang visible : null = tout le service. L'Accueil et le Responsable voient tout le service. */
export function scopeOf(s) {
  const p = profileOf(s);
  if (!p || p.role === 'host' || !s.ranks) return null;
  return p.id === 'hugo' ? 'B' : 'A';
}
export const visibleArrivals = s => { const k = scopeOf(s); return s.arrivals.filter(a => a.status !== 'seated' && a.status !== 'left' && (!k || a.rank === k)); };
export const visibleTables = s => { const k = scopeOf(s); return s.tables.filter(t => !k || t.rank === k); };
/** État de la salle vu du poste (#420). Non reçu ou trop ancien : « à vérifier », jamais « ouverte ». */
export const roomState = (s, t) => s.stale ? 'unknown' : s.rooms.find(r => r.id === (ROOM_OF[t.id] || 'main'))?.state ?? 'unknown';
export const roomName = (s, t) => s.rooms.find(r => r.id === (ROOM_OF[t.id] || 'main'))?.name ?? '';
const roomOpen = (s, t) => roomState(s, t) === 'open';
/** Passage au poste : serveur habilité explicitement, client extérieur, une seule table libre de sa portée. */
export const canWalkin = s => profileOf(s)?.role === 'server' && s.walkin.includes(s.actor);
export const walkinTables = s => canWalkin(s) ? visibleTables(s).filter(t => roomOpen(s, t) && tableState(s, t) === 'free') : [];
export const tableState = (s, t) => t.guest ? 'busy' : s.arrivals.some(a => a.table === t.id && ['waiting', 'escorted'].includes(a.status)) ? 'booked' : 'free';
/** Jusqu'à deux tables : celle prévue, puis la plus petite table libre assez grande. */
export function proposals(s, a) {
  if (!a) return [];
  const own = s.tables.find(t => t.id === a.table && !t.guest);
  const other = visibleTables(s).filter(t => t !== own && t.seats >= a.pax && roomOpen(s, t) && tableState(s, t) === 'free').sort((x, y) => x.seats - y.seats)[0];
  return [own, other].filter(Boolean);
}
/** Changer la table prévue : Serveur et Responsable, avant l'installation seulement. */
export const canReassign = s => profileOf(s)?.role !== 'host';
export const SLOTS = Object.freeze([['19:00', 6], ['19:15', 0], ['19:30', 4], ['19:45', 2], ['20:00', 8], ['20:15', 0]].map(([time, left]) => Object.freeze({time, left})));

const WRITES = new Set(['accompany', 'cancel-claim', 'install', 'release-yes', 'change-yes', 'book', 'cancel-booking', 'team-save', 'room-apply', 'forgot-yes', 'close-day', 'ranks', 'revoke', 'pair-done', 'walkin-install']);
const table = (s, id) => s.tables.find(t => t.id === id), arrival = (s, id) => s.arrivals.find(a => a.id === id);

/** @returns {{state: object, event: string|null}} event = null si l'action est refusée ou neutre. */
export function act(previous, action, value = '') {
  const s = structuredClone(previous); s.note = '';
  const no = note => ({state: {...structuredClone(previous), note}, event: null}), ok = (event = action) => ({state: s, event});
  if (s.offline && WRITES.has(action)) return no('Hors ligne : l’action attend le retour du réseau. Rien n’a été enregistré.');
  const a = arrival(s, s.arrival);
  switch (action) {
    case 'profile': if (!PROFILES.some(p => p.id === value)) return no(''); Object.assign(s, {actor: value, pin: '', screen: 'pin'}); return ok();
    case 'key': {
      if (!/^\d$/.test(value) || s.pin.length >= 4) return no('');
      s.pin += value;
      if (s.pin.length < 4) return ok('key');
      if (s.pin === PIN_DEMO) { Object.assign(s, {pin: '', pinTries: 0, screen: 'service'}); return ok('pin-ok'); }
      Object.assign(s, {pin: '', pinTries: s.pinTries + 1}); s.note = 'Code incorrect. Dans l’exercice, le code est ' + PIN_DEMO + '.'; return ok('pin-wrong');
    }
    case 'erase': s.pin = s.pin.slice(0, -1); return ok();
    case 'lock': Object.assign(s, {screen: 'profiles', pin: '', arrival: null, table: null, confirm: null, choice: null}); return ok();
    case 'offline': s.offline = !s.offline; return ok(s.offline ? 'offline-on' : 'offline-off');
    case 'accompany': {
      const x = arrival(s, value); if (!x || !visibleArrivals(s).includes(x)) return no('Cette arrivée ne fait pas partie de votre rang.');
      if (x.status === 'escorted' && x.by !== s.actor) return no('Un autre poste accompagne déjà ce client.');
      Object.assign(x, {status: 'escorted', by: s.actor}); Object.assign(s, {screen: 'accompany', arrival: x.id, choice: proposals(s, x)[0]?.id ?? null}); return ok();
    }
    case 'choose': if (!proposals(s, a).some(t => t.id === value)) return no('Cette table n’est pas proposée.'); s.choice = value; return ok();
    case 'cancel-claim': if (!a) return no(''); a.status = 'waiting'; delete a.by; Object.assign(s, {screen: 'service', arrival: null}); return ok();
    case 'install': {
      const t = table(s, s.choice); if (t && !roomOpen(s, t)) return no('État de la salle à vérifier. Aucune nouvelle installation.'); if (!a || a.status !== 'escorted' || !t || t.guest || t.seats < a.pax) return no('Cette table n’est plus disponible.');
      t.guest = {id: a.id, name: a.name, pax: a.pax, since: a.time}; Object.assign(a, {status: 'seated', table: t.id}); Object.assign(s, {screen: 'service', arrival: null, choice: null}); return ok();
    }
    case 'table': { const t = table(s, value); if (!t || !visibleTables(s).includes(t)) return no('Cette table ne fait pas partie de votre rang.'); Object.assign(s, {screen: 'table', table: t.id, confirm: null}); return ok(); }
    case 'back': Object.assign(s, {screen: value || 'service', confirm: null, table: null, room: null}); return ok();
    case 'release': if (!table(s, s.table)?.guest) return no(''); s.confirm = 'release'; return ok();
    case 'release-no': s.confirm = null; return ok();
    case 'release-yes': { const t = table(s, s.table); if (s.confirm !== 'release' || !t?.guest) return no('Vérifiez d’abord le départ.'); const x = arrival(s, t.guest.id); if (x) x.status = 'left'; t.guest = null; Object.assign(s, {confirm: null, screen: 'service', table: null}); return ok(); }
    case 'change': { const x = arrival(s, value); if (!canReassign(s) || !x || !['waiting', 'escorted'].includes(x.status)) return no('Le changement de table se fait avant l’installation, depuis un poste autorisé.'); Object.assign(s, {screen: 'change', arrival: x.id}); return ok(); }
    case 'change-yes': { const t = table(s, value); if (!a || !canReassign(s) || !t || !visibleTables(s).includes(t) || t.seats < a.pax || !roomOpen(s, t) || tableState(s, t) !== 'free') return no('Table trop petite ou déjà prise. La table prévue est conservée.'); a.table = t.id; Object.assign(s, {screen: 'service', arrival: null}); return ok(); }
    case 'stale': s.stale = !s.stale; s.screen = 'service'; return ok(s.stale ? 'stale-on' : 'stale-off');
    case 'open-walkin': if (!profileOf(s)) return no(''); Object.assign(s, {screen: 'walkin', walk: {table: null, pax: 2}}); return ok();
    case 'walk-table': if (!walkinTables(s).some(t => t.id === value)) return no('Cette table n’est pas proposée.'); s.walk.table = value; return ok();
    case 'walk-pax': s.walk.pax = Math.max(1, Math.min(8, s.walk.pax + (value === '+' ? 1 : -1))); return ok();
    case 'walkin-install': {
      if (!canWalkin(s)) return no('Vous n’êtes pas habilité pour ce service. Demandez au responsable.');
      const t = walkinTables(s).find(q => q.id === s.walk.table); if (!t || t.seats < s.walk.pax) return no('Choisissez une table et un nombre de couverts compatible.');
      t.guest = {id: 'walkin', name: 'Passage', pax: s.walk.pax, since: '19:50'}; s.screen = 'service'; return ok();
    }
    case 'case': {
      const [id, who] = String(value).split(':'), c = CASES.find(q => q.id === id); if (!c || s.cases.includes(id)) return no('');
      if ((who === 'self') !== c.self) return no(c.self ? 'Un client extérieur sur une seule table : un serveur habilité peut l’installer.' : 'Ce cas ne se traite pas au poste. Demandez au responsable.');
      s.cases.push(id); return ok(s.cases.length === CASES.length ? 'cases-done' : 'case');
    }
    case 'slot': { const x = SLOTS.find(q => q.time === value); if (!x || x.left < s.booking.pax) return no('Créneau complet pour ' + s.booking.pax + ' personnes. Choisissez-en un autre.'); s.booking.slot = value; return ok(); }
    case 'pax': s.booking.pax = Math.max(1, Math.min(8, s.booking.pax + (value === '+' ? 1 : -1))); if (s.booking.slot && SLOTS.find(q => q.time === s.booking.slot).left < s.booking.pax) s.booking.slot = null; return ok(s.booking.pax === 4 ? 'pax-4' : 'pax');
    case 'room-number': s.booking.room = String(value).replace(/\D/g, '').slice(0, 4); return ok();
    case 'book': if (!s.booking.room) return no('Indiquez le numéro de chambre.'); if (!s.booking.slot) return no('Choisissez un créneau.'); s.arrivals.push({id: 'b1', name: 'Client de l’hôtel', room: s.booking.room, pax: s.booking.pax, time: s.booking.slot, rank: 'A', table: '3', status: 'waiting', fresh: true}); s.booking.done = true; s.screen = 'follow'; return ok();
    case 'follow': s.screen = 'follow'; return ok();
    case 'ask-cancel': s.confirm = value; return ok();
    case 'keep-booking': s.confirm = null; return ok();
    case 'cancel-booking': { const x = arrival(s, s.confirm); if (!x || x.status !== 'waiting') return no('Un client déjà arrivé ne peut plus être annulé ici.'); s.arrivals = s.arrivals.filter(q => q !== x); s.confirm = null; return ok(); }
    case 'open': s.screen = value; s.confirm = null; return ok();
    case 'draft-name': s.draft.name = String(value).slice(0, 40); return ok();
    case 'draft-role': s.draft.role = value === 'host' ? 'host' : 'server'; return ok();
    case 'draft-pin': s.draft.pin = String(value).replace(/\D/g, '').slice(0, 4); return ok();
    case 'team-save': if (!s.draft.name.trim()) return no('Indiquez le prénom de l’employé.'); if (s.draft.pin.length !== 4) return no('Le code personnel contient 4 chiffres.'); s.team.push({id: 'new', name: s.draft.name.trim(), role: s.draft.role, fresh: true}); s.draft = {name: '', role: 'server', pin: ''}; s.screen = 'team'; return ok();
    case 'ranks': s.ranks = !s.ranks; return ok(s.ranks ? 'ranks-on' : 'ranks-off');
    case 'pair': s.device = 'code'; return ok();
    case 'pair-done': if (s.device !== 'code') return no(''); s.device = 'paired'; return ok();
    case 'revoke': s.device = 'none'; return ok();
    case 'room': if (!s.rooms.some(r => r.id === value)) return no(''); s.room = value; return ok();
    case 'room-apply': { const r = s.rooms.find(q => q.id === s.room); if (!r || !['open', 'reserve', 'closed'].includes(value)) return no(''); if (r.id === 'main' && value !== 'open') return no('Des clients sont attendus dans cette salle. Aucun changement appliqué.'); r.state = value; s.room = null; return ok('room-' + value); }
    case 'forgot': s.confirm = value; return ok();
    case 'forgot-yes': { const f = s.forgotten.find(q => q.id === s.confirm); if (!f) return no(''); f.done = true; s.confirm = null; return ok(); }
    case 'close-day': if (s.forgotten.some(f => !f.done)) return no('Une table n’a pas été vérifiée. La journée reste ouverte.'); s.closed = true; return ok();
    default: return no('');
  }
}
