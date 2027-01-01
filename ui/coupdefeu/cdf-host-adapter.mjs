// Coup de feu « Poste de commande » — B1 : façade Responsable sur le vrai hôte Express.
//
// LOCAL ET OFF. Aucun fichier de l'hôte n'importe ce module : rien ne l'active. Il faut à la fois
// `enabled: true` passé explicitement par l'hôte (micro-raccord B3, non appliqué) ET le drapeau
// `window.RestoCdfB1 === 1`. Sinon `createManagerHostAdapter` renvoie null et rien n'est monté.
//
// Sources lues (lecture seule, aucune modification) :
//  • liveSnapshot() de service-v3-express-data.mjs : même instantané que l'Express (scope
//    [restaurantId,userId], fresh, révision, réservations canoniques editVersion/tableIds) ;
//  • RestoNotificationContext (v3-connected-auth.js : objet REMPLACÉ à chaque connexion ou
//    déconnexion, puis événement `restomanager:notification-context`) : autorité fb_admin ;
//  • RestoPlacement.capabilities() : droits d'écriture réels (seat, walkIn) ;
//  • RestoPlacementGateway.escortClaimsVerdict : accompagnement (fail closed).
//
// B1R1 : OFF dynamique (drapeau capté), version serveur UUID stricte, fenêtre d'annulation
// monotone, resynchronisation exigée après un résultat incertain (contrôleur).
// B1R2 : preuve de resynchronisation = contrat EXPLICITE fourni par l'hôte (`resyncProof`, B3, non
// raccordé). L'hôte actuel ne l'expose pas : après un résultat incertain, la façade reste fermée.
// Écritures : uniquement par le contrôleur A1R3 (cdf-release.mjs) sur les fonctions existantes
// RestoCommitSharedQuickRelease (si quick_release===1) ou RestoChangeSharedStatus. Départ
// manuel seulement : aucun minuteur, aucune libération automatique.
// Salarié : refusé ici (B2, wrapper station distinct). Aucun mode salarié réel avant B2.

import {liveSnapshot} from '../../service-v3-express-data.mjs?v=2027.4-ops051-lf3-rm05c1-recux2-lf382-rm384r2-lf405-claim1';
import {createReleaseController, frameKey} from './cdf-release.mjs?v=lfcdf-r1';
export {frameKey};

export const B1_FLAG = 'RestoCdfB1';
/** Version renvoyée par quick_release_v1 : `edit_version` uuid (RETURNS uuid). Strict côté Responsable. */
export const SERVER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isServerUuid = v => typeof v === 'string' && SERVER_UUID.test(v);

/** Événements existants de l'hôte qui changent l'instantané ou la connexion (lecture seule). */
export const HOST_EVENTS = Object.freeze(['restomanager:supabase-snapshot', 'restomanager:connection-state',
  'restomanager:v3-change', 'online', 'offline']);
export const CONTEXT_EVENT = 'restomanager:notification-context';

/** Autorité Responsable réelle, ou null. Seule la valeur serveur `fb_admin` compte. */
export function managerAuthority(win) {
  const c = win?.RestoNotificationContext;
  if (!c || c.role !== 'fb_admin' || !c.restaurantId || !c.userId || win.RestoReception) return null;
  if (win.RestoExpressSnapshotRestaurantId !== c.restaurantId) return null;
  return Object.freeze({tenant: c.restaurantId, actor: c.userId, scope: JSON.stringify([c.restaurantId, c.userId])});
}

const EMPTY = Object.freeze({loaded: false, fresh: false, reservations: Object.freeze([]), tables: Object.freeze([]),
  rooms: Object.freeze([]), scope: null, revision: null, service: null});

/**
 * @param win      fenêtre de l'hôte
 * @param readPlan () => {rooms, tables} — même fonction que celle passée à liveSnapshot par l'Express
 * @param enabled  doit valoir exactement true (passé par l'hôte) ; sinon OFF
 * @returns null (OFF, ou pas de contexte Responsable) ou la façade
 */
