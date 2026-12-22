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

/**
 * Grille de créneaux cliquables. `render({ times, result, stale, selected, pending })`.
 * Flèches gauche/droite/haut/bas : déplacement entre créneaux (focus itinérant).
 */
export function createSlotGrid(root, { label, onPick, actionLabel = null }) {
  const doc = root.ownerDocument;
  const grid = doc.createElement('div');
  grid.className = 'rmReceptionSlots';
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', label);
  root.replaceChildren(grid);
  let current = [];
  let signature = null;

  grid.addEventListener('keydown', event => {
    const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    if (!(event.key in keys)) return;
    const buttons = [...grid.querySelectorAll('button:not([disabled])')];
    const index = buttons.indexOf(doc.activeElement);
    if (index < 0) return;
    event.preventDefault();
    buttons[(index + keys[event.key] + buttons.length) % buttons.length].focus();
  });

  return {
    render({ times = [], result = null, stale = false, selected = null, pending = false } = {}) {
      const states = new Map((result?.slots ?? []).map(slot => [slot.time, slot.state]));
      const focused = grid.contains(doc.activeElement) ? doc.activeElement.dataset.time : null;
      current = times.map(time => {
        const raw = pending ? 'pending' : stale && states.has(time) ? 'stale' : states.get(time) ?? (pending ? 'pending' : 'error');
        return { time, state: Object.hasOwn(SLOT_STATES, raw) ? raw : 'error' };
      });
      // Rien ne change : la grille n'est pas reconstruite (focus et pointeur conservés).
      const next = JSON.stringify([current, selected]);
      if (next === signature) return current;
      signature = next;
      grid.replaceChildren(...current.map(({ time, state }) => {
        const meta = SLOT_STATES[state];
        const button = doc.createElement('button');
        button.type = 'button';
        button.className = 'rmReceptionSlot';
        button.dataset.time = time;
        button.dataset.state = state;
        button.dataset.tone = meta.tone;
        button.disabled = !meta.pickable;
        if (selected !== undefined) button.setAttribute('aria-pressed', String(time === selected));
        const strong = doc.createElement('b');
        strong.textContent = time;
        const small = doc.createElement('small');
        small.textContent = meta.label;
        button.append(strong, small);
        if (actionLabel && state === 'available') {
          const cta = doc.createElement('span');
          cta.className = 'rmReceptionSlotCta';
          cta.textContent = actionLabel;
          button.append(cta);
        }
        button.setAttribute('aria-label', time + ' — ' + meta.label + (actionLabel && state === 'available' ? ' — ' + actionLabel : ''));
        button.addEventListener('click', () => onPick?.({ time, state }));
        return button;
      }));
      if (focused) grid.querySelector(`[data-time="${focused}"]:not([disabled])`)?.focus();
      return current;
    },
    get slots() { return current; },
  };
}
