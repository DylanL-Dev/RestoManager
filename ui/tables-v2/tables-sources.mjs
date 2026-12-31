// RM-TABLES-UX — lectures existantes → instantané commun de l'écran Tables V2. Lecture seule.
//   Responsable : liveSnapshot() (Coup de feu), projection des salles #384, prises en charge #405.
//   Employé     : réponse déjà filtrée par la passerelle employé (#366, #412). Aucune table, aucun
//                 rang ni aucune note n'est reconstitué ici ; ce que le serveur n'envoie pas n'existe pas.
import { isWaiting, liveSnapshot, MINUTE, parisTime, serviceFrame } from '../../service-v3-express-data.mjs?v=2027.4-ops051-lf3-rm05c1-recux2-lf382-rm384r2-lf405-claim1';
import { calculateServiceRoomCapacity } from '../../service-rooms/capacity.mjs';
import { employeeRoomPlacement } from '../../service-rooms/employee-placement-projection.mjs?v=rm384-placement2-lf366-policy1';

const dayBefore = date => new Date(Date.parse(date + 'T12:00Z') - 86_400_000).toISOString().slice(0, 10);

/**
 * Trois capacités distinctes, jamais déduites l'une de l'autre par soustraction :
 *  physicalSeats, openSeats → serveur (rm384_room_states_v1, via RestoArrivalBasis) ;
 *  freeSeats, bookableSeats → calculateServiceRoomCapacity (#384) sur l'instantané courant,
 *                             affichées seulement si son total ouvert est celui du serveur.
 * Toute incertitude donne `null`, affiché « à vérifier ».
 */
export function managerCapacity(source, snapshot, stamp, calculate = calculateServiceRoomCapacity) {
  const engine = source.ReservationEngine, unknown = { physicalSeats: null, openSeats: null, freeSeats: null, bookableSeats: null };
  if (!snapshot.fresh || !engine) return unknown;
  const frame = serviceFrame(engine, stamp);
  if (!frame.key) return unknown;
  const basis = source.RestoArrivalBasis?.request?.(frame.day, frame.key, snapshot.now.time);
  if (basis?.status !== 'ready' || !Number.isSafeInteger(basis.openSeats)) return unknown;
  const totals = { ...unknown, physicalSeats: Number.isSafeInteger(basis.physicalSeats) ? basis.physicalSeats : null, openSeats: basis.openSeats };
  const projection = source.RestoRoomPlacementProjection?.(), restaurantId = source.RestoNotificationContext.restaurantId;
  if (snapshot.roomPlacement?.enabled !== true || snapshot.roomPlacement.ready !== true || projection?.day !== frame.day || projection.key !== frame.key || !source.RestoSmartPlacement) return totals;
  const uuid = id => source.RestoSharedRoomIds?.get(id) ?? id, own = row => ({ ...row, restaurantId });
  const byNumber = new Map(snapshot.tables.map(t => [t.number, t.id])), links = snapshot.fusionLinks.map(([a, b]) => ({ leftTableId: byNumber.get(a), rightTableId: byNumber.get(b) }));
  const result = calculate({
    actor: { active: true, role: 'fb_admin', restaurantId }, at: stamp, guests: 1,
    snapshot: {
      restaurantId, fresh: true, revision: String(snapshot.revision), observedAt: stamp, duration: Number(source.RestoSharedHours?.duration), arrivalLimitPercent: source.RestoSharedHours?.arrivalLimitPercent,
      rooms: snapshot.rooms.map(r => own({ ...r, id: uuid(r.id) })), tables: snapshot.tables.map(t => own({ ...t, roomId: uuid(t.roomId) })),
      shifts: [dayBefore(snapshot.now.date), snapshot.now.date].map(day => own({ day, ...engine.getShiftsForDate(day) })),
      roomStates: projection.rooms.map(r => own({ day: frame.day, key: frame.key, roomId: r.room_id, state: r.state })).filter(r => snapshot.rooms.some(room => uuid(room.id) === r.roomId)),
      reservations: snapshot.reservations.map(own), fusionLinks: links.map(own),
      holds: (source.RestoDraftHolds ?? []).filter(h => byNumber.has(h.number)).map(h => own({ tableId: byNumber.get(h.number), start: h.start, end: h.end, expiry: h.expiry })),
    },
  }, { reservationEngine: engine, placement: source.RestoSmartPlacement });
  if (!result?.ok || result.openSeats !== basis.openSeats) return totals;
  return { ...totals, freeSeats: result.freeSeats, bookableSeats: result.sellableSeats };
}

