// RM-TABLES-UX — drapeau, points de montage et repli. NON RACCORDÉ : aucun fichier partagé n'importe
// ce module (voir docs/audits/RM-UI-PILOT_TABLES-V2_20261226.md). Drapeau OFF par défaut : les
// fonctions renvoient null sans rien modifier. La Réception n'est jamais montée.
import { employeeWorkScopeKey } from '../../service-rooms/employee-placement-projection.mjs?v=rm384-placement2-lf366-policy1';
import { employeeAccess, managerAccess } from './tables-access.mjs?v=rmtv1';
import { employeeSnapshot, managerSnapshot } from './tables-sources.mjs?v=rmtv1';
import { mountTablesView } from './tables-view.mjs?v=rmtv1';

export const RM_TABLES_V2_DEFAULT = false;
const LEGACY = 'historique';

/** Actif seulement sur décision explicite de l'intégrateur ; `?tables=historique` rend l'ancien écran. */
export function tablesV2Enabled(source, { approved = false } = {}) {
  if (RM_TABLES_V2_DEFAULT !== true && approved !== true) return false;
  try { if (new URL(source.location?.href ?? '').searchParams.get('tables') === LEGACY) return false; } catch { /* sans URL : drapeau seul */ }
  return true;
}

function mount(source, { container, legacy = [], events, read, stillAllowed, actions, onFallback, tick }) {
  const doc = source.document, hidden = [], host = doc.createElement('div');
  let view = null, stopped = false;
  let timer = null;
  const update = () => { if (stopped) return; if (!stillAllowed()) { restore(); onFallback('session'); } else view?.refresh(); };
  function restore() {
    if (stopped) return; stopped = true;
    if (timer !== null) source.clearInterval(timer);
    for (const name of events) source.removeEventListener(name, update);
    try { view?.destroy(); } finally {
      host.remove();
      for (const [node, value, priority] of hidden) { if (value) node.style.setProperty('display', value, priority); else node.style.removeProperty('display'); }
    }
  }
  try {
    host.dataset.tablesV2 = '';
    container.prepend(host);
    view = mountTablesView(host, { read, actions });
    // L'ancien écran n'est masqué qu'une fois le nouveau rendu.
    for (const node of legacy) { hidden.push([node, node.style.getPropertyValue('display'), node.style.getPropertyPriority('display')]); node.style.setProperty('display', 'none', 'important'); }
    for (const name of events) source.addEventListener(name, update);
    if (tick) timer = source.setInterval(update, tick);
  } catch (error) {
    source.RestoErrors?.diagnostic('tables-v2-mount', error);
    restore(); onFallback('mount');
    return null;
  }
  return Object.freeze({ get view() { return view.view; }, refresh: () => view.refresh(), fallback() { restore(); onFallback('user'); }, destroy: restore });
}

const MANAGER_EVENTS = ['restomanager:supabase-snapshot', 'restomanager:connection-state', 'restomanager:notification-context', 'restomanager:escort-claims', 'restomanager:arrival-basis', 'restomanager:room-state-changed', 'online', 'offline'];

/**
 * Compte Restaurant, présentation seule.
 *  enabled  résultat de tablesV2Enabled() ; container  parent de l'écran ; legacy  nœuds à masquer ;
 *  plan     () => TableStore.get() (constante lexicale, non exposée sur window) ;
 *  actions? à laisser absent tant que les recettes #405 et #412 ne sont pas validées.
 */
export function mountManagerTables(source, { enabled = false, container, legacy = [], plan, actions = null, onFallback = () => {} } = {}) {
  const owner = managerAccess(source);
  if (enabled !== true || !container || owner.kind === 'none') return null;
  return mount(source, {
    container, legacy, actions, onFallback, events: MANAGER_EVENTS, stillAllowed: () => managerAccess(source).key === owner.key,
    read: () => ({ access: managerAccess(source), snapshot: managerSnapshot(source, plan) }),
  });
}

function employeeSession(session) {
  // Une seule lecture : droits et données viennent toujours de la même réponse.
  const current = session(), access = employeeAccess(current?.payload?.rights), scopeKey = employeeWorkScopeKey(current?.payload);
  // La même personne ne prouve pas la même portée. Employé, service, rang ou renfort, chaque droit et
  // session (`generation`, valeur opaque de l'hôte) : tout changement repart d'un écran vide, fiche fermée.
  if (access.kind === 'none' || access.scope === null || scopeKey === null) return { current, access: { ...access, scope: null } };
  return { current, access: { ...access, key: JSON.stringify([scopeKey, current.generation ?? null]) } };
}

/**
 * Poste employé (PIN). `session()` → { payload, fresh, updatedAt, generation? } : réponse serveur courante et preuve
 * de fraîcheur du poste, ou null après verrouillage. `decodeDetails` : decodeBookingDetails() de
 * reservation-details.js.
 * Monté seulement avec la politique 1 (#412) et un périmètre attesté ; sinon null, et l'interface
 * actuelle du poste reste en place, y compris pour un employé sans rang. Autre employé, périmètre
 * retiré ou verrouillage : l'écran est détruit (fiche, écouteurs et minuterie compris). Dès que la
 * fraîcheur n'est plus prouvée, les données client quittent la page. L'hôte doit appeler destroy()
 * AVANT de remplacer la racine qui contient `container`. `events` : événements de l'hôte qui la changent.
 */
export function mountEmployeeTables(source, { enabled = false, container, legacy = [], session, decodeDetails, events = [], firstNameOf, actions = null, onFallback = () => {} } = {}) {
  if (enabled !== true || !container || typeof session !== 'function' || typeof decodeDetails !== 'function' || source.RestoReception) return null;
  const identity = () => employeeSession(session).access, owner = identity();
  if (owner.scope === null) return null;
  return mount(source, {
    container, legacy, actions, onFallback, events: [...events, 'online', 'offline'], tick: 1000,
    stillAllowed: () => { const now = identity(); return now.employeeId === owner.employeeId && now.scope !== null; },
    read: () => { const { current: s, access } = employeeSession(session); return { access, snapshot: employeeSnapshot(s?.payload, access, { decodeDetails, fresh: s?.fresh === true && source.navigator?.onLine !== false, updatedAt: s?.updatedAt, ...(firstNameOf ? { firstNameOf } : {}) }) }; },
  });
}
