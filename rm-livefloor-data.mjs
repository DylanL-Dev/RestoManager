import {allowsExpressSimulation, isWaiting, parisTime} from './service-v3-express-data.mjs?v=2027.4-ops051-lf3';

export const MINUTE = 60_000;
export {PRESENCE_MINUTES} from './service-v3-express-data.mjs?v=2027.4-ops051-lf3';

export function liveFloorScope(source) {
 const profile = source.RestoNotificationContext;
 const staff = canManageLiveFloor(source) || profile?.role === 'reception' && source.RestoReception === true;
 return allowsExpressSimulation(source) && staff &&
  profile.userId && profile.restaurantId ? JSON.stringify([profile.restaurantId, profile.userId]) : null;
}

export function canManageLiveFloor(source) {
 return source.RestoNotificationContext?.role === 'fb_admin' && !source.RestoReception;
}

export function readFloorSnapshot(source, plan) {
 const scope = liveFloorScope(source);
 const loaded = scope && source.RestoSharedDataLoaded === true && source.RestoLiveFloorSnapshotScope === scope &&
  source.RestoExpressSnapshotRestaurantId === source.RestoNotificationContext.restaurantId;
 if (!loaded || !Array.isArray(source.RestoSharedReservations) || !plan?.tables || !plan?.rooms) return null;
 const roomIds = new Map(plan.rooms.map(room => [room.id, source.RestoSharedRoomIds?.get(room.id) ?? room.id]));
 const rooms = plan.rooms.map(room => ({...room, id:roomIds.get(room.id)}));
 const tables = plan.tables.map(table => ({...table, roomId:roomIds.get(table.roomId)}))
  .filter(table => table.id && table.roomId && Number.isInteger(table.number) && table.number > 0);
 const numbers = new Map(tables.map(table => [table.id, table.number]));
 const reservations = source.RestoSharedReservations.map(row => ({
  ...row, tables:(row.tableIds ?? []).map(id => numbers.get(id)).filter(Number.isInteger)
 }));
 return {scope, rooms, tables, reservations, links:source.RestoFusionLinks ?? [], revision:source.RestoServiceRevision,
  fresh:source.navigator.onLine !== false && ['ok','readonly'].includes(source.RestoSyncState)};
}

function addDay(date, days) {
 return new Date(Date.parse(date + 'T12:00Z') + days * 86_400_000).toISOString().slice(0, 10);
}

export function serviceFrame(engine, stamp, shiftsFor = date => engine.getShiftsForDate(date)) {
 const {date} = parisTime(stamp);
 const windows = [-1, 0].flatMap(offset => {
  const day = addDay(date, offset);
  return Object.entries(shiftsFor(day) ?? {}).filter(([, shift]) => shift.enabled && shift.start && shift.end)
   .map(([key, shift]) => {
    const start = engine.parisInstant(day, shift.start);
    const end = engine.parisInstant(shift.end < shift.start ? addDay(day, 1) : day, shift.end);
    return {day, key, start, end};
   }).filter(({start,end}) => Number.isFinite(start) && end >= start);
 }).sort((a,b) => a.start - b.start);
 const chosen = windows.find(({start,end}) => start <= stamp && stamp <= end) ??
  windows.find(({day,start}) => day === date && stamp < start);
 const day = chosen?.day ?? date;
 const origin = engine.parisInstant(day, '00:00');
 const now = Math.floor((stamp - origin) / MINUTE);
 const s = chosen ? (chosen.start - origin) / MINUTE : now;
 const e = chosen ? (chosen.end - origin) / MINUTE : now;
 return {day, key:chosen?.key ?? null, origin, now, s, e, min:s - 30, max:e + 90,
  name:chosen?.key === 'lunch' ? 'Déjeuner' : chosen?.key === 'dinner' ? 'Dîner' : 'Hors service'};
}

export function floorReservations(rows, frame, engine, fallbackDuration) {
 const {origin, s, e, key} = frame;
 return rows.flatMap(row => {
  const scheduled = engine.scheduledStart(row);
  const duration = Number(row.duration) > 0 ? Number(row.duration) : fallbackDuration;
  const time = (scheduled - origin) / MINUTE;
  const inService = Boolean(key && time >= s && time <= e);
  if (row.status !== 'seated' && (!isWaiting(row) || !Number.isFinite(time) || !key || time >= e + 90 || time + duration <= s - 30)) return [];
  const installed = Date.parse(row.seatedAt);
  const arrived = row.status === 'arrived';
  const client = row.client || 'Client';
  return [{id:'r' + row.id, rid:String(row.id), inService, name:row.hotelRoom && client !== row.hotelRoom ? `Ch. ${row.hotelRoom} · ${client}` : client,
   guests:Number(row.guests) || 1, time, dur:duration, table:row.tables.length ? row.tables.map(n => 'T' + n) : null,
   status:row.status === 'seated' ? 'seated' : arrived && !row.tables.length ? 'waiting' : 'booked',
   seatedAt:Number.isFinite(installed) ? (installed - origin) / MINUTE : Number.isFinite(time) ? time : frame.now,
   allergy:row.allergies || '', vip:row.vip === true || row.isVip === true, note:row.notes || row.guestRequestNotes || '',
   hotel:row.type === 'hotel' || Boolean(row.hotelRoom), walk:Boolean(row.walkIn), present:arrived}];
 });
}

export function safeFloorPlan(plan, rows) {
 return plan?.ok && (plan.changes ?? []).every(change => {
  const row = rows.find(item => String(item.id) === String(change.id));
  return row && ['reserved','confirmed','late','booked'].includes(row.status) && !row.present && !row.walkIn;
 });
}
