// LF391 — raccord du nouvel espace Réception à la page connectée. Appelé par ui/reception/connected.mjs (raccord séparé).
//
// <meta name="restomanager-reception-desk" content="on"> sur le canal DEV choisit cette présentation. Absente ou autre
// valeur, `?reception=historique`, fichier manquant ou erreur : mountReceptionSpace() reste en place, avec les mêmes options.
import { createTypedGateway } from './desk-booking.mjs?v=lf391desk3-lfrecmentions1';
import { mountReceptionDesk } from './reception-desk.mjs?v=lf391desk3-lfrecmentions1';

const ON = 'rmrd-on', SCREEN = 'tables';
export function receptionDeskRequested(source) {
  const meta = name => source.document?.querySelector?.(`meta[name="${name}"]`)?.content;
  if (meta('restomanager-channel') !== 'dev' || meta('restomanager-reception-desk') !== 'on') return false;
  try { return new URL(source.location.href).searchParams.get('reception') !== 'historique'; } catch { return false; }
}

/** Gestes de la page : navigation gardée, aide par métier, thème, nouveautés, déconnexion. */
function pageHost(source) {
  const doc = source.document, $ = selector => doc.querySelector(selector);
  return {
    go: id => void source.RestoScreens.request(id), venue: () => $('#sidebarVenue')?.textContent.trim() ?? '',
    canHelp: () => typeof source.RestoTutorial?.open === 'function', help: () => source.RestoTutorial.open(),
    news: () => source.RestoNotifications?.showHistory?.(), dark: () => doc.documentElement.dataset.theme === 'dark',
    theme() { const picker = $('#themeMode'); if (!picker) return; picker.value = doc.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; picker.dispatchEvent(new source.Event('change', { bubbles: true })); },
    logout: () => $('#sidebarLogout')?.click(),
  };
}

/**
 * `options` : celles de mountReceptionSpace(). `contract` : { rpc, parisInstant, duration, encodeNotes }, les mêmes valeurs que
 * createReceptionServerGateway(). Le contrat Extérieur (#445) y est cherché par une lecture ; absent, il ne se passe rien.
 */
export async function openReceptionDesk(source, root, options, contract = null) {
  const doc = source.document;
  await new Promise((resolve, reject) => {
    const link = Object.assign(doc.createElement('link'), { rel: 'stylesheet', href: new URL('./reception-desk.css?v=lf391desk3-lfrecmentions1', import.meta.url).href, onload: resolve, onerror: () => { link.remove(); reject(new Error('reception-desk.css')); } });
    doc.head.append(link);
  });
  let space;
  try { space = mountReceptionDesk(root, { ...options, typed: contract ? createTypedGateway(contract) : null, host: pageHost(source) }); } catch (error) { root.replaceChildren(); throw error; }
  const place = () => { const visible = source.RestoScreens.current() === SCREEN; doc.documentElement.classList.toggle(ON, visible); space.setVisible(visible); };
  // Le guide en lecture montre des repères de la page : l'enveloppe s'efface, l'espace reste.
  source.addEventListener('restomanager:screen', place); place();
  return Object.freeze({ ...space, get pane() { return space.pane; }, destroy() { source.removeEventListener('restomanager:screen', place); doc.documentElement.classList.remove(ON); space.destroy(); } });
}
