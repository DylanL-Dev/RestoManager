// LF391 — nouvelle réservation de la Réception : demande, contrats disponibles et confirmation. Sans DOM.
//
//   Hôtel      contrat v1 en service (server-gateway.mjs) : chambre obligatoire, nom facultatif.
//   Extérieur  contrat v2 (#445) : nom obligatoire, aucune chambre. Proposé SEULEMENT si le serveur répond à
//              reception_reservations_v3. Sans cette preuve, le choix n'existe pas à l'écran.
// Aucune table, aucune capacité et aucun verdict ne sont calculés ici. La confirmation revérifie tout.
import { isForbidden, MAX_RECEPTION_GUESTS, receptionBookingRequest } from '../reception/booking-flow.mjs';

export { isForbidden, MAX_RECEPTION_GUESTS };
export const TYPES = Object.freeze({ hotel: 'Client de l’hôtel', exterieur: 'Client extérieur' });
export const TYPED_RPC = Object.freeze({ availability: 'reception_availability_v2', confirm: 'reception_confirm_booking_v2', reservations: 'reception_reservations_v3', command: 'reception_exterior_command_v1' });

const ANONYMOUS = new Set(['client extérieur', 'client exterieur', 'sans nom', 'anonyme']); // mêmes refus que le serveur
const STATES = new Set(['available', 'fully_booked', 'room_conflict', 'out_of_service', 'invalid', 'error']);
const MAX_SLOTS = 8;

/** Demande validée. Les règles de forme sont celles du flux existant ; seul l'identifiant du client change. */
export function deskRequest(draft) {
  if (draft.type !== 'exterieur') {
    const parsed = receptionBookingRequest(draft);
    return parsed.ok ? { ok: true, request: { ...parsed.request, type: 'hotel' } } : parsed;
  }
  const parsed = receptionBookingRequest({ ...draft, room: '0' }), errors = { ...(parsed.errors ?? {}) }, name = String(draft.name ?? '').trim();
  if (!name || ANONYMOUS.has(name.toLowerCase())) errors.name = 'Indiquez le nom du client.';
  if (Object.keys(errors).length) return { ok: false, errors };
  const { room: _none, ...request } = parsed.request;
  return { ok: true, request: { ...request, type: 'exterieur' } };
}

/** Ce qui manque avant de pouvoir interroger le serveur sur les créneaux. */
export function missingForSlots(draft) {
  const guests = Number(draft.guests);
  if (!Number.isInteger(guests) || guests < 1 || guests > MAX_RECEPTION_GUESTS) return 'guests';
  return draft.type !== 'exterieur' && !String(draft.room ?? '').trim() ? 'room' : null;
}

const failure = error => (error instanceof Error ? error : Object.assign(new Error(error?.message || 'Erreur serveur'), error ?? {}));

/**
 * Contrat v2, additif. `active` : null inconnu, true prouvé par une lecture conforme, false absent.
 * `rpc`, `parisInstant`, `duration` et `encodeNotes` : exactement ceux donnés à createReceptionServerGateway().
 */
export function createTypedGateway({ rpc, parisInstant, duration = () => 90, encodeNotes = request => request.notes }) {
  let active = null, recovery = null, preparedKey = null, sequence = 0;
  const conflict = () => Object.assign(new Error('Vérifiez la commande extérieure.'), { code: 'COMMAND_STATE_CHANGED' });
  async function call(name, args) { const { data, error } = await rpc(name, args); if (error) throw failure(error); return data; }
  const instant = (date, time) => { const at = parisInstant(date, time); if (!Number.isFinite(at)) throw Object.assign(new Error('Date ou heure invalide.'), { code: 'INVALID_INPUT' }); return new Date(at).toISOString(); };
  const minutes = () => { const n = Number(duration()); return Number.isInteger(n) && n >= 15 && n <= 360 ? n : 90; };
  const required = () => { if (active !== true) throw Object.assign(new Error('Contrat Extérieur inactif.'), { code: 'TYPED_CONTRACT_MISSING' }); };
  const uuid = x => typeof x === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
  async function command(action, key = null) {
    const current = ++sequence;
    let data;
    try {
      data = await call(TYPED_RPC.command, { p_action: action, p_key: key });
      if (!(data?.phase === 'idle' || data?.phase === 'pending' && uuid(data.key)
         || data?.phase === 'confirmed' && uuid(data.key) && uuid(data.reservationId))) throw conflict();
    } catch (error) {
      if (current === sequence) recovery = null;
      throw error;
    }
    if (current === sequence) recovery = data;
    return data;
  }
  return {
    get active() { return active; },
    get recovery() { return recovery; },
    get canConfirm() { return active === true && (recovery?.phase === 'idle' || Boolean(preparedKey) && recovery?.key === preparedKey); },
    async reservations({ from = null, days = 62 } = {}) {
      if (active === false) return null;
      try {
        const data = await call(TYPED_RPC.reservations, { p_from: from, p_days: days });
        if (!Array.isArray(data)) throw new Error('Données de réservation invalides.');
        await command('status');
        active = true; return data;
      } catch (error) {
        recovery = null;
        if (['PGRST202', '42883'].includes(error.code)) { active = false; return null; }
        throw error;
      }
    },
    async resolve(action) {
      required();
      if (!['abandon','ack'].includes(action) || !recovery?.key) throw conflict();
      await command(action, recovery.key);
      preparedKey = null;
    },
    async evaluateSlots(request, slots) {
      required();
      const list = slots.slice(0, MAX_SLOTS);
      const data = await call(TYPED_RPC.availability, { p_type: 'exterieur', p_guests: request.guests, p_room: null, p_starts: list.map(s => instant(s.date, s.time)), p_duration_minutes: minutes() });
      return list.map((s, i) => ({ date: s.date, time: s.time, state: STATES.has(data?.[i]?.state) ? data[i].state : 'error' }));
    },
    async confirm(request) {
      required();
      const payload = { p_type: 'exterieur', p_name: request.name, p_room: null, p_guests: request.guests,
        p_start: instant(request.date, request.time), p_duration_minutes: minutes(), p_notes: encodeNotes(request) };
      let state = await command('status');
      if (preparedKey === null && state.phase === 'idle') {
        state = await command('begin');
        if (state.acquired === true && state.phase === 'pending') preparedKey = state.key;
      }
      if (preparedKey === null || state.key !== preparedKey) {
        preparedKey = null;
        throw conflict();
      }
      const data = await call(TYPED_RPC.confirm, { ...payload, p_key: preparedKey });
      if (data?.ok === true) {
        if (!uuid(data.reservation?.id) || data.reservation.type !== 'exterieur') throw conflict();
        ++sequence;
        recovery = { phase:'confirmed', key:preparedKey, reservationId:data.reservation.id };
        preparedKey = null;
        return { ok:true, reservation:data.reservation };
      }
      if (data?.ok !== false || !STATES.has(data.state) || data.state === 'error') throw conflict();
      await command('abandon', preparedKey);
      preparedKey = null;
      return { ok:false, state:data.state };
    },
  };
}

