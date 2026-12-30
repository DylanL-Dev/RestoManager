// RM-ADD-CLIENT-UX — pont vers le formulaire et le maintien existants.
//
// booking-draft.js possède le maintien de table (booking_draft_v3 : 3 minutes, libération,
// reprise après coupure, clé d'opération unique) et lit les champs de #bookingForm. Le nouvel écran
// garde donc ce formulaire dans la page, masqué, et y reporte la saisie. Il n'appelle aucune RPC et
// ne crée aucun second maintien. Les textes reportés servent aussi de repli : ils sont déjà là si
// l'ancien formulaire doit reprendre la main.
const IDS = { type: 'bookingType', client: 'bookingClient', room: 'bookingHotelRoom', date: 'bookingDate', time: 'bookingTime', guests: 'bookingGuests', table: 'bookingTable', allergies: 'bookingAllergies', notes: 'bookingNotes' };
const POLL = 100, START = 600, LIMIT = 10000;
const numbersOf = value => (value ? value.split(',').map(Number).filter(Number.isInteger) : []);

export function createBookingFormBridge(source, { wait = ms => new Promise(r => setTimeout(r, ms)), clock = () => Date.now() } = {}) {
  const doc = source.document;
  const field = Object.fromEntries(Object.entries(IDS).map(([key, id]) => [key, doc.getElementById(id)]));
  const missing = Object.entries(field).filter(([, node]) => !node).map(([key]) => IDS[key]);
  const draft = () => source.RestoBookingDraft;
  if (missing.length || !draft() || typeof source.RestoCreateSharedBooking !== 'function') throw new Error('Formulaire Restaurant indisponible : ' + (missing.join(', ') || 'maintien des tables'));
  const change = node => node.dispatchEvent(new source.Event('change', { bubbles: true }));
  const typeOf = kind => (kind === 'exterior' ? 'exterieur' : 'hotel');

  /** Report des textes, sans événement : il ne déclenche ni maintien ni calcul. */
  function mirror(state) {
    field.client.value = state.name ?? '';
    if (!field.room.disabled) field.room.value = state.kind === 'exterior' ? '' : state.room ?? '';
    field.allergies.value = state.allergies ?? '';
    field.notes.value = state.notes ?? '';
  }
  function writeSlot(q) {
    if (field.type.value !== typeOf(q.kind)) {
      field.type.value = typeOf(q.kind);
      const radio = doc.querySelector(`input[name="bookingTypeVisual"][value="${typeOf(q.kind)}"]`);
      if (radio) radio.checked = true;
      change(field.type);
    }
    if (q.kind !== 'exterior') field.room.value = q.room ?? '';
    field.date.value = q.date; field.time.value = q.time;
    field.guests.value = String(q.guests);
    change(field.guests); // une seule notification : recalcul des tables, puis maintien par booking-draft.js
  }
  const same = q => field.date.value === q.date && field.time.value === q.time && Number(field.guests.value) === q.guests;
  const held = q => { const numbers = draft().pinned(q.date, q.time, q.guests); return numbers?.length ? numbers : null; };

  /** Attend la réponse du maintien en cours. Sans preuve, la table n'est qu'une proposition. */
  async function settle(q, signal) {
    const started = clock();
    while (clock() - started < LIMIT) {
      if (signal?.aborted || !same(q)) return null;
      const pinned = held(q);
      if (pinned && pinned.join(',') === field.table.value) return pinned;
      if (clock() - started > START && !draft().checking()) break;
      await wait(POLL);
    }
    return signal?.aborted || !same(q) ? null : held(q) ?? numbersOf(field.table.value);
  }

  return {
    mirror,
    held,
    interval: (date, time, duration) => source.RestoBookingInterval?.(date, time, duration) ?? null,
    occupied: (numbers, [start, end]) => draft().occupied(numbers, start, end),
    provisional: () => source.RestoServiceCapabilities?.rm_release05_first_install === 1,
    recoveryState: () => draft().recoveryState(),
    selected: q => (same(q) ? numbersOf(field.table.value) : null),
    async hold(q, { signal } = {}) { writeSlot(q); return settle(q, signal); },
    release: () => draft().close(),
    /** Sélecteur de tables existant ; null si la personne le ferme. */
    async choose({ signal } = {}) {
      const q = { date: field.date.value, time: field.time.value, guests: Number(field.guests.value) };
      const picked = await new Promise(resolve => {
        if (source.RestoTableChoices?.open?.('bookingTable', { onSelect: () => resolve(true), onCancel: () => resolve(false) }) !== true) resolve(false);
      });
      return picked ? settle(q, signal) : null;
    },
    /** Confirmation par le chemin existant : revérifie le maintien, puis une seule RPC de création. */
    async create(booking) {
      const q = { kind: booking.type === 'exterieur' ? 'exterior' : 'hotel', room: booking.hotelRoom, date: booking.date, time: booking.time, guests: booking.guests };
      if (!same(q) || field.type.value !== booking.type) writeSlot(q);
      mirror({ ...q, name: booking.client, allergies: booking.allergies, notes: booking.notes });
      const wanted = booking.tables.join(',');
      if (field.table.value !== wanted && [...field.table.options].some(o => o.value === wanted)) field.table.value = wanted;
      return source.RestoCreateSharedBooking(booking);
    },
    /** Formulaire vierge pour la saisie suivante (fonction existante). */
    reset: () => source.RestoPrepareNewReservation?.(),
    /**
     * Compte changé : rien du client précédent ne reste à l'écran, même si sa confirmation est encore à
     * vérifier (sa clé, sans donnée client, est mise de côté par booking-account-guard.mjs).
     */
    forget() {
      field.room.disabled = false; field.room.value = '';
      mirror({});
      field.guests.value = '1'; field.table.replaceChildren();
      for (const id of ['bookingFeedback', 'draftMessage', 'availabilityInsight', 'fusionSuggestions']) doc.getElementById(id)?.replaceChildren();
      const panel = doc.getElementById('bookingDraft'); if (panel) panel.hidden = true;
      doc.getElementById('bookingSuccessDialog')?.remove();
    },
    /** Saisie déjà présente dans l'ancien formulaire (brouillon ou retour d'écran). */
    readDraft() {
      const guests = Number(field.guests.value);
      return {
        kind: field.type.value === 'exterieur' ? 'exterior' : 'hotel', name: field.client.value, room: field.room.value,
        allergies: field.allergies.value, notes: field.notes.value, date: field.date.value || undefined,
        // Sans saisie, l'ancien formulaire vaut 1 couvert par défaut : ce n'est pas un choix.
        guests: guests > 1 || field.client.value || field.room.value ? guests : 2,
      };
    },
  };
}
