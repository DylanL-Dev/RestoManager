// RM-TABLES-UX — écran Tables V2 : rendu et interactions de présentation.
// Maquettes validées : docs/design/rm-tables-ux (PR #410, 3fdacbf). Classes `rmtv-`.
//
// L'écran ne modifie aucune donnée. `actions` est facultatif et réservé à l'hôte :
//   actions.allowed(id, ref) -> boolean ; actions.run(id, ref) -> Promise|void
// avec id ∈ accompany | install | check-departure | walk-in et ref = { reservationId, tables }.
// Sans lui, aucun bouton d'action n'apparaît. L'hôte doit réutiliser les gestes existants, qui
// demandent leurs confirmations et revérifient les droits côté serveur.
import { esc } from '../live-floor/lf-icons.mjs?v=rm05b-lf382';
import { badgesHTML } from './tables-badges.mjs?v=rmtv1';
import { icon } from './tables-icons.mjs?v=rmtv1';
import { buildTablesView, durationLabel, SORTS } from './tables-model.mjs?v=rmtv1';
import { scopeLabel } from './tables-access.mjs?v=rmtv1';

const ROOM_STATE = { reserve: 'en réserve', closed: 'fermée', unknown: 'état à vérifier' };
const NEXT_LIMIT = 8; // les retards viennent en premier : ils ne sont jamais coupés avant les suivants
const seats = n => (n === null || n === undefined ? '<b class="rmtv-unknown">À vérifier</b>' : `<b>${n}</b>`);

