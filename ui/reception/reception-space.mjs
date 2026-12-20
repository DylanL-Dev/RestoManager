// RM-RECEPTION-370-SERVER — montage de l'espace Réception dans un conteneur fourni par l'hôte.
// Point d'intégration unique pour le shell (après #367) :
//   mountReceptionSpace(root, { gateway, availability, today, now, online, onAction })
// `gateway` vient de server-gateway.mjs (RPC Réception), `availability` est le moteur existant
// (window.RestoAvailability, booking-availability.js). Aucun écran Restaurant, aucune donnée de salle.
import { createReceptionAvailabilityPanel } from './availability-panel.mjs';
import { createReceptionBookingFlow, isForbidden } from './booking-flow.mjs';
import { createReceptionNotificationList } from './notifications.mjs';
import { createReceptionReservationList } from './reservations-view.mjs';
import { createReceptionServerAdapter } from './server-gateway.mjs';

const FILTERS = [['today', 'Aujourd’hui'], ['tomorrow', 'Demain'], ['upcoming', 'À venir'], ['all', 'Tout']];
const DENIED = 'Accès refusé par le serveur : ce compte n’a pas les droits Réception pour cet établissement.';

function el(doc, tag, props = {}, children = []) {
  const node = doc.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name === 'text') node.textContent = value;
    else if (name in node && name !== 'list') node[name] = value;
    else node.setAttribute(name, value);
  }
  node.append(...children);
  return node;
}

function field(doc, label, input) {
  return el(doc, 'label', { className: 'rmReceptionField' }, [el(doc, 'span', { text: label }), input]);
}

