// RM-RECEPTION-370-SERVER — raccord des composants Réception aux RPC serveur dédiées
// (supabase/proposals/rm-reception-370/reception-gateway-v1.PROPOSAL.sql).
// `rpc(name, args)` est fourni par l'hôte (ex. `(n, a) => supabase.rpc(n, a)`) : aucune
// authentification nouvelle, la session du poste existant est utilisée telle quelle.
// Le serveur décide de tout : rôle Réception, établissement, capacité, horaires, seuils, clôtures.
// Ce module ne calcule rien : il transmet les instants et traduit les réponses.
import { createEngineReceptionAdapter } from './engine-adapter.mjs';

export const RECEPTION_RPC = Object.freeze({
  availability: 'reception_availability_v1',
  confirm: 'reception_confirm_booking_v1',
  reservations: 'reception_reservations_v1',
  notifications: 'reception_notifications_v1',
  markRead: 'reception_mark_notifications_read_v1',
  manage: 'reception_manage_booking_v1',
});

const STATES = new Set(['available', 'fully_booked', 'room_conflict', 'out_of_service', 'invalid', 'error']);
const MAX_SLOTS = 8;

function failure(error) {
  if (error?.code === 'PGRST202') {
    return Object.assign(new Error('Le service Réception n’est pas encore activé pour cet établissement.'), { code: 'RECEPTION_SERVER_MISSING', cause: error });
  }
  return error instanceof Error ? error : Object.assign(new Error(error?.message || 'Erreur serveur'), error ?? {});
}

function newKey() {
  return globalThis.crypto.randomUUID();
}

// `encodeNotes(request)` compose les consignes envoyées (ex. encodeBookingDetails : consignes + ligne
// « ALLERGIES À VÉRIFIER », contrat existant lu par la fiche Restaurant, Live Floor et Coup de feu).
const plainNotes = request => request.notes;

export function createReceptionServerGateway({ rpc, parisInstant, duration = () => 90, key = newKey, encodeNotes = plainNotes }) {
  if (typeof rpc !== 'function' || typeof parisInstant !== 'function') throw new TypeError('rpc and parisInstant are required');
  const keys = new Map();

  async function call(name, args, signal) {
    if (signal?.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
    let response = rpc(name, args);
    // Cancel speculative reads only. A confirmation in flight must settle under its original key.
    if (signal && name === RECEPTION_RPC.availability && typeof response?.abortSignal === 'function') {
      response = response.abortSignal(signal);
    }
    const { data, error } = await response;
    if (error) throw failure(error);
    return data;
  }
  const instant = (date, time) => {
    const value = parisInstant(date, time);
    if (!Number.isFinite(value)) throw Object.assign(new Error('Date ou heure invalide.'), { code: 'INVALID_INPUT' });
    return new Date(value).toISOString();
  };
  const minutes = () => {
    const value = Number(duration());
    return Number.isInteger(value) && value >= 15 && value <= 360 ? value : 90;
  };
  // Une saisie identique garde sa clé jusqu'au succès : un réessai après coupure ne crée pas de doublon.
  const signature = r => JSON.stringify([r.name, r.room, r.guests, r.date, r.time, r.notes, r.allergies ?? '']);

  return {
    canNotify: true,
    async evaluateSlots(request, slots, { signal } = {}) {
      const list = slots.slice(0, MAX_SLOTS);
      const data = await call(RECEPTION_RPC.availability, {
        p_guests: request.guests,
        p_room: request.room,
        p_starts: list.map(slot => instant(slot.date, slot.time)),
        p_duration_minutes: minutes(),
      }, signal);
      return list.map((slot, index) => ({ date: slot.date, time: slot.time, state: STATES.has(data?.[index]?.state) ? data[index].state : 'error' }));
    },
    async confirm(request, { signal } = {}) {
      const sig = signature(request);
      if (!keys.has(sig)) keys.set(sig, key());
      const data = await call(RECEPTION_RPC.confirm, {
        p_key: keys.get(sig),
        p_name: request.name,
        p_room: request.room,
        p_guests: request.guests,
        p_start: instant(request.date, request.time),
        p_duration_minutes: minutes(),
        p_notes: encodeNotes(request),
      }, signal);
      if (data?.ok) {
        keys.delete(sig);
        return { ok: true, reservation: data.reservation ?? null };
      }
      return { ok: false, state: STATES.has(data?.state) ? data.state : 'error' };
    },
    async reservations({ from = null, days = 62 } = {}) {
      const data = await call(RECEPTION_RPC.reservations, { p_from: from, p_days: days });
      if (!Array.isArray(data)) throw new Error('Données de réservation invalides.');
      return data;
    },
    async notifications() {
      const data = await call(RECEPTION_RPC.notifications, {});
      if (!Array.isArray(data)) throw new Error('Données de notification invalides.');
      return data;
    },
    async markRead(ids) {
      const list = [...new Set(ids)].filter(id => typeof id === 'string').slice(0, 100);
      if (!list.length) return 0;
      return Number(await call(RECEPTION_RPC.markRead, { p_ids: list })) || 0;
    },
    async manage(kind, reservation, request) {
      const { id, editVersion } = reservation;
      const args = { p_id: id, p_version: editVersion, p_action: kind };
      if (kind === 'edit') {
        Object.assign(args, {
          p_name: request.name, p_room: request.room, p_guests: request.guests,
          p_start: request.date === reservation.date && request.time === reservation.time
            ? null : instant(request.date, request.time),
        });
        if (request.details !== undefined) args.p_details = request.details;
      }
      if (await call(RECEPTION_RPC.manage, args) !== true) throw new Error('Action non confirmée.');
    },
  };
}

// Adaptateur prêt pour createReceptionBookingFlow : écarts d'alternatives du moteur existant
// (booking-availability.js), verdicts et confirmation issus du serveur.
export function createReceptionServerAdapter({ gateway, availability, today, now, online }) {
  return createEngineReceptionAdapter({
    availability,
    today,
    now,
    online,
    evaluateSlots: (request, slots, options) => gateway.evaluateSlots(request, slots, options),
    confirmReservation: (request, options) => gateway.confirm(request, options),
  });
}