export function mountTablesView(root, { read, actions = null, tick = 15000 }) {
  if (!root || typeof read !== 'function') throw new TypeError('root and read are required');
  const doc = root.ownerDocument, win = doc.defaultView;
  const options = { roomId: null, filter: 'all', sort: 'number', query: '' };
  let view = null, access = null, sheetKey = null, sheetReturn = null, states = new Map(), expanded = false, destroyed = false, running = false, accessKey = null;
  root.classList.add('rmtv');
  root.innerHTML = `<div class="rmtv-bar">
   <p class="rmtv-who" data-r="who"></p>
   <label class="rmtv-find">${icon('search')}<span class="rmtv-sr">Rechercher un client, une chambre ou une table</span><input type="search" name="query" placeholder="Client, chambre, table" autocomplete="off"></label>
   <button type="button" class="rmtv-ib" data-act="full" aria-pressed="false" aria-label="Plein écran">${icon('maximize')}</button>
  </div><div data-r="notice"></div><div class="rmtv-body" data-r="body"></div>
  <dialog class="rmtv-sheet" aria-labelledby="rmtv-sheet-title"></dialog><p class="rmtv-sr" role="status" data-r="live"></p>`;
  const R = name => root.querySelector(`[data-r="${name}"]`), sheet = root.querySelector('dialog'), input = root.querySelector('input[name="query"]');

  const refOf = item => ({ reservationId: item.guest?.id ?? (item.numbers ? null : item.id), tables: [...(item.numbers ?? item.tables ?? [])] });
  function actionButton(item, cls = '') {
    const a = item.action, ref = refOf(item);
    if (!a || !actions || view.fresh !== true) return '';
    let allowed = false; try { allowed = actions.allowed(a.id, ref) === true; } catch { /* droit non prouvé : pas de bouton */ }
    return allowed ? `<button type="button" class="rmtv-btn ${cls}" data-act="run" data-id="${a.id}" data-res="${esc(ref.reservationId ?? '')}" data-tables="${ref.tables.join(',')}" data-key="run-${esc(item.key ?? item.id)}"${running ? ' disabled' : ''}>${icon(a.icon)}<span>${esc(a.label)}</span></button>` : '';
  }
  const claimHTML = guest => (guest?.claim.label ? `<p class="rmtv-claim" data-claim="${guest.claim.state}">${icon(guest.claim.state === 'mine' ? 'walk' : 'lock-keyhole')}<span>${esc(guest.claim.label)}</span></p>` : '');

  function arrivalHTML(a) {
    const where = a.tables.length ? `${a.tables.length > 1 ? 'Tables' : 'Table'} ${a.tables.join(' + ')} proposée${a.tables.length > 1 ? 's' : ''}` : 'Table à choisir';
    return `<article class="rmtv-ar" data-claim="${a.claim.state}"><div><strong>${esc(a.name)}, ${a.guests} pers.</strong><small>${where}${a.room ? `, chambre ${esc(a.room)}` : ''}${a.arrived ? ' · arrivée signalée' : ''}</small></div>${badgesHTML(a.badges)}${claimHTML({ claim: a.claim })}${actionButton(a, 'rmtv-btn--light')}</article>`;
  }
  function arrivalsHTML() {
    const { arrivals: a, totals: t, capacity: c } = view;
    const kpis = `<dl class="rmtv-kp"><div><dt>installés</dt><dd>${t.seated}</dd></div><div><dt>attendus</dt><dd>${t.waiting}</dd></div><div><dt>à vérifier</dt><dd>${t.toCheck}</dd></div>${view.showsCapacity ? `<div><dt>places libres</dt><dd>${c?.freeSeats ?? '<span title="À vérifier">–<span class="rmtv-sr"> à vérifier</span></span>'}</dd></div>` : ''}</dl>`;
    if (!a.items.length) return `<section class="rmtv-arr" aria-label="Prochaines arrivées" data-guide="arrivees"><header><h2>Aucune arrivée à venir</h2></header>${kpis}</section>`;
    const many = a.items.length > 2;
    return `<section class="rmtv-arr${expanded ? ' is-all' : ''}" aria-label="Prochaines arrivées" data-guide="arrivees"><header><h2>À ${esc(a.time)}</h2><span>${a.items.length} arrivée${a.items.length > 1 ? 's' : ''}, ${a.covers} couverts</span><span class="rmtv-in">${a.inMinutes > 0 ? 'dans ' + durationLabel(a.inMinutes) : 'maintenant'}</span>${many ? `<button type="button" class="rmtv-more" data-act="all" data-key="all" aria-expanded="${expanded}">${expanded ? 'Réduire' : 'Voir les ' + a.items.length}</button>` : ''}</header><div class="rmtv-al">${a.items.map(arrivalHTML).join('')}</div>${kpis}</section>`;
  }
  function cardHTML(c) {
    const previous = states.get(c.key), changed = previous !== undefined && previous !== c.state && ['seated', 'free'].includes(c.state);
    const title = c.numbers.length > 1 ? `<span>${c.numbers[0]}</span>${c.numbers.slice(1).map(n => `${icon('link-2')}<span>${n}</span>`).join('')}<span class="rmtv-sr"> tables fusionnées</span>` : `Table ${c.numbers[0]}`;
    const allergy = c.guest?.badges.filter(b => b.key === 'allergy') ?? [], marks = c.guest?.badges.filter(b => b.key !== 'allergy') ?? [];
    return `<article class="rmtv-tb" data-state="${c.state}" data-card="${esc(c.key)}"${c.numbers.length > 1 ? ' data-merged' : ''}${c.guest?.claim.state === 'mine' ? ' data-mine' : ''}${changed ? ' data-just' : ''}>
     <div class="rmtv-r1"><h3>${title}</h3><span class="rmtv-st">${esc(c.status)}</span></div>
     <button type="button" class="rmtv-open" data-act="open" data-card="${esc(c.key)}" data-key="open-${esc(c.key)}"><span class="rmtv-sr">${esc(c.label)}, ${esc(c.status)}, </span>${esc(c.title)}</button>
     <p class="rmtv-sb">${esc(c.detail)}</p>${badgesHTML(allergy)}
     <div class="rmtv-ft">${c.progress !== null ? `<div class="rmtv-gg"><i style="width:${c.progress}%"></i></div>` : ''}${['soon', 'late'].includes(c.state) ? claimHTML(c.guest) : ''}${actionButton(c, c.state === 'soon' ? 'rmtv-btn--main' : ['late', 'over'].includes(c.state) ? 'rmtv-btn--warn' : '')}${badgesHTML(marks, { compact: true })}</div></article>`;
  }
  function tablesHTML() {
    const roomsHTML = view.rooms.length > 1 && !view.query ? `<div class="rmtv-seg" role="group" aria-label="Salle">${view.rooms.map(r => `<button type="button" data-act="room" data-v="${esc(r.id)}" data-key="room-${esc(r.id)}" aria-pressed="${r.id === view.roomId}">${esc(r.name)}${ROOM_STATE[r.state] ? ` <small>${ROOM_STATE[r.state]}</small>` : ''}</button>`).join('')}<button type="button" data-act="room" data-v="all" data-key="room-all" aria-pressed="${view.roomId === 'all'}">Toutes</button></div>`
      : `<h2>${view.query ? 'Résultats' : esc(view.rooms[0]?.name ?? 'Tables') + (ROOM_STATE[view.rooms[0]?.state] ? ` <small>${ROOM_STATE[view.rooms[0].state]}</small>` : '')}</h2>`;
    const filters = `<div class="rmtv-seg rmtv-seg--f" role="group" aria-label="Filtrer les tables" data-guide="filtres">${view.filters.map(f => `<button type="button" data-act="filter" data-v="${f.key}" data-key="f-${f.key}" aria-pressed="${f.key === view.filter}">${f.label} <b>${f.count}</b></button>`).join('')}</div>`;
    const sort = `<label class="rmtv-sort"><span>Trier</span><select name="sort" data-key="sort">${SORTS.map(s => `<option value="${s.key}"${s.key === view.sort ? ' selected' : ''}>${s.label}</option>`).join('')}</select></label>`;
    const none = view.query ? 'Aucun client ni aucune table trouvés' : view.allCards.length ? 'Aucune table dans ce filtre' : 'Aucune table dans votre périmètre';
    return `<section class="rmtv-box rmtv-tables" aria-label="Tables" data-guide="tables"><div class="rmtv-hd">${roomsHTML}${sort}${filters}</div>${view.cards.length ? `<div class="rmtv-grid">${view.cards.map(cardHTML).join('')}</div>` : `<div class="rmtv-empty">${icon('layout-grid')}<h3>${none}</h3>${view.allCards.length ? '<button type="button" class="rmtv-btn" data-act="reset" data-key="reset">Voir toutes les tables</button>' : ''}</div>`}</section>`;
  }
  function sideHTML() {
    const later = view.arrivals.later, c = view.capacity;
    const next = `<section class="rmtv-box"><h2>Ensuite</h2>${later.length ? `<ul class="rmtv-next">${later.slice(0, NEXT_LIMIT).map(a => `<li><b>${esc(a.time)}</b><span>${esc(a.name)}, ${a.guests} pers.${a.late ? ' <em class="rmtv-late">Présence à vérifier</em>' : ''}</span><em>${a.tables.length ? 'Table ' + a.tables.join(' + ') : 'Table à choisir'}</em></li>`).join('')}</ul>${later.length > NEXT_LIMIT ? `<p class="rmtv-note">Et ${later.length - NEXT_LIMIT} autre${later.length > NEXT_LIMIT + 1 ? 's' : ''}, à voir dans Réservations.</p>` : ''}` : '<p class="rmtv-note">Aucune autre arrivée prévue.</p>'}</section>`;
    if (!view.showsCapacity) return next;
    return next + `<section class="rmtv-box" aria-label="Capacité du service" data-guide="capacite"><h2>Capacité</h2>
     <ul class="rmtv-rooms"><li><span>Places physiques</span>${seats(c?.physicalSeats)}</li><li><span>Dans les salles ouvertes</span>${seats(c?.openSeats)}</li>${view.rooms.filter(r => ROOM_STATE[r.state]).map(r => `<li><span>${esc(r.name)}</span><b>${esc(ROOM_STATE[r.state])}</b></li>`).join('')}</ul>
     <div class="rmtv-two"><div>${seats(c?.freeSeats)}<strong>Places libres</strong><small>Tables ouvertes sans client ni réservation pendant un repas</small></div><div>${seats(c?.bookableSeats)}<strong>Réservables</strong><small>Dans la limite du seuil d’arrivées de l’heure</small></div></div></section>`;
  }

  function sheetHTML(card) {
    const g = card.guest;
    const body = card.state === 'over' ? 'La table reste occupée tant que le départ n’est pas confirmé.' : card.state === 'late' ? 'Vérifiez la présence du client avant de changer son statut.' : g && ['soon', 'later'].includes(card.state) ? 'Table proposée. Le choix définitif se fait à l’installation.' : '';
    return `<div class="rmtv-sheet-in"><div class="rmtv-hd"><h2 id="rmtv-sheet-title">${esc(card.label)}</h2><button type="button" class="rmtv-ib rmtv-ib--soft" data-act="close" data-key="close" aria-label="Fermer la fiche">${icon('x')}</button></div>
     ${badgesHTML(g?.badges ?? [])}<dl class="rmtv-dl"><div><dt>État</dt><dd>${esc(card.status)}</dd></div><div><dt>Salle</dt><dd>${esc(card.room)}</dd></div><div><dt>Places</dt><dd>${card.seats}</dd></div>${g ? `<div><dt>Client</dt><dd>${esc(g.name)}</dd></div><div><dt>Couverts</dt><dd>${g.guests}</dd></div><div><dt>Heure</dt><dd>${esc(g.time)}</dd></div>${g.room ? `<div><dt>Chambre</dt><dd>${esc(g.room)}</dd></div>` : ''}` : ''}</dl>
     <p>${esc(card.detail)}</p>${['soon', 'late'].includes(card.state) ? claimHTML(g) : ''}${body ? `<p class="rmtv-note">${body}</p>` : ''}${actionButton(card, 'rmtv-btn--main')}</div>`;
  }
  function closeSheet() {
    if (!sheetKey) return;
    const key = sheetReturn; sheetKey = null; sheetReturn = null;
    if (sheet.open) sheet.close();
    sheet.innerHTML = '';
    root.querySelector(`[data-key="${win.CSS.escape(key)}"]`)?.focus({ preventScroll: true });
  }
  function drawSheet() {
    if (!sheetKey) return;
    // Le client a changé de table ou l'accès a été retiré : la fiche ne garde pas d'ancienne donnée.
    const card = view.status === 'ready' ? view.allCards.find(c => c.key === sheetKey) : null;
    if (!card) { closeSheet(); return; }
    paint(sheet, sheetHTML(card));
    if (!sheet.open) { sheet.showModal(); sheet.querySelector('[data-act="close"]').focus(); }
  }

  /** Remplace le contenu en gardant le focus ; ne touche pas au DOM si rien n'a changé. */
  const painted = new WeakMap();
  function paint(node, html) {
    if (painted.get(node) === html && node.childNodes.length) return;
    const focused = node.contains(doc.activeElement) ? doc.activeElement.dataset.key : null;
    const strips = [...node.querySelectorAll('.rmtv-seg')].map(n => n.scrollLeft);
    node.innerHTML = html; painted.set(node, html);
    node.querySelectorAll('.rmtv-seg').forEach((n, i) => { n.scrollLeft = strips[i] ?? 0; });
    if (focused) node.querySelector(`[data-key="${win.CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  }
  const message = (title, body, { tone = '', retry = false } = {}) => `<div class="rmtv-alert${tone}" role="${tone ? 'alert' : 'status'}">${icon(tone ? 'triangle-alert' : 'clock-3')}<div><b>${title}</b>${body}</div>${retry ? `<button type="button" class="rmtv-btn" data-act="retry" data-key="retry">${icon('refresh-cw')}Réessayer</button>` : ''}</div>`;

  function draw() {
    if (destroyed) return;
    let source; try { source = read(); } catch { source = { access: access ?? { kind: 'none', scope: null }, snapshot: { error: true } }; }
    access = source.access;
    // Autre personne, autre périmètre ou droit retiré : on repart d'un écran vide.
    if (accessKey !== null && accessKey !== access.key) { closeSheet(); states = new Map(); options.query = ''; input.value = ''; options.roomId = null; options.filter = 'all'; R('body').replaceChildren(); }
    accessKey = access.key ?? '';
    view = buildTablesView(source.snapshot, access, options);
    root.dataset.status = view.status;
    const known = access.kind !== 'none';
    paint(R('who'), known ? `<strong>${esc(access.name)}</strong><span>${esc([access.role, scopeLabel(access)].filter(Boolean).join(' · '))}</span>` : '<span></span>');
    root.querySelector('.rmtv-find').hidden = view.status !== 'ready';
    if (view.status !== 'ready') {
      paint(R('notice'), '');
      paint(R('body'), {
        denied: message('Écran réservé au Restaurant', 'Votre compte ne donne pas accès aux tables.'),
        'no-scope': message('Votre périmètre de service reste à définir', 'Vous êtes bien connecté. Le responsable définit votre rang ou vos accès dans Gestion, Équipe et accès.'),
        waiting: message('Synchronisation en attente', 'Les clients et les tables reviennent dès que la connexion est vérifiée.'),
        error: message('Le service n’a pas pu être chargé', 'Les réservations ne sont pas perdues. Vérifiez la connexion, puis réessayez.', { tone: ' rmtv-alert--bad', retry: true }),
        loading: '<p class="rmtv-sr" role="status">Chargement du service</p><div class="rmtv-sk" style="height:150px"></div><div class="rmtv-grid">' + '<div class="rmtv-sk" style="height:150px"></div>'.repeat(8) + '</div>',
      }[view.status]);
      closeSheet(); return;
    }
    const notices = [];
    if (!view.fresh) notices.push(`<div class="rmtv-alert" role="status">${icon('wifi-off')}<div><b>Données à vérifier, consultation seule</b>${view.updatedAt ? 'Dernière mise à jour à ' + esc(new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(view.updatedAt)) + '. ' : ''}Les actions reviennent avec la connexion.</div></div>`);
    if (view.fresh && view.roomsUnverified) notices.push(`<div class="rmtv-alert" role="status" data-rooms-unverified>${icon('triangle-alert')}<div><b>État des salles à vérifier</b>Aucune table n’est annoncée libre tant que le service ne confirme pas les salles ouvertes. ${access.kind === 'employee' ? 'Pour accompagner ou installer un client, revenez au service.' : ''}</div></div>`);
    if (view.allergiesHidden) notices.push('<p class="rmtv-note rmtv-allergy-note">Les allergies ne s’affichent pas avec vos accès. Demandez au responsable avant le service.</p>');
    paint(R('notice'), notices.join(''));
    paint(R('body'), arrivalsHTML() + `<div class="rmtv-work">${tablesHTML()}<div class="rmtv-cols">${sideHTML()}</div></div>`);
    states = new Map(view.allCards.map(c => [c.key, c.state]));
    drawSheet();
  }

  async function run(button) {
    if (running || !actions) return;
    const ref = { reservationId: button.dataset.res || null, tables: button.dataset.tables ? button.dataset.tables.split(',').map(Number) : [] }, id = button.dataset.id;
    let allowed = false; try { allowed = actions.allowed(id, ref) === true; } catch { /* refus */ }
    if (!allowed) { draw(); return; }
    running = true; draw();
    try { await actions.run(id, ref); } catch { if (!destroyed) R('live').textContent = 'Action non confirmée. Vérifiez l’état de la table.'; } finally { running = false; draw(); }
  }
  const isFull = () => doc.fullscreenElement === root || root.classList.contains('rmtv-full');
  function syncFull() {
    const on = isFull(), b = root.querySelector('[data-act="full"]');
    b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', on ? 'Quitter le plein écran' : 'Plein écran'); b.innerHTML = icon(on ? 'minimize' : 'maximize');
  }
  async function toggleFull() {
    if (doc.fullscreenElement === root) await doc.exitFullscreen();
    else if (root.classList.contains('rmtv-full')) root.classList.remove('rmtv-full');
    else { try { await root.requestFullscreen(); } catch { root.classList.add('rmtv-full'); } } // iPhone : pas d'API plein écran
    syncFull();
  }
  const onClick = event => {
    if (event.target === sheet) { closeSheet(); return; } // clic sur le fond
    const t = event.target.closest('[data-act]');
    if (!t || !root.contains(t) || t.disabled) return;
    const v = t.dataset.v;
    switch (t.dataset.act) {
      case 'open': sheetKey = t.dataset.card; sheetReturn = t.dataset.key; drawSheet(); break;
      case 'close': closeSheet(); break;
      case 'room': options.roomId = v; draw(); break;
      case 'filter': options.filter = v; draw(); break;
      case 'reset': options.filter = 'all'; options.query = ''; input.value = ''; options.roomId = 'all'; draw(); break;
      case 'all': expanded = !expanded; draw(); break;
      case 'full': void toggleFull(); break;
      case 'retry': draw(); break;
      case 'run': void run(t); break;
    }
  };
  const onInput = event => { if (event.target === input) { options.query = input.value; draw(); R('live').textContent = view.query ? `${view.cards.length} table${view.cards.length > 1 ? 's' : ''}` : ''; } };
  const onChange = event => { if (event.target.name === 'sort') { options.sort = event.target.value; draw(); } };
  const onCancel = event => { event.preventDefault(); closeSheet(); };
  const onVisible = () => { if (doc.visibilityState === 'visible') draw(); };
  root.addEventListener('click', onClick); root.addEventListener('input', onInput); root.addEventListener('change', onChange);
  sheet.addEventListener('cancel', onCancel); doc.addEventListener('fullscreenchange', syncFull); doc.addEventListener('visibilitychange', onVisible);
  const timer = win.setInterval(() => { if (doc.visibilityState === 'visible') draw(); }, tick); // durées affichées
  draw();
  return Object.freeze({
    refresh: draw,
    get view() { return view; },
    destroy() {
      if (destroyed) return;
      closeSheet(); destroyed = true; win.clearInterval(timer);
      if (doc.fullscreenElement === root) void doc.exitFullscreen().catch(() => {});
      root.removeEventListener('click', onClick); root.removeEventListener('input', onInput); root.removeEventListener('change', onChange);
      sheet.removeEventListener('cancel', onCancel); doc.removeEventListener('fullscreenchange', syncFull); doc.removeEventListener('visibilitychange', onVisible);
      root.replaceChildren(); root.classList.remove('rmtv', 'rmtv-full'); delete root.dataset.status;
    },
  });
}
