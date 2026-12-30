// RM-TABLES-UX — point d'entrée chargé par v3-connected.html (compte Responsable).
//
// Drapeau : <meta name="restomanager-tables-v2" content="off">. Tant qu'il ne vaut pas « on » sur le
// canal DEV, ce fichier ne charge rien d'autre et ne pose aucun écouteur : l'ancien écran reste seul en
// place. Aucune activation par l'URL ni par le stockage ; `?tables=historique` rend l'ancien écran.
export const RM_TABLES_V2_DEFAULT = false;
const LEGACY = 'historique';

/** Actif seulement sur décision explicite : drapeau de la page, ou `approved` en test. */
export function tablesV2Enabled(source, { approved = false } = {}) {
  if (RM_TABLES_V2_DEFAULT !== true && approved !== true) return false;
  try { if (new URL(source.location?.href ?? '').searchParams.get('tables') === LEGACY) return false; } catch { /* sans URL : drapeau seul */ }
  return true;
}
const meta = (doc, name) => doc?.querySelector?.(`meta[name="${name}"]`)?.content;
export const approvedByPage = doc => meta(doc, 'restomanager-channel') === 'dev' && meta(doc, 'restomanager-tables-v2') === 'on';

export function loadTablesStyles(doc) {
  const href = new URL('./tables-v2.css?v=rmtv1', import.meta.url).href;
  return new Promise((resolve, reject) => {
    const link = Object.assign(doc.createElement('link'), { rel: 'stylesheet', href, onload: resolve, onerror: () => { link.remove(); reject(new Error('tables-v2.css')); } });
    doc.head.append(link);
  });
}

const managerConnection = Symbol.for('livefloor.tables-v2.manager-connection');
if (typeof window === 'object' && tablesV2Enabled(window, { approved: approvedByPage(document) }) && !window[managerConnection]) {
  window[managerConnection] = import('./tables-connect.mjs?v=rmtv1-lfreturn2')
    // TableStore est une constante lexicale de la page, absente de window.
    .then(m => m.connectManagerTables(window, { plan: () => TableStore.get() }))
    .then(controller => { window.RestoTablesV2 = controller; })
    .catch(error => window.RestoErrors?.diagnostic('tables-v2-entry', error)); // l'ancien écran n'a pas été touché
}
