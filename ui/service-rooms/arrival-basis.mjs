// RM-DESIGN-01-ROOMS-UX — prepared raccord (not wired) for the RestoRush arrival
// threshold. The basis is the server verdict for the exact date/service
// (#395 rm384_room_states_v1 → capacity.open_seats); nothing is recomputed from
// local tables. Unknown stays unknown (null) so callers never invent a limit.
import { parseRoomStates } from './room-manager.mjs';

const KEYS = new Set(['lunch', 'dinner']);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PERCENT_OK = p => Number.isInteger(p) && p >= 40 && p <= 90 && p % 5 === 0;

/**
 * Same rule as service-rooms/capacity.mjs arrivalPressure (L21–23, read-only
 * engine): rounded up, zero open seats → zero, invalid percent → null. Exposed
 * only so the documented service-v3.js patch can drop `Math.max(1, …)` over
 * all tables without writing a second formula.
 */
export function arrivalLimit(basis, percent) {
 if (basis?.status !== 'ready' || !Number.isSafeInteger(basis.openSeats) || basis.openSeats < 0 || !PERCENT_OK(percent)) return null;
 return Math.ceil(basis.openSeats * percent / 100);
}

export function createArrivalBasisReader({ rpc, authorized, online = () => true, scope, revision, now = Date.now, maxAge = 60_000 }) {
 if (typeof rpc !== 'function' || typeof authorized !== 'function' || typeof scope !== 'function' || typeof revision !== 'function') throw new TypeError('Authenticated API, role, scope and revision are required');
 const cache = new Map(), pending = new Map();
 let stopped = false;
 const keyOf = (day, key) => {
  const s = scope(), r = revision();
  return typeof s === 'string' && s && typeof r === 'string' && r && typeof day === 'string' && DAY.test(day) && KEYS.has(key) ? JSON.stringify([s, r, day, key]) : null;
 };
 const allowed = () => !stopped && authorized() === true && online() === true;
 function peek(day, key) {
  const id = keyOf(day, key), hit = id && cache.get(id);
  if (!allowed() || !hit || now() - hit.at > maxAge) return Object.freeze({ status: 'unknown', day, key });
  return hit.basis;
 }
 async function load(day, key) {
  const id = keyOf(day, key);
  if (!id || !allowed()) return Object.freeze({ status: 'unknown', day, key });
  const fresh = peek(day, key);
  if (fresh.status === 'ready') return fresh;
  if (pending.has(id)) return pending.get(id);
  const task = (async () => {
   try {
    const response = await rpc('rm384_room_states_v1', { p_day: day, p_key: key });
    if (response?.error || !response || !Object.hasOwn(response, 'data')) return Object.freeze({ status: 'unknown', day, key });
    const data = parseRoomStates(response.data);
    // Late answer after sign-out, venue/role change or a newer service revision is discarded.
    if (keyOf(day, key) !== id || !allowed()) return Object.freeze({ status: 'unknown', day, key });
    const basis = Object.freeze({ status: 'ready', day, key, revision: data.revision, openSeats: data.capacity.openSeats, physicalSeats: data.capacity.physicalSeats });
    cache.set(id, { at: now(), basis });
    return basis;
   } catch { return Object.freeze({ status: 'unknown', day, key }); }
   finally { pending.delete(id); }
  })();
  pending.set(id, task);
  return task;
 }
 return Object.freeze({ peek, load, clear: () => { cache.clear(); pending.clear(); }, stop: () => { stopped = true; cache.clear(); pending.clear(); } });
}
