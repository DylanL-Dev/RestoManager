// RM-RECEPTION-UX-FINAL (#360) — créneaux intelligents de la Réception.
// Chaque heure proposée (service-slots.mjs) est évaluée par le serveur via la RPC Réception
// (gateway.evaluateSlots → reception_availability_v1, 8 instants par appel). Les états affichés
// sont exactement ceux du serveur ; aucune place restante ni capacité n'est déduite ou inventée.
// Un résultat vieillit : au-delà de `staleMs`, ou hors connexion, il est présenté « À revérifier ».

export const SLOT_STATES = Object.freeze({
  available: { label: 'Disponible', tone: 'ok', pickable: true },
  fully_booked: { label: 'Complet', tone: 'full', pickable: true },
  room_conflict: { label: 'Chambre déjà réservée', tone: 'full', pickable: true },
  out_of_service: { label: 'Fermé', tone: 'closed', pickable: false },
  invalid: { label: 'À vérifier', tone: 'unknown', pickable: false },
  error: { label: 'À vérifier', tone: 'unknown', pickable: false },
  stale: { label: 'À revérifier', tone: 'unknown', pickable: true },
  pending: { label: 'Vérification…', tone: 'unknown', pickable: false },
  room_required: { label: 'Chambre à renseigner', tone: 'unknown', pickable: false },
});
const BATCH = 8;

export function createSlotEvaluator({ gateway, online = () => true, clock = () => Date.now(), staleMs = 120000 }) {
  return {
    staleMs,
    async evaluate({ date, times, guests, room = '' }, { signal } = {}) {
      if (!online()) throw Object.assign(new Error('Hors connexion'), { code: 'OFFLINE' });
      const batches = [];
      for (let i = 0; i < times.length; i += BATCH) batches.push(times.slice(i, i + BATCH));
      const request = { guests, room };
      const parts = await Promise.all(batches.map(list => gateway.evaluateSlots(request, list.map(time => ({ date, time })), { signal })));
      return { at: clock(), date, guests, room, slots: parts.flat().map(({ time, state }) => ({ time, state })) };
    },
    isStale: result => !result || !online() || clock() - result.at > staleMs,
  };
}

/** Résumé d'un service à partir des verdicts serveur (aucun calcul de capacité). */
export function serviceSummary(slots, { stale = false } = {}) {
  const list = Array.isArray(slots) ? slots : [];
  const count = state => list.filter(slot => slot.state === state).length;
  const available = count('available');
  const closed = count('out_of_service');
  const full = count('fully_booked');
  if (!list.length) return { state: 'closed', available: 0, label: 'Aucun créneau réservable pour ce service.' };
  if (stale) return { state: 'stale', available, label: 'Disponibilités à revérifier.' };
  if (closed === list.length) return { state: 'closed', available: 0, label: 'Service fermé ou clôturé.' };
  if (available) return { state: 'open', available, label: available + ' créneau' + (available > 1 ? 'x' : '') + ' disponible' + (available > 1 ? 's' : '') + '.' };
  if (full) return { state: 'full', available: 0, label: 'Service complet.' };
  if (count('room_conflict')) return { state: 'conflict', available: 0, label: 'Cette chambre a déjà une réservation sur ce service.' };
  return { state: 'unknown', available: 0, label: 'Disponibilités non confirmées.' };
}

/** The HOTEL reservation contract requires a room. No probe, no result before that input. */
export function bookingRoomSummary({ room, result, stale = false, online = true } = {}) {
  if (!String(room ?? '').trim()) return { state: 'room_required', available: 0, label: 'Renseignez le numéro de chambre pour vérifier les créneaux.' };
  if (!online || stale && result) return {state:'stale',available:0,label:'Disponibilités à revérifier.'};
  if (!result) return {state:'pending',available:0,label:'Vérification des créneaux…'};
  return serviceSummary(result.slots, {stale});
}

/** Ton d'une jauge selon les places libres renvoyées par le serveur (aucun seuil métier nouveau). */
export function meterTone(entry) {
  if (entry?.state !== 'known') return 'unknown';
  if (entry.free === 0) return 'full';
  return entry.open && entry.free / entry.open <= 0.25 ? 'few' : 'ok';
}
const seatsText = entry => entry.free + ' / ' + entry.open + ' libres';
const seatsLabel = entry => entry.free + ' place' + (entry.free > 1 ? 's' : '') + ' libre' + (entry.free > 1 ? 's' : '') + ' sur ' + entry.open + ', sur tables ouvertes';

// Remplissage de la maquette 37650fe : 720 ms, de gauche à droite, 35 ms de décalage par ligne.
export const FILL_MS = 720;
export const FILL_STEP_MS = 35;

/**
 * Grille de créneaux cliquables. `render({ times, result, stale, selected, pending, capacity, fill })`.
 * `capacity` (facultatif) : fonction heure → entrée de capacity-gateway.mjs ; absente, aucune jauge.
 * `fill` (facultatif) : rang de la première ligne pour rejouer le remplissage (ouverture, changement
 * de jour). Sinon les boutons existants sont mis à jour sur place : les valeurs glissent sans rejouer.
 * Flèches gauche/droite/haut/bas : déplacement entre créneaux (focus itinérant).
 */