/**
 * Contrat de preuve attendu de l'hôte (B3) : `resyncProof()` renvoie null ou
 *   {seq, startedMono, completedMono, contextRef, tenant, actor, frame}
 * — seq : entier strictement croissant par resynchronisation complète ;
 * — startedMono / completedMono : performance.now() au DÉMARRAGE de la requête et à l'application ;
 * — contextRef : l'objet RestoNotificationContext au démarrage (session) ; tenant / actor ;
 * — frame : frameKey(instantané) du service resynchronisé.
 */
export function createManagerHostAdapter({win = globalThis.window, readPlan, enabled = false, now = () => Date.now(),
  monotonic = () => globalThis.performance?.now?.() ?? NaN, resyncProof = null, ledger = null, requireAtomic = false, bindSession = null} = {}) {
  if (enabled !== true || win?.[B1_FLAG] !== 1) return null;
  if (typeof readPlan !== 'function' || !managerAuthority(win)) return null;

  // Jeton de session : identité de l'objet de contexte (remplacé à chaque connexion) + époque
  // locale (augmentée par invalidate()). Revenir au même compte ne redonne jamais l'ancien jeton.
  const ids = new WeakMap();
  let nextId = 0, epoch = 0, destroyed = false;
  const listeners = new Set();
  const idOf = c => { if (!ids.has(c)) ids.set(c, ++nextId); return ids.get(c); };
  let controller = null;

  // B1R1 — OFF dynamique. Le drapeau appartient à CDF : la façade capte chaque écriture, et tout
  // changement (OFF, puis ON) ouvre une nouvelle génération. Tickets et reçus antérieurs sont
  // refusés pour toujours. Chaque lecture, geste ou retour async relit aussi le drapeau.
  let flagValue = win[B1_FLAG], lastActive = true;
  const bump = () => { epoch++; controller?.invalidate(); };
  const flagDescriptor = Object.getOwnPropertyDescriptor(win, B1_FLAG);
  Object.defineProperty(win, B1_FLAG, {configurable: true, enumerable: true,
    get: () => flagValue,
    set: v => { if (v !== flagValue) { flagValue = v; bump(); notify({contextChanged: true}); } }});
  function active() {
    const on = !destroyed && win[B1_FLAG] === 1;
    if (on !== lastActive) { lastActive = on; bump(); }
    return on;
  }

  function session() {
    if (!active() || !managerAuthority(win)) return null;
    return `cdf-b1:${idOf(win.RestoNotificationContext)}:${epoch}`;
  }

  /** Instantané courant (aucune requête). OFF ou hors contexte Responsable réel : vide, non chargé. */
  function read() {
    if (!active() || !managerAuthority(win)) return EMPTY;
    return liveSnapshot(win, readPlan, now());
  }

  const capabilities = () => {
    try { return win.RestoPlacement?.capabilities?.() ?? {}; } catch { return {}; }
  };
  const writable = () => active() && Boolean(managerAuthority(win)) && win.RestoSupabaseReady === true && win.navigator?.onLine !== false;
  /** Capacités lues à chaque accès (la vue relit `can.*` au geste). */
  const can = Object.freeze(Object.defineProperties({}, {
    install: {enumerable: true, get: () => writable() && capabilities().seat === true},
    walkIn: {enumerable: true, get: () => writable() && capabilities().walkIn === true},
    inspect: {enumerable: true, get: () => active() && Boolean(managerAuthority(win))},
    allergies: {enumerable: true, get: () => active() && Boolean(managerAuthority(win))}
  }));

  /** Accompagnement : verdict de l'hôte. Projection annoncée mais invérifiable ⇒ 'other' (bloque). */
  function claimOf(row) {
    const snap = read();
    if (snap.escortHold === undefined || row?.status === 'seated') return null;
    const verdict = win.RestoPlacementGateway?.escortClaimsVerdict;
    if (typeof verdict !== 'function') return 'other';
    const code = verdict(snap, [row.id], monotonic());
    return code ? 'other' : null;
  }

  /** Preuve hôte filtrée : même objet de session, tenant et acteur courants, façade active. */
  const proof = typeof resyncProof !== 'function' ? null : () => {
    let p; try { p = resyncProof(); } catch { return null; }
    const auth = managerAuthority(win);
    if (!p || !auth || !active() || p.contextRef !== win.RestoNotificationContext || p.tenant !== auth.tenant || p.actor !== auth.actor) return null;
    return {seq: p.seq, startedMono: p.startedMono, completedMono: p.completedMono, tenant: p.tenant, actor: p.actor,
      scope: auth.scope, session: session(), frame: p.frame};
  };
  // Registre des dettes : fourni par l'hôte (B3) ou, par défaut, partagé en mémoire par fenêtre.
  controller = createReleaseController({win, read, session, now, monotonic, acceptVersion: isServerUuid, resyncProof: proof, ledger,
    requireAtomic: requireAtomic === true, ...(typeof bindSession === 'function' ? {bindSession} : {})});

  function notify(detail) { for (const fn of listeners) { try { fn(detail); } catch { /* écouteur isolé */ } } }
  const onHost = () => notify({contextChanged: false});
  const onContext = () => { epoch++; controller.invalidate(); notify({contextChanged: true}); };
  for (const name of HOST_EVENTS) win.addEventListener?.(name, onHost);
  win.addEventListener?.(CONTEXT_EVENT, onContext);

  return Object.freeze({
    read, session, can, claimOf, controller,
    authority: () => managerAuthority(win),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** Déconnexion, fermeture, remontage : tickets et reçus invalides pour toujours. */
    invalidate() { epoch++; controller.invalidate(); },
    destroy() {
      if (destroyed) return;
      destroyed = true; epoch++; controller.invalidate(); listeners.clear();
      // Le drapeau redevient une simple valeur (ou disparaît s'il n'existait pas).
      delete win[B1_FLAG];
      Object.defineProperty(win, B1_FLAG, {value: flagValue, writable: true, enumerable: flagDescriptor?.enumerable ?? true, configurable: true});
      for (const name of HOST_EVENTS) win.removeEventListener?.(name, onHost);
      win.removeEventListener?.(CONTEXT_EVENT, onContext);
    }
  });
}

