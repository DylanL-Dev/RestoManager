/* Raccord des composants RM-RELEASE-05B au plan et à la session existants. */
const serviceToolbar = $('#lfServiceToolbar');
const serviceDialog = $('#lfServiceDialog');
const finalExitParent = fullExit.parentNode;
const finalRoomParent = fullRoom.parentNode;
let toolbarSignature, searchExpanded = false;
let passageFlow, mentionEdit, dialogTrigger;
const currentZoom = () => svg.clientWidth / vb.w || 1;

function patchToolbar() {
  if (serviceToolbar.hidden) return;
  for (const control of serviceToolbar.querySelectorAll('[data-lfx-view]')) {
    control.setAttribute('aria-pressed', String(control.dataset.lfxView === (view === 'tl' ? 'planning' : 'plan')));
  }
  serviceToolbar.querySelector('[data-lfx-zoom-value]').textContent = Math.round(currentZoom() * 100) + ' %';
  serviceToolbar.querySelector('[data-lfx-welcome]').disabled = !passageAvailable();
}

function updateServiceToolbar() {
  const active = cinemaLayout();
  serviceToolbar.hidden = !active;
  if (!active) {
    if (fullExit.parentNode !== finalExitParent) finalExitParent.append(fullExit);
    if (fullRoom.parentNode !== finalRoomParent) finalRoomParent.append(fullRoom);
    if (fullSearch.parentNode !== searchParent) searchParent.insertBefore(fullSearch, searchNext);
    fullSearch.hidden = false;
    searchExpanded = false;
    toolbarSignature = null;
    return;
  }
  const layout = toolbarLayout(innerWidth, innerHeight);
  if (toolbarSignature !== layout) {
    const focused = root.activeElement === q;
    serviceToolbar.innerHTML = toolbarHTML({layout, externalSearch:true});
    const center = serviceToolbar.querySelector('.lfx-bar-center');
    center.append(fullSearch);
    serviceToolbar.querySelector('[data-lfx-fullscreen]').replaceWith(fullExit);
    serviceToolbar.querySelector('.lfx-room').replaceChildren(fullRoom);
    center.insertAdjacentHTML('beforeend', `<button type="button" class="lfx-ibtn" data-lfx-search-open aria-label="Ouvrir la recherche" hidden>${lfxIcon('search')}</button>`);
    if (focused && !fullSearch.hidden) q.focus({preventScroll:true});
    toolbarSignature = layout;
  }
  const compact = layout === 'phone-landscape' && !searchExpanded && !toolsOpen && !q.value;
  serviceToolbar.querySelector('[data-lfx-search-open]').hidden = !compact;
  fullSearch.hidden = compact;
  lfEl.style.setProperty('--lf-service-bar', serviceToolbar.offsetHeight + 'px');
  patchToolbar();
}
fullExit.classList.add('lfx-ibtn');
fullExit.setAttribute('aria-label','Quitter le plein écran');
window.addEventListener('resize', () => { if (!host.hidden && S && planFull) updateServiceToolbar(); });

function rankContext() {
  const rank = S?.role;
  if (!rank || rank === 'resp') return {scope:'all', rankTables:null};
  return {scope:'mine', rankTables:new Set(TABLES(S).filter(t => t.wt === rank).map(t => t.name))};
}
function passageAvailable() {
  const context = rankContext();
  return Boolean(REAL && live() && snapshot?.fresh && SV.key && NOW >= SV.s && NOW <= SV.e &&
    bridge.canWelcome?.() && (context.scope !== 'mine' || context.rankTables.size));
}
function mentionsEditable(row) {
  return Boolean(REAL && live() && snapshot?.fresh && row?.inService && row.rid && Number.isSafeInteger(row.guestMentionsRevision) && row.guestMentionsRevision>=0 &&
    bridge.guestMentionsAvailable?.() && rankContext().scope === 'all');
}
function rowMentionAction(row) {
  return mentionsEditable(row) ? `<button type="button" class="lfx-btn" data-lfx-edit="${esc(row.id)}">Informations client</button>` : '';
}
function groupedArrivals() {
  const context = rankContext();
  const rows = S.res.map(row => {
    const table = row.table?.length && tByName(row.table[0]);
    const rank = W_(table?.wt);
    return rank ? {...row, rank} : row;
  });
  return expectedPanelHTML(splitArrivals(rows,{now:NOW,...context}), {
    origin:SV.origin, canWelcome:passageAvailable(), scope:context.scope, floorHost:true, canEdit:mentionsEditable,
    welcomeAction:planFull ? undefined : realPassageAction(),
    welcomeReason:bridge.employee ? 'Le Passage demande une autorisation du poste.' :
      !REAL ? 'Les installations simulées restent disponibles depuis les tables.' :
      'Le Passage demande un service ouvert et synchronisé.'
  });
}

