// RM-ADD-CLIENT-UX — frontière de compte autour des RPC de maintien et de confirmation.
//
// booking-draft.js envoie ses appels par le client Supabase de la page. Si le compte ou l'établissement
// change pendant un appel, sa suite (confirmer, libérer, vérifier) partirait avec le nouveau jeton. Le
// serveur la refuse déjà (booking_drafts_v3 est lié à l'utilisateur et à l'établissement) ; cette garde
// empêche en plus l'envoi et ignore toute réponse arrivée après le changement.
// Elle ne modifie ni booking-draft.js, ni une règle, ni les autres RPC. Une page appartient au compte
// qui l'a ouverte : la révocation est définitive jusqu'au rechargement, même si ce compte revient.
export const GUARDED = Object.freeze(['booking_draft_v3', 'booking_draft_status_v1']);
export const PENDING_KEY = 'restomanager_pending_booking_v1'; // clé de booking-draft.js

export const accountScope = source => {
  const c = source.RestoNotificationContext;
  return c?.role === 'fb_admin' && !source.RestoReception && c.restaurantId && c.userId ? JSON.stringify([c.restaurantId, c.userId]) : null;
};
const pendingFor = scope => PENDING_KEY + ':' + scope;
const storage = source => { try { return source.sessionStorage ?? null; } catch { return null; } };

export function installBookingAccountGuard(source, client, { onRevoke = () => {} } = {}) {
  const scope = accountScope(source);
  if (!scope || typeof client?.rpc !== 'function' || typeof client.auth?.getSession !== 'function') return null;
  const [restaurantId, userId] = JSON.parse(scope), send = client.rpc;
  let revoked = false, generation = 0;

  /** Une confirmation au résultat inconnu suit son compte : le suivant ne doit ni la lire ni la vérifier. */
  function quarantine() {
    const store = storage(source);
    try { const value = store?.getItem(PENDING_KEY); if (value) { store.setItem(pendingFor(scope), value); store.removeItem(PENDING_KEY); } } catch { /* stockage refusé : rien n'a pu y être écrit */ }
  }
  function revoke() {
    quarantine();
    if (revoked) return;
    revoked = true; generation++;
    onRevoke();
  }
  function check() {
    const seen = source.RestoExpressSnapshotRestaurantId;
    if (accountScope(source) !== scope || (seen != null && seen !== restaurantId)) revoke();
    return !revoked;
  }
  /** Le jeton local peut changer (autre onglet) avant l'événement de la page : on relit la session. */
  async function sameSession() {
    let session = null;
    try { session = (await client.auth.getSession())?.data?.session ?? null; } catch { return false; }
    if (session?.user?.id !== userId) { revoke(); return false; }
    return check();
  }
  const blocked = () => { quarantine(); return { data: null, error: Object.assign(new Error('Le compte connecté a changé. Rechargez la page.'), { code: '42501', details: 'ACCOUNT_CHANGED' }) }; };
  async function guarded(name, args, options) {
    if (!check() || !await sameSession()) return blocked();
    const mine = generation;
    const response = await send.call(client, name, args, options);
    // Réponse tardive : le nouveau compte n'en voit rien, pas même un succès.
    return mine === generation && await sameSession() ? response : blocked();
  }
  const rpc = (name, args, options) => (GUARDED.includes(name) ? guarded(name, args, options) : send.call(client, name, args, options));
  client.rpc = rpc;
  const events = ['restomanager:notification-context', 'restomanager:supabase-snapshot'];
  for (const name of events) source.addEventListener(name, check);

  return Object.freeze({
    scope, check, get valid() { return check(); }, get generation() { return generation; },
    /**
     * Le compte retrouve sa confirmation mise de côté. booking-draft.js ne la lit qu'au chargement :
     * `true` demande donc un rechargement, une seule fois.
     */
    reclaim() {
      const store = storage(source);
      try {
        const value = check() ? store?.getItem(pendingFor(scope)) : null;
        if (!value) return false;
        store.removeItem(pendingFor(scope));
        if (store.getItem(PENDING_KEY)) return false;
        store.setItem(PENDING_KEY, value);
        return true;
      } catch { return false; }
    },
  });
}
