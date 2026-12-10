let persistence=null, persistenceScope=null, floorApi=null, editorBaseline='', shownDraft=null, shownPublication=null;
let staleCatalog=false, stalePublication=false, historyText='';
function toEditorLayout(doc) {
  validateFloorDocument(doc,snapshot);
  const roomNames=new Map(snapshot.rooms.map(r => [r.id,r.name]));
  return {version:2, rooms:doc.rooms.map(r => ({...clone(r),name:roomNames.get(r.id),doors:[]})),
    pos:Object.fromEntries(Object.entries(doc.pos).map(([key,p]) => [key.slice(2),{...p}])),
    sections:doc.sections.map(s => ({...s,tables:s.tables.map(k => k.slice(2))})),
    decor:clone(doc.decor),bg:null};
}
function publishedLayout() {
  stalePublication=false;
  const doc=persistence?.state.published;
  if (!doc || !snapshot) return null;
  try { return toEditorLayout(doc); } catch { stalePublication=true; return null; }
}
function openDraft() {
  const doc=REAL && persistence?.state.draft;
  let layout=LAYOUTP;
  staleCatalog=false;
  if (doc) {
    try { layout=toEditorLayout(doc); } catch { staleCatalog=true; }
  }
  const sections=clone(layout.sections ?? ranks());
  E={rooms:clone(layout.rooms),items:buildItems(layout,sections),merges:S.merges,bg:layout.bg ?? null,sections};
  shownDraft=doc;
  if (REAL) editorBaseline=JSON.stringify(editorDocument());
}
function editorDocument() {
  return {version:1,rooms:E.rooms.map(({id,x,y,w,h,floor,wins}) => ({id,x,y,w,h,floor,wins:clone(wins)})),
    pos:Object.fromEntries(TABLES(E).map(({id,room,x,y,r,type}) => [id,{room,x,y,r,type}])),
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
function persistenceControls() {
  if (!persistence) return '<p role="status">Synchronisation indisponible. Rouvrez la version à jour de Live Floor.</p>';
  return '<div class="floor-actions"><p role="status" aria-live="polite" id="floorStatus"></p>'+
    '<button class="btn" data-floor-action="save">Enregistrer le brouillon</button> '+
    '<button class="btn main" data-floor-action="publish">Publier</button> '+
    '<button class="btn" data-floor-action="reload">Recharger le brouillon serveur</button> '+
    '<button class="btn" data-floor-action="export">Exporter la copie</button> '+
    '<label class="btn">Importer un brouillon<input type="file" id="floorImport" accept="application/json,.json" hidden></label> '+
    '<button class="btn" data-floor-action="history">Historique des publications</button>'+
    (staleCatalog ? '<button class="btn" data-floor-action="reset">Repartir du catalogue actuel</button>' : '')+
    '<p id="floorHistory"></p></div>';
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
async function floorAction(action) {
  const session=persistence;
  if (!session || !bridge.scope()) return;
  if (action==='save') {
    if (!session.state.draft) captureDraft(true);
    if (!session.state.ready || !session.state.dirty) return session.refresh();
    return session.save();
  }
  if (action==='publish') {
    if (window.confirm('Publier le brouillon enregistré v'+session.state.version+' pour le restaurant ?'))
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
