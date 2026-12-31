const refreshEvents = ['restomanager:room-state-projection','restomanager:supabase-snapshot','restomanager:connection-state','restomanager:placement-ready','restomanager:express-ready','restomanager:employee-snapshot','restomanager:livefloor-mentions-ready','online','offline'];
let pollT = null, observer = null, previousFocus = null, previousOverflow = '';
const inert = new Map();
const clock = () => {
  SV = bridge.frame(REAL, SIM_DATE, SIM_NOW);
  NOW = SV.now; T_MIN = Math.min(SV.min, NOW); T_MAX = Math.max(SV.max, NOW + 30);
  const scrub = $('#scrub');
  scrub.min = T_MIN; scrub.max = T_MAX;
};
function sourceStatus() {
  if (!REAL) return 'Simulation · données fictives';
  if (!snapshot) return 'Service réel · chargement';
  if (stalePublication) return 'Service réel · plan publié à adapter au catalogue';
  if (!snapshot.fresh) return 'Service réel · données à actualiser';
  if (bridge.serviceActions()) return 'Service réel · synchronisé';
  return 'Service réel · lecture seule';
}
function srcUI() {
  const b = $('#srcBtn'), label = sourceStatus(), mobile = $('#mobileSourceState');
  b.dataset.real = REAL;
  b.innerHTML = I(REAL ? IC.check : IC.layers) + '<span>' + esc(label) + '</span>';
  b.title = 'Source affichée : ' + label;
  host.setAttribute('aria-busy', String(REAL && !snapshot));
  mobile.hidden = REAL && Boolean(snapshot?.fresh) && !stalePublication;
  mobile.toggleAttribute('data-sim', !REAL);
  if (mobile.textContent !== label) mobile.textContent = label;
  $('#demo').hidden = REAL;
  $('#navEdit').hidden = !canEdit();
  bellUI();
}
/* La cloche agit sur les vraies notifications : elle n'existe pas dans la simulation. */
const bellAllowed = () => Boolean(REAL && bridge.notifications && bridge.restaurant());
function openBell() { if (bellAllowed()) bridge.notifications(); }
function bellUI() {
  const unread = bellAllowed() && bridge.unread?.() || '', count = $('#bellN');
  count.hidden = !unread; count.textContent = unread;
  $('#bellBtn').setAttribute('aria-label', unread ? `Notifications, ${unread} non lues` : 'Notifications');
}
function after() {
  if (!S) return;
  captureDraft();
  if (!S.rooms.some(r => r.id === roomF)) roomF = 'all';
  roomsRender(); kpis(); render(); sideRender(); banner(); srcUI(); layoutUI();
}
function resetInteractions() {
  resetServiceDialog();
  closeRankEditor();
  rankRequest=null;
  catalogFields=renameRoomFields=null;
  stopPlay();
  clearInterval(demoT); demoT = null; $('#demo').setAttribute('aria-pressed', 'false'); $('#feed').hidden = true;
  place = moveRes = sel = selE = hoverId = dragG = tld = gd = act = null;
  stateF = null;
  pts.clear();
  hist.length = fut.length = 0;
  q.value = ''; sOut = []; searchHits.clear(); sres.replaceChildren(); sres.hidden = true;
  toggleMenu(false);
}
function setSource(real) {
  if (host.hidden || !bridge.scope() || (!real && !bridge.restaurant())) return false;
  if (persistenceScope!==bridge.scope()) stopPersistence();
  else suspendPersistence();
  REAL = real;
  resetInteractions();
  E = S = null;
  clearSurfaces();
  snapshot = real ? bridge.read() : null;
  clock(); T0 = NOW;
  LAYOUTP = loadLayout(); assemble(); roleUI(); setMode('serve'); setT(NOW);
  if (real && bridge.restaurant()) { startPersistence(); refreshRanks(); }
  return true;
}
/* Dernière vue réelle, gardée en mémoire pour ce compte : Gestion, Tables ou Coup de feu y ramènent.
   Rien n'est écrit sur l'appareil ; la simulation n'est jamais rouverte d'elle-même. */
