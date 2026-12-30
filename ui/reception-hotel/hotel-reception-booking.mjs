// LF366 Hôtel — réservations au PIN. Traduit le contrat du poste (desk_booking_v1) vers la passerelle
// Réception existante : clés de rejeu à la création, instants de Paris, consignes et états sont ceux
// de server-gateway.mjs. Aucun calcul de place ici ; horaires et droits viennent du serveur.
import { createReceptionServerGateway, RECEPTION_RPC } from '../reception/server-gateway.mjs';
import '../../reservation-engine.js';
import '../../booking-availability.js';
import '../../reservation-edit.js';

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
    Array.isArray(ctx.rights) && ctx.rights.length > 0 && ctx.rights.every(right => RIGHTS.includes(right)) &&
    Number.isInteger(ctx.hours?.duration) && shift(ctx.hours.shifts?.lunch) && shift(ctx.hours.shifts?.dinner);
}

/** `encode` : encodeBookingDetails (reservation-details.js). Rend null si le serveur n'autorise pas ce salarié à réserver sur ce poste. */
export async function openHotelBooking(station, { encode, key = () => globalThis.crypto.randomUUID() } = {}) {
  if (typeof station.booking !== 'function') return null;
  const opened = await station.booking('context');
  if (!opened.ok || !validContext(opened.data)) return null;
  const { rights, hours } = opened.data, engine = globalThis.ReservationEngine;
  globalThis.RestoSharedHours = { duration: hours.duration, weeklySchedule: hours.weeklySchedule, shifts: hours.shifts };

  async function run(action, input, operationKey) {
    const reply = await station.booking(action, input, operationKey);
    if (reply.ok) return reply.data;
    if (reply.status === 403 || reply.status === 404) throw failure('42501', 'FORBIDDEN');
    if (reply.status === 400) throw failure('22023', 'INVALID_INPUT');
    throw failure('UNAVAILABLE', ''); // réponse perdue ou service indisponible : issue inconnue
  }
  // Même demande de modification ou d'annulation, même clé, jusqu'à une réponse du serveur.
  const pending = new Map();
  async function manage({ p_id: id, p_version: version, p_action: action, ...values }) {
    if (!['edit', 'cancel'].includes(action)) throw failure('22023', 'INVALID_INPUT');
    const input = action === 'cancel' ? { id, version } : {
      id, version, name: values.p_name, room: values.p_room, guests: values.p_guests,
      ...(values.p_start ? { start: values.p_start } : {}), ...(values.p_details === undefined ? {} : { notes: values.p_details }),
    };
    const signature = JSON.stringify([action, input]);
    if (!pending.has(signature)) pending.set(signature, key());
    const data = await run(action, input, pending.get(signature));
    pending.delete(signature);
    if (data?.ok === true) return true;
    throw failure(...(REFUSALS[data?.state] ?? ['ERROR', '']));
  }
  const calls = {
    [RECEPTION_RPC.reservations]: () => run('reservations', {}),
    [RECEPTION_RPC.availability]: args => run('availability', { guests: args.p_guests, room: args.p_room, starts: args.p_starts }),
    [RECEPTION_RPC.confirm]: args => run('create', { name: args.p_name, room: args.p_room, guests: args.p_guests, start: args.p_start, notes: args.p_notes }, args.p_key),
    [RECEPTION_RPC.manage]: manage,
  };
  const gateway = createReceptionServerGateway({
    async rpc(name, args) {
      if (!calls[name]) throw failure('42501', 'FORBIDDEN');
      return { data: await calls[name](args), error: null };
    },
    key, parisInstant: engine.parisInstant, duration: () => hours.duration,
    encodeNotes: request => encode({ notes: request.notes, allergies: request.allergies }),
  });
  return {
    can: right => rights.includes(right), engine, availability: globalThis.RestoAvailability,
    // Prévenir et accuser lecture ne font pas partie de ce contrat : rien n'est envoyé ni annoncé.
    gateway: { ...gateway, canNotify: false, markRead: async () => 0 },
  };
}
