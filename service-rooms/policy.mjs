import {MINUTE, parisTime, serviceFrame} from '../service-v3-express-data.mjs';

const readRoles = new Set(['fb_admin', 'reception']);
const serviceKeys = new Set(['lunch', 'dinner']);
const states = new Set(['open', 'closed', 'reserve']);
const collections = ['rooms', 'tables', 'shifts', 'roomStates', 'reservations', 'holds', 'fusionLinks'];
const id = value => typeof value === 'string' && value.trim().length > 0;
export const isInstant = value => Number.isSafeInteger(value) && Number.isFinite(new Date(value).getTime());
const positiveInt = value => Number.isSafeInteger(value) && value > 0;
const isoDay = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
 new Date(value).toJSON()?.slice(0, 10) === value;
const validShift = shift => shift?.enabled === false || (shift?.enabled === true &&
 [shift.start, shift.end].every(time => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)));
const failure = code => ({ok:false, code});

function uniqueIndex(rows, key) {
 const indexed = new Map(rows.map(row => [key(row), row]));
 return indexed.size === rows.length ? indexed : null;
}

// The caller obtains actor and snapshot from a trusted, authenticated read.
// Scope the inputs again before exposing a room, a table or a conflict identifier.
export function readRoomInputs(snapshot, actor) {
 if (actor?.active !== true || !readRoles.has(actor.role) || !id(actor.restaurantId)) return failure('FORBIDDEN');
 if (!snapshot || snapshot.restaurantId !== actor.restaurantId) return failure('SCOPE_MISMATCH');
 if (snapshot.fresh !== true || !id(snapshot.revision) || !isInstant(snapshot.observedAt)) return failure('STALE');
 if (collections.some(key => !Array.isArray(snapshot[key]) || snapshot[key].some(row => !id(row?.restaurantId))) ||
     !positiveInt(snapshot.duration)) return failure('INVALID_DATA');
 const owned = Object.fromEntries(collections.map(key => [key, snapshot[key].filter(row => row?.restaurantId === actor.restaurantId)]));
 const rooms = uniqueIndex(owned.rooms, row => row.id);
 const tables = uniqueIndex(owned.tables, row => row.id);
 const shifts = uniqueIndex(owned.shifts, row => row.day);
 const roomStates = uniqueIndex(owned.roomStates, row => JSON.stringify([row.day, row.key, row.roomId]));
 const numbers = new Set(owned.tables.map(table => table.number));
 if (!rooms || !tables || !shifts || !roomStates || numbers.size !== tables.size ||
     owned.rooms.some(room => !id(room.id)) || owned.tables.some(table =>
      !id(table.id) || !rooms.has(table.roomId) || !positiveInt(table.number) || !positiveInt(table.capacity) ||
      (table.capacityMin != null && (!positiveInt(table.capacityMin) || table.capacityMin > table.capacity))) ||
     owned.shifts.some(row => !isoDay(row.day) || !validShift(row.lunch) || !validShift(row.dinner)) ||
     owned.holds.some(hold => tables.has(hold.tableId) &&
      (![hold.start, hold.end, hold.expiry].every(isInstant) || hold.start >= hold.end)) ||
     owned.roomStates.some(row => !rooms.has(row.roomId) || !isoDay(row.day) || !serviceKeys.has(row.key) || !states.has(row.state))) {
  return failure('INVALID_DATA');
 }
 return {ok:true, ...owned, rooms, tables, shifts, roomStates};
}

export function hasScheduleAt(inputs, at) {
 const {date} = parisTime(at);
 const previous = new Date(Date.parse(date + 'T00:00Z') - 86_400_000).toISOString().slice(0, 10);
 return inputs.shifts.has(date) && inputs.shifts.has(previous);
}

export function shiftFor(inputs, reservationEngine, at) {
 const frame = serviceFrame(reservationEngine, Math.floor(at / MINUTE) * MINUTE, day => {
  const shifts = inputs.shifts.get(day);
  return shifts ? {lunch:shifts.lunch, dinner:shifts.dinner} : {};
 });
 if (!serviceKeys.has(frame.key) || frame.now < frame.s || frame.now > frame.e) return null;
 return {day:frame.day, key:frame.key, start:frame.origin + frame.s * MINUTE, lastArrival:frame.origin + frame.e * MINUTE};
}

