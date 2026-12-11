/* ================= Gestion · disposition du plan (positions, formes, décor, rangs) =================
   Les tables elles-mêmes (numéro, capacité, salle, fusions autorisées) restent gérées par l'écran
   « Gestion des tables » de l'app : ici on ne règle que leur place sur le plan. */
function palIcon(k) { const it = {...SH[k], r:0}, z = Math.max(it.w, it.h) + 60;
  return `<svg viewBox="${-z / 2} ${-z / 2} ${z} ${z}">${it.shape === 'bench' ? `<rect x="${-it.w / 2 - 6}" y="${-it.h / 2 - 22}" width="${it.w + 12}" height="16" rx="8" fill="var(--chair)"/>` : ''}${chairs(it).map(([x, y, a]) => `<rect x="-11" y="-7" width="22" height="14" rx="6" fill="var(--chair)" transform="translate(${x} ${y}) rotate(${a})"/>`).join('')}${it.shape === 'round' ? `<circle r="${it.w / 2}" fill="var(--table)" stroke="var(--ink-2)" stroke-width="3"/>` : `<rect x="${-it.w / 2}" y="${-it.h / 2}" width="${it.w}" height="${it.h}" rx="10" fill="var(--table)" stroke="var(--ink-2)" stroke-width="3"/>`}</svg>`; }
