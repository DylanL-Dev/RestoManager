'use strict';
(function(){
const KEY='restomanager_reservations',host=document.getElementById('passages');if(!host||!window.ReservationEngine)return;
const section=document.createElement('section');section.className='quickReleasePanel';
section.innerHTML='<div class="quickReleaseHeader"><div><h2><i data-lucide="utensils"></i> Tables occupées <span id="quickReleaseCount"></span></h2><p>Consultez les heures prévues et libérez la table après le départ des clients.</p></div></div><div class="quickReleaseTools"><label>Rechercher <input id="quickReleaseSearch" type="search" placeholder="Chambre, nom, table…" autocomplete="off"></label><label>Trier par <select id="quickReleaseSort"><option value="table">Table croissante</option><option value="room">Chambre croissante</option><option value="name">Nom A → Z</option><option value="time">Installation ancienne</option></select></label></div><div id="quickReleaseUndo" role="status" aria-live="polite"></div><div id="quickReleaseList" class="quickReleaseList"></div><p id="quickReleaseFeedback" role="status" aria-live="polite"></p>';
host.parentNode.insertBefore(section,host);
const $=id=>document.getElementById(id),collator=new Intl.Collator('fr',{numeric:true,sensitivity:'base'});
function read(){if(window.RestoSharedReservations)return ReservationEngine.normalizeReservations(window.RestoSharedReservations);try{return ReservationEngine.normalizeReservations(JSON.parse(localStorage.getItem(KEY)||'[]'))}catch{return []}}
// Never pin occupied tables to "yesterday" at 00:00–00:59. A party remains
// installed until released, even when its reservation date is older than today.
function occupiedRows(rows){return rows.filter(r=>r.status==='seated')}
function parisDate(){
 const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
 const d=Object.fromEntries(parts.filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));
 return d.year+'-'+d.month+'-'+d.day;
}
let lastUndo=null;
const pendingReleases=new Set();
const connectedService=()=>Boolean(document.getElementById('integrationGate'));
const canRelease=()=>!connectedService()||window.RestoSupabaseReady===true;
const matchesTables=(actual,expected)=>Array.isArray(expected)&&actual.length===expected.length&&
 actual.every(number=>expected.includes(number));
function sharedContext(){
 const {restaurantId,userId}=window.RestoNotificationContext||{};
 if(!restaurantId||!userId||window.RestoExpressSnapshotRestaurantId!==restaurantId)return null;
 return JSON.stringify([restaurantId,userId]);
}
const supportsUndo=()=>window.RestoServiceCapabilities?.quick_release===1&&typeof window.RestoCommitSharedQuickRelease==='function';
async function releaseShared({reservationId,tables}){
 if(!canRelease()||navigator.onLine===false)throw Error('Synchronisation indisponible. Attendez la reconnexion avant de libérer cette table.');
 const all=read(),previous=all.find(row=>row.id===reservationId&&row.status==='seated');
 if(!previous||!matchesTables(previous.tables,tables))throw Error('Ce client n’est plus installé sur ces tables. Vérifiez le plan.');
 const transition=ReservationEngine.transition(previous,'released',new Date().toISOString(),all);
 if(!transition.valid)throw Error(transition.error);
 if(!supportsUndo()){
  await window.RestoChangeSharedStatus(previous,'released');
  return null;
 }
 const context=sharedContext();
 if(!context)throw Error('Le contexte du service a changé.');
 const args={reservationId,tableIds:previous.tableIds,version:previous.editVersion};
 const version=await window.RestoCommitSharedQuickRelease(args);
 return async()=>{
  if(context!==sharedContext()||!canRelease())throw Error('Le contexte du service a changé.');
  await window.RestoCommitSharedQuickRelease({...args,version,undo:true});
 };
}
window.RestoQuickRelease=Object.freeze({supportsUndo,releaseShared});
function room(r){return String(r.hotelRoom||r.room||r.roomNumber||r.chambre||r.chambreNumber||'').trim()}
function el(tag,cls,content){const e=document.createElement(tag);if(cls)e.className=cls;if(content!=null)e.textContent=content;return e}
function render(){
 const q=$('quickReleaseSearch').value.trim().toLocaleLowerCase('fr'),sort=$('quickReleaseSort').value;
 const list=occupiedRows(read());
 list.sort((a,b)=>sort==='room'?collator.compare(room(a)||'999999',room(b)||'999999')||collator.compare(a.client,b.client):sort==='name'?collator.compare(a.client,b.client):sort==='time'?collator.compare(a.seatedAt||a.time,b.seatedAt||b.time):collator.compare(String((a.tables||[])[0]||''),String((b.tables||[])[0]||'')));
 $('quickReleaseCount').textContent=list.length;
 const container=$('quickReleaseList');container.replaceChildren();
 const shown=list.filter(r=>[r.client,room(r),(r.tables||[]).join(' '),r.time].join(' ').toLocaleLowerCase('fr').includes(q));
 if(!shown.length){container.append(el('p','quickReleaseEmpty',list.length?'Aucun client ne correspond à la recherche.':'Aucune table occupée actuellement.'));return}
 for(const r of shown){
  const row=el('article','quickReleaseRow'),info=el('div','quickReleaseInfo'),top=el('strong','', 'Table '+(r.tables||[]).join(' + ')),sub=el('span','',r.client+(room(r)?' · Chambre '+room(r):'')+' · '+r.guests+' pers. · '+r.time+(r.date!==parisDate()?' · Réservation du '+r.date.slice(8,10)+'/'+r.date.slice(5,7):''));
  const start=r.seatedAt?new Date(r.seatedAt):new Date(r.date+'T'+r.time+':00');
  const validStart=!Number.isNaN(start.getTime());
  const mins=Number(r.duration)||ReservationEngine.getDefaultDuration();
  const end=validStart?new Date(start.getTime()+mins*60000):null;
  const format=d=>d.toLocaleTimeString('fr-FR',{timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit'});
  const timing=el('span','quickReleaseTiming',validStart?'Installés à '+format(start)+' · Fin prévue '+format(end):'Horaire à vérifier');
  const overdue=end&&Date.now()>end.getTime();
  const state=el('span','quickReleaseStatus '+(overdue?'quickReleaseStatusOverdue':'quickReleaseStatusOccupied'),overdue?'Fin prévue dépassée':'Occupée');
  info.append(top,sub,timing,state);const btn=el('button','quickReleaseButton','Libérer');btn.type='button';btn.setAttribute('aria-label','Libérer la table '+(r.tables||[]).join(' et ')+' de '+r.client);
  btn.disabled=pendingReleases.has(r.id)||!canRelease();
  if(!canRelease())btn.title='Synchronisation indisponible : libération momentanément bloquée';
  btn.addEventListener('click',()=>release(r.id));
  const edit=el('button','quickReleaseEdit','Modifier');edit.type='button';edit.setAttribute('aria-label','Modifier la table et la durée de '+r.client);
  edit.addEventListener('click',()=>openQuickEdit(r.id));
  const actions=el('div','quickReleaseActions');if(!window.RestoSharedReservations)actions.append(edit);actions.append(btn);row.append(info,actions);container.append(row);
 }
}

function openQuickEdit(id){
 const current=read().find(r=>r.id===id&&r.status==='seated');if(!current)return;
 document.getElementById('quickEditOverlay')?.remove();
 const overlay=el('div','quickEditOverlay'),panel=el('section','quickEditPanel');
 panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-label','Modifier la table et la durée');
 const heading=el('h2','','Modifier l’installation');
 const subtitle=el('p','',current.client+' · '+current.guests+' personne(s)');
 const tableLabel=el('label','','Table');const tableSelect=el('select');
 const plan=TableStore.get();for(const t of plan.tables){const option=el('option','', 'Table '+t.number+' · '+t.capacity+' places');option.value=String(t.number);tableSelect.append(option)}
 if(current.tables.length===1)tableSelect.value=String(current.tables[0]);
 else{const option=el('option','','Fusion actuelle : '+current.tables.join(' + '));option.value=current.tables.join(',');tableSelect.prepend(option);tableSelect.value=option.value}
 tableLabel.append(tableSelect);
 const durationLabel=el('label','','Durée prévue');const durationSelect=el('select');
 for(const mins of [30,45,60,75,90,105,120,150,180]){const option=el('option','',mins%60?Math.floor(mins/60)+' h '+String(mins%60).padStart(2,'0'):mins/60+' h');option.value=String(mins);durationSelect.append(option)}
 if(![30,45,60,75,90,105,120,150,180].includes(Number(current.duration))){const option=el('option','',current.duration+' min (actuelle)');option.value=String(current.duration);durationSelect.append(option)}
 durationSelect.value=String(current.duration);
 durationLabel.append(durationSelect);
 const hint=el('p','quickEditHint');const start=current.seatedAt?new Date(current.seatedAt):null;
 function preview(){if(start&&!Number.isNaN(start.getTime())){const end=new Date(start.getTime()+Number(durationSelect.value)*60000);hint.textContent='Fin prévue : '+end.toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})+' · La table reste occupée jusqu’à sa libération.'}else hint.textContent='La table reste occupée jusqu’à sa libération.'}
 durationSelect.addEventListener('change',preview);preview();
 const error=el('p','quickEditError');error.setAttribute('role','alert');
 const controls=el('div','quickEditControls'),cancel=el('button','','Annuler'),save=el('button','','Enregistrer');
 cancel.type='button';save.type='button';save.className='quickEditSave';
 const opener=typeof document!=='undefined'?document.activeElement:null;
 function close(){overlay.remove();if(opener&&typeof opener.focus==='function'&&opener.isConnected!==false)opener.focus()}
 // RM-DESIGN-01 (A11Y-1): Escape ferme, Tab reste dans la boîte de dialogue, le focus revient au déclencheur.
 overlay.addEventListener('keydown',e=>{
  if(e.key==='Escape'){e.preventDefault();close();return}
  if(e.key!=='Tab'||typeof panel.querySelectorAll!=='function')return;
  const items=[...panel.querySelectorAll('select,button')].filter(n=>!n.disabled);if(!items.length)return;
  const first=items[0],last=items[items.length-1];
  if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}
  else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}
 });
 cancel.addEventListener('click',close);
 overlay.addEventListener('click',e=>{if(e.target===overlay)close()});
 save.addEventListener('click',()=>{
  const all=read(),index=all.findIndex(r=>r.id===id&&r.status==='seated');if(index<0){error.textContent='Installation introuvable.';return}
  const previous=all[index],tables=tableSelect.value.split(',').map(Number),duration=Number(durationSelect.value);
  const candidate={...previous,tables,duration};
  const capacity=tables.reduce((n,number)=>n+(plan.tables.find(t=>t.number===number)?.capacity||0),0);
  if(capacity<previous.guests){error.textContent='Capacité insuffisante pour '+previous.guests+' personne(s).';return}
  const validation=ReservationEngine.validate(candidate,all,id);
  if(!validation.valid){error.textContent=validation.errors.join(' ');return}
  const occupied=all.find(r=>r.id!==id&&r.status==='seated'&&r.tables.some(t=>tables.includes(t)));
  if(occupied){error.textContent='Cette table est encore occupée par '+occupied.client+'.';return}
  all[index]=candidate;
  try{localStorage.setItem(KEY,JSON.stringify(all))}catch(e){error.textContent='Enregistrement impossible : '+e.message;return}
  close();$('quickReleaseFeedback').textContent='✓ Table et durée mises à jour pour '+previous.client+'.';window.dispatchEvent(new Event('restomanager:v3-change'));render();
 });
 controls.append(cancel,save);panel.append(heading,subtitle,tableLabel,durationLabel,hint,error,controls);overlay.append(panel);document.body.append(overlay);tableSelect.focus();
}
async function release(id){
 if(pendingReleases.has(id))return;
 if(!canRelease()){$('quickReleaseFeedback').textContent='Synchronisation indisponible. Attendez la reconnexion avant de libérer cette table.';render();return}
 pendingReleases.add(id);render();
 try{
 const all=read(),index=all.findIndex(r=>r.id===id&&r.status==='seated');if(index<0){render();return}
 const previous=all[index];
 if(window.RestoSharedReservations){
  try{
   const undo=await releaseShared({reservationId:id,tables:previous.tables});
   $('quickReleaseFeedback').textContent='Table '+previous.tables.join(' + ')+' libérée.';
   if(undo){
    const status=$('quickReleaseUndo'),button=el('button','quickReleaseUndoButton','Annuler');
    button.type='button';
    button.addEventListener('click',async()=>{
     button.disabled=true;
     try{await undo();status.textContent='Libération annulée.';}
     catch(error){status.textContent=error.message;}
    });
    status.replaceChildren(button);
    setTimeout(()=>button.remove(),8000);
   }
  }catch(error){$('quickReleaseFeedback').textContent=error.message}
  return;
 }
 const transition=ReservationEngine.transition(previous,'released',new Date().toISOString(),all);
 if(!transition.valid){$('quickReleaseFeedback').textContent=transition.error;return}
 all[index]=transition.reservation;
 try{localStorage.setItem(KEY,JSON.stringify(all))}catch(e){$('quickReleaseFeedback').textContent='Enregistrement impossible : '+e.message;return}
 lastUndo={id,previous,releasedAt:transition.reservation.updatedAt};
 const undo=$('quickReleaseUndo');undo.replaceChildren();
 const msg=el('span','','Table '+(previous.tables||[]).join(' + ')+' libérée. ');
 const button=el('button','quickReleaseUndoButton','Annuler');button.type='button';button.addEventListener('click',()=>{
  if(!lastUndo||lastUndo.id!==id)return;
  const current=read(),i=current.findIndex(r=>r.id===id&&r.status==='released'&&r.updatedAt===lastUndo.releasedAt);
  if(i<0){undo.textContent='Annulation impossible : le passage a été modifié.';return}
  const conflict=current.some(r=>r.id!==id&&r.status==='seated'&&r.tables.some(t=>lastUndo.previous.tables.includes(t)));
  if(conflict){undo.textContent='Impossible : cette table a été réoccupée.';return}
  current[i]=lastUndo.previous;localStorage.setItem(KEY,JSON.stringify(current));lastUndo=null;undo.textContent='Libération annulée.';window.dispatchEvent(new Event('restomanager:v3-change'));render();
 });undo.append(msg,button);
 $('quickReleaseFeedback').textContent='';
 window.dispatchEvent(new Event('restomanager:v3-change'));render();
 }finally{pendingReleases.delete(id);render();}
}
$('quickReleaseSearch').addEventListener('input',render);$('quickReleaseSort').addEventListener('change',render);
window.addEventListener('restomanager:v3-change',render);window.addEventListener('restomanager:connection-state',render);
window.addEventListener('restomanager:supabase-snapshot',render);
window.addEventListener('focus',render);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)render()});
window.addEventListener('storage',event=>{if(event.key===KEY)render()});
setInterval(render,60000);
render();
})();
