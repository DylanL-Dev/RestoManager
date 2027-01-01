// LF-CDF-01 B2 — façade Poste de commande pour le POSTE SALARIÉ (station), locale et OFF.
//
// Aucun fichier de la station n'est modifié : cette façade consomme l'objet hôte que la station
// construit déjà pour le Coup de feu Express (rm-employee-station.mjs, openRush) :
//   {read, escortDecision, openReservation}  (+ en B3 : session, walkinExterior, openPassage)
// Le raccord réel est un delta B3 séparé, NON APPLIQUÉ (voir livrable).
//
// Règles (relevées dans le code réel, lecture seule) :
//  • droits = readServerRights (rm-employee-ui.mjs L60-96), valeurs serveur uniquement :
//      rangs ON  ⇒ defaultScope 'mine' exige un rang (rang attribué ou renfort actif, fourni par le serveur) ;
//      rangs OFF ⇒ defaultScope 'all' exige rank=null (work_without_rank accordé par le serveur) ;
//      contrat ancien (workPolicy absent) ⇒ consultation seule ici (comme Tables V2, station L625).
//  • départ : fiche existante de la station (openReservation ⇒ « Confirmer le départ » ⇒
//    request('action', {action:'release', reservation, version})) — chemin canonique, aucune
//    libération ici, aucune annulation PIN, aucun nouvel essai ;
//  • accompagner / reprendre / installer : même garde que l'hôte Express (service-v3-express.mjs
//    L1086-1090) avec l'accompagnement serveur (employeeEscortDecision) : 'resume' | 'acquire' ;
//    'legacy' (marqueur absent) n'est PAS accepté ici ;
//  • passage : règle de la station (rights.can.walkinExterior brut, station L291), transmis à
//    openPassage() seulement si l'hôte l'expose (B3) ; sinon indisponible ;
//  • Réception Hôtel : jamais (win.RestoReception) ; Accueil Restaurant = droits serveur du profil.
import {createReleaseController} from './cdf-release.mjs?v=lfcdf-r1'; // B3a : même URL partout (une seule instance)

export const B2_FLAG = 'RestoCdfB2';
const DECISIONS_OK = new Set(['resume', 'acquire']);

/** Droits exacts : mêmes règles que readServerRights, revérifiées (aucune extension). */
export function stationRightsUsable(r) {
  if (!r || r.workPolicy !== 1 || !r.defaultScope || !Array.isArray(r.scopes) || r.scopes.length !== 1 || r.scopes[0] !== r.defaultScope) return false;
  if (r.defaultScope === 'mine') return typeof r.rankId === 'string' && r.rankId.length > 0;
  if (r.defaultScope === 'all') return r.rankId === null;
  return false;
}

/**
 * B2R2 — Garde de preuve PAR FENÊTRE, mémoire seule (aucun stockage) : plus haute génération et plus
 * récent updatedAt acceptés, verrou de révocation. Partagée par tous les montages de la fenêtre.
 */
const GUARDS = new WeakMap();
export function proofGuard(win) {
  const key = win && (typeof win === 'object' || typeof win === 'function') ? win : GUARDS;
  let g = GUARDS.get(key);
  if (!g) {
    let gen = -Infinity, at = -Infinity, revokedAt = null;
    g = Object.freeze({
      /** Pierre tombale : marque au plus haut de la génération vue et des générations fournies (preuve, contexte). */
      revoke(...seen) {
        const mark = Math.max(Number.isFinite(gen) ? gen : -1, ...seen.filter(Number.isSafeInteger));
        revokedAt = revokedAt === null ? mark : Math.max(revokedAt, mark);
      },
      accept(nextGen, nextAt) {
        if (nextGen < gen || nextAt < at) return false;
        if (revokedAt !== null) { if (!(nextGen > revokedAt)) return false; revokedAt = null; }
        gen = nextGen; at = nextAt; return true;
      },
      peek: () => Object.freeze({gen, at, revokedAt})
    });
    GUARDS.set(key, g);
  }
  return g;
}

const EMPTY = Object.freeze({loaded: false, fresh: false, reservations: Object.freeze([]), tables: Object.freeze([]),
  rooms: Object.freeze([]), scope: null, revision: null, service: null, employeeRights: null});

/**
 * @param station hôte station : {read, escortDecision, openReservation, session, context, scopeState?, walkinExterior?, openPassage?}
 *                (B2R2 : read() porte applied = {seal, scopeKey, generation} estampillé par l’hôte à l’pplication)
 * @returns null (OFF, Réception Hôtel, hôte incomplet) ou la façade
 */