const DOORS = {entry:['Entrée', 'in', 'var(--free)'], exit:['Sortie', 'out', 'var(--over)'], kitchen:['Cuisine', '', 'var(--brass)'], passage:['Passage', '', 'var(--ink-2)']};
const DECO = {entry:['Entrée', 120, 16], exit:['Sortie', 120, 16], kitchen:['Cuisine', 90, 16], passage:['Passage', 100, 16], bar:['Bar', 300, 64], plant:['Plante', 40, 40], sofa:['Banquette', 200, 34], wall:['Cloison', 200, 12], pillar:['Pilier', 40, 40]};
const U = 100;                                   // 100 unités du plan ≈ 1 mètre
let paintW = null;                               // rang en cours d'attribution (mode pinceau)
function snapDoor(it) {
  const rm = (E || S).rooms.find(r => r.id === it.room); if (!rm) return;
  const d = [[Math.abs(it.y - rm.y), 't'], [Math.abs(rm.y + rm.h - it.y), 'b'], [Math.abs(it.x - rm.x), 'l'], [Math.abs(rm.x + rm.w - it.x), 'r']].sort((a, b) => a[0] - b[0])[0][1], hw = it.w / 2 + 10;
  if (d === 't' || d === 'b') { it.y = d === 't' ? rm.y : rm.y + rm.h; it.x = Math.max(rm.x + hw, Math.min(rm.x + rm.w - hw, it.x)); it.r = d === 't' ? 180 : 0; }
  else { it.x = d === 'l' ? rm.x : rm.x + rm.w; it.y = Math.max(rm.y + hw, Math.min(rm.y + rm.h - hw, it.y)); it.r = d === 'l' ? 90 : 270; }
}
function resizeRoom(rm, w, h) {
  const tables = E.items.filter(i => i.room === rm.id && i.kind === 'table');
  const decor = E.items.filter(i => i.room === rm.id && i.kind === 'decor' && !DOORS[i.type]);
  const half = (i, axis) => {
    const rotated = Math.abs(Math.sin((i.r || 0) * Math.PI / 180)) > .7;
    return (axis === 'x' ? (rotated ? i.h : i.w) : (rotated ? i.w : i.h)) / 2;
  };
  if (![w,h].every(Number.isFinite) || w>30000 || h>30000) { toast('Dimension maximale : 300 m',null,true); return; }
  const right = rm.x + rm.w, oldH = rm.h, bottom = rm.y + oldH;
  const anchored = (i, axis, edge) => i[axis] > edge - 70;
  const dimension = (requested, current, axis, edge, minimum) => {
    if (requested === current) return current;
    const origin = rm[axis];
    const fixedTableEnd = tables.map(i => i[axis] - origin + half(i, axis) + 40);
    // End-anchored décor moves with the wall, so its old absolute position
    // must not push the wall farther out on every resize.
    const decorEnd = decor.filter(i => i.type !== 'plant').map(i => {
      const margin = half(i, axis) + 6;
      return anchored(i, axis, edge) ? 2 * margin : i[axis] - origin + margin;
    });
    const limit = Math.max(minimum, ...fixedTableEnd, ...decorEnd);
    // Legacy plans can already exceed a safety margin. A shrink must never
    // enlarge such a room or move a table; leave its current size instead.
    return Math.max(minimum, Math.min(current, limit), Math.round(requested / 10) * 10);
  };
  w = dimension(w, rm.w, 'x', right, 300);
  h = dimension(h, rm.h, 'y', bottom, 250);
  if (w>30000 || h>30000) return;
  const dw = w - rm.w, dh = h - oldH;
  if (!dw && !dh) return;
  if (dw) for (const r of E.rooms) if (r !== rm && r.x >= right - 1) { r.x += dw; for (const i of E.items) if (i.room === r.id) i.x += dw; }
  const moveDecor = (i, axis, edge, delta, size) => {
    if (!delta || !anchored(i, axis, edge)) return;
    const margin = i.type === 'plant' ? 0 : Math.min(size / 2, half(i, axis) + 6);
    i[axis] = Math.max(rm[axis] + margin, Math.min(rm[axis] + size - margin, i[axis] + delta));
  };
  for (const i of decor) { moveDecor(i, 'x', right, dw, w); moveDecor(i, 'y', bottom, dh, h); }
  rm.w = w; rm.h = h;
  for (const win of rm.wins) {
    win.b = Math.min(win.b, ['l','r'].includes(win.side) ? h : w);
    win.a = Math.min(win.a, win.b - 1);
  }
  for (const i of E.items) if (i.room === rm.id && DOORS[i.type]) { if (Math.abs(i.x - (right)) < 2) i.x = rm.x + w; if (Math.abs(i.y - (rm.y + oldH)) < 2) i.y = rm.y + h; snapDoor(i); }
}
function autoSplit() {
  const secs = E.sections || []; if (!secs.length) return;
  const ts = TABLES(E).slice().sort((a, b) => a.x - b.x || a.y - b.y), tot = ts.reduce((a, t) => a + t.seats, 0); let acc = 0;
  for (const t of ts) { const k = Math.min(secs.length - 1, Math.floor(acc / tot * secs.length)); t.wt = secs[k].id; acc += t.seats; }
}
function paintAt(e) {
  const el = root.elementFromPoint(e.clientX, e.clientY), g = el && el.closest && el.closest('#plan .tb'), it = g && E.items.find(i => i.id === g.dataset.id);
  if (!it || act.seen.has(it.id)) return; act.seen.add(it.id);
  if (!act.op) act.op = it.wt === paintW ? 'off' : 'on';
  const v = act.op === 'on' ? paintW : (it.wt === paintW ? null : it.wt); if (v !== it.wt) { it.wt = v; act.changed = true; render(); }
}
const COLORS = ['#a78bfa', '#f472b6', '#38bdf8', '#a3e635', '#fbbf24', '#fb923c', '#2dd4bf', '#e879f9'];
let catalogFields=null, catalogBusy=false, renameRoomFields=null;
function roomRenameForm() {
  if (!renameRoomFields || !REAL || !(renameRoomFields.id ? bridge.canRenameCatalogRoom?.() : bridge.canCreateCatalogRoom?.())) return '';
  return `<form id="floorRenameForm"><label>Nom de la salle<input id="floorRenameName" name="name" required maxlength="60" value="${esc(renameRoomFields.name)}"></label>
  <p class="hint">La confirmation met à jour Gestion. Le dessin ne change pour le service qu’à la publication.</p><div class="acts"><button class="btn" type="button" id="floorRenameCancel" ${catalogBusy?'disabled':''}>Annuler</button>
  <button class="btn main" type="submit" id="floorRenameConfirm" ${catalogBusy?'disabled':''}>Confirmer dans Gestion</button></div></form>`;
}
$('#side').addEventListener('input',e=>{
  if (renameRoomFields && e.target.id==='floorRenameName') renameRoomFields.name=e.target.value;
});
$('#side').addEventListener('submit',async e=>{
  if (e.target.id!=='floorRenameForm') return;
  e.preventDefault();
  const session=persistence, fields=renameRoomFields, expected=bridge.scope();
  const creating=fields?.id===null;
  if (!REAL || mode!=='edit' || catalogBusy || staleCatalog || !fields ||
      !(creating ? bridge.canCreateCatalogRoom?.() : bridge.canRenameCatalogRoom?.()) ||
      !session?.state.ready || session.state.conflict || session.state.busy) return toast('Enregistrez d’abord le brouillon ou résolvez le conflit.',null,true);
  const name=String(new FormData(e.target).get('name') ?? '').trim();
  if (!name || name.length>60) return toast('Indiquez un nom de 1 à 60 caractères.',null,true);
  catalogBusy=true; after();
  try {
    if (session.state.dirty && (!await session.save() || session.state.dirty)) {
      toast('Brouillon non synchronisé : Gestion n’a pas été modifiée.',null,true); return;
    }
    if (!REAL || mode!=='edit' || persistence!==session || bridge.scope()!==expected || renameRoomFields!==fields) return;
    const refreshed=creating ? await bridge.createCatalogRoom(name) : await bridge.renameCatalogRoom(fields.id,name);
    if (bridge.scope()!==expected) return;
    renameRoomFields=null;
    const message=creating ? 'Salle créée dans Gestion' : 'Salle renommée dans Gestion';
    toast(message+(refreshed ? '.' : ' · actualisez le catalogue.'));
  } catch (error) {
    if (bridge.scope()===expected) toast(error?.code==='23505' ? 'Ce nom de salle existe déjà.' :
      'Modification non confirmée · vérifiez le nom dans Gestion.',null,true);
  } finally { catalogBusy=false; if (REAL && mode==='edit' && E) after(); }
});
let catalogMove=false;
function catalogTableForm() {
  if (!REAL || !bridge.catalogReady?.()) return '';
  const c=catalogFields;
  if (!c) return '<section class="card"><h2>Catalogue de Gestion</h2><button class="btn" type="button" id="floorCatalogOpen">Ajouter une table</button></section>';
  return `<section class="card props"><h2>${c.id?'Modifier la table':'Ajouter une table'}</h2>
    <form id="floorCatalogForm">
      <label>Salle<select name="room" id="floorCatalogRoom" required>${E.rooms.map(r=>`<option value="${esc(r.id)}" ${r.id===c.room?'selected':''}>${esc(r.name)}</option>`).join('')}</select></label>
      <label>Numéro<input type="number" name="number" id="floorCatalogNumber" min="1" step="1" required value="${esc(c.number)}"></label>
      <label>Places<input type="number" name="capacity" id="floorCatalogCapacity" min="1" max="50" step="1" required value="${esc(c.capacity)}"></label>
      <p class="hint">${c.id?'Le catalogue change dès la confirmation. Si vous changez de salle, vérifiez le placement dans le brouillon puis republiez le plan.':'La confirmation ajoute la table dans Gestion. Placez-la ensuite sur le brouillon. Rien n’est publié automatiquement.'}</p>
      <div class="acts"><button class="btn" type="button" id="floorCatalogCancel" ${catalogBusy?'disabled':''}>Annuler</button>
      <button class="btn main" type="submit" id="floorCatalogConfirm" ${catalogBusy?'disabled':''}>${catalogBusy?'En cours…':'Confirmer dans Gestion'}</button></div>
    </form></section>`;
}
$('#side').addEventListener('input',e=>{
  if (catalogFields && e.target.closest('#floorCatalogForm') && ['room','number','capacity'].includes(e.target.name))
    catalogFields[e.target.name]=e.target.value;
});
$('#side').addEventListener('submit',async e=>{
  if (e.target.id!=='floorCatalogForm') return;
  e.preventDefault();
  const session=persistence, fields=catalogFields;
  if (!REAL || mode!=='edit' || catalogBusy || staleCatalog || !catalogFields || !bridge.catalogReady?.() ||
      !session?.state.ready || session.state.conflict || session.state.busy) return toast('Enregistrez d’abord le brouillon ou résolvez le conflit.',null,true);
  const form=new FormData(e.target);
  const values={room:form.get('room'),number:Number(form.get('number')),capacity:Number(form.get('capacity'))};
  const expected=bridge.scope();
  catalogBusy=true; after();
  try {
    if (session.state.dirty && (!await session.save() || session.state.dirty)) {
      toast('Brouillon non synchronisé : Gestion n’a pas été modifiée.',null,true); return;
    }
    if (!REAL || mode!=='edit' || persistence!==session || bridge.scope()!==expected || catalogFields!==fields) return;
    const moving=fields.id && values.room!==fields.originalRoom;
    const before=session.state.draft, base=session.state.version;
    if (moving) {
      // Prove the existing draft can be reconciled before changing Gestion.
      const doc=before ?? editorDocument();
      movedDraftDocument(doc,fields.id,fields.originalRoom,values.room,{...snapshot,
        tables:snapshot.tables.map(t=>t.id===fields.id?{...t,roomId:values.room}:t)});
      catalogMove=true;
    }
    const refreshed=fields.id ? await bridge.editCatalogTable({...fields,...values}) : await bridge.createCatalogTable(values);
    if (bridge.scope()!==expected) return;
    if (moving) {
      if (!refreshed || !await session.refresh() || session.state.version!==base ||
          session.state.dirty || session.state.conflict || persistence!==session ||
          bridge.scope()!==expected || mode!=='edit') {
        toast('Salle changée dans Gestion · vérifiez la dernière copie du brouillon.',null,true); return;
      }
      const latest=bridge.read(), doc=before ?? editorDocument();
      const moved=movedDraftDocument(doc,fields.id,fields.originalRoom,values.room,latest);
      snapshot=latest; LAYOUTP=loadLayout(); assemble();
      catalogFields=null;
      if (moved!==doc) {
        session.edit(moved);
        if (!await session.save()) {
          toast('Salle changée dans Gestion · brouillon non synchronisé, rien n’a été publié.',null,true); return;
        }
      } else openDraft();
      toast('Salle changée dans Gestion · vérifiez le brouillon avant de publier.');
      return;
    }
    catalogFields=null;
    if (fields.id) { toast(refreshed ? 'Table mise à jour dans Gestion.' : 'Table mise à jour dans Gestion · actualisez le catalogue.'); return; }
    toast(refreshed ? 'Table ajoutée dans Gestion · placez-la sur le brouillon.' :
      'Table ajoutée dans Gestion · actualisez le catalogue avant de la placer.');
  } catch (error) {
    if (bridge.scope()===expected) toast(error?.code==='23505' ? 'Ce numéro de table existe déjà.' :
      (error?.details==='FUSION_IN_USE' || error?.message?.includes('FUSION_IN_USE')) ? 'Déplacement refusé : une fusion est utilisée.' :
      'Vérifiez Gestion avant de réessayer. Le plan publié n’a pas changé.',null,true);
  } finally {
    const deferred=catalogMove; catalogMove=false; catalogBusy=false;
    if (deferred) refresh();
    if (REAL && mode==='edit' && E) after();
  }
});

