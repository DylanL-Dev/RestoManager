// RM-ADD-CLIENT-UX — drapeau, point de montage et repli. NON RACCORDÉ : aucun fichier partagé
// n'importe ce module. Le raccord est réservé à Alfred (docs/audits/RM-UI-PILOT_AJOUTER-CLIENT_20261226.md).
//
// Drapeau OFF par défaut : mountAddClientScreen() renvoie null et ne touche à rien. L'ancien
// formulaire reste la seule interface. Si le montage échoue ou si le compte change, l'ancien
// formulaire revient avec la saisie déjà reportée dans ses champs.
import { createRoomPlacementScope, RM384_ROOM_STATE_RACCORD } from '../../service-rooms/placement-scope.mjs?v=rm384-placement2';
import { createRoomProjectionController } from '../../service-rooms/placement-projection.mjs?v=rm384-placement2';
import { createRestaurantAdapter } from './add-client-adapter.mjs?v=rmac2';
import { createBookingFormBridge } from './booking-form-bridge.mjs?v=rmac2';
import { mountAddClient } from './add-client-view.mjs?v=rmac2';

export const RM_ADD_CLIENT_DEFAULT = false;
const LEGACY = 'historique';

/** Actif seulement sur décision explicite de l'intégrateur ; `?ajout=historique` rend l'ancien écran. */
export function addClientEnabled(source, { approved = false } = {}) {
  if (RM_ADD_CLIENT_DEFAULT !== true && approved !== true) return false;
  try { if (new URL(source.location?.href ?? '').searchParams.get('ajout') === LEGACY) return false; } catch { /* sans URL : drapeau seul */ }
  return true;
}

export const parisNow = (stamp = Date.now()) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(stamp).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
};

const scopeOf = source => {
  const c = source.RestoNotificationContext;
  return c?.role === 'fb_admin' && !source.RestoReception && c.restaurantId && c.userId ? JSON.stringify([c.restaurantId, c.userId]) : null;
};
/** État de session : compte Restaurant, instantané de ce compte, écriture permise, en ligne. */
export function restaurantAccess(source) {
  const scope = scopeOf(source);
  if (!scope) return 'FORBIDDEN';
  if (source.navigator?.onLine === false) return 'OFFLINE';
  const loaded = source.RestoSharedDataLoaded === true && source.RestoSupabaseReady === true && source.RestoSyncState === 'ok' &&
    source.RestoLiveFloorSnapshotScope === scope && Array.isArray(source.RestoSharedReservations);
  return loaded ? 'ready' : 'NOT_SYNCED';
}

/**
 * « Promettre les tables maintenues au client » n'existe que dans l'ancien formulaire. Le nouvel écran
 * n'est permis que si le serveur atteste que cette capacité est inactive ; active ou inconnue : non.
 */
export function promiseInactive(source) {
  const c = source.RestoServiceCapabilities;
  return source.RestoSharedDataLoaded === true && c !== null && typeof c === 'object' && c.booking_recovery === 1 && c.rm_release05_first_install === undefined;
}

/** Salles ouvertes du jour et du service demandés, par la projection #384 existante. */
export function createRoomScopeReader(source, { rpc, plan, enabled = RM384_ROOM_STATE_RACCORD }) {
  let wanted = null;
  const context = () => wanted && { scope: scopeOf(source), revision: source.RestoServiceRevision == null ? null : String(source.RestoServiceRevision), day: wanted.date, key: wanted.service, fresh: restaurantAccess(source) === 'ready' };
  const controller = enabled === true ? createRoomProjectionController({ readContext: () => context() ?? {}, rpc }) : null;
  const read = async (query, { signal } = {}) => {
    const { tables } = plan();
    if (!controller) return createRoomPlacementScope({ enabled, tables });
    wanted = query;
    await controller.refresh();
    if (signal?.aborted || wanted.date !== query.date || wanted.service !== query.service) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
    const uuid = table => source.RestoSharedRoomIds?.get(table.roomId) ?? table.roomId;
    return createRoomPlacementScope({ enabled, tables, context: context(), projection: controller.read(), roomUuidFor: uuid });
  };
  return { read, invalidate: () => controller?.invalidate(), stop: () => controller?.stop() };
}

const REFRESH = ['restomanager:supabase-snapshot', 'restomanager:arrival-basis', 'restomanager:connection-state', 'online', 'offline'];

