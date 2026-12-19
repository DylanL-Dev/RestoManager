let persistence=null, persistenceScope=null, floorApi=null, editorBaseline='', shownDraft=null, shownPublication=null;
let staleCatalog=false, stalePublication=false, historyText='';
function toEditorLayout(doc,{published=false,addedRooms=false}={}) {
  if (published) doc=projectPublishedFloorDocument(doc,snapshot);
  else if (addedRooms) doc=appendCatalogRoomsToDraft(doc,snapshot);
  else validateFloorDocument(doc,snapshot);
  const roomNames=new Map(snapshot.rooms.map(r => [r.id,r.name]));
  return {version:2, rooms:doc.rooms.map(r => ({...clone(r),name:roomNames.get(r.id),doors:[]})),
    pos:Object.fromEntries(Object.entries(doc.pos).map(([key,p]) => [key.slice(2),{...p}])),
    sections:doc.sections.map(s => ({...s,tables:s.tables.map(k => k.slice(2))})),
    decor:clone(doc.decor),bg:null};
}
function publishedLayout() {
  stalePublication=false;
  const doc=persistence?.state.published ?? bridge.published?.();
  if (!doc || !snapshot) return null;
  try {
    const byId=new Map(snapshot.tables.map(t=>['t-'+t.id,t]));
    stalePublication=Object.entries(doc.pos).some(([id,p])=>byId.has(id) && byId.get(id).roomId!==p.room);
    // A changed room invalidates the drawing for service. Show the current catalogue
    // instead of silently omitting a table which may be occupied or reserved.
    return stalePublication ? null : toEditorLayout(doc,{published:true});
  } catch { stalePublication=true; return null; }
}
function openDraft() {
  const doc=REAL && persistence?.state.draft;
  let layout=LAYOUTP;
  staleCatalog=false;
  if (doc) {
    try { layout=toEditorLayout(doc,{addedRooms:true}); } catch { staleCatalog=true; }
  }
  const sections=clone(layout.sections ?? (REAL ? [] : ranks()));
  E={rooms:clone(layout.rooms),items:buildItems(layout,sections),merges:S.merges,bg:layout.bg ?? null,sections};
  shownDraft=doc;
  if (REAL) editorBaseline=JSON.stringify(editorDocument());
}
function tableSizeFields({type,w,h,customSize}) {
  const shape=SH[type];
  return shape && (customSize || w!==shape.w || h!==shape.h) ? {w,h} : {};
}
function editorDocument() {
  return {version:1,rooms:E.rooms.map(({id,x,y,w,h,floor,wins}) => ({id,x,y,w,h,floor,wins:clone(wins)})),
    pos:Object.fromEntries(TABLES(E).map(t => [t.id,{room:t.room,x:t.x,y:t.y,r:t.r,type:t.type,...tableSizeFields(t)}])),
    decor:E.items.filter(i => i.kind==='decor').map(({id,room,x,y,w,h,r,type,label}) => ({id,room,x,y,w,h,r,type,label})),
    sections:draftRanks().map(({id,name,color,tables}) => ({id,name,color,tables:tables.map(t => 't-'+t)}))};
}
function captureDraft(force=false) {
  if (!REAL || !E || mode!=='edit' || staleCatalog || !persistence) return;
  const doc=editorDocument(), value=JSON.stringify(doc);
  if (value===editorBaseline && !force) return;
  editorBaseline=value; shownDraft=doc;
  persistence.edit(doc);
}
function suspendPersistence() {
  captureDraft();
  if (REAL && persistence?.state.ready && persistence.state.dirty && navigator.onLine) void persistence.save();
  shownDraft=shownPublication=null;
  editorBaseline=historyText='';
  staleCatalog=stalePublication=false;
}
function stopPersistence() {
  persistence?.close();
  persistence=persistenceScope=floorApi=shownDraft=shownPublication=null;
  editorBaseline=historyText=''; staleCatalog=false;
}
function startPersistence() {
  if (!bridge.floorApi) return;
  const scope=bridge.scope();
  if (persistence) {
    syncPlanView(persistence.state);
    void persistence.refresh();
    return;
  }
  persistenceScope=scope;
  floorApi=bridge.floorApi(scope);
  persistence=floorDraftSession({scope,currentScope:bridge.scope,api:floorApi,online:() => navigator.onLine,
    storage:{getItem:k => sessionStorage.getItem(k),setItem:(k,v) => sessionStorage.setItem(k,v),
      removeItem:k => sessionStorage.removeItem(k)},changed:syncPlanView,
    beforeReceive:() => { if (act && mode==='edit' && !persistence.state.dirty) captureDraft(true); }});
  void persistence.refresh();
}
function syncNetwork() { if (REAL) void persistence?.refresh(); }
function syncPlanView(s) {
  if (!REAL || host.hidden || !S || !snapshot) return;
  let redraw=false, refit=false;
  if (s.published!==shownPublication) {
    shownPublication=s.published;
    const previousRooms=S.rooms;
    LAYOUTP=loadLayout(); assemble(); redraw=true;
    refit=mode==='serve' && (S.rooms.length!==previousRooms.length ||
      S.rooms.some((r,i) => ['id','x','y','w','h'].some(key => r[key]!==previousRooms[i]?.[key])));
  }
  if (E && s.draft!==shownDraft && !act) {
    openDraft(); hist.length=fut.length=0; redraw=true;
  }
  if (redraw) after();
  if (refit) fit(false);
  updateFloorControls();
}
const FA_IC = {
  undo:'<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11"/>',
  redo:'<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5 5.5 5.5 0 0 0 9.5 20H13"/>',
  upload:'<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
  save:'<path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"/><path d="M7 3v4a1 1 0 0 0 1 1h7"/>',
  reload:'<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  download:'<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  fileup:'<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M12 12v6"/><path d="m9 15 3-3 3 3"/>',
  history:'<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  reset:'<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>'
};
function persistenceControls() {
  if (!persistence) return '<p role="status">Synchronisation indisponible. Rouvrez la version à jour de Live Floor.</p>';
  return '<div class="floor-actions"><p role="status" aria-live="polite" id="floorStatus" class="fa-status"></p>'+
    '<div class="fa-primary">'+
    '<button class="btn main fa-publish" type="button" data-floor-action="publish">'+I(FA_IC.upload)+'<span>Publier</span></button>'+
    '<button class="btn fa-save" type="button" data-floor-action="save">'+I(FA_IC.save)+'<span>Enregistrer le brouillon</span></button>'+
    '</div>'+
    '<div class="fa-group" role="group" aria-label="Brouillon serveur, copies et historique">'+
    '<button class="btn fa-row" type="button" data-floor-action="reload">'+I(FA_IC.reload)+'<span>Recharger le brouillon serveur</span></button>'+
    '<button class="btn fa-row" type="button" data-floor-action="export">'+I(FA_IC.download)+'<span>Exporter la copie</span></button>'+
    '<label class="btn fa-row">'+I(FA_IC.fileup)+'<span>Importer un brouillon</span><input type="file" id="floorImport" class="fa-file" accept="application/json,.json"></label>'+
    '<button class="btn fa-row" type="button" data-floor-action="history">'+I(FA_IC.history)+'<span>Historique des publications</span></button>'+
    (staleCatalog ? '<button class="btn fa-row" type="button" data-floor-action="reset">'+I(FA_IC.reset)+'<span>Repartir du catalogue actuel</span></button>' : '')+
    '</div>'+
    '<p id="floorHistory" class="fa-history"></p></div>';
}
function updateFloorControls() {
  const status=$('#floorStatus'), s=persistence?.state;
  if (!status || !s) return;
  status.textContent=[navigator.onLine ? s.message : 'Hors ligne · brouillon local',s.conflict?'Conflit':null,
    'Brouillon v'+s.version,'Publié v'+s.publishedVersion,
    s.cacheFailed?'Copie locale indisponible · exportez avant de quitter.':null,
    staleCatalog?'Catalogue modifié · exportez le brouillon ou importez une copie compatible.':null].filter(Boolean).join(' · ');
  $('[data-floor-action="publish"]').disabled=!navigator.onLine || staleCatalog || s.conflict || s.dirty || s.busy || !s.ready || !s.version;
  $('[data-floor-action="save"]').disabled=s.busy || s.conflict || staleCatalog;
  $('[data-floor-action="reload"]').disabled=s.busy || !navigator.onLine;
  $('#floorHistory').textContent=historyText;
}
function confirmFloorPublish(version) {
  if (!planFull) return Promise.resolve(window.confirm('Publier le brouillon enregistré v'+version+' pour le restaurant ?'));
  const dialog = $('#fullPublish');
  if (dialog.open) return Promise.resolve(false);
  $('#fullPublishTitle').textContent = 'Publier le brouillon enregistré v'+version+' ?';
  dialog.returnValue = 'cancel';
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'publish'), {once:true});
    dialog.showModal();
  });
}
async function floorAction(action) {
  const session=persistence;
  if (!session || !bridge.scope()) return;
  if (action==='save') {
    if (!session.state.draft) captureDraft(true);
    if (!session.state.ready || !session.state.dirty) return session.refresh();
    return session.save();
  }
  if (action==='publish') {
    const version = session.state.version;
    if (await confirmFloorPublish(version) && persistence === session &&
        mode === 'edit' && canEdit() && session.state.version === version)
      await session.publish();
  }
  if (action==='reload') {
    if (session.state.dirty && !window.confirm('Remplacer vos modifications locales par le brouillon serveur ?')) return;
    await session.refresh({discard:true});
  }
  if (action==='reset' && staleCatalog && !session.state.conflict &&
      window.confirm('Remplacer ce brouillon incompatible par le plan initial du catalogue actuel ? Exportez votre copie pour la conserver.')) {
    const layout=autoLayout(appPlan());
    E={rooms:layout.rooms,items:buildItems(layout,[]),sections:[],merges:S.merges,bg:null};
    staleCatalog=false; hist.length=fut.length=0; captureDraft(true); after();
  }
  if (action==='export') {
    const payload=staleCatalog ? session.state.draft : editorDocument();
    const blob=new Blob([JSON.stringify({format:'rm-livefloor',version:1,payload})],{type:'application/json'});
    const link=document.createElement('a'); link.href=URL.createObjectURL(blob); link.download='live-floor-brouillon-v1.json';
    link.click(); setTimeout(() => URL.revokeObjectURL(link.href),1000);
  }
  if (action==='history') {
    try {
      const rows=await floorApi.history();
      if (persistence!==session) return;
      historyText=rows.length ? rows.map(r => 'v'+r.version+' · brouillon v'+r.draft_version+' · '+
        new Date(r.published_at).toLocaleString('fr-FR')).join(' / ') : 'Aucune publication.';
    } catch { if (persistence===session) historyText='Historique indisponible.'; }
    updateFloorControls();
  }
}
async function importFloor(file) {
  const session=persistence, editor=E;
  if (!file || !session) return;
  try {
    if (file.size>550000) throw Error();
    const backup=JSON.parse(await file.text());
    if (persistence!==session || E!==editor || !bridge.scope() || mode!=='edit') return;
    if (Object.keys(backup).length!==3 || backup.format!=='rm-livefloor' || backup.version!==1) throw Error();
    validateFloorDocument(backup.payload,snapshot);
    if (!window.confirm('Remplacer le brouillon par cette sauvegarde ? La publication restera une action séparée.')) return;
    session.edit(backup.payload);
  } catch { if (session===persistence) toast('Import refusé · vérifiez le format et le catalogue.',null,true); }
}
