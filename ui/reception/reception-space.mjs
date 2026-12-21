// RM-RECEPTION-370-SERVER — montage de l'espace Réception dans un conteneur fourni par l'hôte.
// Point d'intégration unique pour le shell (après #367) :
//   mountReceptionSpace(root, { gateway, availability, today, now, online, onAction })
// `gateway` vient de server-gateway.mjs (RPC Réception), `availability` est le moteur existant
// (window.RestoAvailability, booking-availability.js). Aucun écran Restaurant, aucune donnée de salle.
import { createReceptionAvailabilityPanel } from './availability-panel.mjs';
import { createReceptionBookingFlow, isForbidden, MAX_RECEPTION_GUESTS, receptionBookingRequest } from './booking-flow.mjs';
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

export function mountReceptionSpace(root, { gateway, availability, today, now, online = () => navigator.onLine !== false, canWrite = () => true, onAction, refreshMs = 30000, onRefresh, details }) {
  const doc = root.ownerDocument;
  let filter = 'today';
  let query = '';
  let rows = [];
  let timer = null;
  let stopped = false;
  let pendingRefresh;
  let available = false;
  const writable = () => !stopped && available && online() && canWrite();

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
    field(doc, 'Chambre', input('room', { required: true, autocomplete: 'off', maxLength: 40 })),
    field(doc, 'Nom du client', input('name', { autocomplete: 'off', maxLength: 160 })),
    field(doc, 'Couverts', input('guests', { type: 'number', min: '1', max: String(MAX_RECEPTION_GUESTS), inputMode: 'numeric', value: '2' })),
    field(doc, 'Jour', input('date', { type: 'date', value: today() })),
    field(doc, 'Heure', input('time', { type: 'time' })),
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
  const actionResult = el(doc, 'p', { className: 'rmReceptionResult', role: 'status' });
  listSection.prepend(actionResult);
  const dialog = el(doc, 'dialog', { className: 'rmReceptionDialog', 'aria-labelledby': 'rmReceptionActionTitle' });
  root.replaceChildren(banner, listSection, bookingSection, notesSection, dialog);
  root.classList.add('rmReceptionSpace');

  const list = createReceptionReservationList(listRoot, {
    onAction: onAction ?? openAction, canNotify: Boolean(onAction || gateway.canNotify),
  });
  let unreadIds = [];
  const notes = createReceptionNotificationList(notesRoot, {
    onOpen: (reservationId, notificationId) => {
      filter = 'all';
      query = '';
      search.value = '';
      paintList();
      listRoot.querySelector(`[data-reservation="${CSS.escape(reservationId)}"]`)?.scrollIntoView({ block: 'center' });
      if (writable()) void markRead([notificationId]);
    },
  });

  const adapter = createReceptionServerAdapter({ gateway, availability, today, now, online: writable });
  const panel = createReceptionAvailabilityPanel(panelRoot, slot => {
    form.elements.date.value = slot.date;
    form.elements.time.value = slot.time;
    void flow.choose(slot);
  });
  const flow = createReceptionBookingFlow({
    adapter,
    onChange: state => {
      if (stopped) return;
      if (state.view) panel.render({ state: state.view.state }, state.view.alternatives);
      syncControls(state);
      if (state.phase === 'denied') fail({ code: '42501' });
      else if (state.phase === 'retry') result.textContent = 'Confirmation à vérifier. Réessayez avec la même saisie.';
      else if (state.phase === 'invalid') result.textContent = Object.values(state.errors).join(' ');
      else result.textContent = '';
    },
  });

  const read = form => Object.fromEntries(new FormData(form));
  const changed = values => Object.entries(values).some(([key, value]) => value !== flow.state.input?.[key]);
  form.addEventListener('input', () => {
    if (changed(read(form))) confirmButton.disabled = true;
  });
  form.addEventListener('change', () => {
    const values = read(form);
    if (changed(values)) void flow.update(values);
    else syncControls();
  });
  form.addEventListener('submit', event => event.preventDefault());
  confirmButton.addEventListener('click', async () => {
    const state = await flow.confirm();
    if (!stopped && state.phase === 'confirmed') {
      form.reset();
      form.elements.date.value = today();
      await flow.reset();
      result.textContent = 'Réservation confirmée' + (state.reservation?.time ? ' pour ' + state.reservation.time : '') + '.';
      await refreshAfterMutation();
    }
  });
  filters.addEventListener('click', event => {
    const button = event.target.closest('button[value]');
    if (!button) return;
    filter = button.value;
    paintList();
  });
  search.addEventListener('input', () => { query = search.value; paintList(); });
  readAll.addEventListener('click', () => { if (writable()) void markRead(unreadIds); });

  async function markRead(ids) {
    try { await gateway.markRead(ids); await refreshAfterMutation(); }
    catch (error) { fail(error); }
  }

  function syncControls(state = flow.state) {
    const confirming = ['confirming', 'retry'].includes(state.phase);
    form.setAttribute('aria-busy', String(confirming));
    for (const control of form.elements) control.disabled = confirming;
    readAll.disabled = !writable();
    confirmButton.disabled = !writable() || !['ready', 'retry'].includes(state.phase);
    confirmButton.textContent = state.phase === 'retry' ? 'Réessayer la confirmation' : 'Confirmer la réservation';
  }

  function openAction(kind, id, trigger) {
    const row = rows.find(row => row.id === id);
    if (!writable() || !row?.editVersion || dialog.open) return;
    const editing = kind === 'edit';
    const previousDetails = editing && details ? details.decode(row.details, row.hotelRoom) : null;
    const title = editing ? 'Modifier la réservation' : kind === 'cancel' ? 'Annuler la réservation' : 'Prévenir le restaurant';
    const fields = editing ? [
      field(doc, 'Chambre', input('room', { value: row.hotelRoom ?? '', maxLength: 40 })),
      field(doc, 'Nom du client', input('name', { value: row.client ?? '', maxLength: 160 })),
      field(doc, 'Couverts', input('guests', { type: 'number', value: String(row.guests) })),
      field(doc, 'Jour', input('date', { type: 'date', value: row.date })),
      field(doc, 'Heure', input('time', { type: 'time', value: row.time })),
    ] : [el(doc, 'p', { text: row.client })];
    if (previousDetails) {
      fields.push(field(doc, 'Consignes', el(doc, 'textarea', { name: 'notes', rows: 2, value: previousDetails.notes })),
        field(doc, 'Allergies', el(doc, 'textarea', { name: 'allergies', rows: 2, value: previousDetails.allergies })));
    }
    const feedback = el(doc, 'p', { role: 'alert', className: 'rmReceptionResult' });
    const close = el(doc, 'button', { type: 'button', className: 'rmReceptionAction', text: 'Retour' });
    const save = el(doc, 'button', { type: 'submit', className: 'rmReceptionAction rmReceptionAction--primary', text: editing ? 'Enregistrer' : 'Confirmer' });
    const edit = el(doc, 'form', { className: 'rmReceptionEdit' }, [
      el(doc, 'h2', { id: 'rmReceptionActionTitle', text: title }), ...fields, feedback,
      el(doc, 'div', { className: 'rmReceptionActions' }, [close, save]),
    ]);
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => (trigger?.isConnected ? trigger : search).focus(), { once: true });
    edit.addEventListener('submit', async event => {
      event.preventDefault();
      if (!writable() || save.disabled) return;
      const values = read(edit);
      const request = editing ? receptionBookingRequest(values) : null;
      if (request && !request.ok) { feedback.textContent = Object.values(request.errors).join(' '); return; }
      save.disabled = true;
      edit.setAttribute('aria-busy', 'true');
      try {
        if (previousDetails && (previousDetails.notes !== values.notes || previousDetails.allergies !== values.allergies)) {
          try {
            request.request.details = details.encode({
              type: 'hotel', notes: details.validate(previousDetails, 'notes', values.notes),
              allergies: details.validate(previousDetails, 'allergies', values.allergies),
            });
          } catch (error) { feedback.textContent = error.message; return; }
        }
        await gateway.manage(kind, row, request?.request);
        if (stopped) return;
        dialog.close();
        actionResult.textContent = editing ? 'Réservation modifiée.' : kind === 'cancel' ? 'Réservation annulée.' : 'Restaurant prévenu.';
        await refreshAfterMutation();
      } catch (error) {
        if (isForbidden(error)) { fail(error); return; }
        feedback.textContent = error?.code === 'RM001'
          ? 'La fiche a changé. Fermez puis rouvrez la réservation après actualisation.'
          : 'Action non confirmée. Vérifiez le créneau, l’état de la réservation ou la connexion.';
        if (error?.code === 'RM001') await refresh();
      } finally { save.disabled = false; edit.removeAttribute('aria-busy'); }
    });
    dialog.replaceChildren(edit);
    dialog.showModal();
  }

  function paintList() {
    for (const button of filters.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.value === filter));
    list.render(rows, { filter, query, today: today() });
    list.setWritable(writable());
  }

  function fail(error) {
    banner.hidden = false;
    banner.textContent = isForbidden(error) ? DENIED : error?.code === 'RECEPTION_SERVER_MISSING' ? error.message : 'Données Réception non actualisées. Nouvel essai automatique.';
    if (isForbidden(error)) {
      rows = [];
      query = '';
      search.value = '';
      paintList();
      notes.render([]);
      form.reset();
      panelRoot.replaceChildren();
      readAll.hidden = true;
      result.textContent = '';
      actionResult.textContent = '';
      stop();
    }
  }

  async function load() {
    if (stopped || !online()) return;
    try {
      const [reservations, feed] = await Promise.all([gateway.reservations(), gateway.notifications()]);
      if (stopped) return;
      rows = reservations;
      const firstLoad = !available;
      available = true;
      banner.hidden = true;
      paintList();
      const view = notes.render(feed);
      unreadIds = view.items.filter(item => !item.read).map(item => item.id);
      readAll.hidden = unreadIds.length === 0;
      syncControls();
      onRefresh?.();
      if (firstLoad && form.elements.time.value) await flow.update(read(form));
    } catch (error) {
      if (stopped) return;
      available = false;
      syncControls();
      list.setWritable(false);
      fail(error);
      onRefresh?.(error);
    }
  }

  function refresh() {
    pendingRefresh ??= load().finally(() => { pendingRefresh = null; });
    return pendingRefresh;
  }

  async function refreshAfterMutation() {
    await pendingRefresh;
    await refresh();
  }

  function stop() {
    stopped = true;
    clearInterval(timer);
    if (dialog.open) dialog.close();
    for (const node of root.querySelectorAll('button, input, textarea')) node.disabled = true;
  }

  const ready = refresh();
  if (!stopped && refreshMs > 0) timer = setInterval(refresh, refreshMs);
  return {
    ready,
    refresh,
    // À appeler sur les événements online/offline du shell : consultation conservée, écritures coupées.
    setOnline() {
      if (stopped) return;
      if (!online()) available = false;
      list.setWritable(writable());
      syncControls();
      if (!online() || available) void flow.update(read(form));
      if (online()) return refresh();
    },
    isDirty: () => !stopped && (dialog.open || Boolean(form.elements.room.value || form.elements.name.value || form.elements.time.value || form.elements.notes.value)),
    discardDraft() {
      if (dialog.open) dialog.close();
      form.reset();
      form.elements.date.value = today();
      flow.reset();
    },
    destroy() { stop(); rows = []; root.replaceChildren(); },
  };
}
