// RM-ADD-CLIENT-UX — point d'entrée chargé par v3-connected.html.
//
// Drapeau : <meta name="restomanager-add-client" content="off">. Tant qu'il ne vaut pas « on » sur le
// canal DEV, ce fichier ne charge rien d'autre et ne pose aucun écouteur : l'ancien formulaire reste
// seul en place. Aucune activation par l'URL ni par le stockage ; `?ajout=historique` rend l'ancien écran.
export const RM_ADD_CLIENT_DEFAULT = false;
const LEGACY = 'historique';

/** Actif seulement sur décision explicite : drapeau de la page, ou `approved` en test. */
export function addClientEnabled(source, { approved = false } = {}) {
  if (RM_ADD_CLIENT_DEFAULT !== true && approved !== true) return false;
  try { if (new URL(source.location?.href ?? '').searchParams.get('ajout') === LEGACY) return false; } catch { /* sans URL : drapeau seul */ }
  return true;
}
const meta = (doc, name) => doc?.querySelector?.(`meta[name="${name}"]`)?.content;
export const approvedByPage = doc => meta(doc, 'restomanager-channel') === 'dev' && meta(doc, 'restomanager-add-client') === 'on';

/**
 * Évalué avant v3-supabase-booking.js : une confirmation laissée sans propriétaire (écrite avant ce lot ou
 * sans la garde) ne doit pas être vérifiée par le compte qui arrive. Elle est mise de côté, jamais envoyée ni
 * effacée ; la personne est invitée à contrôler la liste.
 */
const PENDING_KEY = 'restomanager_pending_booking_v1', ORPHAN_KEY = PENDING_KEY + ':sans-compte';
export function setOrphanAside(source) {
  try {
    const store = source.sessionStorage, raw = store.getItem(PENDING_KEY);
    if (raw) {
      const kept = [store.getItem(ORPHAN_KEY), raw].filter(Boolean).join('\n'); // jamais d'écrasement
      store.setItem(ORPHAN_KEY, kept);
      if (store.getItem(ORPHAN_KEY) === kept) store.removeItem(PENDING_KEY);
    }
    return store.getItem(ORPHAN_KEY) !== null;
  } catch { return false; }
}
export const clearOrphan = source => { try { source.sessionStorage.removeItem(ORPHAN_KEY); } catch { /* revu à la prochaine ouverture */ } };
export const ORPHAN_NOTICE = 'Une confirmation précédente n’a pas pu être vérifiée. Contrôlez la liste des réservations avant d’en ajouter une.';

if (typeof window === 'object' && addClientEnabled(window, { approved: approvedByPage(document) })) {
  const orphan = setOrphanAside(window);
  import('./add-client-connect.mjs?v=rmac3')
    // TableStore est une constante lexicale de la page, absente de window.
    .then(m => m.connectAddClient(window, { plan: () => TableStore.get(), orphan }))
    .then(controller => { window.RestoAddClient = controller; })
    .catch(error => { // l'ancien formulaire n'a pas été touché
      window.RestoErrors?.diagnostic('add-client-entry', error);
      let left = orphan; // ou un reçu que la garde n'a pas pu relire
      try { left ||= Object.keys(window.sessionStorage).some(key => key.startsWith(PENDING_KEY + ':')); } catch { /* stockage refusé */ }
      if (left) void window.RestoDialog?.alert(ORPHAN_NOTICE, { title: 'Réservation à vérifier' });
    });
}
