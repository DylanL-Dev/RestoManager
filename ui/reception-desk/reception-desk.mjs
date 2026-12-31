// LF391 — espace Réception hôtel, nouvelle présentation (PC, tablette, téléphone).
//
//   mountReceptionDesk(root, options)   mêmes options et même objet rendu que mountReceptionSpace() (ui/reception),
//   plus, facultatifs : `typed` (contrat Extérieur #445), `host` (navigation de la page), `profiles` (futur accès par code).
//
// Tout vient des contrats existants : suivi, créneaux, confirmation, actions, notifications, mentions et capacité.
// Une donnée absente, périmée ou refusée est dite « à revérifier », jamais remplacée par une valeur supposée.
//   - Hôtel sans chambre : le serveur ne peut pas répondre, donc aucune question ne lui est posée.
//   - Les places affichées sont un état physique (#384), pas une promesse de réservation.
//   - La lecture des notifications est commune à toute la Réception : l'écran le dit et ne marque rien tout seul.
// Aucune table, aucun rang, aucune commande Restaurant. Aucun stockage local.
import { receptionNotifications } from '../reception/notifications.mjs';
import { addDays, formatDay, receptionReservationsView } from '../reception/reservations-view.mjs';
import { defaultServiceKey, serviceOf, servicesForDate, serviceSlots } from '../reception/service-slots.mjs';
import { createSlotEvaluator } from '../reception/slot-board.mjs';
import { EMPTY_MENTIONS, hasMentions, normalizeMentions } from '../live-floor/lf-guest-mentions.mjs?v=rm05b-lf382-mentions2';
import { badgesHTML, bindMentionsFieldset, mentionsFieldsetHTML } from '../live-floor/lf-guest-mentions-ui.mjs?v=rm05b-lf382';
import { esc } from '../live-floor/lf-icons.mjs?v=rm05b-lf382';
import { createDeskConfirmation, deskRequest, isForbidden, manageFailure, MAX_RECEPTION_GUESTS, missingForSlots, TYPES } from './desk-booking.mjs?v=lf391desk3-lfrecmentions1';

const PANES = [['follow', 'clipboard-list', 'Suivi', 'Suivi'], ['book', 'calendar-plus', 'Nouvelle réservation', 'Réserver'], ['availability', 'calendar-days', 'Disponibilités', 'Places'], ['notifications', 'bell', 'Notifications', 'Alertes']];
const FILTERS = [['today', 'Aujourd’hui'], ['tomorrow', 'Demain'], ['upcoming', 'À venir'], ['all', 'Tout']];
const SLOT = { available: ['Disponible', 'ok'], fully_booked: ['Complet', 'full'], room_conflict: ['Chambre prise', 'full'], out_of_service: ['Fermé', 'off'], invalid: ['À vérifier', 'wait'], error: ['À vérifier', 'wait'], stale: ['À revérifier', 'wait'], pending: ['…', 'wait'], none: ['', 'wait'] };
const NOTE_ICONS = { created: 'check', cancelled: 'x', time_changed: 'calendar-clock', arrived: 'user-round', service_full: 'triangle-alert' };
const GUESTS = [1, 2, 3, 4, 5, 6, 7, 8], TYPING = 500, TOAST = 5000;
const DENIED = 'Accès refusé par le service : ce compte n’a pas les droits Réception pour cet établissement.';
const hour = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
const parisDay = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Europe/Paris' });
const weekday = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', timeZone: 'UTC' }), dayNumber = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const at = date => new Date(date + 'T12:00:00Z');
const plural = (n, one, many = one + 's') => `${n} ${n > 1 ? many : one}`;
const cap = text => text.charAt(0).toUpperCase() + text.slice(1);

