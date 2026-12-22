// Reception follow-up (#360): hotel-guest reservations grouped by day and service.
// Presentation only. Rows come from the server feed already limited to the Reception role
// and its establishment; this module never reads tables, ranks or merges, and never writes.

const STATUS = Object.freeze({
  reserved: 'Confirmée',
  confirmed: 'Confirmée',
  late: 'Arrivée attendue',
  arrived: 'Arrivée au restaurant',
  seated: 'Arrivée au restaurant',
  completed: 'Terminée',
  released: 'Terminée',
  departed: 'Terminée',
  cancelled: 'Annulée',
  no_show: 'Non présentée',
});

// Mirrors the actions the existing Reception screen allows before installation
// (service-v3-reservations.js). The server remains the authority on every action.
const EDITABLE = new Set(['reserved', 'confirmed', 'late']);
const ACTIVE = new Set(['reserved', 'confirmed', 'late', 'arrived', 'seated']);

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

const fold = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

export function addDays(date, days) {
  const value = new Date(date + 'T12:00:00Z');
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function defaultService(time) {
  return time < '16:00' ? 'Midi' : 'Soir';
}

function inFilter(date, filter, today) {
  if (filter === 'today') return date === today;
  if (filter === 'tomorrow') return date === addDays(today, 1);
  if (filter === 'upcoming') return date >= today;
  return true;
}

export function receptionReservation(row) {
  if (!row || typeof row.id !== 'string' || !DAY.test(row.date) || !TIME.test(row.time)) return null;
  if (row.type && row.type !== 'hotel') return null;
  const status = Object.hasOwn(STATUS, row.status) ? row.status : null;
  if (!status) return null;
  const guests = Number(row.guests);
  return {
    id: row.id,
    name: String(row.client ?? '').trim() || 'Client de l’hôtel',
    room: String(row.hotelRoom ?? '').trim(),
    guests: Number.isInteger(guests) && guests > 0 ? guests : null,
    date: row.date,
    time: row.time,
    status,
    statusLabel: row.timeChangedByRestaurant && EDITABLE.has(status) ? 'Heure modifiée par le restaurant' : STATUS[status],
    timeChanged: Boolean(row.timeChangedByRestaurant && EDITABLE.has(status)),
    active: ACTIVE.has(status),
    canEdit: EDITABLE.has(status),
    canCancel: EDITABLE.has(status),
    canNotify: ACTIVE.has(status),
  };
}

export function receptionReservationsView(rows, { filter = 'today', query = '', today, serviceOf = defaultService } = {}) {
  if (!DAY.test(today ?? '')) throw new TypeError('today must be YYYY-MM-DD');
  const needle = fold(query);
  const groups = new Map();
  let count = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    const item = receptionReservation(row);
    if (!item || !inFilter(item.date, filter, today)) continue;
    if (needle && !fold(item.name).includes(needle) && !fold(item.room).includes(needle)) continue;
    const service = serviceOf(item.time, item.date);
    const key = item.date + '|' + service;
    if (!groups.has(key)) groups.set(key, { date: item.date, service, items: [] });
    groups.get(key).items.push(item);
    count++;
  }
  const order = [...groups.values()].sort((a, b) => a.date.localeCompare(b.date) || a.items[0].time.localeCompare(b.items[0].time));
  for (const group of order) group.items.sort((a, b) => a.time.localeCompare(b.time) || Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, 'fr'));
  return { count, groups: order };
}

const dayLabel = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
export const formatDay = date => dayLabel.format(new Date(date + 'T12:00:00Z'));

// `badges(row)` (facultatif) renvoie un nœud d'informations client (allergies en premier, puis
// VIP, Habitué, occasion) construit par l'hôte à partir des données serveur ; aucune table.
export function createReceptionReservationList(root, { onAction, canNotify = true, badges = null } = {}) {
  const doc = root.ownerDocument;
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  status.className = 'rmReceptionListStatus';
  const list = doc.createElement('div');
  list.className = 'rmReceptionList';
  root.replaceChildren(status, list);
  let writable = true;
  let last = null;
  let byId = new Map();

  function action(label, kind, item) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'rmReceptionAction' + (kind === 'cancel' ? ' rmReceptionAction--danger' : '');
    button.dataset.action = kind;
    button.textContent = label;
    button.setAttribute('aria-label', label + ' · ' + item.name + (item.room ? ', chambre ' + item.room : ''));
    button.disabled = !writable;
    button.addEventListener('click', () => { if (writable) onAction?.(kind, item.id, button); });
    return button;
  }

  function paint() {
    if (!last) return;
    const { view } = last;
    status.textContent = view.count ? view.count + ' réservation' + (view.count > 1 ? 's' : '') : 'Aucune réservation pour ce filtre.';
    list.replaceChildren(...view.groups.map(group => {
      const section = doc.createElement('section');
      section.className = 'rmReceptionGroup';
      const title = doc.createElement('h3');
      title.textContent = formatDay(group.date) + ' · ' + group.service;
      const items = doc.createElement('ul');
      items.replaceChildren(...group.items.map(item => {
        const li = doc.createElement('li');
        li.className = 'rmReceptionCard' + (item.active ? '' : ' rmReceptionCard--inactive');
        li.dataset.reservation = item.id;
        li.dataset.status = item.timeChanged ? 'time_changed' : item.status;
        const head = doc.createElement('p');
        head.className = 'rmReceptionCardHead';
        const time = doc.createElement('strong');
        time.textContent = item.time;
        const name = doc.createElement('span');
        name.textContent = item.name;
        head.append(time, name);
        const meta = doc.createElement('p');
        meta.className = 'rmReceptionCardMeta';
        meta.textContent = [item.room ? 'Chambre ' + item.room : null, item.guests ? item.guests + ' couvert' + (item.guests > 1 ? 's' : '') : null].filter(Boolean).join(' · ');
        const badge = doc.createElement('span');
        badge.className = 'rmReceptionBadge';
        badge.textContent = item.statusLabel;
        const actions = doc.createElement('div');
        actions.className = 'rmReceptionActions';
        if (item.canEdit) actions.append(action('Modifier', 'edit', item));
        if (canNotify && item.canNotify) actions.append(action('Prévenir le restaurant', 'notify', item));
        if (item.canCancel) actions.append(action('Annuler', 'cancel', item));
        li.append(head, meta);
        const extra = badges?.(byId.get(item.id));
        if (extra) li.append(extra);
        li.append(badge);
        if (actions.childElementCount) li.append(actions);
        return li;
      }));
      section.append(title, items);
      return section;
    }));
  }

  return {
    render(rows, options) {
      byId = new Map((Array.isArray(rows) ? rows : []).filter(row => typeof row?.id === 'string').map(row => [row.id, row]));
      last = { view: receptionReservationsView(rows, options) };
      paint();
      return last.view;
    },
    // Offline or read-only: consultation stays possible, writes are disabled (no local queue).
    setWritable(value) {
      writable = Boolean(value);
      for (const button of list.querySelectorAll('button')) button.disabled = !writable;
    },
  };
}