export function createStationAdapter({win = globalThis.window, station, enabled = false, ledger = null, monotonic} = {}) {
  if (enabled !== true || win?.[B2_FLAG] !== 1 || win.RestoReception) return null;
  if (!station || typeof station.read !== 'function' || typeof station.openReservation !== 'function' || typeof station.escortDecision !== 'function') return null;

  // Drapeau capturé : redevenu différent de 1 ⇒ façade inerte, pour toujours (pas de retour silencieux).
  let off = false, destroyed = false;
  const active = () => { if (win[B2_FLAG] !== 1 || win.RestoReception) off = true; return !off && !destroyed; };

  const raw = () => { try { return station.read() ?? null; } catch { return null; } };
  const walkinAllowed = () => { try { return station.walkinExterior?.() === true; } catch { return false; } };
  const session = () => { try { const v = typeof station.session === 'function' ? station.session() : null; return typeof v === 'string' && v ? v : null; } catch { return null; } };
  /** Contexte VIVANT de l'hôte : {seal, scopeKey, generation} (B3 : sessionSeal, employeeWorkScopeKey, generation). */
  const context = () => { try { const c = typeof station.context === 'function' ? station.context() : null; return c && typeof c === 'object' ? c : null; } catch { return null; } };
  const scopeNone = () => { try { return station.scopeState?.() === 'none'; } catch { return false; } };
  const guard = proofGuard(win);

  const NO_SCOPE_RIGHTS = Object.freeze({employeeId: null, rankId: null, scopes: Object.freeze([]), defaultScope: null, canAccompany: false,
    canInstall: false, canWalkIn: false, canRelease: false, canReassign: false, canViewAllergies: false, readOnly: true, workPolicy: 1});
  /** B2R2 : instantané verrouillé — aucune réservation, table, chambre, libellé ni identité. */
  const lockedSnapshot = reason => Object.freeze({...EMPTY, loaded: true, fresh: false, locked: reason, scope: `locked:${reason}`,
    employeeRights: NO_SCOPE_RIGHTS});

  /**
   * B2R2/B3a — Contrat strict. L'hôte estampille CHAQUE instantané À L'APPLICATION : s.applied =
   * {seal, scopeKey, generation} ; context() donne l'état vivant. Ordre (invalidation PRIORITAIRE, même
   * instantané non chargé ou périmètre absent) :
   *  1. sceau vivant absent, ou contexte absent/différent ⇒ « session » + pierre tombale ;
   *  2. périmètre absent (scopeState 'none', clé vivante absente) ⇒ « scope » + pierre tombale
   *     (instantané non chargé sans signal explicite : chargement, mais pierre tombale posée) ;
   *  3. preuve absente ou d'un autre sceau ⇒ « session » + pierre tombale ;
   *  4. clé appliquée ≠ clé vivante ⇒ « sync » + pierre tombale (A→B→A, A→none→A : refus sans nouvelle preuve) ;
   *  5. applied.generation doit ÉGALER context.generation (entiers) ; updatedAt fini ;
   *  6. pas de régression sous le plus haut vu dans la fenêtre ; après pierre tombale, génération
   *     STRICTEMENT plus récente exigée (garde partagée : un remontage ne rebinde rien).
   * Hors ligne / périmé avec EXACTEMENT le même contexte : lecture seule (≠ révocation).
   */
  function bind(s) {
    const c = context(), seal = session(), ap = s?.applied && typeof s.applied === 'object' ? s.applied : null;
    const tomb = () => guard.revoke(ap?.generation, c?.generation);
    if (!c || !seal || c.seal !== seal) { tomb(); return {locked: 'session'}; }
    if (scopeNone()) { tomb(); return {locked: 'scope'}; }
    if (typeof c.scopeKey !== 'string' || !c.scopeKey) { tomb(); return s?.loaded ? {locked: 'scope'} : {loading: true}; }
    if (!s?.loaded) return {loading: true};
    if (!ap || ap.seal !== seal) { tomb(); return {locked: 'session'}; }
    if (ap.scopeKey !== c.scopeKey) { tomb(); return {locked: 'sync'}; }
    const gen = ap.generation, at = s.updatedAt;
    if (!Number.isSafeInteger(gen) || !Number.isSafeInteger(c.generation) || gen !== c.generation || !Number.isFinite(at)) return {locked: 'sync'};
    if (!guard.accept(gen, at)) return {locked: 'sync'};
    return {seal};
  }

  /**
   * Instantané CDF : celui de la station SEULEMENT s'il est lié (bind) ; scope lié au sceau ; passage =
   * règle station exacte. Sans périmètre serveur : écran « Périmètre non attribué », aucune donnée.
   */
  function read() {
    if (!active()) return EMPTY;
    const s = raw();
    const b = bind(s);
    if (b.locked) return lockedSnapshot(b.locked);
    if (b.loading) return EMPTY;
    const base = {...s, scope: JSON.stringify([s.scope ?? null, b.seal])};
    const r = s.employeeRights;
    if (!stationRightsUsable(r))
      // Droits inutilisables (aucun rang, contradiction, contrat ancien) : aucune action possible.
      return Object.freeze({...base, employeeRights: r ? Object.freeze({...r, defaultScope: null,
        canRelease: false, canAccompany: false, canInstall: false, canWalkIn: false, readOnly: true}) : null});
    const canWalkIn = walkinAllowed() && typeof station.openPassage === 'function';
    return Object.freeze({...base, employeeRights: Object.freeze({...r, canWalkIn})});
  }
  const decision = row => { try { return station.escortDecision(row); } catch { return 'unknown'; } };
  /**
   * Affichage de l'accompagnement, fidèle au serveur : 'own' (reprise), 'other' (un autre poste le
   * tient réellement) ou null. Les autres verdicts n'affichent rien de faux ; le geste est refusé par
   * `gate` (seuls 'resume' et 'acquire' passent) et la vue affiche la note de `gate`.
   */
  const claimOf = row => {
    if (row?.status === 'seated') return null;
    const d = decision(row);
    return d === 'resume' ? 'own' : d === 'other' ? 'other' : null;
  };

  // Aucune fonction de libération n'est fournie : le contrôleur choisit le chemin « employee-handoff ».
  const controller = createReleaseController({win, employee: {read, openReservation: id => station.openReservation(id)},
    session, ledger, ...(monotonic ? {monotonic} : {})});

  const NOTES = Object.freeze({
    off: 'Indisponible ici', stale: 'Données à actualiser', readOnly: 'Consultation seule',
    installOnly: 'Consultation seule — accompagnement non autorisé', other: 'Un autre poste accompagne',
    unknown: 'Prise en charge à vérifier', legacy: 'Indisponible ici — utilisez le plan du poste', denied: 'Consultation seule'
  });
  const no = note => Object.freeze({allowed: false, note: NOTES[note]});
  const YES = Object.freeze({allowed: true, note: null});
  /**
   * B2R1 — Prédicat UNIQUE, lecture seule, pour une ligne : le même sert à la vue (bouton ou note)
   * et à la garde au geste. Jamais plus large que les droits serveur.
   */
  function gate(rowOrId) {
    if (!active()) return no('off');
    const s = read();
    if (s.loaded !== true || s.fresh !== true || win.navigator?.onLine === false) return no('stale');
    const r = s.employeeRights;
    if (!stationRightsUsable(r)) return no('readOnly');
    const id = typeof rowOrId === 'string' ? rowOrId : rowOrId?.id;
    const row = (s.reservations ?? []).find(x => x.id === id);
    if (!row) return no('off');
    if (row.status === 'seated') {
      if (r.canRelease !== true) return no('readOnly');
      const a = controller.availability(row.id);
      return a.allowed === true && a.path === 'employee-handoff' ? YES : no('off');
    }
    if (r.canAccompany !== true) return no(r.canInstall === true ? 'installOnly' : 'readOnly');
    const d = decision(row);
    if (DECISIONS_OK.has(d)) return YES;
    return no(d === 'other' ? 'other' : d === 'unknown' ? 'unknown' : d === 'legacy' ? 'legacy' : 'denied');
  }

  /** Garde au geste : relit l'état AU CLIC. */
  function allowed(action, value) {
    if (!active()) return false;
    if (action === 'passage') {
      const s = read();
      return s.loaded === true && s.fresh === true && win.navigator?.onLine !== false && stationRightsUsable(s.employeeRights) && s.employeeRights.canWalkIn === true;
    }
    return action === 'employee-record' && gate(value).allowed === true;
  }

  /** Transmet un geste autorisé à la station. Un seul appel par geste, jamais de nouvel essai. */
  function handle(action, value) {
    if (!allowed(action, value)) return false;
    try {
      if (action === 'passage') return station.openPassage() === true;
      return station.openReservation(value) === true;
    } catch { return false; }
  }

  return Object.freeze({
    read, session, controller, claimOf, gate, allowed, handle,
    invalidate() { controller.invalidate(); },
    destroy() { if (destroyed) return; destroyed = true; controller.invalidate(); }
  });
}

