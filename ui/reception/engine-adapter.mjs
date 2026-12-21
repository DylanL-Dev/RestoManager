// Bridges the Reception booking flow to the existing availability engine (booking-availability.js).
// The host supplies `evaluateSlot(request, date, time)`, which must return the engine verdict
// (RestoAvailability.evaluate) computed by the trusted path; this adapter only asks the engine for
// nearby slots and returns date/time pairs, never the tables that made them possible.
// Final authority stays on the server: `confirmReservation` must call the Reception RPC, which
// re-checks capacity and permissions (role and establishment) in the transaction.

// Same offsets as the Restaurant booking screen (service-v3.js), kept in the same order.
export const ALTERNATIVE_OFFSETS = Object.freeze([-60, -30, 30, 60, 90]);
const MAX_ALTERNATIVES = 3;

const pad = value => String(value).padStart(2, '0');
const minutes = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

export function createEngineReceptionAdapter({ availability, evaluateSlot, confirmReservation, today, now, online }) {
  if (typeof availability?.evaluate !== 'function' || typeof availability?.allowedAlternative !== 'function') {
    throw new TypeError('The existing availability engine is required');
  }
  const verdictOf = async (request, date, time) => {
    const result = await evaluateSlot(request, date, time);
    return { state: result?.state, available: Array.isArray(result?.available) && result.available.length > 0 };
  };

  return {
    online: () => (online ? online() : true),
    async check(request, { signal } = {}) {
      const verdict = await verdictOf(request, request.date, request.time);
      if (signal?.aborted || verdict.state === 'available') return { verdict: { state: verdict.state }, alternatives: [] };
      const alternatives = [];
      const base = minutes(request.time);
      for (const delta of ALTERNATIVE_OFFSETS) {
        if (alternatives.length >= MAX_ALTERNATIVES || signal?.aborted) break;
        const at = base + delta;
        if (at < 0 || at >= 24 * 60) continue;
        const time = pad(Math.floor(at / 60)) + ':' + pad(at % 60);
        if (!availability.allowedAlternative(request.date, time, today(), now())) continue;
        const candidate = await verdictOf(request, request.date, time);
        if (candidate.state === 'available' && candidate.available) alternatives.push({ date: request.date, time });
      }
      return { verdict: { state: verdict.state }, alternatives };
    },
    async confirm(request, { signal } = {}) {
      const result = await confirmReservation(request, { signal });
      if (result?.ok) return { ok: true, reservation: result.reservation };
      // The server refused (capacity taken meanwhile): recompute verified alternatives.
      const { verdict, alternatives } = await this.check(request, { signal });
      return { ok: false, verdict: verdict.state === 'available' ? { state: 'fully_booked' } : verdict, alternatives };
    },
  };
}
