// RM-DESIGN-01-ROOMS-UX — Gestion → Salles: one card per room (name, tables,
// real seats, state for the selected date/service, Ouverte/En réserve/Fermée,
// rename/delete menu by rights). State reads/writes go exclusively through the
// #395 controller (createRoomManager: exact revision, server read-back,
// commitments refusal, fail-closed offline). The same mount serves the Live
// Floor / Coup de feu quick access with `compact: true` (no catalog actions).
import { createRoomManager } from './room-manager.mjs?v=rm-design-01-raccord2';
import { roomsBoardModel, roomMeta, ROOM_STATE_LABELS, ROOM_STATE_ORDER } from './rooms-board-model.mjs?v=rm-design-01-raccord2';

const SERVICES = Object.freeze({ lunch: 'Déjeuner', dinner: 'Dîner' });
const STATE_ICONS = Object.freeze({ open: 'circle-check', reserve: 'circle-dot', closed: 'circle-x', unknown: 'circle-help', pending: 'refresh-cw' });
const serviceLabel = (day, key) => {
 if (!day || !SERVICES[key]) return 'ce service';
 const [y, m, d] = day.split('-');
 return `le ${SERVICES[key].toLocaleLowerCase('fr')} du ${d}/${m}/${y}`;
};
export function confirmationFor(name, state, day, key) {
 const when = serviceLabel(day, key);
 if (state === 'reserve') return { title: 'Mettre la salle en réserve', acceptLabel: 'Mettre en réserve', danger: false,
  message: `Mettre « ${name} » en réserve pour ${when} ? Ses places ne comptent plus dans la capacité ouverte. Les réservations, occupants et maintiens existants restent protégés.` };
 if (state === 'closed') return { title: 'Fermer la salle', acceptLabel: 'Fermer la salle', danger: true,
  message: `Fermer « ${name} » pour ${when} ? Le serveur refuse la fermeture si des réservations, occupants ou maintiens y sont engagés.` };
 return null; // Réouverture: non destructive, no confirmation.
}

