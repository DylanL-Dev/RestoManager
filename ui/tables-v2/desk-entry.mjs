// LF414 — point d'entrée de l'écran Tables complet (compte Responsable, DEV).
//
// <meta name="restomanager-tables-v2" content="…"> choisit UN écran, sans adresse ni stockage :
//   off   écran historique ; on  Tables V2 en consultation (tables-entry.mjs) ; desk  écran complet (ce fichier).
// `?tables=historique` rend l'écran historique dans tous les cas. Hors de « desk », rien d'autre n'est chargé.
export function deskRequested(source) {
  const meta = name => source.document?.querySelector?.(`meta[name="${name}"]`)?.content;
  if (meta('restomanager-channel') !== 'dev' || meta('restomanager-tables-v2') !== 'desk') return false;
  try { return new URL(source.location.href).searchParams.get('tables') !== 'historique'; } catch { return false; }
}

if (typeof window === 'object' && deskRequested(window)) {
  import('./desk-connect.mjs?v=lf414desk5-lf454fs1')
    // TableStore est une constante lexicale de la page, absente de window.
    .then(m => m.connectDesk(window, { plan: () => TableStore.get() }))
    .then(controller => { window.RestoTablesDesk = controller; })
    .catch(error => window.RestoErrors?.diagnostic('tables-desk-entry', error)); // l'écran historique n'a pas été touché
}
