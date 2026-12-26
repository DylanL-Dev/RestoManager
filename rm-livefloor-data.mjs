import {roomPlacementForSnapshot,RM384_ROOM_STATE_RACCORD} from './service-rooms/placement-scope.mjs?v=rm384-placement2';
import {MINUTE,allowsExpressSimulation,isWaiting,parisTime,serviceFrame} from './service-v3-express-data.mjs?v=2027.4-ops051-lf3-rm05c1-recux2-lf382-rm384r2-lf405-claim1';
import {readGuestMentions} from './ui/live-floor/lf-guest-mentions.mjs?v=rm05b-lf382-mentions2';

export {MINUTE,PRESENCE_MINUTES,serviceFrame} from './service-v3-express-data.mjs?v=2027.4-ops051-lf3-rm05c1-recux2-lf382-rm384r2-lf405-claim1';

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
 const snapshot={scope, rooms, tables, reservations, links:source.RestoFusionLinks ?? [], revision:source.RestoServiceRevision,
  fresh:source.navigator.onLine !== false && ['ok','readonly'].includes(source.RestoSyncState)};
 snapshot.roomPlacement=roomPlacementForSnapshot(source,snapshot,RM384_ROOM_STATE_RACCORD&&source.ReservationEngine?serviceFrame(source.ReservationEngine,Date.now()):null);
 return snapshot;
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
  const tables = row.capacityRevisable ? [] : row.tables;
  return [{id:'r' + row.id, rid:String(row.id), inService, name:row.hotelRoom && client !== row.hotelRoom ? `Ch. ${row.hotelRoom} · ${client}` : client,
   guests:Number(row.guests) || 1, time, dur:duration, table:tables.length ? tables.map(n => 'T' + n) : null,
   status:row.status === 'seated' ? 'seated' : arrived && !tables.length ? 'waiting' : 'booked',
   seatedAt:Number.isFinite(installed) ? (installed - origin) / MINUTE : Number.isFinite(time) ? time : frame.now,
   allergy:row.allergies || '', mentions:readGuestMentions(row).mentions, guestMentionsRevision:row.guestMentionsRevision, editVersion:row.editVersion, note:row.notes || row.guestRequestNotes || '',
   hotel:row.type === 'hotel' || Boolean(row.hotelRoom), walk:Boolean(row.walkIn), present:arrived}];
 });
}

export function safeFloorPlan(plan, rows) {
 return plan?.ok && (plan.changes ?? []).every(change => {
  const row = rows.find(item => String(item.id) === String(change.id));
  return row && ['reserved','confirmed','late','booked'].includes(row.status) && !row.present && !row.walkIn;
 });
}