let lastView = null;
function keepView() {
  if (!S || !REAL || !bridge.scope() || !snapshot) return;
  const cinema = planFull;
  lastView = {scope:bridge.scope(), service:SV.key, day:SV.day, role:S.role, room:roomF, view, state:stateF, layers:{...LAY}, full:cinema, native:Boolean(screenOwner?.active),
    sel:live() ? sel : null, manual:viewManual, scale:currentZoom(), center:[vb.x + vb.w / 2, vb.y + vb.h / 2]};
}
function restoreView() {
  const kept = lastView; lastView = null;
  if (!kept || kept.scope !== bridge.scope() || !S || !snapshot) return false;
  if (S.waiters.some(w => w.id === kept.role)) { S.role = kept.role; roleUI(); focusW = W_(S.role) ? S.role : null; }
  if (kept.room === 'all' || S.rooms.some(r => r.id === kept.room)) roomF = kept.room;
  stateF = kept.state; LAY = kept.layers;
  $('#lRangs').setAttribute('aria-pressed', LAY.rangs); $('#lAlert').setAttribute('aria-pressed', LAY.alert);
  if (kept.day === SV.day && kept.service === SV.key && TABLES(S).some(t => t.id === kept.sel)) sel = kept.sel;
  if (screenOwner?.active || screenOwner?.retained || kept.full && !kept.native) setFull(true, !screenOwner); // natif : l'état réel décide ; poste salarié inchangé
  setView(kept.view);
  after(); popRender();
  requestAnimationFrame(() => {
    if (host.hidden || !S) return;
    fit(false);
    if (!kept.manual || !svg.clientWidth) return;
    const w = svg.clientWidth / kept.scale, h = svg.clientHeight / kept.scale;
    vb = {x:kept.center[0] - w / 2, y:kept.center[1] - h / 2, w, h};
    viewManual = true; viewSize = [svg.clientWidth, svg.clientHeight];
    render(); popRender();
  });
  return true;
}

