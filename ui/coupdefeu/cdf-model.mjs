// Coup de feu « Poste de commande » — modèle de présentation pur.
// Entrée : l'instantané Express existant (liveSnapshot côté responsable, lecture
// serveur déjà restreinte côté salarié). Sortie : files, compteurs, prochaine
// action et tables. Aucune règle métier nouvelle, aucune écriture : les
// catégories et états de table viennent de service-v3-express-data.mjs.
import {belongsToService,elapsedMinutes,findServiceRecords,isWaiting,normalize,roomViews,serviceArrivals,tableStatus} from '../../service-v3-express-data.mjs?v=2027.4-ops051-lf3-rm05c1-recux2-lf382-rm384r2-lf405-claim1';
import {mentionBadges,readGuestMentions} from '../live-floor/lf-guest-mentions.mjs?v=rm05b-lf382-mentions2';

const NBSP = '\u00a0';
const pad = n => String(n).padStart(2, '0');
/** Heure toujours sur deux fois deux chiffres : « 9:05 » → « 09:05 ». */
export function formatClock(time) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(time ?? ''));
  return m ? `${pad(Number(m[1]))}:${m[2]}` : '';
}
/** Durée insécable : « 5 min », « 1 h 15 ». */
export function formatDuration(minutes) {
  const v = Math.max(0, Math.round(minutes));
  return v < 60 ? `${v}${NBSP}min` : `${Math.floor(v / 60)}${NBSP}h${NBSP}${pad(v % 60)}`;
}
const quarterOf = time => {
  const m = /^(\d{2}):(\d{2})/.exec(time);
  if (!m) return '';
  const total = Math.floor((Number(m[1]) * 60 + Number(m[2])) / 15) * 15;
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
};
const clockAfter = (time, minutes) => {
  const m = /^(\d{2}):(\d{2})/.exec(time ?? '');
  if (!m) return '';
  const total = ((Number(m[1]) * 60 + Number(m[2]) + minutes) % 1440 + 1440) % 1440;
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
};
// Projection minimale transmise à la vue : jamais l'allergie si le poste n'y a pas droit,
// jamais les mentions brutes (seulement leurs badges). Le serveur reste garant du scope.
const ROW_FIELDS = ['id', 'date', 'time', 'guests', 'status', 'tables', 'tableIds', 'client', 'hotelRoom', 'type', 'walkIn',
  'duration', 'seatedAt', 'editVersion', 'notes', 'claimed', 'own_claim'];
function projectRow(row, allergiesVisible) {
  const out = {};
  for (const key of ROW_FIELDS) if (row[key] !== undefined) out[key] = Array.isArray(row[key]) ? Object.freeze([...row[key]]) : row[key];
  if (allergiesVisible && row.allergies) out.allergies = row.allergies;
  return Object.freeze(out);
}
const covers = entries => entries.reduce((sum, e) => sum + (Number(e.row.guests) || 0), 0);

function roomOfRow(snapshot, row) {
  const rooms = new Set(row.tables.map(n => snapshot.tables.find(t => t.number === n)?.roomId).filter(Boolean));
  return rooms.size === 1 ? [...rooms][0] : null;
}
function identity(row) {
  const hotel = row.type === 'hotel' || Boolean(row.hotelRoom);
  const client = String(row.client ?? '').trim();
  return {
    label: client || (row.walkIn ? 'Passage' : hotel && row.hotelRoom ? `Chambre ${row.hotelRoom}` : 'Client sans nom'),
    anonymous: !client,
    guestType: row.walkIn ? 'walkin' : hotel ? 'hotel' : 'external'
  };
}

/**
 * @param snapshot instantané Express (ne jamais le modifier)
 * @param options.query recherche (nom, chambre, table) — mêmes règles que Coup de feu actuel
 * @param options.roomId salle filtrée, ou null
 * @param options.claimOf row → 'own' | 'other' | null (verdict d'accompagnement déjà calculé ailleurs)
 * @param options.allergiesVisible faux si le serveur n'autorise pas les allergies à ce poste
 */
