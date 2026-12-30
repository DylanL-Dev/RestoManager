// RM-TABLES-UX — modèle de l'écran Tables V2, sans DOM ni réseau.
//
// Les règles viennent des fonctions déjà en service, sans seconde version :
//   état d'une table, retard, départ à vérifier → tableStatus() (service-v3-express-data.mjs)
//   service en cours, attendus, à vérifier      → belongsToService(), serviceIndicators()
//   salle ouverte, en réserve, fermée           → snapshot.roomPlacement (#384), seulement si elle est attestée ;
//                                                 absente, désactivée ou périmée : « État à vérifier », jamais « Libre »
//   repères VIP, habitué, occasion              → readGuestMentions() (#393)
// Seul ajout de présentation : une réservation à plus de 15 min laisse la table « Libre jusqu'à »,
// comme state() dans rm-livefloor.js. Une table dépassée reste occupée : rien n'est jamais libéré ici.
import { belongsToService, elapsedMinutes, findServiceRecords, isWaiting, PRESENCE_MINUTES, serviceIndicators, tableStatus } from '../../service-v3-express-data.mjs?v=2027.4-ops051-lf3-rm05c1-recux2-lf382-rm384r2-lf405-claim1';
import { mentionBadges, readGuestMentions } from '../live-floor/lf-guest-mentions.mjs?v=rm05b-lf382-mentions2';

export const SOON_MINUTES = 15;
export const OTHER_POST = 'Un autre poste';
/** Chaque carte appartient à UN filtre : Toutes = Libres + Attendus + Présents + À vérifier + réserve et fermées. */
export const FILTERS = Object.freeze([
  Object.freeze({ key: 'all', label: 'Toutes', states: null }),
  Object.freeze({ key: 'free', label: 'Libres', states: Object.freeze(['free', 'later']) }),
  Object.freeze({ key: 'expected', label: 'Attendus', states: Object.freeze(['soon']) }),
  Object.freeze({ key: 'present', label: 'Présents', states: Object.freeze(['seated']) }),
  Object.freeze({ key: 'check', label: 'À vérifier', states: Object.freeze(['late', 'over', 'unknown']) }),
]);
export const SORTS = Object.freeze([
  Object.freeze({ key: 'number', label: 'Numéro de table' }), Object.freeze({ key: 'urgent', label: 'À traiter d’abord' }), Object.freeze({ key: 'seats', label: 'Nombre de places' }),
]);
export const STATE_LABELS = Object.freeze({ free: 'Libre', later: 'Libre', soon: 'Attendus', late: 'Présence ?', seated: 'Présents', over: 'À vérifier', reserve: 'En réserve', closed: 'Fermée', unknown: 'État à vérifier' });
const URGENCY = Object.freeze({ over: 0, late: 1, soon: 2, seated: 3, free: 4, later: 5, unknown: 6, reserve: 7, closed: 8 });

export const guestsLabel = n => `${n} pers.`;
export const durationLabel = minutes => { const m = Math.max(0, Math.round(minutes)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
export const tablesLabel = numbers => (numbers.length > 1 ? 'Tables ' : 'Table ') + numbers.join(' + ');

/**
 * Prise en charge #405. `none` : personne ; `mine` : ce poste ; `other` : un autre poste ;
 * `unknown` : le serveur ne l'atteste pas, donc aucune action d'accompagnement ; `off` : contrat inactif.
 * Le prénom n'est repris que si l'adaptateur l'a reçu du serveur avec le droit de le lire.
 */
function claimView(claim) {
  const state = ['none', 'mine', 'other', 'unknown', 'off'].includes(claim?.state) ? claim.state : 'unknown';
  const label = { mine: 'Vous accompagnez ce client', unknown: 'Prise en charge à vérifier', none: '', off: '' }[state] ?? `${(claim.firstName ?? '').trim() || OTHER_POST} accompagne`;
  return Object.freeze({ state, label });
}

/** État de la salle d'une table. Sans projection activée, complète et du même instantané : 'unknown'. */
export function roomStates(placement) {
  const attested = placement?.enabled === true && placement.ready === true;
  const of = number => { const state = attested ? placement.tableState(number) : 'unknown'; return ['open', 'reserve', 'closed'].includes(state) ? state : 'unknown'; };
  return Object.freeze({ attested, of, known: numbers => attested && numbers.every(n => of(n) !== 'unknown') });
}

/** Seules les données autorisées passent au rendu : une allergie interdite n'atteint jamais le DOM. */
function guest(row, access, claimOf) {
  const { mentions, source } = readGuestMentions(row);
  return Object.freeze({
    id: String(row.id), name: row.client || 'Client', guests: row.guests, time: row.time, room: row.hotelRoom || '',
    tables: Object.freeze(row.capacityRevisable ? [] : [...row.tables].sort((a, b) => a - b)), arrived: row.status === 'arrived',
    badges: Object.freeze(mentionBadges(source === 'column' ? mentions : null, { allergy: access.allergies ? row.allergies : '' })),
    claim: claimView(claimOf(row)),
  });
}

function cardState(snapshot, table) {
  const status = tableStatus(snapshot, table.number);
  const attached = snapshot.reservations.filter(row => row.tables.includes(table.number));
  if (['departure', 'occupied'].includes(status.kind)) {
    const row = attached.find(r => r.status === 'seated'), elapsed = Math.max(0, elapsedMinutes(snapshot, row));
    return { state: status.kind === 'departure' ? 'over' : 'seated', row, elapsed, remaining: row.duration - elapsed };
  }
  if (['planned', 'check'].includes(status.kind)) {
    const row = attached.filter(isWaiting).filter(r => r.date <= snapshot.now.date && elapsedMinutes(snapshot, r) < r.duration)
      .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time))[0];
    if (row.capacityRevisable) return { state: 'later', row: null, until: row.time };
    const elapsed = elapsedMinutes(snapshot, row);
    return { state: status.kind === 'check' ? 'late' : row.status === 'arrived' || -elapsed <= SOON_MINUTES ? 'soon' : 'later', row, elapsed, until: row.time };
  }
  return { state: 'free', row: null };
}

