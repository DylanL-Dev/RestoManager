// LF366 — présentation V2 du poste employé (PIN). Affichage seulement.
//
// Chargé si employee-station.html porte <meta name="rm-employee-ui" content="v2"> et sans `?poste=classique`.
// Sessions, droits, gestes, synchronisation et verrouillage restent dans rm-employee-station.mjs : ce module reçoit
// l'état déjà calculé, rend du HTML et n'appelle ni réseau ni stockage. États et cartes : modèle Tables V2 (#414).
// Un fichier manquant ou une erreur de rendu laisse l'interface actuelle du poste.
import { esc } from '../live-floor/lf-icons.mjs?v=rm05b-lf382';
import { badgesHTML } from '../tables-v2/tables-badges.mjs?v=rmtv1';
import { icon } from '../tables-v2/tables-icons.mjs?v=rmtv1';
import { buildTablesView } from '../tables-v2/tables-model.mjs?v=rmtv1';
import { employeeAccess } from '../tables-v2/tables-access.mjs?v=rmtv1';
import { employeeSnapshot } from '../tables-v2/tables-sources.mjs?v=rmtv1';
import { loadTablesStyles } from '../tables-v2/tables-entry.mjs?v=rmtv1';
import { renderPlan } from './station-plan.mjs?v=stn2';
import { renderArrivalCard } from '../employee/rm-employee-ui.mjs?v=sess2-rm364-lf405-claim1-lf366-policy1';
import { ROLE_LABELS, svg } from '../employee/rm-employee-session.mjs?v=sess2-rm366-lf405-claim1-lf366-policy1';