function closeServiceDialog() {
  if (serviceDialog.open) serviceDialog.close();
  serviceDialog.replaceChildren();
  const target = dialogTrigger?.isConnected && dialogTrigger.getClientRects().length ? dialogTrigger :
    (planFull ? serviceToolbar.querySelector('[data-lfx-welcome]:not(:disabled)') || fullExit :
      $('#side [data-lfx-welcome]:not(:disabled)') || fullBtn);
  target?.focus({preventScroll:true});
  dialogTrigger = null;
}
function passageStore() {
  return createMentionsStore({persistence:{available:Boolean(bridge.guestMentionsAvailable?.()), write:bridge.writeGuestMentions}});
}
function renderPassage(state, store, canName) {
  if (state.step === 'closed') {
    closeServiceDialog();
    return;
  }
  if (state.step === 'done') return;
  const active = root.activeElement;
  const open = serviceDialog.open;
  const focus = active?.dataset.lfxGuests !== undefined ? `[data-lfx-guests="${active.dataset.lfxGuests}"]` :
    active?.matches('[data-lfx-guests-input]') ? '[data-lfx-guests-input]' : null;
  serviceDialog.innerHTML = passageSheetHTML(state, {mentionsDisabled:!store.available, mentionsNote:store.reason, nameEnabled:canName()});
  serviceDialog.querySelector('.lfx-sheet').removeAttribute('role');
  serviceDialog.querySelector('.lfx-sheet').removeAttribute('aria-modal');
  bindMentionsFieldset(serviceDialog,{onChange:mentions => passageFlow?.setMentions(mentions)});
  if (!open) serviceDialog.showModal();
  const target = focus ? serviceDialog.querySelector(focus) : serviceDialog.querySelector('h2');
  if (target) { target.tabIndex = focus ? 0 : -1; target.focus({preventScroll:true}); }
}
function openPassage(trigger) {
  if (!passageAvailable() || serviceDialog.open) return;
  const context = bridge.passage?.();
  if (!context) return;
  dialogTrigger = trigger;
  const store = passageStore();
  const canName = () => context.adapter.capabilities().editInstalled === true;
  const getContext = () => JSON.stringify([bridge.scope(), REAL, S?.role, SV.day, SV.key, [...rankContext().rankTables ?? []].sort()]);
  const flow = createPassageFlow({...context, mentionsStore:store, canName, scopeKey:getContext,
    rights:{get canWelcome(){ return Boolean(bridge.canWelcome?.()); },get scope(){ return rankContext().scope; },get rankTables(){ return rankContext().rankTables; }},
    view:{
      get:() => ({room:roomF, viewport:{...vb}, manual:viewManual, size:viewSize, fullscreen:planFull}),
      set(saved) {
        if (S?.rooms.some(r => r.id === saved.room) || saved.room === 'all') roomF = saved.room;
        vb = {...saved.viewport}; viewManual = saved.manual; viewSize = saved.size;
        roomsRender(); render(); layoutUI();
      }
    },
    onState:state => { if (passageFlow === flow) renderPassage(state,store,canName); }
  });
  passageFlow = flow;
  passageFlow.open();
}
function openGuestMentions(id, trigger) {
  const row = S.res.find(r => r.id === id);
  if (!mentionsEditable(row) || serviceDialog.open) return;
  mentionEdit = {row, scope:bridge.scope(), revision:snapshot.revision, store:passageStore(), busy:false};
  dialogTrigger = trigger;
  serviceDialog.innerHTML = `<section class="lfx-sheet"><div class="lfx-sheet-head"><h2 id="lfx-pass-h">${esc(row.name)}</h2></div>
    ${badgesHTML(row.mentions,{allergy:row.allergy})}
    ${mentionsFieldsetHTML(row.mentions,{idPrefix:'lfx-edit'})}
    <p class="lfx-status" role="status" data-lfx-feedback></p><div class="lfx-sheet-acts">
    <button type="button" class="lfx-btn" data-lfx-edit-close>Fermer</button>
    <button type="button" class="lfx-btn lfx-btn--primary" data-lfx-edit-save>Enregistrer</button></div></section>`;
  bindMentionsFieldset(serviceDialog);
  serviceDialog.showModal();
}
async function saveGuestMentions(button) {
  const edit = mentionEdit;
  if (!edit || edit.busy || bridge.scope() !== edit.scope) return;
  edit.busy = true;
  button.disabled = true;
  const after = readMentionsFieldset(serviceDialog);
  try {
    await edit.store.write({reservationId:edit.row.rid, revision:edit.revision, mentionsRevision:edit.row.guestMentionsRevision, before:edit.row.mentions, after});
    if (mentionEdit !== edit) return;
    mentionEdit = null;
    closeServiceDialog();
    toast('Informations client enregistrées.');
  } catch (error) {
    if (mentionEdit !== edit) return;
    serviceDialog.querySelector('[data-lfx-feedback]').textContent = ['40001','PT409','RM001'].includes(error?.code)
      ? 'La fiche a changé. Fermez-la puis rouvrez-la avant de réessayer.'
      : 'Enregistrement non confirmé. Vérifiez la connexion et les droits.';
  } finally { edit.busy = false; if (button.isConnected) button.disabled = false; }
}
function cancelServiceDialog() {
  if (mentionEdit?.busy) return;
  if (mentionEdit) { mentionEdit = null; closeServiceDialog(); }
  else passageFlow?.cancel();
}
function resetServiceDialog() {
  mentionEdit = null;
  if (serviceDialog.open) closeServiceDialog();
  passageFlow = null;
}
serviceDialog.addEventListener('cancel',e => { e.preventDefault(); cancelServiceDialog(); });
serviceDialog.addEventListener('change',e => {
  if (e.target.name === 'lfx-table') passageFlow?.choose(e.target.value);
  if (e.target.matches('[data-lfx-guests-input]')) passageFlow?.setGuests(e.target.value);
});
serviceDialog.addEventListener('input',e => {
  if (e.target.matches('[data-lfx-pass-name]')) passageFlow?.setName(e.target.value);
});
root.addEventListener('click',async e => {
  const button = e.target.closest('button');
  if (!button || button.disabled) return;
  if (button.matches('[data-lfx-edit]')) return openGuestMentions(button.dataset.lfxEdit,button);
  if (button.matches('[data-lfx-edit-save]')) return void saveGuestMentions(button);
  if (button.matches('[data-lfx-edit-close],[data-lfx-pass-cancel]')) return cancelServiceDialog();
  if (button.matches('[data-lfx-welcome]')) return openPassage(button);
  if (button.matches('[data-lfx-guests]')) return passageFlow?.setGuests(button.dataset.lfxGuests);
  if (button.matches('[data-lfx-pass-confirm]')) {
    const flow = passageFlow;
    const result = await flow?.confirm();
    if (flow !== passageFlow || result?.step !== 'done') return;
    closeServiceDialog();
    passageFlow = null;
    toast(result.message + (result.result.verified ? '' : ' Synchronisation en attente.') +
      (result.mentionsPending ? ' Informations client à vérifier dans la fiche.' : ''));
    return;
  }
  if (button.matches('[data-open-row]') && (!button.hasAttribute('data-g') || e.detail === 0)) {
    const row = S?.res.find(r => r.id === button.dataset.openRow);
    if (!row) return;
    if (row.walk && row.table?.length) { setDrawer(false,false); goTo(row.table[0]); }
    else startPlace(row.id);
  }
  if (button.matches('[data-lfx-view]')) setView(button.dataset.lfxView === 'planning' ? 'tl' : 'plan');
  if (button.matches('[data-lfx-zoom]')) (button.dataset.lfxZoom === '1' ? $('#zin') : $('#zout')).click();
  if (button.matches('[data-lfx-search-open]')) { searchExpanded = true; updateServiceToolbar(); q.focus(); }
});