function lines(state, view, seats) {
  const next = view.until && view.guest ? `Attendus à ${view.until} : ${view.guest.name}, ${guestsLabel(view.guest.guests)}` : view.until ? `Capacité réservée à ${view.until}` : '';
  const who = view.guest && `${view.guest.name}, ${guestsLabel(view.guest.guests)}`;
  switch (state) {
    case 'free': return ['Disponible', `${seats} places`];
    case 'later': return [`Jusqu’à ${view.until}`, who ? `Puis ${who}` : 'Puis capacité réservée'];
    case 'soon': return [who, view.guest.arrived ? 'Arrivée signalée' : `Prévus à ${view.guest.time}`];
    case 'late': return [who, view.guest.arrived ? 'Arrivée signalée, à installer' : `Retard de ${durationLabel(view.elapsed)}`];
    case 'seated': return [who, `Reste ${durationLabel(view.remaining)}`];
    case 'over': return [who, `Fin dépassée de ${durationLabel(-view.remaining)}`];
    case 'reserve': return ['Salle en réserve', next || `${seats} places, non comptées`];
    case 'closed': return ['Salle fermée', next || `${seats} places, non comptées`];
    default: return ['Non confirmée', next || `${seats} places`];
  }
}

/** Action la plus probable. Accompagner ou installer exige un état de salle attesté (`placed`). L'écran ne la propose que si l'hôte l'autorise ; rien n'est prolongé ni libéré. */
function suggestion(state, view, access, placed) {
  const allowed = right => access.kind === 'manager' || access.can[right] === true;
  const claim = view.guest?.claim.state;
  if (state === 'free') return allowed('walkIn') ? { id: 'walk-in', label: 'Passage', icon: 'user-plus' } : null;
  if (state === 'soon' || state === 'late') {
    if (!placed) return null;
    if (claim === 'mine') return allowed('install') ? { id: 'install', label: 'Installer', icon: 'check' } : null;
    return claim === 'none' && allowed('accompany') ? { id: 'accompany', label: 'Je l’accompagne', icon: 'walk' } : null;
  }
  if (state === 'over') return allowed('release') ? { id: 'check-departure', label: 'Vérifier le départ', icon: 'clock-3' } : null;
  return null;
}

function buildCards(snapshot, access, claimOf) {
  const rooms = new Map(snapshot.rooms.filter(r => r.active !== false).map(r => [r.id, r.name]));
  const tables = snapshot.tables.filter(t => t.active !== false && rooms.has(t.roomId));
  const placement = roomStates(snapshot.roomPlacement), byNumber = new Map(tables.map(t => [t.number, t]));
  const states = new Map(tables.map(t => [t.number, cardState(snapshot, t)]));
  const cards = [];
  for (const table of tables) {
    const own = states.get(table.number), row = own.row;
    // Fusion : une seule carte si toutes ses tables portent la même réservation.
    const merged = row && row.tables.length > 1 && row.tables.every(n => states.get(n)?.row === row) ? [...row.tables].sort((a, b) => a - b) : [table.number];
    if (merged[0] !== table.number) continue;
    const around = merged.map(placement.of), roomState = ['unknown', 'closed', 'reserve'].find(s => around.includes(s)) ?? 'open';
    // Une salle non ouverte n'offre jamais de table libre ; les clients déjà promis ou installés restent visibles.
    const state = roomState !== 'open' && ['free', 'later'].includes(own.state) ? roomState : own.state;
    const seats = merged.reduce((n, number) => n + byNumber.get(number).capacity, 0);
    const view = { ...own, guest: row ? guest(row, access, claimOf) : null };
    const [title, detail] = lines(state, view, seats);
    const partial = row && merged.length === 1 && row.tables.length > 1 ? row.tables.filter(n => n !== table.number) : [];
    cards.push(Object.freeze({
      key: 't' + merged.join('-'), numbers: Object.freeze(merged), label: tablesLabel(merged), roomId: table.roomId, room: rooms.get(table.roomId), seats, state, status: STATE_LABELS[state],
      title, detail: partial.length ? `${detail} · avec ${tablesLabel(partial).toLowerCase()}` : detail, guest: view.guest,
      progress: state === 'seated' ? Math.min(100, Math.max(3, Math.round(own.elapsed / row.duration * 100))) : null,
      action: suggestion(state, view, access, placement.known(merged)),
    }));
  }
  return cards;
}