function tableCatalogEditButton(id,label='Modifier dans Gestion') {
  return REAL && bridge.canEditCatalogTable?.() ? `<button class="btn" type="button" data-floor-table-edit="${esc(id)}" ${catalogBusy?'disabled':''}>${esc(label)}</button>` : '';
}
const tableDimensionsEditable=() => !REAL || bridge.canEditTableDimensions?.()===true;
function editorHTML() {
  const lay = E, ts = TABLES(lay), it = lay.items.find(i => i.id === selE), todo = unplacedTables({pos:Object.fromEntries(ts.map(t => [t.tableId, 1]))});
  let h = `<section class="card"><div class="edbar"><span class="draft">Brouillon</span><div class="edhist" role="group" aria-label="Historique des modifications"><button class="btn fa-icon" id="eUndo" type="button" aria-label="Annuler" title="Annuler" ${hist.length ? '' : 'disabled'}>${I(FA_IC.undo)}<span class="fa-sr">Annuler</span></button><button class="btn fa-icon" id="eRedo" type="button" aria-label="Rétablir" title="Rétablir" ${fut.length ? '' : 'disabled'}>${I(FA_IC.redo)}<span class="fa-sr">Rétablir</span></button></div></div>
    <div class="acts">${REAL ? persistenceControls() : `<button class="btn main" id="eSaveDemo">${I(IC.check)}Enregistrer le plan fictif</button>`}<button class="btn" id="eDrop" ${REAL ? 'hidden' : ''} style="grid-column:1/-1">Abandonner le brouillon</button></div>
    <p class="hint">${REAL ? 'Le catalogue est partagé avec Gestion des tables. Le placement et les décors restent dans le brouillon jusqu’à publication.' : 'La simulation n’écrit pas dans le catalogue du restaurant.'}</p></section>`;
  if (REAL && staleCatalog) return h;
  h += catalogTableForm();
  if (todo.length) h += `<section class="card"><h2>Tables à placer<small>glissez sur le plan</small></h2><div class="unplaced">${todo.map(t => `<button data-place="${t.number}">T${t.number} · ${t.capacity} pl.</button>${tableCatalogEditButton(t.id,'Modifier T'+t.number)}`).join('')}</div></section>`;
  if (it && it.kind === 'table') {
    const fz = (S.chains || []).filter(g => g.includes(it.name)).map(g => g.join(' + '));
    h += `<section class="card props"><h2>Table ${esc(it.name)}</h2>
      <label>Places<span class="ro">${it.capMin > 1 ? it.capMin + ' à ' : ''}${it.seats} · réglé dans Gestion des tables</span></label>
      <label>Forme<select id="pType" ${!tableDimensionsEditable() && tableSizeFields(it).w ? 'disabled' : ''}>${Object.entries(SH).map(([k, v]) => `<option value="${k}" ${k === it.type ? 'selected' : ''}>${v.label.replace(/ \d+$/, '')}${/\d/.test(v.label) ? ' (taille ' + v.seats + ')' : ''}</option>`).join('')}</select></label>
      ${tableDimensionsEditable()?`<label>${it.shape==='round'?'Diamètre':it.shape==='square'?'Côté':'Largeur'} (cm)<input id="pTableWidth" type="number" min="20" max="600" step="1" value="${it.w}"></label>
      ${['round','square'].includes(it.shape)?'':`<label>Profondeur (cm)<input id="pTableDepth" type="number" min="20" max="600" step="1" value="${it.h}"></label>`}`:
      tableSizeFields(it).w?`<p class="hint">Dimensions conservées : ${it.w} × ${it.h} cm. Modification indisponible.</p>`:''}
      <label>Rotation<div class="step"><button data-rot="-15" aria-label="Tourner à gauche">↺</button><output>${it.r}°</output><button data-rot="15" aria-label="Tourner à droite">↻</button></div></label>
      <label>Rang<select id="pWt"><option value="">Aucun</option>${(E.sections || []).map(w => `<option value="${esc(w.id)}" ${w.id === it.wt ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select></label>
      <div style="font-size:13px;color:var(--ink-2);margin:4px 0 6px">Fusions autorisées (lecture seule)</div><div class="fz">${fz.length ? fz.map(f => `<button disabled aria-pressed="true">${esc(f)}</button>`).join('') : '<span class="ro">Aucune</span>'}</div>
      <div class="acts">${tableCatalogEditButton(it.tableId)}<button class="btn" data-ea="unplace">Retirer du plan</button></div></section>`;
  } else if (it && DOORS[it.type]) {
    h += `<section class="card props"><h2>${esc(DECO[it.type][0])}</h2><label>Nom affiché<input type="text" id="pLabel" value="${esc(it.label || DOORS[it.type][0])}" maxlength="24"></label><p class="hint" style="margin-top:0">Glissez-la le long des murs : elle s’accroche au mur le plus proche.</p><div class="acts"><button class="btn" data-ea="dup">Dupliquer</button><button class="btn" data-ea="del" style="color:var(--danger)">Supprimer</button></div></section>`;
  } else if (it) {
    h += `<section class="card props"><h2>${esc(DECO[it.type]?.[0] || it.type)}</h2><label>Rotation<div class="step"><button data-rot="-15">↺</button><output>${it.r}°</output><button data-rot="15">↻</button></div></label><div class="acts"><button class="btn" data-ea="dup">Dupliquer</button><button class="btn" data-ea="del" style="color:var(--danger)">Supprimer</button></div></section>`;
  }
  const secs = E.sections || [], free = ts.filter(t => !t.wt || !secs.some(w => w.id === t.wt)).length, pw = secs.find(w => w.id === paintW);
  h += `<section class="card"><h2>${I(IC.team)}Rangs<small>${secs.length ? secs.length + ' serveur' + (secs.length > 1 ? 's' : '') : 'serveurs'}</small></h2>${secs.map(w => { const mine = ts.filter(t => t.wt === w.id); return `<div class="wrow${paintW === w.id ? ' on' : ''}" style="cursor:default"><i style="background:${w.color};color:#0b1a16">${esc(w.name[0])}</i><div><b>${esc(w.name)}</b><span style="display:block;margin:0">${mine.length} tables · ${mine.reduce((a, t) => a + t.seats, 0)} places</span></div><div class="wacts"><button class="btn${paintW === w.id ? ' main' : ''}" data-paint="${esc(w.id)}">${paintW === w.id ? 'Terminer' : 'Attribuer'}</button><button class="btn" data-delw="${esc(w.id)}" aria-label="Retirer ${esc(w.name)}">${I(IC.x)}</button></div></div>`; }).join('') || '<p class="hint" style="margin-top:0">Aucun rang. Ajoutez vos serveurs, puis attribuez-leur des tables.</p>'}
    ${pw ? `<p class="paint" style="--c:${pw.color}">Touchez ou balayez les tables de <b>${esc(pw.name)}</b> sur le plan. Retouchez une table pour la retirer.</p>` : ''}
    <div class="props" style="display:flex;gap:6px;margin-top:8px"><input type="text" id="newW" placeholder="Prénom du serveur" maxlength="20" style="flex:1"><button class="btn" id="addW">Ajouter</button></div>
    ${secs.length > 1 ? `<button class="btn" id="autoW" style="width:100%;margin-top:8px">${I(IC.team)}Répartir la salle entre les ${secs.length} rangs</button>` : ''}
    ${secs.length ? `<p class="hint">${free ? `<b>${free} table${free > 1 ? 's' : ''} sans rang.</b> ` : 'Toutes les tables ont un rang. '}Les rangs sont propres à ce service. « Voir comme » filtre le plan par prénom.</p>` : ''}</section>`;
  if (SV.key) {
    const models = templates();
    h += `<section class="card props"><h2>Modèles de rangs</h2>
      <label>Nom du modèle<input id="rankTemplateName" maxlength="40"></label>
      <button class="btn" id="saveRankTemplate">Enregistrer le modèle</button>
      ${models.length ? `<label>Modèle<select id="rankTemplate">${models.map((entry,i) => `<option value="${i}">${esc(entry.name)}</option>`).join('')}</select></label><button class="btn" id="loadRankTemplate">Appliquer au brouillon</button>` : ''}
      <button class="btn main" id="useRanks">Utiliser pour ce service</button>
      <p class="hint">${REAL ? 'Modèles disponibles pendant cette session.' : 'Modèles de simulation conservés sur cet appareil.'}</p></section>`;
  }
  h += `<section class="card props"><h2>Salles<small>tirez les poignées sur le plan</small></h2>${REAL && bridge.canCreateCatalogRoom?.() ? renameRoomFields?.id===null ? roomRenameForm() : '<button class="btn" type="button" id="floorRoomCreate">Créer une salle</button>' : ''}${lay.rooms.map(rm => { const t = ts.filter(x => x.room === rm.id); return `<div class="roomdim"><b>${esc(rm.name)}</b><span>${t.length} tables · ${t.reduce((a, x) => a + x.seats, 0)} places</span>${REAL && bridge.canRenameCatalogRoom?.() ? renameRoomFields?.id===rm.id ? roomRenameForm() : `<button class="btn" type="button" data-floor-rename="${esc(rm.id)}" ${catalogBusy?'disabled':''}>Renommer la salle</button>` : ''}<div class="dims"><label>Largeur<input type="number" inputmode="decimal" step="0.5" min="3" data-rmw="${esc(rm.id)}" value="${(rm.w / U).toFixed(1)}"><em>m</em></label><label>Profondeur<input type="number" inputmode="decimal" step="0.5" min="2.5" data-rmh="${esc(rm.id)}" value="${(rm.h / U).toFixed(1)}"><em>m</em></label></div></div>`; }).join('')}<p class="hint">Mesures approximatives (une table de 2 ≈ 60 cm). La salle ne peut pas devenir plus petite que ce qu’elle contient.</p></section>`;
  h += `<section class="card"><h2>Éléments de salle</h2><div class="pal">${Object.entries(DECO).map(([k, v]) => `<button data-deco="${k}"><svg viewBox="-60 -40 120 80">${decorSVG({type:k, x:0, y:0, w:Math.min(100, v[1]), h:Math.min(50, v[2]), r:0, id:''}).replace(/data-id="[^"]*"/, '')}</svg>${v[0]}</button>`).join('')}</div></section>`;
  if (REAL) h += '<section class="card"><h2>Calque image</h2><p>Import reporté en mode réel. La synchronisation du calque nécessite un stockage privé.</p></section>';
  else h += `<section class="card"><h2>${I(IC.img)}Calque du plan</h2><p class="hint" style="margin-top:0">Importez la photo ou le plan de l’architecte, puis placez les tables par-dessus.</p>
    <label class="btn" style="margin-top:8px;cursor:pointer">${I(IC.img)}${lay.bg ? 'Remplacer l’image' : 'Importer une image'}<input type="file" id="eBg" accept="image/*" hidden></label>
    ${lay.bg ? `<div class="props" style="margin-top:10px"><label>Opacité<input type="range" id="eOp" min="0.1" max="1" step="0.05" value="${lay.bg.op}"></label></div><button class="btn" id="eBgX" style="width:100%">Retirer le calque</button>` : ''}
    <p class="hint">Glisser pour déplacer · poignée ronde pour tourner · poignées des murs pour la taille des salles · <kbd>R</kbd> tourner · flèches pour ajuster. Repères roses : alignement. Contour rouge : chevauchement.</p></section>`;
  return h;
}
function roomAt(x, y) { return E.rooms.find(r => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h); }
function clampIn(rm, x, y) { return [Math.round(Math.max(rm.x + 60, Math.min(rm.x + rm.w - 60, x)) / 10) * 10, Math.round(Math.max(rm.y + 60, Math.min(rm.y + rm.h - 60, y)) / 10) * 10]; }
function moveDraftItem(it,dx,dy) {
  const rm=E.rooms.find(r => r.id===it.room);
  it.x=Math.max(rm.x,Math.min(rm.x+rm.w,it.x+dx));
  it.y=Math.max(rm.y,Math.min(rm.y+rm.h,it.y+dy));
  if (DOORS[it.type]) snapDoor(it);
}
function placeTable(num, x, y) {
  const t = appPlan().tables.find(z => z.number === num); if (!t) return;
  const rm = E.rooms.find(r => r.id === roomKey(t)) || E.rooms[0]; snap(); [x, y] = clampIn(rm, roomAt(x, y) === rm ? x : rm.x + rm.w / 2, roomAt(x, y) === rm ? y : rm.y + rm.h / 2);
  const k = shapeFor(t.capacity); E.items.push({id:'t-' + t.id, tableId:t.id, kind:'table', num, name:'T' + num, room:rm.id, x, y, r:0, type:k, ...SH[k], seats:t.capacity, capMin:t.capacityMin || 1, wt:null}); selE = 't-' + t.id; after();
}
function edAdd(kind, deco, x, y) {
  if (!deco) return; const rm = roomAt(x, y) || E.rooms[0]; snap(); [x, y] = clampIn(rm, x, y);
  const it = {id:nid('d'), kind:'decor', type:deco, room:rm.id, x, y, w:DECO[deco][1], h:DECO[deco][2], r:0, label:deco === 'bar' ? 'Bar' : ''};
  if (DOORS[deco]) snapDoor(it);
  E.items.push(it); selE = it.id; after();
}
function edClick(e) {
  const it = E.items.find(i => i.id === selE), t = e.target;
  if (t.closest('#eUndo')) return undo(); if (t.closest('#eRedo')) return redo();
  if (!canEdit() || !E) return;
  if (t.closest('#floorRoomCreate') && REAL && !catalogBusy && bridge.canCreateCatalogRoom?.()) {
    renameRoomFields={id:null,name:''}; after(); $('#floorRenameName')?.focus(); return;
  }
  const rename=t.closest('[data-floor-rename]');
  if (rename && REAL && !catalogBusy && bridge.canRenameCatalogRoom?.()) {
    const room=E.rooms.find(r=>r.id===rename.dataset.floorRename);
    if (room) { renameRoomFields={id:room.id,name:room.name}; after(); $('#floorRenameName')?.focus(); }
    return;
  }
  if (t.closest('#floorRenameCancel') && !catalogBusy) {
    const id=renameRoomFields?.id; renameRoomFields=null; after();
    (id===null ? $('#floorRoomCreate') : [...root.querySelectorAll('[data-floor-rename]')].find(btn=>btn.dataset.floorRename===id))?.focus(); return;
  }
  const editTable=t.closest('[data-floor-table-edit]');
  if (editTable && REAL && !catalogBusy && bridge.canEditCatalogTable?.()) {
    const table=snapshot?.tables.find(entry=>entry.id===editTable.dataset.floorTableEdit);
    if (!table) return;
    catalogFields={id:table.id,room:table.roomId,number:String(table.number),capacity:String(table.capacity),
      originalRoom:table.roomId,originalNumber:table.number,originalCapacity:table.capacity};
    after(); $('#floorCatalogNumber')?.focus(); return;
  }
  if (t.closest('#floorCatalogOpen') && REAL && bridge.catalogReady?.()) {
    catalogFields={room:E.rooms.some(r=>r.id===roomF)?roomF:E.rooms[0]?.id,number:'',capacity:'2'};
    after(); $('#floorCatalogNumber')?.focus(); return;
  }
  if (t.closest('#floorCatalogCancel') && !catalogBusy) {
    catalogFields=null; after(); $('#floorCatalogOpen')?.focus(); return;
  }
  if (REAL && t.closest('[data-floor-action]')) return void floorAction(t.closest('[data-floor-action]').dataset.floorAction);
  if (t.closest('#eSaveDemo')) return saveDemoLayout();
  if (t.id === 'saveRankTemplate' && SV.key) {
    const name = $('#rankTemplateName').value.trim();
    if (name) { saveTemplate(name, draftRanks()); after(); }
    return;
  }
  if (t.id === 'loadRankTemplate' && SV.key) {
    const template = templates()[Number($('#rankTemplate').value)];
    if (!template) return;
    snap(); E.sections = clone(template.sections);
    for (const item of TABLES(E)) item.wt = E.sections.find(section => section.tables.includes(item.tableId))?.id ?? null;
    after();
    return;
  }
  if (t.id === 'useRanks' && SV.key) {
    const sections = draftRanks();
    serviceRanks.set(rankKey(), sections);
    if (!REAL) simWrite({sections});
    assemble(); after();
    return toast('Rangs appliqués à ce service', null);
  }
  if (t.id === 'eDrop') { E = null; setMode('serve'); toast('Brouillon abandonné · le plan publié est inchangé', null); return; }
  if (t.id === 'eBgX') { snap(); E.bg = null; after(); return; }
  if (t.id === 'addW') { const v = $('#newW').value.trim(); if (!v) return; snap(); E.sections.push({id:nid('w'), name:v, color:COLORS[E.sections.length % COLORS.length], tables:[]}); after(); return; }
  const pb = t.closest('[data-paint]'); if (pb) { paintW = paintW === pb.dataset.paint ? null : pb.dataset.paint; selE = null; after(); return; }
  if (t.closest('#autoW')) { snap(); autoSplit(); after(); toast('Salle répartie par zones, de gauche à droite · ajustez avec « Attribuer »', null); return; }
  const dw = t.closest('[data-delw]'); if (dw) { snap(); E.sections = E.sections.filter(w => w.id !== dw.dataset.delw); if (paintW === dw.dataset.delw) paintW = null; E.items.forEach(i => { if (i.wt === dw.dataset.delw) i.wt = null; }); after(); return; }
  const rw = t.closest('[data-rw],[data-rh]'); if (rw) { const [id, d] = (rw.dataset.rw || rw.dataset.rh).split('|'), rm = E.rooms.find(r => r.id === id); snap(); if (rw.dataset.rw) rm.w = Math.max(320, rm.w + +d); else rm.h = Math.max(260, rm.h + +d); after(); return; }
  const pl = t.closest('[data-place]'); if (pl && !dropped) return placeTable(+pl.dataset.place, vb.x + vb.w / 2, vb.y + vb.h / 2);
  const dc = t.closest('[data-deco]'); if (dc && !dropped) return edAdd(null, dc.dataset.deco, vb.x + vb.w / 2, vb.y + vb.h / 2);
  if (!it) return;
  const rb = t.closest('[data-rot]'), ea = t.closest('[data-ea]');
  if (rb) { snap(); it.r = ((it.r + +rb.dataset.rot) % 360 + 360) % 360; return after(); }
  if (ea && ea.dataset.ea === 'unplace') { snap(); E.items = E.items.filter(x => x !== it); selE = null; return after(); }
  if (ea && ea.dataset.ea === 'del') { snap(); E.items = E.items.filter(x => x !== it); selE = null; return after(); }
  if (ea && ea.dataset.ea === 'dup') { snap(); const c = clone(it); c.id = nid('d'); moveDraftItem(c,30,30); E.items.push(c); selE = c.id; return after(); }
}
$('#side').addEventListener('change', e => {
  if (mode !== 'edit') return; const it = E.items.find(i => i.id === selE), v = e.target.value;
  if (REAL && e.target.id === 'floorImport') { const file=e.target.files[0]; e.target.value=''; void importFloor(file); return; }
  if (!REAL && e.target.id === 'eBg' && e.target.files[0]) { const fr = new FileReader(); const draft = E, file = e.target.files[0]; if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type) || file.size > 5_000_000) return toast('Image PNG, JPEG, WebP ou GIF de 5 Mo maximum', null, true); fr.onload = () => { if (!canEdit() || E !== draft) return; snap(); E.bg = {src:fr.result, op:.45}; after(); }; fr.readAsDataURL(file); return; }
  if (e.target.id === 'eOp' && E.bg) { E.bg.op = +v; render(); return; }
  const rd = e.target.dataset; if (rd.rmw || rd.rmh) { const rm = E.rooms.find(r => r.id === (rd.rmw || rd.rmh)), n = parseFloat(String(v).replace(',', '.')); if (rm && n > 0) { snap(); resizeRoom(rm, rd.rmw ? n * U : rm.w, rd.rmh ? n * U : rm.h); after(); fit(true); } return; }
  if (it?.kind==='table' && ['pTableWidth','pTableDepth'].includes(e.target.id)) {
    if (!tableDimensionsEditable()) return;
    const n=Number(v);
    if (v.trim()==='' || !Number.isInteger(n) || n<20 || n>600) {
      toast('Indiquez une dimension entière entre 20 et 600 cm.',null,true); after(); return;
    }
    const symmetric=['round','square'].includes(it.shape);
    const w=e.target.id==='pTableWidth' ? n : it.w, h=symmetric ? w : e.target.id==='pTableDepth' ? n : it.h;
    if (w===it.w && h===it.h) return;
    snap(); Object.assign(it,{w,h,customSize:true}); after(); return;
  }
  if (!it || !['pType','pWt','pLabel'].includes(e.target.id)) return;
  if (e.target.id==='pType' && (!Object.hasOwn(SH,v) || (!tableDimensionsEditable() && tableSizeFields(it).w))) return;
  snap();
  if (e.target.id === 'pType') { const seats = it.seats; Object.assign(it, {type:v, ...SH[v], seats,customSize:false}); }
  if (e.target.id === 'pWt') it.wt = v || null;
  if (e.target.id === 'pLabel') it.label = v.trim();
  after();
});
// Some editor interactions render the side panel directly instead of calling after().
svg.addEventListener('pointerup', () => { captureDraft(); updateFloorControls(); });
svg.addEventListener('pointercancel', () => { captureDraft(); updateFloorControls(); });
function draftRanks() {
  return E.sections.map(section => ({...section, tables:TABLES(E).filter(t => t.wt === section.id).map(t => t.tableId)}));
}
function saveDemoLayout() {
  if (REAL || !canEdit() || !E) return;
  const tables = TABLES(E);
  const layout = {version:2, rooms:clone(E.rooms),
    pos:Object.fromEntries(tables.map(t => [t.tableId, {x:t.x,y:t.y,r:t.r,type:t.type,...tableSizeFields(t)}])),
    decor:E.items.filter(item => item.kind === 'decor'), bg:E.bg};
  if (!simWrite({layout})) return toast('Stockage local indisponible ou plein · le brouillon reste ouvert.',null,true);
  E = null; LAYOUTP = loadLayout(); assemble(); setMode('serve');
  toast('Plan fictif enregistré sur cet appareil', null);
}
