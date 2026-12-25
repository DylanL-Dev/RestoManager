// RM-DESIGN-01-ROOMS-UX — pure view-model for Gestion → Salles.
// No capacity rule lives here: service totals and room states come only from the
// server projection (#395 rm384_room_states_v1). Local table counts/seats are the
// configuration catalog already shown by the legacy room list ("N tables · M places").
export const ROOM_STATE_LABELS = Object.freeze({ open: 'Ouverte', reserve: 'En réserve', closed: 'Fermée', unknown: 'État inconnu', pending: 'Actualisation…' });
export const ROOM_STATE_ORDER = Object.freeze(['open', 'reserve', 'closed']);
// French: 0 and 1 take the singular.
const plural = (n, one, many) => `${n} ${n <= 1 ? one : many}`;
const legacyName = room => room.id === 'main' && ['Salle à configurer', 'Salle principale'].includes(room.name) ? 'Salle principale' : room.name;
const cleanName = value => typeof value === 'string' && value.trim() ? value.trim() : null;
const seatCount = tables => tables.reduce((sum, table) => sum + (Number.isSafeInteger(table.capacity) && table.capacity > 0 ? table.capacity : 0), 0);

export function roomMeta(card) {
 return `${plural(card.tables, 'table', 'tables')} · ${plural(card.seats, 'place', 'places')}`;
}

/**
 * @param {object} input
 * @param {{rooms?:Array,tables?:Array}|null} input.plan   TableStore.get() of the authenticated venue
 * @param {Map<string,string>} input.roomIds              local room id → server room UUID
 * @param {object} input.view                             createRoomManager().snapshot()
 * @param {{changeState?:boolean,rename?:boolean,remove?:boolean,online?:boolean}} input.rights  host-verified rights
 */
export function roomsBoardModel({ plan, roomIds, view, rights = {} }) {
 const rooms = Array.isArray(plan?.rooms) ? plan.rooms : [];
 const tables = Array.isArray(plan?.tables) ? plan.tables.filter(table => table && table.active !== false) : [];
 const data = view?.status && view.data ? view.data : null;
 const states = new Map((data?.rooms ?? []).map(room => [room.id, room]));
 const ready = view?.status === 'ready' && !!data;
 const writable = ready && rights.changeState === true;
 // Catalog edits do not depend on the room-state RPC, only on a connected manager.
 const catalog = rights.online === true && view?.status !== 'saving';
 // While the server answers, no state is shown as known nor as unknown.
 const pending = !data && ['loading', 'saving'].includes(view?.status);
 const seen = new Set();
 const cards = rooms.map(room => {
  const uuid = roomIds?.get?.(room.id) ?? null;
  const server = uuid ? states.get(uuid) : null;
  if (uuid) seen.add(uuid);
  const own = tables.filter(table => table.roomId === room.id);
  const name = cleanName(legacyName(room)) ?? 'Salle sans nom';
  const state = server ? server.state : pending ? 'pending' : 'unknown';
  const active = server ? server.active : null;
  const hasTables = own.length > 0;
  const deleteBlocked = room.id === 'main' ? 'La salle principale ne peut pas être supprimée.'
   : hasTables ? 'Cette salle contient encore des tables ou du mobilier.' : null;
  return Object.freeze({
   id: room.id, uuid, name, tables: own.length, seats: seatCount(own), state, active,
   canChange: writable && !!server && server.active === true,
   canRename: catalog && rights.rename === true,
   canDelete: catalog && rights.remove === true && !deleteBlocked,
   deleteBlocked,
  });
 });
 // An ACTIVE server room absent from the local catalog is shown, never named or actionable.
 // A deactivated room (deleted from the catalog, history kept, always closed) is not a card.
 for (const room of data?.rooms ?? []) if (!seen.has(room.id) && room.active !== false) cards.push(Object.freeze({
  id: null, uuid: room.id, name: 'Salle non identifiée', tables: null, seats: null, state: room.state, active: room.active,
  canChange: false, canRename: false, canDelete: false, deleteBlocked: 'Salle absente du catalogue de cet établissement.',
 }));
 const totals = data ? Object.freeze({ physical: data.capacity.physicalSeats, open: data.capacity.openSeats }) : null;
 return Object.freeze({ status: view?.status ?? 'idle', day: view?.day ?? null, key: view?.key ?? null, notice: view?.notice ?? '', totals, cards: Object.freeze(cards) });
}
