// LF454 — propriétaire unique du plein écran natif de la page Restaurant (compte fb_admin, hors Réception).
//
// En mémoire seulement, lié au compte, à l'établissement et au rôle. Une vue demande l'entrée depuis son bouton ;
// changer d'écran n'appelle aucune API. Un « ticket » suit chaque demande jusqu'au bout, même annulée : aucune autre
// demande ne part avant, et seule la racine obtenue par ce ticket est refermée. Un plein écran tiers ne l'est jamais.
// Si le navigateur refuse la sortie après un changement de compte, la racine reste « retenue » : personne ne l'adopte,
// aucune lecture ne relance la sortie, et le bouton Quitter reste là pour un nouvel essai voulu.
// Sans API native (iPhone), `enter()` répond false : la vue s'agrandit seule et n'annonce pas de plein écran.
const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/></svg>';
const MODAL = 'dialog[open], [aria-modal="true"]', FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]';

/** Un élément n'accepte le focus que s'il est affiché, activé et hors d'une zone inerte. */
export function mayFocus(node) {
  if (!node?.isConnected || !node.getClientRects().length) return false;
  const seen = node.checkVisibility ? node.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true })
    : node.ownerDocument.defaultView.getComputedStyle(node).visibility === 'visible'; // anciens navigateurs
  return seen && !node.matches(':disabled, [tabindex="-1"]') && !node.closest('[inert], [aria-disabled="true"], [aria-hidden="true"]');
}

/**
 * Machine à états, sans affichage. `scope()` rend la clé du compte autorisé, ou null.
 * `notify({ closed, retained })` : closed = le plein écran partagé vient de se terminer ; retained = la sortie a échoué.
 */
export function createFullscreenOwner({ doc, root, scope, gesture = () => true, notify = () => {} }) {
  let ticket = null; // { scope, phase: pending | active | leaving | retained, cancelled, orphan, exiting, owned, lost, closed }
  const inside = () => doc.fullscreenElement === root || root.matches(':fullscreen'); // aussi sous un plein écran tiers
  // orphan : le contexte a changé depuis la demande. Définitif, même si l'ancien compte revient.
  const usable = t => t !== null && !t.orphan && t.scope === scope() && (t.phase === 'retained' || (!t.cancelled && t.phase !== 'leaving'));

  function close(t) { t.cancelled = true; if (!t.closed) { t.closed = true; notify({ closed: true, retained: false }); } }
  function finish(t) { if (ticket === t) ticket = null; close(t); }

  // Sortie : un seul appel à la fois, et seulement si notre racine est l'élément du dessus.
  function leave(t) {
    t.phase = 'leaving';
    if (!inside()) return finish(t);
    if (t.exiting || doc.fullscreenElement !== root) return undefined; // un tiers est par-dessus : on attend sa fin
    t.exiting = true;
    const after = () => {
      t.exiting = false;
      if (ticket !== t) return;
      if (!inside()) return finish(t);
      t.phase = 'retained'; t.closed = false; // toujours affiché : la commande de sortie reste utilisable
      notify({ closed: false, retained: true });
    };
    let request; try { request = Promise.resolve(doc.exitFullscreen()); } catch (error) { request = Promise.reject(error); }
    request.then(after, after);
  }

  function settle(t, granted) {
    if (ticket !== t || t.phase !== 'pending') return;
    // La réponse native peut être le premier constat du changement de compte, même sans notification.
    if (t.scope !== scope()) t.orphan = true;
    if (granted && !t.lost && inside()) t.owned = true;
    if (granted && t.owned && !t.cancelled && !t.orphan && t.scope === scope() && doc.fullscreenElement === root) { t.phase = 'active'; notify({ closed: false, retained: false }); return; }
    if (t.owned && inside()) { close(t); leave(t); return; }
    // Refus simple : la vue garde son agrandissement. Obtenu puis perdu : c'est une sortie.
    if (granted || t.cancelled) finish(t); else { ticket = null; notify({ closed: false, retained: false }); }
  }

  function release() {
    const t = ticket; if (!t) return;
    if (t.phase === 'pending') { close(t); return; } // conservé jusqu'à la réponse du navigateur
    if (t.phase === 'leaving' && t.exiting) return;
    leave(t); if (ticket === t && t.phase === 'leaving') close(t);
  }

  function enter() {
    check();
    if (ticket) return usable(ticket); // aucune seconde demande, même après annulation
    const owner = scope();
    if (!owner || !doc.fullscreenEnabled || !root.requestFullscreen || doc.fullscreenElement || !gesture()) return false;
    const t = ticket = { scope: owner, phase: 'pending', cancelled: false, orphan: false, owned: false, lost: false, closed: false, exiting: false };
    let request; try { request = Promise.resolve(root.requestFullscreen({ navigationUI: 'hide' })); } catch (error) { request = Promise.reject(error); }
    request.then(() => settle(t, true), () => settle(t, false));
    return true;
  }

  // Une seule sortie automatique par ticket, au premier constat du changement : lire l'état n'en relance jamais une autre.
  function check() { if (ticket && !ticket.orphan && ticket.scope !== scope()) { ticket.orphan = true; release(); } }

  function changed() {
    const t = ticket; if (!t) return;
    if (t.phase === 'pending') {
      if (inside()) { if (!t.lost) t.owned = true; } else if (t.owned) { t.owned = false; t.lost = true; close(t); }
      return;
    }
    if (!inside()) finish(t); // Échap, geste ou navigateur
    else if (t.phase === 'leaving' && doc.fullscreenElement === root) leave(t);
  }

  return { enter, exit: release, check, changed,
    get managed() { return scope() !== null; },
    get active() { check(); return usable(ticket); },
    /** Notre racine reste affichée après une sortie refusée, quel que soit le compte : seul un geste sur Quitter réessaie. */
    get retained() { return ticket !== null && ticket.phase === 'retained' && inside(); },
    get shown() { return ticket !== null && ticket.phase !== 'pending' && inside(); },
  };
}