/**
 * Montage OFF de la vue sur la façade station. `mountView` injecté (cdf-view.mjs mountCommandView).
 * Les boutons data-action autorisés par la vue sont transmis par CE gestionnaire (phase de
 * bouillonnement) après la garde propre de la façade.
 */
export function mountStationPosteCommande(root, {win = globalThis.window, station, enabled = false, mountView, nav = [], identity = {}, ledger = null, monotonic} = {}) {
  const adapter = createStationAdapter({win, station, enabled, ledger, monotonic});
  if (!adapter || typeof mountView !== 'function' || !root) { adapter?.destroy(); return null; }
  const view = mountView(root, {read: adapter.read, controller: adapter.controller, employee: true, can: {}, identity, nav,
    claimOf: adapter.claimOf, recordGate: adapter.gate, win});
  const onClick = event => {
    const b = event.target.closest?.('button[data-action]');
    if (!b || b.disabled || !root.contains(b)) return;
    if (!['employee-record', 'passage'].includes(b.dataset.action)) return;
    adapter.handle(b.dataset.action, b.dataset.value);
  };
  root.addEventListener('click', onClick);
  let scopeKey = adapter.read().scope ?? null;
  return Object.freeze({
    adapter, view,
    /** Appelé par la station après chaque instantané (repaintSnapshot) : périmètre changé ⇒ purge. */
    update() {
      const next = adapter.read().scope ?? null;
      if (next !== scopeKey) { scopeKey = next; view.invalidate({identity: null}); }
      view.update();
    },
    destroy() { root.removeEventListener('click', onClick); view.destroy(); adapter.destroy(); }
  });
}