const compare = {
  number: (a, b) => a.numbers[0] - b.numbers[0],
  urgent: (a, b) => URGENCY[a.state] - URGENCY[b.state] || a.numbers[0] - b.numbers[0],
  seats: (a, b) => a.seats - b.seats || a.numbers[0] - b.numbers[0],
};

/**
 * @param {object|null} snapshot instantané normalisé (tables-sources.mjs)
 * @param {object} access managerAccess() ou employeeAccess()
 * @param {object} options { roomId, filter, sort, query }
 */
export function buildTablesView(snapshot, access, { roomId = null, filter = 'all', sort = 'number', query = '' } = {}) {
  if (access.kind === 'none') return Object.freeze({ status: 'denied' });
  if (access.scope === null) return Object.freeze({ status: 'no-scope' });
  if (!snapshot) return Object.freeze({ status: 'loading' });
  if (snapshot.waiting) return Object.freeze({ status: 'waiting' });
  if (snapshot.error) return Object.freeze({ status: 'error' });
  const fresh = snapshot.fresh === true;
  const claimOf = row => (fresh ? snapshot.claimOf(row) : { state: snapshot.claimsActive ? 'unknown' : 'off' });
  const placement = roomStates(snapshot.roomPlacement), cards = buildCards(snapshot, access, claimOf);
  const found = query.trim() ? findServiceRecords(snapshot, query) : null;
  const matches = found && new Set(found.flatMap(r => (r.table ? [r.table.number] : r.row.capacityRevisable ? [] : r.row.tables)));
  const rooms = snapshot.rooms.filter(r => r.active !== false && cards.some(c => c.roomId === r.id)).map(r => {
    const first = snapshot.tables.find(t => t.roomId === r.id && t.active !== false);
    return Object.freeze({ id: r.id, name: r.name, state: placement.of(first.number) });
  });
  const current = rooms.some(r => r.id === roomId) ? roomId : roomId === 'all' || rooms.length < 2 ? 'all' : (rooms.find(r => r.state === 'open') ?? rooms[0]).id;
  // Une recherche parcourt toutes les salles : un client ne doit pas « disparaître » derrière un onglet.
  const inRoom = matches ? cards.filter(c => c.numbers.some(n => matches.has(n))) : cards.filter(c => current === 'all' || c.roomId === current);
  const filters = FILTERS.map(f => Object.freeze({ key: f.key, label: f.label, count: f.states ? inRoom.filter(c => f.states.includes(c.state)).length : inRoom.length }));
  const active = FILTERS.find(f => f.key === filter) ?? FILTERS[0];
  const shown = inRoom.filter(c => !active.states || active.states.includes(c.state)).sort(compare[sort] ?? compare.number);

  const waiting = snapshot.reservations.filter(r => isWaiting(r) && belongsToService(snapshot, r)).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  const seated = snapshot.reservations.filter(r => r.status === 'seated');
  const isLate = r => elapsedMinutes(snapshot, r) >= PRESENCE_MINUTES;
  const upcoming = waiting.filter(r => !isLate(r)), next = upcoming[0];
  const group = next ? upcoming.filter(r => r.time === next.time && r.date === next.date) : [];
  const arrival = row => { const g = guest(row, access, claimOf); return Object.freeze({ ...g, late: isLate(row), action: fresh ? suggestion(isLate(row) ? 'late' : 'soon', { guest: g }, access, placement.known(row.tables)) : null }); };
  const sum = rows => rows.reduce((n, r) => n + r.guests, 0);
  return Object.freeze({
    status: 'ready', fresh, updatedAt: snapshot.updatedAt ?? null, clock: snapshot.now.time, query: query.trim(), cards: Object.freeze(shown), allCards: Object.freeze(cards), rooms: Object.freeze(rooms), roomId: current, filter: active.key, sort: compare[sort] ? sort : 'number', filters: Object.freeze(filters),
    arrivals: Object.freeze({ time: next?.time ?? null, inMinutes: next ? -elapsedMinutes(snapshot, next) : null, covers: sum(group), items: Object.freeze(group.map(arrival)), later: Object.freeze(waiting.filter(r => !group.includes(r)).map(arrival)) }),
    totals: Object.freeze({ seated: sum(seated), waiting: sum(waiting), toCheck: serviceIndicators(snapshot).toCheck }),
    capacity: fresh && access.kind === 'manager' ? snapshot.capacity ?? null : null, showsCapacity: access.kind === 'manager',
    allergiesHidden: !access.allergies, roomsUnverified: rooms.some(r => r.state === 'unknown'),
  });
}
