/* ================= Service sur tablette (RM-LIVEFLOOR-UX-TABLET) =================
   Plan prioritaire : panneau Arrivées rétractable en surimpression, plein écran du plan
   avec sortie visible, cadrage manuel conservé quand seule la taille du plan change.
   Les variables partagées avec le prototype sont en `var` : elles peuvent être lues
   par fitTo/zoomAt avant l'exécution de ce bloc. */
var viewManual = false, viewSize = null, drawerOpen = false, planFull = false, toolsOpen = false;
const lfEl = $('#lf'), drawerBtn = $('#drawerBtn'), fullBtn = $('#zfull'), fullExit = $('#fullExit');
const toolsBtn = $('#toolsBtn'), fullSearch = $('.search'), searchParent = fullSearch.parentNode,
  searchNext = fullSearch.nextSibling, fullRoot = document.documentElement;
const fullDisposition = $('#fullDisposition'), fullService = $('#fullService');
const fullRoom = $('#fullRoom'), fullWelcome = $('#fullWelcome');
const tabletFocus = matchMedia('(any-pointer:coarse) and (orientation:landscape) and (min-width:900px) and (max-width:1440px) and (min-height:600px)');
const focusRooms = () => cinemaLayout();
let roomOptions = '';
/* Nom entier de la salle ; seul un état inhabituel (réserve, fermée, à vérifier) est ajouté. */
function roomLabel(r) {
  const state = REAL && mode === 'serve' ? bridge.roomStateLabel?.(snapshot, r.id) : '';
  return state && state !== 'Ouverte' ? `${r.name} · ${state}` : r.name;
}
/* Liste du plein écran : un état inhabituel vient en premier, il reste lisible même si le nom est long. */
const roomOption = r => { const label = roomLabel(r); return label === r.name ? label : `${label.slice(r.name.length + 3)} · ${r.name}`; };
function syncFullRooms() {
  const available = S?.rooms ?? [];
  fullRoom.hidden = !focusRooms() || !available.length;
  if (fullRoom.hidden) return;
  const key = JSON.stringify(available.map(r => [r.id,roomOption(r)]));
  if (key !== roomOptions) {
    fullRoom.replaceChildren(new Option('Toutes les salles','all'),...available.map(r => new Option(roomOption(r),r.id)));
    roomOptions = key;
  }
  fullRoom.value = available.some(r => r.id===roomF) ? roomF : 'all';
  fullRoom.title = fullRoom.selectedOptions[0]?.text ?? '';
}
fullRoom.onchange = () => {
  const value = fullRoom.value;
  if (fullRoom.hidden || value!=='all' && !S?.rooms.some(r => r.id===value)) return;
  setDrawer(false,false);
  roomF=value; sel=null; $('#pop').hidden=true;
  roomsRender(); fit(true); renderTL();
};
const dispositionLayout = matchMedia('(min-width:1024px) and (min-height:600px) and (orientation:landscape), (min-width:901px) and (pointer:fine)');
const phoneLayout = matchMedia('(max-width:599px), (pointer:coarse) and (max-height:599px)');
const phoneMenuQuery = matchMedia('(max-width:599px), (pointer:coarse) and (max-width:1000px) and (max-height:599px)');
let nativeFull = false;
const screenOwner = bridge.fullscreen ?? null; // absent sur le poste salarié, qui garde sa propre commande
const managedScreen = () => Boolean(screenOwner?.managed); // compte Restaurant ; la Réception garde le chemin local
const mayUseFullEditor = () => dispositionLayout.matches && REAL && canEdit() && S?.role === 'resp';
const compactQueries = [
  matchMedia('(any-pointer:coarse) and (min-width:600px) and (max-width:1366px)'),
  matchMedia('(any-pointer:coarse) and (orientation:landscape) and (min-height:600px) and (min-width:1367px) and (max-width:1440px)')
];
const compactLayout = () => compactQueries.some(query => query.matches);
const cinemaLayout = () => planFull && mode === 'serve';
const overlayDrawer = () => mode === 'serve' && (compactLayout() || planFull);
const labPx = () => (compactLayout() || planFull && phoneLayout.matches) && mode === 'serve' ? 15 : 12;
function layoutUI() {
  if (planFull && mode === 'edit' && !mayUseFullEditor()) return setMode('serve');
  lfEl.toggleAttribute('data-phone-menu', phoneMenuQuery.matches);
  const overlay = overlayDrawer(), sideEl = $('#side');
  if (!overlay) drawerOpen = false;
  lfEl.dataset.lay = compactLayout() && mode === 'serve' ? 'compact' : 'wide';
  lfEl.dataset.drawer = overlay ? (drawerOpen ? 'open' : 'closed') : 'fixed';
  sideEl.inert = overlay && !drawerOpen;
  drawerBtn.hidden = !overlay;
  drawerBtn.setAttribute('aria-expanded', String(overlay && drawerOpen));
  const count = mode === 'serve' && S ? arrivals().length : 0;
  $('#drawerN').textContent = count;
  drawerBtn.dataset.count = count;
  drawerBtn.title = drawerOpen ? 'Masquer le panneau' : 'Afficher les arrivées et le panneau de service';
  const cinema = cinemaLayout();
  lfEl.toggleAttribute('data-cinema', cinema);
  syncFullRooms();
  if (!cinema) toolsOpen = false;
  lfEl.toggleAttribute('data-tools', cinema && toolsOpen);
  toolsBtn.hidden = !cinema;
  toolsBtn.setAttribute('aria-expanded', String(cinema && toolsOpen));
  fullBtn.hidden = mode !== 'serve' || planFull;
  fullDisposition.hidden = !cinema || !mayUseFullEditor();
  fullService.hidden = !planFull || mode !== 'edit';
  lfEl.toggleAttribute('data-disposition', !fullService.hidden);
  if (fullService.hidden && $('#fullPublish').open) $('#fullPublish').close('cancel');
  fullWelcome.hidden = !cinema || drawerOpen; // panneau ouvert : la même commande y figure déjà
  fullWelcome.disabled = !passageAvailable();
  fullBtn.setAttribute('aria-pressed', String(planFull));
  fullBtn.setAttribute('aria-label', planFull ? 'Quitter le plein écran du plan' : 'Plan en plein écran');
  fullExit.hidden = !planFull;
  const badge = $('#fullContext');
  badge.hidden = !cinema || REAL && bridge.restaurant();
  const label = !REAL ? 'Simulation' : bridge.employee ? 'Service · '+(bridge.serviceScopeLabel?.()??'Mon rang') : 'Consultation · Réception';
  if (badge.textContent !== label) badge.textContent = label;
  const ovr = $('#ovr');
  $('#ov').style.right = cinema || drawerBtn.hidden && fullExit.hidden ? '' : (ovr.offsetWidth + 20) + 'px';
  $('#bellBtn').hidden = !bellAllowed();
  updateServiceToolbar();
}
function setDrawer(open, focus = true) {
  if (!overlayDrawer()) return;
  drawerOpen = open;
  if (open && cinemaLayout()) toolsOpen = false;
  if (open && side !== 'arr') { side = 'arr'; sideRender(); }
  layoutUI();
  if (!focus) return;
  if (open) requestAnimationFrame(() => ($('#side [role=tab][aria-selected=true]') || $('#side')).focus({preventScroll:true}));
  else drawerBtn.focus({preventScroll:true});
}
/** Une fenêtre modale est ouverte, dans la page ou dans le plan (service, rangs, publication) : le focus y reste. */
const behindModal = () => Boolean(screenOwner) && [...document.querySelectorAll('dialog[open], [aria-modal="true"]'), ...root.querySelectorAll('dialog[open]')].some(node => node.getClientRects().length);
/** requestNative : clic sur le bouton seulement. Rouvrir ou restaurer la vue adopte l'état réel, sans appel natif. */
function setFull(on, requestNative = false) {
  on = Boolean(on);
  if (on === planFull) return layoutUI();
  if (on && mode !== 'serve') return;
  if (!on && mode === 'edit') setMode('serve');
  planFull = on;
  toolsOpen = false;
  lfEl.toggleAttribute('data-full', on);
  if (on && (phoneLayout.matches || tabletFocus.matches) && roomF === 'all' && S?.rooms.length) {
    const withTables = tabletFocus.matches && S.rooms.find(r => TABLES(S).some(t => t.room===r.id));
    roomF = (withTables || S.rooms[0]).id;
    roomsRender();
    fit(false);
  }
  if (on && requestNative && managedScreen()) screenOwner.enter();
  else if (on && requestNative && document.fullscreenEnabled && !document.fullscreenElement && fullRoot.requestFullscreen) {
    // Coup de feu and its existing dialogs must remain inside the native fullscreen tree.
    nativeFull = true;
    fullRoot.requestFullscreen({navigationUI:'hide'}).then(() => {
      if (!planFull && document.fullscreenElement === fullRoot) void document.exitFullscreen().catch(() => {});
    }, () => { nativeFull = false; });
  }
  if (!on) exitNativeFloor();
  if (!on && !compactLayout()) drawerOpen = false;
  sideRender();
  layoutUI();
  requestAnimationFrame(() => { if (!host.hidden && (!screenOwner || planFull === on) && !behindModal()) (on ? fullExit : fullBtn).focus({preventScroll:true}); });
}
function exitNativeFloor() {
  // Une sortie refusée survit au changement de rôle : Quitter la réessaie, sans rien donner d'autre au nouveau compte.
  if (!nativeFull && (managedScreen() || screenOwner?.retained)) return screenOwner.exit();
  const ownsFullscreen = nativeFull;
  nativeFull = false;
  if (ownsFullscreen && document.fullscreenElement === fullRoot) void document.exitFullscreen().catch(() => {});
}
function resetTabletUI() {
  if ($('#fullPublish').open) $('#fullPublish').close('cancel');
  if (nativeFull) exitNativeFloor(); // chemin local ; le plein écran partagé, lui, survit à la sortie du plan
  planFull = drawerOpen = toolsOpen = false; viewManual = false; viewSize = null;
  updateServiceToolbar();
  for (const attr of ['data-full','data-cinema','data-tools','data-disposition']) lfEl.removeAttribute(attr);
}
/* Une rotation, l'ouverture d'un bandeau ou le plein écran changent la taille du plan :
   sans geste manuel on recadre ; après un zoom ou un glissement on garde l'échelle et le centre. */
