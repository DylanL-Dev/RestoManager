// RM-DESIGN-01-ROOMS-UX / RM-DESIGN-01-ROOMS-RACCORD — basis of the RestoRush
// arrival threshold: the server's open seats for the exact date/service. Nothing
// is recomputed from local tables. Unknown stays unknown (null), never "available".
//  - manager (fb_admin): #395 rm384_room_states_v1 → capacity.open_seats, day+service;
//  - reception: aggregated rm384_reception_slot_capacity_v1 (openSeats per instant,
//    reception/fb_admin guard): no room list, no manager RPC is ever called.
import { parseRoomStates } from './room-manager.mjs?v=rm-design-01-raccord2';
import { readCapacityEntry, CAPACITY_RPC } from '../reception/capacity-gateway.mjs';

const KEYS = new Set(['lunch', 'dinner']);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PERCENT_OK = p => Number.isInteger(p) && p >= 40 && p <= 90 && p % 5 === 0;
export const ARRIVAL_BASIS_RPC = Object.freeze({ manager: 'rm384_room_states_v1', reception: CAPACITY_RPC });

/**
 * Same rule as service-rooms/capacity.mjs arrivalPressure (L21–23, read-only
 * engine): rounded up, zero open seats → zero, invalid percent → null.
 */
export function arrivalLimit(basis, percent) {
 if (basis?.status !== 'ready' || !Number.isSafeInteger(basis.openSeats) || basis.openSeats < 0 || !PERCENT_OK(percent)) return null;
 return Math.ceil(basis.openSeats * percent / 100);
}

const unknown = (day, key) => Object.freeze({ status: 'unknown', day, key });

async function fetchManager(rpc, day, key) {
 const response = await rpc(ARRIVAL_BASIS_RPC.manager, { p_day: day, p_key: key });
 if (response?.error || !response || !Object.hasOwn(response, 'data')) return null;
 const data = parseRoomStates(response.data);
 return { openSeats: data.capacity.openSeats, physicalSeats: data.capacity.physicalSeats, serverRevision: data.revision };
}

async function fetchReception(rpc, at, now, staleMs) {
 const requested = Date.parse(at);
 if (!Number.isFinite(requested)) return null;
 const response = await rpc(ARRIVAL_BASIS_RPC.reception, { p_starts: [new Date(requested).toISOString()] });
 if (response?.error || !Array.isArray(response?.data) || response.data.length !== 1) return null;
 const entry = readCapacityEntry(response.data[0], requested, { now: now(), staleMs });
 return entry.state === 'known' ? { openSeats: entry.open, physicalSeats: null, serverRevision: null } : null;
}

/**
 * `instant(day, key, time)` (reception only) returns the ISO instant read for the
 * service; the open seats of a service do not depend on the minute inside it.
 * `onChange` is called once a load settles, so the caller can repaint.
 */
export function createArrivalBasisReader({ rpc, authorized, online = () => true, scope, revision, mode = 'manager', instant = null,
 now = Date.now, maxAge = 60_000, staleMs = 120_000, retryAfter = 15_000, onChange = null }) {
 if (typeof rpc !== 'function' || typeof authorized !== 'function' || typeof scope !== 'function' || typeof revision !== 'function') throw new TypeError('Authenticated API, role, scope and revision are required');
 if (!Object.hasOwn(ARRIVAL_BASIS_RPC, mode)) throw new TypeError('Unknown arrival basis mode');
 if (mode === 'reception' && typeof instant !== 'function') throw new TypeError('Reception basis needs the service instant');
 const cache = new Map(), pending = new Map(), failed = new Map();
 let stopped = false, generation = 0;
 const keyOf = (day, key) => {
  const s = scope(), r = revision();
  return typeof s === 'string' && s && typeof r === 'string' && r && typeof day === 'string' && DAY.test(day) && KEYS.has(key) ? JSON.stringify([mode, s, r, day, key]) : null;
 };
 const allowed = () => !stopped && authorized() === true && online() === true;
 function peek(day, key) {
  const id = keyOf(day, key), hit = id && cache.get(id);
  if (!allowed() || !hit || now() - hit.at > maxAge) return unknown(day, key);
  return hit.basis;
 }
 function load(day, key, time = null) {
  const id = keyOf(day, key);
  if (!id || !allowed()) return Promise.resolve(unknown(day, key));
  const fresh = peek(day, key);
  if (fresh.status === 'ready') return Promise.resolve(fresh);
  const inFlight = pending.get(id);
  if (inFlight && inFlight.generation === generation) return inFlight.task;
  // Resolve the Reception instant before registering a pending request.
  let at = null;
  if (mode === 'reception') {
   try { at = instant(day, key, time); } catch { return Promise.resolve(unknown(day, key)); }
   if (!at || !Number.isFinite(Date.parse(at))) return Promise.resolve(unknown(day, key));
  }
  const own = { generation, task: null };
  own.task = (async () => {
   let basis = unknown(day, key);
   try {
    const value = mode === 'manager' ? await fetchManager(rpc, day, key) : await fetchReception(rpc, at, now, staleMs);
    // Late answer after clear(), sign-out, venue/role change or a newer revision: discarded.
    if (own.generation !== generation || keyOf(day, key) !== id || !allowed()) return basis;
    if (!value || !Number.isSafeInteger(value.openSeats) || value.openSeats < 0) { failed.set(id, now()); return basis; }
    basis = Object.freeze({ status: 'ready', day, key, source: mode, openSeats: value.openSeats, physicalSeats: value.physicalSeats, serverRevision: value.serverRevision });
    cache.set(id, { at: now(), basis });
    return basis;
   } catch { if (own.generation === generation) failed.set(id, now()); return basis; }
   finally {
    // Only the request that is still registered for this id may remove itself.
    if (pending.get(id) === own) pending.delete(id);
    if (own.generation === generation && !stopped) { try { onChange?.(basis); } catch { /* repaint failure stays local */ } }
   }
  })();
  pending.set(id, own);
  return own.task;
 }
 /** Ready value, or schedules one load and answers unknown meanwhile. */
 function request(day, key, time = null) {
  const value = peek(day, key);
  if (value.status === 'ready') return value;
  // After a refused or invalid answer, a repaint does not loop on the RPC: next try
  // after retryAfter, or at once after clear() (synchronisation, revision, reconnection).
  const id = keyOf(day, key), last = id && failed.get(id);
  if (!last || now() - last >= retryAfter) void load(day, key, time);
  return value;
 }
 const reset = () => { generation += 1; cache.clear(); pending.clear(); failed.clear(); };
 return Object.freeze({ peek, load, request, clear: reset, stop: () => { stopped = true; reset(); }, get generation() { return generation; } });
}
