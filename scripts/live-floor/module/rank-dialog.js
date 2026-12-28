const rankDialog = document.createElement('dialog');
rankDialog.id = 'serviceRankDialog';
rankDialog.setAttribute('aria-labelledby','serviceRankTitle');
$('#lf').append(rankDialog);
let rankEditor = null, rankRequest = null;
const activeRankScope = () => REAL && snapshot?.fresh && mode==='serve' && S?.role==='resp' &&
  bridge.restaurant() && floorApi?.readRanks && rankAddress(SV) ? bridge.scope() : null;
const rankEditorCurrent = state => state===rankEditor && activeRankScope() === state.scope &&
  JSON.stringify(rankAddress(SV))===JSON.stringify(state.address);
function closeRankEditor() {
  rankEditor=null;
  if (rankDialog.open) rankDialog.close();
  rankDialog.replaceChildren();
}
rankDialog.addEventListener('cancel', event => { event.preventDefault(); if (rankEditor?.renameIndex != null) finishRankRename(rankEditor); else if (!rankEditor?.saving) closeRankEditor(); });
function rankTables() {
  return TABLES(S).map(t => ({id:t.tableId, label:t.name}));
}
function refreshRanks() {
  if (rankEditor && !rankEditorCurrent(rankEditor)) closeRankEditor();
  if (!REAL || !bridge.restaurant() || !snapshot?.fresh || !floorApi?.readRanks || !rankAddress(SV)) return;
  const scope=bridge.scope(), address=rankAddress(SV), key=rankKey(), api=floorApi;
  if (rankRequest || !scope) return;
  const request = {scope, key};
  rankRequest=request;
  void api.readRanks(...address).then(row => {
    if (rankRequest!==request || !REAL || bridge.scope()!==scope || rankKey()!==key || floorApi!==api) return;
    const updated=editableServiceRanks(row,LAYOUTP?.sections,snapshot?.tables ?? []);
    const previous=serviceRanks.get(key);
    if (row) serviceRanks.set(key,updated); else serviceRanks.delete(key);
    if (S && (Boolean(row)!==Boolean(previous) || row && JSON.stringify(previous)!==JSON.stringify(updated))) {
      assemble(); roleUI(); after();
    }
  }).catch(() => { /* Keep last confirmed ranks; the editor reports read failures. */ })
    .finally(() => { if (rankRequest===request) rankRequest=null; });
}
function rankMarkup(state) {
  const {sections,models,busy,note} = state;
  if (state.renameIndex != null) return `<h2 id="serviceRankTitle">Renommer le rang</h2>
  <form id="shiftRankRename">
    <div class="rank-line"><label>Nouveau prénom <input name="name" maxlength="20" required value="${esc(sections[state.renameIndex].name)}"></label>
    <button class="btn main" type="submit">Appliquer le prénom</button>
    <button class="btn" type="button" data-shift-rank="cancel-rename">Annuler</button></div>
    <p role="status"></p>
  </form>`;
  return `<h2 id="serviceRankTitle">Rangs du service</h2>
  <p>${esc(SV.name)} · ${esc(state.address[0])}. Le plan de salle ne change pas.</p>
  <p role="status">${esc(note)}</p>
  <fieldset ${busy?'disabled':''}>
  <div class="rank-line"><label>Prénom <input id="shiftRankName" maxlength="20"></label><button class="btn" type="button" data-shift-rank="add">Ajouter un rang</button></div>
  ${sections.map((s,i)=>`<div class="rank-line"><span>${esc(s.name)} · ${s.tables.length} table(s)</span><button class="btn" type="button" data-rename-shift-rank="${i}" aria-label="Renommer ${esc(s.name)}">Renommer</button><button class="btn" type="button" data-remove-shift-rank="${i}">Retirer</button></div>`).join('')}
  <div class="rank-tables">${rankTables().map(t => `<label>${esc(t.label)} <select data-service-rank-table="${esc(t.id)}"><option value="">Sans rang</option>${sections.map(s => `<option value="${esc(s.id)}" ${s.tables.includes(t.id)?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>`).join('')}</div>
  <div class="rank-line"><label>Nom du modèle <input id="shiftRankTemplateName" maxlength="40"></label><button class="btn" type="button" data-shift-rank="template">Enregistrer comme modèle</button></div>
  ${models.length?`<div class="rank-line"><label>Modèle <select id="shiftRankTemplate">${models.map((m,i)=>`<option value="${i}">${esc(m.name)}</option>`).join('')}</select></label><button class="btn" type="button" data-shift-rank="load">Utiliser le modèle</button></div>`:''}
  <button class="btn main" type="button" data-shift-rank="save">Enregistrer pour ce service</button>
  </fieldset><button class="btn" type="button" data-shift-rank="close" ${state.saving?'disabled':''}>Fermer</button>`;
}
function drawRankEditor(state) { if (rankEditorCurrent(state)) rankDialog.innerHTML=rankMarkup(state); }
function finishRankRename(state) {
  const index=state.renameIndex;
  state.renameIndex=null;
  drawRankEditor(state);
  rankDialog.querySelector('[data-rename-shift-rank="'+index+'"]')?.focus();
}
rankDialog.addEventListener('submit', event => {
  if (event.target.id!=='shiftRankRename') return;
  event.preventDefault();
  const state=rankEditor;
  if (!state || state.busy || state.renameIndex == null || !rankEditorCurrent(state)) return;
  const input=event.target.elements.namedItem('name'), name=input.value.trim();
  if (!name || name.length>20) {
    event.target.querySelector('[role="status"]').textContent='Saisis un prénom de 1 à 20 caractères.';
    return input.focus();
  }
  state.sections[state.renameIndex].name=name;
  finishRankRename(state);
});
async function openRankEditor() {
  const scope=activeRankScope();
  if (!scope) return;
  const state={scope,address:rankAddress(SV),sections:[],models:[],busy:true,note:'Chargement…',saving:false};
  rankEditor=state;
  drawRankEditor(state);
  rankDialog.showModal();
  try {
    const [row,models]=await Promise.all([floorApi.readRanks(...state.address),floorApi.rankTemplates()]);
    if (!rankEditorCurrent(state)) return;
    state.sections=editableServiceRanks(row,LAYOUTP?.sections,rankTables());
    state.revision=row?.revision ?? 0;
    state.models=models; state.busy=false; state.note='';
  } catch {
    state.note='Rangs indisponibles. Fermez et réessayez après reconnexion.';
  }
  drawRankEditor(state);
}
rankDialog.addEventListener('change', event => {
  const state=rankEditor, id=event.target.dataset.serviceRankTable;
  if (!id || !state || state.busy || !rankEditorCurrent(state)) return;
  state.sections=assignServiceTable(state.sections,id,event.target.value);
  const control=event.target;
  drawRankEditor(state);
  [...rankDialog.querySelectorAll('[data-service-rank-table]')].find(t=>t.dataset.serviceRankTable===control.dataset.serviceRankTable)?.focus();
});
rankDialog.addEventListener('click', async event => {
  const state=rankEditor;
  if (!state || !rankEditorCurrent(state)) return;
  const action=event.target.closest('[data-shift-rank]')?.dataset.shiftRank;
  const removal=event.target.closest('[data-remove-shift-rank]')?.dataset.removeShiftRank;
  if (action==='close' && !state.saving) return closeRankEditor();
  if (state.busy) return;
  if (state.renameIndex != null) {
    if (action==='cancel-rename') finishRankRename(state);
    return;
  }
  const rename=event.target.closest('[data-rename-shift-rank]')?.dataset.renameShiftRank;
  if (rename!==undefined && state.sections[Number(rename)]) {
    state.renameIndex=Number(rename);
    drawRankEditor(state);
    const input=rankDialog.querySelector('#shiftRankRename input');
    input.focus(); input.select();
    return;
  }
  if (removal!==undefined) state.sections.splice(Number(removal),1);
  else if (action==='add') {
    const input=rankDialog.querySelector('#shiftRankName'), name=input.value.trim();
    if (!name || state.sections.length>=128) return input.focus();
    state.sections.push({id:crypto.randomUUID(),name,color:COLORS[state.sections.length % COLORS.length],tables:[]});
  } else if (action==='load') {
    const m=state.models[Number(rankDialog.querySelector('#shiftRankTemplate')?.value)];
    if (m) state.sections=editableServiceRanks(m,[],rankTables());
  } else if (action==='save' || action==='template') {
    const name=rankDialog.querySelector('#shiftRankTemplateName').value.trim();
    if (action==='template' && !name) return rankDialog.querySelector('#shiftRankTemplateName').focus();
    const api=floorApi;
    state.saving=state.busy=true;
    state.note='Enregistrement…'; drawRankEditor(state);
    try {
      if (action==='template') {
        await api.createRankTemplate(name,state.sections);
        if (!rankEditorCurrent(state)) return;
        state.models=[...state.models,{name,sections:structuredClone(state.sections)}].sort((a,b)=>a.name.localeCompare(b.name));
        state.note='Modèle enregistré.';
      } else {
        await api.saveRanks(...state.address,state.revision,state.sections);
        if (!rankEditorCurrent(state)) return;
        rankRequest=null; // Ignore an older in-flight poll.
        serviceRanks.set(rankKey(),structuredClone(state.sections));
        assemble(); roleUI(); after(); closeRankEditor();
        return toast('Rangs enregistrés pour ce service.',null);
      }
    } catch (error) {
      if (!rankEditorCurrent(state)) return;
      state.note=['40001','PT409'].includes(error?.code) ? 'Rangs modifiés sur un autre appareil. Fermez et rouvrez pour les relire.' :
        error?.code==='23505' ? 'Ce nom de modèle est déjà utilisé.' : 'Enregistrement non confirmé. Vérifiez la connexion puis rouvrez pour contrôler.';
    } finally { state.saving=state.busy=false; }
  } else return;
  drawRankEditor(state);
});
