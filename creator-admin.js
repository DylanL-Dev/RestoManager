// RM-019.1 — private Creator assistance centre, using the existing report contract.
import {createLucideIcon} from './creator-lucide.js?v=20261124-rm0203';

const statuses={new:'Nouveau',reviewing:'En cours',resolved:'Résolu'};
const kinds={bug:'Incident',question:'Assistance',suggestion:'Suggestion'};
const origins={fb_admin:'Restaurant',reception:'Réception'};
const screens={administration:'Gestion',management:'Gestion',reservations:'Réservations',
 tables:'Tables',passages:'Passage',rush:'Coup de feu','live-floor':'Live Floor',reception:'Réception'};
const statusFilters=[['open','À traiter'],['all','Tous'],['new','Nouveaux'],['reviewing','En cours'],['resolved','Résolus']];
const dateFormat=new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Paris'});
const fold=value=>String(value??'').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('fr-FR').replaceAll('œ','oe').replaceAll('’',"'");
const labelFor=(labels,key,fallback)=>Object.hasOwn(labels,key)?labels[key]:fallback;
const originFor=item=>labelFor(origins,item.submitted_role,'Origine non renseignée');
const kindFor=item=>labelFor(kinds,item.kind,'Type non renseigné');
const screenFor=item=>labelFor(screens,item.screen,item.screen||'Écran non renseigné');
const urgentOpen=item=>item.severity==='urgent'&&item.status!=='resolved';

function element(tag,klass,text){
 const node=document.createElement(tag);
 if(klass)node.className=klass;
 if(text!==undefined)node.textContent=text;
 return node;
}

function withIcon(node,name){
 const icon=createLucideIcon(name,17);
 if(icon){
  node.dataset.rm0202Icon=name;
  icon.setAttribute('aria-hidden','true');node.prepend(icon);
 }
 return node;
}

function button(label,klass,icon){
 const node=element('button',klass,label);
 node.type='button';
 return icon?withIcon(node,icon):node;
}

function timeFor(stamp){
 const parsed=stamp?new Date(stamp):null;
 if(!parsed||!Number.isFinite(parsed.getTime()))return element('span','','Date non renseignée');
 const time=element('time','',dateFormat.format(parsed));
 time.dateTime=parsed.toISOString();
 return time;
}

function options(select,entries){
 select.replaceChildren(...entries.map(([value,label])=>new Option(label,value)));
}

