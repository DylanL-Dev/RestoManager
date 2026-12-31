// RM-ADD-CLIENT-UX — raccord à l'application Restaurant connectée (drapeau ON uniquement).
//
// L'écran est monté à chaque ouverture d'« Ajouter un client » et retiré à chaque sortie : aucune
// saisie, aucun verdict et aucun droit ne survivent à une visite. S'il n'est pas permis, l'ancien
// formulaire reste simplement en place.
// Même instance du client que v3-supabase-booking.js, donc que booking-draft.js : la version de l'import
// doit rester identique (vérifiée par tests/rm-add-client-raccord.test.cjs).
import { supabase } from '../../supabase-service-bridge.js?v=20261109-twins1-rm05c1-mentions2-lf405-claim1';
import { LOST_NOTICE, ORPHAN_NOTICE } from './add-client-entry.mjs?v=rmac6';
import { accountScope, installBookingAccountGuard } from './booking-account-guard.mjs?v=rmac6';
import { mountAddClientScreen, promiseInactive, restaurantAccess } from './add-client-mount.mjs?v=rmac6';

import { createBookingMentionsPort } from './booking-mentions-port.mjs?v=rmac6';
import { RM393_MENTIONS_RACCORD } from '../../service-rooms/placement-scope.mjs?v=rm384-placement2';

const SCREEN = 'reservationForm';

function loadStyles(doc) {
  const href = new URL('./add-client.css?v=rmac6', import.meta.url).href;
  return new Promise((resolve, reject) => {
    const link = Object.assign(doc.createElement('link'), { rel: 'stylesheet', href, onload: resolve, onerror: () => reject(new Error('add-client.css')) });
    doc.head.append(link);
  });
}

export async function connectAddClient(source, { plan, client = supabase, orphan = null, screenEnabled = true, onGuard = () => {}, roomsEnabled } = {}) {
  const doc = source.document;
  let styled = false, guard = null, asking = false, screen = null, closed = false, touched = false, reason = 'waiting';

  const refusal = () => {
    if (!guard?.valid) return 'session';
    if (guard.waiting) return 'receipt';                               // confirmation d'une page précédente à solder
    if (guard.review) return 'review';                                 // la liste doit d'abord être contrôlée
    if (!screenEnabled) return 'legacy';                               // `?ajout=historique` : garde seule
    if (!styled) return 'loading';
    if (source.RestoTutorial?.isReading?.()) return 'guide';           // les repères du guide visent l'ancien formulaire
    if (!promiseInactive(source)) return 'promise';                    // « Promettre les tables » actif ou non attesté
    if (source.RestoBookingDraft?.recoveryState?.()) return 'recovery'; // reprise et ses boutons : ancien formulaire
    if (restaurantAccess(source) !== 'ready') return 'sync';
    return '';
  };
  function open() {
    if (screen || closed || source.RestoScreens?.current() !== SCREEN) return;
    reason = refusal();
    if (reason === 'review') { void reviewList(); return; }
    if (reason === 'receipt') { void settleReceipts(); return; }
    if (reason) return;
    // Données arrivées après l'ouverture : ne jamais remplacer un formulaire déjà commencé à la main.
    if (touched) { reason = 'started'; return; }
    const owner=guard.scope;
    const mentions=RM393_MENTIONS_RACCORD?createBookingMentionsPort({rpc:(name,args)=>guard.mentionsRpc(name,args),ownerValid:()=>guard.valid&&guard.scope===owner}):null;
    screen = mountAddClientScreen(source, {
      enabled: true, body: doc.querySelector('#' + SCREEN + ' .actionPanelBody'), plan, mentions, rpc: (name, args) => client.rpc(name, args),
      ownerValid: () => guard.valid, suspended: () => (['guide', 'recovery'].includes(refusal()) ? refusal() : ''), ...(roomsEnabled === undefined ? {} : { roomsEnabled }),
      onSaved: () => { guard.settleKnown(); source.RestoScreens.markBookingSaved?.(); },
      onFallback: why => { screen = null; closed = true; reason = why; }, // jusqu'à la prochaine ouverture
    });
    const mounted=screen;
    if(mounted&&mentions)void mentions.probe().then(()=>{if(screen===mounted&&guard.valid&&guard.scope===owner)mounted.view.refreshMentions();});
  }
  async function reviewList() {
    if (asking) return;
    asking = true;
    try {
      const kind = guard.review;
      await source.RestoDialog?.alert(kind === 'lost' ? LOST_NOTICE : ORPHAN_NOTICE, { title: 'Réservation à vérifier' });
      if (source.RestoDialog) guard.reviewed(kind);
    } finally { asking = false; }
    open();
  }
  /** Confirmation laissée par une page précédente de CE compte. Tant qu'elle n'est pas soldée, rien d'autre ne part. */
  async function settleReceipts() {
    if (asking || restaurantAccess(source) !== 'ready') return;
    asking = true;
    try {
      const outcome = await guard.resolve();
      if (source.RestoScreens?.current() !== SCREEN || !guard.valid) return;
      const dialog = source.RestoDialog, title = 'Réservation précédente';
      if (outcome === 'committed') {
        const next = await dialog?.confirm('La réservation précédente a déjà été enregistrée. Commencer une nouvelle saisie ?', { title, acceptLabel: 'Commencer' });
        if (!next || !guard.valid) return;
        guard.acknowledge();
      } else if (outcome === 'unknown') {
        await dialog?.alert('La confirmation précédente reste à vérifier. Patientez, puis rouvrez cet écran avant toute nouvelle réservation.', { title });
        return;
      } else if (outcome === 'none') await dialog?.alert('Aucune réservation n’a été enregistrée pour la saisie précédente. Vous pouvez la refaire.', { title });
      open();
    } finally { asking = false; }
  }
  function close() { screen?.destroy(); screen = null; }
  function attach() {
    if (guard || !source.RestoNotificationContext) return;
    if (!accountScope(source)) { // Réception : pas de garde ni de nouvel écran, mais l'avis n'est pas perdu
      if (orphan?.pending(null) && !asking) { asking = true; void Promise.resolve(source.RestoDialog?.alert(ORPHAN_NOTICE, { title: 'Réservation à vérifier' })).then(() => { orphan.acknowledge(null); asking = false; }); }
      return;
    }
    guard = installBookingAccountGuard(source, client, { orphan });
    if (!guard) return;
    source.RestoAddClientGuarded = true; onGuard();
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
  attach(); // la garde d'abord : aucune réservation ne doit partir sans elle
  if (screenEnabled) await loadStyles(doc);
  styled = true; // sans styles, l'ancien formulaire reste
  open();
  return Object.freeze({ get mounted() { return screen !== null; }, get reason() { return reason; }, get guard() { return guard; }, fallback: () => screen?.fallback() });
}