export function mountRoomsBoard(root, { rpc, authorized, online, plan, roomIds, rights = () => ({}), actions = null,
 confirm = null, initial = null, compact = false, embedded = false, subscribeRefresh = null, iconize = null } = {}) {
 if (!root?.ownerDocument || typeof plan !== 'function' || typeof roomIds !== 'function') throw new TypeError('Manager host catalog is required');
 const d = root.ownerDocument;
 const el = (tag, attrs = {}, children = []) => { const n = d.createElement(tag); for (const [k, v] of Object.entries(attrs)) { if (v === false || v == null) continue; if (k === 'text') n.textContent = v; else if (k === 'className') n.className = v; else n.setAttribute(k, v === true ? '' : String(v)); } n.append(...children); return n; };
 const icon = name => el('i', { 'data-lucide': name, 'aria-hidden': 'true' });
 const ask = async options => typeof confirm === 'function' ? (await confirm(options.message, options)) === true : false;
 const titleId = `rmRoomsBoardTitle-${Math.random().toString(36).slice(2, 8)}`;

 const day = el('input', { type: 'date', 'aria-label': 'Jour du service' });
 const service = el('select', { 'aria-label': 'Service' }, Object.entries(SERVICES).map(([value, text]) => el('option', { value, text })));
 const refresh = el('button', { type: 'button', className: 'rmRoomsGhost' }, [icon('refresh-cw'), el('span', { text: 'Actualiser' })]);
 const totals = el('div', { className: 'rmRoomsTotals', role: 'group', 'aria-label': 'Capacité du service' });
 const message = el('p', { className: 'rmRoomsMessage', role: 'status', 'aria-live': 'polite' });
 const list = el('div', { className: 'rmRoomsGrid' });
 const view = el('section', { className: `rmRoomsBoard${compact ? ' rmRoomsBoard--compact' : ''}`, 'aria-labelledby': titleId }, [
  // Embedded in « Gestion des salles »: the section already carries the heading.
  el('header', { className: 'rmRoomsHead', hidden: embedded }, [
   el('h3', { id: titleId, text: compact ? 'Salles du service' : embedded ? 'Salles et état du service' : 'Salles' }),
   compact ? '' : el('p', { className: 'rmRoomsIntro', text: 'Configuration des salles et état pour le jour et le service choisis. Les engagements existants sont protégés.' }),
  ]),
  el('div', { className: 'rmRoomsFilters' }, [el('label', {}, [el('span', { text: 'Jour' }), day]), el('label', {}, [el('span', { text: 'Service' }), service]), refresh]),
  totals, message, list]);
 root.replaceChildren(view);

 let openMenu = null, renaming = null, busy = false;
 const focusKey = node => node?.closest?.('[data-card]') ? `${node.closest('[data-card]').dataset.card}|${node.dataset.action ?? ''}` : null;
 const restoreFocus = key => { if (!key) return; const [card, action] = key.split('|'); const target = list.querySelector(`[data-card="${CSS.escape(card)}"] [data-action="${CSS.escape(action)}"]:not([disabled])`) ?? list.querySelector(`[data-card="${CSS.escape(card)}"] button:not([disabled])`); target?.focus({ preventScroll: true }); };

 const totalTile = (label, value, hint) => el('div', { className: 'rmRoomsTotal' }, [el('span', { text: label }), el('strong', { text: value }), hint ? el('small', { text: hint }) : '']);

 function stateControl(card, model) {
  const group = el('div', { className: 'rmRoomsStates', role: 'group', 'aria-label': `État de ${card.name}` });
  for (const state of ROOM_STATE_ORDER) {
   const current = card.state === state;
   const button = el('button', { type: 'button', className: 'rmRoomsStateBtn', 'data-state': state, 'data-action': `state-${state}`, 'aria-pressed': String(current), disabled: !card.canChange || current || busy },
    [icon(STATE_ICONS[state]), el('span', { text: ROOM_STATE_LABELS[state] })]);
   if (current) button.removeAttribute('disabled'), button.setAttribute('aria-disabled', 'true');
   button.addEventListener('click', async () => {
    if (current || button.disabled || busy) return;
    const question = confirmationFor(card.name, state, model.day, model.key);
    if (question && !(await ask(question))) return;
    void manager.change(card.uuid, state);
   });
   group.append(button);
  }
  return group;
 }

 function menuFor(card) {
  // Menu only when the host granted at least one catalog right that applies now.
  if (compact || !actions || (!card.canRename && !card.canDelete)) return '';
  const menuId = `rmRoomsMenu-${card.id}`;
  const toggle = el('button', { type: 'button', className: 'rmRoomsMenuBtn', 'data-action': 'menu', 'aria-haspopup': 'menu', 'aria-expanded': String(openMenu === card.id), 'aria-controls': menuId, 'aria-label': `Plus d’options pour ${card.name}` }, [icon('ellipsis')]);
  const menu = el('div', { className: 'rmRoomsMenu', id: menuId, role: 'menu', hidden: openMenu !== card.id, 'aria-label': `Options de ${card.name}` });
  const item = (label, glyph, action, enabled, danger, run) => {
   const b = el('button', { type: 'button', role: 'menuitem', className: danger ? 'rmRoomsMenuItem rmRoomsDanger' : 'rmRoomsMenuItem', 'data-action': action, disabled: !enabled }, [icon(glyph), el('span', { text: label })]);
   b.addEventListener('click', run); return b;
  };
  if (typeof actions.rename === 'function') menu.append(item('Renommer', 'pencil', 'rename', card.canRename, false, () => { openMenu = null; renaming = card.id; paint(); list.querySelector(`[data-card="${CSS.escape(card.id)}"] input`)?.focus(); }));
  if (typeof actions.remove === 'function') {
   const remove = item('Supprimer', 'trash-2', 'remove', card.canDelete, true, async () => {
    openMenu = null; paint();
    if (!card.canDelete || !(await ask({ title: 'Supprimer la salle', acceptLabel: 'Supprimer', danger: true, message: `Supprimer la salle vide « ${card.name} » de la liste active ? Les données historiques seront conservées.` }))) { restoreFocus(`${card.id}|menu`); return; }
    await runCatalog(() => actions.remove(card.id), 'Salle retirée de la liste active.');
   });
   if (card.deleteBlocked) remove.setAttribute('title', card.deleteBlocked);
   menu.append(remove);
   if (card.deleteBlocked) menu.append(el('p', { className: 'rmRoomsMenuHint', text: card.deleteBlocked }));
  }
  toggle.addEventListener('click', () => { openMenu = openMenu === card.id ? null : card.id; paint(); if (openMenu) list.querySelector(`#${CSS.escape(menuId)} button:not([disabled])`)?.focus(); });
  menu.addEventListener('keydown', event => {
   const items = [...menu.querySelectorAll('button:not([disabled])')];
   const index = items.indexOf(d.activeElement);
   if (event.key === 'Escape') { event.preventDefault(); openMenu = null; paint(); restoreFocus(`${card.id}|menu`); }
   else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus(); }
  });
  return el('div', { className: 'rmRoomsMenuWrap' }, [toggle, menu]);
 }

 function renameForm(card) {
  const input = el('input', { type: 'text', maxlength: '60', required: true, value: card.name, 'aria-label': `Nouveau nom de ${card.name}`, autocomplete: 'off' });
  const save = el('button', { type: 'submit', className: 'rmRoomsPrimary', 'data-action': 'rename-save' }, [icon('check'), el('span', { text: 'Enregistrer' })]);
  const cancel = el('button', { type: 'button', className: 'rmRoomsGhost', 'data-action': 'rename-cancel' }, [el('span', { text: 'Annuler' })]);
  const form = el('form', { className: 'rmRoomsRename', novalidate: true }, [input, el('div', { className: 'rmRoomsRenameActions' }, [save, cancel])]);
  cancel.addEventListener('click', () => { renaming = null; paint(); restoreFocus(`${card.id}|menu`); });
  input.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); cancel.click(); } });
  form.addEventListener('submit', async event => {
   event.preventDefault();
   const name = input.value.trim();
   if (!name || name.length > 60) { setNotice('Indiquez un nom de salle de 1 à 60 caractères.'); input.focus(); return; }
   const taken = (plan()?.rooms ?? []).some(room => room.id !== card.id && String(room.name).trim().toLocaleLowerCase('fr') === name.toLocaleLowerCase('fr'));
   if (taken) { setNotice('Une autre salle porte déjà ce nom.'); input.focus(); return; }
   renaming = null;
   await runCatalog(() => actions.rename(card.id, name), 'Nom de salle enregistré et synchronisé.');
   restoreFocus(`${card.id}|menu`);
  });
  return form;
 }

 let localNotice = '';
 const setNotice = text => { localNotice = text; paint(); };
 async function runCatalog(task, success) {
  if (busy) return;
  busy = true; localNotice = 'Enregistrement en cours…'; paint();
  try { await task(); localNotice = success; }
  catch (error) { localNotice = typeof error?.userMessage === 'string' && error.userMessage ? error.userMessage : 'Cette modification de salle n’est pas confirmée. Vérifiez après synchronisation.'; }
  finally { busy = false; paint(); }
 }

 function paint(state = manager.snapshot()) {
  const keep = focusKey(d.activeElement);
  const model = roomsBoardModel({ plan: plan(), roomIds: roomIds(), view: state, rights: rights() });
  view.setAttribute('aria-busy', String(['loading', 'saving'].includes(state.status) || busy));
  day.value = state.day ?? ''; service.value = state.key ?? 'dinner';
  const blocked = ['saving', 'forbidden', 'offline'].includes(state.status) || busy;
  day.disabled = blocked; service.disabled = blocked; refresh.disabled = blocked || state.status === 'loading' || !state.day;
  const text = localNotice || state.notice || (state.status === 'loading' ? 'Actualisation des salles…' : !state.day ? 'Sélectionnez un service.' : '');
  message.textContent = text; message.hidden = !text;
  message.dataset.tone = ['conflict', 'stale', 'error', 'forbidden', 'offline', 'unavailable', 'closed'].includes(state.status) && !localNotice ? 'warning' : 'info';
  totals.replaceChildren();
  if (model.totals) {
   totals.append(totalTile('Places physiques', String(model.totals.physical)),
    totalTile('Places ouvertes', String(model.totals.open), model.totals.open === 0 ? 'Aucune place ouverte pour ce service.' : model.totals.physical ? `${Math.round(model.totals.open * 100 / model.totals.physical)} % de la capacité physique` : ''));
  } else if (state.day && !['forbidden'].includes(state.status)) {
   totals.append(totalTile('Places physiques', '—', 'Inconnu'), totalTile('Places ouvertes', '—', 'Inconnu : aucune valeur n’est estimée.'));
  }
  list.replaceChildren();
  if (state.status === 'forbidden') return;
  if (!model.cards.length) { list.append(el('p', { className: 'rmRoomsEmpty', text: 'Aucune salle configurée.' })); return; }
  for (const card of model.cards) {
   const meta = card.tables == null ? 'Configuration indisponible' : roomMeta(card);
   const badge = el('span', { className: 'rmRoomsBadge', 'data-state': card.state }, [icon(STATE_ICONS[card.state]), el('span', { text: ROOM_STATE_LABELS[card.state] + (card.active === false ? ' · inactive' : '') })]);
   const head = el('div', { className: 'rmRoomsCardHead' }, [el('div', { className: 'rmRoomsCardTitle' }, [el('h4', { text: card.name }), el('p', { text: meta })]), menuFor(card)]);
   const node = el('article', { className: 'rmRoomsCard', 'data-card': card.id ?? card.uuid, 'data-state': card.state, 'aria-label': `${card.name}, ${ROOM_STATE_LABELS[card.state]}` }, [head, badge]);
   if (renaming === card.id && card.canRename) node.append(renameForm(card));
   if (card.uuid && !['unknown', 'pending'].includes(card.state)) node.append(stateControl(card, model));
   else if (card.state === 'unknown') node.append(el('p', { className: 'rmRoomsCardHint', text: 'État indisponible pour ce service : aucune action possible.' }));
   list.append(node);
  }
  iconize?.(view);
  if (keep && !view.contains(d.activeElement)) restoreFocus(keep);
 }

 const manager = createRoomManager({ rpc, authorized, online, onChange: state => { localNotice = ''; paint(state); } });
 const choose = () => { if (day.value && SERVICES[service.value]) void manager.select(day.value, service.value); };
 day.addEventListener('change', choose); service.addEventListener('change', choose);
 refresh.addEventListener('click', () => void manager.refresh());
 const outside = event => { if (openMenu && !event.target.closest?.('.rmRoomsMenuWrap')) { openMenu = null; paint(); } };
 d.addEventListener('pointerdown', outside);
 let off = typeof subscribeRefresh === 'function' ? subscribeRefresh(() => void manager.refresh()) : null;
 if (initial) void manager.select(initial.day, initial.key); else paint();
 return Object.freeze({
  refresh: manager.refresh, select: manager.select, invalidate: manager.invalidate, repaint: () => paint(), snapshot: manager.snapshot,
  destroy: () => { if (typeof off === 'function') off(); off = null; d.removeEventListener('pointerdown', outside); manager.destroy(); root.replaceChildren(); },
 });
}

// Live Floor / Coup de feu quick access: same component and controller, no
// catalog actions. The caller must pass the same fb_admin-only authorized().
export function mountRoomsQuickAccess(root, options) {
 return mountRoomsBoard(root, { ...options, actions: null, compact: true });
}
