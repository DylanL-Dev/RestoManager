// RM-TABLES-UX — raccord à l'écran « Service et tables » du Restaurant (drapeau ON, lecture seule).
//
// Seuls les blocs que cet écran remplace sont masqués ; ils restent dans la page, à jour et prêts à
// revenir. « Agir sur une table » rend l'ancien écran et ses actions jusqu'à la prochaine visite.
// Aucune RPC ni écriture ici : les données sont celles que la page a déjà reçues pour CE compte.
import { managerAccess } from './tables-access.mjs?v=rmtv1';
import { loadTablesStyles } from './tables-entry.mjs?v=rmtv1-lfreturn2';
import { mountManagerTables } from './tables-mount.mjs?v=rmtv1-lfreturn2';

const SCREEN = 'tables', REPLACED = ['#kpis', '#currentOccupancy', '.content'];

export async function connectManagerTables(source, { plan } = {}) {
  const doc = source.document, section = doc.querySelector(`.appScreen[data-screen="${SCREEN}"]`);
  const legacy = REPLACED.map(selector => section?.querySelector(selector));
  if (!legacy.every(Boolean)) throw new Error('tables-v2: ancres absentes');
  await loadTablesStyles(doc); // sans styles, l'ancien écran reste

  let screen = null, slot = null, watch = null, closed = false, reason = 'waiting';
  const refusal = () => {
    const access = managerAccess(source), context = source.RestoNotificationContext;
    if (access.kind === 'none') return 'session';
    if (source.RestoTutorial?.isReading?.()) return 'guide';                // les repères du guide visent l'ancien écran
    if (source.RestoSharedDataLoaded !== true || source.RestoExpressSnapshotRestaurantId !== context.restaurantId) return 'sync';
    if (legacy.some(node => node.querySelector('dialog[open]'))) return 'busy'; // une fiche de l'ancien écran est ouverte
    return '';
  };
  function clear() { if (watch !== null) source.clearInterval(watch); watch = null; slot?.remove(); slot = screen = null; }
  function close() { const current = screen; clear(); current?.destroy(); }
  function open() {
    if (screen || closed || source.RestoScreens?.current() !== SCREEN) return;
    reason = refusal();
    if (reason) return;
    slot = doc.createElement('div'); slot.className = 'rmtv-slot';
    slot.innerHTML = '<p class="rmtv-act"><span>Consultation seule.</span><button type="button" class="rmtv-btn">Agir sur une table</button></p>';
    legacy[0].before(slot);
    const owner = managerAccess(source).key;
    screen = mountManagerTables(source, { enabled: true, container: slot, legacy, plan, onFallback: why => { clear(); closed = why === 'mount' || why === 'user'; reason = why; } });
    if (!screen) { clear(); return; }
    slot.prepend(slot.querySelector('.rmtv-act')); // au-dessus de l'écran
    slot.querySelector('.rmtv-act button').addEventListener('click', () => {
      screen?.fallback();
      const heading = section.querySelector('#roomFilter'); heading?.scrollIntoView({ block: 'center' }); heading?.focus({ preventScroll: true });
    });
    // Guide ouvert ou compte retiré sans événement : l'ancien écran revient de lui-même.
    watch = source.setInterval(() => { const why = managerAccess(source).key !== owner ? 'session' : refusal(); if (['guide', 'session'].includes(why)) { close(); reason = why; } }, 500);
  }
  source.addEventListener('restomanager:screen', event => { close(); closed = false; if (event.detail === SCREEN) source.queueMicrotask(open); });
  for (const name of ['restomanager:supabase-snapshot', 'restomanager:notification-context', 'restomanager:connection-state']) source.addEventListener(name, open);
  // « Voir les tables » fait défiler vers l'ancien bloc, masqué ici.
  doc.addEventListener('click', event => { if (screen && event.target.closest?.('.quickAction[href="#tables"]')) slot.scrollIntoView({ block: 'start', behavior: source.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' }); });
  // A return from Gestion can precede the refreshed snapshot or a context event. Re-evaluate
  // the existing read-only guard even if the notification was missed. Never mount while the
  // snapshot belongs to another account, and never defeat the explicit historical fallback.
  source.setInterval(() => {
    if (source.RestoScreens?.current() === SCREEN && ['guide', 'busy', 'sync', 'session'].includes(reason)) open();
  }, 1000);
  open();
  return Object.freeze({ get mounted() { return screen !== null; }, get reason() { return reason; }, get view() { return screen?.view ?? null; }, fallback: () => screen?.fallback() });
}
