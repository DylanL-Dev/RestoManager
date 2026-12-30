// LF366 Hôtel — réservations au PIN. Traduit le contrat du poste (desk_booking_v1) vers la passerelle
// Réception existante : instants de Paris, consignes et états sont ceux de server-gateway.mjs. Aucun calcul de place ici ; horaires et droits viennent du serveur.
import { createReceptionServerGateway, RECEPTION_RPC } from '../reception/server-gateway.mjs';
import { createPendingOperations } from './hotel-reception-pending.mjs';
import '../../reservation-engine.js';
import '../../booking-availability.js';
import '../../reservation-edit.js';

const LOCK_WAIT = 20000; // une écriture dure au plus trois requêtes de 6,5 s
const RIGHTS = ['create', 'edit', 'cancel'];
const failure = (code, details, message = 'Réservation non confirmée.') => Object.assign(new Error(message), { code, details });
// Refus métier → erreurs du contrat reception_manage_booking_v1, déjà expliquées par desk-booking.mjs.
const REFUSALS = {
  stale: ['RM001', 'STALE_VERSION'], not_found: ['P0002', ''], status: ['22023', 'STATUS'], room_conflict: ['23P01', 'ROOM_CONFLICT'],
  out_of_service: ['22023', 'OUTSIDE_SERVICE'], fully_booked: ['23P01', 'NO_COMPATIBLE_TABLE'], invalid: ['22023', 'INVALID_INPUT'],
};

function validContext(ctx) {
  const shift = value => value && typeof value.enabled === 'boolean';
  return ctx?.version === 1 && ctx.scope === 'hotel_reception' && ctx.booking === true && ctx.placement === false && ctx.tables === false &&
    /^[a-f0-9]{64}$/.test(ctx.scope_tag) &&
    Array.isArray(ctx.rights) && ctx.rights.length > 0 && ctx.rights.every(right => RIGHTS.includes(right)) &&
    Number.isInteger(ctx.hours?.duration) && shift(ctx.hours.shifts?.lunch) && shift(ctx.hours.shifts?.dinner);
}

/**
 * Rend null si le serveur n'autorise pas ce salarié à réserver sur ce poste, ou si le navigateur ne sait
 * pas garder la trace d'une opération ni faire attendre ses autres onglets : l'écran reste une consultation.
 *
 * Une écriture part au plus une fois par clé, délivrée par le serveur. Sans réponse, sa clé reste au journal
 * et le serveur est interrogé (`settle`) avant toute nouvelle écriture : enregistrée, ou refermée et donc
 * jamais enregistrée. Un verrou du navigateur, commun aux onglets et rendu s'ils se ferment, couvre
 * vérification et écriture : un onglet ne vérifie jamais une opération encore en vol dans un autre.
 * `encode` : encodeBookingDetails. `onSettled(issue)` : issue d'une opération retrouvée au journal.
 */