/**
 * @param {Window} source fenêtre de l'application
 * @param {object} options
 *  enabled   résultat de addClientEnabled() ;
 *  body      conteneur de l'ancien formulaire (.actionPanelBody de #reservationForm) ;
 *  plan      () => TableStore.get() (constante lexicale, non exposée sur window) ;
 *  rpc       (nom, args) => supabase.rpc(nom, args), pour la lecture des salles ;
 *  mentions? { available, write } — laisser absent tant que la création ne renvoie pas d'identifiant ;
 *  onSaved(booking, result), onBack?, onFallback?(motif).
 * @returns {null | { view, fallback(), destroy() }}
 */
export function mountAddClientScreen(source, { enabled = false, body, plan, rpc, mentions = null, roomsEnabled, onSaved = () => {}, onBack = null, onFallback = () => {} } = {}) {
  if (enabled !== true || !body || scopeOf(source) === null || !promiseInactive(source)) return null;
  const doc = source.document, hidden = [];
  const owner = scopeOf(source);
  let host = null, view = null, rooms = null, bridge = null, stopped = false;
  const listeners = [];
  const listen = (name, fn) => { source.addEventListener(name, fn); listeners.push([name, fn]); };
  const restore = () => {
    if (stopped) return; stopped = true;
    for (const [name, fn] of listeners) source.removeEventListener(name, fn);
    try { view?.destroy(); } finally {
      rooms?.stop(); host?.remove();
      for (const [node, value, priority] of hidden) { if (value) node.style.setProperty('display', value, priority); else node.style.removeProperty('display'); }
    }
  };
  try {
    bridge = createBookingFormBridge(source);
    rooms = createRoomScopeReader(source, { rpc, plan, ...(roomsEnabled === undefined ? {} : { enabled: roomsEnabled }) });
    const adapter = createRestaurantAdapter({
      engine: source.ReservationEngine, availability: source.RestoAvailability, rush: source.RestoRush, slotCapacity: source.RestoSlotCapacity,
      owner: () => scopeOf(source), access: () => (promiseInactive(source) ? restaurantAccess(source) : 'NOT_SYNCED'), revision: () => JSON.stringify([scopeOf(source), String(source.RestoServiceRevision ?? '')]),
      tables: () => plan().tables, reservations: () => source.ReservationEngine.normalizeReservations(source.RestoSharedReservations),
      fusionGroups: () => source.RestoFusion?.pairs() ?? [], paris: () => parisNow(), rooms: rooms.read, bridge, mentions,
      refresh: () => source.RestoRefreshSharedService?.(), diagnostic: (context, error) => source.RestoErrors?.diagnostic(context, error),
      message: (error, fallback) => source.RestoErrors?.message(error, fallback),
    });
    host = doc.createElement('div');
    host.dataset.addClient = '';
    for (const node of [...body.children]) { hidden.push([node, node.style.getPropertyValue('display'), node.style.getPropertyPriority('display')]); node.style.setProperty('display', 'none', 'important'); }
    body.prepend(host);
    // Téléphone et tablette : le bouton reste au-dessus de la barre de navigation existante.
    const dock = () => { const nav = doc.querySelector('.mobileBottomNav'); host.style.setProperty('--rmac-dock', (nav && source.getComputedStyle(nav).display !== 'none' ? nav.offsetHeight : 0) + 'px'); };
    dock(); listen('resize', dock);
    const today = parisNow().date;
    const start = () => {
      host.replaceChildren();
      const root = host.appendChild(doc.createElement('div'));
      view = mountAddClient(root, {
        adapter, today, initial: bridge.readDraft(), onStateChange: bridge.mirror, onBack,
        onDone: result => {
          if (stopped || scopeOf(source) !== owner) return;
          view.destroy(); bridge.reset(); start(); onSaved(result.booking, result);
        },
      });
    };
    start();
    // Déconnexion, autre compte ou autre rôle : l'écran se retire aussitôt.
    const whenOwned = act => () => {
      if (scopeOf(source) !== owner) { restore(); bridge.forget(); onFallback('session'); }
      // Même compte, capacité activée ou plus attestée : l'ancien formulaire reprend, avec la saisie.
      else if (!promiseInactive(source)) { restore(); onFallback('promise'); }
      else act?.();
    };
    listen('restomanager:notification-context', whenOwned());
    for (const name of REFRESH) listen(name, whenOwned(() => view.refresh()));
    listen('restomanager:room-state-changed', whenOwned(() => { rooms.invalidate(); view.refresh(); }));
  } catch (error) {
    source.RestoErrors?.diagnostic('add-client-mount', error);
    restore(); onFallback('mount');
    return null;
  }
  return Object.freeze({ get view() { return view; }, fallback() { restore(); onFallback('user'); }, destroy: restore });
}
