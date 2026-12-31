// LF414 — raccord de l'écran Tables complet à la page Restaurant.
//
// L'écran est posé PAR-DESSUS l'écran historique, qui reste dans la page, à jour, et revient tel quel :
// choix du menu, guide en lecture, fiche historique ouverte, compte retiré, fichier manquant.
// Changer d'écran ne le détruit pas : au retour de Gestion ou de Réservations, la même vue réapparaît
// tout de suite (salle, filtre et position), y compris si la synchronisation est encore en cours.
import { managerAccess } from './tables-access.mjs?v=rmtv1';
import { managerSnapshot } from './tables-sources.mjs?v=rmtv1';
import { createDeskActions } from './desk-actions.mjs?v=lf414desk5';
import { createDeskRanks } from './desk-ranks.mjs?v=lf414desk5';
import { mountDesk } from './desk-view.mjs?v=lf414desk5-lf454fs1';
import { fullscreenOwner } from '../fullscreen/native-fullscreen.mjs?v=lf454fs1';
import { deskIcon } from './desk-icons.mjs?v=lf414desk5';

const SCREEN = 'tables', ON = 'rmdk-on', NAV = 'rmdk-nav';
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
    go: id => void source.RestoScreens.request(id), fullscreen: fullscreenOwner(source),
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

/**
 * LF454 — les mêmes modes (Tables, Live Floor, Coup de feu) dans l'en-tête des autres écrans : Gestion,
 * Réservations, Ajouter, Passages et Coup de feu. L'en-tête historique reste dans la page ; `html.rmdk-nav` l'habille.
 */
function pageModes(source, host) {
  const doc = source.document, root = doc.documentElement, header = doc.querySelector('body > header.top'), brand = header?.querySelector('.brand');
  if (!brand) return { sync() {} };
  const nav = doc.createElement('nav');
  nav.className = 'rmdk-pagemodes'; nav.setAttribute('aria-label', 'Affichage du service'); nav.hidden = true;
  nav.innerHTML = [['tables', 'layout-grid', 'Tables'], ['floor', 'map', 'Live Floor'], ['rush', 'zap', 'Coup de feu']].map(([id, ic, label]) => `<button type="button" data-mode="${id}">${deskIcon(ic)}<span>${label}</span></button>`).join('');
  brand.after(nav);
  const rush = () => root.classList.contains('rmExpressActive');
  const go = {
    tables() { if (rush()) doc.querySelector('#rmExpress [data-action="close"]')?.click(); host.go(SCREEN); },
    floor() { if (rush()) doc.querySelector('#rmExpress [data-action="close"]')?.click(); host.floor(); },
    rush() { if (!rush()) host.rush(); },
  };
  nav.addEventListener('click', event => { const button = event.target.closest('[data-mode]'); if (button && !button.disabled) go[button.dataset.mode](); });
  function sync(on) {
    root.classList.toggle(NAV, on); nav.hidden = !on;
    if (!on) return;
    const now = rush() ? 'rush' : source.RestoScreens.current() === SCREEN ? 'tables' : '';
    for (const button of nav.children) {
      const id = button.dataset.mode;
      if (id === now) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
      button.disabled = id === 'floor' ? !host.canFloor() : id === 'rush' ? !host.canRush() : false;
    }
  }
  return { sync };
}

export async function connectDesk(source, { plan } = {}) {
  const doc = source.document, root = doc.documentElement, section = doc.querySelector(`.appScreen[data-screen="${SCREEN}"]`);
  if (!section || !source.RestoScreens) throw new Error('tables-desk: écran absent');
  await styles(doc, './tables-v2.css?v=rmtv1'); await styles(doc, './desk.css?v=lf414desk5-lf454fs1'); // sans styles, l'écran historique reste

  let desk = null, slot = null, owner = null, actions = null, ranks = null, chosen = false, broken = false;
  const modes = pageModes(source, pageHost(source, () => {}));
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
    // Coup de feu ouvert depuis Live Floor garde sa propre sortie « Retour au plan ».
    modes.sync((!why || why === 'busy') && source.RestoScreens.current() !== 'live-floor');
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
  // Coup de feu s'ouvre et se ferme par une classe sur la page, sans changer d'écran.
  new source.MutationObserver(() => modes.sync(root.classList.contains(NAV))).observe(root, { attributes: true, attributeFilter: ['class'] });
  sync();
  return Object.freeze({ get mounted() { return desk !== null; }, get visible() { return root.classList.contains(ON); }, get reason() { return refusal(); }, get view() { return desk?.view ?? null; }, legacy: () => { chosen = true; sync(); } });
}