const REFUSALS = { fully_booked: 'Ce créneau vient d’être pris. Choisissez-en un autre.', room_conflict: 'Cette chambre a déjà une réservation sur ce créneau.', out_of_service: 'Le restaurant est fermé à cette heure.', invalid: 'Le service a refusé cette demande. Vérifiez la saisie.', error: 'Réservation non confirmée. Vérifiez le créneau, puis réessayez.' };
export const refusal = state => REFUSALS[state] ?? REFUSALS.error;

/** Message d'un refus de modification ou d'annulation (contrat reception_manage_booking_v1). */
export function manageFailure(error) {
  const detail = String(error?.details ?? '');
  if (error?.code === 'RM001') return 'La réservation a été modifiée sur un autre poste. Vérifiez-la, puis recommencez.';
  if (detail === 'ROOM_CONFLICT') return REFUSALS.room_conflict;
  if (detail === 'OUTSIDE_SERVICE') return REFUSALS.out_of_service;
  if (['NO_COMPATIBLE_TABLE', 'TABLE_CONFLICT'].includes(detail) || error?.code === '23P01') return 'Plus de place à cette heure pour ce groupe. Choisissez une autre heure.';
  if (detail === 'STATUS') return 'Cette réservation ne peut plus être modifiée : le client est arrivé ou le repas est terminé.';
  if (error?.code === 'P0002') return 'Cette réservation n’est plus gérée par la Réception.';
  return 'Action non confirmée. Vérifiez la réservation avant de recommencer.';
}

/**
 * Confirmation : une seule écriture en vol, clé conservée jusqu'au succès.
 *   idle → confirming → confirmed | refused | retry (réponse perdue : la saisie reste verrouillée) | denied
 */
export function createDeskConfirmation({ hotel, typed, online, onChange }) {
  let state = Object.freeze({ phase: 'idle' });
  const set = next => { state = Object.freeze(next); onChange?.(state); return state; };
  return {
    get state() { return state; },
    get locked() { return ['confirming', 'retry'].includes(state.phase); },
    async confirm(request) {
      if (state.phase === 'confirming' || !online()) return state;
      const wanted = state.phase === 'retry' ? state.request : request;
      set({ phase: 'confirming', request: wanted });
      try {
        const result = await (wanted.type === 'exterieur' ? typed : hotel).confirm(wanted);
        if (result.ok) return set({ phase: 'confirmed', request: wanted, reservation: result.reservation });
        return set({ phase: 'refused', request: wanted, state: result.state, message: refusal(result.state) });
      } catch (error) {
        if (isForbidden(error)) return set({ phase: 'denied', error });
        if (error?.code === 'COMMAND_STATE_CHANGED' || error?.details === 'COMMAND_STATE_CHANGED') return set({ phase: 'refused', request: wanted, message: 'Vérifiez la demande extérieure précédente avant de recommencer.' });
        if (['RECEPTION_SERVER_MISSING', 'TYPED_CONTRACT_MISSING', 'INVALID_INPUT', '22023'].includes(error?.code)) return set({ phase: 'refused', request: wanted, state: 'invalid', message: refusal('invalid') });
        return set({ phase: 'retry', request: wanted });
      }
    },
    reset() { if (state.phase !== 'confirming') set({ phase: 'idle' }); },
  };
}