export async function openHotelBooking(station, { encode, storage, locks = globalThis.navigator?.locks, onSettled } = {}) {
  if (typeof station.booking !== 'function' || typeof locks?.request !== 'function') return null;
  let pending;
  try { pending = createPendingOperations(storage ?? globalThis.localStorage); pending.all(); } catch { return null; }
  const opened = await station.booking('context');
  if (!opened.ok || !validContext(opened.data)) return null;
  const { rights, hours, scope_tag: scope } = opened.data, engine = globalThis.ReservationEngine;
  globalThis.RestoSharedHours = { duration: hours.duration, weeklySchedule: hours.weeklySchedule, shifts: hours.shifts };

  const signatures = new Map(); // clé sans réponse → demande de cette page
  const outcomes = new Map(); // demande de cette page → clé enregistrée, à rendre une seule fois

  function unwrap(reply) {
    if (reply.ok) return reply.data;
    if (reply.status === 403 || reply.status === 404) throw failure('42501', 'FORBIDDEN');
    if (reply.status === 400) throw failure('22023', 'INVALID_INPUT');
    throw failure('UNAVAILABLE', ''); // réponse perdue ou service indisponible : issue inconnue
  }
  const read = async (action, input) => unwrap(await station.booking(action, input));
  // Journal illisible ou instable : aucune écriture ne part.
  const journal = () => { try { return pending.all(); } catch { throw failure('UNAVAILABLE', ''); } };
  // Les demandes de cette page y restent même si un autre onglet a déjà vérifié leur clé.
  const uncertain = () => [...new Set([...journal().filter(entry => entry.scope === scope && !entry.unknown).map(entry => entry.key), ...signatures.keys()])];

  const unproven = () => journal().filter(entry => entry.scope === scope && entry.unknown).map(entry => entry.key);
  // Preuve disparue : la clé n'écrira plus, mais rien ne dit si elle a écrit. Sans trace durable, rien ne change.
  const hold = operation => { try { pending.hold(operation, scope); } catch { throw failure('UNAVAILABLE', ''); } };

  /** Un seul onglet à la fois. Attente bornée : au-delà, rien n'a été envoyé. */
  async function alone(work) {
    let granted = false;
    try {
      return await locks.request('lf366-hotel-booking:' + scope, { signal: AbortSignal.timeout(LOCK_WAIT) }, () => { granted = true; return work(); });
    } catch (error) { throw granted ? error : failure('UNAVAILABLE', ''); }
  }
  async function outcome(operation) {
    const found = unwrap(await station.booking('settle', {}, operation));
    if (found?.ok !== true || !['recorded', 'void', 'unknown'].includes(found.state)) throw failure('UNAVAILABLE', '');
    return found;
  }
  /** Vérifie chaque opération sans réponse de ce salarié. Lève une erreur si le serveur ne répond pas. */
  async function settle() {
    for (const operation of uncertain()) {
      const found = await outcome(operation);
      const known = signatures.get(operation);
      if (found.state === 'unknown') hold(operation); else pending.remove(operation);
      signatures.delete(operation);
      if (known !== undefined && found.state === 'recorded') outcomes.set(known, operation);
      onSettled?.({ state: found.state, operation: found.operation ?? null, reservation: found.reservation ?? null });
    }
  }

  const write = (action, input) => alone(async () => {
    const signature = JSON.stringify([action, input]);
    await settle();
    if (unproven().length) throw failure('UNAVAILABLE', ''); // aucune écriture avant l'acquittement
    if (outcomes.has(signature)) {
      const operation = outcomes.get(signature), found = await outcome(operation); // état relu : la réservation a pu être annulée depuis
      if (found.state !== 'recorded') { hold(operation); outcomes.delete(signature); throw failure('UNAVAILABLE', ''); }
      outcomes.delete(signature);
      if (action !== 'create' || found.reservation && !['cancelled', 'no_show'].includes(found.reservation.status)) return found;
    }
    const { key: operation } = await read('ticket', {}) ?? {};
    // Sans ticket ou sans trace locale possible, rien n'est envoyé.
    try { pending.add(operation, scope); } catch { throw failure('ERROR', ''); }
    signatures.set(operation, signature);
    try {
      const data = unwrap(await station.booking(action, input, operation));
      signatures.delete(operation); pending.remove(operation);
      return data;
    } catch (error) {
      if (error.code !== 'UNAVAILABLE') { signatures.delete(operation); pending.remove(operation); } // refus certain : rien n'a été écrit
      throw error;
    }
  });
  async function manage({ p_id: id, p_version: version, p_action: action, ...values }) {
    if (!['edit', 'cancel'].includes(action)) throw failure('22023', 'INVALID_INPUT');
    const data = await write(action, action === 'cancel' ? { id, version } : {
      id, version, name: values.p_name, room: values.p_room, guests: values.p_guests,
      ...(values.p_start ? { start: values.p_start } : {}), ...(values.p_details === undefined ? {} : { notes: values.p_details }),
    });
    if (data?.ok === true) return true;
    throw failure(...(REFUSALS[data?.state] ?? ['ERROR', '']));
  }
  const calls = {
    [RECEPTION_RPC.reservations]: () => read('reservations', {}),
    [RECEPTION_RPC.availability]: args => read('availability', { guests: args.p_guests, room: args.p_room, starts: args.p_starts }),
    [RECEPTION_RPC.confirm]: args => write('create', { name: args.p_name, room: args.p_room, guests: args.p_guests, start: args.p_start, notes: args.p_notes }),
    [RECEPTION_RPC.manage]: manage,
  };
  const gateway = createReceptionServerGateway({
    async rpc(name, args) {
      if (!calls[name]) throw failure('42501', 'FORBIDDEN');
      return { data: await calls[name](args), error: null };
    },
    key: () => globalThis.crypto.randomUUID(), parisInstant: engine.parisInstant, duration: () => hours.duration,
    encodeNotes: request => encode({ notes: request.notes, allergies: request.allergies }),
  });
  return {
    can: right => rights.includes(right), engine, availability: globalThis.RestoAvailability,
    /** Vrai si une opération sans réponse vient d'un autre profil : lui seul peut la vérifier. */
    elsewhere: () => journal().some(entry => entry.scope !== scope),
    /** Clés dont le serveur n'a plus la preuve : toute écriture de ce profil est bloquée. */
    unproven,
    /** Contrôle fait avec le restaurant : libère seulement ces clés, et seulement celles de ce profil. */
    acknowledge(keys) { for (const operation of unproven()) if (keys.includes(operation)) pending.remove(operation); },
    /** Vérifie maintenant, jamais en même temps qu'une écriture. Faux si une issue reste inconnue. */
    async verify() {
      try { if (!uncertain().length) return true; await alone(settle); return true; } catch (error) { if (error.code === '42501') throw error; return false; }
    },
    // Prévenir et accuser lecture ne font pas partie de ce contrat : rien n'est envoyé ni annoncé.
    gateway: { ...gateway, canNotify: false, markRead: async () => 0 },
  };
}

/** Vrai si une opération sans réponse attend encore sa vérification sur ce navigateur. Illisible : prudence. */
export function hasPendingOperations(storage) {
  try { return createPendingOperations(storage ?? globalThis.localStorage).all().length > 0; } catch { return false; }
}