export function installOwnerInbox({client}){
 const root=document.getElementById('ownerInbox');
 if(!root)return;
 const compact=window.matchMedia('(max-width: 979px)');
 const phone=window.matchMedia('(max-width: 540px)');
 let busy=false,loaded=false,filter='open',urgentOnly=false;
 let selectedId=null,reports=[],names=new Map(),saving=false;
 const cards=new Map();
 const venueFor=item=>names.get(item.restaurant_id)||(item.restaurant_id?'Établissement non identifié':'Établissement non renseigné');

 const header=element('div','ownerSupportHeader');
 const scope=element('p','ownerSupportScope','Les 200 derniers signalements reçus');
 const refresh=button('Actualiser','ownerSupportButton','refresh-cw');
 refresh.id='ownerRefreshReports';
 header.append(scope,refresh);

 const stats=element('div','ownerSupportStats');
 const metrics=[
  {id:'ownerSupportOpen',label:'À traiter',icon:'inbox',count:()=>reports.filter(r=>r.status!=='resolved').length},
  {id:'ownerSupportUrgent',label:'Urgences ouvertes',icon:'flag',count:()=>reports.filter(urgentOpen).length},
  {id:'ownerSupportResolved',label:'Résolus',icon:'check',count:()=>reports.filter(r=>r.status==='resolved').length}
 ];
 for(const metric of metrics){
  const card=element('div','ownerSupportStat');
  card.dataset.metric=metric.id;
  metric.output=element('strong','','—');
  metric.output.id=metric.id;
  card.append(withIcon(element('span','ownerSupportStatLabel',metric.label),metric.icon),metric.output);
  stats.append(card);
 }

 const toolbox=element('div','ownerSupportToolbox');
 const toolbar=element('div','ownerSupportToolbar');
 const search=element('input');
 search.type='search';search.id='ownerReportSearch';search.autocomplete='off';
 search.placeholder='Sujet, établissement, écran…';
 search.setAttribute('aria-controls','ownerSupportQueue');
 const searchLabel=element('label','ownerSupportField ownerSupportSearch');
 const searchBox=withIcon(element('span','ownerSupportSearchBox'),'search');
 searchBox.append(search);
 searchLabel.append(element('strong','','Rechercher un signalement'),searchBox);
 const urgent=button('Urgences uniquement','ownerSupportButton ownerSupportUrgentToggle','flag');
 urgent.id='ownerReportUrgentOnly';
 urgent.setAttribute('aria-pressed','false');
 toolbar.append(searchLabel,urgent);

 const refinement=element('details','ownerSupportRefinement');
 const refinementLabel=element('summary','ownerSupportRefinementLabel','Établissement, origine et type');
 const activeFilters=element('span','ownerSupportRefinementCount');
 refinementLabel.append(activeFilters);
 const advanced=element('div','ownerSupportRefine');
 refinement.append(refinementLabel,advanced);
 refinement.open=!phone.matches;
 phone.addEventListener('change',()=>{refinement.open=!phone.matches;});
 const selectFilter=(id,label,entries)=>{
  const field=element('label','ownerSupportField');
  const select=element('select');
  select.id=id;
  select.setAttribute('aria-controls','ownerSupportQueue');
  options(select,entries);
  field.append(element('span','',label),select);
  advanced.append(field);
  select.addEventListener('change',render);
  return select;
 };
 const allVenues=['','Tous les établissements'];
 const venue=selectFilter('ownerReportVenue','Établissement',[allVenues]);
 const origin=selectFilter('ownerReportOrigin','Origine',[['','Toutes'],...Object.entries(origins)]);
 const kind=selectFilter('ownerReportKind','Type',[['','Tous'],...Object.entries(kinds)]);
 const reset=button('Réinitialiser les filtres','ownerSupportReset');
 reset.addEventListener('click',()=>{
  search.value=venue.value=origin.value=kind.value='';
  filter='open';urgentOnly=false;
  render();
  search.focus();
 });

 const filters=element('div','ownerReportFilters');
 filters.setAttribute('role','group');
 filters.setAttribute('aria-label','Filtrer les signalements par statut');
 const filterButtons=new Map();
 for(const [value,label] of statusFilters){
  const control=button(label,'ownerReportFilter');
  control.setAttribute('aria-controls','ownerSupportQueue');
  control.addEventListener('click',()=>{filter=value;render();});
  filters.append(control);
  filterButtons.set(value,control);
 }
 toolbox.append(toolbar,refinement,filters,reset);

 const summary=element('p','ownerSupportFeedback');
 summary.id='ownerReportsFeedback';summary.setAttribute('role','status');
 const warning=element('p','ownerSupportNotice');
 warning.setAttribute('role','status');warning.hidden=true;
 const actionFeedback=element('p','ownerSupportActionFeedback');
 actionFeedback.id='ownerSupportActionFeedback';actionFeedback.setAttribute('role','status');

 const workspace=element('div','ownerSupportWorkspace');
 const queuePanel=element('section','ownerSupportQueuePanel');
 queuePanel.setAttribute('aria-labelledby','ownerSupportQueueTitle');
 const queueHeader=element('div','ownerSupportQueueHeader');
 const queueTitle=element('h2','','Signalements');
 queueTitle.id='ownerSupportQueueTitle';queueTitle.tabIndex=-1;
 queueHeader.append(queueTitle);
 const queue=element('div','ownerSupportQueue');
 queue.id='ownerSupportQueue';
 queuePanel.append(queueHeader,queue);
 const detail=element('section','ownerSupportDetail');
 detail.id='ownerSupportDetail';detail.setAttribute('aria-label','Fiche du signalement');
 workspace.append(queuePanel,detail);
 root.classList.add('ownerSupport');
 root.replaceChildren(header,stats,toolbox,summary,warning,actionFeedback,workspace);

 function matches(item,terms){
  if(!(filter==='all'||(filter==='open'?item.status!=='resolved':item.status===filter)))return false;
  if(urgentOnly&&item.severity!=='urgent')return false;
  if(venue.value&&item.restaurant_id!==venue.value)return false;
  if(origin.value&&item.submitted_role!==origin.value)return false;
  if(kind.value&&item.kind!==kind.value)return false;
  if(!terms.length)return true;
  const text=fold([item.title,item.description,item.id,item.restaurant_id,venueFor(item),originFor(item),
   kindFor(item),screenFor(item),item.screen,item.reply_contact].join(' '));
  return terms.every(term=>text.includes(term));
 }

 function badge(label,tone){
  const node=element('span','ownerSupportBadge',label);
  node.dataset.tone=tone;
  return node;
 }

 function statusBadge(item){
  return badge(labelFor(statuses,item.status,'Statut inconnu'),labelFor(statuses,item.status,null)?item.status:'neutral');
 }

 function empty(title,message,icon){
  const block=element('div','ownerSupportEmpty');
  block.append(withIcon(element('span','ownerSupportEmptyIcon'),icon),element('h3','',title));
  if(message)block.append(element('p','',message));
  return block;
 }

 function announceAction(message,error=false,id=''){
  actionFeedback.textContent=message;
  actionFeedback.dataset.error=String(error);
  actionFeedback.dataset.ticket=id;
  showStatusFeedback(detail.querySelector('.ownerStatusFeedback'));
 }

 function showStatusFeedback(node){
  const inDetail=Boolean(node&&actionFeedback.dataset.ticket===selectedId);
  actionFeedback.toggleAttribute('data-in-detail',inDetail);
  if(!node)return;
  node.textContent=inDetail?actionFeedback.textContent:'';
  node.dataset.error=actionFeedback.dataset.error;
 }

 function selectTicket(item,focusDetail=false){
  selectedId=item?.id??null;
  for(const [id,card] of cards)card.setAttribute('aria-pressed',String(id===selectedId));
  renderDetail(item);
  if(focusDetail)detail.querySelector('h2')?.focus();
 }

 function renderDetail(item){
  detail.replaceChildren();
  detail.hidden=!item;
  if(!item){showStatusFeedback(null);return;}
  const back=button('Retour aux signalements','ownerSupportButton ownerSupportBack','arrow-left');
  back.addEventListener('click',()=>cards.get(item.id)?.focus());
  const top=element('div','ownerSupportDetailTop');
  const badges=element('div','ownerSupportBadges');
  badges.append(badge(kindFor(item),'neutral'));
  if(item.severity==='urgent')badges.append(withIcon(badge('Urgent · service bloqué','urgent'),'flag'));
  badges.append(statusBadge(item));
  const title=element('h2','ownerSupportDetailTitle',item.title||'Signalement sans objet');
  title.tabIndex=-1;
  top.append(back,badges,title);
  const meta=element('dl','ownerSupportMeta');
  const fact=(label,value)=>{
   const row=element('div');
   row.append(element('dt','',label));
   const entry=element('dd');
   if(typeof value==='string')entry.textContent=value;
   else entry.append(value);
   row.append(entry);meta.append(row);
  };
  fact('Établissement',venueFor(item));
  if(item.restaurant_id&&!names.get(item.restaurant_id))fact('Identifiant de l’établissement',item.restaurant_id);
  fact('Origine',originFor(item));
  fact('Écran concerné',screenFor(item));
  fact('Reçu le',timeFor(item.created_at));
  if(item.reply_contact)fact('Contact communiqué',item.reply_contact);
  fact('Référence',item.id);
  const message=element('div','ownerSupportDescription');
  message.append(element('h3','','Message reçu'),element('p','ownerSupportMessage',item.description||'Aucune description.'));

  const statusBox=element('div','ownerSupportChange');
  statusBox.append(element('h3','','Suivi du signalement'));
  const field=element('label','ownerSupportField');
  const selector=element('select');
  selector.id='ownerStatus_'+item.id;
  options(selector,Object.entries(statuses));
  if(!Object.hasOwn(statuses,item.status))selector.add(new Option('Statut inconnu',item.status));
  selector.value=item.status;
  selector.disabled=saving||busy;
  field.append(element('span','','Statut'),selector);
  const feedback=element('p','ownerStatusFeedback');
  showStatusFeedback(feedback);
  statusBox.append(field,feedback);
  selector.addEventListener('change',()=>void saveStatus(item,selector));
  detail.append(top,meta,message,statusBox);
 }

 async function saveStatus(item,selector){
  const old=item.status,next=selector.value;
  if(saving||busy||next===old||!Object.hasOwn(statuses,next))return;
  const hadFocus=document.activeElement===selector;
  saving=true;selector.disabled=true;refresh.disabled=true;
  announceAction('Enregistrement du statut…',false,item.id);
  let saved=false;
  try{
   const {data,error}=await client.from('platform_reports').update({status:next}).eq('id',item.id).eq('status',old)
    .select('id,status').maybeSingle();
   if(error)throw error;
   if(data?.id!==item.id||data.status!==next){
    announceAction('Le statut a pu changer. Actualisez le signalement avant de réessayer.',true,item.id);
    return;
   }
   item.status=next;
   saved=true;
   announceAction('Statut enregistré · '+statuses[next],false,item.id);
   window.dispatchEvent(new Event('restomanager:root-reports-updated'));
  }catch{
   announceAction('La modification a échoué. Le statut précédent est conservé. Réessayez.',true,item.id);
  }finally{
   saving=false;refresh.disabled=busy;
   if(saved)render();
   else selector.value=old;
   const current=detail.querySelector('select');
   if(current)current.disabled=busy;
   if(hadFocus&&document.activeElement===document.body){
    (selectedId===item.id&&current?current:queueTitle).focus();
   }
  }
 }

 function ticketCard(item){
  const card=button('','ownerSupportRow');
  card.setAttribute('aria-controls','ownerSupportDetail');
  const header=element('span','ownerSupportTicketHeading');
  header.append(element('strong','ownerSupportTicketTitle',item.title||'Signalement sans objet'),timeFor(item.created_at));
  const context=element('span','ownerSupportTicketContext');
  context.append(element('strong','',venueFor(item)),element('span','',originFor(item)));
  const tags=element('span','ownerSupportBadges');
  tags.append(badge(kindFor(item),'neutral'));
  if(item.severity==='urgent')tags.append(withIcon(badge('Urgent','urgent'),'flag'));
  tags.append(statusBadge(item));
  card.append(header,context,tags);
  card.addEventListener('click',()=>selectTicket(item,compact.matches));
  cards.set(item.id,card);
  return card;
 }

 function render(){
  const terms=fold(search.value.trim()).split(/\s+/).filter(Boolean);
  for(const [key,control] of filterButtons)control.setAttribute('aria-pressed',String(filter===key));
  urgent.setAttribute('aria-pressed',String(urgentOnly));
  const refinementCount=[venue.value,origin.value,kind.value].filter(Boolean).length;
  activeFilters.textContent=refinementCount?' · '+refinementCount+' actif'+(refinementCount===1?'':'s'):'';
  const filtered=terms.length||venue.value||origin.value||kind.value||urgentOnly||filter!=='open';
  reset.hidden=!filtered;
  for(const metric of metrics)metric.output.textContent=loaded?metric.count():'—';
  if(!loaded)return;
  const results=reports.filter(item=>matches(item,terms));
  const priorities=results.filter(urgentOpen);
  const remaining=results.filter(item=>!urgentOpen(item));
  const selected=results.find(item=>item.id===selectedId)??priorities[0]??remaining[0];
  queue.replaceChildren();cards.clear();
  const total=reports.length+' signalement'+(reports.length===1?' chargé':'s chargés');
  summary.textContent=total+' · '+results.length+' résultat'+(results.length===1?'':'s');
  if(!reports.length)queue.append(empty(filter==='open'?'Aucun signalement à traiter':'Aucun signalement dans cette catégorie',
   'Les équipes n’ont encore envoyé aucun signalement.','inbox'));
  else if(!results.length){
   queue.append(filtered?empty('Aucun résultat','Essayez une autre recherche ou réinitialisez les filtres.','search'):
    empty('Aucun signalement à traiter','Consultez les signalements résolus dans le filtre Tous.','check'));
  }else{
   if(priorities.length)queue.append(element('h3','ownerSupportQueueGroup ownerSupportQueueUrgent','Urgences à traiter'),...priorities.map(ticketCard));
   if(remaining.length){
    if(priorities.length)queue.append(element('h3','ownerSupportQueueGroup','Autres signalements'));
    queue.append(...remaining.map(ticketCard));
   }
  }
  selectTicket(selected);
 }

 function refreshVenueOptions(){
  const current=venue.value;
  const ids=new Set(reports.map(item=>item.restaurant_id).filter(Boolean));
  const locations=[...ids].map(id=>[id,names.get(id)||'Établissement non identifié · '+id]);
  locations.sort((a,b)=>a[1].localeCompare(b[1],'fr'));
  options(venue,[allVenues,...locations]);
  if(ids.has(current))venue.value=current;
 }

 async function refreshReports(){
  if(busy||saving)return;
  const retryFocus=document.activeElement===refresh||queue.contains(document.activeElement);
  busy=true;refresh.disabled=true;
  queuePanel.setAttribute('aria-busy','true');
  if(detail.querySelector('select'))detail.querySelector('select').disabled=true;
  warning.hidden=true;
  summary.textContent='Chargement des signalements…';
  announceAction('');
  try{
   const [reportResult,venueResult]=await Promise.allSettled([
    (async()=>client.from('platform_reports')
     .select('id,restaurant_id,submitted_role,kind,severity,title,description,reply_contact,screen,status,created_at')
     .order('created_at',{ascending:false}).limit(200))(),
    (async()=>client.from('restaurants').select('id,name'))()
   ]);
   if(reportResult.status!=='fulfilled'||reportResult.value.error||!Array.isArray(reportResult.value.data))throw Error();
   reports=reportResult.value.data;
   const directoryMissing=venueResult.status!=='fulfilled'||Boolean(venueResult.value.error)||!Array.isArray(venueResult.value.data);
   names=new Map(directoryMissing?[]:venueResult.value.data.map(row=>[row.id,row.name]));
   loaded=true;
   refreshVenueOptions();
   if(directoryMissing){
    warning.hidden=false;
    warning.textContent='Le nom de certains établissements est indisponible. Leurs identifiants restent visibles dans les fiches.';
   }
  }catch{
   loaded=false;reports=[];names.clear();
   const problem=empty('Chargement impossible','Vérifiez la connexion, puis réessayez.','info');
   const retry=button('Réessayer','ownerSupportButton','refresh-cw');
   retry.addEventListener('click',()=>void refreshReports());
   problem.append(retry);queue.replaceChildren(problem);cards.clear();
   selectTicket(null);
   summary.textContent='Impossible de charger les signalements.';
  }finally{
   busy=false;refresh.disabled=false;
   queuePanel.removeAttribute('aria-busy');
   toolbox.hidden=!loaded;
   render();
   if(retryFocus&&document.activeElement===document.body){
    (loaded?refresh:queue.querySelector('button'))?.focus();
   }
  }
 }

 search.addEventListener('input',render);
 urgent.addEventListener('click',()=>{urgentOnly=!urgentOnly;render();});
 refresh.addEventListener('click',()=>void refreshReports());
 toolbox.hidden=true;
 render();
 void refreshReports();
}