/** Instantané Responsable, ou null tant que les données de CE compte ne sont pas chargées. */
export function managerSnapshot(source, readPlan, { stamp = Date.now(), monotonic = () => performance.now(), calculate } = {}) {
  if (source.RestoSyncState === 'error' && !source.RestoSharedDataLoaded) return { error: true };
  const snapshot = liveSnapshot(source, readPlan, stamp);
  if (!snapshot.loaded) return null;
  const verdict = source.RestoPlacementGateway?.escortClaimsVerdict, claimsActive = snapshot.escortHold !== undefined;
  // Compte partagé : le serveur dit « pris ailleurs », jamais par qui. Aucun prénom n'est donc disponible.
  const claimOf = row => {
    if (!claimsActive || !isWaiting(row)) return { state: claimsActive ? 'none' : 'off' };
    const code = verdict ? verdict(snapshot, [row.id], monotonic()) : 'NOT_SYNCED';
    return { state: code === null ? 'none' : code === 'CLAIMED_ELSEWHERE' ? 'other' : 'unknown' };
  };
  let capacity = null;
  try { capacity = managerCapacity(source, snapshot, stamp, calculate); } catch (error) { source.RestoErrors?.diagnostic('tables-v2-capacity', error); }
  return { ...snapshot, claimsActive, claimOf, capacity };
}

/**
 * Instantané employé. `payload` : réponse brute de la passerelle ; `fresh` : preuve de fraîcheur du
 * poste (5 s quand #405 est actif). `firstNameOf(row)` : prénom attesté par le serveur ET lisible par
 * cet employé. `decodeDetails` : decodeBookingDetails() de reservation-details.js, fourni par l'hôte.
 * La projection actuelle n'en fournit pas : sans ce port, on affiche « Un autre poste ».
 */
export function employeeSnapshot(payload, access, { decodeDetails, fresh = false, firstNameOf = () => '', updatedAt = null } = {}) {
  if (!payload) return null;
  // Une allergie autorisée mais illisible serait un silence dangereux : on refuse d'afficher.
  if (access.allergies && typeof decodeDetails !== 'function') throw new TypeError('decodeDetails is required');
  if (payload.ok !== true || !Array.isArray(payload.tables) || !Array.isArray(payload.reservations) || !Number.isFinite(Date.parse(payload.at))) return { error: true };
  // Poste partagé : une donnée qui n'est plus prouvée fraîche n'est pas consultable, même sans action.
  if (fresh !== true) return { waiting: true };
  const used = new Set();
  const tables = payload.tables.map((t, i) => {
    let number = Number(String(t.label).match(/\d+$/)?.[0]) || i + 1;
    if (used.has(number)) number = 1000 + i; // même repli que le poste employé : le libellé n'a pas de numéro unique
    used.add(number);
    return { id: t.id, number, label: t.label, roomId: t.room_id, capacity: t.seats };
  });
  const byId = new Map(tables.map(t => [t.id, t.number]));
  const marker = payload.escort_hold, claimsActive = marker !== undefined;
  const reservations = payload.reservations.map(row => {
    const { service_notes: raw, ...safe } = row;
    return {
      id: row.id, status: row.status, client: row.guest_name, guests: row.party_size, hotelRoom: row.hotel_room, ...parisTime(new Date(row.starts_at)), starts_at: row.starts_at,
      seatedAt: row.seated_at, duration: (Date.parse(row.ends_at) - Date.parse(row.starts_at)) / MINUTE, tables: (row.table_ids ?? []).map(id => byId.get(id)).filter(Number.isInteger),
      // Sans le droit explicite, la note n'est même pas décodée.
      allergies: access.allergies ? decodeDetails(raw ?? '', row.hotel_room).allergies : '',
      ...(Object.hasOwn(safe, 'guest_mentions') ? { guestMentions: safe.guest_mentions } : {}), claimed: row.claimed, ownClaim: row.own_claim,
    };
  });
  const claimOf = row => {
    if (!isWaiting(row)) return { state: 'none' };
    if ((claimsActive && marker !== 1) || typeof row.claimed !== 'boolean') return { state: 'unknown' };
    if (row.ownClaim === true) return { state: row.claimed ? 'mine' : 'unknown' };
    return row.claimed ? { state: 'other', firstName: firstNameOf(row) } : { state: 'none' };
  };
  const from = Date.parse(payload.service?.from), to = Date.parse(payload.service?.to);
  return {
    now: parisTime(new Date(payload.at)), rooms: [...new Map(payload.tables.map(t => [t.room_id, { id: t.room_id, name: t.room_name }])).values()], tables, reservations,
    employeeScope: { start: from, end: to }, fresh: true, updatedAt, claimsActive, claimOf, roomPlacement: employeeRoomPlacement(payload, tables), capacity: null,
  };
}
