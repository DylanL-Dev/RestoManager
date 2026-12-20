'use strict';
(function(){
 let dialog=null;
 const styles=".restoKpiDialog[data-rm-kpi-detail]{--k-panel:#f5faf7;--k-line:#d8e6de;--k-muted:#49675a;--k-accent:#146549;--k-tint:#e4f2e9;--k-warn:#755414;--k-wash:#f8eed8;width:min(760px,calc(100% - 24px));padding:clamp(12px,3vw,24px);max-height:calc(100dvh - 24px);overscroll-behavior:contain}\nhtml[data-theme=\"dark\"] .restoKpiDialog[data-rm-kpi-detail]{--k-panel:#223a30;--k-line:#496959;--k-muted:#c6ddd1;--k-accent:#a8e8c8;--k-tint:#294c3c;--k-warn:#ffe0a2;--k-wash:#49371d}\n.restoKpiDialog[data-rm-kpi-detail] .restoKpiDialogHead{align-items:center;margin-bottom:12px}\n.restoKpiDialog[data-rm-kpi-detail] .restoKpiClose{display:grid;place-items:center;min-width:44px;min-height:44px}\n.restoKpiDialog[data-rm-kpi-detail] .restoKpiEyebrow{color:var(--k-accent)}\nhtml[data-theme=\"dark\"] .restoKpiDialog[data-rm-kpi-detail] .restoKpiClose{color:var(--k-accent);background:var(--k-tint);border-color:var(--k-line)}\n.restoKpiDialog[data-rm-kpi-detail] svg{width:18px;height:18px;flex:none}\n.restoKpiDialog[data-rm-kpi-detail] :is(button):focus-visible{outline:2px solid var(--k-accent);outline-offset:3px}\n.rmKpiHeading{display:flex;align-items:center;gap:7px;min-width:0}\n.rmKpiHeading h2{margin:0;overflow-wrap:anywhere}\n.rmKpiHeading svg{color:var(--k-accent)}\n.rmKpiMetrics{display:flex;flex-wrap:wrap;gap:7px;margin:0 0 14px;padding:0;list-style:none}\n.rmKpiMetric{padding:5px 9px;border-radius:8px;background:var(--k-tint);color:var(--k-accent);font-variant-numeric:tabular-nums;font-weight:700;font-size:.81rem}\n[data-rm-kpi-detail=expected] .rmKpiMetric:first-child,[data-rm-kpi-detail=occupied] .rmKpiMetric:first-child{background:var(--k-wash);color:var(--k-warn)}\n.rmKpiCards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,235px),1fr));gap:7px;list-style:none;margin:0;padding:0}\n.rmKpiReservation,.rmKpiTile{background:var(--k-panel);border:1px solid var(--k-line);border-radius:11px;padding:8px 10px;overflow-wrap:anywhere;min-width:0}\n.rmKpiReservation{display:grid;grid-template-columns:auto 1fr;gap:2px 9px;align-items:baseline}\n.rmKpiHour{font-weight:750;color:var(--k-accent);font-variant-numeric:tabular-nums}\n.rmKpiReservationMeta{grid-column:2;display:flex;flex-wrap:wrap;gap:4px 8px;color:var(--k-muted);font-size:.79rem}\n.rmKpiRoom+.rmKpiRoom{margin-top:13px}\n.rmKpiRoom h3{margin:0 0 6px;font-size:.86rem;color:var(--k-muted)}\n.rmKpiTableGrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,112px),1fr));gap:6px;list-style:none;margin:0;padding:0}\n.rmKpiTile{display:grid;gap:2px;font-size:.83rem}\n.rmKpiTableNumber{color:var(--k-accent);font-weight:800;font-variant-numeric:tabular-nums}\n.rmKpiTableInfo,.rmKpiEmpty{color:var(--k-muted)}\n@media(max-width:450px){.rmKpiMetrics{margin-bottom:10px}.rmKpiTableGrid{grid-template-columns:repeat(auto-fit,minmax(min(100%,88px),1fr))}}\n";
 const count=(value,one,many=one+'s')=>String(value)+' '+(Number(value)===1?one:many);
 const icon=name=>{const i=node('i');i.dataset.lucide=name;i.setAttribute('aria-hidden','true');return i;};
 const ascending=(a,b)=>Number(a)-Number(b);
 const chronological=(a,b)=>(a.date&&b.date?String(a.date).localeCompare(String(b.date)):0)||String(a.time||'99:99').localeCompare(String(b.time||'99:99'));
 function node(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=String(text);return e}
 function ensure(){
  if(dialog)return dialog;
  dialog=node('dialog','restoKpiDialog');
  dialog.setAttribute('aria-labelledby','restoKpiDialogTitle');
  dialog.innerHTML='<div class="restoKpiDialogHead"><div><span class="restoKpiEyebrow">DÉTAIL DU SERVICE</span><h2 id="restoKpiDialogTitle"></h2></div><button type="button" class="restoKpiClose" aria-label="Fermer">×</button></div><p class="restoKpiDialogSubtitle"></p><ul class="restoKpiRows"></ul><button type="button" class="restoKpiDone">Fermer</button>';
  document.body.append(dialog);
  dialog.querySelector('.restoKpiClose').addEventListener('click',()=>dialog.close());
  dialog.querySelector('.restoKpiDone').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('click',event=>{if(event.target===dialog)dialog.close()});
  return dialog;
 }
 function open(title,entries){
  const modal=ensure();
  modal.removeAttribute('data-rm-kpi-detail');
  modal.querySelector('.restoKpiHeadingIcon')?.remove();
  modal.querySelector('.restoKpiClose').textContent='×';
  modal.querySelector('.rmKpiStructured')?.remove();
  modal.querySelector('.restoKpiDialogSubtitle').hidden=false;
  modal.querySelector('.restoKpiRows').hidden=false;
  modal.querySelector('#restoKpiDialogTitle').textContent=title;
  const list=modal.querySelector('.restoKpiRows');
  list.replaceChildren();
  const rows=Array.isArray(entries)?entries:[];
  modal.querySelector('.restoKpiDialogSubtitle').textContent=rows.length?rows.length+' élément(s)':'Aucun élément pour ce service.';
  for(const entry of rows){list.append(node('li','restoKpiRow',entry))}
  if(!modal.open)modal.showModal();
  modal.querySelector('.restoKpiClose').focus();
 }

 function openDashboard(model){
  const modal=ensure(),{kind,title,value,glyph,rooms=[],tables=[],reservations=[]}=model;
  if(!['installed','expected','occupied','free'].includes(kind))return;
  if(!document.getElementById('rmKpiDetailStyles')){
   const style=node('style','',styles);style.id='rmKpiDetailStyles';document.head.append(style);
  }
  modal.dataset.rmKpiDetail=kind;
  const heading=modal.querySelector('#restoKpiDialogTitle');
  if(!heading.parentElement.classList.contains('rmKpiHeading')){
   const wrap=node('div','rmKpiHeading');heading.before(wrap);wrap.append(heading);
  }
  heading.textContent=title;
  heading.parentElement.querySelector('.restoKpiHeadingIcon')?.remove();
  const badge=node('span','restoKpiHeadingIcon');badge.append(icon(glyph));heading.before(badge);
  const close=modal.querySelector('.restoKpiClose');close.replaceChildren(icon('x'));
  modal.querySelector('.restoKpiDialogSubtitle').hidden=true;
  const oldList=modal.querySelector('.restoKpiRows');oldList.hidden=true;oldList.replaceChildren();
  modal.querySelector('.rmKpiStructured')?.remove();
  const body=node('div','rmKpiStructured'),metrics=node('ul','rmKpiMetrics');
  metrics.setAttribute('aria-label','Totaux de l’indicateur');
  const metric=text=>metrics.append(node('li','rmKpiMetric',text));
  if(kind==='installed'||kind==='expected'){
   metric(count(reservations.length,'réservation'));metric(count(value,'couvert'));
   if(!reservations.length)body.append(node('p','rmKpiEmpty','Aucune réservation '+(kind==='installed'?'installée.':'attendue.')));
   else {
    const list=node('ul','rmKpiCards');
    for(const row of [...reservations].sort(chronological)){
     const card=node('li','rmKpiReservation'),meta=node('div','rmKpiReservationMeta');
     const time=node('time','rmKpiHour',row.time||'—');
     if(row.time)time.dateTime=row.time;
     card.append(time,node('strong','',row.client||'Client'));
     meta.append(node('span','',count(Number(row.guests||0),'couvert')));
     if(!row.capacityRevisable&&row.tables?.length)meta.append(node('span','',row.tables.map(n=>'T'+n).join(' + ')));
     if(kind==='expected'&&row.status==='confirmed')meta.append(node('span','','Confirmé, non installé'));
     card.append(meta);list.append(card);
    }
    body.append(list);
   }
  }else{
   if(kind==='occupied')metric(count(value,'table occupée','tables occupées'));
   else {metric(count(value,'place'));metric(count(tables.length,'table libre','tables libres'));}
   const byRoom=new Map(rooms.map(room=>[room.id,[]]));
   const unknown=[];
   for(const table of tables)(byRoom.get(table.roomId)||unknown).push(table);
   const ordered=rooms.map(room=>[room.name||'Salle sans nom',byRoom.get(room.id)]);
   if(unknown.length)ordered.push(['Salle non renseignée',unknown]);
   for(const [name,items] of ordered){
    if(!items.length)continue;
    const section=node('section','rmKpiRoom'),list=node('ul','rmKpiTableGrid');
    section.append(node('h3','',name));
    for(const table of items.sort((a,b)=>ascending(a.number,b.number))){
     const item=node('li','rmKpiTile');
     item.append(node('strong','rmKpiTableNumber','T'+table.number));
     if(kind==='occupied')for(const row of table.reservations)item.append(node('span','rmKpiTableInfo',row.client||'Client'));
     else item.append(node('span','rmKpiTableInfo',count(Number(table.capacity||0),'place')));
     list.append(item);
    }
    section.append(list);body.append(section);
   }
   if(!tables.length)body.append(node('p','rmKpiEmpty',kind==='occupied'?'Aucune table occupée.':'Aucune table libre.'));
  }
  body.prepend(metrics);modal.querySelector('.restoKpiDone').before(body);
  window.lucide?.createIcons?.({nodes:[modal]});
  if(!modal.open)modal.showModal();
  close.focus();
 }
 window.RestoKpiDetails={open,openDashboard};
})();
