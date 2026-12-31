// RM-RECEPTION-UX-FINAL (#360) — espace Réception hôtel, fidèle à la maquette validée #361 :
// quatre espaces (Suivi, Nouvelle réservation, Disponibilités, Notifications) et navigation dédiée.
//   mountReceptionSpace(root, { gateway, availability, engine, mentions, today, now, online, ... })
// `gateway` : RPC Réception #372 (server-gateway.mjs). `availability` / `engine` : moteur existant
// (RestoAvailability, ReservationEngine) pour les services du jour et l'exclusion des créneaux passés.
// Les états des créneaux viennent du serveur ; aucune table, rang ou fusion. Les jauges « Places
// libres sur tables ouvertes » (Disponibilités) ne s'affichent qu'avec des valeurs serveur #384
// vérifiées et fraîches (`capacity`, capacity-gateway.mjs) ; sans contrat actif, aucune jauge.
import { createReceptionAvailabilityPanel } from './availability-panel.mjs';
import { createReceptionBookingFlow, isForbidden, MAX_RECEPTION_GUESTS, receptionBookingRequest } from './booking-flow.mjs';
import { createReceptionNotificationList, receptionNotifications } from './notifications.mjs?v=lfrecfix1';
import { addDays, createReceptionReservationList, formatDay } from './reservations-view.mjs';
import { createReceptionServerAdapter } from './server-gateway.mjs';
import { defaultServiceKey, serviceOf, servicesForDate, serviceSlots } from './service-slots.mjs';
import { createSlotEvaluator, createSlotGrid, serviceSummary, bookingRoomSummary } from './slot-board.mjs?v=lfrecfix1';
import { EMPTY_MENTIONS, hasMentions, normalizeMentions } from '../live-floor/lf-guest-mentions.mjs?v=rm05b-lf382-mentions2';
import { badgesHTML, bindMentionsFieldset, mentionsFieldsetHTML, readMentionsFieldset } from '../live-floor/lf-guest-mentions-ui.mjs?v=rm05b-lf382';

const FILTERS = [['today', 'Aujourd’hui'], ['tomorrow', 'Demain'], ['upcoming', 'À venir'], ['all', 'Tout']];
const PANES = Object.freeze([
  { key: 'follow', label: 'Suivi', long: 'Suivi des réservations', icon: 'clipboard-list' },
  { key: 'book', label: 'Nouvelle réservation', long: 'Nouvelle réservation', icon: 'calendar-plus' },
  { key: 'availability', label: 'Disponibilités', long: 'Disponibilités', icon: 'calendar-days' },
  { key: 'notifications', label: 'Notifications', long: 'Notifications', icon: 'bell' },
]);
const DENIED = 'Accès refusé par le serveur : ce compte n’a pas les droits Réception pour cet établissement.';
const clock = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });

function el(doc, tag, props = {}, children = []) {
  const node = doc.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined) continue;
    if (name === 'text') node.textContent = value;
    else if (name === 'dataset') Object.assign(node.dataset, value);
    else if (name in node && name !== 'list') node[name] = value;
    else node.setAttribute(name, value);
  }
  node.append(...children.filter(Boolean));
  return node;
}

function field(doc, label, input, hint) {
  return el(doc, 'label', { className: 'rmReceptionField' }, [el(doc, 'span', { text: label }), input, hint ? el(doc, 'small', { text: hint }) : null]);
}

function iconFor(doc, name) {
  const node = globalThis.lucide?.createIcon?.(name, { className: 'rmReceptionIcon' });
  if (node) node.setAttribute('aria-hidden', 'true');
  return node ?? null;
}

const fromHTML = (doc, html) => {
  const box = doc.createElement('div');
  box.innerHTML = html; // chaînes échappées par lf-guest-mentions-ui.mjs
  return box.firstElementChild;
};