export function roomState(inputs, service, room) {
 if (room.active === false) return 'closed';
 return inputs.roomStates.get(JSON.stringify([service.day, service.key, room.id]))?.state ?? 'open';
}

// Retain seated customers, promises and arrivals. The same row can block several
// tables. A partly unknown assignment cannot safely be treated as a smaller one.
export function blockingReservations(inputs, reservationEngine, duration) {
 return inputs.reservations.filter(row => reservationEngine.isBlocking(row)).map(row => {
  const known = Array.isArray(row.tableIds) && row.tableIds.every(tableId => inputs.tables.has(tableId));
  return {id:row.id, status:row.status, guests:row.guests, startsAt:row.startsAt, date:row.date, time:row.time,
   seatedAt:row.seatedAt, duration:positiveInt(row.duration) ? row.duration : duration,
   tables:known && !row.capacityRevisable ? [...new Set(row.tableIds.map(tableId => inputs.tables.get(tableId).number))] : []};
 });
}

export function seatHolds(inputs) {
 return inputs.holds.flatMap(hold => {
  const table = inputs.tables.get(hold.tableId);
  return table ? [{number:table.number, start:hold.start, end:hold.end, expiry:hold.expiry}] : [];
 });
}

export function proposeRoomState({snapshot, actor, day, key, roomId, state, expectedRevision}, reservationEngine) {
 if (actor?.role !== 'fb_admin') return failure('FORBIDDEN');
 const inputs = readRoomInputs(snapshot, actor);
 if (!inputs.ok) return inputs;
 if (expectedRevision !== snapshot.revision) return failure('STALE');
 if (!serviceKeys.has(key) || !states.has(state)) return failure('INVALID_CHANGE');
 const room = inputs.rooms.get(roomId);
 if (!room || room.active === false) return failure('ROOM_UNAVAILABLE');
 const shift = inputs.shifts.get(day)?.[key];
 const start = shift?.enabled ? reservationEngine.parisInstant(day, shift.start) : NaN;
 if (isInstant(start) && !hasScheduleAt(inputs, start)) return failure('SCHEDULE_UNAVAILABLE');
 const service = isInstant(start) ? shiftFor(inputs, reservationEngine, start) : null;
 if (service?.day !== day || service?.key !== key) return failure('OUTSIDE_SERVICE');
 const previous = roomState(inputs, service, room);
 if (previous === state) return {ok:true, change:null};

 if (previous === 'open' && state !== 'open') {
  const numbers = new Set([...inputs.tables.values()].filter(table => table.roomId === roomId).map(table => table.number));
  const end = service.lastArrival + snapshot.duration * MINUTE;
  const conflicts = numbers.size ? blockingReservations(inputs, reservationEngine, snapshot.duration).flatMap(row => {
   const bookedAt = reservationEngine.scheduledStart(row);
   const overlaps = bookedAt < end && bookedAt + row.duration * MINUTE > start;
   if (row.status !== 'seated' && Number.isFinite(bookedAt) && !overlaps) return [];
   if (!row.tables.length) return [{id:row.id, reason:'assignment-unresolved'}];
   if (!row.tables.some(number => numbers.has(number))) return [];
   return [{id:row.id, reason:row.status === 'seated' ? 'occupied' : 'assigned'}];
  }) : [];
  const held = seatHolds(inputs).some(hold => numbers.has(hold.number) && hold.expiry > snapshot.observedAt &&
   hold.start < end && hold.end > Math.max(start, snapshot.observedAt));
  if (conflicts.length || held) return {ok:false, code:'ROOM_COMMITMENTS', conflicts, held};
 }
 return {ok:true, change:{restaurantId:snapshot.restaurantId, day, key, roomId, previous, state, expectedRevision}};
}
