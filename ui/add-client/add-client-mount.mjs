// RM-ADD-CLIENT-UX — montage de l'écran dans le panneau existant et repli.
//
// Drapeau OFF par défaut (add-client-entry.mjs) : rien ici n'est chargé. Si le montage échoue ou n'est
// plus permis, l'ancien formulaire revient avec la saisie déjà reportée dans ses champs, vidé si le
// compte a changé.
import { createRoomPlacementScope, RM384_ROOM_STATE_RACCORD } from '../../service-rooms/placement-scope.mjs?v=rm384-placement2';
import { createRoomProjectionController } from '../../service-rooms/placement-projection.mjs?v=rm384-placement2';
import { createRestaurantAdapter } from './add-client-adapter.mjs?v=rmac5';
import { createBookingFormBridge } from './booking-form-bridge.mjs?v=rmac5';
import { accountScope as scopeOf } from './booking-account-guard.mjs?v=rmac5';
import { mountAddClient } from './add-client-view.mjs?v=rmac5';

export { addClientEnabled, RM_ADD_CLIENT_DEFAULT } from './add-client-entry.mjs?v=rmac5';

export const parisNow = (stamp = Date.now()) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(stamp).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
};

/** État de session : compte Restaurant, instantané de ce compte, écriture permise, en ligne. */
export function restaurantAccess(source) {
  const scope = scopeOf(source);
  if (!scope) return 'FORBIDDEN';
  if (source.navigator?.onLine === false) return 'OFFLINE';
  const loaded = source.RestoSharedDataLoaded === true && source.RestoSupabaseReady === true && source.RestoSyncState === 'ok' &&
    source.RestoLiveFloorSnapshotScope === scope &&
    source.RestoExpressSnapshotRestaurantId === source.RestoNotificationContext.restaurantId && Array.isArray(source.RestoSharedReservations);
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
 *  ownerValid? () => boolean : garde de compte de la page (booking-account-guard.mjs) ;
 *  suspended? () => motif de repli immédiat ('guide', 'recovery') ou '' ;
 *  onSaved(booking, result), onBack?, onFallback?(motif).
 * @returns {null | { view, fallback(), destroy() }}
 */
export function mountAddClientScreen(source, { enabled = false, body, plan, rpc, mentions = null, roomsEnabled, ownerValid = () => true, suspended = () => '', onSaved = () => {}, onBack = null, onFallback = () => {} } = {}) {
  if (enabled !== true || !body || scopeOf(source) === null || !promiseInactive(source) || !ownerValid()) return null;
  const doc = source.document, hidden = [];
  const owner = scopeOf(source);
  let host = null, view = null, rooms = null, bridge = null, timer = null, stopped = false;
  const owned = () => ownerValid() && scopeOf(source) === owner;
  const listeners = [];
  const listen = (name, fn) => { source.addEventListener(name, fn); listeners.push([name, fn]); };
  const restore = () => {
    if (stopped) return; stopped = true;
    if (timer !== null) source.clearInterval(timer);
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
      owner: () => (owned() ? owner : null), access: () => (promiseInactive(source) ? restaurantAccess(source) : 'NOT_SYNCED'), revision: () => JSON.stringify([scopeOf(source), String(source.RestoServiceRevision ?? '')]),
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
    const start = (notice = '') => {
      host.replaceChildren();
      const root = host.appendChild(doc.createElement('div'));
      view = mountAddClient(root, {
        adapter, today, notice, initial: bridge.readDraft(), onStateChange: bridge.mirror, onBack,
        onDone: result => {
          if (stopped || !owned()) return;
          const b = result.booking;
          view.destroy(); bridge.reset();
          onSaved(b, result);
          start(`Réservation enregistrée : ${b.client}, ${b.guests} pers., ${b.time}, ${b.tables.length > 1 ? 'tables' : 'table'} ${b.tables.join(' + ')}.` + (result.notice ? ' ' + result.notice : ''));
        },
      });
    };
    start();
    // Déconnexion, autre compte ou autre rôle : l'écran se retire aussitôt.
    const whenOwned = act => () => {
      if (stopped) return;
      if (!owned()) { restore(); bridge.forget(); onFallback('session'); }
      // Même compte, capacité activée ou plus attestée : l'ancien formulaire reprend, avec la saisie.
      else if (!promiseInactive(source)) { restore(); onFallback('promise'); }
      else if (!view.busy && suspended()) { const why = suspended(); restore(); onFallback(why); }
      else act?.();
    };
    timer = source.setInterval(whenOwned(), 500); // guide ouvert ou confirmation incertaine : aucun événement dédié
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