/**
 * Montage OFF de la vue sur la façade. Renvoie null si la façade est OFF.
 * `mountView` est injecté (cdf-view.mjs mountCommandView) pour garder ce module testable sans DOM.
 */
export function mountManagerPosteCommande(root, {win = globalThis.window, readPlan, enabled = false, mountView, nav = [], identity = {}, now,
  monotonic, resyncProof = null, ledger = null, requireAtomic = false, onResync = null, bindSession = null, onReload = null} = {}) {
  // B1R3 : la preuve de resynchronisation et le registre des dettes sont transmis tels quels (contrat B3).
  // B3b : requireAtomic (aucun repli canonique) et onResync (synchronisation demandée par un geste).
  const adapter = createManagerHostAdapter({win, readPlan, enabled, now, resyncProof, ledger, requireAtomic, bindSession, ...(monotonic ? {monotonic} : {})});
  if (!adapter || typeof mountView !== 'function') { adapter?.destroy(); return null; }
  const view = mountView(root, {read: adapter.read, controller: adapter.controller, employee: false, can: adapter.can,
    identity, nav, claimOf: adapter.claimOf, win, ...(typeof onResync === 'function' ? {onResync} : {}), ...(typeof onReload === 'function' ? {onReload} : {})});
  const off = adapter.subscribe(({contextChanged}) => {
    if (contextChanged) view.invalidate({identity: null});
    view.update();
  });
  return Object.freeze({
    adapter, view,
    destroy() { off(); view.destroy(); adapter.destroy(); }
  });
}
