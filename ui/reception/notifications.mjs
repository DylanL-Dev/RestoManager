// Essential Reception notifications (#360). Pure projection of rows from a server feed already
// limited to the Reception role and its establishment. Only five kinds are kept; anything else
// (service alerts, rush, floor or table events) is dropped, and no table data is ever rendered.

const KINDS = Object.freeze({
  created: { title: 'Réservation confirmée', icon: 'calendar-check', priority: 'normal' },
  cancelled: { title: 'Réservation annulée', icon: 'calendar-x', priority: 'high' },
  time_changed: { title: 'Heure modifiée par le restaurant', icon: 'calendar-clock', priority: 'high' },
  arrived: { title: 'Client arrivé au restaurant', icon: 'user-check', priority: 'normal' },
  service_full: { title: 'Service complet', icon: 'circle-alert', priority: 'normal' },
});

const WEEK = 7 * 86400000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const short = date => date.split('-').reverse().slice(0, 2).join('/');

function body(kind, r) {
  if (kind === 'service_full') return 'Plus de places' + (DAY.test(r.date ?? '') ? ' le ' + short(r.date) : '') + (r.service ? ' · ' + r.service : '') + '. Proposez un autre créneau.';
  const who = r.hotelRoom ? 'Chambre ' + r.hotelRoom : (String(r.client ?? '').trim() || 'Client de l’hôtel');
  const guests = Number.isInteger(r.guests) && r.guests > 0 ? r.guests + ' couvert' + (r.guests > 1 ? 's' : '') : null;
  const when = DAY.test(r.date ?? '') && TIME.test(r.time ?? '') ? short(r.date) + ' ' + r.time : null;
  const parts = [who, guests, kind === 'time_changed' && TIME.test(r.previousTime ?? '') && when ? r.previousTime + ' → ' + when : when];
  return parts.filter(Boolean).join(' · ') + '.';
}

export function receptionNotifications(rows, { now = Date.now() } = {}) {
  const seen = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const kind = KINDS[row?.kind];
    const createdAt = Date.parse(row?.createdAt);
    if (!kind || typeof row.id !== 'string' || !Number.isFinite(createdAt) || now - createdAt > WEEK) continue;
    const item = {
      id: row.id,
      kind: row.kind,
      reservationId: typeof row.reservationId === 'string' ? row.reservationId : null,
      title: kind.title,
      icon: kind.icon,
      priority: kind.priority,
      body: body(row.kind, row.reservation ?? row),
      createdAt,
      read: Boolean(row.readAt),
    };
    const previous = seen.get(item.id);
    if (!previous || previous.createdAt < createdAt) seen.set(item.id, item);
  }
  const items = [...seen.values()].sort((a, b) => Number(a.read) - Number(b.read) || b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  return { items, unread: items.filter(item => !item.read).length };
}

const clock = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });

export function createReceptionNotificationList(root, { onOpen } = {}) {
  const doc = root.ownerDocument;
  const list = doc.createElement('ul');
  list.className = 'rmReceptionNotifications';
  list.setAttribute('aria-label', 'Notifications Réception');
  const empty = doc.createElement('p');
  empty.className = 'rmReceptionEmpty';
  empty.textContent = 'Aucune notification.';
  root.replaceChildren(list, empty);
  return {
    render(rows, options) {
      const view = receptionNotifications(rows, options);
      list.replaceChildren(...view.items.map(item => {
        const li = doc.createElement('li');
        li.className = 'rmReceptionNotification' + (item.read ? '' : ' rmReceptionNotification--unread');
        li.dataset.kind = item.kind;
        const title = doc.createElement('p');
        title.className = 'rmReceptionNotificationTitle';
        title.textContent = item.title;
        const text = doc.createElement('p');
        text.textContent = item.body;
        const time = doc.createElement('time');
        time.dateTime = new Date(item.createdAt).toISOString();
        time.textContent = clock.format(item.createdAt);
        li.append(title, text, time);
        if (item.reservationId && onOpen) {
          const open = doc.createElement('button');
          open.type = 'button';
          open.className = 'rmReceptionAction';
          open.textContent = 'Voir la réservation';
          open.addEventListener('click', () => onOpen(item.reservationId, item.id));
          li.append(open);
        }
        return li;
      }));
      empty.hidden = view.items.length > 0;
      return view;
    },
  };
}