export function createSlotGrid(root, { label, onPick, actionLabel = null }) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const grid = doc.createElement('div');
  grid.className = 'rmReceptionSlots';
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', label);
  root.replaceChildren(grid);
  let current = [];
  let signature = null;
  let layout = null;
  let fillTimer = null;
  const nodes = new Map();

  grid.addEventListener('keydown', event => {
    const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    if (!(event.key in keys)) return;
    const buttons = [...grid.querySelectorAll('button:not([disabled])')];
    const index = buttons.indexOf(doc.activeElement);
    if (index < 0) return;
    event.preventDefault();
    buttons[(index + keys[event.key] + buttons.length) % buttons.length].focus();
  });

  function build(time) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'rmReceptionSlot';
    button.dataset.time = time;
    const strong = doc.createElement('b');
    strong.textContent = time;
    const small = doc.createElement('small');
    small.className = 'rmReceptionSlotState';
    button.append(strong, small);
    button.addEventListener('click', () => {
      const slot = current.find(item => item.time === time);
      if (slot) onPick?.({ time, state: slot.state });
    });
    return button;
  }

  function paint(button, { time, state, seats }, selected) {
    const meta = SLOT_STATES[state];
    button.dataset.state = state;
    button.dataset.tone = meta.tone;
    button.disabled = !meta.pickable;
    if (selected !== undefined) button.setAttribute('aria-pressed', String(time === selected));
    else button.removeAttribute('aria-pressed');
    button.querySelector('.rmReceptionSlotState').textContent = meta.label;
    let meter = button.querySelector('.rmReceptionMeter');
    let count = button.querySelector('.rmReceptionSeats');
    if (seats) {
      if (!count) { count = doc.createElement('small'); count.className = 'rmReceptionSeats'; button.querySelector('.rmReceptionSlotState').after(count); }
      if (seats.state === 'known') {
        if (!meter) {
          meter = doc.createElement('span');
          meter.className = 'rmReceptionMeter';
          meter.setAttribute('role', 'img');
          const bar = doc.createElement('span');
          bar.className = 'rmReceptionMeterFill';
          meter.append(bar);
          count.before(meter);
        }
        // Part occupée des places sur tables ouvertes (maquette) : la largeur glisse sur place.
        meter.dataset.tone = meterTone(seats);
        meter.firstChild.style.width = (seats.open ? Math.round((1 - seats.free / seats.open) * 100) : 100) + '%';
        meter.setAttribute('aria-label', seatsLabel(seats));
        count.textContent = seatsText(seats);
        count.dataset.state = 'known';
      } else {
        meter?.remove();
        count.textContent = 'Places à revérifier';
        count.dataset.state = 'unknown';
      }
    } else {
      meter?.remove();
      count?.remove();
    }
    let cta = button.querySelector('.rmReceptionSlotCta');
    const action = actionLabel && state === 'available';
    if (action && !cta) { cta = doc.createElement('span'); cta.className = 'rmReceptionSlotCta'; cta.textContent = actionLabel; button.append(cta); }
    if (!action) cta?.remove();
    button.setAttribute('aria-label', time + ' — ' + meta.label
      + (seats ? ' — ' + (seats.state === 'known' ? seatsLabel(seats) : 'places à revérifier') : '')
      + (action ? ' — ' + actionLabel : ''));
  }

  function play(offset) {
    // Rejoue le remplissage : chaque jauge démarre avec 35 ms de décalage sur la précédente.
    let index = offset;
    for (const bar of grid.querySelectorAll('.rmReceptionMeterFill')) bar.style.setProperty('--i', String(index++));
    grid.classList.remove('is-filling');
    void grid.offsetWidth; // redémarre l'animation CSS
    grid.classList.add('is-filling');
    win?.clearTimeout(fillTimer);
    fillTimer = win?.setTimeout(() => grid.classList.remove('is-filling'), FILL_MS + FILL_STEP_MS * Math.max(index, 1) + 60);
    return index - offset;
  }

  return {
    render({ times = [], result = null, stale = false, selected = null, pending = false, capacity = null, fill = null } = {}) {
      const states = new Map((result?.slots ?? []).map(slot => [slot.time, slot.state]));
      const focused = grid.contains(doc.activeElement) ? doc.activeElement.dataset.time : null;
      current = times.map(time => {
        const raw = pending ? 'pending' : stale && states.has(time) ? 'stale' : states.get(time) ?? (pending ? 'pending' : 'error');
        const seats = typeof capacity === 'function' ? capacity(time) : null;
        return { time, state: Object.hasOwn(SLOT_STATES, raw) ? raw : 'error', seats };
      });
      // Rien ne change : aucune écriture dans le DOM (focus, pointeur et animation conservés).
      const next = JSON.stringify([current, selected]);
      if (next !== signature) {
        signature = next;
        // Mêmes heures : mise à jour sur place (pas de reconstruction, transitions fluides).
        const shape = JSON.stringify(times);
        if (shape !== layout) {
          layout = shape;
          nodes.clear();
          grid.replaceChildren(...times.map(time => { const button = build(time); nodes.set(time, button); return button; }));
        }
        for (const slot of current) paint(nodes.get(slot.time), slot, selected);
        if (focused) grid.querySelector(`[data-time="${focused}"]:not([disabled])`)?.focus();
      }
      grid.dataset.rows = String(current.length);
      if (Number.isInteger(fill)) play(fill);
      return current;
    },
    /** Nombre de jauges affichées (pour l'ordre du remplissage entre services). */
    get meters() { return grid.querySelectorAll('.rmReceptionMeterFill').length; },
    get slots() { return current; },
    destroy() { win?.clearTimeout(fillTimer); },
  };
}