export function mountReceptionSpace(root, {
  gateway, availability, engine = globalThis.ReservationEngine, mentions = null, capacity = null, today, now,
  online = () => navigator.onLine !== false, canWrite = () => true, onAction, refreshMs = 30000, onRefresh, details,
  staleMs = 120000,
}) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  let pane = 'follow';
  let filter = 'today';
  let query = '';
  let rows = [];
  let feed = [];
  let timer = null;
  let stopped = false;
  let pendingRefresh;
  let available = false;
  let lastSync = null;
  const writable = () => !stopped && available && online() && canWrite();
  const mentionsReady = () => mentions?.available === true;
  const evaluator = createSlotEvaluator({ gateway, online: () => !stopped && online(), staleMs });

  // ——— Navigation dédiée (colonne sur PC, onglets sur tablette et téléphone) ———
  const navButtons = new Map();
  const badge = el(doc, 'span', { className: 'rmReceptionCount', hidden: true, 'aria-hidden': 'true' });
  const nav = el(doc, 'nav', { className: 'rmReceptionNav', 'aria-label': 'Espace Réception' }, [el(doc, 'ul', {}, PANES.map(item => {
    const button = el(doc, 'button', { type: 'button', className: 'rmReceptionNavButton', dataset: { pane: item.key } }, [
      el(doc, 'span', { className: 'rmReceptionNavIcon' }, [iconFor(doc, item.icon), item.key === 'notifications' ? badge : null]),
      el(doc, 'span', { className: 'rmReceptionNavLabel', text: item.label }),
    ]);
    if (item.key === 'book') button.setAttribute('aria-keyshortcuts', 'Alt+N');
    navButtons.set(item.key, button);
    return el(doc, 'li', {}, [button]);
  }))]);

  const banner = el(doc, 'p', { role: 'alert', className: 'rmReceptionBanner', hidden: true });
  const offline = el(doc, 'p', { className: 'rmReceptionOffline', role: 'status', hidden: true });

  // ——— Suivi ———
  const filters = el(doc, 'div', { className: 'rmReceptionFilters rmReceptionSeg', role: 'group', 'aria-label': 'Période' },
    FILTERS.map(([value, label]) => el(doc, 'button', { type: 'button', className: 'rmReceptionSegButton', text: label, value, 'aria-pressed': String(value === filter) })));
  const search = el(doc, 'input', { type: 'search', name: 'search', placeholder: 'Nom ou chambre', autocomplete: 'off' });
  const listRoot = el(doc, 'div');
  const actionResult = el(doc, 'p', { className: 'rmReceptionResult', role: 'status' });
  const followPane = el(doc, 'section', { className: 'rmReceptionPane', dataset: { pane: 'follow' }, 'aria-labelledby': 'rmReceptionListTitle' }, [
    el(doc, 'div', { className: 'rmReceptionPaneHead' }, [el(doc, 'h2', { id: 'rmReceptionListTitle', text: 'Réservations de l’hôtel' })]),
    actionResult,
    el(doc, 'div', { className: 'rmReceptionTools' }, [filters, field(doc, 'Rechercher', search)]),
    listRoot,
  ]);

  // ——— Nouvelle réservation ———
  const input = (name, props = {}) => el(doc, 'input', { name, ...props });
  const guestsInput = input('guests', { type: 'number', min: '1', max: String(MAX_RECEPTION_GUESTS), inputMode: 'numeric', value: '2', required: true });
  const stepper = (target, label) => {
    const minus = el(doc, 'button', { type: 'button', className: 'rmReceptionStep', 'aria-label': 'Retirer un couvert' }, [iconFor(doc, 'minus') ?? '−']);
    const plus = el(doc, 'button', { type: 'button', className: 'rmReceptionStep', 'aria-label': 'Ajouter un couvert' }, [iconFor(doc, 'plus') ?? '+']);
    const bump = delta => {
      const value = Math.min(MAX_RECEPTION_GUESTS, Math.max(1, (Number(target.value) || 0) + delta));
      target.value = String(value);
      target.dispatchEvent(new Event('change', { bubbles: true }));
    };
    minus.addEventListener('click', () => bump(-1));
    plus.addEventListener('click', () => bump(1));
    return el(doc, 'div', { className: 'rmReceptionField' }, [
      el(doc, 'label', { htmlFor: target.id, text: label }),
      el(doc, 'div', { className: 'rmReceptionStepper' }, [minus, target, plus]),
    ]);
  };
  guestsInput.id = 'rmReceptionGuests';
  const dateInput = input('date', { type: 'date', value: today(), min: today(), required: true });
  const timeInput = input('time', { type: 'hidden', value: '' });
  const serviceGroup = el(doc, 'div', { className: 'rmReceptionPills', role: 'radiogroup', 'aria-label': 'Service' });
  const generalState = el(doc, 'p', { className: 'rmReceptionGeneral', role: 'status', 'aria-atomic': 'true' });
  const groupState = el(doc, 'p', { className: 'rmReceptionGroupState', 'aria-live': 'polite' });
  const slotsRoot = el(doc, 'div');
  const allergiesInput = el(doc, 'textarea', { name: 'allergies', rows: 2, maxLength: 200, placeholder: 'Ex. : arachide, gluten…' });
  const notesInput = el(doc, 'textarea', { name: 'notes', maxLength: 440, rows: 2 });
  const mentionsRoot = el(doc, 'div', { className: 'rmReceptionMentions' });
  const form = el(doc, 'form', { className: 'rmReceptionForm', noValidate: true }, [
    el(doc, 'div', { className: 'rmReceptionCols' }, [
      field(doc, 'Nom du client', input('name', { autocomplete: 'off', maxLength: 160 })),
      field(doc, 'Chambre', input('room', { required: true, autocomplete: 'off', maxLength: 40, inputMode: 'text' })),
      stepper(guestsInput, 'Couverts'),
    ]),
    el(doc, 'div', { className: 'rmReceptionCols rmReceptionCols--when' }, [
      el(doc, 'div', { className: 'rmReceptionField' }, [
        el(doc, 'label', { htmlFor: 'rmReceptionDate', text: 'Jour' }),
        el(doc, 'div', { className: 'rmReceptionDay' }, [
          Object.assign(dateInput, { id: 'rmReceptionDate' }),
          el(doc, 'button', { type: 'button', className: 'rmReceptionChip', text: 'Aujourd’hui', dataset: { day: '0' } }),
          el(doc, 'button', { type: 'button', className: 'rmReceptionChip', text: 'Demain', dataset: { day: '1' } }),
        ]),
      ]),
      el(doc, 'fieldset', { className: 'rmReceptionFieldset' }, [el(doc, 'legend', { text: 'Service' }), serviceGroup]),
    ]),
    timeInput,
    generalState,
    el(doc, 'fieldset', { className: 'rmReceptionFieldset' }, [el(doc, 'legend', { text: 'Créneaux' }), groupState, slotsRoot,
      el(doc, 'p', { className: 'rmReceptionLegend' }, [
        el(doc, 'span', { dataset: { tone: 'ok' } }), 'Disponible', el(doc, 'span', { dataset: { tone: 'full' } }), 'Complet ou chambre occupée',
        el(doc, 'span', { dataset: { tone: 'unknown' } }), 'Fermé ou à revérifier',
      ])]),
  ]);
  const extras = el(doc, 'form', { className: 'rmReceptionForm rmReceptionExtras', noValidate: true }, [
    field(doc, 'Allergies et intolérances', allergiesInput, 'Prioritaire : affiché en premier au restaurant.'),
    field(doc, 'Consignes', notesInput),
    mentionsRoot,
  ]);
  const panelRoot = el(doc, 'div', { className: 'rmReceptionAvailability' });
  const confirmButton = el(doc, 'button', { type: 'button', className: 'rmReceptionAction rmReceptionAction--primary', text: 'Confirmer la réservation', disabled: true });
  const result = el(doc, 'p', { role: 'status', className: 'rmReceptionResult' });
  const bookPane = el(doc, 'section', { className: 'rmReceptionPane', dataset: { pane: 'book' }, 'aria-labelledby': 'rmReceptionBookingTitle' }, [
    el(doc, 'div', { className: 'rmReceptionPaneHead' }, [el(doc, 'h2', { id: 'rmReceptionBookingTitle', text: 'Nouvelle réservation' })]),
    form, panelRoot, extras, el(doc, 'div', { className: 'rmReceptionActions' }, [confirmButton]), result,
  ]);

  // ——— Disponibilités ———
  const availDate = el(doc, 'input', { type: 'date', name: 'availabilityDate', value: today(), min: today(), id: 'rmReceptionAvailDate' });
  const availGuests = el(doc, 'input', { type: 'number', name: 'availabilityGuests', min: '1', max: String(MAX_RECEPTION_GUESTS), inputMode: 'numeric', placeholder: 'Tous', id: 'rmReceptionAvailGuests' });
  const availServices = el(doc, 'div', { className: 'rmReceptionAvailServices' });
  // Légende des jauges : visible seulement quand le contrat de capacité #384 répond.
  const capLegend = el(doc, 'p', { className: 'rmReceptionCapLegend', hidden: true }, [
    el(doc, 'span', { className: 'rmReceptionMeter', 'aria-hidden': 'true' }, [el(doc, 'span', { className: 'rmReceptionMeterFill' })]),
    el(doc, 'span', { text: (capacity?.label ?? 'Places libres sur tables ouvertes') + ' : état physique à l’instant indiqué, sans garantie de réservation. La compatibilité du groupe et de la chambre est vérifiée à part.' }),
  ]);
  const availPane = el(doc, 'section', { className: 'rmReceptionPane', dataset: { pane: 'availability' }, 'aria-labelledby': 'rmReceptionAvailTitle' }, [
    el(doc, 'div', { className: 'rmReceptionPaneHead' }, [el(doc, 'h2', { id: 'rmReceptionAvailTitle', text: 'Disponibilités' })]),
    el(doc, 'div', { className: 'rmReceptionTools' }, [
      field(doc, 'Jour', availDate),
      field(doc, 'Couverts', availGuests, 'Vide : état général du service.'),
    ]),
    availServices,
    capLegend,
    el(doc, 'p', { className: 'rmReceptionHint', text: 'États vérifiés par le serveur à l’instant indiqué. La confirmation revérifie toujours le créneau.' }),
  ]);

  // ——— Notifications ———
  const notesRoot = el(doc, 'div');
  const readAll = el(doc, 'button', { type: 'button', className: 'rmReceptionAction', text: 'Tout marquer comme lu', hidden: true });
  const notesPane = el(doc, 'section', { className: 'rmReceptionPane', dataset: { pane: 'notifications' }, 'aria-labelledby': 'rmReceptionNotesTitle' }, [
    el(doc, 'div', { className: 'rmReceptionPaneHead' }, [el(doc, 'h2', { id: 'rmReceptionNotesTitle', text: 'Notifications' }), readAll]),
    notesRoot,
  ]);

  const dialog = el(doc, 'dialog', { className: 'rmReceptionDialog', 'aria-labelledby': 'rmReceptionActionTitle' });
  const main = el(doc, 'div', { className: 'rmReceptionMain' }, [followPane, bookPane, availPane, notesPane]);
  root.replaceChildren(banner, offline, el(doc, 'div', { className: 'rmReceptionShell' }, [nav, main]), dialog);
  root.classList.add('rmReceptionSpace');

  function show(next, { focus = false } = {}) {
    pane = PANES.some(item => item.key === next) ? next : 'follow';
    // Maquette 37650fe : le remplissage des jauges se rejoue à chaque arrivée dans Disponibilités.
    if (pane !== 'availability') capFillKey = null;
    for (const [key, button] of navButtons) {
      if (key === pane) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    for (const section of main.children) {
      const active = section.dataset.pane === pane;
      section.hidden = !active;
    }
    if (pane === 'book') void refreshBooking();
    if (pane === 'availability') void refreshAvailability();
    if (pane === 'notifications' && writable()) void markRead(unreadIds);
    if (focus) main.querySelector(`[data-pane="${pane}"] h2`)?.focus();
  }
  for (const heading of main.querySelectorAll('h2')) heading.tabIndex = -1;
  nav.addEventListener('click', event => {
    const button = event.target.closest('button[data-pane]');
    if (button) show(button.dataset.pane, { focus: true });
  });
  const shortcut = event => {
    if (event.altKey && !event.ctrlKey && !event.metaKey && (event.key === 'n' || event.key === 'N') && !stopped && !dialog.open) {
      event.preventDefault();
      show('book', { focus: true });
    }
  };
  doc.addEventListener('keydown', shortcut);

  // ——— Suivi : liste ———
  const list = createReceptionReservationList(listRoot, {
    onAction: onAction ?? openAction, canNotify: Boolean(onAction || gateway.canNotify),
    badges: row => {
      const allergy = details ? details.decode(row.details, row.hotelRoom).allergies : '';
      const m = mentionsReady() ? mentions.entry(row.id).mentions : EMPTY_MENTIONS;
      const html = badgesHTML(m, { allergy });
      return html ? fromHTML(doc, html) : null;
    },
  });
  let unreadIds = [];
  const notes = createReceptionNotificationList(notesRoot, {
    onOpen: (reservationId, notificationId) => {
      filter = 'all';
      query = '';
      search.value = '';
      show('follow');
      paintList();
      listRoot.querySelector(`[data-reservation="${CSS.escape(reservationId)}"]`)?.scrollIntoView({ block: 'center' });
      if (writable()) void markRead([notificationId]);
    },
  });

  // ——— Nouvelle réservation : services, créneaux, vérification ———
  const adapter = createReceptionServerAdapter({ gateway, availability, today, now, online: writable });
  const panel = createReceptionAvailabilityPanel(panelRoot, slot => {
    dateInput.value = slot.date;
    selectService(serviceOf(slot.date, slot.time, engine) ?? currentService);
    timeInput.value = slot.time;
    void flow.choose(slot).then(() => paintBookingSlots());
  });
  let currentService = null;
  let bookingBoard = { key: null, result: null };
  let bookingRevision = 0;
  const slotGrid = createSlotGrid(slotsRoot, {
    label: 'Créneaux du service',
    onPick: ({ time }) => {
      if (stopped || ['confirming', 'retry'].includes(flow.state.phase)) return;
      timeInput.value = time;
      paintBookingSlots();
      void flow.update(read()).then(() => paintBookingSlots());
    },
  });
  const flow = createReceptionBookingFlow({
    adapter,
    onChange: state => {
      if (stopped) return;
      if (state.view) panel.render({ state: state.view.state }, state.view.alternatives);
      else panel.render({ state: 'invalid' }, []);
      panelRoot.hidden = !state.view || state.phase === 'idle' || (state.phase === 'invalid' && !timeInput.value);
      syncControls(state);
      if (state.phase === 'denied') fail({ code: '42501' });
      else if (state.phase === 'retry') result.textContent = 'Confirmation à vérifier. Réessayez avec la même saisie.';
      else if (state.phase === 'invalid' && timeInput.value) result.textContent = Object.values(state.errors).join(' ');
      else if (state.phase !== 'confirmed') result.textContent = '';
    },
  });

  const read = () => ({ ...Object.fromEntries(new FormData(form)), ...Object.fromEntries(new FormData(extras)) });

  function selectService(key) {
    currentService = key;
    for (const radio of serviceGroup.querySelectorAll('input')) radio.checked = radio.value === key;
    delete serviceGroup.dataset.signature;
  }

  function paintServices() {
    const date = dateInput.value;
    for (const chip of form.querySelectorAll('[data-day]')) chip.setAttribute('aria-pressed', String(addDays(today(), Number(chip.dataset.day)) === date));
    const services = servicesForDate(date, engine);
    if (!services.some(s => s.key === currentService && s.enabled)) {
      currentService = defaultServiceKey({ date, engine, availability, today: today(), now: now() });
    }
    // Reconstruit seulement si les services ou la sélection changent (pointeur et focus conservés).
    const signature = JSON.stringify([date, currentService, services]);
    if (serviceGroup.dataset.signature === signature) return;
    serviceGroup.dataset.signature = signature;
    serviceGroup.replaceChildren(...services.map(service => {
      const radio = el(doc, 'input', { type: 'radio', name: 'service', value: service.key, checked: service.key === currentService, disabled: !service.enabled });
      return el(doc, 'label', { className: 'rmReceptionPill' }, [radio, el(doc, 'span', {}, [
        iconFor(doc, service.icon), el(doc, 'span', { text: service.label }),
        el(doc, 'small', { text: service.enabled ? service.start + '–' + service.end : 'Fermé' }),
      ])]);
    }));
  }

  function bookingTimes() {
    return serviceSlots({ date: dateInput.value, service: currentService, engine, availability, today: today(), now: now() });
  }

  function paintBookingSlots() {
    const times = bookingTimes();
    const room = String(read().room ?? '').trim();
    const stale = evaluator.isStale(bookingBoard.result);
    const group = bookingRoomSummary({room, result:bookingBoard.result, stale, online:online()});
    const waiting = group.state === 'room_required';
    const waitingSlots = waiting ? {slots:times.map(time=>({time,state:'room_required'}))} : null;
    const pending = !waiting && !bookingBoard.result && online() && available;
    slotGrid.render({ times, result: waitingSlots ?? bookingBoard.result, stale: !waiting && stale, selected: timeInput.value || null, pending });
    const service = servicesForDate(dateInput.value, engine).find(s => s.key === currentService);
    generalState.dataset.state = !service?.enabled ? 'closed' : group.state;
    generalState.textContent = !service?.enabled
      ? 'Service fermé ce jour.'
      : !times.length ? service.label + ' · ' + service.start + '–' + service.end + ' — plus aucun créneau à venir.'
      : service.label + ' · ' + service.start + '–' + service.end + ' — ' + (waiting ? group.label : 'Vérification pour la chambre : ' + group.label)
        + (!waiting && bookingBoard.result && !stale ? ' Vérifié à ' + clock.format(bookingBoard.result.at) + '.' : '');
    const guests = Number(guestsInput.value);
    groupState.textContent = !times.length || waiting ? '' : !bookingBoard.result
      ? group.label
      : 'Pour ' + guests + ' couvert' + (guests > 1 ? 's' : '') + (bookingBoard.result.room ? ', chambre ' + bookingBoard.result.room : '') + ' : '
        + (group.state === 'open' ? group.available + ' créneau' + (group.available > 1 ? 'x compatibles' : ' compatible') + '.' : group.label);
  }

  async function refreshBooking({ force = false } = {}) {
    if (stopped || pane !== 'book') return;
    paintServices();
    const times = bookingTimes();
    if (timeInput.value && !times.includes(timeInput.value)) {
      timeInput.value = '';
      void flow.reset();
    }
    const values = read();
    const guests = Number(values.guests);
    const room = String(values.room ?? '').trim();
    const key = JSON.stringify([dateInput.value, currentService, guests, room]);
    const sameKey = bookingBoard.key === key;
    if (!sameKey) { ++bookingRevision; bookingBoard = {key,result:null}; }
    paintBookingSlots();
    // The existing hotel RPC confirms a synthetic hold in a rolled-back transaction. An empty
    // room always fails ROOM_REQUIRED: don't make a second, misleading general probe.
    if (!room || !times.length || !online() || !available) return;
    const fresh = !evaluator.isStale(bookingBoard.result);
    if (sameKey && fresh && !force) return;
    const version = ++bookingRevision;
    try {
      const validGuests = Number.isInteger(guests) && guests >= 1 && guests <= MAX_RECEPTION_GUESTS;
      const group = validGuests ? await evaluator.evaluate({ date: dateInput.value, times, guests, room }) : null;
      if (stopped || version !== bookingRevision) return;
      bookingBoard = {key,result:group};
    } catch (error) {
      if (stopped || version !== bookingRevision) return;
      if (isForbidden(error)) { fail(error); return; }
    }
    paintBookingSlots();
  }

  form.addEventListener('submit', event => event.preventDefault());
  extras.addEventListener('submit', event => event.preventDefault());
  serviceGroup.addEventListener('change', event => {
    if (event.target.name !== 'service') return;
    currentService = event.target.value;
    timeInput.value = '';
    void flow.reset();
    void refreshBooking();
  });
  form.addEventListener('click', event => {
    const chip = event.target.closest('[data-day]');
    if (!chip) return;
    dateInput.value = addDays(today(), Number(chip.dataset.day));
    dateInput.dispatchEvent(new Event('change', { bubbles: true }));
  });
  let typing = null;
  form.addEventListener('input', event => {
    if (event.target === dateInput || event.target.type === 'radio') return;
    confirmButton.disabled = true;
    clearTimeout(typing);
    typing = setTimeout(() => form.dispatchEvent(new Event('change')), 600);
  });
  form.addEventListener('change', event => {
    clearTimeout(typing);
    if (event.target?.name === 'service') return;
    if (dateInput.value && dateInput.value < today()) dateInput.value = today();
    void refreshBooking().then(() => {
      if (timeInput.value) return flow.update(read()).then(() => paintBookingSlots());
    });
  });
  const amend = () => { if (timeInput.value) flow.amend(read()); };
  extras.addEventListener('input', amend);
  extras.addEventListener('change', amend);

  const mentionsNote = () => (mentionsReady() ? '' : mentions?.reason ?? 'Mentions client non enregistrables : contrat serveur en attente d’activation.');
  function paintMentions(target, value, prefix) {
    const node = fromHTML(doc, mentionsFieldsetHTML(value, { idPrefix: prefix, disabled: !mentionsReady() || !writable(), note: mentionsNote() }));
    target.replaceChildren(node);
    bindMentionsFieldset(node);
    return node;
  }
  paintMentions(mentionsRoot, EMPTY_MENTIONS, 'rmReceptionNew');

  confirmButton.addEventListener('click', async () => {
    const chosen = readMentionsFieldset(mentionsRoot);
    const canPersistMentions = mentionsReady();
    amend();
    const state = await flow.confirm();
    if (stopped) return;
    if (state.phase === 'confirmed') {
      const time = state.reservation?.time ?? state.request?.time;
      let message = 'Réservation confirmée' + (time ? ' pour ' + time : '') + '.';
      if (hasMentions(chosen)) {
        let saved = false;
        if (canPersistMentions && mentionsReady() && typeof state.reservation?.id === 'string' && state.reservation.id) try { await mentions.write(state.reservation.id, EMPTY_MENTIONS, chosen, 0); saved = true; }
        catch (error) { if (stopped) return; if (isForbidden(error)) { fail(error); return; } }
        if (!saved) message += ' Informations client non confirmées. Vérifiez la fiche de la réservation.';
      }
      if (stopped) return;
      form.reset();
      extras.reset();
      dateInput.value = today();
      timeInput.value = '';
      guestsInput.value = '2';
      paintMentions(mentionsRoot, EMPTY_MENTIONS, 'rmReceptionNew');
      await flow.reset();
      if (stopped) return;
      bookingBoard = { key: null, result: null, general: null };
      result.textContent = message;
      await refreshAfterMutation();
      if (stopped) return;
      void refreshBooking({ force: true });
    } else if (state.phase === 'unavailable') {
      // Créneau pris entre-temps depuis un autre poste : la grille est revérifiée.
      void refreshBooking({ force: true });
    }
  });

  function syncControls(state = flow.state) {
    const confirming = ['confirming', 'retry'].includes(state.phase);
    for (const target of [form, extras]) {
      target.setAttribute('aria-busy', String(confirming));
      for (const control of target.elements) if (control.type !== 'hidden' && !control.closest('[data-lfx-mentions]')) control.disabled = confirming || stopped;
    }
    for (const control of mentionsRoot.querySelectorAll('button, input')) control.disabled = confirming || !mentionsReady() || !writable();
    readAll.disabled = !writable();
    confirmButton.disabled = !writable() || !['ready', 'retry'].includes(state.phase);
    confirmButton.textContent = state.phase === 'retry' ? 'Réessayer la confirmation' : 'Confirmer la réservation';
  }

  // ——— Disponibilités ———
  let availBoard = { key: null, results: new Map() };
  let availRevision = 0;
  let availPending = null;
  // Capacité physique : par jour seulement (le nombre de couverts ne la change jamais).
  let capBoard = { date: null, result: null };
  let capRevision = 0;
  let capPending = null;
  let capFillKey = null;
  const capacityOn = () => Boolean(capacity) && capacity.active === true;
  const availabilityKey = () => JSON.stringify([availDate.value || today(), Number(availGuests.value) || 1]);
  const availGrids = new Map();
  function paintAvailability() {
    const date = availDate.value || today();
    const guests = Number(availGuests.value) || null;
    const services = servicesForDate(date, engine);
    if (availServices.childElementCount !== services.length) {
      availServices.replaceChildren(...services.map(service => {
        const head = el(doc, 'div', { className: 'rmReceptionAvailHead' }, [el(doc, 'h3', {}, [iconFor(doc, service.icon), el(doc, 'span', { text: service.label })]), el(doc, 'p', { className: 'rmReceptionAvailHours' })]);
        const summary = el(doc, 'p', { className: 'rmReceptionGeneral', role: 'status' });
        const gridRoot = el(doc, 'div');
        const card = el(doc, 'section', { className: 'rmReceptionAvailCard', dataset: { service: service.key } }, [head, summary, gridRoot]);
        availGrids.set(service.key, createSlotGrid(gridRoot, {
          label: 'Créneaux ' + service.label.toLowerCase(),
          actionLabel: 'Réserver',
          onPick: ({ time, state }) => {
            const current = availBoard.results.get(service.key);
            if (state !== 'available' || !writable() || availBoard.key !== availabilityKey() || evaluator.isStale(current)
                || !current?.slots.some(slot => slot.time === time && slot.state === 'available')) return;
            dateInput.value = availDate.value || today();
            guestsInput.value = String(Number(availGuests.value) || Number(guestsInput.value) || 2);
            currentService = service.key;
            timeInput.value = time;
            show('book', { focus: true });
            void refreshBooking().then(() => flow.update(read())).then(() => paintBookingSlots());
          },
        }));
        return card;
      }));
    }
    const capReady = capacityOn() && capBoard.date === date && Boolean(capBoard.result);
    const seats = capacityOn() ? time => (capReady ? capacity.entry(capBoard.result, time) : null) : null;
    // Ouverture ou changement de jour : remplissage 720 ms, 35 ms par ligne, tous services confondus.
    let fillFrom = capReady && capFillKey !== date ? 0 : null;
    if (fillFrom !== null) capFillKey = date;
    capLegend.hidden = !capReady;
    for (const service of services) {
      const card = availServices.querySelector(`[data-service="${service.key}"]`);
      card.querySelector('.rmReceptionAvailHours').textContent = service.enabled ? service.start + '–' + service.end : 'Fermé ce jour';
      const times = serviceSlots({ date, service: service.key, engine, availability, today: today(), now: now() });
      const found = availBoard.key === availabilityKey() ? availBoard.results.get(service.key) ?? null : null;
      const stale = evaluator.isStale(found);
      const summary = serviceSummary(found?.slots ?? [], { stale });
      const line = card.querySelector('.rmReceptionGeneral');
      line.dataset.state = !service.enabled ? 'closed' : !times.length ? 'closed' : found ? summary.state : 'stale';
      line.textContent = !service.enabled ? 'Service fermé ce jour.' : !times.length ? 'Plus aucun créneau à venir pour ce service.'
        : (guests ? 'Pour ' + guests + ' couvert' + (guests > 1 ? 's' : '') + ' : ' : 'État général : ')
          + (found ? summary.label : online() ? 'vérification…' : 'à revérifier hors connexion.')
          + (found && !stale ? ' Vérifié à ' + clock.format(found.at) + '.' : '');
      const grid = availGrids.get(service.key);
      grid.render({ times, result: found, stale, selected: undefined, pending: !found && online() && available, capacity: seats, fill: fillFrom });
      if (fillFrom !== null) fillFrom += grid.meters;
    }
  }

  async function refreshAvailability({ force = false } = {}) {
    if (stopped || pane !== 'availability') return;
    if (availDate.value && availDate.value < today()) availDate.value = today();
    const date = availDate.value || today();
    const guests = Number(availGuests.value) || 1;
    const key = JSON.stringify([date, guests]);
    if (availBoard.key !== key) { ++availRevision; availBoard = { key, results: new Map() }; }
    if (capBoard.date !== date) { ++capRevision; capBoard = { date, result: null }; }
    paintAvailability();
    if (!online() || !available) return;
    const capacityTask = refreshCapacity({ force });
    const stale = [...availBoard.results.values()].some(found => evaluator.isStale(found)) || availBoard.results.size === 0;
    if (!stale && !force) return capacityTask;
    const requests = servicesForDate(date, engine).filter(s => s.enabled).map(service =>
      [service.key, serviceSlots({ date, service: service.key, engine, availability, today: today(), now: now() })]);
    const requestKey = JSON.stringify([key, requests]);
    if (availPending?.key === requestKey && availPending.version === availRevision) return availPending.task;
    const version = ++availRevision;
    const isCurrent = () => !stopped && online() && available && pane === 'availability' && version === availRevision && key === availabilityKey();
    const task = (async () => {
      try {
        const results = await Promise.all(requests.map(async ([service, times]) =>
          [service, times.length ? await evaluator.evaluate({ date, times, guests, room: '' }) : null]));
        if (!isCurrent()) return;
        availBoard = { key, results: new Map(results.filter(([, found]) => found)) };
      } catch (error) {
        if (!isCurrent()) return;
        if (isForbidden(error)) { fail(error); return; }
      }
      paintAvailability();
      await capacityTask;
    })();
    availPending = { key: requestKey, version, task };
    try { await task; }
    finally { if (availPending?.task === task) availPending = null; }
  }

  // Jauges #384 : lecture agrégée par lots de 8 instants ; une réponse obsolète (autre jour, autre
  // demande plus récente, espace quitté) est ignorée. Une erreur réseau ne crée aucun chiffre.
  async function refreshCapacity({ force = false } = {}) {
    if (!capacity || capacity.active === false || stopped || pane !== 'availability' || !online() || !available) return;
    const date = availDate.value || today();
    if (!force && capBoard.date === date && !capacity.shouldRefresh(capBoard.result)) return;
    const times = servicesForDate(date, engine).filter(s => s.enabled)
      .flatMap(service => serviceSlots({ date, service: service.key, engine, availability, today: today(), now: now() }));
    if (!times.length) return;
    const key = JSON.stringify([date, times]);
    // The date input, hours event and initial load can request the same data in one turn.
    // Share that read; otherwise a later duplicate failure can invalidate a valid earlier result.
    if (capPending?.key === key && capPending.version === capRevision) return capPending.task;
    const version = ++capRevision;
    const isCurrent = () => !stopped && online() && available && pane === 'availability' && version === capRevision && (availDate.value || today()) === date;
    const task = (async () => {
      try {
        const found = await capacity.read({ date, times });
        if (!isCurrent()) return;
        capBoard = { date, result: found };
      } catch {
        if (!isCurrent()) return;
      }
      paintAvailability();
    })();
    capPending = { key, version, task };
    try { await task; }
    finally { if (capPending?.task === task) capPending = null; }
  }
  availDate.addEventListener('change', () => void refreshAvailability());
  // Jour en jauges : la capacité ne dépend pas des couverts ; seuls les verdicts sont revérifiés.
  let availTyping = null;
  availGuests.addEventListener('input', () => {
    clearTimeout(availTyping);
    if (availBoard.key !== availabilityKey()) { ++availRevision; availBoard = { key: availabilityKey(), results: new Map() }; paintAvailability(); }
    availTyping = setTimeout(() => void refreshAvailability(), 500);
  });
  availGuests.addEventListener('change', () => { clearTimeout(availTyping); void refreshAvailability(); });

  // ——— Suivi : filtres et actions ———
  filters.addEventListener('click', event => {
    const button = event.target.closest('button[value]');
    if (!button) return;
    filter = button.value;
    paintList();
  });
  search.addEventListener('input', () => { query = search.value; paintList(); });
  readAll.addEventListener('click', () => { if (writable()) void markRead(unreadIds); });

  async function markRead(ids) {
    if (!ids.length) return;
    try { await gateway.markRead(ids); await refreshAfterMutation(); }
    catch (error) { fail(error); }
  }

  function openAction(kind, id, trigger) {
    const row = rows.find(row => row.id === id);
    if (!writable() || !row?.editVersion || dialog.open) return;
    const editing = kind === 'edit';
    const previousDetails = editing && details ? details.decode(row.details, row.hotelRoom) : null;
    const mentionEntry = editing && mentionsReady() ? mentions.entry(row.id) : null;
    const previousMentions = mentionEntry?.mentions ?? EMPTY_MENTIONS;
    const mentionsRevision = mentionEntry?.known ? mentionEntry.revision : null;
    const title = editing ? 'Modifier la réservation' : kind === 'cancel' ? 'Annuler la réservation' : 'Prévenir le restaurant';
    const fields = [];
    let editDate, editTime, editGuests, editService, editGrid, editBoard = null, editRevision = 0;
    const editServices = el(doc, 'div', { className: 'rmReceptionPills', role: 'radiogroup', 'aria-label': 'Service' });
    const editSlotsRoot = el(doc, 'div');
    const editState = el(doc, 'p', { className: 'rmReceptionGroupState', 'aria-live': 'polite' });
    const mentionsBox = el(doc, 'div', { className: 'rmReceptionMentions' });
    if (editing) {
      editDate = input('date', { type: 'date', value: row.date, min: row.date < today() ? row.date : today() });
      editTime = input('time', { type: 'hidden', value: row.time });
      editGuests = input('guests', { type: 'number', value: String(row.guests), min: '1', max: String(MAX_RECEPTION_GUESTS), inputMode: 'numeric' });
      editService = serviceOf(row.date, row.time, engine) ?? 'dinner';
      fields.push(
        el(doc, 'div', { className: 'rmReceptionCols' }, [
          field(doc, 'Chambre', input('room', { value: row.hotelRoom ?? '', maxLength: 40 })),
          field(doc, 'Nom du client', input('name', { value: row.client ?? '', maxLength: 160 })),
          field(doc, 'Couverts', editGuests),
        ]),
        el(doc, 'div', { className: 'rmReceptionCols rmReceptionCols--when' }, [
          field(doc, 'Jour', editDate),
          el(doc, 'fieldset', { className: 'rmReceptionFieldset' }, [el(doc, 'legend', { text: 'Service' }), editServices]),
        ]),
        editTime,
        el(doc, 'fieldset', { className: 'rmReceptionFieldset' }, [el(doc, 'legend', { text: 'Créneau' }), editState, editSlotsRoot]),
      );
      if (previousDetails) {
        fields.push(field(doc, 'Allergies', el(doc, 'textarea', { name: 'allergies', rows: 2, maxLength: 200, value: previousDetails.allergies })),
          field(doc, 'Consignes', el(doc, 'textarea', { name: 'notes', rows: 2, value: previousDetails.notes })));
      }
      fields.push(mentionsBox);
    } else fields.push(el(doc, 'p', { text: row.client + (row.hotelRoom ? ' · chambre ' + row.hotelRoom : '') + ' · ' + formatDay(row.date) + ' ' + row.time }));
    const feedback = el(doc, 'p', { role: 'alert', className: 'rmReceptionResult' });
    const close = el(doc, 'button', { type: 'button', className: 'rmReceptionAction', text: 'Retour' });
    const save = el(doc, 'button', { type: 'submit', className: 'rmReceptionAction rmReceptionAction--primary' + (kind === 'cancel' ? ' rmReceptionAction--danger' : ''), text: editing ? 'Enregistrer' : 'Confirmer' });
    const edit = el(doc, 'form', { className: 'rmReceptionEdit' }, [
      el(doc, 'h2', { id: 'rmReceptionActionTitle', text: title }), ...fields, feedback,
      el(doc, 'div', { className: 'rmReceptionActions' }, [close, save]),
    ]);
    if (editing) {
      paintMentions(mentionsBox, previousMentions, 'rmReceptionEdit');
      const times = () => {
        const list = serviceSlots({ date: editDate.value, service: editService, engine, availability, today: today(), now: now() });
        // L'horaire actuel reste proposé même s'il est passé ou hors pas de 15 min.
        if (editDate.value === row.date && serviceOf(row.date, row.time, engine) === editService && !list.includes(row.time)) list.push(row.time);
        return list.sort();
      };
      const paintEdit = () => {
        const services = servicesForDate(editDate.value, engine);
        if (!services.some(s => s.key === editService && (s.enabled || editDate.value === row.date))) editService = services.find(s => s.enabled)?.key ?? editService;
        editServices.replaceChildren(...services.map(service => el(doc, 'label', { className: 'rmReceptionPill' }, [
          el(doc, 'input', { type: 'radio', name: 'editService', value: service.key, checked: service.key === editService, disabled: !service.enabled }),
          el(doc, 'span', {}, [el(doc, 'span', { text: service.label }), el(doc, 'small', { text: service.enabled ? service.start + '–' + service.end : 'Fermé' })]),
        ])));
        const current = editDate.value === row.date && editTime.value === row.time;
        const slots = editGrid.render({ times: times(), result: editBoard, stale: evaluator.isStale(editBoard), selected: editTime.value || null, pending: !editBoard && online() });
        const own = editSlotsRoot.querySelector(`[data-time="${CSS.escape(row.time)}"]`);
        if (own && editDate.value === row.date) {
          own.disabled = false;
          own.dataset.state = 'current';
          own.querySelector('small').textContent = 'Horaire actuel';
          own.setAttribute('aria-label', row.time + ' — Horaire actuel');
        }
        editState.textContent = current ? 'Horaire actuel conservé.' : !editTime.value ? 'Choisissez un créneau.'
          : 'Créneau ' + editTime.value + ' : ' + (slots.find(s => s.time === editTime.value)?.state === 'available' ? 'disponible' : 'à confirmer') + '. Vérification finale à l’enregistrement.';
      };
      editGrid = createSlotGrid(editSlotsRoot, { label: 'Créneaux du service', onPick: ({ time }) => { editTime.value = time; paintEdit(); } });
      const refreshEdit = async () => {
        paintEdit();
        const version = ++editRevision;
        const guests = Number(editGuests.value);
        if (!online() || !Number.isInteger(guests) || guests < 1) return;
        try {
          // Chambre non transmise : la réservation modifiée occupe déjà sa chambre ; le serveur
          // revérifie le conflit de chambre et la capacité à l'enregistrement.
          const found = await evaluator.evaluate({ date: editDate.value, times: times(), guests, room: '' });
          if (version === editRevision && dialog.open) { editBoard = found; paintEdit(); }
        } catch (error) { if (isForbidden(error)) { dialog.close(); fail(error); } }
      };
      editServices.addEventListener('change', event => { editService = event.target.value; editTime.value = ''; editBoard = null; void refreshEdit(); });
      editDate.addEventListener('change', () => { editTime.value = editDate.value === row.date ? row.time : ''; editBoard = null; void refreshEdit(); });
      editGuests.addEventListener('change', () => { editBoard = null; void refreshEdit(); });
      void refreshEdit();
    }
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => (trigger?.isConnected ? trigger : search).focus(), { once: true });
    edit.addEventListener('submit', async event => {
      event.preventDefault();
      if (!writable() || save.disabled) return;
      const values = Object.fromEntries(new FormData(edit));
      const request = editing ? receptionBookingRequest(values) : null;
      if (request && !request.ok) { feedback.textContent = Object.values(request.errors).join(' '); return; }
      const nextMentions = editing ? readMentionsFieldset(mentionsBox) : previousMentions;
      const canPersistMentions = mentionsReady();
      const mentionsChanged = editing && JSON.stringify(normalizeMentions(nextMentions)) !== JSON.stringify(normalizeMentions(previousMentions));
      const recordChanged = !editing || ['room', 'name', 'guests', 'date', 'time'].some(key => String(values[key] ?? '') !== String(({ room: row.hotelRoom, name: row.client, guests: row.guests, date: row.date, time: row.time })[key] ?? ''))
        || (previousDetails && (previousDetails.notes !== values.notes || previousDetails.allergies !== values.allergies));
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
        if (recordChanged || !mentionsChanged) await gateway.manage(kind, row, request?.request);
        if (stopped || !dialog.open || !dialog.contains(edit)) return;
        let message = editing ? 'Réservation modifiée.' : kind === 'cancel' ? 'Réservation annulée.' : 'Restaurant prévenu.';
        if (mentionsChanged && (!canPersistMentions || !mentionsReady())) {
          const label = hasMentions(nextMentions) ? 'saisie des mentions' : 'effacement des mentions';
          const warning = 'Informations client non confirmées : ' + label + '. Vérifiez la fiche de la réservation.';
          if (!recordChanged) { feedback.textContent = warning; return; }
          message += ' ' + warning;
        } else if (mentionsChanged) {
          try { await mentions.write(row.id, previousMentions, nextMentions, mentionsRevision); if (!recordChanged) message = 'Mentions client enregistrées.'; }
          catch (error) {
            if (stopped || !dialog.open || !dialog.contains(edit)) return;
            if (isForbidden(error)) { dialog.close(); fail(error); return; }
            if (!recordChanged) {
              feedback.textContent = error?.code === 'RM001' ? 'Les mentions ont été modifiées sur un autre poste. Rouvrez la réservation.' : 'Mentions client non enregistrées. Réessayez.';
              if (error?.code === 'RM001') await refresh();
              return;
            }
            message += error?.code === 'RM001' ? ' Mentions modifiées ailleurs entre-temps : non enregistrées.' : ' Mentions client non enregistrées.';
          }
        }
        if (stopped || !dialog.open || !dialog.contains(edit)) return;
        dialog.close();
        actionResult.textContent = message;
        await refreshAfterMutation();
      } catch (error) {
        if (stopped || !dialog.open || !dialog.contains(edit)) return;
        if (isForbidden(error)) { dialog.close(); fail(error); return; }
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
    list.render(rows, { filter, query, today: today(), serviceOf: time => (time < '16:00' ? 'Déjeuner' : 'Dîner') });
    list.setWritable(writable());
  }

  function paintBadge(count) {
    badge.hidden = count === 0;
    badge.textContent = count > 99 ? '99+' : String(count);
    const button = navButtons.get('notifications');
    button.setAttribute('aria-label', 'Notifications' + (count ? ', ' + count + ' non lue' + (count > 1 ? 's' : '') : ''));
  }

  function paintOffline() {
    const off = !stopped && !online();
    offline.hidden = !off;
    offline.textContent = off ? 'Hors connexion : consultation seule. Création, modification et annulation reprendront au retour du réseau'
      + (lastSync ? ' (dernière synchronisation ' + clock.format(lastSync) + ').' : '.') : '';
    root.classList.toggle('rmReceptionSpace--offline', off);
  }

  function fail(error) {
    banner.hidden = false;
    banner.textContent = isForbidden(error) ? DENIED : error?.code === 'RECEPTION_SERVER_MISSING' ? error.message : 'Données Réception non actualisées. Nouvel essai automatique.';
    if (isForbidden(error)) {
      rows = [];
      feed = [];
      query = '';
      search.value = '';
      paintList();
      notes.render([]);
      paintBadge(0);
      form.reset();
      extras.reset();
      paintMentions(mentionsRoot, EMPTY_MENTIONS, 'rmReceptionNew');
      panelRoot.replaceChildren();
      slotsRoot.replaceChildren();
      availServices.replaceChildren();
      generalState.textContent = '';
      groupState.textContent = '';
      readAll.hidden = true;
      result.textContent = '';
      actionResult.textContent = '';
      stop();
    }
  }

  async function load() {
    if (stopped || !online()) return;
    try {
      const [reservations, nextFeed] = await Promise.all([gateway.reservations(), gateway.notifications()]);
      if (stopped) return;
      if (mentions) {
        try { await mentions.load(reservations.map(row => row.id)); }
        catch (error) { if (isForbidden(error)) throw error; }
      }
      if (stopped) return;
      rows = reservations;
      feed = nextFeed;
      lastSync = Date.now();
      const firstLoad = !available;
      available = true;
      banner.hidden = true;
      paintList();
      const view = notes.render(feed);
      unreadIds = view.items.filter(item => !item.read).map(item => item.id);
      readAll.hidden = unreadIds.length === 0;
      paintBadge(receptionNotifications(feed).unread);
      if (firstLoad) paintMentions(mentionsRoot, readMentionsFieldset(mentionsRoot), 'rmReceptionNew');
      syncControls();
      paintOffline();
      onRefresh?.();
      if (pane === 'book') await refreshBooking({ force: firstLoad });
      if (pane === 'availability') await refreshAvailability({ force: firstLoad });
      if (pane === 'notifications' && unreadIds.length && writable()) void markRead(unreadIds);
      if (firstLoad && timeInput.value) await flow.update(read());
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
    doc.removeEventListener('keydown', shortcut);
    win?.removeEventListener('restomanager:hours', onHours);
    if (dialog.open) dialog.close();
    for (const node of root.querySelectorAll('button, input, textarea')) node.disabled = true;
    for (const button of navButtons.values()) button.disabled = false;
  }

  const onHours = () => {
    if (stopped) return;
    if (pane === 'book') void refreshBooking();
    if (pane === 'availability') void refreshAvailability();
  };
  win?.addEventListener('restomanager:hours', onHours);

  show('follow');
  paintServices();
  const ready = refresh();
  if (!stopped && refreshMs > 0) timer = setInterval(refresh, refreshMs);
  return {
    ready,
    refresh,
    show,
    get pane() { return pane; },
    // À appeler sur les événements online/offline du shell : consultation conservée, écritures coupées.
    setOnline() {
      if (stopped) return;
      if (!online()) { available = false; ++availRevision; ++capRevision; }
      list.setWritable(writable());
      syncControls();
      paintOffline();
      if (pane === 'book') paintBookingSlots();
      if (pane === 'availability') paintAvailability();
      if (timeInput.value && (!online() || available)) void flow.update(read());
      if (online()) return refresh();
    },
    isDirty: () => !stopped && (dialog.open || Boolean(form.elements.room.value || form.elements.name.value || timeInput.value || notesInput.value || allergiesInput.value || hasMentions(readMentionsFieldset(mentionsRoot)))),
    discardDraft() {
      if (dialog.open) dialog.close();
      form.reset();
      extras.reset();
      paintMentions(mentionsRoot, EMPTY_MENTIONS, 'rmReceptionNew');
      dateInput.value = today();
      timeInput.value = '';
      flow.reset();
    },
    destroy() { stop(); rows = []; root.replaceChildren(); },
  };
}