export function mountReceptionSpace(root, { gateway, availability, today, now, online = () => navigator.onLine !== false, onAction, refreshMs = 30000 }) {
  const doc = root.ownerDocument;
  let filter = 'today';
  let query = '';
  let rows = [];
  let timer = null;
  let stopped = false;

  // Suivi
  const filters = el(doc, 'div', { className: 'rmReceptionFilters', role: 'group', 'aria-label': 'Période' },
    FILTERS.map(([value, label]) => el(doc, 'button', { type: 'button', className: 'rmReceptionAction', text: label, value, 'aria-pressed': String(value === filter) })));
  const search = el(doc, 'input', { type: 'search', name: 'search', placeholder: 'Nom ou chambre', autocomplete: 'off' });
  const listRoot = el(doc, 'div');
  const listSection = el(doc, 'section', { className: 'rmReceptionSection', 'aria-labelledby': 'rmReceptionListTitle' },
    [el(doc, 'h2', { id: 'rmReceptionListTitle', text: 'Réservations de l’hôtel' }), filters, field(doc, 'Rechercher', search), listRoot]);

  // Prise de réservation
  const input = (name, props = {}) => el(doc, 'input', { name, ...props });
  const form = el(doc, 'form', { className: 'rmReceptionForm', noValidate: true }, [
    field(doc, 'Chambre', input('room', { required: true, autocomplete: 'off', maxLength: 12 })),
    field(doc, 'Nom du client', input('name', { autocomplete: 'off', maxLength: 80 })),
    field(doc, 'Couverts', input('guests', { type: 'number', min: '1', max: '12', inputMode: 'numeric', value: '2' })),
    field(doc, 'Jour', input('date', { type: 'date', value: today() })),
    field(doc, 'Heure', input('time', { type: 'time', step: '900' })),
    field(doc, 'Consignes', el(doc, 'textarea', { name: 'notes', maxLength: 500, rows: 2 })),
  ]);
  const panelRoot = el(doc, 'div', { className: 'rmReceptionAvailability' });
  const confirmButton = el(doc, 'button', { type: 'button', className: 'rmReceptionAction rmReceptionAction--primary', text: 'Confirmer la réservation', disabled: true });
  const result = el(doc, 'p', { role: 'status', className: 'rmReceptionResult' });
  const bookingSection = el(doc, 'section', { className: 'rmReceptionSection', 'aria-labelledby': 'rmReceptionBookingTitle' },
    [el(doc, 'h2', { id: 'rmReceptionBookingTitle', text: 'Nouvelle réservation' }), form, panelRoot, confirmButton, result]);

  // Notifications
  const notesRoot = el(doc, 'div');
  const readAll = el(doc, 'button', { type: 'button', className: 'rmReceptionAction', text: 'Tout marquer comme lu', hidden: true });
  const notesSection = el(doc, 'section', { className: 'rmReceptionSection', 'aria-labelledby': 'rmReceptionNotesTitle' },
    [el(doc, 'h2', { id: 'rmReceptionNotesTitle', text: 'Notifications' }), readAll, notesRoot]);

  const banner = el(doc, 'p', { role: 'alert', className: 'rmReceptionBanner', hidden: true });
  root.replaceChildren(banner, listSection, bookingSection, notesSection);
  root.classList.add('rmReceptionSpace');

  const list = createReceptionReservationList(listRoot, { onAction: (kind, id) => onAction?.(kind, id) });
  let unreadIds = [];
  const notes = createReceptionNotificationList(notesRoot, {
    onOpen: (reservationId, notificationId) => {
      filter = 'all';
      query = '';
      search.value = '';
      paintList();
      listRoot.querySelector(`[data-reservation="${CSS.escape(reservationId)}"]`)?.scrollIntoView({ block: 'center' });
      void gateway.markRead([notificationId]).then(refresh, () => {});
    },
  });

  const adapter = createReceptionServerAdapter({ gateway, availability, today, now, online });
  const panel = createReceptionAvailabilityPanel(panelRoot, slot => {
    form.elements.date.value = slot.date;
    form.elements.time.value = slot.time;
    void flow.choose(slot);
  });
  const flow = createReceptionBookingFlow({
    adapter,
    onChange: state => {
      if (state.view) panel.render({ state: state.view.state }, state.view.alternatives);
      confirmButton.disabled = state.phase !== 'ready' || !online();
      if (state.phase === 'confirmed') result.textContent = 'Réservation confirmée' + (state.reservation?.time ? ' pour ' + state.reservation.time : '') + '.';
      else if (state.phase === 'denied') result.textContent = state.message;
      else result.textContent = '';
    },
  });

  const read = () => Object.fromEntries(new FormData(form));
  form.addEventListener('change', () => { if (form.elements.time.value) void flow.update(read()); });
  form.addEventListener('submit', event => event.preventDefault());
  confirmButton.addEventListener('click', async () => {
    const state = await flow.confirm();
    if (state.phase === 'confirmed') {
      form.reset();
      form.elements.date.value = today();
      await flow.reset();
      result.textContent = 'Réservation confirmée' + (state.reservation?.time ? ' pour ' + state.reservation.time : '') + '.';
      await refresh();
    }
  });
  filters.addEventListener('click', event => {
    const button = event.target.closest('button[value]');
    if (!button) return;
    filter = button.value;
    paintList();
  });
  search.addEventListener('input', () => { query = search.value; paintList(); });
  readAll.addEventListener('click', () => { void gateway.markRead(unreadIds).then(refresh, () => {}); });

  function paintList() {
    for (const button of filters.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.value === filter));
    list.render(rows, { filter, query, today: today() });
    list.setWritable(online());
  }

  function fail(error) {
    banner.hidden = false;
    banner.textContent = isForbidden(error) ? DENIED : error?.code === 'RECEPTION_SERVER_MISSING' ? error.message : 'Données Réception non actualisées. Nouvel essai automatique.';
    if (isForbidden(error)) stop();
  }

  async function refresh() {
    if (stopped) return;
    try {
      const [reservations, feed] = await Promise.all([gateway.reservations(), gateway.notifications()]);
      rows = reservations;
      banner.hidden = true;
      paintList();
      const view = notes.render(feed);
      unreadIds = view.items.filter(item => !item.read).map(item => item.id);
      readAll.hidden = unreadIds.length === 0;
    } catch (error) {
      fail(error);
    }
  }

  function stop() {
    stopped = true;
    clearInterval(timer);
    for (const node of root.querySelectorAll('button, input, textarea')) node.disabled = true;
  }

  const ready = refresh();
  if (refreshMs > 0) timer = setInterval(refresh, refreshMs);
  return {
    ready,
    refresh,
    // À appeler sur les événements online/offline du shell : consultation conservée, écritures coupées.
    setOnline() {
      list.setWritable(online());
      return flow.update(read());
    },
    destroy() { stop(); root.replaceChildren(); },
  };
}
