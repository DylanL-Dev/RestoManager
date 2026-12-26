// RM-DESIGN-01-ROOMS-RACCORD — responsible quick access to the service rooms from
// Live Floor (menu) and Coup de feu (header). Same compact component and same #395
// controller as Gestion → Salles: no catalog action, confirmations for reserve/close,
// exact revision, server read-back. Same fb_admin gate as the Gestion host: never a
// Reception, PIN/employee or foreign-venue session. The dialog is created inside the
// caller's container so it stays in the native fullscreen tree.
import { managerRoomHostInputs, watchRoomWrites } from './room-manager-host.mjs?v=rm-design-01-raccord2-lf405-claim1';
import { mountRoomsQuickAccess } from './rooms-board.mjs?v=rm-design-01-raccord2';

const EVENTS = ['restomanager:supabase-snapshot', 'restomanager:room-state-changed', 'restomanager:connection-state', 'restomanager:notification-context', 'restomanager:v3-tables', 'restomanager:screen', 'offline', 'online'];

export function connectRoomsQuickAccess({ source = window, tableStore = source.TableStore, rpc, identity, enabled, now = Date.now }) {
 if (enabled !== true || typeof rpc !== 'function' || !identity?.restaurantId || !identity?.userId) return null;
 const d = source.document;
 const roomRpc = watchRoomWrites(source, rpc);
 // lucide.createIcons() scans the document only: icons are drawn per node so they also
 // render inside the Live Floor shadow root.
 const iconize = node => { for (const el of node?.querySelectorAll?.('[data-lucide]') ?? []) { const svg = source.lucide?.createIcon?.(el.dataset.lucide, { className: 'lucide-icon' }); if (svg) el.replaceWith(svg); } };
 const get = () => managerRoomHostInputs(source, identity, now(), tableStore);
 const available = () => { const s = get(); return s.authorized && s.ready && s.online; };
 let dialog = null, mounted = null, opener = null, stopped = false, launcher = null, asking = null;

 // Live Floor sits above RestoDialog (fullscreen host): the confirmation is shown
 // inside this modal dialog, so it is always visible and keyboard reachable.
 function inlineConfirm(message, options = {}) {
  if (!dialog) return Promise.resolve(false);
  asking?.(false);
  return new Promise(resolve => {
   const panel = d.createElement('div'); panel.className = 'rmRoomsQuickConfirm'; panel.setAttribute('role', 'alertdialog'); panel.setAttribute('aria-modal', 'true');
   panel.setAttribute('aria-labelledby', 'rmRoomsQuickConfirmTitle'); panel.setAttribute('aria-describedby', 'rmRoomsQuickConfirmText');
   const title = d.createElement('h3'); title.id = 'rmRoomsQuickConfirmTitle'; title.textContent = options.title || 'Confirmer';
   const text = d.createElement('p'); text.id = 'rmRoomsQuickConfirmText'; text.textContent = message;
   const row = d.createElement('div'); row.className = 'rmRoomsQuickConfirmActions';
   const cancel = d.createElement('button'); cancel.type = 'button'; cancel.className = 'rmRoomsGhost'; cancel.textContent = options.cancelLabel || 'Annuler';
   const accept = d.createElement('button'); accept.type = 'button'; accept.className = options.danger ? 'rmRoomsDanger' : 'rmRoomsPrimary'; accept.textContent = options.acceptLabel || 'Confirmer';
   row.append(cancel, accept); panel.append(title, text, row);
   const back = d.activeElement ?? dialog.getRootNode().activeElement;
   const done = value => { if (asking !== done) return; asking = null; panel.remove(); resolve(value); if (back?.isConnected) back.focus({ preventScroll: true }); };
   asking = done;
   cancel.addEventListener('click', () => done(false)); accept.addEventListener('click', () => done(true));
   dialog.append(panel); cancel.focus({ preventScroll: true });
  });
 }

 function close() {
  asking?.(false);
  mounted?.destroy?.(); mounted = null;
  if (dialog?.open) dialog.close();
  dialog?.remove(); dialog = null;
  const back = opener; opener = null;
  if (back?.isConnected) back.focus({ preventScroll: true });
 }
 function open(container = d.body, from = null) {
  if (stopped || !available() || !container?.ownerDocument) return false;
  close();
  opener = from ?? d.activeElement;
  dialog = d.createElement('dialog'); dialog.className = 'rmRoomsQuickDialog'; dialog.setAttribute('aria-labelledby', 'rmRoomsQuickTitle');
  // Stylesheet inside the dialog: applies in the document and in the Live Floor shadow root.
  const sheet = d.createElement('link'); sheet.rel = 'stylesheet'; sheet.href = new URL('./rooms-board.css?v=rm-design-01-raccord2', import.meta.url).href; dialog.append(sheet);
  const head = d.createElement('div'); head.className = 'rmRoomsQuickHead';
  const title = d.createElement('h2'); title.id = 'rmRoomsQuickTitle'; title.textContent = 'Salles du service';
  const x = d.createElement('button'); x.type = 'button'; x.className = 'rmRoomsGhost rmRoomsQuickClose'; x.setAttribute('aria-label', 'Fermer les salles du service');
  const glyph = d.createElement('i'); glyph.dataset.lucide = 'x'; glyph.setAttribute('aria-hidden', 'true'); x.append(glyph); x.addEventListener('click', close);
  head.append(title, x);
  const body = d.createElement('div'); body.className = 'rmRoomsQuickBody'; dialog.append(head, body);
  dialog.addEventListener('cancel', event => { event.preventDefault(); if (asking) asking(false); else close(); });
  container.append(dialog);
  const state = get();
  mounted = mountRoomsQuickAccess(body, {
   rpc: roomRpc, authorized: () => get().authorized, online: () => get().online, initial: state.initial,
   plan: () => (get().ready ? tableStore?.get?.() : null), roomIds: () => (get().ready && source.RestoSharedRoomIds instanceof Map ? source.RestoSharedRoomIds : new Map()),
   rights: () => { const s = get(); return { changeState: s.online, online: s.online, rename: false, remove: false }; },
   confirm: inlineConfirm,
   embedded: true, // the dialog carries the « Salles du service » title
   iconize: () => iconize(dialog),
  });
  if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
  iconize(dialog);
  x.focus({ preventScroll: true });
  return true;
 }
 // Coup de feu header launcher (no change to the Coup de feu module itself).
 function syncLauncher() {
  const actions = d.querySelector('#rmExpress .rmExpressActions');
  const show = available() && !!actions;
  if (!show) { launcher?.remove(); launcher = null; return; }
  if (launcher?.parentNode === actions) return;
  launcher?.remove();
  launcher = d.createElement('button'); launcher.type = 'button'; launcher.className = 'rmRoomsQuickLauncher'; launcher.dataset.roomsQuick = '';
  const glyph = d.createElement('i'); glyph.dataset.lucide = 'layout-grid'; glyph.setAttribute('aria-hidden', 'true');
  const label = d.createElement('span'); label.textContent = 'Salles';
  launcher.append(glyph, label); launcher.setAttribute('aria-label', 'Salles du service');
  launcher.addEventListener('click', () => open(d.querySelector('#rmExpress') ?? d.body, launcher));
  actions.prepend(launcher);
  iconize(launcher);
 }
 function update(event) {
  if (stopped) return;
  if (!available()) close();
  else if (event?.type === 'restomanager:supabase-snapshot' || event?.type === 'restomanager:room-state-changed') void mounted?.refresh?.();
  else mounted?.repaint?.();
  syncLauncher();
 }
 for (const event of EVENTS) source.addEventListener(event, update);
 const observer = typeof source.MutationObserver === 'function' ? new source.MutationObserver(() => { if (!launcher?.isConnected) syncLauncher(); }) : null;
 observer?.observe(d.body, { childList: true, subtree: false });
 const api = Object.freeze({ available, open, close });
 source.RestoRoomsQuickAccess = api;
 update();
 return Object.freeze({ ...api, stop() {
  stopped = true; for (const event of EVENTS) source.removeEventListener(event, update); observer?.disconnect();
  close(); launcher?.remove(); launcher = null;
  if (source.RestoRoomsQuickAccess === api) delete source.RestoRoomsQuickAccess;
 } });
}