function refresh(event) {
  if (host.hidden || !REAL || !bridge.scope()) return;
  const previous = snapshot;
  snapshot = bridge.read();
  const catalogChanged = JSON.stringify([previous?.rooms, previous?.tables, previous?.links]) !==
    JSON.stringify([snapshot?.rooms, snapshot?.tables, snapshot?.links]);
  const revisionChanged = snapshot?.rights?.can?.walkinExterior !== previous?.rights?.can?.walkinExterior ||
    snapshot?.revision !== previous?.revision || snapshot?.fresh !== previous?.fresh ||
    snapshot?.scope !== previous?.scope || event?.type==='restomanager:supabase-snapshot';
  const roomChanged = snapshot?.roomRevision !== previous?.roomRevision;
  const oldFrame = SV;
  const direct = live();
  clock();
  if (rankEditor && !rankEditorCurrent(rankEditor)) closeRankEditor();
  if (SV.day !== oldFrame.day || SV.key !== oldFrame.key || revisionChanged) refreshRanks();
  if (direct || SV.origin !== oldFrame.origin) T0 = NOW;
  else T0 = Math.min(T_MAX, Math.max(T_MIN, T0));
  if (revisionChanged) {
    place = sel = hoverId = null;
  }
  let carry=null;
  if (catalogChanged) {
    if (mode==='edit' && E && !act && !staleCatalog && snapshot && previous?.scope===snapshot.scope) {
      try { carry=toEditorLayout(editorDocument(),{addedRooms:true}); } catch { /* An incompatible draft stays in recovery. */ }
    }
    captureDraft();
    if (!carry) E=null;
    hist.length = fut.length = 0;
    if (geometryKey(previous) !== geometryKey(snapshot)) LAYOUTP = loadLayout();
    else for (const room of LAYOUTP.rooms) room.name = snapshot.rooms.find(item => item.id === room.id)?.name ?? room.name;
  }
  if (bridge.employee && JSON.stringify(previous?.plan) !== JSON.stringify(snapshot?.plan)) LAYOUTP = loadLayout();
  assemble();
  if (carry) E={...E,rooms:carry.rooms,sections:carry.sections,items:buildItems(carry,carry.sections),merges:S.merges};
  if (mode === 'edit' && (!snapshot || SV.day !== oldFrame.day || SV.key !== oldFrame.key || catalogChanged && !carry)) {
    E = null; setMode('serve'); return;
  }
  $('#svcName').textContent = mode === 'edit' ? 'Gestion · plan de salle' :
    SV.key ? `${SV.name} · ${hm(SV.s)} – ${hm(SV.e)}` : SV.name;
  if (NOW !== oldFrame.now || catalogChanged || revisionChanged || roomChanged || ['restomanager:room-state-projection','restomanager:express-ready','restomanager:placement-ready','restomanager:livefloor-mentions-ready'].includes(event?.type)) {
    after(); popRender();
    if (q.value && root.activeElement === q) q.dispatchEvent(new Event('input'));
  }
}
function open() {
  if (!host.hidden || !bridge.scope()) return;
  if (!host.isConnected) document.body.append(host);
  previousFocus = document.activeElement;
  previousOverflow = document.documentElement.style.overflow;
  document.documentElement.style.overflow = 'hidden';
  for (let node = host; node !== document.body; node = node.parentElement) {
    for (const sibling of node.parentElement.children) {
      if (sibling !== node && sibling instanceof HTMLElement) {
        inert.set(sibling, sibling.inert);
        sibling.inert = true;
      }
    }
  }
  host.hidden = false;
  setSource(true); theme();
  for (const event of refreshEvents) window.addEventListener(event, refresh);
  pollT = setInterval(() => { refresh(); syncNetwork(); refreshRanks(); }, 60_000);
  window.addEventListener('online', syncNetwork);
  window.addEventListener('offline', syncNetwork);
  observer = new MutationObserver(() => { theme(); render(); });
  observer.observe(document.documentElement, {attributes:true, attributeFilter:['data-theme']});
  $('[data-nav=floor]').focus({preventScroll:true});
  const restored = restoreView();
  if (screenOwner?.active || screenOwner?.retained) setFull(true); // déjà ouvert : adopté sans demande ; retenu : Quitter visible
  if (!restored) requestAnimationFrame(() => { if (!host.hidden) fit(false); });
}
function showExpress(value) {
  if (host.hidden || (value ? !planFull || mode !== 'serve' : !host.hasAttribute('data-express'))) return false;
  host.toggleAttribute('data-express', value);
  host.inert = value;
  for (const [node, wasInert] of inert) node.inert = value ? wasInert : true;
  if (!value) refresh();
  return true;
}
function close({purge = false} = {}) {
  if (!host.hidden) {
    if (purge) captureDraft(); else suspendPersistence();
    window.removeEventListener('online', syncNetwork);
    window.removeEventListener('offline', syncNetwork);
    if (purge) lastView = null; else keepView();
    resetTabletUI();
    stateF = null;
    host.removeAttribute('data-express');
    host.inert = false;
    host.hidden = true;
    document.documentElement.style.overflow = previousOverflow;
    for (const [node, wasInert] of inert) node.inert = wasInert;
    inert.clear();
    observer?.disconnect(); clearInterval(pollT);
    for (const event of refreshEvents) window.removeEventListener(event, refresh);
    resetInteractions();
    snapshot = S = LAYOUTP = E = null;
    clearSurfaces();
    host.remove();
    if (previousFocus?.getClientRects().length) previousFocus.focus({preventScroll:true});
    previousFocus = null;
  }
  if (purge) { lastView = null; roomF = 'all'; stopPersistence(); clearPrivateState(); }
}
function updateState() {
  const state=persistence?.state;
  return {dirty:Boolean(state?.dirty || (REAL && mode==='edit' && act) || serviceDialog.open), busy:Boolean(state?.busy || mentionEdit?.busy || passageFlow?.state().step==='saving')};
}
function focusMenu() {
  if (host.hidden) return;
  const bell = $('#bellBtn');
  (bell.getClientRects().length ? bell : $('#meBtn')).focus({preventScroll:true});
}
return {open, close, focusMenu, bell:bellUI, setSource, updateState, focusService, showExpress, layout:() => LAYOUTP ? clone(LAYOUTP) : null};