export function buildCommandModel(snapshot, {query = '', roomId = null, claimOf = () => null, allergiesVisible = true} = {}) {
  const loaded = Boolean(snapshot?.loaded);
  const empty = {now: [], soon: [], later: [], seated: []};
  if (!loaded) {
    return {status: 'loading', loaded: false, fresh: false, stale: false, updatedAt: null, service: null, searching: false,
      readOnly: true, next: null, lanes: empty, counters: zeroCounters(), verify: [], free: [], charge: null, rooms: []};
  }
  const fresh = snapshot.fresh === true;
  const inRoom = entry => !roomId || entry.roomId === roomId;
  const entry = (row, kind, minutes = null) => {
    const roomIdOf = roomOfRow(snapshot, row);
    const elapsed = row.status === 'seated' ? elapsedMinutes(snapshot, row) : null;
    // Même borne que tableStatus (« Départ à vérifier » dès elapsed >= durée). Information
    // seulement : le client reste installé jusqu'au départ constaté.
    const reached = elapsed !== null && Number.isFinite(row.duration) && elapsed >= row.duration;
    const over = reached ? elapsed - row.duration : null;
    const endLabel = elapsed === null || !Number.isFinite(row.duration) ? null
      : reached ? (over === 0 ? 'Fin estimée atteinte' : `Fin estimée dépassée de ${formatDuration(over)}`)
      : `Fin estimée ${clockAfter(snapshot.now.time, row.duration - elapsed)}`;
    return Object.freeze({
      id: row.id, row: projectRow(row, allergiesVisible), kind, minutes, roomId: roomIdOf,
      overMinutes: over, estimatedEndReached: reached, endLabel, actionable: fresh,
      departureCheckable: row.status === 'seated' && row.tables.length > 0,
      claim: row.status === 'seated' ? null : claimOf(row) ?? null,
      badges: mentionBadges(readGuestMentions(row).mentions, {allergy: allergiesVisible ? row.allergies : ''}),
      ...identity(row)
    });
  };
  // Files d'attente : catégories du moteur commun (arrivé, retard, imminent, à venir).
  const groups = serviceArrivals(snapshot);
  const waiting = {
    arrived: groups.arrived.map(({row, minutes}) => entry(row, 'arrived', minutes)),
    late: groups.late.map(({row, minutes}) => entry(row, 'late', minutes)),
    imminent: groups.imminent.map(({row, minutes}) => entry(row, 'imminent', minutes)),
    upcoming: groups.upcoming.map(({row, minutes}) => entry(row, 'upcoming', minutes))
  };
  // Installés : tout client encore installé, quelle que soit la date (un client
  // reste installé jusqu'au départ constaté, y compris depuis la veille).
  const seen = new Set();
  const seatedAll = snapshot.reservations.filter(row => row.status === 'seated' && !seen.has(row.id) && seen.add(row.id))
    .map(row => entry(row, 'seated'));
  const sortSeated = list => list.sort((a, b) => (b.overMinutes ?? -1) - (a.overMinutes ?? -1) ||
    String(a.row.seatedAt ?? '').localeCompare(String(b.row.seatedAt ?? '')));

  // Recherche : mêmes correspondances que Coup de feu actuel ; une table trouvée
  // ramène son client installé.
  const words = String(query ?? '').trim();
  let matches = null, matchedTables = null;
  if (words) {
    matches = new Set(); matchedTables = new Set();
    for (const hit of findServiceRecords(snapshot, words)) {
      if (hit.row) matches.add(hit.row.id);
      if (hit.table) matchedTables.add(hit.table.number);
      if (hit.table) for (const row of snapshot.reservations)
        if (row.status === 'seated' && row.tables.includes(hit.table.number)) matches.add(row.id);
    }
    // Clients réellement installés hors fenêtre du service (veille, réservés avant l'ouverture) :
    // la recherche Express les écarte. Mêmes règles de mots, parmi les seuls installés déjà
    // présents dans cette vue ; aucune arrivée non installée, aucune date ni périmètre élargis.
    const tokens = normalize(words).replace(/\b(?:table\s*|t)(\d+)\b/g, 't$1').split(/\s+/).filter(Boolean);
    const seatedIds = new Set(seatedAll.map(e => e.id));
    for (const row of snapshot.reservations) {
      if (row.status !== 'seated' || !seatedIds.has(row.id) || matches.has(row.id)) continue;
      const guest = normalize(row.client), room = normalize(row.hotelRoom);
      const hit = tokens.length > 0 && tokens.every(w => (!row.capacityRevisable && row.tables.some(n => w === String(n) || w === `t${n}`)) ||
        (!/^t\d+$/.test(w) && (guest.includes(w) || (room !== '' && room === w) || row.time === w)));
      if (hit) matches.add(row.id);
    }
  }
  const visible = e => inRoom(e) && (!matches || matches.has(e.id));

  const nowLane = [...waiting.arrived, ...waiting.late].filter(visible);
  const soonLane = waiting.imminent.filter(visible);
  const laterLane = waiting.upcoming.filter(visible);
  const seatedLane = sortSeated(seatedAll.filter(visible));
  const quarters = new Map();
  for (const e of laterLane) {
    const q = quarterOf(e.row.time);
    if (!quarters.has(q)) quarters.set(q, []);
    quarters.get(q).push(e);
  }
  const later = [...quarters].sort(([a], [b]) => a.localeCompare(b))
    .map(([quarter, entries]) => Object.freeze({quarter, entries, covers: covers(entries)}));

  // Compteurs : périmètre salle (et serveur pour le salarié), jamais la recherche.
  const scoped = list => list.filter(inRoom);
  const sNow = scoped([...waiting.arrived, ...waiting.late]), sSoon = scoped(waiting.imminent),
    sLater = scoped(waiting.upcoming), sSeated = scoped(seatedAll);
  const counters = Object.freeze({
    now: sNow.length, nowCovers: covers(sNow), arrived: scoped(waiting.arrived).length, late: scoped(waiting.late).length,
    soon: sSoon.length, soonCovers: covers(sSoon), seated: sSeated.length, seatedCovers: covers(sSeated),
    verify: sSeated.filter(e => e.estimatedEndReached).length,
    totalCovers: covers([...sNow, ...sSoon, ...sLater, ...sSeated]),
    scopeLabel: matches ? 'Vue du service hors recherche' : null
  });

  // Prochaine action : uniquement parmi les dossiers affichés (salle + recherche).
  const free_ = e => e.claim !== 'other';
  const own = [...nowLane, ...soonLane, ...laterLane].find(e => e.claim === 'own');
  const next = own ?? nowLane.filter(e => e.kind === 'arrived').find(free_) ??
    nowLane.filter(e => e.kind === 'late').find(free_) ?? soonLane.find(free_) ?? null;

  // Tables sans client installé, avec l'état du moteur et la prochaine réservation.
  const seatedTables = new Set(snapshot.reservations.filter(r => r.status === 'seated').flatMap(r => r.tables));
  const nextOn = number => snapshot.reservations
    .filter(r => isWaiting(r) && r.date === snapshot.now.date && r.tables.includes(number))
    .sort((a, b) => a.time.localeCompare(b.time))[0];
  const byCapacity = new Map();
  for (const table of snapshot.tables) {
    if (table.active === false || seatedTables.has(table.number) || (roomId && table.roomId !== roomId)) continue;
    if (matchedTables && !matchedTables.has(table.number)) continue;
    if (!snapshot.rooms.some(room => room.id === table.roomId && room.active !== false)) continue;
    const nextRow = nextOn(table.number);
    const item = Object.freeze({number: table.number, roomId: table.roomId, capacity: table.capacity,
      state: tableStatus(snapshot, table.number), nextTime: nextRow ? formatClock(nextRow.time) : null});
    if (!byCapacity.has(table.capacity)) byCapacity.set(table.capacity, []);
    byCapacity.get(table.capacity).push(item);
  }
  const free = [...byCapacity].sort(([a], [b]) => a - b)
    .map(([capacity, tables]) => Object.freeze({capacity, tables: tables.sort((a, b) => a.number - b.number)}));

  // Seuil : uniquement la donnée partagée du serveur, et seulement si la vue est fraîche.
  const ch = snapshot.charge;
  const charge = fresh && ch && Number.isFinite(ch.current) && Number.isFinite(ch.limit) && ch.limit > 0
    ? {current: ch.current, limit: ch.limit, over: typeof ch.blocked === 'boolean' ? ch.blocked : ch.current > ch.limit} : null;

  const rooms = roomViews(snapshot).map(room => ({id: room.id, name: room.name,
    serviceRoomState: room.serviceRoomState ?? null, now: sNowAll(room.id)}));
  function sNowAll(id) { return [...waiting.arrived, ...waiting.late].filter(e => e.roomId === id).length; }

  return {
    status: 'ready', loaded, fresh, stale: !fresh, readOnly: !fresh, updatedAt: snapshot.updatedAt ?? null,
    service: snapshot.service ? {start: snapshot.service.start, end: snapshot.service.end, key: snapshot.service.key ?? null} : null,
    searching: Boolean(matches), next,
    lanes: {now: nowLane, soon: soonLane, later, seated: seatedLane},
    counters, verify: seatedLane.filter(e => e.estimatedEndReached), free, charge, rooms
  };
}
// Heure d'installation : uniquement seatedAt réellement présent (jamais l'heure de réservation).
const PARIS_DAY = new Intl.DateTimeFormat('en-CA', {timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit'});
const PARIS_HM = new Intl.DateTimeFormat('fr-FR', {timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
const PARIS_DM = new Intl.DateTimeFormat('fr-FR', {timeZone: 'Europe/Paris', day: 'numeric', month: 'short'});
/**
 * Libellé d'installation daté. null si seatedAt est absent ou invalide (aucune heure inventée).
 * @param row  ligne projetée ({seatedAt})
 * @param now  {date: 'AAAA-MM-JJ'} jour Paris du service affiché
 */
export function installedLabel(row, now) {
  const stamp = typeof row?.seatedAt === 'string' ? Date.parse(row.seatedAt) : NaN;
  if (!Number.isFinite(stamp)) return null;
  const time = PARIS_HM.format(stamp);
  if (PARIS_DAY.format(stamp) === now?.date) return Object.freeze({time, day: null, sameDay: true, text: `Installé à ${time}`, short: 'installé'});
  const day = PARIS_DM.format(stamp);
  return Object.freeze({time, day, sameDay: false, text: `Installé le ${day} à ${time}`, short: `installé le ${day}`});
}
function zeroCounters() {
  return Object.freeze({now: 0, nowCovers: 0, arrived: 0, late: 0, soon: 0, soonCovers: 0, seated: 0, seatedCovers: 0, verify: 0, totalCovers: 0, scopeLabel: null});
}
