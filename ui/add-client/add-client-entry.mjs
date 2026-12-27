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

if (typeof window === 'object' && addClientEnabled(window, { approved: approvedByPage(document) })) {
  import('./add-client-connect.mjs?v=rmac3')
    // TableStore est une constante lexicale de la page, absente de window.
    .then(m => m.connectAddClient(window, { plan: () => TableStore.get() }))
    .then(controller => { window.RestoAddClient = controller; })
    .catch(error => window.RestoErrors?.diagnostic('add-client-entry', error)); // l'ancien formulaire n'a pas été touché
}
