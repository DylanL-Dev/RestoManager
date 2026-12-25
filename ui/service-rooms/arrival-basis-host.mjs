// RM-DESIGN-01-ROOMS-RACCORD — installs the single arrival-basis reader used by
// RestoRush (service-v3.js) as window.RestoArrivalBasis. The caller passes the
// verified flag. Role decides the contract, never the reverse:
//  - fb_admin → #395 rm384_room_states_v1 (manager-only);
//  - reception → aggregated rm384_reception_slot_capacity_v1 (no room data).
// Any other role, a foreign venue, sign-out or a role change: nothing installed
// or the reader is stopped (RestoRush then shows the threshold as unknown).
import { createArrivalBasisReader } from './arrival-basis.mjs?v=rm-design-01-raccord1';

const MODES = Object.freeze({ fb_admin: 'manager', reception: 'reception' });
const EVENTS = ['restomanager:supabase-snapshot', 'restomanager:room-state-changed', 'restomanager:connection-state', 'restomanager:notification-context', 'online', 'offline'];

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
 const ready = () => authorized() && source.RestoSharedDataLoaded === true && source.RestoLiveFloorSnapshotScope === scope;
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
  revision: () => (typeof source.RestoServiceRevision === 'string' ? source.RestoServiceRevision : source.RestoServiceRevision == null ? null : String(source.RestoServiceRevision)),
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
  if (stopped) return;
  if (!authorized()) { if (event?.type === 'restomanager:notification-context') stop(); else reader.clear(); return; }
  // A room state can change on another post without a new service revision:
  // every synchronisation or connection event drops the cache; the next
  // RestoRush repaint asks again (unknown meanwhile, never the old value).
  reader.clear();
  // Confirmed write on this post: repaint now (the threshold reads the new state).
  if (event?.type === 'restomanager:room-state-changed') source.dispatchEvent(new Event('restomanager:arrival-basis'));
 }
 for (const event of EVENTS) source.addEventListener(event, update);
 source.RestoArrivalBasis = api;
 return Object.freeze({ reader: api, stop });
}
