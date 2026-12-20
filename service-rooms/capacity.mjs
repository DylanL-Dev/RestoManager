import {MINUTE} from '../service-v3-express-data.mjs';
import {blockingReservations, hasScheduleAt, isInstant, readRoomInputs, roomState, seatHolds, shiftFor} from './policy.mjs';

const HOUR = 60 * MINUTE;
const totalSeats = tables => tables.reduce((sum, table) => sum + table.capacity, 0);

function arrivalPressure(service, at, reservations, openSeats, percent, reservationEngine) {
 if (!Number.isInteger(percent) || percent < 40 || percent > 90 || percent % 5 !== 0) return null;
 const start = Math.max(service.start, Math.floor(at / HOUR) * HOUR);
 const end = Math.min(service.lastArrival + MINUTE, start + HOUR);
 let covers = 0;
 for (const row of reservations) {
  const scheduledAt = reservationEngine.scheduledStart(row);
  const seatedAt = row.status === 'seated' ? Date.parse(row.seatedAt) : NaN;
  const arrival = Number.isFinite(seatedAt) ? seatedAt : scheduledAt;
  if (!Number.isFinite(arrival)) return null;
  if (arrival < start || arrival >= end) continue;
  if (!Number.isSafeInteger(row.guests) || row.guests < 1) return null;
  covers += row.guests;
 }
 // The existing arrival threshold rounds up. An empty set of open tables has zero capacity.
 const limit = Math.ceil(openSeats * percent / 100);
 return {percent, start, end, covers, limit, remaining:Math.max(0, limit - covers)};
}

export function calculateServiceRoomCapacity({snapshot, actor, at, guests}, {reservationEngine, placement}) {
 const inputs = readRoomInputs(snapshot, actor);
 if (!inputs.ok) return inputs;
 if (!isInstant(at) || !Number.isSafeInteger(guests) || guests < 1) return {ok:false, code:'INVALID_REQUEST'};
 if (!hasScheduleAt(inputs, at)) return {ok:false, code:'SCHEDULE_UNAVAILABLE'};
 const service = shiftFor(inputs, reservationEngine, at);
 if (!service) return {ok:false, code:'OUTSIDE_SERVICE'};

 const activeTables = [...inputs.tables.values()].filter(table => table.active !== false &&
  inputs.rooms.get(table.roomId).active !== false);
 const physicalSeats = totalSeats(activeTables);
 const states = new Map([...inputs.rooms.values()].map(room => [room.id, roomState(inputs, service, room)]));
 const tablePlan = activeTables.filter(table => states.get(table.roomId) === 'open');
 const openSeats = totalSeats(tablePlan);
 const reservations = blockingReservations(inputs, reservationEngine, snapshot.duration);
 const holds = seatHolds(inputs);
 const roomTotals = [...inputs.rooms.keys()].map(roomId => {
  const tables = activeTables.filter(table => table.roomId === roomId);
  const state = states.get(roomId);
  return {roomId, state, physicalSeats:totalSeats(tables), openSeats:state === 'open' ? totalSeats(tables) : 0};
 });
 const pressure = arrivalPressure(service, at, reservations, openSeats, snapshot.arrivalLimitPercent, reservationEngine);
 const summary = {ok:true, service, rooms:roomTotals, physicalSeats, openSeats, arrivalPressure:pressure};
 if (!tablePlan.length) return {...summary, freeSeats:0, sellableSeats:0, compatible:false, canPropose:false, groups:[]};
 // An unlocatable blocking record cannot create a free table by being skipped by the engine.
 if (reservations.some(row => row.status !== 'seated' && !Number.isFinite(reservationEngine.scheduledStart(row)))) {
  return {...summary, code:'RESERVATION_UNRESOLVED', freeSeats:null, sellableSeats:null, compatible:null, canPropose:null, groups:[]};
 }
 // Query individual free tables with a minimum party of one so even tables with
 // a configured minimum contribute to the physical seat count. Use the genuine
 // minimum and the existing fusion rules for party-specific proposals below.
 const free = placement.walkInGroups({tablePlan:tablePlan.map(table => ({...table, capacityMin:1})), guests:1,
  reservations, holds, now:snapshot.observedAt, window:[at / MINUTE, at / MINUTE + snapshot.duration], protectUnassigned:true});
 if (free === null) return {...summary, code:'ASSIGNMENT_UNRESOLVED', freeSeats:null,
  sellableSeats:null, compatible:null, canPropose:null, groups:[]};
 const freeNumbers = new Set(free.map(group => group.numbers[0]));
 const freeTables = tablePlan.filter(table => freeNumbers.has(table.number));
 const links = inputs.fusionLinks.flatMap(({leftTableId, rightTableId}) => {
  const left = inputs.tables.get(leftTableId), right = inputs.tables.get(rightTableId);
  return left && right ? [[left.number, right.number]] : [];
 });
 const groups = placement.fusionGroups(freeTables, links, guests);
 const freeSeats = totalSeats(freeTables);
 const sellableSeats = !freeSeats ? 0 : pressure ? Math.min(freeSeats, pressure.remaining) : null;
 return {...summary, freeSeats, sellableSeats, compatible:groups.length > 0,
  canPropose:groups.length === 0 ? false : sellableSeats === null ? null : sellableSeats >= guests, groups};
}
