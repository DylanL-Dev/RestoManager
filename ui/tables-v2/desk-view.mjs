// LF414 — écran Tables complet du Responsable : maquette interactive validée le 30/12/2026.
//
// Présentation et parcours seulement. L'état vient de buildTablesView() (Tables V2) ; les gestes passent par
// desk-actions.mjs, la navigation par la page (`host`). Rien n'est simulé : une table ne change d'état que
// lorsque le service renvoie un nouvel instantané. Un départ demande toujours deux gestes humains.
import { esc } from '../live-floor/lf-icons.mjs?v=rm05b-lf382';
import { badgesHTML } from './tables-badges.mjs?v=rmtv1';
import { deskIcon as icon } from './desk-icons.mjs?v=lf414desk5';
import { buildTablesView, durationLabel, SORTS } from './tables-model.mjs?v=rmtv1';

const ROOM_STATE = { reserve: 'En réserve', closed: 'Fermée', unknown: 'À vérifier' };
const NEXT = 8, TICK = 15_000, TOAST = 4000, SETTLE = 1200, UNDO = 8000, COUNTS = [1, 2, 3, 4, 5, 6, 7, 8], MAX_GUESTS = 40;
const minutes = time => { const [h, m] = time.split(':').map(Number); return h * 60 + m; };
const clock = n => `${String(Math.floor(n / 60) % 24).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
const number = n => (n === null || n === undefined ? '<b class="rmtv-unknown">À vérifier</b>' : `<b>${n}</b>`);
const people = n => `${n} couvert${n > 1 ? 's' : ''}`;
const at = c => (c.numbers.length > 1 ? 'aux ' : 'à la ') + c.label.toLowerCase();
const hour = stamp => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(stamp);

export function mountDesk(slot, { read, actions, ranks, host }) {
  const doc = slot.ownerDocument, win = doc.defaultView;
  const options = { roomId: null, filter: 'all', sort: 'number', query: '' };
  const ui = { open: null, step: null, pick: null, shown: null, more: false, error: '', conflict: null, form: null, menu: false, find: false, all: false, full: false, stats: false };
  let view = null, snapshot = null, access = null, visible = false, running = false, destroyed = false, states = new Map(), opener = null, toast = null, toastTimer = null, settleTimer = null, scroll = 0, cached = null, unsettled = null, charge = '', native = false;

  slot.innerHTML = `<div class="rmdk">
   <header class="rmdk-top"><a class="rmdk-logo" href="v3-connected.html#tables" aria-label="LiveFloor"><img src="asset/brand/livefloor-horizontal-couleur-fond-sombre.svg" width="1141" height="256" alt=""></a>
    <label class="rmdk-find">${icon('search')}<span class="rmdk-sr">Rechercher un client, une chambre ou une table</span><input type="search" name="desk-query" placeholder="Client, chambre, table" autocomplete="off"></label>
    <div class="rmdk-modes" data-r="modes" role="group" aria-label="Affichage du service"></div>
    <p class="rmdk-clock" data-r="clock"></p><p class="rmdk-sync" data-r="sync" role="status"></p><div class="rmdk-tools" data-r="tools"></div></header>
   <div class="rmdk-modes rmdk-modes--low" data-r="low" role="group" aria-label="Affichage du service"></div>
   <div class="rmdk-body"><nav class="rmdk-side" data-r="side" aria-label="Principale"></nav>
    <div class="rmdk-scroll" data-r="scroll"><h1 class="rmdk-sr" tabindex="-1">Tables du service</h1>
     <div class="rmtv rmdk-main"><div data-r="notice"></div><div class="rmtv-body" data-r="arrivals"></div><div class="rmtv-work"><div data-r="tables"></div><div class="rmtv-cols" data-r="cols"></div></div><div data-r="stats"></div>
      <dialog class="rmtv-sheet rmdk-sheet" aria-labelledby="rmdk-sheet-title"></dialog></div></div></div>
   <nav class="rmdk-tabs" data-r="tabs" aria-label="Principale"></nav><div class="rmdk-menu" data-r="menu" id="rmdk-menu" hidden></div><div class="rmdk-toast" data-r="toast" role="status"></div><p class="rmdk-sr" data-r="live" role="status"></p></div>`;
  const root = slot.firstElementChild, R = name => root.querySelector(`[data-r="${name}"]`), sheet = root.querySelector('dialog'), input = root.querySelector('input[name="desk-query"]');

  /* ---------- Écriture du DOM : seulement ce qui a changé, focus et saisie gardés ---------- */
  const painted = new WeakMap();
  function paint(node, html) {
    if (painted.get(node) === html) return;
    const active = node.contains(doc.activeElement) ? doc.activeElement : null, key = active?.dataset.key, caret = active?.matches?.('input:not([type="number"])') ? active.selectionStart : null;
    const strips = [...node.querySelectorAll('.rmtv-seg')].map(n => n.scrollLeft);
    node.innerHTML = html; painted.set(node, html);
    node.querySelectorAll('.rmtv-seg').forEach((n, i) => { n.scrollLeft = strips[i] ?? 0; });
    if (!key) return;
    const next = node.querySelector(`[data-key="${win.CSS.escape(key)}"]`);
    next?.focus({ preventScroll: true });
    if (caret !== null) next?.setSelectionRange?.(caret, caret);
  }
  const btn = (cls, act, label, { ic = '', v = '', key = act + v, off = false } = {}) => `<button type="button" class="rmtv-btn ${cls}" data-act="${act}" data-v="${esc(v)}" data-key="${esc(key)}"${off || running ? ' disabled' : ''}>${ic ? icon(ic) : ''}<span>${label}</span></button>`;
  const tool = (act, ic, label, extra = '', more = '') => `<button type="button" class="rmdk-ib" data-act="${act}" data-key="${act}" aria-label="${esc(label)}" title="${esc(label)}"${extra}>${icon(ic)}${more}</button>`;

  /* ---------- Enveloppe ---------- */
  const modesHTML = () => `<button type="button" aria-current="page" data-key="m-tables">${icon('layout-grid')}<span>Tables</span></button><button type="button" data-act="floor" data-key="m-floor"${host.canFloor() ? '' : ' disabled'}>${icon('map')}<span>Live Floor</span></button><button type="button" class="rmdk-hot" data-act="rush" data-key="m-rush"${host.canRush() ? '' : ' disabled'}>${icon('zap')}<span>Coup de feu</span></button>`;
  function navHTML() {
    const waiting = host.waiting();
    return [['tables', 'layout-grid', 'Tables'], ['reservations', 'calendar-days', 'Réservations'], ['reservationForm', 'user-plus', '<span class="rmdk-long">Ajouter un client</span><span class="rmdk-short">Ajouter</span>'], ['passages', 'utensils-crossed', 'Passages'], ['administration', 'settings', 'Gestion']]
      .map(([id, ic, label]) => `<button type="button" data-act="go" data-v="${id}" data-key="go-${id}"${id === 'tables' ? ' aria-current="page"' : ''}>${icon(ic)}<span>${label}</span>${id === 'reservations' && waiting ? `<b aria-label="${esc(waiting)} attendues">${esc(waiting)}</b>` : ''}</button>`).join('');
  }
  function syncLabel() {
    if (view.status === 'error') return ['off', 'À vérifier'];
    if (view.status !== 'ready') return ['off', 'Synchronisation'];
    return view.fresh ? ['on', 'À jour'] : ['off', win.navigator.onLine === false ? 'Hors ligne' : 'À vérifier'];
  }
  function menuHTML() {
    const [, label] = syncLabel(), item = (act, ic, title, note = '') => `<button type="button" data-act="${act}" data-key="${act}">${icon(ic)}<span><b>${title}</b>${note ? `<small>${note}</small>` : ''}</span></button>`;
    // En plein écran, la colonne et la barre basse s'effacent : le menu garde l'accès aux autres écrans.
    const leave = ui.full ? [['reservations', 'calendar-days', 'Réservations'], ['reservationForm', 'user-plus', 'Ajouter un client'], ['passages', 'utensils-crossed', 'Passages'], ['administration', 'settings', 'Gestion']]
      .map(([id, ic, title]) => `<button type="button" data-act="go" data-v="${id}" data-key="menu-${id}">${icon(ic)}<span><b>${title}</b></span></button>`).join('') + '<hr>' : '';
    return `<p><b>${esc(host.venue() || 'Service partagé')}</b><small>Compte Responsable partagé</small></p>` + leave + item('refresh', 'refresh-cw', 'Actualiser les données', `${label}${view.updatedAt ? ', ' + hour(view.updatedAt) : ''}`)
      + (host.canArrivalSettings() ? item('arrival-settings', 'settings', 'Régler la limite des arrivées') : '') + item('theme', host.dark() ? 'sun' : 'moon', host.dark() ? 'Thème clair' : 'Thème sombre') + item('help', 'help', 'Aide et entraînement') + item('legacy', 'arrow-left', 'Écran précédent', 'Revient à la prochaine visite') + item('logout', 'log-out', 'Se déconnecter');
  }
  function chrome() {
    const [state, label] = syncLabel(), unread = host.unread();
    paint(R('modes'), modesHTML()); paint(R('low'), modesHTML()); paint(R('side'), navHTML()); paint(R('tabs'), navHTML());
    paint(R('clock'), view.clock ? `<span class="rmdk-sr">Heure du service </span>${esc(view.clock)}` : '');
    paint(R('sync'), `<i data-on="${state === 'on'}"></i><span>${label}</span>`);
    paint(R('tools'), tool('find', 'search', 'Rechercher', ` aria-expanded="${ui.find}"`) + tool('full', ui.full ? 'minimize' : 'maximize', ui.full ? 'Quitter le plein écran' : 'Plein écran', ` aria-pressed="${ui.full}"`)
      + (host.canHelp() ? tool('help', 'help', 'Aide') : '') + tool('bell', 'bell', unread ? `Notifications, ${unread} non lues` : 'Notifications', ` aria-haspopup="dialog" aria-controls="serviceReminderPanel" aria-expanded="${host.notificationsOpen()}"`, unread ? `<b aria-hidden="true">${esc(unread)}</b>` : '')
      + `<button type="button" class="rmdk-who" data-act="menu" data-key="menu" aria-expanded="${ui.menu}" aria-controls="rmdk-menu" aria-label="Compte : Service partagé, Responsable"><i aria-hidden="true"><img src="asset/brand/favicon.svg" width="34" height="34" alt=""></i><span><b>Service partagé</b><small>Responsable</small></span></button>`);
    paint(R('menu'), ui.menu ? menuHTML() : ''); R('menu').hidden = !ui.menu;
    root.toggleAttribute('data-full', ui.full); root.toggleAttribute('data-find', ui.find);
  }

  /* ---------- Bloc Arrivées ---------- */
  const claimHTML = g => (g?.claim.label ? `<p class="rmtv-claim" data-claim="${g.claim.state}">${icon(g.claim.state === 'mine' ? 'walk' : 'lock-keyhole')}<span>${esc(g.claim.label)}</span></p>` : '');
  /** Pris en charge ailleurs, ou à vérifier : aucun bouton. Le serveur refuserait, et le client n'est pas à nous. */
  const canInstall = g => !['other', 'unknown', 'mine'].includes(g.claim.state) && actions.allowed('install', g.id);
  const rankHTML = numbers => {
    const r = ranks.of(snapshot.tables.find(t => t.number === numbers[0])?.id);
    return r ? `<p class="rmdk-rank"><i${r.color ? ` style="background:${r.color}"` : ''} aria-hidden="true"></i>${esc(/^rang\b/i.test(r.name) ? r.name : 'Rang ' + r.name)}</p>` : '';
  };
  function arrivalHTML(a) {
    const where = a.tables.length ? `${a.tables.length > 1 ? 'Tables' : 'Table'} ${a.tables.join(' + ')} proposée${a.tables.length > 1 ? 's' : ''}` : 'Table à choisir';
    return `<article class="rmtv-ar" data-claim="${a.claim.state}"><div><strong>${esc(a.name)}, ${a.guests} pers.</strong><small>${where}${a.room ? `, chambre ${esc(a.room)}` : ''}${a.arrived ? ' · arrivée signalée' : ''}</small></div>${badgesHTML(a.badges)}${claimHTML(a)}${canInstall(a) ? btn('rmtv-btn--light', 'guest', 'Installer', { ic: 'walk', v: a.id, key: 'arr-' + a.id }) : ''}</article>`;
  }
  function arrivalsHTML() {
    const { arrivals: a, totals: t, capacity: c } = view;
    const kpis = `<dl class="rmtv-kp"><div><dt>installés</dt><dd>${t.seated}</dd></div><div><dt>attendus</dt><dd>${t.waiting}</dd></div><div><dt>à vérifier</dt><dd>${t.toCheck}</dd></div><div><dt><span class="rmdk-seats">places </span>libres</dt><dd>${c?.freeSeats ?? '<span title="À vérifier">–<span class="rmtv-sr"> à vérifier</span></span>'}</dd></div></dl>`;
    if (!a.items.length) return `<section class="rmtv-arr" aria-label="Prochaines arrivées" data-guide="arrivees"><header><h2>Aucune arrivée à venir</h2>${kpis}</header></section>`;
    return `<section class="rmtv-arr${ui.all ? ' is-all' : ''}" aria-label="Prochaines arrivées" data-guide="arrivees"><header><h2>À ${esc(a.time)}</h2><span>${a.items.length} arrivée${a.items.length > 1 ? 's' : ''}, ${people(a.covers)}</span><span class="rmtv-in">${a.inMinutes > 0 ? 'dans ' + durationLabel(a.inMinutes) : 'maintenant'}</span>${a.items.length > 2 ? `<button type="button" class="rmtv-more" data-act="all" data-key="all" aria-expanded="${ui.all}">${ui.all ? 'Réduire' : 'Voir les ' + a.items.length}</button>` : ''}${kpis}</header><div class="rmtv-al">${a.items.map(arrivalHTML).join('')}</div></section>`;
  }

  /* ---------- Tables ---------- */
  function cardAction(c) {
    const g = c.guest;
    if (c.state === 'free' && c.numbers.length === 1) return actions.allowed('passage') ? btn('', 'table', 'Passage', { ic: 'user-plus', v: c.key, key: 'walk-' + c.key }) : '';
    if (c.state === 'soon') return canInstall(g) ? btn('rmtv-btn--main', 'guest', 'Installer', { ic: 'walk', v: g.id, key: 'in-' + g.id }) : '';
    if (c.state === 'late') return canInstall(g) || actions.allowed('no-show', g.id) ? btn('rmtv-btn--warn', 'guest', 'Vérifier', { ic: 'clock-3', v: g.id, key: 'late-' + g.id }) : '';
    if (c.state === 'over') return actions.allowed('release', g.id) ? btn('rmtv-btn--warn', 'guest', 'Vérifier le départ', { v: g.id, key: 'over-' + g.id }) : '';
    return '';
  }
  function cardHTML(c) {
    const was = states.get(c.key), just = was !== undefined && was !== c.state && ['seated', 'free'].includes(c.state), g = c.guest, shown = g && c.state !== 'later' ? g.badges : [];
    const title = c.numbers.length > 1 ? `<span>${c.numbers[0]}</span>${c.numbers.slice(1).map(n => `${icon('link-2')}<span>${n}</span>`).join('')}<span class="rmtv-sr"> tables fusionnées</span>` : `Table ${c.numbers[0]}`;
    const marks = badgesHTML(shown.filter(b => b.key !== 'allergy'), { compact: true }), rank = rankHTML(c.numbers);
    return `<article class="rmtv-tb" data-state="${c.state}" data-card="${esc(c.key)}"${c.numbers.length > 1 ? ' data-merged' : ''}${just ? ' data-just' : ''}>
     <div class="rmtv-r1"><h3>${title}</h3><span class="rmtv-st">${esc(c.status)}</span></div>
     <button type="button" class="rmtv-open" data-act="card" data-v="${esc(c.key)}" data-key="open-${esc(c.key)}"><span class="rmtv-sr">${esc(c.label)}, ${esc(c.status)}, </span>${g && !['later', 'reserve', 'closed'].includes(c.state) ? `<span class="rmdk-name">${esc(g.name)}</span><span class="rmdk-pax">${g.guests} pers.</span>` : `<span class="rmdk-name">${esc(c.title)}</span>`}</button>
     <p class="rmtv-sb">${esc(c.detail)}</p>${badgesHTML(shown.filter(b => b.key === 'allergy'))}
     <div class="rmtv-ft">${c.progress !== null ? `<div class="rmtv-gg" role="img" aria-label="${c.progress} % du temps prévu"><i style="width:${c.progress}%"></i></div>` : ''}${rank || marks ? `<div class="rmdk-foot">${rank}${marks}</div>` : ''}${['soon', 'late'].includes(c.state) ? claimHTML(g) : ''}${cardAction(c)}</div></article>`;
  }
  function tablesHTML() {
    const rooms = view.query ? `<h2>Résultats</h2>` : view.rooms.length > 1 ? `<div class="rmtv-seg" role="group" aria-label="Salle">${view.rooms.map(r => `<button type="button" data-act="room" data-v="${esc(r.id)}" data-key="room-${esc(r.id)}" aria-pressed="${r.id === view.roomId}">${esc(r.name)}${ROOM_STATE[r.state] ? ` <small>${ROOM_STATE[r.state].toLowerCase()}</small>` : ''}</button>`).join('')}<button type="button" data-act="room" data-v="all" data-key="room-all" aria-pressed="${view.roomId === 'all'}">Toutes</button></div>` : `<h2>${esc(view.rooms[0]?.name ?? 'Tables')}</h2>`;
    const filters = `<div class="rmtv-seg rmtv-seg--f" role="group" aria-label="Filtrer les tables" data-guide="filtres">${view.filters.map(f => `<button type="button" data-act="filter" data-v="${f.key}" data-key="f-${f.key}" aria-pressed="${f.key === view.filter}">${f.label} <b>${f.count}</b></button>`).join('')}</div>`;
    const sort = `<label class="rmtv-sort"><span>Trier</span><select name="desk-sort" data-key="sort">${SORTS.map(s => `<option value="${s.key}"${s.key === view.sort ? ' selected' : ''}>${s.label}</option>`).join('')}</select></label>`;
    return `<section class="rmtv-box rmtv-tables" aria-label="Tables" data-guide="tables"><div class="rmtv-hd">${rooms}${sort}${filters}</div>${view.cards.length ? `<div class="rmtv-grid">${view.cards.map(cardHTML).join('')}</div>` : `<div class="rmtv-empty">${icon('layout-grid')}<h3>${view.query ? 'Aucun client ni aucune table trouvés' : 'Aucune table dans ce filtre'}</h3>${view.allCards.length ? btn('', 'reset', 'Voir toutes les tables') : ''}</div>`}</section>`;
  }

  /* ---------- Colonne : ensuite, seuil d'arrivées, capacité ouverte ---------- */
  function nextHTML() {
    const later = view.arrivals.later;
    return `<section class="rmtv-box" aria-label="Ensuite"><h2>Ensuite</h2>${later.length ? `<div class="rmdk-next">${later.slice(0, NEXT).map(a => `<button type="button" data-act="guest" data-v="${esc(a.id)}" data-key="next-${esc(a.id)}"><b>${esc(a.time)}</b><span>${esc(a.name)}, ${a.guests} pers.${a.late ? ' <em class="rmdk-late">Présence à vérifier</em>' : ''}</span><em>${a.tables.length ? (a.tables.length > 1 ? 'Tables ' : 'Table ') + a.tables.join(' + ') : 'Table à choisir'}</em></button>`).join('')}</div>${later.length > NEXT ? btn('rmdk-link', 'go', `Voir les ${later.length - NEXT} suivantes`, { v: 'reservations', key: 'next-all' }) : ''}` : '<p class="rmtv-note">Aucune autre arrivée prévue.</p>'}</section>`;
  }
  /** Seuil d'arrivées : calcul du service existant (RestoRush), sur la capacité réellement ouverte. */
  function chargeHTML() {
    const service = snapshot.service, slots = [];
    for (let at = service ? Math.max(minutes(service.start), minutes(snapshot.now.time)) : Infinity; service && slots.length < 3 && at <= minutes(service.end);) {
      const slotAt = host.slot(snapshot.now.date, clock(at)); if (!slotAt) break;
      slots.push({ ...slotAt, load: view.fresh ? host.charge({ date: snapshot.now.date, time: clock(at), guests: 0 }, snapshot.reservations) : null }); at = Math.max(slotAt.end, at + 1);
    }
    if (!slots.length) return '';
    const known = slots.every(s => s.load), full = known && slots.some(s => s.load.current >= s.load.limit);
    return `<section class="rmtv-box" aria-label="Suivi des arrivées"><div class="rmtv-hd"><h2>Suivi des arrivées</h2><span class="rmdk-pill" data-tone="${known ? (full ? 'warn' : 'ok') : 'unknown'}">${known ? (full ? 'Seuil atteint' : 'Sous le seuil') : 'À vérifier'}</span></div>${slots.map(s => `<div class="rmdk-load"${s.load && s.load.current >= s.load.limit ? ' data-full' : ''}><p><span>${clock(s.start)} à ${clock(s.end)}</span><b>${s.load ? `${s.load.current} / ${s.load.limit} couverts` : 'À vérifier'}</b></p><div class="rmtv-gg"><i style="width:${s.load ? Math.min(100, s.load.limit ? s.load.current / s.load.limit * 100 : 100) : 0}%"></i></div></div>`).join('')}</section>`;
  }
  function capacityHTML() {
    const c = view.capacity, seats = id => snapshot.tables.filter(t => t.roomId === id && t.active !== false).reduce((n, t) => n + t.capacity, 0);
    return `<section class="rmtv-box" aria-label="Capacité du service" data-guide="capacite"><h2>Capacité ouverte : ${Number.isSafeInteger(c?.openSeats) ? `${c.openSeats} places` : 'à vérifier'}</h2>
     <ul class="rmtv-rooms">${view.rooms.map(r => `<li><span>${esc(r.name)}</span><b>${r.state === 'open' ? `${seats(r.id)} places` : r.state === 'unknown' ? 'État à vérifier' : `${ROOM_STATE[r.state]}, non comptée`}</b></li>`).join('')}<li><span>Total de l’établissement</span>${number(c?.physicalSeats)}</li></ul>
     <div class="rmtv-two"><div>${number(c?.freeSeats)}<strong>Places libres</strong><small>Ouvertes, sans client ni réservation pendant un repas</small></div><div>${number(c?.bookableSeats)}<strong>Réservables</strong><small>Dans la limite du seuil d’arrivées de l’heure</small></div></div></section>`;
  }
  /** Couverts servis par jour : même source et même définition que Gestion → Rapports (terminés ou libérés). */
  function statsHTML() {
    const day = back => new Date(Date.parse(snapshot.now.date + 'T12:00Z') - back * 86_400_000), served = new Map();
    for (const r of snapshot.reservations) if (['completed', 'released'].includes(r.status)) served.set(r.date, (served.get(r.date) ?? 0) + (Number(r.guests) || 0));
    const days = Array.from({ length: 14 }, (_, i) => { const d = day(13 - i), key = d.toISOString().slice(0, 10); return { key, letter: 'DLMMJVS'[d.getUTCDay()], name: new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'long', day: 'numeric' }).format(d), n: served.get(key) ?? 0 }; });
    const max = Math.max(1, ...days.map(d => d.n)), week = days.slice(7).reduce((n, d) => n + d.n, 0);
    return `<section class="rmtv-box rmdk-stats"><button type="button" data-act="stats" data-key="stats" aria-expanded="${ui.stats}">${icon('chart')}<b>Statistiques</b><small>${people(week)} en 7 jours</small>${icon('chevron-down')}</button>${ui.stats ? `<p class="rmtv-note">Couverts servis et terminés sur 14 jours. Les 7 derniers sont en vert.</p><ul class="rmdk-bars">${days.map((d, i) => `<li${i > 6 ? ' data-week' : ''}><span class="rmtv-sr">${d.name} : ${people(d.n)}</span><b aria-hidden="true">${d.n}</b><i style="height:${Math.round(d.n / max * 72)}px"></i><span aria-hidden="true">${d.letter}</span></li>`).join('')}</ul>${btn('rmdk-link', 'reports', 'Ouvrir les rapports')}` : ''}</section>`;
  }

  /* ---------- Fiche ---------- */
  const cardOf = id => view.allCards.find(c => c.guest?.id === id) ?? null;
  function subject() {
    if (!ui.open || view.status !== 'ready') return null;
    if (ui.open.kind === 'table') { const card = view.allCards.find(c => c.key === ui.open.id); return card ? { card, guest: null } : null; }
    const card = cardOf(ui.open.id), guest = card?.guest ?? [...view.arrivals.items, ...view.arrivals.later].find(a => a.id === ui.open.id);
    return guest ? { card, guest } : null;
  }
  /** Les propositions coûtent un calcul : refaites seulement quand le service, l'heure ou la demande change. */
  function choices(kind, id) {
    const key = JSON.stringify([kind, id, snapshot.revision, snapshot.now.time, view.fresh, view.roomsUnverified, ui.form?.guests]);
    if (cached?.key !== key) cached = { key, value: kind === 'install' ? actions.installChoices(id) : kind === 'move' ? actions.moveChoices(id) : actions.walkChoices(ui.form.guests) };
    const list = cached.value.choices;
    // Ce qui a été montré est ce qui sera confirmé : une proposition devenue différente est désélectionnée.
    const now = list.find(c => c.key === ui.pick);
    if (ui.pick && ui.shown && (!now || JSON.stringify([now.moves, now.numbers]) !== JSON.stringify([ui.shown.moves, ui.shown.numbers]))) { ui.pick = ui.shown = null; ui.error = 'La proposition a changé. Choisissez de nouveau une table.'; }
    if (!ui.pick && kind === 'install' && !ui.error && list[0]) ui.pick = list[0].key;
    ui.shown = list.find(c => c.key === ui.pick) ?? null;
    return cached.value;
  }
  function picksHTML({ choices: list, message }, legend) {
    if (!list.length) return `<p class="rmtv-note" role="status">${esc(message)}</p>`;
    const top = ui.more ? list : [...new Set([...list.slice(0, 3), ...(ui.shown ? [ui.shown] : [])])];
    return `<fieldset class="rmdk-pick"><legend>${legend}</legend>${top.map(c => `<button type="button" data-act="pick" data-v="${c.key}" data-key="pick-${c.key}" aria-pressed="${c.key === ui.pick}"><span><b>${esc(c.label)}</b> <small>${c.seats} places, ${esc(c.room)}</small></span>${c.detail ? `<em>${esc(c.detail)}</em>` : ''}</button>`).join('')}${list.length > top.length ? btn('rmdk-link', 'more', `Voir les ${list.length} tables possibles`) : ''}</fieldset>${ui.shown?.moves.length ? `<div class="rmtv-alert"><div><b>Une autre réservation change de table</b>${ui.shown.moves.map(esc).join('<br>')}</div></div>` : ''}`;
  }
  const alert = (title, text, tone = '') => `<div class="rmtv-alert${tone}"${tone ? ' role="alert"' : ''}><div><b>${title}</b>${text}</div></div>`;
  function installHTML(g, late) {
    if (['other', 'mine'].includes(g.claim.state)) return alert(esc(g.claim.label), 'L’installation est réservée à la personne qui accompagne ce client.');
    if (g.claim.state === 'unknown') return alert('Prise en charge à vérifier', 'L’installation revient dès que le service confirme qui accompagne ce client.');
    if (!actions.allowed('install', g.id)) return `<p class="rmtv-note">${view.fresh ? 'Installation indisponible pour cette réservation.' : 'Les actions reviennent avec la connexion.'}</p>`;
    const found = choices('install', g.id);
    return (late ? alert('Client non signalé', 'Vérifiez sa présence avant de l’installer ou de le marquer absent.') : '') + picksHTML(found, 'Table proposée, modifiable jusqu’à l’installation')
      + (found.choices.length ? btn('rmtv-btn--main', 'install', ui.shown ? `Installer ${at(ui.shown)}` : 'Choisissez une table', { ic: 'check', off: !ui.shown }) : '');
  }
  function walkHTML() {
    const f = ui.form, found = choices('walk', null);
    return `<fieldset class="rmdk-nums"><legend>Couverts</legend>${COUNTS.map(n => `<button type="button" data-act="guests" data-v="${n}" data-key="n-${n}" aria-pressed="${n === f.guests}">${n}</button>`).join('')}<label>Autre<input type="number" inputmode="numeric" min="1" max="${MAX_GUESTS}" name="guests" data-key="n-other" value="${f.guests || ''}"></label></fieldset>
     <div class="rmtv-seg" role="group" aria-label="Type de client"><button type="button" data-act="hotel" data-v="" data-key="t-ext" aria-pressed="${!f.hotel}">Extérieur</button><button type="button" data-act="hotel" data-v="1" data-key="t-hot" aria-pressed="${f.hotel}">Hôtel</button></div>
     ${f.hotel ? `<label class="rmdk-field">Chambre (facultatif)<input name="room" maxlength="12" autocomplete="off" data-key="i-room" value="${esc(f.room)}"></label>` : ''}${actions.names() ? `<label class="rmdk-field">Nom (facultatif)<input name="name" maxlength="120" autocomplete="off" data-key="i-name" value="${esc(f.name)}"></label>` : ''}
     ${picksHTML(found, 'Table constatée libre en salle')}${found.choices.length ? btn('rmtv-btn--main', 'walk', ui.shown ? `Installer ${f.guests} pers. ${at(ui.shown)}` : 'Choisissez une table', { ic: 'check', off: !ui.shown }) : ''}`;
  }
  function seatedHTML(g, card) {
    const place = card.label.toLowerCase(), can = id => actions.allowed(id, g.id);
    if (ui.step === 'release') return alert(`Libérer ${card.numbers.length > 1 ? 'les' : 'la'} ${place} ?`, 'Confirmez que les clients sont partis et que la table est vide.') + btn('rmtv-btn--main', 'release', `Oui, libérer ${card.numbers.length > 1 ? 'les' : 'la'} ${place}`, { ic: 'check' }) + btn('', 'step', 'Ne pas libérer', { key: 'step-back' });
    if (ui.step === 'move') return picksHTML(choices('move', g.id), 'Nouvelle table') + (ui.shown ? btn('rmtv-btn--main', 'move', `Déplacer de ${place} vers ${ui.shown.label.toLowerCase()}`, { ic: 'arrow-left-right' }) : '') + btn('', 'step', 'Conserver la table', { key: 'step-back' });
    const over = card.state === 'over', gone = can('release') ? btn(over ? 'rmtv-btn--main' : '', 'step', over ? 'Les clients sont partis' : 'Les clients sont partis, libérer', { ic: 'check', v: 'release' }) : '', move = can('move') ? btn('', 'step', 'Changer de table', { ic: 'arrow-left-right', v: 'move' }) : '';
    return (over ? alert(card.detail, 'La table reste occupée tant que vous n’avez pas confirmé le départ.') + gone + btn('', 'close', 'Encore à table', { ic: 'clock-3', key: 'still' }) + move : move + gone) || '<p class="rmtv-note">Les actions reviennent avec la connexion.</p>';
  }
  function sheetHTML({ card, guest: g }) {
    const title = card ? card.label : g.name, state = card?.state ?? (g.late ? 'late' : 'soon');
    const facts = [['État', card?.status ?? 'Attendus'], ...(card ? [['Salle', card.room], ['Places', card.seats]] : []), ...(g ? [['Client', g.name], ['Couverts', g.guests], [['seated', 'over'].includes(state) ? 'Réservation' : 'Heure prévue', g.time], ...(g.room ? [['Chambre', g.room]] : [])] : []), ...(card?.state === 'seated' ? [['Temps prévu', card.detail]] : [])];
    let body = '';
    if (!g) body = card.state === 'free' ? (actions.allowed('passage') ? walkHTML() : '<p class="rmtv-note">Le passage n’est pas disponible maintenant. Vérifiez le service ouvert et la connexion.</p>') : `<p class="rmtv-note">${esc([card.title, card.detail].join('. '))}.</p>`;
    else if (['seated', 'over'].includes(state)) body = seatedHTML(g, card);
    else if (ui.step === 'no-show') body = alert(`Marquer ${esc(g.name)} absent ?`, 'La réservation est clôturée et sa table redevient disponible.') + btn('rmtv-btn--main', 'no-show', 'Oui, marquer absent', { ic: 'user-x' }) + btn('', 'step', 'Annuler', { key: 'step-back' });
    else body = installHTML(g, state === 'late') + (state === 'late' && actions.allowed('no-show', g.id) ? btn('', 'step', 'Marquer absent', { ic: 'user-x', v: 'no-show' }) : '');
    if (ui.conflict) body = alert('Chambre déjà utilisée', 'Continuez seulement si ce client est bien un occupant distinct.') + btn('rmtv-btn--main', 'conflict', 'Oui, occupant distinct', { ic: 'check' }) + btn('', 'no-conflict', 'Annuler');
    return `<div class="rmtv-sheet-in"><div class="rmtv-hd"><h2 id="rmdk-sheet-title">${esc(title)}</h2><button type="button" class="rmtv-ib rmtv-ib--soft" data-act="close" data-key="close" aria-label="Fermer la fiche">${icon('x')}</button></div>
     ${badgesHTML(g?.badges ?? [])}<dl class="rmtv-dl">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>${ui.error ? `<p class="rmdk-error" role="alert">${esc(ui.error)}</p>` : ''}${body}${g && !ui.step && !ui.conflict ? btn('rmdk-link', 'booking', 'Ouvrir la réservation', { v: g.id, key: 'booking' }) : ''}</div>`;
  }
  const clean = () => Object.assign(ui, { step: null, pick: null, shown: null, more: false, error: '', conflict: null });
  function openSheet(kind, id, from) {
    if (running) return;
    clean(); opener = from; ui.open = { kind, id }; ui.menu = false; cached = null;
    const card = kind === 'table' ? view.allCards.find(c => c.key === id) : null;
    ui.form = card ? { guests: Math.min(2, card.seats), hotel: false, room: '', name: '' } : null;
    if (card?.state === 'free') ui.pick = card.numbers.join(',');
    drawSheet();
  }
  function closeSheet({ focus = true } = {}) {
    if (!ui.open) return;
    ui.open = ui.form = null; clean(); cached = null;
    if (sheet.open) sheet.close();
    sheet.innerHTML = ''; painted.delete(sheet);
    if (focus && opener) (root.querySelector(`[data-key="${win.CSS.escape(opener)}"]`) ?? root.querySelector('h1')).focus({ preventScroll: true });
    opener = null;
  }
  function drawSheet() {
    if (!ui.open) return;
    if (view.status === 'ready' && !actions.settled() && settling()) return;
    const found = subject();
    // Client parti, table prise ou accès retiré depuis un autre poste : la fiche ne garde rien d'ancien.
    if (!found) { const lost = view.status === 'ready' && !running; closeSheet(); if (lost) say('La situation a changé sur un autre poste.'); return; }
    paint(sheet, sheetHTML(found));
    if (!sheet.open && visible) { sheet.showModal(); sheet.querySelector('[data-act="close"]').focus(); }
  }

  /* ---------- Rendu ---------- */
  function say(text, undo = null) {
    win.clearTimeout(toastTimer); toast = { text, undo };
    paintToast(); toastTimer = win.setTimeout(() => { toast = null; paintToast(); }, undo ? UNDO : TOAST);
  }
  const paintToast = () => paint(R('toast'), toast ? `<p>${icon('check')}<span>${esc(toast.text)}</span>${toast.undo ? '<button type="button" data-act="undo" data-key="undo">Annuler</button>' : ''}</p>` : '');
  const message = (title, body, { bad = false, ic = 'clock-3' } = {}) => `<div class="rmtv-alert${bad ? ' rmtv-alert--bad' : ''}" role="${bad ? 'alert' : 'status'}">${icon(ic)}<div><b>${title}</b>${body}</div>${bad ? btn('', 'refresh', 'Réessayer', { ic: 'refresh-cw', key: 'retry' }) : ''}</div>`;
  /**
   * À chaque mise à jour, salles et prises en charge sont relues juste après le service. Garder l'image attestée pendant
   * ce court instant (borné) évite de faire clignoter toutes les tables. Hors ligne ou au-delà : l'état réel s'affiche.
   */
  function settling(next = view) {
    if (next.status !== 'ready' || !next.fresh || (actions.settled() && next.capacity?.openSeats != null)) { unsettled = null; return false; }
    unsettled ??= win.performance.now();
    if (win.performance.now() - unsettled >= SETTLE) return false;
    win.clearTimeout(settleTimer); settleTimer = win.setTimeout(() => draw(), 60); return true;
  }
  function draw() {
    if (destroyed || !visible) return;
    let source; try { source = read(); } catch { source = { access: access ?? { kind: 'none' }, snapshot: { error: true } }; }
    let next = buildTablesView(source.snapshot, source.access, options);
    if (settling(next)) {
      const kept = view?.status === 'ready' && access.key === source.access.key;
      if (kept) source = { access, snapshot, kept }; // dernière image attestée, avec les filtres du moment
      next = kept ? buildTablesView(snapshot, access, options) : { status: 'loading' };
    }
    access = source.access; snapshot = source.snapshot; view = next; root.dataset.status = view.status;
    chrome(); ranks.refresh();
    if (view.status !== 'ready') {
      closeSheet({ focus: false });
      paint(R('notice'), view.status === 'error' ? message('Le service n’a pas pu être chargé', 'Les réservations ne sont pas perdues. Vérifiez la connexion, puis réessayez.', { bad: true, ic: 'triangle-alert' }) : '<p class="rmtv-sr" role="status">Chargement du service</p>');
      const sk = h => `<div class="rmtv-sk" style="height:${h}px"></div>`;
      paint(R('arrivals'), view.status === 'error' ? '' : sk(150)); paint(R('tables'), view.status === 'error' ? '' : `<div class="rmtv-grid">${sk(150).repeat(8)}</div>`); paint(R('cols'), ''); paint(R('stats'), '');
      return;
    }
    paint(R('notice'), (view.fresh ? '' : message(win.navigator.onLine === false ? 'Hors ligne, consultation seule' : 'Données à vérifier, consultation seule', `${view.updatedAt ? `Dernière mise à jour à ${hour(view.updatedAt)}. ` : ''}Les actions reviennent avec la connexion.`, { ic: 'wifi-off' }))
      + (view.fresh && view.roomsUnverified ? `<div class="rmtv-alert" role="status" data-rooms-unverified>${icon('triangle-alert')}<div><b>État des salles à vérifier</b>Aucune table n’est annoncée libre tant que le service ne confirme pas les salles ouvertes.</div></div>` : ''));
    paint(R('arrivals'), arrivalsHTML()); paint(R('tables'), tablesHTML()); paint(R('cols'), nextHTML() + (ui.full ? '' : (source.kept ? charge : (charge = chargeHTML())) + capacityHTML())); paint(R('stats'), ui.full ? '' : statsHTML());
    states = new Map(view.allCards.map(c => [c.key, c.state]));
    drawSheet();
  }

  /* ---------- Gestes ---------- */
  async function perform(work, { keep = false } = {}) {
    if (running) return;
    running = true; ui.error = ''; draw();
    const result = await work();
    running = false;
    if (destroyed || result.gone) return;
    if (result.ok) { if (!keep) closeSheet(); draw(); say(result.message, result.undo ? () => perform(result.undo, { keep: true }) : null); return; }
    if (!ui.open) { draw(); say(result.message); return; }
    if (result.conflict) ui.conflict = { token: result.conflict, retry: ui.last };
    else { ui.error = result.message; ui.conflict = null; if (result.changed) { ui.pick = ui.shown = null; cached = null; } }
    draw();
  }
  const attempt = token => ui.last?.(token);
  function start(make) { ui.last = token => perform(() => make(token)); attempt(null); }
  async function toggleFull() {
    ui.full = !ui.full; draw();
    try { if (ui.full && doc.documentElement.requestFullscreen) { await doc.documentElement.requestFullscreen(); native = true; } else if (native && doc.fullscreenElement) { native = false; await doc.exitFullscreen(); } } catch { /* iPhone : la vue agrandie suffit */ }
  }
  const click = {
    go: v => { if (v === 'tables') { R('scroll').scrollTo({ top: 0 }); return; } closeSheet({ focus: false }); host.go(v); },
    floor: () => host.floor(), rush: () => host.rush(), help: () => { ui.menu = false; draw(); host.help(); }, bell: () => host.notifications(),
    menu: () => { ui.menu = !ui.menu; draw(); if (ui.menu) R('menu').querySelector('button').focus(); }, theme: () => { host.theme(); draw(); }, legacy: () => host.legacy(), 'arrival-settings': () => { ui.menu = false; draw(); host.arrivalSettings(); }, logout: () => host.logout(),
    refresh: async () => { ui.menu = false; draw(); try { await host.refresh(); draw(); } catch { say('Actualisation impossible. Vérifiez la connexion.'); } },
    reports: () => { host.go('administration'); win.RestoManagementCategories?.open('manageReports'); },
    find: () => { ui.find = !ui.find; draw(); if (ui.find) input.focus(); else if (input.value) { input.value = options.query = ''; draw(); } },
    full: () => void toggleFull(), all: () => { ui.all = !ui.all; draw(); }, stats: () => { ui.stats = !ui.stats; draw(); },
    room: v => { options.roomId = v; draw(); }, filter: v => { options.filter = v; draw(); }, reset: () => { Object.assign(options, { filter: 'all', query: '', roomId: 'all' }); input.value = ''; draw(); },
    card: (v, key) => { const c = view.allCards.find(x => x.key === v); if (c) openSheet(c.guest ? 'guest' : 'table', c.guest?.id ?? v, key); },
    table: (v, key) => openSheet('table', v, key), guest: (v, key) => openSheet('guest', v, key), close: () => closeSheet(),
    step: v => { clean(); ui.step = v || null; cached = null; drawSheet(); sheet.querySelector(v ? '[data-key^="step-back"]' : '[data-act="close"]')?.focus(); },
    pick: v => { ui.pick = v; ui.shown = null; ui.error = ''; drawSheet(); }, more: () => { ui.more = true; drawSheet(); },
    guests: v => { ui.form.guests = Number(v); ui.error = ''; ui.shown = null; drawSheet(); }, hotel: v => { ui.form.hotel = v === '1'; drawSheet(); },
    install: () => { const id = ui.open.id, shown = ui.shown; if (shown) start(() => actions.install(id, shown)); },
    walk: () => { const draft = { ...ui.form }, shown = ui.shown; if (shown) start(token => actions.walkIn(draft, shown, token)); },
    move: () => { const id = ui.open.id, shown = ui.shown, seen = actions.version(id); if (shown) start(token => actions.move(id, shown, seen, token)); },
    release: () => { const id = ui.open.id, seen = ui.seen; start(() => actions.release(id, seen)); }, 'no-show': () => { const id = ui.open.id, seen = ui.seen; start(() => actions.noShow(id, seen)); },
    conflict: () => { const { token } = ui.conflict; ui.conflict = null; attempt(token); }, 'no-conflict': () => { ui.conflict = null; drawSheet(); },
    booking: v => { closeSheet({ focus: false }); host.booking(v); }, undo: () => { const run = toast?.undo; toast = null; paintToast(); run?.(); },
  };
  const onClick = event => {
    if (event.target === sheet) { if (!running) closeSheet(); return; }
    const t = event.target.closest('[data-act]');
    if (!t && ui.menu && !event.target.closest('.rmdk-menu')) { ui.menu = false; draw(); }
    if (!t || t.disabled || !root.contains(t)) return;
    // La version confirmée est celle affichée quand la question de confirmation s'ouvre, pas celle du dernier clic.
    if (t.dataset.act === 'step' && t.dataset.v) ui.seen = actions.version(ui.open.id);
    void click[t.dataset.act]?.(t.dataset.v, t.dataset.key);
  };
  const onInput = event => {
    const { name, value } = event.target;
    if (event.target === input) { options.query = value; draw(); R('live').textContent = view.query ? `${view.cards.length} table${view.cards.length > 1 ? 's' : ''}` : ''; } else if (ui.form && name === 'guests') { const n = Number(value); ui.form.guests = Number.isInteger(n) && n >= 1 && n <= MAX_GUESTS ? n : 0; ui.shown = null; drawSheet(); } else if (ui.form && ['room', 'name'].includes(name)) ui.form[name] = value;
  };
  const onChange = event => { if (event.target.name === 'desk-sort') { options.sort = event.target.value; draw(); } };
  const onCancel = event => { event.preventDefault(); if (!running) closeSheet(); };
  const onKey = event => { if (event.key === 'Escape' && !sheet.open) { if (ui.menu) { ui.menu = false; draw(); root.querySelector('[data-key="menu"]').focus(); } else if (ui.find && event.target === input) click.find(); } };
  const onFull = () => { if (native && !doc.fullscreenElement) { native = false; ui.full = false; draw(); } };
  const onVisible = () => { if (doc.visibilityState === 'visible') draw(); };
  root.addEventListener('click', onClick); root.addEventListener('input', onInput); root.addEventListener('change', onChange); root.addEventListener('keydown', onKey); sheet.addEventListener('cancel', onCancel);
  doc.addEventListener('fullscreenchange', onFull); doc.addEventListener('visibilitychange', onVisible);
  R('scroll').addEventListener('scroll', () => { if (visible) scroll = R('scroll').scrollTop; }, { passive: true });
  const timer = win.setInterval(() => { if (doc.visibilityState === 'visible') draw(); }, TICK); // durées affichées, sans appel réseau

  return Object.freeze({
    refresh: draw, focus: () => root.querySelector('h1').focus({ preventScroll: true }), get view() { return view; },
    show(next) {
      if (next === visible) return;
      if (!next) { ui.menu = false; closeSheet({ focus: false }); visible = false; if (native && doc.fullscreenElement && !doc.documentElement.classList.contains('rmExpressActive')) void doc.exitFullscreen().catch(() => {}); return; }
      const top = scroll; visible = true; draw(); R('scroll').scrollTop = top;
    },
    destroy() {
      if (destroyed) return;
      closeSheet({ focus: false }); destroyed = true; visible = false; win.clearInterval(timer); win.clearTimeout(toastTimer); win.clearTimeout(settleTimer);
      if (native && doc.fullscreenElement) void doc.exitFullscreen().catch(() => {});
      doc.removeEventListener('fullscreenchange', onFull); doc.removeEventListener('visibilitychange', onVisible); slot.replaceChildren();
    },
  });
}
