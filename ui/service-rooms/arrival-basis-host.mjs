// RM-DESIGN-01-ROOMS-RACCORD — installs the single arrival-basis reader used by
// RestoRush (service-v3.js) as window.RestoArrivalBasis. The caller passes the
// verified flag. Role decides the contract, never the reverse:
//  - fb_admin → #395 rm384_room_states_v1 (manager-only);
//  - reception → aggregated rm384_reception_slot_capacity_v1 (no room data).
// Any other role, a foreign venue, sign-out or a role change: nothing installed
// or the reader is stopped (RestoRush then shows the threshold as unknown).
import { createArrivalBasisReader } from './arrival-basis.mjs?v=rm-design-01-raccord2';

const MODES = Object.freeze({ fb_admin: 'manager', reception: 'reception' });
const EVENTS = ['restomanager:supabase-snapshot', 'restomanager:room-state-changed', 'restomanager:connection-state', 'restomanager:notification-context', 'restomanager:reception-arrival-basis', 'online', 'offline'];

// The dedicated Reception space never receives a Restaurant plan/snapshot. Publish
// only its existing, tenant-filtered hours and service revision, under its exact Auth scope.
const identityScope = identity => JSON.stringify([identity.restaurantId,identity.userId]);
const validRevision = value => typeof value === 'string' && value.length > 0 && value.length <= 128;
const validPercent = value => Number.isInteger(value) && value >= 40 && value <= 90 && value % 5 === 0;
const ownsReception = (source, identity) => !!identity?.restaurantId && !!identity?.userId &&
 identity.role === 'reception' && source.RestoReception === true &&
 source.RestoNotificationContext?.role === 'reception' &&
 source.RestoNotificationContext.restaurantId === identity.restaurantId &&
 source.RestoNotificationContext.userId === identity.userId;
export function clearReceptionArrival(source, identity) {
 if (identity?.restaurantId && identity?.userId && source.RestoReceptionArrivalState?.scope === identityScope(identity)) {
  delete source.RestoReceptionArrivalState;
  source.dispatchEvent(new Event('restomanager:reception-arrival-basis'));
 }
}
export function publishReceptionArrival(source, identity, revision) {
 if (!ownsReception(source,identity) || !validRevision(revision) || !validPercent(source.RestoSharedHours?.arrivalLimitPercent)) {
  clearReceptionArrival(source,identity);
  return false;
 }
 source.RestoReceptionArrivalState = Object.freeze({scope:identityScope(identity),revision});
 source.dispatchEvent(new Event('restomanager:reception-arrival-basis'));
 return true;
}

export function connectArrivalBasis({ source = window, rpc, identity, enabled }) {
 const mode = MODES[identity?.role];
 if (enabled !== true || typeof rpc !== 'function' || !mode || !identity.restaurantId || !identity.userId) return null;
 const scope = JSON.stringify([identity.restaurantId, identity.userId]);
 const authorized = () => {
  const c = source.RestoNotificationContext;
  if (!c || c.role !== identity.role || c.restaurantId !== identity.restaurantId || c.userId !== identity.userId) return false;
  // A Reception session never reads the manager contract and conversely.
  return mode === 'reception' ? source.RestoReception === true : source.RestoReception !== true;
 };
 const ready = () => authorized() && (mode === 'reception'
  ? source.RestoReceptionArrivalState?.scope === scope && validRevision(source.RestoReceptionArrivalState.revision) && validPercent(source.RestoSharedHours?.arrivalLimitPercent)
  : source.RestoSharedDataLoaded === true && source.RestoLiveFloorSnapshotScope === scope);
 const online = () => source.navigator?.onLine !== false && source.RestoSupabaseReady === true;
 const instant = (day, key) => {
  // The open seats of a service do not depend on the minute: read the service start
  // on its own day (a dinner running past midnight stays on its service day).
  const shift = source.ReservationEngine?.getShiftsForDate?.(day)?.[key];
  const at = shift?.enabled !== false && typeof shift?.start === 'string' ? source.ReservationEngine.parisInstant?.(day, shift.start) : NaN;
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
 };
 const reader = createArrivalBasisReader({
  rpc, mode, instant, scope: () => scope, online,
  authorized: () => ready(),
  revision: () => mode === 'reception' ? (source.RestoReceptionArrivalState?.scope === scope ? source.RestoReceptionArrivalState.revision : null)
   : (typeof source.RestoServiceRevision === 'string' ? source.RestoServiceRevision : source.RestoServiceRevision == null ? null : String(source.RestoServiceRevision)),
  onChange: () => source.dispatchEvent(new Event('restomanager:arrival-basis')),
 });
 const api = Object.freeze({ request: reader.request, peek: reader.peek, load: reader.load, mode });
 let stopped = false;
 const stop = () => {
  if (stopped) return; stopped = true;
  for (const event of EVENTS) source.removeEventListener(event, update);
  reader.stop();
  if (source.RestoArrivalBasis === api) delete source.RestoArrivalBasis;
  source.dispatchEvent(new Event('restomanager:arrival-basis'));
 };
 function update(event) {
  if (stopped || (event?.type === 'restomanager:reception-arrival-basis' && mode !== 'reception')) return;
  if (!authorized()) { if (event?.type === 'restomanager:notification-context') stop(); else reader.clear(); return; }
  // A room state can change on another post without a new service revision:
  // every synchronisation or connection event drops the cache; the next
  // RestoRush repaint asks again (unknown meanwhile, never the old value).
  reader.clear();
  // Confirmed write on this post: repaint now (the threshold reads the new state).
  if (['restomanager:room-state-changed','restomanager:reception-arrival-basis'].includes(event?.type)) source.dispatchEvent(new Event('restomanager:arrival-basis'));
 }
 for (const event of EVENTS) source.addEventListener(event, update);
 source.RestoArrivalBasis = api;
 return Object.freeze({ reader: api, stop });
}
