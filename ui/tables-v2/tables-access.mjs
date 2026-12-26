// RM-TABLES-UX — droits de lecture de l'écran Tables V2.
//
// L'écran n'attribue aucun droit : il lit ceux que le serveur a projetés et refuse tout le reste.
//  - Responsable : compte Restaurant partagé (fb_admin), présentation seule.
//  - Employé : session PIN. L'identité (employeeId, prénom) et le périmètre sont deux choses
//    distinctes : un employé sans rang ni autorisation reste connecté, sans table affichée.
//  - Contrat #412 (`workPolicy: 1`) : périmètre UNIQUE choisi par le serveur. Rangs désactivés →
//    `all` avec `rank: null`, seulement si autorisé. Rangs activés → `mine` avec le rang projeté,
//    qui est le rang de renfort pendant un renfort accordé par le responsable.
//  - Contrat antérieur (sans `workPolicy`) : `mine` avec rang, ou `all` pour l'Accueil.
// Contrat inconnu ou contradictoire : aucun périmètre.
const NONE = Object.freeze({ kind: 'none', scope: null });
const text = value => (typeof value === 'string' ? value.trim() : '');

export function managerAccess(source) {
  const c = source?.RestoNotificationContext;
  if (c?.role !== 'fb_admin' || source.RestoReception || !c.restaurantId || !c.userId) return NONE;
  return Object.freeze({ kind: 'manager', key: JSON.stringify([c.restaurantId, c.userId]), name: 'Service partagé', role: 'Responsable', scope: 'all', rank: null, allergies: true, can: Object.freeze({}) });
}

export function employeeAccess(rights) {
  const employeeId = text(rights?.employeeId);
  if (!employeeId) return NONE;
  const identity = { kind: 'employee', name: text(rights.displayName) || 'Employé', role: text(rights.roleLabel) };
  const rank = rights.rank && typeof rights.rank === 'object' && text(rights.rank.id) ? Object.freeze({ id: rights.rank.id, name: text(rights.rank.name) || rights.rank.id }) : null;
  const scopes = Array.isArray(rights.scopes) ? rights.scopes : [], wanted = rights.defaultScope;
  const policy = rights.workPolicy;
  const coherent = scopes.includes(wanted) && (policy === 1
    ? (wanted === 'all' && rights.rank === null) || (wanted === 'mine' && rank !== null)
    : policy === undefined && (wanted === 'all' || (wanted === 'mine' && rank !== null)));
  const scope = coherent ? wanted : null;
  const can = key => scope !== null && rights.can?.[key] === true;
  return Object.freeze({
    ...identity, key: JSON.stringify([employeeId, policy ?? 'legacy', scope, rank?.id ?? null, can('allergies')]), scope, rank: scope === 'mine' ? rank : null,
    // Un droit absent n'est pas un droit : les allergies demandent l'autorisation explicite.
    allergies: can('allergies'), can: Object.freeze({ accompany: can('accompany'), install: can('install'), release: can('release'), walkIn: can('walkIn') }),
  });
}

export const scopeLabel = access => (access.kind === 'manager' ? 'Tout le service' : access.scope === 'all' ? 'Tout le service' : access.scope === 'mine' ? access.rank.name : 'Périmètre à définir');
