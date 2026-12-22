// Reception booking flow (#360): take a hotel-guest reservation through the existing engine.
// The controller is DOM-free. It never chooses tables or computes capacity: the injected
// adapter forwards the request to the trusted server path (existing engine + Reception RPC),
// which returns a verdict, already verified alternatives, and re-checks capacity on confirm.
import { receptionAvailabilityView } from './availability-panel.mjs';

export const MAX_RECEPTION_GUESTS = 50;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function realDate(date) {
  if (!DAY.test(date)) return false;
  const value = new Date(date + 'T12:00:00Z');
  return Number.isFinite(value.getTime()) && value.toISOString().slice(0, 10) === date;
}

export function receptionBookingRequest(input = {}) {
  const errors = {};
  const name = String(input.name ?? '').trim().slice(0, 160);
  const room = String(input.room ?? '').trim().slice(0, 40);
  const notes = String(input.notes ?? '').trim().slice(0, 500);
  // Allergies : champ distinct des consignes, jamais fusionné avec la note libre côté formulaire.
  const allergies = String(input.allergies ?? '').trim().replace(/\s*\n\s*/g, ', ').slice(0, 200);
  const guests = Number(input.guests);
  const date = String(input.date ?? '');
  const time = String(input.time ?? '');
  if (!room) errors.room = 'Indiquez le numéro de chambre.';
  else if (!/^[\p{L}\p{N} .\-/]+$/u.test(room)) errors.room = 'Numéro de chambre invalide.';
  if (!Number.isInteger(guests) || guests < 1) errors.guests = 'Indiquez au moins 1 couvert.';
  else if (guests > MAX_RECEPTION_GUESTS) errors.guests = 'Au-delà de ' + MAX_RECEPTION_GUESTS + ' couverts, organisez le groupe avec le restaurant.';
  // Le serveur conserve 500 caractères de consignes : l'allergie ne doit jamais être tronquée.
  if (allergies && notes.length + allergies.length > 440) errors.notes = 'Consignes trop longues : raccourcissez-les pour conserver l’allergie.';
  if (!realDate(date)) errors.date = 'Choisissez un jour.';
  if (!TIME.test(time)) errors.time = 'Choisissez un créneau.';
  if (Object.keys(errors).length) return { ok: false, errors };
  // Only guest data leaves the form: no table, rank or merge field can be sent from Reception.
  return { ok: true, request: { name, room, guests, date, time, notes, ...(allergies ? { allergies } : {}) } };
}

export function isForbidden(error) {
  return ['FORBIDDEN', '42501', 'PGRST301', 'PGRST303'].includes(error?.code) || error?.details === 'FORBIDDEN';
}

const DENIED = 'Action refusée par le serveur : droits Réception insuffisants pour cet établissement.';

/**
 * adapter.check(request, { signal })   -> { verdict, alternatives }
 * adapter.confirm(request, { signal }) -> { ok: true, reservation } | { ok: false, verdict, alternatives }
 * adapter.online()                     -> boolean
 */
export function createReceptionBookingFlow({ adapter, onChange }) {
  let input = {};
  let state = { phase: 'idle' };
  let revision = 0;
  let controller = null;

  const emit = next => { state = Object.freeze({ ...next, input: { ...input } }); onChange?.(state); return state; };
  const begin = () => { controller?.abort(); controller = new AbortController(); return { version: ++revision, signal: controller.signal }; };
  const stale = version => version !== revision;
  const online = () => adapter.online?.() !== false;

  function failed(error, view) {
    if (isForbidden(error)) return emit({ phase: 'denied', message: DENIED });
    return emit({ phase: 'error', view: view ?? receptionAvailabilityView({ state: online() ? 'error' : 'offline' }) });
  }

  async function check() {
    const parsed = receptionBookingRequest(input);
    const { version, signal } = begin();
    if (!parsed.ok) return emit({ phase: 'invalid', errors: parsed.errors, view: receptionAvailabilityView({ state: 'invalid' }) });
    if (!online()) return emit({ phase: 'offline', view: receptionAvailabilityView({ state: 'offline' }) });
    emit({ phase: 'checking', view: receptionAvailabilityView({ state: 'checking' }) });
    try {
      const result = await adapter.check(parsed.request, { signal });
      if (stale(version)) return state;
      const view = receptionAvailabilityView(result?.verdict, result?.alternatives);
      return emit({ phase: view.state === 'available' ? 'ready' : 'unavailable', view, request: parsed.request });
    } catch (error) {
      if (stale(version)) return state;
      return failed(error);
    }
  }

  return {
    get state() { return state; },
    update(values) {
      if (['confirming', 'retry'].includes(state.phase)) return Promise.resolve(state);
      input = { ...input, ...values };
      return check();
    },
    // Consignes et allergies n'influent pas sur la disponibilité : mises à jour sans revérification,
    // uniquement sur un créneau déjà vérifié (jamais pendant une confirmation ou un réessai).
    amend(values) {
      if (state.phase !== 'ready' || !state.request) return state;
      const parsed = receptionBookingRequest({ ...input, notes: values.notes, allergies: values.allergies });
      if (!parsed.ok) return emit({ phase: 'invalid', errors: parsed.errors, view: state.view });
      input = { ...input, notes: values.notes, allergies: values.allergies };
      return emit({ ...state, request: parsed.request });
    },
    // Choosing an alternative keeps every other field and re-checks; it never confirms.
    choose(slot) {
      if (state.phase !== 'unavailable' && state.phase !== 'error') return Promise.resolve(state);
      if (!state.view?.alternatives?.some(a => a.date === slot?.date && a.time === slot?.time)) return Promise.resolve(state);
      return this.update({ date: slot.date, time: slot.time });
    },
    async confirm() {
      if (!['ready', 'retry'].includes(state.phase) || !state.request) return state;
      if (!online()) return state.phase === 'retry' ? state : emit({ phase: 'offline', view: receptionAvailabilityView({ state: 'offline' }) });
      const request = state.request;
      const { version, signal } = begin();
      emit({ phase: 'confirming', view: receptionAvailabilityView({ state: 'checking' }), request });
      try {
        const result = await adapter.confirm(request, { signal });
        if (stale(version)) return state;
        if (result?.ok) return emit({ phase: 'confirmed', reservation: result.reservation, request });
        // Slot taken from another device between check and confirm: offer verified alternatives.
        const view = receptionAvailabilityView(result?.verdict ?? { state: 'fully_booked' }, result?.alternatives);
        return emit({ phase: view.state === 'available' ? 'error' : 'unavailable', view, request });
      } catch (error) {
        if (stale(version)) return state;
        if (!isForbidden(error) && error?.code !== 'RECEPTION_SERVER_MISSING') {
          return emit({ phase: 'retry', view: receptionAvailabilityView({ state: 'error' }), request });
        }
        return failed(error);
      }
    },
    reset() {
      begin();
      input = {};
      return emit({ phase: 'idle' });
    },
  };
}
