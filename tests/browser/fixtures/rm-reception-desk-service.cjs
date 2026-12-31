'use strict';
// LF391 — passerelle Réception fictive, partagée par plusieurs postes. Mêmes entrées, réponses et refus que
// reception-gateway-v1 (#370), la proposition v2 (#445), les mentions privées (#360) et la capacité (#384). Données inventées.
const DAY = '2032-11-08', CLOCK = Date.parse(DAY + 'T17:10:00Z'); // lundi, 18:10 à Paris
const paris = stamp => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(stamp).map(x => [x.type, x.value])); return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` }; };
const stamp = (date, time) => Date.parse(`${date}T${time}:00+01:00`), uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const no = (code, message = '', details = '') => ({ data: null, error: { code, message, details } });
const ACTIVE = ['reserved', 'confirmed', 'late', 'arrived', 'seated'], EDIT = ['reserved', 'confirmed', 'late'];
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

function receptionService({ typed = false, seats = true, moods = true } = {}) {
  let n = 100;
  const V = { typed, seats, moods, rows: [], events: [], mentions: new Map(), receipts: new Map(), calls: [], full: new Set(), pages: new Set(), denied: false, down: false, lose: null, gate: null, closed: false };
  const row = (type, client, room, date, time, guests, status = 'reserved', details = '') => { const r = { id: uuid(++n), type, client, hotelRoom: room, date, time, guests, status, editVersion: uuid(5000 + n), details: [details, `[RESTOMANAGER:${type === 'hotel' ? 'HOTEL' : 'EXTERIEUR'}]`].filter(Boolean).join('\n'), changed: false }; V.rows.push(r); return r; };
  const event = (kind, r, at = CLOCK, extra = {}) => V.events.push({ id: uuid(++n), kind, createdAt: new Date(at).toISOString(), readAt: null, reservationId: r.id, reservation: { client: r.client, hotelRoom: r.hotelRoom, guests: r.guests, date: r.date, time: r.time, ...extra } });
  row('hotel', 'Camille Exemple', '214', DAY, '12:30', 2, 'released');
  row('hotel', 'Noé Exemple', '118', DAY, '19:00', 2, 'arrived');
  V.next = row('hotel', 'Alix Exemple', '305', DAY, '19:30', 4, 'reserved', 'Table calme si possible\nALLERGIES À VÉRIFIER : Arachide');
  V.moved = row('hotel', 'Chambre 402', '402', DAY, '20:00', 2, 'confirmed'); V.moved.changed = true;
  row('hotel', 'Lou Exemple', '221', DAY, '20:30', 3, 'cancelled'); V.tomorrow = row('hotel', 'Sacha Exemple', '109', '2032-11-09', '12:15', 6);
  event('created', V.next, CLOCK - 3 * 3600_000); event('time_changed', V.moved, CLOCK - 1800_000, { previousTime: '19:45' }); event('created', V.tomorrow, CLOCK - 2 * 86400_000); V.events.at(-1).readAt = new Date(CLOCK - 86400_000).toISOString();
  V.full.add(DAY + ' 20:00'); V.full.add(DAY + ' 20:15');
  const overlaps = (r, at) => Math.abs(stamp(r.date, r.time) - at) < 90 * 60_000, bump = r => { r.editVersion = uuid(5000 + ++n); };
  const verdict = (type, room, start, except = null) => {
    const at = Date.parse(start), p = paris(at);
    if (V.closed) return 'out_of_service';
    if (type === 'hotel' && !room) return 'invalid'; // ROOM_REQUIRED : le contrat Hôtel ne répond pas sans chambre
    if (V.full.has(`${p.date} ${p.time}`)) return 'fully_booked';
    return room && V.rows.some(r => r.id !== except && ACTIVE.includes(r.status) && r.hotelRoom === room && overlaps(r, at)) ? 'room_conflict' : 'available';
  };
  const project = ({ changed, ...r }) => ({ ...r, timeChangedByRestaurant: changed });
  function book(a, type) {
    const key = a.p_key, room = type === 'hotel' ? a.p_room.trim() : null, digest = JSON.stringify([type, a.p_name, room, a.p_guests, a.p_start, a.p_notes]), old = V.receipts.get(key);
    if (old) return old.digest === digest || type === 'hotel' ? { ok: true, reservation: { id: old.id, type } } : no('PT409', 'Demande changée', 'COMMAND_CHANGED');
    if (type === 'exterieur' && key !== V.outstanding) return no('PT409', 'Demande changée', 'COMMAND_STATE_CHANGED');
    if (type === 'hotel' && !room) return no('22023', 'Chambre requise', 'ROOM_REQUIRED'); if (type === 'exterieur' && !String(a.p_name ?? '').trim()) return no('22023', 'Nom requis', 'NAME_REQUIRED');
    const state = verdict(type, room, a.p_start); if (state !== 'available') return { ok: false, state };
    const p = paris(Date.parse(a.p_start)), r = row(type, a.p_name || 'Chambre ' + room, room, p.date, p.time, a.p_guests, 'reserved', a.p_notes); V.receipts.set(key, { digest, id: r.id }); if (type === 'hotel') event('created', r);
    return { ok: true, reservation: { id: r.id, type, date: p.date, time: p.time, status: r.status } };
  }
  const RPC = {
    service_sync_state_v1: () => ({ revision: '1', server_time: new Date(CLOCK).toISOString(), capabilities: { reservation_edits: 4, booking_recovery: 1, snapshot: 1 } }),
    reception_reservations_v1: () => V.rows.filter(r => r.type === 'hotel').map(project),
    reception_notifications_v1: () => structuredClone(V.events),
    reception_mark_notifications_read_v1: a => { let c = 0; for (const e of V.events) if (a.p_ids.includes(e.id) && !e.readAt) { e.readAt = new Date(CLOCK).toISOString(); c++; } return c; },
    reception_availability_v1: a => a.p_starts.map(start => ({ start, state: verdict('hotel', String(a.p_room ?? '').trim(), start) })),
    reception_confirm_booking_v1: a => book(a, 'hotel'),
    reception_manage_booking_v1(a) {
      const r = V.rows.find(x => x.id === a.p_id && x.type === 'hotel'); if (!r) return no('P0002', 'Réservation introuvable.'); if (r.editVersion !== a.p_version) return no('RM001', 'La réservation a changé.', 'STALE_VERSION');
      if (a.p_action === 'notify') { V.alerts = (V.alerts ?? 0) + 1; return true; }
      if (!EDIT.includes(r.status)) return no('22023', 'La réservation ne peut plus être modifiée.', 'STATUS');
      if (a.p_action === 'cancel') { r.status = 'cancelled'; bump(r); event('cancelled', r); return true; }
      if (a.p_start) { const state = verdict('hotel', a.p_room, a.p_start, r.id); if (state !== 'available') return no('23P01', 'Refus', { room_conflict: 'ROOM_CONFLICT', out_of_service: 'OUTSIDE_SERVICE' }[state] ?? 'NO_COMPATIBLE_TABLE'); const p = paris(Date.parse(a.p_start)); Object.assign(r, { date: p.date, time: p.time, changed: false }); }
      Object.assign(r, { client: a.p_name || 'Chambre ' + a.p_room, hotelRoom: a.p_room, guests: a.p_guests, ...(a.p_details === undefined || a.p_details === null ? {} : { details: a.p_details }) }); bump(r); return true;
    },
    guest_mentions_read_v1(a) {
      if (!V.moods) return no('PGRST202');
      if (!Array.isArray(a.p_ids) || a.p_ids.length > 200) return no('22023', '', 'INVALID_INPUT');
      return V.rows.filter(r => a.p_ids.includes(r.id) && stamp(r.date, r.time) + 90 * 60_000 >= (V.now?.() ?? CLOCK) - 24 * 3600_000 && (String(r.hotelRoom ?? '').trim() || String(r.details ?? '').includes('[RESTOMANAGER:HOTEL]'))).sort((a, b) => a.id.localeCompare(b.id)).map(r => ({ id: r.id, ...(V.mentions.get(r.id) ?? { revision: 0, mentions: null }) }));
    },
    guest_mentions_write_v1: a => { if (!V.moods) return no('PGRST202'); const old = V.mentions.get(a.p_id)?.revision ?? 0; if (old !== a.p_revision) return no('RM001'); V.mentions.set(a.p_id, { revision: old + 1, mentions: a.p_mentions }); return { id: a.p_id, revision: old + 1, mentions: a.p_mentions }; },
    rm384_reception_slot_capacity_v1: a => (V.seats ? a.p_starts.map((start, i) => ({ start, status: V.unknownSeats ? 'unknown' : 'known', openSeats: 56, freeSeats: V.full.has(Object.values(paris(Date.parse(start))).join(' ')) ? 0 : Math.max(6, 48 - i * 5), observedAt: new Date(V.now?.() ?? CLOCK).toISOString() })) : no('PGRST202')),
    reception_exterior_command_v1(a) {
      if (!V.typed) return no('PGRST202');
      if (!V.outstanding && a.p_action === 'begin') { V.outstanding = uuid(9000 + ++n); return { phase:'pending', key:V.outstanding, acquired:true }; }
      if (!V.outstanding) return { phase:'idle' };
      const receipt = V.receipts.get(V.outstanding);
      if (['ack','abandon'].includes(a.p_action)) {
        if (a.p_key !== V.outstanding || Boolean(receipt) !== (a.p_action === 'ack')) return no('PT409','Demande changée','COMMAND_STATE_CHANGED');
        V.outstanding = null; return { phase:'idle' };
      }
      return receipt ? { phase:'confirmed', key:V.outstanding, reservationId:receipt.id } : { phase:'pending', key:V.outstanding };
    },
    reception_reservations_v3: () => (V.typed ? V.rows.map(project) : no('PGRST202')),
    reception_availability_v2: a => (!V.typed ? no('PGRST202') : a.p_type === 'exterieur' && a.p_room ? no('22023', '', 'INVALID_INPUT') : a.p_starts.map(start => ({ start, state: verdict(a.p_type, a.p_room, start) }))),
    reception_confirm_booking_v2: a => (V.typed ? book(a, a.p_type) : no('PGRST202')),
  };
  const WRITES = ['reception_confirm_booking_v1', 'reception_confirm_booking_v2', 'reception_manage_booking_v1', 'reception_mark_notifications_read_v1', 'guest_mentions_write_v1'];
  V.names = Object.keys(RPC); V.writes = () => V.calls.filter(c => WRITES.includes(c.name)).map(c => c.name); V.count = name => V.calls.filter(c => c.name === name).length;
  V.rpc = async (name, args) => {
    V.calls.push({ name, args });
    if (V.denied) return no('42501', 'Refusé', 'FORBIDDEN'); if (V.down) return no('08006', 'Failed to fetch'); if (!RPC[name]) return no('PGRST202');
    if (V.gate && name === V.gate.name) await V.gate.wait;
    const out = RPC[name](args ?? {}), result = out && typeof out === 'object' && 'error' in out ? out : { data: structuredClone(out), error: null };
    if (V.lose === name) { V.lose = null; return no('08006', 'Failed to fetch'); }
    return result;
  };
  V.hours = { duration: 90, arrival_limit_percent: 70, lunch_enabled: true, lunch_start: '12:00', lunch_end: '14:00', dinner_enabled: true, dinner_start: '19:00', dinner_end: '21:30', weekly_schedule: Object.fromEntries(DAYS.map(d => [d, { lunch: { enabled: !['saturday', 'sunday'].includes(d), start: '12:00', end: '14:00' }, dinner: { enabled: true, start: '19:00', end: '21:30' } }])) };
  V.row = client => V.rows.find(r => r.client === client);
  return V;
}

/** Raccord livré (docs/audits/LF391_RECEPTION_DESK_raccord.patch), appliqué ici à la volée tant qu'il n'est pas posé. */
function raccord(file, text) {
  const swap = (from, to) => { if (text.split(from).length !== 2) throw new Error(`raccord ${file} : ancre absente`); text = text.replace(from, () => to); };
  if (file === 'v3-connected.html' && text.includes('restomanager-reception-desk')) swap('name="restomanager-reception-desk" content="off"', 'name="restomanager-reception-desk" content="on"');
  else if (file === 'v3-connected.html') swap('<meta name="restomanager-channel" content="dev">', '<meta name="restomanager-channel" content="dev"><meta name="restomanager-reception-desk" content="on">');
  if (file === 'ui/reception/connected.mjs' && !text.includes('reception-desk')) {
    swap('  const gateway = createReceptionServerGateway({\n', '  const contract = {\n');
    swap('    encodeNotes: request => encodeBookingDetails({ notes: request.notes, allergies: request.allergies }),\n  });\n', '    encodeNotes: request => encodeBookingDetails({ notes: request.notes, allergies: request.allergies }),\n  };\n  const gateway = createReceptionServerGateway(contract);\n');
    swap('  const space = mountReceptionSpace(root, {\n', '  const options = {\n');
    swap('      decode: decodeBookingDetails, encode: encodeBookingDetails, validate: window.ReservationEdit.detail,\n    },\n  });\n', `      decode: decodeBookingDetails, encode: encodeBookingDetails, validate: window.ReservationEdit.detail,
    },
  };
  // Nouvelle présentation, sur décision explicite. Tout échec laisse l'espace actuel en place, avec les mêmes options.
  let space = null;
  if (document.querySelector('meta[name="restomanager-reception-desk"]')?.content === 'on') try {
    const desk = await import('../reception-desk/desk-host.mjs?v=lf391desk3');
    if (desk.receptionDeskRequested(window)) space = await desk.openReceptionDesk(window, root, options, contract);
  } catch (error) { window.RestoErrors?.diagnostic('reception-desk', error); }
  if (!ownContext()) { space?.destroy(); return null; }
  space ??= mountReceptionSpace(root, options);
`);
  }
  return text;
}
module.exports = { receptionService, raccord, DAY, CLOCK, uuid, stamp };
