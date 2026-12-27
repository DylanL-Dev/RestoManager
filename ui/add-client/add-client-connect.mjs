// RM-ADD-CLIENT-UX — raccord à l'application Restaurant connectée (drapeau ON uniquement).
//
// L'écran est monté à chaque ouverture d'« Ajouter un client » et retiré à chaque sortie : aucune
// saisie, aucun verdict et aucun droit ne survivent à une visite. S'il n'est pas permis, l'ancien
// formulaire reste simplement en place.
// Même instance du client que v3-supabase-booking.js, donc que booking-draft.js : la version de l'import
// doit rester identique (vérifiée par tests/rm-add-client-raccord.test.cjs).
import { supabase } from '../../supabase-service-bridge.js?v=20261109-twins1-rm05c1-mentions2-lf405-claim1';
import { accountScope, installBookingAccountGuard } from './booking-account-guard.mjs?v=rmac3';
import { mountAddClientScreen, promiseInactive, restaurantAccess } from './add-client-mount.mjs?v=rmac3';

const SCREEN = 'reservationForm';

function loadStyles(doc) {
  const href = new URL('./add-client.css?v=rmac3', import.meta.url).href;
  return new Promise((resolve, reject) => {
    const link = Object.assign(doc.createElement('link'), { rel: 'stylesheet', href, onload: resolve, onerror: () => reject(new Error('add-client.css')) });
    doc.head.append(link);
  });
}

export async function connectAddClient(source, { plan, client = supabase, reload = () => source.location.reload(), roomsEnabled } = {}) {
  const doc = source.document;
  await loadStyles(doc); // sans styles, l'ancien formulaire reste
  let guard = null, screen = null, closed = false, touched = false, reason = 'waiting';

  const refusal = () => {
    if (!guard?.valid) return 'session';
    if (source.RestoTutorial?.isReading?.()) return 'guide';           // les repères du guide visent l'ancien formulaire
    if (!promiseInactive(source)) return 'promise';                    // « Promettre les tables » actif ou non attesté
    if (source.RestoBookingDraft?.recoveryState?.()) return 'recovery'; // reprise et ses boutons : ancien formulaire
    if (restaurantAccess(source) !== 'ready') return 'sync';
    return '';
  };
  function open() {
    if (screen || closed || source.RestoScreens?.current() !== SCREEN) return;
    reason = refusal();
    if (reason) return;
    // Données arrivées après l'ouverture : ne jamais remplacer un formulaire déjà commencé à la main.
    if (touched) { reason = 'started'; return; }
    screen = mountAddClientScreen(source, {
      enabled: true, body: doc.querySelector('#' + SCREEN + ' .actionPanelBody'), plan, rpc: (name, args) => client.rpc(name, args),
      ownerValid: () => guard.valid, suspended: () => (['guide', 'recovery'].includes(refusal()) ? refusal() : ''), ...(roomsEnabled === undefined ? {} : { roomsEnabled }),
      onSaved: () => source.RestoScreens.markBookingSaved?.(),
      onFallback: why => { screen = null; closed = true; reason = why; }, // jusqu'à la prochaine ouverture
    });
  }
  function close() { screen?.destroy(); screen = null; }
  function attach() {
    if (guard || !accountScope(source)) return;
    guard = installBookingAccountGuard(source, client);
    if (guard?.reclaim()) { reload(); return; }
    open();
  }
  source.addEventListener('restomanager:notification-context', attach);
  source.addEventListener('restomanager:screen', event => {
    close(); closed = false; touched = false;
    // L'ancien formulaire vient d'être remis à zéro ; sa référence « non modifié » est prise juste après.
    if (event.detail === SCREEN) source.queueMicrotask(() => open());
  });
  for (const name of ['restomanager:supabase-snapshot', 'restomanager:connection-state']) source.addEventListener(name, () => { attach(); open(); });
  for (const name of ['input', 'change']) doc.getElementById('bookingForm')?.addEventListener(name, event => { if (event.isTrusted) touched = true; }, true);
  attach();
  return Object.freeze({ get mounted() { return screen !== null; }, get reason() { return reason; }, get guard() { return guard; }, fallback: () => screen?.fallback() });
}
