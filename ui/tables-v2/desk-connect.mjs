// LF414 — raccord de l'écran Tables complet à la page Restaurant.
//
// L'écran est posé PAR-DESSUS l'écran historique, qui reste dans la page, à jour, et revient tel quel :
// choix du menu, guide en lecture, fiche historique ouverte, compte retiré, fichier manquant.
// Changer d'écran ne le détruit pas : au retour de Gestion ou de Réservations, la même vue réapparaît
// tout de suite (salle, filtre et position), y compris si la synchronisation est encore en cours.
import { managerAccess } from './tables-access.mjs?v=rmtv1';
import { managerSnapshot } from './tables-sources.mjs?v=rmtv1';
import { createDeskActions } from './desk-actions.mjs?v=lf414desk4';
import { createDeskRanks } from './desk-ranks.mjs?v=lf414desk4';
import { mountDesk } from './desk-view.mjs?v=lf414desk4';

const SCREEN = 'tables', ON = 'rmdk-on';
const REFRESH = ['restomanager:supabase-snapshot', 'restomanager:connection-state', 'restomanager:escort-claims', 'restomanager:arrival-basis', 'restomanager:room-state-changed', 'restomanager:room-state-projection', 'restomanager:placement-ready', 'restomanager:express-ready', 'restomanager:fb-alerts', 'online', 'offline'];

function styles(doc, file) {
  return new Promise((resolve, reject) => {
    const link = Object.assign(doc.createElement('link'), { rel: 'stylesheet', href: new URL(file, import.meta.url).href, onload: resolve, onerror: () => { link.remove(); reject(new Error(file)); } });
    doc.head.append(link);
  });
}

/** Gestes de navigation : ceux de la page, avec leur garde « saisie non enregistrée ». */
function pageHost(source, leave) {
  const doc = source.document, $ = s => doc.querySelector(s), text = s => $(s)?.textContent.trim() ?? '';
  const launch = () => { const b = $('.sidebar .rmExpressLaunch'); return b && !b.hidden ? b : null; }; // celui du menu mobile ouvrirait aussi ce menu
  return {
    go: id => void source.RestoScreens.request(id),
    canFloor: () => source.RestoLiveFloor?.access() === true, floor: () => void source.RestoLiveFloor.open(),
    canRush: () => Boolean(launch()), rush: () => launch()?.click(),
    canHelp: () => typeof source.RestoTutorial?.open === 'function', help: () => source.RestoTutorial.open(),
    notifications: () => {
      const panel = $('#serviceReminderPanel');
      source.RestoNotifications?.open();
      if (panel?.open) panel.addEventListener('close', () => source.requestAnimationFrame(() => {
        const bell = $('.rmdk [data-act="bell"]');
        if (bell?.getClientRects().length && (!doc.activeElement?.getClientRects().length || doc.activeElement === doc.body)) bell.focus({preventScroll:true});
      }), {once: true});
    },
    notificationsOpen: () => $('#serviceReminderPanel')?.open === true,
    canArrivalSettings: () => !!$('.rushSettingsShortcut'),
    arrivalSettings: () => $('.rushSettingsShortcut')?.click(),
    unread: () => { const badge = $('#serviceBell .serviceBellCount'); return badge && !badge.hidden ? badge.textContent.trim() : ''; },
    waiting: () => $('.sidebar > a[href="#reservations"]')?.dataset.rmBadge ?? '',
    venue: () => text('#sidebarVenue'),
    refresh: () => source.RestoRefreshSharedService?.(),
    dark: () => doc.documentElement.dataset.theme === 'dark',
    theme() { const picker = $('#themeMode'); if (!picker) return; picker.value = doc.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; picker.dispatchEvent(new source.Event('change', { bubbles: true })); },
    booking: id => void source.RestoOpenServiceReservation?.(String(id)),
    charge(row, all) { const load = source.RestoRush?.evaluate(row, all); return load && !load.invalid ? load : null; }, slot: (date, time) => source.RestoRush?.windowFor(date, time) ?? null,
    logout: () => $('#sidebarLogout')?.click(), legacy: leave,
  };
}

export async function connectDesk(source, { plan } = {}) {
  const doc = source.document, root = doc.documentElement, section = doc.querySelector(`.appScreen[data-screen="${SCREEN}"]`);
  if (!section || !source.RestoScreens) throw new Error('tables-desk: écran absent');
  await styles(doc, './tables-v2.css?v=rmtv1'); await styles(doc, './desk.css?v=lf414desk4'); // sans styles, l'écran historique reste

  let desk = null, slot = null, owner = null, actions = null, ranks = null, chosen = false, broken = false;
  const onScreen = () => source.RestoScreens.current() === SCREEN;
  function refusal() {
    if (managerAccess(source).kind === 'none') return 'session';
    if (broken) return 'mount';
    if (chosen) return 'user';
    if (source.RestoTutorial?.isReading?.()) return 'guide'; // ses repères visent l'écran historique
    if (!desk && section.querySelector('dialog[open]')) return 'busy';
    return '';
  }
  function destroy() { desk?.destroy(); actions?.close(); ranks?.close(); slot?.remove(); desk = slot = actions = ranks = owner = null; }
  function sync() {
    const why = refusal(), key = managerAccess(source).key;
    if (desk && (why || key !== owner)) destroy(); // autre compte : rien ne survit
    if (!why && !desk && onScreen()) {
      try {
        slot = doc.createElement('div'); slot.className = 'rmdk-slot'; section.prepend(slot); owner = key;
        actions = createDeskActions(source, plan); ranks = createDeskRanks(source, () => desk?.refresh());
        desk = mountDesk(slot, { read: () => ({ access: managerAccess(source), snapshot: managerSnapshot(source, plan) }), actions, ranks, host: pageHost(source, () => { chosen = true; sync(); back.querySelector('button').focus(); }) });
      } catch (error) { source.RestoErrors?.diagnostic('tables-desk-mount', error); broken = true; destroy(); }
    }
    back.hidden = !(chosen && refusal() === 'user');
    const visible = Boolean(desk) && onScreen();
    root.classList.toggle(ON, visible);
    desk?.show(visible);
    return why;
  }
  const back = doc.createElement('p'); back.className = 'rmdk-back'; back.hidden = true;
  back.innerHTML = '<span>Écran précédent</span><button type="button">Revenir au nouvel écran Tables</button>';
  back.querySelector('button').addEventListener('click', () => { chosen = false; sync(); desk?.focus(); });
  section.prepend(back);

  source.addEventListener('restomanager:screen', event => { if (event.detail !== SCREEN) chosen = false; sync(); });
  source.addEventListener('restomanager:learning-reading', sync);
  source.addEventListener('restomanager:notification-context', () => { sync(); desk?.refresh(); });
  for (const name of REFRESH) source.addEventListener(name, () => { sync(); desk?.refresh(); });
  // Compte retiré ou guide ouvert sans événement : l'écran s'efface de lui-même.
  source.setInterval(() => { const why = refusal(); if (Boolean(desk) === Boolean(why) || (desk && managerAccess(source).key !== owner)) sync(); }, 500);
  const bell = doc.querySelector('#serviceBell');
  if (bell) new source.MutationObserver(() => desk?.refresh()).observe(bell, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'aria-expanded', 'aria-label'] });
  sync();
  return Object.freeze({ get mounted() { return desk !== null; }, get visible() { return root.classList.contains(ON); }, get reason() { return refusal(); }, get view() { return desk?.view ?? null; }, legacy: () => { chosen = true; sync(); } });
}
