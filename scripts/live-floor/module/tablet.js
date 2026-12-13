/* ================= Service sur tablette (RM-LIVEFLOOR-UX-TABLET) =================
   Plan prioritaire : panneau Arrivées rétractable en surimpression, plein écran du plan
   avec sortie visible, cadrage manuel conservé quand seule la taille du plan change.
   Les variables partagées avec le prototype sont en `var` : elles peuvent être lues
   par fitTo/zoomAt avant l'exécution de ce bloc. */
var viewManual = false, viewSize = null, drawerOpen = false, planFull = false, toolsOpen = false;
const lfEl = $('#lf'), drawerBtn = $('#drawerBtn'), fullBtn = $('#zfull'), fullExit = $('#fullExit');
const toolsBtn = $('#toolsBtn'), landscape = matchMedia('(orientation:landscape) and (min-height:600px)');
const compactQueries = [
  matchMedia('(any-pointer:coarse) and (min-width:600px) and (max-width:1366px)'),
  matchMedia('(any-pointer:coarse) and (orientation:landscape) and (min-height:600px) and (min-width:1367px) and (max-width:1440px)')
];
const compactLayout = () => compactQueries.some(query => query.matches);
const cinemaLayout = () => planFull && landscape.matches && compactLayout();
const overlayDrawer = () => mode === 'serve' && (compactLayout() || planFull);
const labPx = () => compactLayout() && mode === 'serve' ? 15 : 12;
function layoutUI() {
  if (planFull && (mode !== 'serve' || !compactLayout())) return setFull(false);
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
  if (!cinema) toolsOpen = false;
  lfEl.toggleAttribute('data-tools', cinema && toolsOpen);
  toolsBtn.hidden = !cinema;
  toolsBtn.setAttribute('aria-expanded', String(cinema && toolsOpen));
  fullBtn.hidden = !compactLayout() || mode !== 'serve' || cinema;
  fullBtn.setAttribute('aria-pressed', String(planFull));
  fullBtn.setAttribute('aria-label', planFull ? 'Quitter le plein écran du plan' : 'Plan en plein écran');
  fullExit.hidden = !planFull;
  const ovr = $('#ovr');
  $('#ov').style.right = drawerBtn.hidden && fullExit.hidden ? '' : (ovr.offsetWidth + 20) + 'px';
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
function setFull(on) {
  on = Boolean(on);
  if (on === planFull) return layoutUI();
  if (on && (mode !== 'serve' || !compactLayout())) return;
  planFull = on;
  toolsOpen = false;
  lfEl.toggleAttribute('data-full', on);
  if (on && document.fullscreenEnabled && !document.fullscreenElement && host.requestFullscreen)
    host.requestFullscreen({navigationUI:'hide'}).catch(() => {});
  if (!on && document.fullscreenElement === host) document.exitFullscreen().catch(() => {});
  if (!on && !compactLayout()) drawerOpen = false;
  layoutUI();
  requestAnimationFrame(() => { if (!host.hidden) (on ? fullExit : fullBtn).focus({preventScroll:true}); });
}
function resetTabletUI() {
  if (document.fullscreenElement === host) document.exitFullscreen().catch(() => {});
  planFull = drawerOpen = toolsOpen = false; viewManual = false; viewSize = null;
  for (const attr of ['data-full','data-cinema','data-tools']) lfEl.removeAttribute(attr);
}
/* Une rotation, l'ouverture d'un bandeau ou le plein écran changent la taille du plan :
   sans geste manuel on recadre ; après un zoom ou un glissement on garde l'échelle et le centre. */
function wrapResized() {
  if (host.hidden || !S) return;
  const W = svg.clientWidth, H = svg.clientHeight;
  if (!W || !H) return;
  if (!compactLayout() || mode !== 'serve' || !viewManual || !viewSize) { viewSize = [W, H]; return fit(false); }
  const k = vb.w / viewSize[0], cx = vb.x + vb.w / 2, cy = vb.y + vb.h / 2;
  vb = {w:W * k, h:H * k, x:cx - W * k / 2, y:cy - H * k / 2};
  viewSize = [W, H]; render();
}
drawerBtn.onclick = () => setDrawer(!drawerOpen);
fullBtn.onclick = () => setFull(!planFull);
fullExit.onclick = () => setFull(false);
function setTools(on) {
  if (!cinemaLayout()) return;
  if (on && drawerOpen) setDrawer(false, false);
  toolsOpen = on;
  layoutUI();
  if (!on) toolsBtn.focus({preventScroll:true});
}
toolsBtn.onclick = () => setTools(!toolsOpen);
landscape.addEventListener('change', () => {
  if (!host.hidden && planFull) {
    const focusWasInTools = root.activeElement === toolsBtn || $('#ov').contains(root.activeElement)
      || $('.sfoot').contains(root.activeElement);
    layoutUI();
    if (!landscape.matches && focusWasInTools) fullExit.focus({preventScroll:true});
  }
});
for (const query of compactQueries) query.addEventListener('change', () => { if (!host.hidden && S) { layoutUI(); popRender(); } });
document.addEventListener('fullscreenchange', () => { if (planFull && document.fullscreenElement !== host) setFull(false); });
root.addEventListener('click', e => {
  if (e.target.closest('[data-drawer-close]')) return setDrawer(false);
  // Une arrivée choisie depuis le panneau : on dégage le plan pour montrer les propositions.
  if (drawerOpen && place && overlayDrawer() && e.target.closest('#side [data-g]')) {
    setDrawer(false, false);
    requestAnimationFrame(() => ($('#arrival:not([hidden]) button') || drawerBtn).focus({preventScroll:true}));
  }
});
root.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || host.hidden || !$('#menu').hidden) return;
  if (drawerOpen && overlayDrawer()) { e.preventDefault(); e.stopImmediatePropagation(); return setDrawer(false); }
  if (toolsOpen && cinemaLayout()) { e.preventDefault(); e.stopImmediatePropagation(); return setTools(false); }
  if (planFull && !place && !moveRes && $('#pop').hidden) { e.preventDefault(); e.stopImmediatePropagation(); setFull(false); }
}, true);