export function mountReceptionDesk(root, {
  gateway: initialGateway, typed: initialTyped = null, availability, engine = globalThis.ReservationEngine, mentions: initialMentions = null, capacity: initialCapacity = null, today, now,
  online = () => navigator.onLine !== false, canWrite = () => true, refreshMs = 30000, onRefresh, details, staleMs = 120000, host = null, profiles = null,
}) {
  const doc = root.ownerDocument, win = doc.defaultView;
  let gateway = initialGateway, typed = initialTyped, mentions = initialMentions, capacity = initialCapacity, profile = null, gate = null;
  let pane = 'follow', filter = 'today', query = '', notesTab = 'unread', rows = [], kinds = new Map(), feed = [], available = false, stopped = false, denied = false, problem = '', lastSync = null, pending = null, timer = null, visible = true, menu = false, focusRow = null, toast = null, toastTimer = null;
  const blank = () => ({ type: 'hotel', name: '', room: '', guests: 2, date: today(), service: null, time: '', allergies: '', notes: '', mentions: EMPTY_MENTIONS });
  let recoveryBusy = false, recoveryError = '';
  let draft = blank(), wish = '', errors = {}, done = null, board = { key: null, result: null }, boardRun = 0, typing = null;
  let look = { date: today(), guests: 2 }, seats = { date: null, result: null }, seatsRun = 0, verdicts = { key: null, map: new Map() }, verdictsRun = 0;

  const icon = name => globalThis.lucide?.createIcon?.(name, { className: 'rmrd-i' })?.outerHTML ?? '';
  const live = () => !stopped && available && online(), writable = () => live() && canWrite();
  const mentionsReady = () => mentions?.available === true, outside = () => typed?.active === true;
  // Le contrat Hôtel et le contrat Extérieur rendent les mêmes verdicts ; l'évaluateur existant gère lots et fraîcheur.
  const evaluatorOf = type => createSlotEvaluator({ gateway: type === 'exterieur' ? typed : gateway, online: () => !stopped && online(), staleMs });
  const evaluator = evaluatorOf('hotel');
  const flow = createDeskConfirmation({ hotel: { confirm: r => gateway.confirm(r) }, typed: { confirm: r => typed.confirm(r) }, online, onChange: () => draw() });

  root.innerHTML = `<div class="rmrd"><header class="rmrd-top" data-r="top"></header><nav class="rmrd-nav" data-r="nav" aria-label="Espace Réception"></nav>
   <div class="rmrd-main" data-r="main"><p class="rmrd-alert" role="alert" data-r="problem" hidden></p><p class="rmrd-alert" role="status" data-r="offline" hidden></p>
    <section data-pane="follow" aria-labelledby="rmrd-h-follow"><div data-r="hero"></div><div class="rmrd-tools"><h2 id="rmrd-h-follow" tabindex="-1">Réservations</h2><div data-r="filters"></div><label class="rmrd-find">${icon('search')}<span class="rmrd-sr">Rechercher un nom ou une chambre</span><input type="search" name="desk-search" placeholder="Nom ou chambre" autocomplete="off"></label></div><div data-r="list"></div></section>
    <section data-pane="book" aria-labelledby="rmrd-h-book" hidden><h2 id="rmrd-h-book" tabindex="-1">Nouvelle réservation</h2><div data-r="done"></div><div class="rmrd-book" data-r="booking"><div class="rmrd-steps"><form class="rmrd-card" data-step="1" novalidate><h3><i>1</i>Client</h3><div data-r="who"></div></form><form class="rmrd-card" data-step="2" novalidate><h3><i>2</i>Jour et heure</h3><div data-r="when"></div><div data-r="slots"></div></form><form class="rmrd-card" data-step="3" novalidate><h3><i>3</i>À transmettre au restaurant</h3><div data-r="extras"></div><div data-r="mentions"></div></form></div><aside class="rmrd-card rmrd-sum" aria-label="Récapitulatif" data-r="sum"></aside></div></section>
    <section data-pane="availability" aria-labelledby="rmrd-h-avail" hidden><h2 id="rmrd-h-avail" tabindex="-1">Disponibilités</h2><div data-r="look"></div><div data-r="services"></div></section>
    <section data-pane="notifications" aria-labelledby="rmrd-h-notes" hidden><div data-r="notes"></div></section></div>
   <div class="rmrd-menu" id="rmrd-menu" data-r="menu" hidden></div><div class="rmrd-toast" role="status" data-r="toast"></div><dialog class="rmrd-dialog" aria-labelledby="rmrd-dialog-t"></dialog></div><div class="rmrd rmrd-gatebox" data-r="gate" hidden></div>`;
  const shell = root.firstElementChild, gateBox = root.lastElementChild, dialog = root.querySelector('dialog'), R = name => root.querySelector(`[data-r="${name}"]`), search = root.querySelector('[name="desk-search"]');
  const steps = shell.querySelectorAll('[data-step]');

  /* ---------- Écriture du DOM : seulement ce qui change ; focus et curseur gardés ---------- */
  const painted = new WeakMap();
  function paint(node, html) {
    if (painted.get(node) === html) return false;
    const active = node.contains(doc.activeElement) ? doc.activeElement : null, key = active?.dataset.key, caret = active?.matches?.('input[type="text"], input[type="search"], textarea') ? [active.selectionStart, active.selectionEnd] : null;
    const strip = [...node.querySelectorAll('[data-scroll]')].map(n => n.scrollLeft);
    node.innerHTML = html; painted.set(node, html);
    node.querySelectorAll('[data-scroll]').forEach((n, i) => { n.scrollLeft = strip[i] ?? 0; });
    const next = key && node.querySelector(`[data-key="${win.CSS.escape(key)}"]:not([disabled])`);
    if (next) { next.focus({ preventScroll: true }); if (caret && next.setSelectionRange) next.setSelectionRange(...caret); }
    return true;
  }
  const hide = (node, value) => { if (node.hidden !== value) node.hidden = value; };
  const btn = (cls, act, label, { ic = '', v = '', key = act + v, off = false, aria = '' } = {}) => `<button type="button" class="rmrd-btn ${cls}" data-act="${act}" data-v="${esc(v)}" data-key="${esc(key)}"${aria ? ` aria-label="${esc(aria)}"` : ''}${off ? ' disabled' : ''}>${ic ? icon(ic) : ''}<span>${label}</span></button>`;
  const seg = (act, items, value, label) => `<div class="rmrd-seg" role="group" aria-label="${label}" data-scroll>${items.map(([v, text]) => `<button type="button" data-act="${act}" data-v="${v}" data-key="${act}-${v}" aria-pressed="${v === value}">${text}</button>`).join('')}</div>`;
  const unread = () => receptionNotifications(feed).items.filter(n => !n.read);

  /* ---------- Enveloppe ---------- */
  function chrome() {
    const count = unread().length, name = profile?.displayName ?? 'Réception', state = denied ? ['off', 'Accès refusé'] : !online() ? ['off', 'Hors ligne'] : available ? ['on', 'À jour'] : ['off', 'Synchronisation'];
    paint(R('top'), `<p class="rmrd-logo">${host ? '<img src="asset/brand/livefloor-horizontal-couleur-fond-sombre.svg" width="1141" height="256" alt="LiveFloor">' : '<b>LiveFloor</b>'}<span>Réception</span></p>
     <p class="rmrd-clock"><span class="rmrd-sr">Heure du restaurant </span>${esc(now())}</p><p class="rmrd-sync" role="status"><i data-on="${state[0] === 'on'}"></i><span>${state[1]}</span></p>
     ${host?.canHelp?.() ? `<button type="button" class="rmrd-ib" data-act="help" data-key="help" aria-label="Aide de la Réception" title="Aide de la Réception">${icon('circle-help')}</button>` : ''}
     <button type="button" class="rmrd-who" data-act="menu" data-key="menu" aria-expanded="${menu}" aria-controls="rmrd-menu" aria-label="Compte : ${esc(name)}"><i aria-hidden="true">${icon('hotel')}</i><span><b>${esc(name)}</b><small>${profile ? 'Réception de l’hôtel' : 'Compte partagé'}</small></span></button>`);
    paint(R('nav'), PANES.map(([key, ic, long, short]) => `<button type="button" data-act="pane" data-v="${key}" data-key="pane-${key}"${key === pane ? ' aria-current="page"' : ''}${key === 'notifications' && count ? ` aria-label="Notifications, ${count} non lue${count > 1 ? 's' : ''}"` : ''}>${icon(ic)}<span class="rmrd-long">${long}</span><span class="rmrd-short">${short}</span>${key === 'notifications' && count ? `<b aria-hidden="true">${count > 99 ? '99+' : count}</b>` : ''}</button>`).join(''));
    const item = (act, ic, title, small = '') => `<button type="button" data-act="${act}" data-key="${act}">${icon(ic)}<span><b>${title}</b>${small ? `<small>${small}</small>` : ''}</span></button>`;
    paint(R('menu'), menu ? `<p><b>${esc(host?.venue?.() || name)}</b><small>${profile ? esc(profile.displayName) : 'Compte Réception partagé'}</small></p>` + (profile ? item('lock', 'lock', 'Verrouiller', 'Changer de personne') : '') + item('sync', 'refresh-cw', 'Actualiser', lastSync ? `Dernière mise à jour à ${hour.format(lastSync)}` : '')
      + (host ? item('hours', 'clock-3', 'Horaires du restaurant', 'Consultation') + item('theme', host.dark() ? 'sun' : 'moon', host.dark() ? 'Thème clair' : 'Thème sombre') + item('news', 'sparkles', 'Nouveautés') + item('logout', 'log-out', 'Se déconnecter') : '') : '');
    hide(R('menu'), !menu);
    const bad = R('problem'); hide(bad, !problem); if (bad.textContent !== problem) bad.textContent = problem;
    const off = !stopped && !online(), text = off ? `Hors ligne, consultation seule.${lastSync ? ` Dernière mise à jour à ${hour.format(lastSync)}.` : ''} Réserver, modifier et annuler reviennent avec la connexion.` : '';
    hide(R('offline'), !off); if (R('offline').textContent !== text) R('offline').textContent = text;
    for (const section of R('main').querySelectorAll(':scope > [data-pane]')) hide(section, section.dataset.pane !== pane);
  }

  /* ---------- Suivi ---------- */
  const typeOf = id => kinds.get(id) ?? 'hotel', rowOf = id => rows.find(r => r.id === id), who = (name, room, type) => type === 'exterieur' ? name : room ? `Chambre ${room}` : name;
  // La vue existante ne connaît que l'hôtel : un Extérieur y passe sans type, puis retrouve le sien ici.
  const viewOf = options => receptionReservationsView(rows.map(r => (r.type === 'exterieur' ? { ...r, type: undefined, client: r.client || 'Client extérieur' } : r)), { today: today(), serviceOf: (time, date) => ({ lunch: 'Déjeuner', dinner: 'Dîner' })[serviceOf(date, time, engine)] ?? (time < '16:00' ? 'Déjeuner' : 'Dîner'), ...options });
  function heroHTML() {
    const list = viewOf({ filter: 'today' }).groups.flatMap(g => g.items), kept = list.filter(i => !['cancelled', 'no_show'].includes(i.status)), waiting = kept.filter(i => i.canEdit), next = waiting.filter(i => i.time >= now())[0], late = waiting.filter(i => i.time < now()).length, arrived = kept.filter(i => ['arrived', 'seated'].includes(i.status)).length;
    const covers = kept.reduce((n, i) => n + (i.guests ?? 0), 0), figures = `<dl class="rmrd-kp"><div><dt>${kept.length > 1 ? 'réservations' : 'réservation'}</dt><dd>${kept.length}</dd></div><div><dt>couverts</dt><dd>${covers}</dd></div><div><dt>au restaurant</dt><dd>${arrived}</dd></div>${late ? `<div><dt>heure passée</dt><dd>${late}</dd></div>` : ''}</dl>`;
    if (!available && !lastSync) return '<section class="rmrd-hero" aria-label="Aujourd’hui"><p>Chargement des réservations…</p></section>';
    return `<section class="rmrd-hero" aria-label="Aujourd’hui"><div><p>${cap(formatDay(today()))}</p>${next ? `<h3>Prochain client à ${esc(next.time)}</h3><p>${esc(next.name)}${next.room ? `, chambre ${esc(next.room)}` : ''}${next.guests ? `, ${plural(next.guests, 'couvert')}` : ''}</p>` : `<h3>${kept.length ? 'Plus d’arrivée prévue aujourd’hui' : 'Aucune réservation aujourd’hui'}</h3>`}</div>${figures}${btn('rmrd-btn--light', 'pane', 'Nouvelle réservation', { ic: 'plus', v: 'book', key: 'hero-book' })}</section>`;
  }
  function badges(row) {
    if (!row) return '';
    const allergy = details ? details.decode(row.details, row.hotelRoom).allergies : '';
    return badgesHTML(typeOf(row.id) === 'hotel' && mentionsReady() ? mentions.entry(row.id).mentions : EMPTY_MENTIONS, { allergy });
  }
  function cardHTML(i) {
    const row = rowOf(i.id), type = typeOf(i.id), off = !writable(), say = label => `${label}, ${i.name}${i.room ? `, chambre ${i.room}` : ''}`, notes = row && details ? details.decode(row.details, row.hotelRoom).notes : '';
    // Un Extérieur se consulte ici ; sa modification appartient au restaurant tant que le contrat ne la permet pas.
    const own = type === 'hotel' && row?.editVersion, acts = own ? [i.canEdit && btn('', 'edit', 'Modifier', { ic: 'pencil', v: i.id, off, aria: say('Modifier') }), i.canNotify && gateway.canNotify && btn('', 'notify', 'Prévenir', { ic: 'send', v: i.id, off, aria: say('Prévenir le restaurant') }), i.canCancel && btn('rmrd-btn--bad', 'cancel', 'Annuler', { ic: 'x', v: i.id, off, aria: say('Annuler') })].filter(Boolean) : [];
    return `<li class="rmrd-res" data-reservation="${esc(i.id)}" data-status="${i.timeChanged ? 'time_changed' : i.status}"${i.active ? '' : ' data-done'}${focusRow === i.id ? ' data-focus' : ''}><p class="rmrd-time">${esc(i.time)}</p><div class="rmrd-guest"><h4>${esc(i.name)}</h4><p>${[type === 'exterieur' ? 'Extérieur' : i.room ? `Chambre ${esc(i.room)}` : 'Chambre à renseigner', i.guests ? plural(i.guests, 'couvert') : ''].filter(Boolean).join(' · ')}</p>${badges(row)}${notes ? `<p class="rmrd-cons">${esc(notes)}</p>` : ''}</div><p class="rmrd-st">${esc(i.statusLabel)}</p>${acts.length ? `<div class="rmrd-acts">${acts.join('')}</div>` : type === 'exterieur' && i.canEdit ? '<p class="rmrd-note rmrd-acts">Pour modifier ou annuler, appelez le restaurant.</p>' : ''}</li>`;
  }
  function followHTML() {
    paint(R('hero'), heroHTML()); paint(R('filters'), seg('filter', FILTERS, filter, 'Période'));
    const view = viewOf({ filter, query });
    paint(R('list'), !lastSync ? '<div class="rmrd-sk"></div><div class="rmrd-sk"></div>' : view.count ? view.groups.map(g => `<section class="rmrd-group"><h3>${cap(formatDay(g.date))}, ${esc(g.service.toLowerCase())} <small>${plural(g.items.length, 'réservation')}</small></h3><ul>${g.items.map(cardHTML).join('')}</ul></section>`).join('')
      : `<div class="rmrd-empty">${icon('calendar-days')}<h3>${query ? 'Aucun client trouvé' : 'Aucune réservation sur cette période'}</h3>${query ? btn('', 'clear', 'Effacer la recherche') : btn('rmrd-btn--main', 'pane', 'Nouvelle réservation', { ic: 'plus', v: 'book', key: 'empty-book' })}</div>`);
  }

  /* ---------- Nouvelle réservation ---------- */
  const context = () => ({ engine, availability, today: today(), now: now() });
  const timesOf = (date, service) => serviceSlots({ date, service, ...context() });
  const boardKey = () => JSON.stringify([draft.type, draft.date, draft.service, Number(draft.guests), draft.type === 'hotel' ? draft.room.trim() : '']);
  const slotState = time => { const found = board.key === boardKey() ? board.result?.slots.find(s => s.time === time)?.state : null; return !online() ? 'stale' : !found ? 'pending' : evaluator.isStale(board.result) ? 'stale' : found; };
  const daysHTML = (act, value) => { const first = today(), days = Array.from({ length: 7 }, (_, i) => addDays(first, i)); return `<div class="rmrd-days" role="group" aria-label="Jour" data-scroll>${days.map((d, i) => `<button type="button" data-act="${act}" data-v="${d}" data-key="${act}-${d}" aria-pressed="${d === value}" aria-label="${esc(cap(formatDay(d)))}"><small>${i === 0 ? 'Auj.' : i === 1 ? 'Demain' : weekday.format(at(d))}</small><b>${dayNumber.format(at(d))}</b></button>`).join('')}<label data-on="${!days.includes(value)}"><small>Autre jour</small><input type="date" name="${act}" min="${first}" value="${value}" data-key="${act}-date"></label></div>`; };
  const guestsHTML = (act, value) => `<div class="rmrd-guests" role="group" aria-label="Couverts" data-scroll>${GUESTS.map(n => `<button type="button" data-act="${act}" data-v="${n}" data-key="${act}-${n}" aria-pressed="${n === Number(value)}">${n}</button>`).join('')}<label><span class="rmrd-sr">Autre nombre de couverts</span><input type="number" name="${act}" min="1" max="${MAX_RECEPTION_GUESTS}" inputmode="numeric" placeholder="9 et +" value="${Number(value) > 8 ? value : ''}" data-key="${act}-other"></label></div>`;
  const field = (name, label, { value, area = false, max, hint = '', off = false, required = false, mode = 'text' }) => `<label class="rmrd-field"${errors[name] ? ' data-bad' : ''}><span>${label}${required ? '' : ' <small>facultatif</small>'}</span>${area ? `<textarea name="${name}" rows="2" maxlength="${max}" data-key="f-${name}"${off ? ' disabled' : ''}>${esc(value)}</textarea>` : `<input type="text" name="${name}" maxlength="${max}" autocomplete="off" inputmode="${mode}" value="${esc(value)}" data-key="f-${name}"${required ? ' aria-required="true"' : ''}${errors[name] ? ' aria-invalid="true"' : ''}${off ? ' disabled' : ''}>`}${errors[name] ? `<small role="alert">${esc(errors[name])}</small>` : hint ? `<small>${hint}</small>` : ''}</label>`;
  function bookHTML() {
    const locked = flow.locked || denied, hotel = draft.type === 'hotel', services = servicesForDate(draft.date, engine);
    hide(R('booking'), Boolean(done));
    paint(R('done'), done ? `<section class="rmrd-card rmrd-ok" role="status">${icon('check')}<h3>Réservation confirmée</h3><p><b>${esc(done.time)}</b>, ${esc(formatDay(done.date))}<br>${esc(who(done.name || 'Client de l’hôtel', done.room, done.type))}, ${plural(done.guests, 'couvert')}</p>${done.note ? `<p class="rmrd-note">${esc(done.note)}</p>` : ''}<div>${btn('rmrd-btn--main', 'again', 'Nouvelle réservation', { ic: 'plus' })}${btn('', 'see', 'Voir dans le suivi', { ic: 'clipboard-list' })}</div></section>` : '');
    if (done) return;
    const receipt = typed?.recovery;
    const receiptPanel = outside() && !flow.locked && receipt?.phase === 'confirmed'
      ? '<p role="status">Une demande extérieure a été confirmée sur ce compte.</p>' + btn('', 'seereceipt', 'Voir dans le suivi', { ic: 'clipboard-list' }) + btn('', 'ackreceipt', 'J’ai vérifié la réservation', { off: recoveryBusy || !writable() })
      : outside() && !flow.locked && receipt?.phase === 'pending' && !typed.canConfirm
        ? '<p role="status">Une demande extérieure reste à vérifier sur ce compte.</p>' + btn('', 'dropreceipt', 'Abandonner la demande non confirmée', { off: recoveryBusy || !writable() })
        : '';
    paint(R('who'), receiptPanel + (recoveryError ? '<p role="alert">' + esc(recoveryError) + '</p>' : '') + (outside() ? seg('type', Object.entries(TYPES), draft.type, 'Type de client') : '')
      + `<div class="rmrd-two">${hotel ? field('room', 'Chambre', { value: draft.room, max: 40, required: true, off: locked }) : ''}${field('name', 'Nom du client', { value: draft.name, max: 160, required: !hotel, off: locked })}</div>${outside() ? '' : '<p class="rmrd-note">Pour un client extérieur à l’hôtel, appelez le restaurant.</p>'}`);
    paint(R('when'), `<fieldset${locked ? ' disabled' : ''}><legend>Couverts</legend>${guestsHTML('guests', draft.guests)}</fieldset><fieldset${locked ? ' disabled' : ''}><legend>Jour</legend>${daysHTML('day', draft.date)}</fieldset><fieldset${locked ? ' disabled' : ''}><legend>Service</legend><div class="rmrd-services" role="group" aria-label="Service">${services.map(s => `<button type="button" data-act="service" data-v="${s.key}" data-key="service-${s.key}" aria-pressed="${s.key === draft.service}"${s.enabled ? '' : ' disabled'}>${icon(s.icon)}<span><b>${s.label}</b><small>${s.enabled ? `${s.start} à ${s.end}` : 'Fermé'}</small></span></button>`).join('')}</div></fieldset>`);
    paint(R('slots'), slotsHTML(locked));
    paint(R('extras'), field('allergies', 'Allergies et intolérances', { value: draft.allergies, area: true, max: 200, hint: 'Affichées en premier au restaurant.', off: locked }) + field('notes', 'Consignes', { value: draft.notes, area: true, max: 440, off: locked }));
    const d = draft, port = mentions;
    mentionsBox(R('mentions'), d.mentions, 'rmrd-new', locked, m => {
      if (!stopped && draft === d && mentions === port && mentionsReady() && writable() && !flow.locked && d.type === 'hotel') d.mentions = m;
    }, hasMentions(d.mentions), d, port, hotel);
    paint(R('sum'), sumHTML());
  }
  function slotsHTML(locked) {
    const times = timesOf(draft.date, draft.service), open = servicesForDate(draft.date, engine).find(s => s.key === draft.service)?.enabled, missing = missingForSlots(draft);
    const line = text => `<p class="rmrd-state" role="status">${text}</p>`;
    if (!open) return line('Le restaurant est fermé pour ce service.');
    if (!times.length) return line('Plus aucun créneau à venir pour ce service. Choisissez un autre jour ou un autre service.');
    if (missing) return line(missing === 'room' ? 'Indiquez la chambre pour voir les créneaux réservables.' : 'Indiquez le nombre de couverts pour voir les créneaux réservables.');
    const states = times.map(time => [time, slotState(time)]), free = states.filter(([, s]) => s === 'available').length, wait = states.some(([, s]) => s === 'pending'), stale = states.some(([, s]) => s === 'stale'), known = !wait && !stale;
    const text = wait ? 'Vérification des créneaux…' : stale ? 'Créneaux à revérifier.' : free ? `${plural(free, 'créneau disponible', 'créneaux disponibles')}. Vérifié à ${hour.format(board.result.at)}.` : states.every(([, s]) => s === 'room_conflict') ? 'Cette chambre a déjà une réservation sur ce service.' : states.every(([, s]) => ['invalid', 'error'].includes(s)) ? 'Le service n’a pas pu vérifier ces créneaux.' : 'Aucun créneau disponible pour ce groupe. Essayez un autre jour ou un autre service.';
    return line(text) + `<div class="rmrd-slots" role="group" aria-label="Heure">${states.map(([time, state]) => { const [label, tone] = SLOT[state] ?? SLOT.error; return `<button type="button" data-act="time" data-v="${time}" data-key="time-${time}" data-tone="${tone}" aria-pressed="${draft.time === time}" aria-label="${time}, ${label === '…' ? 'vérification en cours' : label}"${state === 'available' && !locked ? '' : ' disabled'}><b>${time}</b><small>${label}</small></button>`; }).join('')}</div>${known && free ? '' : wait ? '' : btn('rmrd-link', 'recheck', 'Revérifier', { ic: 'refresh-cw', off: !live() })}`;
  }
  const chosen = () => Boolean(draft.time) && slotState(draft.time) === 'available';
  function sumHTML() {
    const { phase, message } = flow.state, retry = phase === 'retry', busy = phase === 'confirming', hotel = draft.type === 'hotel', line = (label, value, empty) => `<div${value ? '' : ' data-empty'}><dt>${label}</dt><dd>${value ? esc(value) : empty}</dd></div>`;
    const facts = line('Client', hotel ? [draft.room.trim() && `Chambre ${draft.room.trim()}`, draft.name.trim()].filter(Boolean).join(', ') : draft.name.trim(), 'À renseigner') + line('Couverts', Number(draft.guests) ? String(draft.guests) : '', 'À renseigner') + line('Jour', cap(formatDay(draft.date)), '') + line('Heure', chosen() || flow.locked ? draft.time : '', 'À choisir') + (draft.allergies.trim() ? line('Allergies', draft.allergies.trim(), '') : '');
    return `<h3>Récapitulatif</h3><dl>${facts}</dl>${retry ? '<p class="rmrd-alert" role="alert">La réponse du restaurant n’est pas arrivée. Réessayez : la réservation ne sera pas créée deux fois.</p>' : phase === 'refused' ? `<p class="rmrd-alert" role="alert">${esc(message)}</p>` : ''}${btn('rmrd-btn--main rmrd-go', 'confirm', busy ? 'Confirmation…' : retry ? 'Réessayer la confirmation' : 'Confirmer la réservation', { ic: 'check', off: busy || !writable() || !hotel && !retry && !typed?.canConfirm || !(retry || chosen()) })}<p class="rmrd-note">Le restaurant revérifie la place au moment de confirmer.</p>`;
  }
  const mentionsOwners = new WeakMap();
  function mentionsBox(node, value, prefix, locked, onChange, pending = false, owner, port, hotel = true) {
    const prior = mentionsOwners.get(node);
    if (!prior || prior.owner !== owner || prior.port !== port || prior.hotel !== hotel) {
      painted.delete(node);
      mentionsOwners.set(node, { owner, port, hotel });
    }
    if (!hotel) { paint(node, prefix === 'rmrd-new' ? '<p class="rmrd-note">Les mentions VIP, habitués et occasions des clients extérieurs sont à transmettre au restaurant.</p>' : ''); return; }
    const ready = mentionsReady();
    if (!ready && !pending) { paint(node, ''); return; }
    if (paint(node, mentionsFieldsetHTML(value, { idPrefix: prefix, disabled: locked || !ready, note: ready ? '' : 'Informations client non confirmées. Vérifiez la fiche de la réservation.' }))) {
      bindMentionsFieldset(node.querySelector('[data-lfx-mentions]'), { onChange });
    }
  }
  function settleDraft() {
    if (draft.date < today()) draft.date = today();
    const services = servicesForDate(draft.date, engine);
    if (!services.some(s => s.key === draft.service && s.enabled)) draft.service = defaultServiceKey({ date: draft.date, ...context() });
    if (draft.time && !timesOf(draft.date, draft.service).includes(draft.time)) draft.time = '';
  }
  async function checkSlots({ force = false } = {}) {
    if (pane !== 'book' || done || flow.locked) return;
    settleDraft(); const key = boardKey();
    if (board.key !== key) { boardRun++; board = { key, result: null }; }
    draw();
    const times = timesOf(draft.date, draft.service);
    if (missingForSlots(draft) || !times.length || !live() || (!force && !evaluator.isStale(board.result))) return;
    const run = ++boardRun;
    try {
      const result = await evaluatorOf(draft.type).evaluate({ date: draft.date, times, guests: Number(draft.guests), room: draft.type === 'hotel' ? draft.room.trim() : '' });
      if (stopped || run !== boardRun) return;
      board = { key, result };
    } catch (error) {
      if (stopped || run !== boardRun) return;
      if (isForbidden(error)) { refuse(error); return; }
      board = { key, result: { at: Date.now(), slots: times.map(time => ({ time, state: 'error' })) } };
    }
    if (wish && slotState(wish) === 'available') draft.time = wish;
    if (board.result && slotState(wish) !== 'pending') wish = '';
    if (draft.time && slotState(draft.time) !== 'available') draft.time = '';
    draw();
  }
  const later = () => { win.clearTimeout(typing); typing = win.setTimeout(() => void checkSlots(), TYPING); };
  function change(values) { Object.assign(draft, values); errors = {}; if (['refused', 'confirmed'].includes(flow.state.phase)) flow.reset(); }
  async function confirm() {
    if (!writable() || draft.type === 'exterieur' && flow.state.phase !== 'retry' && !typed?.canConfirm) return;
    if (flow.state.phase !== 'retry') {
      const parsed = deskRequest(draft);
      if (!parsed.ok) { errors = parsed.errors; draw(); shell.querySelector('[data-bad] :is(input, textarea)')?.focus(); return; }
      if (!chosen()) return;
      draft.request = parsed.request;
    }
    const wanted = draft, port = mentions, state = await flow.confirm(draft.request);
    if (stopped || draft !== wanted) return;
    if (state.phase === 'denied') { refuse(state.error); return; }
    if (state.phase === 'refused') { draft.time = ''; await checkSlots({ force: true }); return; }
    if (state.phase !== 'confirmed') return;
    let note = '';
    if (wanted.type === 'hotel' && hasMentions(wanted.mentions)) {
      note = 'Réservation enregistrée ; informations client non confirmées. Vérifiez la fiche de la réservation.';
      if (wanted.type === 'hotel' && mentions === port && mentionsReady() && typeof state.reservation?.id === 'string' && state.reservation.id) try { await port.write(state.reservation.id, EMPTY_MENTIONS, wanted.mentions, 0); note = ''; } catch (error) { if (stopped || draft !== wanted) return; if (mentions === port && isForbidden(error)) { refuse(error); return; } }
    }
    if (stopped || draft !== wanted) return;
    done = { ...state.request, id: state.reservation?.id ?? null, note }; draft = blank(); wish = ''; board = { key: null, result: null }; painted.delete(R('mentions')); R('mentions').replaceChildren(); flow.reset();
    draw(); R('done').querySelector('[data-act="again"]')?.focus(); await reload();
  }

  /* ---------- Disponibilités ---------- */
  const seatsOn = () => Boolean(capacity) && capacity.active === true, lookKey = () => JSON.stringify([look.date, look.guests]);
  function availabilityHTML() {
    paint(R('look'), `<div class="rmrd-card rmrd-look"><fieldset><legend>Jour</legend>${daysHTML('lookday', look.date)}</fieldset>${outside() ? `<fieldset><legend>Couverts</legend>${guestsHTML('lookguests', look.guests)}</fieldset>` : ''}</div>`);
    const known = seatsOn() && seats.date === look.date && seats.result, checked = verdicts.key === lookKey() ? verdicts.map : new Map();
    paint(R('services'), `<p class="rmrd-state" role="status">${known ? `Places libres sur les tables ouvertes, relevées à ${hour.format(seats.result.at)}. C’est une indication : la place se confirme avec la réservation.` : seatsOn() || capacity?.active === null ? (online() ? 'Lecture des places…' : 'Places à revérifier hors ligne.') : 'Le nombre de places n’est pas disponible. Choisissez une heure pour vérifier avec la réservation.'}</p><div class="rmrd-cols">${servicesForDate(look.date, engine).map(s => {
      const times = timesOf(look.date, s.key);
      return `<section class="rmrd-card" data-service="${s.key}"><h3>${icon(s.icon)}${s.label}<small>${s.enabled ? `${s.start} à ${s.end}` : 'Fermé ce jour'}</small></h3>${!s.enabled ? '' : !times.length ? '<p class="rmrd-note">Plus aucun créneau à venir.</p>' : `<ul class="rmrd-seats">${times.map(time => {
        const e = known ? capacity.entry(seats.result, time) : null, ok = e?.state === 'known', used = ok ? (e.open ? Math.round((1 - e.free / e.open) * 100) : 100) : 0, verdict = checked.get(time), tag = verdict ? SLOT[verdict] : null;
        return `<li><button type="button" data-act="wish" data-v="${s.key} ${time}" data-key="wish-${time}" aria-label="${time}, ${ok ? `${plural(e.free, 'place libre', 'places libres')} sur ${e.open}` : 'places à vérifier'}${tag ? `, ${tag[0]}` : ''}. Réserver"><b>${time}</b><span class="rmrd-bar" data-tone="${!ok ? 'wait' : e.free === 0 ? 'full' : e.free / e.open <= 0.25 ? 'few' : 'ok'}"><i style="width:${used}%"></i></span><small>${ok ? `${e.free} libre${e.free > 1 ? 's' : ''}` : 'À vérifier'}</small>${tag ? `<em data-tone="${tag[1]}">${tag[0]}</em>` : ''}</button></li>`;
      }).join('')}</ul>`}</section>`;
    }).join('')}</div>`);
  }
  async function readSeats({ force = false } = {}) {
    if (pane !== 'availability') return;
    if (look.date < today()) look.date = today();
    if (seats.date !== look.date) { seatsRun++; seats = { date: look.date, result: null }; }
    draw();
    const date = look.date, times = servicesForDate(date, engine).filter(s => s.enabled).flatMap(s => timesOf(date, s.key));
    if (!live() || !times.length) return;
    const jobs = [];
    if (capacity && capacity.active !== false && (force || capacity.shouldRefresh(seats.result))) { const run = ++seatsRun; jobs.push(capacity.read({ date, times }).then(result => { if (!stopped && run === seatsRun && look.date === date) seats = { date, result }; }, () => { /* aucun chiffre inventé */ })); }
    // Verdict général du groupe : seul le contrat Extérieur sait répondre sans chambre.
    const key = lookKey();
    if (outside() && (force || verdicts.key !== key || evaluator.isStale(verdicts))) { const run = ++verdictsRun; if (verdicts.key !== key) verdicts = { key, map: new Map() }; jobs.push(evaluatorOf('exterieur').evaluate({ date, times, guests: Number(look.guests) }).then(result => { if (!stopped && run === verdictsRun) verdicts = { key, at: result.at, map: new Map(result.slots.map(s => [s.time, s.state])) }; }, error => { if (isForbidden(error)) refuse(error); })); }
    await Promise.all(jobs); draw();
  }

  /* ---------- Notifications ---------- */
  function notesHTML() {
    const { items } = receptionNotifications(feed), day = n => parisDay.format(n.createdAt), lists = { unread: items.filter(n => !n.read), today: items.filter(n => day(n) === today()), history: items.filter(n => n.read) }, shown = [...lists[notesTab]].sort((a, b) => b.createdAt - a.createdAt), off = !writable();
    let last = '';
    paint(R('notes'), `<div class="rmrd-tools"><h2 id="rmrd-h-notes" tabindex="-1">Notifications</h2>${seg('tab', [['unread', `À lire (${lists.unread.length})`], ['today', 'Aujourd’hui'], ['history', 'Historique']], notesTab, 'Notifications affichées')}${lists.unread.length ? btn('', 'readall', 'Tout marquer comme lu', { ic: 'check', off }) : ''}</div><p class="rmrd-note">${profile ? '' : 'La lecture est commune à toute la Réception. '}Les notifications sont conservées 7 jours.</p>${shown.length ? `<ul class="rmrd-notes">${shown.map(n => {
      const d = day(n), head = d === last ? '' : `<li class="rmrd-day">${d === today() ? 'Aujourd’hui' : cap(formatDay(d))}</li>`; last = d;
      return `${head}<li data-kind="${n.kind}"${n.read ? '' : ' data-unread'}><span class="rmrd-nic">${icon(NOTE_ICONS[n.kind] ?? 'bell')}</span><div><h3>${esc(n.title)}</h3><p>${esc(n.body)}</p><small>${hour.format(n.createdAt)} · ${n.read ? 'Lue' : 'Non lue'}</small></div><div class="rmrd-acts">${n.reservationId && rowOf(n.reservationId) ? btn('', 'opennote', 'Voir', { v: n.id, ic: 'chevron-right', aria: `Voir la réservation, ${n.body}` }) : ''}${n.read ? '' : btn('rmrd-link', 'read', 'Marquer comme lue', { v: n.id, off })}</div></li>`;
    }).join('')}</ul>` : `<div class="rmrd-empty">${icon('bell')}<h3>${{ unread: 'Tout est lu', today: 'Aucune notification aujourd’hui', history: 'Aucune notification déjà lue' }[notesTab]}</h3></div>`}`);
  }
  async function markRead(ids) {
    if (!ids.length || !writable()) return;
    try { await gateway.markRead(ids); await reload(); } catch (error) { if (isForbidden(error)) refuse(error); else say('Lecture non enregistrée. Réessayez.'); }
  }

  /* ---------- Fiches : modifier, prévenir, annuler ---------- */
  let edit = null, editOpener = null;
  function openAction(kind, id, key) {
    const row = rowOf(id); if (!writable() || typeOf(id) !== 'hotel' || !row?.editVersion || edit) return;
    const decoded = details ? details.decode(row.details, row.hotelRoom) : null;
    const mentionEntry = kind === 'edit' && kinds.get(row.id) !== 'exterieur' && mentionsReady() ? mentions.entry(row.id) : null;
    edit = { kind, row, decoded, busy: false, error: '', mentions: mentionEntry?.mentions ?? EMPTY_MENTIONS, mentionsIntent: mentionEntry?.mentions ?? EMPTY_MENTIONS, mentionsRevision: mentionEntry?.known ? mentionEntry.revision : null, service: serviceOf(row.date, row.time, engine) ?? 'dinner', draft: { room: row.hotelRoom ?? '', name: row.client ?? '', guests: row.guests, date: row.date, time: row.time, allergies: decoded?.allergies ?? '', notes: decoded?.notes ?? '' } };
    editOpener = key; errors = {}; painted.delete(dialog); drawEdit(); dialog.showModal(); dialog.querySelector('h2').focus();
  }
  function closeEdit() {
    if (!edit) return;
    edit = null; errors = {}; if (dialog.open) dialog.close(); dialog.replaceChildren(); painted.delete(dialog);
    (shell.querySelector(`[data-key="${win.CSS.escape(editOpener ?? '')}"]`) ?? shell.querySelector(`[data-pane="${pane}"] h2`))?.focus({ preventScroll: true });
  }
  function editTimes() {
    const e = edit, list = timesOf(e.draft.date, e.service);
    if (e.draft.date === e.row.date && (serviceOf(e.row.date, e.row.time, engine) ?? e.service) === e.service && !list.includes(e.row.time)) list.push(e.row.time);
    return list.sort();
  }
  function drawEdit() {
    if (!edit) return;
    const { kind, row, draft: d, busy, error } = edit, title = { edit: 'Modifier la réservation', cancel: 'Annuler cette réservation ?', notify: 'Prévenir le restaurant ?' }[kind];
    const facts = `<p class="rmrd-recap"><b>${esc(row.time)}</b>, ${esc(formatDay(row.date))}<br>${esc(row.client || 'Client de l’hôtel')}${row.hotelRoom ? `, chambre ${esc(row.hotelRoom)}` : ''}, ${plural(row.guests, 'couvert')}</p>`;
    const body = kind === 'cancel' ? facts + '<p>Le restaurant est informé et la place redevient disponible.</p>' : kind === 'notify' ? facts + '<p>Le restaurant reçoit une alerte sur cette réservation. Rien d’autre ne change.</p>'
      : `<div class="rmrd-two">${field('room', 'Chambre', { value: d.room, max: 40, required: true, off: busy })}${field('name', 'Nom du client', { value: d.name, max: 160, off: busy })}</div><fieldset${busy ? ' disabled' : ''}><legend>Couverts</legend>${guestsHTML('eguests', d.guests)}</fieldset><fieldset${busy ? ' disabled' : ''}><legend>Jour</legend>${daysHTML('eday', d.date)}</fieldset><fieldset${busy ? ' disabled' : ''}><legend>Heure</legend>${seg('eservice', servicesForDate(d.date, engine).filter(s => s.enabled || d.date === row.date).map(s => [s.key, s.label]), edit.service, 'Service')}<div class="rmrd-slots" role="group" aria-label="Heure">${editTimes().map(time => { const same = d.date === row.date && time === row.time; return `<button type="button" data-act="etime" data-v="${time}" data-key="etime-${time}" data-tone="${same ? 'ok' : 'none'}" aria-pressed="${time === d.time}"><b>${time}</b>${same ? '<small>Actuelle</small>' : ''}</button>`; }).join('') || '<p class="rmrd-note">Aucune heure ouverte ce jour.</p>'}</div>${d.time && (d.time !== row.time || d.date !== row.date) ? '<p class="rmrd-note">La nouvelle heure est vérifiée par le restaurant à l’enregistrement.</p>' : ''}</fieldset>${edit.decoded ? field('allergies', 'Allergies et intolérances', { value: d.allergies, area: true, max: 200, off: busy }) + field('notes', 'Consignes', { value: d.notes, area: true, max: 440, off: busy }) : ''}<div data-r="emoods"></div>`;
    paint(dialog, `<div class="rmrd-form"><header><h2 id="rmrd-dialog-t" tabindex="-1">${title}</h2><button type="button" class="rmrd-ib" data-act="eclose" data-key="eclose" aria-label="Fermer"${busy ? ' disabled' : ''}>${icon('x')}</button></header>${body}${error ? `<p class="rmrd-alert" role="alert">${esc(error)}</p>` : ''}<footer>${btn('', 'eclose', kind === 'cancel' ? 'Garder la réservation' : 'Retour', { key: 'eback', off: busy })}${btn(kind === 'cancel' ? 'rmrd-btn--danger' : 'rmrd-btn--main', 'esave', busy ? 'Envoi…' : { edit: 'Enregistrer', cancel: 'Oui, annuler', notify: 'Prévenir le restaurant' }[kind], { ic: 'check', off: busy || !writable() })}</footer></div>`);
    if (kind === 'edit') {
      const e = edit, port = mentions, pending = JSON.stringify(normalizeMentions(e.mentionsIntent)) !== JSON.stringify(normalizeMentions(e.mentions));
      mentionsBox(dialog.querySelector('[data-r="emoods"]'), e.mentionsIntent, 'rmrd-edit', busy, m => {
        if (!stopped && edit === e && mentions === port && mentionsReady() && writable() && !e.busy && kinds.get(e.row.id) !== 'exterieur') e.mentionsIntent = m;
      }, pending, e, port, kinds.get(row.id) !== 'exterieur');
    }
  }
  async function saveEdit() {
    const e = edit, port = mentions; if (!e || e.busy || !writable()) return;
    const { kind, row, decoded, draft: d } = e; let request = null, wanted = e.mentions;
    const texts = decoded && (d.allergies !== decoded.allergies || d.notes !== decoded.notes);
    if (kind === 'edit') {
      const parsed = deskRequest({ ...d, type: 'hotel' }); if (!parsed.ok) { errors = parsed.errors; e.error = Object.values(parsed.errors)[0]; drawEdit(); return; }
      request = parsed.request; wanted = e.mentionsIntent;
      // Consignes transmises seulement si elles changent : une ligne ancienne n'est jamais réécrite par erreur.
      if (texts) try { request.details = details.encode({ type: 'hotel', notes: details.validate(decoded, 'notes', d.notes), allergies: details.validate(decoded, 'allergies', d.allergies) }); } catch (error) { e.error = error.message; drawEdit(); return; }
    }
    const moods = kind === 'edit' && kinds.get(row.id) !== 'exterieur' && JSON.stringify(normalizeMentions(wanted)) !== JSON.stringify(normalizeMentions(e.mentions));
    const record = kind !== 'edit' || texts || String(row.hotelRoom ?? '') !== d.room || String(row.client ?? '') !== d.name || Number(row.guests) !== Number(d.guests) || row.date !== d.date || row.time !== d.time;
    if (!record && !moods) { closeEdit(); return; }
    e.busy = true; e.error = ''; errors = {}; drawEdit();
    let message = { edit: 'Réservation modifiée.', cancel: 'Réservation annulée.', notify: 'Restaurant prévenu.' }[kind];
    try {
      if (record) await gateway.manage(kind, row, request);
      if (stopped || edit !== e) return;
      if (moods && (mentions !== port || !mentionsReady())) {
        message = (record ? message + ' ' : '') + (hasMentions(wanted) ? 'Informations client non confirmées.' : 'Effacement des mentions non confirmé.') + ' Vérifiez la fiche de la réservation.';
      } else if (moods) try { await port.write(row.id, e.mentions, wanted, e.mentionsRevision); } catch (error) { if (stopped || edit !== e) return; if (mentions === port && isForbidden(error)) throw error; message = error?.code === 'RM001' ? `${record ? message + ' ' : ''}Les informations client ont changé sur un autre poste. Rouvrez la réservation.` : `${record ? message + ' ' : ''}Les informations client n’ont pas été enregistrées.`; }
      if (stopped || edit !== e) return;
      closeEdit(); say(message); await reload();
    } catch (error) {
      if (stopped || edit !== e) return;
      if (isForbidden(error)) { refuse(error); return; }
      e.busy = false; e.error = manageFailure(error); drawEdit(); await reload();
      if (error?.code === 'RM001' && edit === e) { const fresh = rowOf(row.id); closeEdit(); say(fresh ? manageFailure(error) : 'Cette réservation n’est plus dans le suivi.'); }
    }
  }

  /* ---------- Rendu, lecture, cycle de vie ---------- */
  function clearToast() { win.clearTimeout(toastTimer); toastTimer = null; toast = null; painted.delete(R('toast')); R('toast').replaceChildren(); }
  function say(text) { win.clearTimeout(toastTimer); toast = text; paint(R('toast'), `<p>${icon('check')}<span>${esc(text)}</span></p>`); toastTimer = win.setTimeout(() => { toast = null; paint(R('toast'), ''); }, TOAST); }
  function draw() {
    if (!visible || gate) return;
    chrome();
    if (denied) return;
    ({ follow: followHTML, book: bookHTML, availability: availabilityHTML, notifications: notesHTML })[pane]();
    for (const node of steps) node.toggleAttribute('aria-busy', flow.state.phase === 'confirming');
    if (edit && !edit.busy) drawEdit();
  }
  /** Refus du serveur : plus aucune donnée client à l'écran, plus aucune requête. */
  function refuse(error) {
    problem = isForbidden(error) ? DENIED : error?.code === 'RECEPTION_SERVER_MISSING' ? error.message : 'Données non actualisées. Nouvel essai automatique.';
    if (!isForbidden(error)) { draw(); return; }
    clearToast(); denied = true; rows = []; kinds = new Map(); feed = []; draft = blank(); done = null; query = search.value = ''; closeEdit(); stop();
    for (const name of ['hero', 'filters', 'list', 'done', 'who', 'when', 'slots', 'extras', 'mentions', 'sum', 'look', 'services', 'notes']) { painted.delete(R(name)); R(name).replaceChildren(); }
    chrome(); for (const control of shell.querySelectorAll('.rmrd-main :is(button, input, textarea)')) control.disabled = true;
  }
  async function load() {
    if (stopped || gate || !online()) return;
    const source = gateway;
    try {
      const base = gateway.reservations(), extended = typed ? typed.reservations().catch(error => { if (isForbidden(error)) throw error; return null; }) : null;
      const [hotel, all, notes] = await Promise.all([base, extended, gateway.notifications()]);
      if (stopped || source !== gateway) return;
      // v2 complète v1 : les réservations Hôtel gardent leur projection d'origine.
      const extra = (all ?? []).filter(r => r?.type === 'exterieur' && typeof r.id === 'string' && !hotel.some(h => h.id === r.id)), next = [...hotel, ...extra];
      if (mentions) try { await mentions.load(hotel.map(r => r.id)); } catch (error) { if (isForbidden(error)) throw error; }
      if (stopped || source !== gateway) return;
      const first = !available; rows = next; kinds = new Map(next.map(r => [r.id, r.type === 'exterieur' ? 'exterieur' : 'hotel'])); feed = notes; lastSync = Date.now(); available = true; problem = '';
      if (draft.type === 'exterieur' && !outside() && !flow.locked) { const hadMentions = hasMentions(draft.mentions); Object.assign(draft, { type: 'hotel', mentions: EMPTY_MENTIONS }); if (hadMentions) say('Type de client modifié : informations client non conservées.'); }
      draw(); onRefresh?.();
      if (pane === 'book') await checkSlots({ force: first }); if (pane === 'availability') await readSeats({ force: first });
    } catch (error) { if (stopped || source !== gateway) return; available = false; refuse(error); onRefresh?.(error); }
  }
  const refresh = () => (pending ??= load().finally(() => { pending = null; }));
  async function reload() { await pending; await refresh(); }
  function show(next, { focus = false } = {}) {
    if (denied) return;
    pane = PANES.some(([key]) => key === next) ? next : 'follow'; menu = false; if (pane !== 'follow') focusRow = null;
    if (pane === 'book') settleDraft();
    draw(); R('main').scrollTop = 0;
    if (focus) shell.querySelector(`[data-pane="${pane}"] h2`)?.focus({ preventScroll: true });
    if (pane === 'book') void checkSlots(); if (pane === 'availability') void readSeats();
  }
  async function resolveExterior(action) {
    if (recoveryBusy || !writable() || !typed?.recovery?.key) return false;
    const source = typed;
    recoveryBusy = true; recoveryError = '';
    try {
      await source.resolve(action);
      return !stopped && typed === source;
    } catch (error) {
      if (stopped || typed !== source) return false;
      if (isForbidden(error)) { refuse(error); return false; }
      recoveryError = 'La demande a changé. Vérifiez le suivi avant de recommencer.';
      await reload();
      return false;
    } finally { if (!stopped && typed === source) { recoveryBusy = false; draw(); } }
  }
  function followReceipt(id) {
    filter = 'all'; query = search.value = ''; done = null; show('follow', { focus: true }); reveal(id);
  }
  const act = {
    pane: v => show(v, { focus: true }), menu: () => { menu = !menu; draw(); if (menu) R('menu').querySelector('button')?.focus(); }, help: () => { menu = false; draw(); host.help(); }, sync: () => { menu = false; draw(); void reload(); }, hours: () => { menu = false; draw(); host.go('administration'); }, theme: () => { host.theme(); draw(); }, news: () => { menu = false; draw(); host.news(); }, logout: () => host.logout(), lock: () => void lock(),
    filter: v => { filter = v; focusRow = null; draw(); }, clear: () => { query = search.value = ''; draw(); search.focus(); }, edit: (v, k) => openAction('edit', v, k), cancel: (v, k) => openAction('cancel', v, k), notify: (v, k) => openAction('notify', v, k),
    type: v => { if (flow.locked || !outside() || !Object.hasOwn(TYPES, v) || v === draft.type) return; const hadMentions = hasMentions(draft.mentions); change({ type: v, time: '', mentions: EMPTY_MENTIONS }); draw(); if (hadMentions) say('Type de client modifié : informations client non conservées.'); void checkSlots(); }, guests: v => { change({ guests: Number(v) }); void checkSlots(); }, day: v => { change({ date: v, time: '' }); void checkSlots(); }, service: v => { change({ service: v, time: '' }); void checkSlots(); }, time: v => { change({ time: v }); draw(); }, recheck: () => void checkSlots({ force: true }), confirm: () => void confirm(),
    again: async () => { const source = typed; if (done?.type === 'exterieur' && (!await resolveExterior('ack') || stopped || typed !== source)) return; done = null; show('book'); (R('who').querySelector('input') ?? shell).focus(); },
    see: () => followReceipt(done?.id), seereceipt: () => followReceipt(typed?.recovery?.reservationId),
    ackreceipt: () => void resolveExterior('ack'), dropreceipt: () => void resolveExterior('abandon'),
    lookday: v => { look.date = v; void readSeats(); }, lookguests: v => { look.guests = Number(v); void readSeats(); }, wish: v => { const [service, time] = v.split(' '); if (flow.locked) { show('book', { focus: true }); return; } done = null; wish = time; change({ date: look.date, service, time: '', ...(outside() ? { guests: look.guests } : {}) }); show('book', { focus: true }); if (missingForSlots(draft) === 'room') R('who').querySelector('input')?.focus(); },
    tab: v => { notesTab = v; draw(); }, read: v => void markRead([v]), readall: () => void markRead(unread().map(n => n.id)), opennote: v => { const n = receptionNotifications(feed).items.find(x => x.id === v); if (!n) return; filter = 'all'; query = search.value = ''; show('follow', { focus: true }); reveal(n.reservationId); if (!n.read) void markRead([v]); },
    eclose: () => closeEdit(), esave: () => void saveEdit(), eguests: v => { edit.draft.guests = Number(v); drawEdit(); }, eday: v => { Object.assign(edit.draft, { date: v, time: v === edit.row.date ? edit.row.time : '' }); if (!servicesForDate(v, engine).some(s => s.key === edit.service && s.enabled)) edit.service = servicesForDate(v, engine).find(s => s.enabled)?.key ?? edit.service; drawEdit(); }, eservice: v => { edit.service = v; if (!editTimes().includes(edit.draft.time)) edit.draft.time = ''; drawEdit(); }, etime: v => { edit.draft.time = v; drawEdit(); },
  };
  function reveal(id) { if (!id) return; focusRow = id; draw(); shell.querySelector(`[data-reservation="${win.CSS.escape(id)}"]`)?.scrollIntoView({ block: 'center' }); }
  const onClick = event => {
    if (event.target === dialog) { if (!edit?.busy) closeEdit(); return; }
    const t = event.target.closest('[data-act]');
    if (menu && !event.target.closest('.rmrd-menu') && t?.dataset.act !== 'menu') { menu = false; draw(); }
    if (t && !t.disabled && shell.contains(t)) act[t.dataset.act]?.(t.dataset.v, t.dataset.key);
  };
  const onInput = event => {
    const { name, value } = event.target;
    if (event.target === search) { query = value; draw(); return; }
    if (edit && dialog.contains(event.target)) { if (['room', 'name', 'allergies', 'notes'].includes(name)) edit.draft[name] = value; else if (name === 'eguests') edit.draft.guests = Number(value); return; }
    if (['room', 'name', 'allergies', 'notes'].includes(name)) { change({ [name]: value }); paint(R('sum'), sumHTML()); if (name === 'room') { paint(R('slots'), slotsHTML(false)); later(); } } else if (name === 'guests') { change({ guests: Number(value) }); paint(R('sum'), sumHTML()); later(); } else if (name === 'lookguests' && Number(value) > 0) { look.guests = Math.min(MAX_RECEPTION_GUESTS, Number(value)); win.clearTimeout(typing); typing = win.setTimeout(() => void readSeats(), TYPING); }
  };
  const onChange = event => { const { name, value } = event.target; if (event.target.type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(value) && act[name]) act[name](value < today() ? today() : value); else if (name === 'eguests') drawEdit(); };
  const onSubmit = event => { event.preventDefault(); if (!event.target.closest('dialog')) void checkSlots(); };
  const onKey = event => { if (event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'n' && visible && !edit && !stopped && !gate) { event.preventDefault(); show('book', { focus: true }); } else if (event.key === 'Escape' && menu) { menu = false; draw(); shell.querySelector('[data-key="menu"]')?.focus(); } };
  const onCancel = event => { event.preventDefault(); if (!edit?.busy) closeEdit(); };
  const onHours = () => { if (stopped) return; if (pane === 'book') void checkSlots(); else if (pane === 'availability') void readSeats(); else draw(); };
  shell.addEventListener('click', onClick); shell.addEventListener('input', onInput); shell.addEventListener('change', onChange); shell.addEventListener('submit', onSubmit); dialog.addEventListener('cancel', onCancel); doc.addEventListener('keydown', onKey); win.addEventListener('restomanager:hours', onHours);
  function stop() { stopped = true; available = false; win.clearInterval(timer); win.clearTimeout(typing); }

  /* ---------- Futur accès par profil : inactif sans port serveur ---------- */
  function purge() { clearToast(); closeEdit(); recoveryBusy = false; recoveryError = ''; rows = []; kinds = new Map(); feed = []; draft = blank(); done = null; wish = ''; query = search.value = ''; lastSync = null; available = false; board = { key: null, result: null }; seats = { date: null, result: null }; verdicts = { key: null, map: new Map() }; boardRun++; seatsRun++; verdictsRun++; flow.reset(); for (const node of shell.querySelectorAll('[data-r]')) if (!['main', 'booking'].includes(node.dataset.r) && !node.matches('[role="alert"], [role="status"]')) { painted.delete(node); node.replaceChildren(); } }
  async function openGate() {
    purge(); profile = null; gateway = typed = mentions = capacity = null; shell.hidden = true; gateBox.hidden = false; gate = { destroy() {} };
    const { mountReceptionProfiles } = await import('./desk-profiles.mjs?v=lf391desk3-lfrecmentions1');
    if (stopped) return;
    gate = mountReceptionProfiles(gateBox, { port: profiles, icon, onOpen: ({ profile: who, session }) => { gate.destroy(); gate = null; ({ gateway, typed = null, mentions = null, capacity = null } = session); profile = who; gateBox.hidden = true; shell.hidden = false; show('follow'); void refresh(); } });
  }
  async function lock() { if (!profile) return; menu = false; clearToast(); const closing = profiles.close(); await openGate(); await closing; }

  const guarded = profiles?.capability === 1;
  if (guarded) gate = { destroy() {} }; else show('follow');
  const ready = guarded ? openGate() : refresh();
  if (refreshMs > 0) timer = win.setInterval(() => { if (doc.visibilityState !== 'hidden') void refresh(); }, refreshMs);
  return {
    ready, refresh, show, get pane() { return pane; },
    /** L'hôte masque l'espace pendant la consultation des horaires, sans le détruire. */
    setVisible(value) { visible = value; if (value) { painted.delete(R('top')); draw(); } else { menu = false; closeEdit(); } },
    setOnline() { if (stopped || gate) return; if (!online()) { available = false; boardRun++; seatsRun++; verdictsRun++; } draw(); if (online()) return refresh(); },
    isDirty: () => !stopped && (Boolean(edit) || flow.locked || Boolean(draft.room || draft.name || draft.allergies || draft.notes || draft.time || hasMentions(draft.mentions))),
    discardDraft() { closeEdit(); if (flow.locked) return; draft = blank(); wish = ''; board = { key: null, result: null }; draw(); },
    destroy() { closeEdit(); stop(); gate?.destroy(); gate = { destroy() {} }; rows = []; feed = []; doc.removeEventListener('keydown', onKey); win.removeEventListener('restomanager:hours', onHours); win.clearTimeout(toastTimer); root.replaceChildren(); },
  };
}
