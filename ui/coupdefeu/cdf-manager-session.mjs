// LF-CDF-01 B3bR1 — Garde de SESSION d'authentification du Poste Responsable (local, lecture seule).
// L'hôte (v3-connected-auth.js, verrouillé) ne renouvelle RestoNotificationContext que si l'utilisateur
// change ou se déconnecte : une NOUVELLE session du MÊME utilisateur (nouveau `session_id`) passe
// inaperçue. Cette garde lit la session du client Supabase DÉJÀ créé par l'hôte (même URL de module,
// donc même instance : aucun nouveau client, aucune écriture, aucun stockage) et :
//  - au montage : exige une session lisible, du même utilisateur que le contexte, avec un `session_id`
//    (revendication du jeton d'accès) — sinon rien n'est monté (fail closed) ;
//  - ensuite : toute déconnexion, session absente, autre utilisateur ou autre `session_id` ⇒ `onLost()`
//    (le Poste se ferme ; un nouveau geste remonte avec la nouvelle session). Un rafraîchissement de jeton
//    (même session_id) ne change rien.
// La correction de fond (renouveler le contexte hôte sur changement de session_id) est proposée à part,
// NON APPLIQUÉE (fichier partagé verrouillé).

/** Client d'authentification de l'hôte : même URL de module que v3-connected-auth.js ⇒ même instance, aucun nouveau client. */
export async function hostAuth() {
  const {supabase} = await import('../../supabase-service-bridge.js?v=20261117-rm012-rm05c1-mentions2-lf405-claim1');
  return supabase?.auth ?? null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** Revendications du jeton d'accès (JWT), SANS vérification de signature (impossible et non revendiquée côté client). */
export function claimsOf(session) {
  const token = session?.access_token;
  if (typeof token !== 'string') return null;
  const part = token.split('.')[1];
  if (!part) return null;
  try {
    const json = JSON.parse(globalThis.atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=')));
    return json && typeof json === 'object' ? json : null;
  } catch { return null; }
}
/** `session_id` d'une session COHÉRENTE : UUID, `sub` = utilisateur de la session, `exp` futur ; sinon null. */
export function sessionIdOf(session, now = Date.now()) {
  const c = claimsOf(session);
  if (!c || typeof c.session_id !== 'string' || !UUID.test(c.session_id)) return null;
  if (typeof c.sub !== 'string' || c.sub !== session?.user?.id) return null;
  if (typeof c.exp !== 'number' || !Number.isFinite(c.exp) || !(c.exp * 1000 > now)) return null;   // aucune coercition
  return c.session_id;
}

/**
 * @param auth     client d'authentification Supabase de l'hôte (`supabase.auth`)
 * @param userId   utilisateur du contexte courant
 * @param onLost   appelé une fois si la session change
 * @returns Promise<{key(), valid(), destroy()}|null>
 */
/** B3bR3 : `getSession()` → `{data, error}` ; erreur, forme inattendue ou exception ⇒ null (refus). */
export async function readSession(auth) {
  if (!auth || typeof auth.getSession !== 'function') return null;
  let r;
  try { r = await auth.getSession(); } catch { return null; }
  // Enveloppe EXPLICITE : error strictement null, data objet (non tableau) ; sinon refus.
  if (!r || typeof r !== 'object' || r.error !== null || !r.data || typeof r.data !== 'object' || Array.isArray(r.data)) return null;
  return r.data.session ?? null;
}
export async function readSessionId(auth) { return sessionIdOf(await readSession(auth)); }
export async function createSessionGuard({auth, userId, onLost = () => {}} = {}) {
  if (!auth || typeof auth.getSession !== 'function' || typeof auth.onAuthStateChange !== 'function' || !userId) return null;
  const session = await readSession(auth), sid = sessionIdOf(session);
  if (!sid || session?.user?.id !== userId) return null;
  let lost = false, sub = null, exp = claimsOf(session).exp * 1000;
  const lose = () => { if (lost) return; lost = true; try { sub?.unsubscribe?.(); } catch { /* isolé */ } onLost(); };
  try {
    const r = auth.onAuthStateChange((event, next) => {
      if (event === 'SIGNED_OUT' || !next || next.user?.id !== userId || sessionIdOf(next) !== sid) { lose(); return; }
      exp = claimsOf(next).exp * 1000;                                        // jeton rafraîchi, même session
    });
    sub = r?.data?.subscription ?? null;
  } catch { try { sub?.unsubscribe?.(); } catch { /* isolé */ } return null; }
  // Souscription réelle exigée (sinon aucun changement de session ne serait jamais vu).
  if (!sub || typeof sub.unsubscribe !== 'function') return null;
  // Événement SYNCHRONE pendant l'abonnement (avant que `sub` soit connu) : désabonnement ici, aucune garde.
  if (lost) { try { sub.unsubscribe(); } catch { /* isolé */ } return null; }
  // Jeton expiré sans rafraîchissement notifié : plus aucune session prouvable.
  const live = () => !lost && exp > Date.now();
  return Object.freeze({
    key: () => live() ? sid : null,
    valid: live,
    destroy() { lost = true; try { sub?.unsubscribe?.(); } catch { /* isolé */ } }
  });
}