const MODES = Object.freeze([['floor', 'Live Floor', 'layout-grid'], ['rush', 'Coup de feu', 'zap'], ['passage', 'Passage', 'user-plus']]);
const FILTERS = Object.freeze([['all', 'Toutes'], ['expected', 'Attendus'], ['present', 'Présents'], ['check', 'À vérifier'], ['free', 'Libres']]);
const ROOM_STATE = Object.freeze({ reserve: 'en réserve', closed: 'fermée', unknown: 'à vérifier' });
const THEME = Object.freeze({ auto: ['monitor', 'Thème : système'], light: ['sun', 'Thème : clair'], dark: ['moon', 'Thème : sombre'] });
const ZAP = '<svg class="rmtv-i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/></svg>';
const glyph = name => (name === 'zap' ? ZAP : icon(name));
const HEX = /^#[0-9a-f]{6}$/i;
const initials = name => String(name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase() || '?';
const avatar = (name, color) => `<span class="rmemp-avatar" style="--rmemp-rank:${HEX.test(color || '') ? color : '#e9b872'}" aria-hidden="true">${esc(initials(name))}</span>`;
/** Le nom d'un rang vient du plan : « A » ou déjà « Rang A ». */
const rankLabel = name => (/^rang\b/i.test(name) ? name : `Rang ${name}`);
const plural = (n, one, many = one + 's') => `${n} ${n > 1 ? many : one}`;

/* ——— Écrans hors service : association, profils, code, attente ——— */
const network = online => `<span class="stn2-net" data-on="${online}" role="status">${svg(online ? 'wifi' : 'wifiOff')}<span>${online ? 'En ligne' : 'Hors ligne'}</span></span>`;
export function themeButton(theme) {
  const [name, label] = THEME[theme] ?? THEME.auto;
  return `<button type="button" class="stn2-ib" data-rmemp-action="theme" data-key="theme" aria-label="${label}" title="${label}">${svg(name)}</button>`;
}
// Symbole LiveFloor (asset/brand/favicon.svg), en ligne : le paquet du poste ne contient pas les images du site.
const MARK = '<svg width="40" height="40" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><rect width="256" height="256" rx="56" fill="#0B2A23"/><g transform="translate(2.56 2.56) scale(0.98)"><path fill="#F3F6F1" d="M44 32H74A12 12 0 0 1 86 44V88A82 82 0 0 0 168 170H212A12 12 0 0 1 224 182V212A12 12 0 0 1 212 224H104A72 72 0 0 1 32 152V44A12 12 0 0 1 44 32z"/><circle fill="#3DDC97" cx="168" cy="88" r="56"/></g></svg>';
const frame = ({ online, theme, body, cls = '' }) => `<section class="stn2 stn2-out ${cls}"><header class="stn2-top"><p class="stn2-brand">${MARK}<span><b>Live</b>Floor<small>Poste du service</small></span></p><span class="stn2-sp"></span>${network(online)}${themeButton(theme)}</header><div class="stn2-body">${body}</div></section>`;
const note = message => `<p class="stn2-msg employee-status" role="status" aria-live="polite">${esc(message)}</p>`;

export function profileTile(p) {
  const role = ROLE_LABELS[p.role] ?? 'Employé', locked = p.locked === true;
  const detail = p.role === 'host' ? 'Tout le service' : p.rankName ? rankLabel(p.rankName) : 'Rang à définir ou service entier';
  return `<button type="button" class="stn2-who-tile" data-rmemp-action="pick-profile" data-profile-id="${esc(p.id)}" data-key="p-${esc(p.id)}"${locked ? ' aria-disabled="true"' : ''} aria-label="${esc(p.displayName)} · ${esc(role)}${locked ? ' · PIN verrouillé' : ''}">${avatar(p.displayName, p.rankColor)}<span><b>${esc(p.displayName)}</b><small>${esc(detail)}</small>${locked ? `<em>${svg('lock')}Code verrouillé, voir le responsable</em>` : ''}</span>${svg('chevron')}</button>`;
}
function protectedLinks(links) {
  const row = (kind, name, title, text) => links
    ? `<a class="stn2-link" href="${esc(kind === 'reception' ? links.reception : links.admin)}" data-rmst-link="${kind}">${svg(name)}<span><b>${title}</b><small>${text}</small></span>${svg('external')}</a>`
    : `<p class="stn2-link" data-off>${svg(name)}<span><b>${title}</b><small>Adresse non configurée sur ce poste</small></span></p>`;
  return `<section class="stn2-others" aria-labelledby="stn2-others-t"><h2 id="stn2-others-t">Autres espaces</h2><div>${row('reception', 'hotel', 'Réception de l’hôtel', 'Avec son propre compte, jamais par code')}${row('admin', 'shield', 'Gestion', 'Réservée au responsable, jamais par code')}</div></section>`;
}
function pairing(links) {
  return `<div class="stn2-card stn2-pair" id="rmstPairing"><p class="stn2-tag">${svg('link')}Appareil non associé</p><h1 tabindex="-1">Associer cette tablette</h1>
   <ol><li>Le responsable ouvre <b>Gestion</b>, puis <b>Équipe et accès</b>.</li><li>Il génère un code d’association pour cet appareil.</li><li>Il scanne le QR code ici, ou colle le code ci-dessous.</li></ol>
   <form id="employeePair" autocomplete="off"><label>Code d’association<input name="credential" type="password" minlength="64" maxlength="64" required spellcheck="false" autocapitalize="off" autocomplete="off"></label><button class="rmtv-btn rmtv-btn--main" type="submit">${svg('key')}Associer</button></form>
   ${links ? `<a class="stn2-link" href="${esc(links.pair)}" data-rmst-link="pair">${svg('shield')}<span><b>Je suis responsable</b><small>Ouvrir Gestion pour créer le code</small></span>${svg('external')}</a>` : ''}
   <p class="stn2-hint">Une seule fois par appareil. Chaque employé garde ensuite son profil et son code.</p></div>`;
}
export function opening({ paired, profiles = [], links, message = '', online = true, theme = 'auto', loading = false }) {
  if (!paired) return frame({ online, theme, cls: 'is-pair', body: note(message) + pairing(links) + protectedLinks(links) });
  const groups = [['host', 'Accueil'], ['server', 'Service en salle']].map(([role, title]) => [title, profiles.filter(p => p.role === role)]).filter(([, list]) => list.length);
  const list = loading ? '<p class="stn2-hint" role="status">Chargement des profils…</p>'
    : groups.length ? groups.map(([title, people]) => `<section class="stn2-team"><h2>${title}</h2><ul role="list" aria-label="${title}">${people.map(p => `<li>${profileTile(p)}</li>`).join('')}</ul></section>`).join('')
      : `<div class="stn2-card stn2-none">${svg('users')}<b>Aucun profil disponible</b><p>Aucun service n’est ouvert, ou le responsable n’a pas encore créé de profil.</p></div>`;
  return frame({ online, theme, cls: 'is-open', body: `<div class="stn2-head"><h1 tabindex="-1">Qui prend le service ?</h1><button type="button" class="stn2-ib" data-rmemp-action="reload-profiles" data-key="reload" aria-label="Actualiser les profils" title="Actualiser les profils">${svg('refresh')}</button></div>${note(message)}${list}${protectedLinks(links)}` });
}
export function pin({ locked = false, online = true, theme = 'auto', message = '' }) {
  return frame({ online, theme, cls: 'is-pin', body: `${locked ? `<p class="stn2-tag">${svg('lock')}Poste verrouillé</p>` : ''}${note(message)}<div id="employeePin" class="stn2-pin"></div>${online ? '' : `<p class="stn2-hint">Hors ligne : la vérification du code reprendra avec le réseau.</p>`}${locked ? `<button type="button" class="rmtv-btn" data-rmemp-action="switch-user" data-key="switch">${svg('users')}Changer d’utilisateur</button>` : ''}` });
}
export function notice({ title, text = '', online = true, theme = 'auto', message = '', actions = '' }) {
  return frame({ online, theme, cls: 'is-note', body: `<div class="stn2-card"><h1 tabindex="-1">${esc(title)}</h1>${text ? `<p>${esc(text)}</p>` : ''}${note(message)}<div class="stn2-row">${actions}</div></div>` });
}

/* ——— Service ——— */
const SHELL = `<section class="stn2 stn2-app rmtv" aria-label="Service"><div class="stn2-top" data-r="top"></div><div data-r="menu"></div><nav class="stn2-nav" aria-label="Modes du service" data-r="nav"></nav><div class="stn2-acts" data-r="acts"></div>
 <div class="stn2-main" data-r="main"><p class="stn2-toast employee-status" role="status" aria-live="polite" data-r="toast"></p><div data-r="notice"></div><div data-r="strip"></div>
  <div data-view="floor"><div class="stn2-tools"><label class="rmtv-find">${icon('search')}<span class="rmtv-sr">Rechercher un client, une chambre ou une table</span><input type="search" name="stn-query" placeholder="Client, chambre, table" autocomplete="off"></label><div data-r="rooms"></div><div data-r="look"></div></div><div data-r="filters"></div><div data-r="board"></div></div>
  <div data-view="passage" data-r="passage"></div></div>
 <button type="button" class="stn2-veil" data-stn="side-close" tabindex="-1" aria-hidden="true"></button><aside class="stn2-side" data-r="side" aria-label="Arrivées"></aside><dialog class="rmtv-sheet" aria-labelledby="stn2-sheet-t"></dialog></section>`;

export async function createStationSkin(win, { root, redraw, dismiss, runCard, openWalkin }) {
  const doc = win.document;
  await Promise.all([loadTablesStyles(doc), new Promise((resolve, reject) => {
    const link = Object.assign(doc.createElement('link'), { rel: 'stylesheet', href: new URL('./station-v2.css?v=stn2', import.meta.url).href, onload: resolve, onerror: () => { link.remove(); reject(new Error('station-v2.css')); } });
    doc.head.append(link);
  })]);
  doc.body.classList.add('stn2-page');
  const fresh = () => ({ roomId: null, filter: 'all', query: '', look: 'cards', side: null, panel: 'arrivals', menu: false, sheet: null, key: null, task: null });
  let ui = fresh(), kept = null, ctx = null, view = null, painted = new Map(), rushOpen = false, sheetReturn = null;
  const wide = win.matchMedia('(min-width: 1180px)');
  const R = name => root.querySelector(`[data-r="${name}"]`);
  // Les composants #350 n'ont pas de clé : leur geste et leur cible suffisent à les retrouver.
  const keyOf = n => n?.dataset?.key ?? (n?.dataset?.rmempAction ? ['a', n.dataset.rmempAction, n.dataset.arrivalId ?? '', n.dataset.tableId ?? ''].join(':') : null);
  const byKey = (node, key) => (key && node ? [...node.querySelectorAll('[data-key], [data-rmemp-action]')].find(n => keyOf(n) === key) ?? null : null);

  /** N'écrit une zone que si elle a changé ; garde le focus et le défilement. */
  function paint(node, html) {
    if (!node || (painted.get(node) === html && node.childNodes.length)) return;
    const key = node.contains(doc.activeElement) ? keyOf(doc.activeElement) : null, strips = [...node.querySelectorAll('.stn2-x, .stn2-scroll, .stn2-list')].map(n => [n.scrollLeft, n.scrollTop]), top = node.scrollTop;
    node.innerHTML = html; painted.set(node, html); node.scrollTop = top;
    node.querySelectorAll('.stn2-x, .stn2-scroll, .stn2-list').forEach((n, i) => { [n.scrollLeft, n.scrollTop] = strips[i] ?? [0, 0]; });
    byKey(node, key)?.focus({ preventScroll: true });
  }

  const arrivalCount = () => ctx.arrivals.length;
  const sideOpen = () => Boolean(taskOf()) || (ui.side ?? (wide.matches && arrivalCount() > 0));
  const taskOf = () => (ctx.arrivalPanel ? 'accompany' : ctx.departure ? 'departure' : null);
  const claimHTML = g => (g?.claim.label ? `<p class="rmtv-claim" data-claim="${g.claim.state}">${icon(g.claim.state === 'mine' ? 'walk' : 'lock-keyhole')}<span>${esc(g.claim.label)}</span></p>` : '');
  /** Le droit est relu ici, puis au clic après une nouvelle lecture du serveur. */
  function action(card, cls = '', id = card.action?.id) {
    const label = { accompany: 'Je l’accompagne', install: 'Installer', 'check-departure': card.state === 'over' ? 'Vérifier le départ' : 'Confirmer un départ' }[id], ref = card.guest?.id;
    if (!label || !ref || !ctx.allowed(id, { reservationId: ref })) return '';
    return `<button type="button" class="rmtv-btn ${cls}" data-stn="run" data-id="${id}" data-res="${esc(ref)}" data-key="run-${id}-${esc(ref)}"${ctx.pending ? ' disabled' : ''}>${icon({ accompany: 'walk', install: 'check', 'check-departure': 'clock-3' }[id])}<span>${label}</span></button>`;
  }
  const walkinId = card => (card.state === 'free' && card.numbers.length === 1 ? ctx.walkinTables.find(t => t.number === card.numbers[0])?.id : null);
  const walkinButton = card => { const id = walkinId(card); return id ? `<button type="button" class="rmtv-btn" data-stn="walkin" data-table="${esc(id)}" data-key="walk-${esc(id)}">${icon('user-plus')}<span>Passage</span></button>` : ''; };

  function topHTML() {
    const { rights: r, snapshot: s } = ctx, scope = r.defaultScope === 'all' ? 'Tout le service' : rankLabel(r.rankName);
    const service = `${s.service.key === 'dinner' ? 'Dîner' : 'Déjeuner'} · ${ctx.current.now.time}`;
    return `<button type="button" class="stn2-me" data-stn="menu" data-key="menu" aria-expanded="${ui.menu}" aria-controls="stn2-menu" aria-label="${esc(r.displayName)}, ${esc(r.roleLabel)}, ${esc(scope)}. Ouvrir le menu du poste">${avatar(r.displayName, r.rankColor)}<span><b>${esc(r.displayName)}</b><small>${esc(scope)}<i${r.defaultScope === 'all' ? ' class="stn2-wide"' : ''}> · ${esc(ctx.current.now.time)}</i></small></span>${icon('chevron-down')}</button>
     <p class="stn2-service"><b>${esc(service)}</b><small>${esc(r.roleLabel)}</small></p>`;
  }
  function actsHTML() {
    const { online, snapshot: s } = ctx, news = s.notifications.length, open = sideOpen();
    return `<span class="stn2-dot" data-on="${online}" role="img" aria-label="${online ? 'En ligne' : 'Hors ligne'}" title="${online ? 'En ligne' : 'Hors ligne'}"></span>
     <button type="button" class="stn2-tb" data-stn="panel" data-panel="arrivals" data-key="b-arrivals" aria-pressed="${open && ui.panel === 'arrivals' && !taskOf()}" aria-label="Arrivées : ${arrivalCount()} à installer">${icon('walk')}<span>Arrivées</span><b>${arrivalCount()}</b></button>
     <button type="button" class="stn2-tb" data-stn="panel" data-panel="news" data-key="b-news" aria-pressed="${open && ui.panel === 'news' && !taskOf()}" aria-label="${plural(news, 'notification')}">${svg('bell')}${news ? `<b>${news}</b>` : ''}</button>
     <button type="button" class="stn2-tb stn2-lock" data-rmemp-action="lock" data-key="lock" aria-keyshortcuts="Alt+V" aria-label="Verrouiller" title="Verrouiller (Alt+V)">${svg('lock')}<span>Verrouiller</span></button>
`;
  }
  function menuHTML() {
    if (!ui.menu) return '';
    const { rights: r, theme } = ctx, full = Boolean(doc.fullscreenElement);
    return `<div class="stn2-menu" id="stn2-menu" role="group" aria-label="Menu du poste">
      <button type="button" data-rmemp-action="switch-user" data-key="switch">${svg('users')}<span><b>Changer d’utilisateur</b><small>Ferme la session de ${esc(r.displayName)}</small></span></button>
      <button type="button" data-rmemp-action="theme" data-key="theme">${svg((THEME[theme] ?? THEME.auto)[0])}<span><b>${(THEME[theme] ?? THEME.auto)[1]}</b><small>Toucher pour changer</small></span></button>
      ${doc.fullscreenEnabled ? `<button type="button" data-stn="full" data-key="full" aria-pressed="${full}">${icon(full ? 'minimize' : 'maximize')}<span><b>${full ? 'Quitter le plein écran' : 'Plein écran'}</b></span></button>` : ''}
      <a href="?poste=classique">${svg('back')}<span><b>Affichage précédent</b><small>Revenir à l’ancien poste, sans perdre la session</small></span></a></div>`;
  }
  const navHTML = () => MODES.map(([key, title, name]) => `<button type="button" data-rmemp-action="mode" data-mode="${key}" data-key="m-${key}"${ctx.mode === key ? ' aria-current="page"' : ''}>${glyph(name)}<span>${title}</span></button>`).join('');

  function stripHTML() {
    if (ctx.mode !== 'floor' || (sideOpen() && wide.matches) || !arrivalCount()) return '';
    const [first] = ctx.arrivals, more = arrivalCount() - 1, table = ctx.current.reservations.find(r => r.id === first.id)?.tables ?? [];
    const card = view.status === 'ready' ? view.allCards.find(c => c.guest?.id === first.id) : null;
    return `<section class="stn2-strip" aria-label="Prochaine arrivée"><p><b>${esc(first.time)}</b><span><strong>${esc(first.name)}, ${first.pax} pers.</strong><small>${table.length ? (table.length > 1 ? 'Tables ' : 'Table ') + table.join(' + ') : 'Table à choisir'}${first.allergy ? ' · Allergie : ' + esc(first.allergy) : ''}</small></span></p>${card?.action ? action(card, 'rmtv-btn--light') : ''}${more ? `<button type="button" class="stn2-more" data-stn="panel" data-panel="arrivals" data-key="more">+ ${plural(more, 'autre')}</button>` : ''}</section>`;
  }
  const roomsHTML = () => (view.rooms.length > 1 && !view.query ? `<div class="rmtv-seg stn2-x" role="group" aria-label="Salle"><button type="button" data-stn="room" data-v="all" data-key="r-all" aria-pressed="${view.roomId === 'all'}">Toutes</button>${view.rooms.map(r => `<button type="button" data-stn="room" data-v="${esc(r.id)}" data-key="r-${esc(r.id)}" aria-pressed="${r.id === view.roomId}">${esc(r.name)}${ROOM_STATE[r.state] ? ` <small>${ROOM_STATE[r.state]}</small>` : ''}</button>`).join('')}</div>` : '');
  const lookHTML = () => `<div class="stn2-look" role="group" aria-label="Présentation">${[['cards', 'Tables', 'layout-grid'], ['plan', 'Plan', 'map']].map(([v, label, name]) => `<button type="button" data-stn="look" data-v="${v}" data-key="l-${v}" aria-pressed="${ui.look === v}">${name === 'map' ? MAP : icon(name)}<span>${label}</span></button>`).join('')}</div>`;
  const filtersHTML = () => `<div class="rmtv-seg rmtv-seg--f stn2-x" role="group" aria-label="Filtrer les tables">${FILTERS.map(([key, label]) => { const f = view.filters.find(x => x.key === key); return f.count || key === 'all' || key === ui.filter ? `<button type="button" data-stn="filter" data-v="${key}" data-key="f-${key}" aria-pressed="${view.filter === key}">${label} <b>${f.count}</b></button>` : ''; }).join('')}</div>`;

  function cardHTML(c) {
    const title = c.numbers.length > 1 ? `Tables ${c.numbers.join(' + ')}` : `Table ${c.numbers[0]}`, allergy = c.guest?.badges.filter(b => b.key === 'allergy') ?? [], marks = c.guest?.badges.filter(b => b.key !== 'allergy') ?? [];
    return `<article class="rmtv-tb" data-state="${c.state}" data-card="${esc(c.key)}"${c.guest?.claim.state === 'mine' ? ' data-mine' : ''}><div class="rmtv-r1"><h3>${title}</h3><span class="rmtv-st">${esc(c.status)}</span></div>
     <button type="button" class="rmtv-open" data-stn="card" data-card="${esc(c.key)}" data-key="c-${esc(c.key)}"><span class="rmtv-sr">${esc(title)}, ${esc(c.status)}, </span>${c.guest && ['soon', 'late', 'seated', 'over'].includes(c.state) ? `<span class="stn2-name">${esc(c.guest.name)}</span><span class="stn2-pax">· ${c.guest.guests} pers.</span>` : esc(c.title)}</button><p class="rmtv-sb">${esc(c.detail)}</p>${badgesHTML(allergy)}
     <div class="rmtv-ft">${c.progress !== null ? `<div class="rmtv-gg"><i style="width:${c.progress}%"></i></div>` : ''}${['soon', 'late'].includes(c.state) ? claimHTML(c.guest) : ''}${c.action ? action(c, c.state === 'soon' ? 'rmtv-btn--main' : ['late', 'over'].includes(c.state) ? 'rmtv-btn--warn' : '') : ''}${badgesHTML(marks, { compact: true })}</div></article>`;
  }
  function boardHTML() {
    const grid = cards => `<div class="stn2-grid">${cards.map(cardHTML).join('')}</div>`;
    if (!view.cards.length) return `<div class="stn2-card stn2-none">${icon('layout-grid')}<b>${view.query ? 'Aucun client ni table trouvés' : 'Aucune table dans ce filtre'}</b><button type="button" class="rmtv-btn" data-stn="reset" data-key="reset">Voir toutes les tables</button></div>`;
    if (ui.look === 'plan' && !view.query) {
      const { html, missing } = renderPlan({ plan: ctx.snapshot.plan, tables: ctx.current.tables, cards: view.cards, rooms: view.rooms, roomId: view.roomId });
      const detail = `<div class="stn2-row stn2-detail"><button type="button" class="rmtv-btn" data-rmemp-action="open-floor" data-key="open-floor">${icon('maximize')}<span>Plan détaillé et planning</span></button></div>`;
      return html ? `<div class="stn2-plan">${html}</div>${missing.length ? `<h3 class="stn2-h">Sans position sur le plan</h3>${grid(missing)}` : ''}${detail}` : `<p class="stn2-hint" role="status">Aucun plan publié pour cette salle : les tables restent en liste.</p>${grid(view.cards)}${detail}`;
    }
    if (view.query || view.roomId !== 'all' || view.rooms.length < 2) return grid(view.cards);
    return view.rooms.map(r => { const cards = view.cards.filter(c => c.roomId === r.id); return cards.length ? `<section aria-label="${esc(r.name)}"><h3 class="stn2-h">${esc(r.name)}${ROOM_STATE[r.state] ? ` <small>${ROOM_STATE[r.state]}</small>` : ''}</h3>${grid(cards)}</section>` : ''; }).join('');
  }

  function passageHTML() {
    const w = ctx.walkin, seated = ctx.current.reservations.filter(r => r.walkIn && r.status === 'seated');
    const done = `<section class="stn2-card"><h2>Passages installés <small>${seated.length}</small></h2>${seated.length ? `<ul class="stn2-lines">${seated.map(r => `<li><b>${r.tables.length ? 'Table ' + r.tables.join(' + ') : ''}</b><span>${esc(r.client)}</span><em>${r.guests} pers.</em></li>`).join('')}</ul>` : '<p class="stn2-hint">Aucun passage installé dans ce service.</p>'}</section>`;
    let form;
    if (w.pending) form = `<section class="stn2-card stn2-check" aria-label="${w.result ? 'Résultat du passage' : 'Passage en attente'}"><h2>${w.result ? (w.result === 'installed' ? 'Passage installé' : 'Demande annulée avant installation') : 'Installation à vérifier'}</h2><p>${w.result ? 'Confirmez ce résultat avant une nouvelle installation.' : 'La réponse du service n’est pas arrivée. Vérifiez la demande : rien ne sera installé deux fois.'}</p><button class="rmtv-btn rmtv-btn--main" type="button" data-rmemp-action="${w.result ? 'ack-walkin' : 'retry-walkin'}" data-key="walk-check"${ctx.pending ? ' disabled' : ''}>${icon('check')}<span>${w.result ? 'Confirmer le résultat' : 'Vérifier la demande'}</span></button></section>`;
    else if (!w.allowed) form = `<section class="stn2-card stn2-none">${icon('user-plus')}<b>Passage non habilité pour votre profil</b><p>Pour un client sans réservation, prévenez le responsable. Il peut habiliter un serveur pour ce service.</p></section>`;
    else if (!ctx.walkinTables.length) form = `<section class="stn2-card stn2-none">${icon('layout-grid')}<b>Aucune table proposée</b><p>Aucune table sans client n’est attestée dans une salle ouverte.</p></section>`;
    else {
      // Une table sans client peut être attendue plus tard : on le dit, le service décide.
      const due = t => ctx.current.reservations.filter(r => ['confirmed', 'arrived'].includes(r.status) && r.tables.includes(t.number)).map(r => r.time).sort()[0];
      const guests = Number(w.guests) || 0, fits = ctx.walkinTables.filter(t => t.capacity >= guests).sort((a, b) => Boolean(due(a)) - Boolean(due(b)) || a.capacity - b.capacity || a.number - b.number), chosen = fits.find(t => t.id === w.table);
      form = `<form id="employeeWalkin" class="stn2-card"><h2>Client sans réservation</h2><p class="stn2-hint">Client extérieur, une seule table. Chambre d’hôtel ou tables réunies : responsable.</p>
       <fieldset><legend>Couverts</legend><div class="stn2-nums">${[1, 2, 3, 4, 5, 6, 7, 8].map(n => `<button type="button" data-rmemp-action="walkin-guests" data-guests="${n}" data-key="g-${n}" aria-pressed="${n === guests}">${n}</button>`).join('')}<label>Autre nombre<input name="guests" type="number" inputmode="numeric" min="1" max="50" required value="${esc(w.guests)}" data-key="g-other"></label></div></fieldset>
       <fieldset><legend>Table</legend>${fits.length ? `<div class="stn2-pick">${fits.map(t => `<button type="button" data-rmemp-action="walkin-table" data-table="${esc(t.id)}" data-key="t-${esc(t.id)}" aria-pressed="${t.id === chosen?.id}"><b>${esc(t.label)}</b><small>${t.capacity} places · ${esc(t.roomName)}</small>${due(t) ? `<small class="stn2-due">Réservée à ${esc(due(t))}</small>` : ''}</button>`).join('')}</div>` : '<p class="stn2-hint" role="status">Aucune table assez grande. Voyez le responsable pour réunir des tables.</p>'}</fieldset>
       <input type="hidden" name="table" value="${esc(chosen?.id ?? '')}"><button class="rmtv-btn rmtv-btn--main stn2-go" type="submit" data-key="walk-go"${ctx.pending || !chosen ? ' disabled' : ''}>${icon('check')}<span>${chosen ? `Installer ${guests} pers. à ${esc(chosen.label)}` : 'Choisissez une table'}</span></button><p class="stn2-hint">La disponibilité est revérifiée au moment d’installer.</p></form>`;
    }
    return `<div class="stn2-cols">${form}${done}</div>`;
  }

  function sideHTML() {
    const task = taskOf(), close = label => `<button type="button" class="stn2-ib" data-stn="side-close" data-key="side-close" aria-label="${label}">${icon('x')}</button>`;
    const head = (title, count, label) => `<header><h2 tabindex="-1" data-key="side-t">${title}</h2>${count}${close(label)}</header>`;
    if (task === 'accompany') return head('J’accompagne', '', 'Fermer, sans annuler la prise en charge') + `<div class="stn2-list stn2-task">${ctx.arrivalPanel}</div>`;
    if (task === 'departure') {
      const r = ctx.departure, tables = r.tables.length ? (r.tables.length > 1 ? 'Tables ' : 'Table ') + r.tables.join(' + ') : 'Table';
      return head('Départ', '', 'Fermer') + `<div class="stn2-list stn2-task"><p class="stn2-big">${esc(tables)}</p><p><b>${esc(r.client)}</b>, ${r.guests} pers.</p><p class="stn2-hint">Vérifiez en salle que les clients sont partis. La table sera libérée sur tous les postes.</p><button class="rmtv-btn rmtv-btn--main stn2-go" type="button" data-rmemp-action="release" data-id="${esc(r.id)}" data-key="release"${ctx.pending ? ' disabled' : ''}>${icon('check')}<span>Confirmer le départ</span></button><button class="rmtv-btn stn2-go" type="button" data-rmemp-action="cancel-release" data-key="keep">Les clients sont encore là</button></div>`;
    }
    if (ui.panel === 'news') {
      const rows = ctx.snapshot.notifications.map(n => [n, ctx.current.reservations.find(r => r.id === n.reservationId)]).filter(([, r]) => r);
      return head('Notifications', `<b class="stn2-n">${rows.length}</b>`, 'Fermer les notifications') + `<div class="stn2-list">${rows.length ? `<ul class="stn2-lines" aria-label="Notifications">${rows.map(([n, r]) => `<li><b>${esc(r.time)}</b><span>${esc(r.client)}, ${r.guests} pers.<small>${n.kind === 'new' ? 'Nouvelle réservation' : 'Réservation modifiée'}${r.tables.length ? ` · Table ${r.tables.join(' + ')}` : ''}</small></span></li>`).join('')}</ul><p class="stn2-hint">Lire une notification ne change pas la réservation.</p>` : '<p class="stn2-hint">Aucune notification pour ce service.</p>'}</div>`;
    }
    return head('Arrivées', `<b class="stn2-n">${arrivalCount()}</b>`, 'Replier les arrivées') + `<div class="stn2-list">${arrivalCount() ? `<ul role="list" aria-label="Arrivées">${ctx.arrivals.map(a => `<li>${renderArrivalCard(a, ctx.rights).replace('data-rmemp-action=', `data-key="a-${esc(a.id)}" data-rmemp-action=`)}</li>`).join('')}</ul>` : '<p class="stn2-hint">Aucune arrivée en attente.</p>'}</div>`;
  }

  function sheetHTML(c) {
    const g = c.guest, text = c.state === 'over' ? 'La table reste occupée tant que le départ n’est pas confirmé.' : c.state === 'late' ? 'Vérifiez la présence du client avant de changer son statut.' : '';
    return `<div class="rmtv-sheet-in"><div class="rmtv-hd"><h2 id="stn2-sheet-t">${esc(c.label)}</h2><button type="button" class="rmtv-ib rmtv-ib--soft" data-stn="sheet-close" data-key="sheet-close" aria-label="Fermer la fiche">${icon('x')}</button></div>${badgesHTML(g?.badges ?? [])}
     <dl class="rmtv-dl"><div><dt>État</dt><dd>${esc(c.status)}</dd></div><div><dt>Salle</dt><dd>${esc(c.room)}</dd></div><div><dt>Places</dt><dd>${c.seats}</dd></div>${g ? `<div><dt>Client</dt><dd>${esc(g.name)}</dd></div><div><dt>Couverts</dt><dd>${g.guests}</dd></div><div><dt>Heure</dt><dd>${esc(g.time)}</dd></div>${g.room ? `<div><dt>Chambre</dt><dd>${esc(g.room)}</dd></div>` : ''}` : ''}</dl>
     <p>${esc(c.detail)}</p>${['soon', 'late'].includes(c.state) ? claimHTML(g) : ''}${text ? `<p class="rmtv-note">${text}</p>` : ''}${c.state === 'seated' ? action(c, '', 'check-departure') : c.action ? action(c, 'rmtv-btn--main') : ''}${walkinButton(c)}</div>`;
  }
  function closeSheet({ focus = true } = {}) {
    const node = root.querySelector('.rmtv-sheet'), key = sheetReturn; ui.sheet = sheetReturn = null;
    if (node?.open) node.close();
    if (node) { node.innerHTML = ''; painted.delete(node); }
    if (focus) byKey(root, key)?.focus({ preventScroll: true });
  }
  function drawSheet() {
    if (!ui.sheet) return;
    const node = root.querySelector('.rmtv-sheet'), card = view.status === 'ready' && ctx.mode === 'floor' ? view.allCards.find(c => c.key === ui.sheet) : null;
    if (!card || taskOf()) { closeSheet({ focus: false }); return; }
    paint(node, sheetHTML(card));
    if (!node.open) { node.showModal(); byKey(node, 'sheet-close').focus(); }
  }
  const alert = (title, text) => `<div class="rmtv-alert" role="status">${icon('triangle-alert')}<div><b>${title}</b>${text}</div></div>`;

  function service(next) {
    ctx = next;
    // Autre personne, autre périmètre ou autre session : rien de l'affichage précédent n'est gardé.
    if (ui.key !== ctx.key) { closeSheet({ focus: false }); ui = { ...fresh(), ...(kept?.key === ctx.key ? kept : {}), key: ctx.key }; const input = root.querySelector('input[name="stn-query"]'); if (input) input.value = ''; }
    if (!root.querySelector('.stn2-app')) { root.innerHTML = SHELL; painted = new Map(); }
    const app = root.querySelector('.stn2-app'), access = employeeAccess(ctx.snapshot.rights);
    view = buildTablesView(employeeSnapshot(ctx.snapshot, access, { decodeDetails: ctx.decodeDetails, fresh: ctx.fresh, updatedAt: null }), access, { roomId: ui.roomId ?? 'all', filter: ui.filter, query: ui.query });
    const ready = view.status === 'ready', task = taskOf(), open = ready && sideOpen(), started = task && task !== ui.task; ui.task = task;
    app.dataset.mode = ctx.mode; app.dataset.side = open ? 'open' : 'closed'; app.dataset.task = task ?? ''; app.dataset.rush = String(rushOpen);
    paint(R('top'), topHTML()); paint(R('acts'), actsHTML()); paint(R('menu'), menuHTML()); paint(R('nav'), navHTML());
    if (R('toast').textContent !== ctx.message) R('toast').textContent = ctx.message;
    paint(R('notice'), !ready ? alert('Synchronisation en attente', 'Les clients et les tables reviennent dès que la connexion est vérifiée.') : (view.roomsUnverified ? alert('État des salles à vérifier', 'Aucune table n’est annoncée libre tant que le service ne confirme pas les salles ouvertes.') : '') + (view.allergiesHidden && ctx.mode === 'floor' ? '<p class="stn2-hint">Les allergies ne s’affichent pas avec vos accès : demandez au responsable.</p>' : ''));
    paint(R('strip'), ready ? stripHTML() : '');
    root.querySelector('[data-view="floor"]').hidden = ctx.mode !== 'floor' || !ready; R('passage').hidden = ctx.mode !== 'passage' || !ready;
    if (ready && ctx.mode === 'floor') { paint(R('rooms'), roomsHTML()); paint(R('look'), lookHTML()); paint(R('filters'), filtersHTML()); paint(R('board'), boardHTML()); } else paint(R('board'), '');
    paint(R('passage'), ready && ctx.mode === 'passage' ? passageHTML() : '');
    const side = R('side'); side.setAttribute('aria-label', task === 'accompany' ? 'J’accompagne' : task === 'departure' ? 'Départ' : ui.panel === 'news' ? 'Notifications' : 'Arrivées');
    paint(side, ready && open ? sideHTML() : ''); side.hidden = !open;
    // Volet au-dessus du service (tablette, téléphone) : le reste n'est plus atteignable tant qu'il est ouvert.
    const cover = open && !wide.matches; for (const name of ['top', 'menu', 'nav', 'acts', 'main']) R(name).inert = cover;
    drawSheet();
    if (started) byKey(side, 'side-t')?.focus({ preventScroll: true });
  }
  function closeSide() {
    const task = taskOf(), back = task ? null : ui.panel; ui.side = false;
    if (task) { ui.side = null; ui.task = null; dismiss(); } else redraw();
    byKey(root, back ? 'b-' + back : 'b-arrivals')?.focus({ preventScroll: true });
  }

  const handlers = {
    menu: () => { ui.menu = !ui.menu; redraw(); if (ui.menu) root.querySelector('.stn2-menu button')?.focus(); },
    panel: el => { const next = el.dataset.panel, same = sideOpen() && ui.panel === next && !taskOf(); ui.panel = next; ui.side = !same; ui.menu = false; redraw(); if (!same && !wide.matches) byKey(R('side'), 'side-t')?.focus({ preventScroll: true }); },
    'side-close': closeSide,
    room: el => { ui.roomId = el.dataset.v; redraw(); },
    filter: el => { ui.filter = el.dataset.v; redraw(); },
    look: el => { ui.look = el.dataset.v; redraw(); },
    reset: () => { ui.filter = 'all'; ui.roomId = null; ui.query = ''; root.querySelector('input[name="stn-query"]').value = ''; redraw(); },
    card: el => { ui.sheet = el.dataset.card; sheetReturn = el.dataset.key; drawSheet(); },
    'sheet-close': () => closeSheet(),
    run: el => { el.disabled = true; closeSheet({ focus: false }); void runCard(el.dataset.id, { reservationId: el.dataset.res }); },
    walkin: el => { closeSheet({ focus: false }); openWalkin(el.dataset.table); },
    full: () => { void (doc.fullscreenElement ? doc.exitFullscreen() : doc.documentElement.requestFullscreen()).catch(() => {}); ui.menu = false; redraw(); },
  };
  root.addEventListener('click', event => {
    const dialog = root.querySelector('.rmtv-sheet');
    if (event.target === dialog) { closeSheet(); return; }
    const el = event.target.closest('[data-stn]');
    if (el && root.contains(el)) { if (!el.disabled && ctx) handlers[el.dataset.stn]?.(el); return; }
    if (ui.menu && ctx && !event.target.closest('.stn2-menu')) { ui.menu = false; redraw(); }
    if (event.target.closest('[data-rmemp-action="mode"]')) ui.menu = false;
  });
  root.addEventListener('input', event => { if (event.target.name === 'stn-query') { ui.query = event.target.value; redraw(); } });
  root.addEventListener('cancel', event => { if (event.target.matches?.('.rmtv-sheet')) { event.preventDefault(); closeSheet(); } }, true);
  doc.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !ctx || !root.querySelector('.stn2-app') || root.querySelector('.rmtv-sheet')?.open) return;
    if (ui.menu) { ui.menu = false; redraw(); byKey(root, 'menu')?.focus(); } else if (sideOpen() && !wide.matches) closeSide();
  });
  const again = () => { if (ctx && root.querySelector('.stn2-app')) redraw(); };
  wide.addEventListener('change', again); doc.addEventListener('fullscreenchange', again);
  return Object.freeze({
    opening, pin, notice, themeButton, service,
    /** Coup de feu est un écran du service : l'en-tête et la navigation restent en place. */
    rush(open) { rushOpen = open; doc.body.classList.toggle('stn2-rush', open); },
    get rushOpen() { return rushOpen; },
    /** Données retirées (réseau, onglet masqué) : seuls la présentation, la salle et le filtre reviennent, pour la même session. */
    reset() { if (ui.key) kept = { key: ui.key, look: ui.look, roomId: ui.roomId, filter: ui.filter }; ui = fresh(); ctx = view = null; painted = new Map(); sheetReturn = null; },
  });
}
const MAP = '<svg class="rmtv-i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3z"/><path d="M9 3v15M15 6v15"/></svg>';