function wrapResized() {
  if (host.hidden || !S) return;
  const W = svg.clientWidth, H = svg.clientHeight;
  if (!W || !H) return;
  if (!(compactLayout() || planFull) || mode !== 'serve' || !viewManual || !viewSize) { viewSize = [W, H]; return fit(false); }
  const k = vb.w / viewSize[0], cx = vb.x + vb.w / 2, cy = vb.y + vb.h / 2;
  vb = {w:W * k, h:H * k, x:cx - W * k / 2, y:cy - H * k / 2};
  viewSize = [W, H]; render();
}
drawerBtn.onclick = () => setDrawer(!drawerOpen);
fullBtn.onclick = () => setFull(!planFull, true);
fullExit.onclick = () => setFull(false);
fullDisposition.onclick = () => {
  if (!mayUseFullEditor() || !planFull || mode !== 'serve') return;
  setDrawer(false,false);
  setMode('edit');
  fullService.focus({preventScroll:true});
};
fullService.onclick = () => {
  setMode('serve');
  (fullDisposition.hidden ? fullExit : fullDisposition).focus({preventScroll:true});
};
function setTools(on) {
  if (!cinemaLayout()) return;
  if (on && drawerOpen) setDrawer(false, false);
  toolsOpen = on;
  layoutUI();
  if (!on) toolsBtn.focus({preventScroll:true});
}
toolsBtn.onclick = () => setTools(!toolsOpen);
for (const query of [...compactQueries, wideNav, tabletFocus, dispositionLayout, phoneLayout, phoneMenuQuery]) query.addEventListener('change', () => {
  if (!host.hidden && S) { layoutUI(); render(); popRender(); }
});
document.addEventListener('fullscreenchange', () => {
  if (planFull && nativeFull && document.fullscreenElement !== fullRoot) setFull(false);
});
// Échap, bouton global ou changement de compte. Si la sortie échoue, la vue agrandie et son bouton Quitter reviennent.
screenOwner?.subscribe(({closed, retained}) => { if (!host.hidden && S && (closed ? planFull : retained)) setFull(!closed); });
root.addEventListener('click', e => {
  if (e.target.closest('[data-drawer-close]')) return setDrawer(false);

});
/* Liste des salles ouverte : Échap est à elle, le navigateur la referme. */
const roomListOpen = () => { try { return fullRoom.matches(':open'); } catch { return false; } };
root.addEventListener('keydown', e => {
  if (e.key === 'Escape' && roomListOpen()) return e.stopImmediatePropagation();
  if (e.key !== 'Escape' || host.hidden || serviceDialog.open || $('#fullPublish').open || !$('#menu').hidden) return;
  if (e.target === q && (!sres.hidden || q.value)) return;
  if (drawerOpen && overlayDrawer()) { e.preventDefault(); e.stopImmediatePropagation(); return setDrawer(false); }
  if (toolsOpen && cinemaLayout()) { e.preventDefault(); e.stopImmediatePropagation(); return setTools(false); }
  if (planFull && !place && !moveRes && $('#pop').hidden) { e.preventDefault(); e.stopImmediatePropagation(); setFull(false); }
}, true);