function connect(source) {
  const doc = source.document, root = doc.documentElement, listeners = new Set();
  const scope = () => {
    const c = source.RestoNotificationContext;
    return c?.role === 'fb_admin' && !source.RestoReception && c.userId && c.restaurantId ? JSON.stringify([c.restaurantId, c.userId, c.role]) : null;
  };

  const button = doc.createElement('button');
  button.type = 'button'; button.id = 'quitFullscreenBtn'; button.className = 'quitFullscreenBtn'; button.hidden = true;
  button.title = 'Quitter le plein écran'; button.setAttribute('aria-label', button.title); button.innerHTML = ICON;
  button.style.cssText = 'display:none;place-items:center;padding:0;min-width:44px;min-height:44px';
  const header = doc.querySelector('body > header.top'), actions = header?.querySelector(':scope > .headerQuickActions');
  actions?.prepend(button);

  /** Le bouton disparaît : le focus va dans la fenêtre modale ouverte, sinon au premier voisin utilisable, sinon à l'écran. */
  function refocus() {
    const modal = [...doc.querySelectorAll(MODAL)].filter(node => node.getClientRects().length).at(-1);
    const zones = modal ? [modal] : [actions, doc.querySelector('.appScreenActive')];
    for (const zone of zones) for (const node of zone?.querySelectorAll(FOCUSABLE) ?? []) if (node !== button && mayFocus(node)) return node.focus({ preventScroll: true });
  }
  const owner = createFullscreenOwner({ doc, root, scope, gesture: () => source.navigator.userActivation?.isActive !== false,
    notify(event) { paint(); for (const listener of [...listeners]) listener(event); } });
  /**
   * Téléphone et tablette : l'en-tête défile avec la page et emporterait le bouton. Il reste en haut, comme sur
   * ordinateur, tant que le plein écran dure (sa première ligne s'efface si le bouton est en dessous), et un champ
   * atteint au clavier ne passe pas derrière.
   */
  function pin() {
    if (!header) return;
    const shown = owner.shown, skip = shown ? Math.max(0, Math.round(button.getBoundingClientRect().top - header.getBoundingClientRect().top) - 8) : 0;
    for (const [name, value] of [['position', 'sticky'], ['top', -skip + 'px'], ['z-index', '400']]) shown ? header.style.setProperty(name, value, 'important') : header.style.removeProperty(name);
    root.style.scrollPaddingTop = shown && header.offsetHeight ? header.offsetHeight - skip + 'px' : '';
  }
  function paint() {
    const shown = owner.shown, held = doc.activeElement === button;
    button.hidden = !shown; button.style.display = shown ? 'grid' : 'none';
    pin();
    if (held && !shown) refocus();
  }

  if (header) new source.ResizeObserver(pin).observe(header); // rotation, changement d'écran
  button.addEventListener('click', owner.exit);
  doc.addEventListener('fullscreenchange', () => { owner.changed(); paint(); });
  source.addEventListener('restomanager:notification-context', owner.check);
  source.addEventListener('pagehide', owner.exit);

  return Object.freeze({
    enter: owner.enter, exit: owner.exit,
    get managed() { return owner.managed; }, get active() { return owner.active; }, get retained() { return owner.retained; },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  });
}

/** Une seule instance par page, quel que soit le module qui la demande en premier. */
export function fullscreenOwner(source) {
  if (!source.RestoFullscreen) Object.defineProperty(source, 'RestoFullscreen', { value: connect(source) });
  return source.RestoFullscreen;
}
