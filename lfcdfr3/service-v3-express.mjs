import {PASSAGE_MAX_GUESTS,allowsExpressSimulation,assignedRoom,belongsToService,findServiceRecords,isWaiting,serviceArrivals,liveSnapshot,parisTime,passageService,roomViews,serviceFrame,serviceIndicators,tableStatus} from '../service-v3-express-data.mjs?v=2027.4-ops051-lf3-rm05c1-recux2-lf382-rm384r2-lf405-claim1';
import {createLiveAdapter} from '../placement-express-adapter.mjs?v=2027.4-ops051-passage1-rm05c1-rm384r2-lf405-claim1';
import {hasMentions,readGuestMentions} from '../ui/live-floor/lf-guest-mentions.mjs?v=rm05b-lf382-mentions2';
import {badgesHTML} from '../ui/live-floor/lf-guest-mentions-ui.mjs?v=rm05b-lf382';

const icon=name=>`<i data-lucide="${name}" aria-hidden="true"></i>`;
const symbols=()=>window.lucide?.createIcons();
const labelFor=row=>[row.hotelRoom?`Ch. ${row.hotelRoom}`:'',row.client].filter(Boolean).join(' · ')||'Sans nom';
const covers=count=>`${count} couvert${count===1?'':'s'}`;
const numbersOf=table=>table.numbers??[table.number];
const groupKey=table=>numbersOf(table).join(',');
const tableLabel=numbers=>numbers.map(number=>'T'+number).join(' + ');
const parseTables=key=>key.split(',').map(Number);

function element(tag,text='',className=''){
 const node=document.createElement(tag);
 node.textContent=text;
 if(className)node.className=className;
 return node;
}

function appendGuestBadges(container,row,tag){
 const {mentions}=readGuestMentions(row);
 if(!hasMentions(mentions)){
  if(row.allergies)container.append(element(tag,`Allergie : ${row.allergies}`,'rmExpressAllergy'));
  return;
 }
 if(!document.getElementById('rmLiveFloorGuestStyles')){
  const css=document.createElement('link');css.id='rmLiveFloorGuestStyles';css.rel='stylesheet';
  css.href=new URL('../ui/live-floor/lf-final.css?v=rm05b-lf382',import.meta.url);document.head.append(css);
 }
 const badges=element('div','','lfx-root');
 badges.innerHTML=badgesHTML(mentions,{allergy:row.allergies,compact:tag==='small'});
 container.append(badges);
}

function button(label,action,value){
 const node=element('button',label);
 node.type='button';node.dataset.action=action;
 if(value!==undefined){node.dataset.value=value;node.dataset.focusKey=`${action}-${value}`;}
 return node;
}

export function mountExpress(main,readPlan,{employee}={}){
 const simulationAllowed=!employee&&allowsExpressSimulation(window);
 const launch=button('','open');launch.className='rmExpressLaunch';launch.hidden=true;
 launch.innerHTML=`${icon('zap')}<span>Mode Coup de feu</span>`;
 launch.title='Ouvrir le Mode Coup de feu';
 launch.setAttribute('aria-controls','rmExpress');launch.setAttribute('aria-expanded','false');
 const root=element('section','','rmExpress');root.id='rmExpress';root.hidden=true;
 root.setAttribute('aria-labelledby','rmExpressTitle');
 root.innerHTML=`
  <header class="rmExpressHead">
   <h1 id="rmExpressTitle" tabindex="-1">${icon('zap')} Coup de feu</h1>
   <div class="rmExpressActions"><span data-sync></span><button type="button" data-action="close">Mode complet</button></div>
  </header>
  <div class="rmExpressAccess">
   <p data-access></p>${simulationAllowed?'<button type="button" data-action="simulation">Simuler un service</button>':''}
  </div>
  <div class="rmExpressSearch">
   <label>${icon('search')}<span class="rmExpressVisuallyHidden">Nom, chambre ou table</span><input type="search" placeholder="Nom, chambre ou table" autocomplete="off"></label>
   <button type="button" class="rmExpressPrimary" data-action="passage" aria-label="Passage">${icon('plus')}<span>Passage</span></button>
  </div>
  <div class="rmExpressMetrics" aria-label="Affluence du service">
   <span>${icon('calendar-clock')}<span data-arrival-metric></span></span>
   <span>${icon('activity')}<span data-charge-metric></span></span>
   <span>${icon('circle-help')}<span data-check-metric></span></span>
  </div>
  <p class="rmExpressAlert" data-priority hidden></p>
  <div class="rmExpressRoomTabs" role="group" aria-label="Filtrer les tables par salle" aria-controls="rmExpressFloor" hidden></div>
  <p class="rmExpressFeedback" role="status" data-feedback></p>
  <div class="rmExpressColumns">
   <div class="rmExpressStack" data-arrival-stack>
    <section class="rmExpressPanel" data-handoffs hidden><h2>${icon('users')} À reprendre</h2><div data-handoff-list></div></section>
    <section class="rmExpressPanel"><h2 data-list-title tabindex="-1">Arrivées</h2><p class="rmExpressLiveArrivals" data-live-arrivals></p><button type="button" data-action="other-dates" aria-pressed="false" hidden>Inclure les autres services et dates</button><div data-arrivals></div></section>
   </div>
   <div class="rmExpressStack" data-workspace>
    <section class="rmExpressPanel" data-reservation aria-label="Fiche Coup de feu">
     <div class="rmExpressSheetControls" data-sheet-controls hidden>
      <button type="button" class="rmExpressSheetClose" data-action="dismiss-sheet" aria-label="Fermer la fiche" title="Fermer la fiche">${icon('x')}</button>
     </div>
     <div data-booking></div>
     <section data-installed-editor hidden aria-label="Modifier l’installation">
      <div class="rmExpressFields">
       <label>Nom (facultatif)<input data-edit-name maxlength="120" autocomplete="off"></label>
       <label>Type de client<select data-edit-type><option value="exterieur">Extérieur</option><option value="hotel">Hôtel</option></select></label>
       <label data-edit-room-field>Chambre (facultatif)<input data-edit-room maxlength="7"></label>
       <label>Couverts<input type="number" data-edit-guests min="1" max="40"></label>
      </div>
      <fieldset class="rmExpressDestinations"><legend>Table de destination</legend>
       <select data-edit-destination hidden tabindex="-1" aria-hidden="true"></select>
       <div data-edit-destination-tiles></div>
       <p data-edit-room-change class="rmExpressMuted" hidden></p>
      </fieldset>
      <p data-edit-conflict hidden>Cette chambre est déjà utilisée. Confirmez uniquement si le client est un occupant distinct.</p>
      <button type="button" class="rmExpressPrimary" data-action="save-installed">Enregistrer</button>
      <button type="button" data-action="cancel-installed">Annuler</button>
     </section>
     <button type="button" data-action="placement-mode" aria-pressed="false" hidden>Préparer une permutation</button>
     <div class="rmExpressOptions" data-suggestions></div>
     <details data-other-tables hidden><summary>Toutes les tables</summary><div class="rmExpressTiles" data-all-tables></div></details>
     <div class="rmExpressConfirm" data-install hidden>
      <p data-placement-summary></p>
      <p class="rmExpressRoomChange" data-room-change hidden>${icon('arrow-left-right')}<strong></strong></p>
      <button type="button" class="rmExpressPrimary" data-action="install"></button>
     </div>
    </section>
    <section class="rmExpressPanel" data-passage hidden aria-label="Passage express">
     <div class="rmExpressHeading rmExpressSheetControls"><h2 tabindex="-1">Passage express</h2><button type="button" class="rmExpressSheetClose" data-action="dismiss-sheet" aria-label="Fermer la fiche" title="Fermer la fiche">${icon('x')}</button></div>
     <p class="rmExpressMuted" data-passage-readonly hidden>Aperçu du passage. Utilisez le mode complet pour l’enregistrer.</p>
     <div class="rmExpressFields">
      <label>Couverts<input type="number" min="1" max="${PASSAGE_MAX_GUESTS}" value="2" data-guests></label>
      <label data-guest-name-field hidden>Nom (facultatif)<input maxlength="120" data-guest-name autocomplete="off"></label>
      <label>Type de client<select data-guest-type><option value="external">Extérieur</option><option value="hotel">Hôtel</option></select></label>
      <label data-room-field hidden>Chambre (facultatif)<input type="text" maxlength="12" data-guest-room></label>
     </div>
     <p data-passage-instruction hidden>Choisissez la table constatée sur place.</p>
     <div data-passage-availability class="rmExpressMuted" role="status" hidden></div>
     <div class="rmExpressTiles" data-passage-tables></div>
     <details data-passage-details hidden><summary>Toutes les tables</summary><div class="rmExpressTiles" data-passage-all></div></details>
     <div class="rmExpressConfirm rmExpressOccupant" data-occupant role="group" aria-labelledby="rmExpressOccupantTitle" hidden>
      <p id="rmExpressOccupantTitle" tabindex="-1">Une réservation existe déjà pour cette chambre.</p>
      <button type="button" data-action="view-occupant">Voir la réservation</button>
      <button type="button" class="rmExpressPrimary" data-action="confirm-occupant">Installer un occupant distinct</button>
      <button type="button" data-action="cancel-occupant">Annuler</button>
     </div>
     <button type="button" class="rmExpressPrimary" data-action="install-passage" disabled>Installer le passage</button>
    </section>
     <details class="rmExpressPanel" id="rmExpressFloor" data-floor open><summary>Tables du service</summary><div class="rmExpressRooms" data-floor-tiles></div></details>
   </div>
  </div>`;
 const $=selector=>root.querySelector(selector);
 const simulationToggle=$('[data-action=simulation]');
 const search=$('input[type=search]');
 const groups=$('[data-arrivals]');
 const booking=$('[data-booking]');
 const feedback=$('[data-feedback]');

 let open=false,demo=null,live=null,simulation=null,selectedId=null,selectedTable=null,selectedPlan=null,otherDates=false;
 let inspectedTable=null,quickUndo=null,editing=null,dismissPending=false,passageInitial=null;
 let passage=false,passageTable=null,busy=false,previousFocus=null,previousScroll=0,lastNotice='';
 let placementMode='seat',passagePlan=null;
 let scope=null,roomId=null,roomTabSignature='',demoRelease=null;
 let floorSession=null, releasePrompt=null, movePrompt=null;
 let occupant=null,passageGeneration=0,lastPassageStamp=null;
 function invalidateOccupant(){occupant=null;passageGeneration++;}
 const handoffs=new Set();
 const collapsedArrivals=new Set(['upcoming','seated']);
 const canOpen=()=>{
  if(employee)return Boolean(employee.read().scope);
  const context=window.RestoNotificationContext;
  return Boolean(context?.role==='fb_admin'&&context.restaurantId&&context.userId&&!window.RestoReception);
 };
 const sharedPassageEnabled=()=>simulationAllowed&&canOpen()&&
  window.RestoServiceCapabilities?.express_service===1&&window.RestoServiceCapabilities?.express_service_v2===1&&
  window.RestoNotificationContext.restaurantId===window.RestoExpressSnapshotRestaurantId&&Boolean(window.RestoPlacement);
 const currentScope=()=>employee?employee.read().scope:canOpen()?JSON.stringify([window.RestoNotificationContext.userId,window.RestoNotificationContext.restaurantId]):null;
 const readLive=()=>{
  if(employee)return employee.read();
  const clock=Date.now(),state=liveSnapshot(window,readPlan,clock);
  return {...state,clock,passageService:state.loaded?passageService(window.ReservationEngine,clock):null};
 };
 const adapter=()=>demo??live;
 const snapshot=()=>adapter()?.read()??readLive();
 const canPreview=state=>Boolean(adapter()&&scope===currentScope()&&navigator.onLine!==false&&(demo||state.fresh));
 const canPreviewInstalled=state=>canPreview(state)&&Boolean(demo||state.service&&state.now.time>=state.service.start);
 const canPreviewPassage=state=>canPreview(state)&&Boolean(state.passageService);
 const writesAvailable=action=>Boolean(demo||live?.capabilities()?.[action]);
 const canAct=(action='seat')=>writesAvailable(action)&&Boolean(scope)&&scope===currentScope()&&
  navigator.onLine!==false&&!busy&&Boolean(demo||window.RestoSupabaseReady===true&&snapshot().fresh);

 function matchingSimulationStorage(){
  try{
   const key=`restomanager-express-fiction-v1:${window.RestoNotificationContext.restaurantId}`;
   return localStorage.getItem(key)!==null;
  }catch{return false;}
 }
 function releaseHook(source){
  async function run(action,details){
   if(!open||demo!==source||!canAct())return {ok:false,message:'Le service a changé. Vérifiez le plan.'};
   if(!matchingSimulationStorage())return {ok:false,message:'Cette fiche ne correspond pas à la simulation active.'};
   let result;
   try{result=await source[action](details);}
   catch(error){result={ok:false,message:error.message||'Libération impossible.'};}
   if(!open||demo!==source||scope!==currentScope())return {ok:false,message:'Le contexte du service a changé.'};
   if(action==='undo')message(result.ok?'Libération annulée.':result.message);
   return result.ok?{ok:true}:{ok:false,message:result.message};
  }
  return Object.freeze({release:details=>run('release',details),undo:details=>run('undo',details)});
 }
 let lastSharedRelease=null;
 const liveRelease=Object.freeze({
  async release(details){
   if(!open||demo||scope!==currentScope()||!window.RestoQuickRelease?.supportsUndo())
    return {ok:false,message:'Le contexte du service a changé.'};
   const requestedScope=scope;
   if(details.version!==undefined&&snapshot().reservations.find(row=>row.id===details.reservationId)?.editVersion!==details.version)
    return {ok:false,message:'Le dossier a changé. Vérifiez la fiche.'};
   try{
    const undo=await window.RestoQuickRelease.releaseShared(details);
    if(!open||demo||scope!==requestedScope||scope!==currentScope())return {ok:false,message:'Le contexte du service a changé.'};
    lastSharedRelease={...details,undo,scope:requestedScope};
    return {ok:true};
   }catch(error){return {ok:false,message:error.message||'Libération impossible.'};}
  },
  async undo({reservationId,tables}){
   const last=lastSharedRelease;
   if(!open||demo||!last?.undo||last.scope!==scope||scope!==currentScope()||
      last.reservationId!==reservationId||last.tables.length!==tables.length||!last.tables.every(n=>tables.includes(n)))
    return {ok:false,message:'Le contexte du service a changé.'};
   lastSharedRelease=null;
   try{await last.undo();if(scope===last.scope&&scope===currentScope())message('Libération annulée.');return {ok:true};}
   catch(error){if(scope===last.scope&&scope===currentScope())message(error.message);return {ok:false,message:error.message};}
  }
 });
 if(!employee)Object.defineProperty(window,'RestoExpressRelease',{
  configurable:true,
  get(){
   if(!open||!scope||scope!==currentScope())return undefined;
   return demo?demoRelease:window.RestoQuickRelease?.supportsUndo()?liveRelease:undefined;
  }
 });

 const style=element('link');style.rel='stylesheet';style.href=new URL('../service-v3-express.css?v=2027.4-ops051-lf11-passage1-passage2-menu1-arr1-menualias1-cfux1-lf405-claim1',import.meta.url);
 // The regular screens remain usable while the optional stylesheet is loading.
 let styled=false,openAfterStyle=false;style.addEventListener('load',()=>{
  styled=true;update();if(openAfterStyle)setOpen(true);window.dispatchEvent(new Event('restomanager:express-ready'));
 });
 document.head.append(style);
 const mobileLaunch=launch.cloneNode(true);
 const accountToggle=document.getElementById('mobileAccountToggle');
 const desktop=window.matchMedia('(min-width: 901px)');
 document.getElementById('mobileAccountRefresh')?.before(mobileLaunch);
 document.querySelector('.sidebarSession')?.before(launch);
 main.append(root);
 const legacyWalkin=document.getElementById('walkinForm');
 const legacyInstructions=legacyWalkin?.previousElementSibling;
 const sharedPassage=button('Passage sans réservation','open-service-passage');
 sharedPassage.className='rmExpressPrimary';
 sharedPassage.setAttribute('aria-controls','rmExpress');
 sharedPassage.hidden=true;
 legacyWalkin?.before(sharedPassage);
 sharedPassage.addEventListener('click',()=>{
  if(!styled||!sharedPassageEnabled()||open||busy)return;
  // This route always opens the connected service, never a previous simulation.
  demo?.close();demo=demoRelease=null;
  resetView();
  setOpen(true,sharedPassage);
  if(!open)return;
  passage=true;
  passageInitial=sheetValues('[data-passage]');
  update();
  $('[data-passage] h2').focus();
 });
 $('[data-floor]').open=window.matchMedia('(min-width: 720px)').matches;
 symbols();

 function message(value){if(value!==lastNotice){lastNotice=value;feedback.textContent=value;}}
 function setOpen(value,returnFocus=document.activeElement){
  if(value&&!canOpen())return;
  if(value&&!styled){if(employee)openAfterStyle=true;return;}
  openAfterStyle=false;
  if(value===open)return;
  open=value;
  if(open){previousFocus=returnFocus;previousScroll=window.scrollY;}
  root.hidden=!open;document.documentElement.classList.toggle('rmExpressActive',open);
  employee?.visibility(open);
  launch.setAttribute('aria-expanded',String(open));
  mobileLaunch.setAttribute('aria-expanded',String(open));
  if(open){update();$('#rmExpressTitle').focus({preventScroll:true});window.scrollTo({top:0,behavior:'instant'});}
  else{
   const fromFloor=floorSession;
   floorSession=null;
   root.removeAttribute('data-live-floor');
   window.RestoCF27Departs?.close();lastSharedRelease=quickUndo=editing=null;invalidateOccupant();
   if(fromFloor){
    resetView();showFixtureLabel();fromFloor.leave();return;
   }
   const target=previousFocus?.getClientRects().length?previousFocus:desktop.matches?launch:accountToggle;
   target?.focus({preventScroll:true});
   window.scrollTo({top:previousScroll,behavior:'instant'});
  }
 }

 function update(){
  const nextScope=currentScope();
  const changed=scope!==nextScope;
  if(changed){
   window.RestoCF27Departs?.close();lastSharedRelease=null;
   scope=nextScope;demo?.close();demo=demoRelease=null;busy=false;
   live?.close();live=null;
   resetView();
   if(floorSession)setOpen(false);
  }
  if(!employee&&open&&scope&&!live&&window.RestoPlacement){
   live=createLiveAdapter({read:readLive});live.subscribe(update);
  }
  launch.hidden=!canOpen()||!styled;
  mobileLaunch.hidden=launch.hidden;
  if(legacyWalkin){
   const useShared=styled&&sharedPassageEnabled()&&
    !window.RestoScreens?.hasUnsavedChanges?.();
   sharedPassage.hidden=!useShared;
   legacyWalkin.hidden=useShared;
   if(legacyInstructions?.matches('p.muted'))legacyInstructions.hidden=useShared;
  }
  if(!canOpen()&&open)setOpen(false);
  if(open||changed)draw(snapshot());
 }

 function resetView(){
  selectedId=selectedTable=selectedPlan=passageTable=roomId=inspectedTable=quickUndo=editing=null;
  invalidateOccupant();lastPassageStamp=null;
  passage=otherDates=false;collapsedArrivals.clear();collapsedArrivals.add('upcoming');collapsedArrivals.add('seated');handoffs.clear();search.value='';message('');
  placementMode='seat';passagePlan=null;$('[data-passage-details]').open=false;
  $('[data-guests]').value='2';$('[data-guest-name]').value='';$('[data-guest-type]').value='external';$('[data-guest-room]').value='';
  $('[data-other-tables]').open=false;
  $('.cf-swap')?.remove();
  $('[data-all-tables]').replaceChildren();$('[data-passage-tables]').replaceChildren();
  $('[data-placement-summary]').textContent='';$('[data-action=install]').textContent='';
  $('[data-room-change] strong').textContent='';
  $('[data-action=install-passage]').textContent='Installer le passage';
 }

 function showFixtureLabel(){
  root.toggleAttribute('data-rm-live',!demo);
  $('[data-access]').textContent=demo?'Simulation · données fictives':
   writesAvailable('seat')||window.RestoQuickRelease?.supportsUndo()?'Service partagé':'Service partagé · consultation Express';
  if(employee)$('[data-access]').textContent=employee.read().scopeLabel??'Espace personnel';
  $('[data-action=close]').textContent=employee?'Retour au poste':floorSession?'Retour au plan':'Mode complet';
  $('[data-action=close]').disabled=Boolean(floorSession&&busy);
  if(simulationToggle){
   simulationToggle.hidden=Boolean(floorSession);
   simulationToggle.textContent=demo?'Retour au service partagé':'Simuler un service';
  }
 }

 function draw(snapshot){
  const focusKey=document.activeElement?.dataset.focusKey;
  const freshness=demo?navigator.onLine!==false:snapshot.fresh;
  const time=snapshot.updatedAt?parisTime(snapshot.updatedAt).time:'';
  $('[data-sync]').textContent=freshness?`À jour${time?' · '+time:''}`:snapshot.loaded?`Données à vérifier${time?' · '+time:''}`:'En attente des données';
  const priority=$('[data-priority]');
  priority.hidden=freshness&&(!snapshot.loaded||!snapshot.charge?.blocked);
  priority.textContent=!freshness
   ?snapshot.loaded?'Connexion ou synchronisation interrompue. Dernière vue en consultation.':'Les données du service ne sont pas encore chargées.'
   :'Charge au-dessus du seuil partagé. Consultez l’affluence avant de proposer un horaire.';
  const indicators=serviceIndicators(snapshot);
  $('[data-arrival-metric]').textContent=snapshot.loaded?`${covers(indicators.covers)} prévus · 15 min`:'Arrivées en attente';
  $('[data-live-arrivals]').textContent=$('[data-arrival-metric]').textContent;
  $('[data-charge-metric]').textContent=freshness&&snapshot.charge?`Charge du service · ${snapshot.charge.current} / ${snapshot.charge.limit} couverts`:'Charge du service à vérifier';
  $('[data-check-metric]').textContent=snapshot.loaded?`${indicators.toCheck} à vérifier`:'Vérifications en attente';
  const checks=$('.cf-flag[data-k=verif]');
  if(checks&&indicators.toCheck)checks.setAttribute('aria-label',`${indicators.toCheck} à vérifier · voir les tables`);
  if(employee){
   $('[data-charge-metric]').textContent=`${snapshot.counts?.waiting??0} à installer · ${snapshot.notifications?.length??0} notification(s)`;
   const alerts=snapshot.notifications?.map(item=>snapshot.reservations.find(row=>row.id===item.reservationId)?.client).filter(Boolean)??[];
   if(alerts.length&&freshness){priority.textContent='Notifications · '+alerts.join(', ');priority.hidden=false;}
  }
  const passageButton=$('[data-action=passage]');
  passageButton.hidden=Boolean(employee);
  passageButton.disabled=demo?!canAct():!canPreviewPassage(snapshot);
  passageButton.title=writesAvailable('walkIn')?'':'Consulter un aperçu du passage';
  passageButton.querySelector('span').textContent=writesAvailable('walkIn')?'Passage':'Aperçu passage';
  passageButton.setAttribute('aria-label',passageButton.querySelector('span').textContent);
  showFixtureLabel();
  const rooms=roomViews(snapshot);
  const room=rooms.find(item=>item.id===roomId);
  if(!room)roomId=null;
  drawRoomTabs(rooms,snapshot.loaded);
  drawArrivals(snapshot);
  drawBooking(snapshot,room);
  drawInstalledEditor(snapshot);
  drawFloor(room?[room]:rooms,snapshot.loaded);
  const hasSheet=selectedId!==null||inspectedTable!==null;
  root.classList.toggle('rmExpressSelection',hasSheet||passage);
  $('[data-sheet-controls]').hidden=!hasSheet;
  for(const close of root.querySelectorAll('[data-action=dismiss-sheet]'))close.disabled=busy;
  root.classList.toggle('rmExpressRoomView',Boolean(room));
  $('[data-reservation]').hidden=passage;$('[data-passage]').hidden=!passage;
  if(passage)drawPassage(snapshot,room);
  if(focusKey){
   const replacement=[...root.querySelectorAll('[data-focus-key]')].find(node=>node.dataset.focusKey===focusKey);
   if(replacement?.getClientRects().length&&!replacement.disabled)replacement.focus({preventScroll:true});
   else if(document.activeElement===document.body){
    const fallback=focusKey.startsWith('room-')&&snapshot.loaded?$('[data-action=room]'):search;
    fallback?.focus({preventScroll:true});
   }
  }
 }

 function drawRoomTabs(rooms,loaded){
  const tabs=$('.rmExpressRoomTabs');
  tabs.hidden=!loaded;
  const signature=JSON.stringify(rooms.map(({id,name,serviceRoomState})=>[id,name,serviceRoomState]));
  if(signature!==roomTabSignature){
   roomTabSignature=signature;
   const all=button('Toutes les salles','room','');all.insertAdjacentHTML('afterbegin',icon('layers'));
   tabs.replaceChildren(all,...rooms.map(room=>button(room.serviceRoomState?`${room.name} · ${room.serviceRoomState}`:room.name,'room',room.id)));
   symbols();
  }
  for(const tab of tabs.children){
   const id=tab.dataset.value;
   tab.setAttribute('aria-pressed',String(id===(roomId??'')));
   const free=rooms.filter(room=>!id||room.id===id).reduce((sum,room)=>sum+room.tables.filter(tile=>tile.state.kind==='unknown').length,0);
   tab.dataset.expressFree=`${free} à contrôler`;
  }
 }

 function arrivalCard(row,today){
  const card=button('', 'select',row.id);card.className='rmExpressArrival';
  card.setAttribute('aria-pressed',String(row.id===selectedId));
  card.append(element('strong',labelFor(row)),element('span',`${row.date!==today?'Le '+row.date+' · ':''}${row.time} · ${covers(row.guests)}`));
  appendGuestBadges(card,row,'small');
  return card;
 }

 function drawArrivals(snapshot){
  const query=search.value.trim();
  const other=$('[data-action=other-dates]');other.hidden=Boolean(employee)||!query;other.setAttribute('aria-pressed',String(otherDates));
  $('[data-list-title]').textContent=query?'Résultats':'Arrivées du service';
  const results=query?findServiceRecords(snapshot,query,otherDates).map(({row,table})=>{
   if(table)return tableButton(snapshot,table,`Fiche de table · ${tableStatus(snapshot,table.number).label}`,'inspect-table');
   const card=arrivalCard(row,snapshot.now.date);card.dataset.searchResult='';
   const status=row.status==='seated'?'Installé':row.status==='arrived'?'Arrivé':row.status==='late'?'En retard':'Attendu';
   card.append(element('small',[status,row.walkIn?'Passage':'Réservation',row.type==='hotel'||row.hotelRoom?'Hôtel':'Extérieur',
    roomName(snapshot,assignedRoom(snapshot,row)),tableLabel(row.tables)||'Sans table',
    belongsToService(snapshot,row)?'':'Hors service actuel'].filter(Boolean).join(' · ')));
   return card;
  }):drawArrivalCategories(snapshot);
  groups.replaceChildren(...results);
  if(!query)symbols();
  if(!results.length)groups.append(element('p',query?'Aucun dossier ni table ne correspond à cette recherche.':'Aucune arrivée dans ce service.','rmExpressMuted'));
  const carrying=snapshot.reservations.filter(row=>handoffs.has(row.id)&&isWaiting(row));
  $('[data-handoffs]').hidden=!demo||!carrying.length;
  $('[data-handoff-list]').replaceChildren(...carrying.map(row=>arrivalCard(row,snapshot.now.date)));
 }

 function drawArrivalCategories(snapshot){
  if(!snapshot.loaded)return [];
  const {arrived,...categories}=serviceArrivals(snapshot);
  const cardFor=({row,minutes},key)=>{
   const card=arrivalCard(row,snapshot.now.date);
   card.dataset.minutesToArrival=String(minutes);
   const status=key==='arrived'?'Arrivé · à installer':key==='seated'?'Installé':key==='late'?'Attendu · en retard':'Attendu';
   card.append(element('small',status,'rmExpressArrivalStatus'));
   return card;
  };
  // No separate Arrivés toggle: keep existing actionable dossiers at the top.
  const ready=arrived.map(entry=>{
   const card=cardFor(entry,'arrived');card.dataset.arrivedRecord='';return card;
  });
  const labels={late:'En retard',imminent:'Imminentes · 15 min',upcoming:'À venir',seated:'Installés'};
  const sections=Object.entries(categories).filter(([,entries])=>entries.length).map(([key,entries])=>{
   const section=element('section','','rmExpressArrivalCategory');section.dataset.arrivalCategory=key;
   const heading=element('h3');
   const toggle=button('', 'toggle-arrivals',key);
   const id='rmExpressArrivals-'+key,expanded=!collapsedArrivals.has(key);
   toggle.setAttribute('aria-controls',id);toggle.setAttribute('aria-expanded',String(expanded));
   toggle.append(element('span',labels[key]),element('span',String(entries.length),'rmExpressArrivalCount'));
   toggle.insertAdjacentHTML('beforeend',icon('chevron-down'));
   heading.append(toggle);
   const list=element('div','','rmExpressArrivalCategoryList');list.id=id;list.hidden=!expanded;
   list.append(...entries.map(entry=>cardFor(entry,key)));
   section.append(heading,list);
   return section;
  });
  return [...ready,...sections];
 }

 function roomName(snapshot,id){return snapshot.rooms.find(room=>room.id===id)?.name??'';}

 function placementPreview(snapshot,reservationId,key){
  const tablesChosen=parseTables(key);
  const plan=adapter().preview(snapshot,reservationId,tablesChosen.length===1?tablesChosen[0]:tablesChosen,placementOptions());
  if(!plan.ok)return plan;
  const row=snapshot.reservations.find(item=>item.id===reservationId);
  const affected=new Set([...row.tables,...plan.targetTables,...plan.changes.flatMap(move=>[...move.from,...move.to])]);
  const tables=snapshot.tables.filter(item=>affected.has(item.number))
   .map(({id,number,roomId,capacity})=>[id,number,roomId,capacity]);
  const viewVersion=JSON.stringify([plan.fingerprint,plan.kind,plan.changes,plan.warnings,tables,plan.revision]);
  return {...plan,viewVersion};
 }

 const advancedPlacement=()=>Boolean(demo||live?.capabilities().operations);
 const placementOptions=()=>({mode:placementMode,allowRoomChange:advancedPlacement()});
 const arrivalMove=(snapshot,move)=>move.roomChange?` (${roomName(snapshot,move.fromRoom)} → ${roomName(snapshot,move.toRoom)})`:'';
 const moveSummary=(snapshot,plan)=>plan.changes.map(move=>`${move.label||move.client} : ${tableLabel(move.from)} → ${tableLabel(move.to)}${arrivalMove(snapshot,move)}.`).join(' ');
 function optionDetail(plan,table){
  if(plan.ok){
   if(plan.changes.length)return `Réservation réaffectable · ${plan.changes.length} ${plan.changes.length===1?'dossier':'dossiers'}`;
   return numbersOf(table).length>1?'Fusion autorisée · Disponible immédiatement':'Disponible immédiatement';
  }
  const labels={TARGET_OCCUPIED:'Client déjà installé',TARGET_HELD:'Maintien actif',CAPACITY:'Capacité insuffisante',
   FUSION_UNSUPPORTED:'Fusion protégée',NO_SAFE_PLAN:'Réservation incompatible sur ce créneau',
   ROOM_CHANGE_REQUIRED:'Changement de salle requis'};
  if(plan.code==='NO_SAFE_PLAN'&&plan.detail?.future)return `Réservation future incompatible · ${plan.detail.plannedAt}`;
  return labels[plan.code]||plan.message;
 }
 function unavailableTile(tile,reason){
  tile.disabled=true;
  tile.classList.add('rmExpressUnavailable');
  tile.title=reason;
 }
 function tableButton(snapshot,table,detail,kind='choose',otherRoom=false){
  const tile=button('',kind,groupKey(table));tile.className='rmExpressTile';
  tile.append(element('strong',tableLabel(numbersOf(table))),element('small',detail));
  const room=table.roomName||roomName(snapshot,table.roomId);if(room)tile.append(element('small',otherRoom?`Autre salle · ${room}`:room));
  return tile;
 }

 function outOfServiceBanner(snapshot,row){
  const engine=window.ReservationEngine;
  let service='';
  if(engine?.parisInstant&&engine?.getShiftsForDate){
   const stamp=engine.parisInstant(row.date,row.time);
   if(Number.isFinite(stamp)){
    const frame=serviceFrame(engine,stamp);
    if(frame.key&&frame.now>=frame.s&&frame.now<=frame.e)service=frame.name;
   }
  }
  const differentDate=row.date!==snapshot.now.date;
  const title=differentDate?'Réservation d’une autre date':
   row.time>snapshot.now.time?'Trop tôt pour installer cette réservation':'Réservation hors du service affiché';
  const date=differentDate?row.date.split('-').reverse().join('/'):'';
  const details=[date,row.time,service||'Hors créneau de service'].filter(Boolean).join(' · ');
  const banner=element('p','','rmExpressAlert');banner.dataset.outOfService='';
  banner.append(element('strong',title),document.createTextNode(' · '+details));
  return banner;
 }

 function drawBooking(snapshot,room){
  $('[data-action=placement-mode]').hidden=true;
  const row=snapshot.reservations.find(item=>item.id===selectedId);
  booking.toggleAttribute('data-installed',row?.status==='seated');
  const notes=$('[data-suggestions]'),allTables=$('[data-other-tables]'),install=$('[data-install]');
  booking.replaceChildren();notes.replaceChildren();allTables.hidden=true;install.hidden=true;
  const actions=element('div','','rmExpressFicheActions');
  if(quickUndo?.reservationId===selectedId&&Date.now()<quickUndo.expiresAt){
   const undo=button('Annuler la libération','undo-release');
   undo.disabled=busy||!canPreview(snapshot);actions.append(undo);
  }
  if(inspectedTable!==null){
   const table=snapshot.tables.find(item=>item.number===inspectedTable);
   if(table){
    const title=element('h2',tableLabel([table.number]));title.tabIndex=-1;
    booking.append(title,element('p',[roomName(snapshot,table.roomId),covers(table.capacity),tableStatus(snapshot,table.number).label].filter(Boolean).join(' · ')));
    const records=element('div','','rmExpressTableRecords');
    for(const record of snapshot.reservations.filter(item=>item.tables.includes(table.number)&&belongsToService(snapshot,item)&&isWaiting(item))){
     records.append(arrivalCard(record,snapshot.now.date));
    }
    if(records.childElementCount)booking.append(records);
    return;
   }
  }
  if(!row){
   booking.append(element('h2','Placement'),element('p',selectedId?'Cette réservation ne figure plus dans la dernière vue.':'Choisissez une réservation ou recherchez une chambre.','rmExpressMuted'));
   return;
  }
  const heading=element('h2',labelFor(row));heading.tabIndex=-1;heading.dataset.focusKey='booking-title';
  booking.append(heading,element('p',`${row.time} · ${covers(row.guests)}`,'rmExpressMuted'));
  appendGuestBadges(booking,row,'p');
  if(row.notes)booking.append(element('p',row.notes,'rmExpressNote'));
  if(employee){
   const tables=tableLabel(row.tables);
   booking.append(element('p',row.status==='seated'?`Installé · ${tables}`:`Affectation prévue · ${tables}`));
   const escort=snapshot.escortHold===undefined?'legacy':employee.escortDecision?.(row)??'unknown';
   if(escort==='legacy'&&row.claimed&&!row.own_claim){
    booking.append(element('p','Un autre poste accompagne ce dossier.','rmExpressMuted'));
   }else if(row.status==='seated'){
    const control=button('Libérer la table','employee-record',row.id);
    control.disabled=!snapshot.fresh||(snapshot.employeeRights?.workPolicy!==undefined&&snapshot.employeeRights.canRelease!==true);booking.append(control);
   }else if(escort==='other'){
    booking.append(element('p','Un autre poste accompagne ce dossier.','rmExpressClaimOther'));
   }else if(escort==='unknown'){
    booking.append(element('p','Prise en charge à vérifier.','rmExpressMuted'));
   }else if(escort==='denied'){
    booking.append(element('p','Accompagnement indisponible pour ce poste.','rmExpressMuted'));
   }else if(['legacy','resume','acquire'].includes(escort)){
    const control=button(escort==='resume'?'Reprendre l’accompagnement':'Je l’accompagne','employee-record',row.id);
    control.disabled=!snapshot.fresh||(snapshot.employeeRights?.workPolicy!==undefined&&snapshot.employeeRights.canAccompany!==true);booking.append(control);
   }
   return;
  }
  if(!isWaiting(row)){
   booking.append(element('p',row.status==='seated'?`Installation déclarée · ${tableLabel(row.tables)}${Number.isFinite(Date.parse(row.seatedAt))?` · Installé à ${parisTime(Date.parse(row.seatedAt)).time}`:''}`:'Réservation terminée.'));
   if(row.status==='seated'&&!belongsToService(snapshot,row)&&!(floorSession&&carriedFloorSeat(snapshot,row)))
    booking.append(element('p','Dossier hors du service actuel · consultation','rmExpressMuted'));
   const canEdit=row.status==='seated'&&canPreviewInstalled(snapshot)&&belongsToService(snapshot,row)&&writesAvailable('editInstalled');
   const canRelease=row.status==='seated'&&row.tables.length&&
    (belongsToService(snapshot,row)||(floorSession&&carriedFloorSeat(snapshot,row)))&&window.RestoExpressRelease;
   const departure=canRelease&&row.tables.some(number=>tableStatus(snapshot,number).kind==='departure');
   let release;
   if(canRelease){
    release=button('Libérer '+tableLabel(row.tables),'quick-release',row.id);
    release.insertAdjacentHTML('afterbegin',icon('check'));
    release.disabled=busy||!canPreview(snapshot);
    release.classList.add('rmExpressReleaseAction');
    if((departure||!canEdit)&&!release.disabled){release.classList.add('rmExpressPrimary');actions.append(release);}
   }
   if(canEdit){
    for(const [action,label,glyph] of [['edit-installed','Modifier','pencil'],['move-installed','Changer de table','arrow-left-right']]){
     const control=button(label,action,row.id);
     control.insertAdjacentHTML('afterbegin',icon(glyph));control.disabled=!canAct('editInstalled');
     if(!actions.childElementCount&&action==='edit-installed'&&!control.disabled)control.classList.add('rmExpressPrimary');
     actions.append(control);
    }
   }
   if(release&&!release.parentNode)actions.append(release);
   if(actions.childElementCount){booking.append(actions);symbols();}
   return;
  }
  if(!demo){
   if(snapshot.escortHold!==undefined){
    const verdict=window.RestoPlacementGateway?.escortClaimsVerdict?.(snapshot,[row.id],performance.now())??(window.RestoPlacementGateway?.escortClaimsVerdict?null:'NOT_SYNCED');
    if(verdict){
     selectedTable=selectedPlan=null;
     booking.append(element('p',verdict==='CLAIMED_ELSEWHERE'?'Un autre poste accompagne ce client. Reprenez-le depuis son poste personnel.':'Prise en charge à vérifier. Les propositions restent suspendues.',verdict==='CLAIMED_ELSEWHERE'?'rmExpressClaimOther':'rmExpressMuted'));
     return;
    }
    booking.append(element('p','L’accompagnement se fait depuis votre session personnelle Restaurant.','rmExpressMuted'));
   }
   if(row.capacityRevisable)booking.append(element('p','Table à attribuer'));
   else if(row.tables.length)booking.append(element('p',`Affectation prévue · ${row.tables.map(number=>'T'+number).join(' + ')}`));
   if(!writesAvailable('seat'))booking.append(element('p','Aperçu uniquement. Utilisez le mode complet pour enregistrer une installation.','rmExpressMuted'));
   if(!canPreview(snapshot)){
    selectedTable=selectedPlan=null;
    return;
   }
   if(!belongsToService(snapshot,row)){
    selectedTable=selectedPlan=null;
    notes.append(outOfServiceBanner(snapshot,row));
    return;
   }
  }else{
   const handoff=button(handoffs.has(row.id)?'Retirer de « À reprendre »':'Je l’accompagne','handoff',row.id);
   handoff.disabled=!canAct();booking.append(handoff);
  }
  const modeButton=$('[data-action=placement-mode]');
  modeButton.hidden=row.capacityRevisable||row.capacityPromised||!advancedPlacement()||!['reserved','confirmed','late'].includes(row.status)||row.tables.length!==1;
  modeButton.setAttribute('aria-pressed',String(placementMode==='reassign'));
  modeButton.textContent=placementMode==='reassign'?'Revenir à l’installation':'Préparer une permutation';
  const {primary,entries,message:reason}=adapter().suggestions(snapshot,row,roomId,placementOptions());
  const hasServiceWarning=entries.some(({plan})=>plan.code==='OUT_OF_SERVICE');
  if(hasServiceWarning)notes.append(outOfServiceBanner(snapshot,row));
  if(hasServiceWarning&&primary.length===0&&!entries.some(({plan})=>plan.ok)){
   modeButton.hidden=true;
   selectedTable=selectedPlan=null;
   return;
  }
  const fromRoom=assignedRoom(snapshot,row);
  function option({table,plan}){
   let detail=optionDetail(plan,table);
   if(plan.ok){
    if(!advancedPlacement())detail=tableStatus(snapshot,table.number).label;
    if(!row.capacityRevisable&&row.tables.includes(table.number))detail=table.numbers?`Fusion prévue · ${covers(row.guests)}`:'Prévue pour ce client';
    if(plan.kind==='swap')detail=`Échange avec ${plan.changes[0].client}`;
    if(plan.kind==='chain')detail=`${plan.changes.length} déplacements à vérifier`;
   }
   const tile=tableButton(snapshot,table,detail,'choose',Boolean(fromRoom&&fromRoom!==table.roomId));
   if(!plan.ok)unavailableTile(tile,detail);
   else tile.disabled=!canPreview(snapshot)||busy||(placementMode==='reassign'&&row.tables.includes(table.number));
   tile.setAttribute('aria-pressed',String(selectedTable===groupKey(table)));
   return tile;
  }
  if(primary.length)notes.append(...primary.map(option));
  else if(!hasServiceWarning)notes.append(element('p',reason??(room?`Aucune proposition compatible dans ${room.name}.`:'Aucune proposition compatible.'),'rmExpressMuted'));
  appendOtherRooms(notes,snapshot,room);
  const remaining=entries.filter(({plan})=>plan.code!=='OUT_OF_SERVICE');
  allTables.hidden=!remaining.length;$('[data-all-tables]').replaceChildren(...remaining.map(option));
  if(selectedTable===null)return;
  const plan=placementPreview(snapshot,row.id,selectedTable);
  if(!plan.ok||plan.viewVersion!==selectedPlan?.viewVersion){
   selectedTable=null;selectedPlan=null;
   message('Le placement a changé. Vérifiez la situation en salle et choisissez de nouveau.');
   return;
  }
  selectedPlan=plan;install.hidden=false;
  const recap=plan.changes.length
   ?[`${labelFor(row)} · ${tableLabel(row.tables)} → ${tableLabel(plan.targetTables)}.`,
    ...plan.changes.map(move=>`${move.client} passera de T${move.from[0]} à T${move.to[0]}${arrivalMove(snapshot,move)}.`)]
   :[demo?'Confirmez la table réellement choisie en salle.':`Table proposée · ${tableLabel(plan.targetTables)}`];
  const destination=snapshot.tables.find(table=>table.number===plan.targetTables[0]);
  const roomChange=fromRoom&&destination&&destination.roomId!==fromRoom;
  const change=$('[data-room-change]');change.hidden=!roomChange;
  if(roomChange){
   change.querySelector('strong').textContent=`Changement de salle · ${roomName(snapshot,fromRoom)} → ${roomName(snapshot,destination.roomId)}`;
  }
  const warnings=plan.warnings.filter(warning=>!demo||warning.code!=='ROOM_CHANGE').map(warning=>warning.message);
  $('[data-placement-summary]').textContent=[...recap,...warnings].join(' ');
  const confirm=$('[data-action=install]');
  const complex=!demo&&live.capabilities().version!==2&&(row.tables.length!==1||plan.changes.length>1);
  if(complex)install.querySelector('[data-placement-summary]').append(' Seuls le placement sur une table et la permutation simple sont disponibles ici.');
  confirm.hidden=!writesAvailable('seat')||complex;
  const verb=placementMode==='reassign'?(plan.kind==='swap'?'Permuter sans installer':'Réaffecter sans installer'):
   plan.changes.length?(plan.kind==='swap'?'Permuter et installer':'Réorganiser et installer'):'Installer';
  confirm.textContent=`${verb} ${row.hotelRoom||row.client} en ${tableLabel(plan.targetTables)}`;
  confirm.disabled=!canAct()||(placementMode==='reassign'&&row.tables.includes(plan.targetTables[0]));
 }

 function appendOtherRooms(container,snapshot,room){
  if(!room||!snapshot.rooms.some(other=>other.id!==room.id&&other.active!==false))return;
  const link=button('Voir les autres salles','all-rooms');link.className='rmExpressOtherRooms';
  container.append(link);
 }

 function drawFloor(rooms,loaded){
  const floor=$('[data-floor-tiles]');floor.replaceChildren();
  for(const room of rooms){
   const section=element('section','','rmExpressRoom');section.append(element('h3',room.serviceRoomState?`${room.name} · ${room.serviceRoomState}`:room.name));
   const {configured,active,planned,installed,departures}=room.counts;
   if(!configured){
    section.append(element('p','Aucune table configurée','rmExpressMuted'));
   }else{
    const configuredLabel=`${configured} ${configured===1?'table configurée':'tables configurées'}`;
    const config=active===configured?configuredLabel:`${active} ${active===1?'table active':'tables actives'} / ${configuredLabel}`;
    const status=`${planned} ${planned===1?'prévue':'prévues'} · ${installed} ${installed===1?'installation déclarée':'installations déclarées'} · ${departures} ${departures===1?'départ à vérifier':'départs à vérifier'}`;
    section.append(element('p',active?`${config} · ${status}`:`${config} · Aucune table active`,'rmExpressRoomMeta'));
    const tiles=element('div','','rmExpressTiles');
    for(const {table,state} of [...room.tables].sort((a,b)=>Number(a.table.number)-Number(b.table.number))){
     const tile=button('','inspect-table',String(table.number));tile.className='rmExpressTile';tile.dataset.state=state.kind;
     tile.append(element('strong',`T${table.number}`),element('small',state.label));tiles.append(tile);
    }
    if(active)section.append(tiles);
   }
   floor.append(section);
  }
  if(!rooms.length)floor.append(element('p',loaded?'Aucune salle active configurée.':'Plan du restaurant en attente.','rmExpressMuted'));
 }

 function drawInstalledEditor(state){
  const editor=$('[data-installed-editor]');
  editor.hidden=!editing||passage;
  if(!editing)return;
  const current=state.reservations.find(row=>row.id===editing.id);
  const stale=current?.status!=='seated'||state.revision!==editing.revision||
   current.editVersion!==editing.version||!canPreviewInstalled(state)||!belongsToService(state,current);
  if(stale||!canPreview(state))editing.challenge=null;
  const type=$('[data-edit-type]').value;
  $('[data-edit-room-field]').hidden=type!=='hotel';
  $('[data-edit-conflict]').hidden=!editing.challenge;
  const save=$('[data-action=save-installed]');
  save.disabled=stale||!canAct('editInstalled');
  save.textContent=stale?'Dossier actualisé · rouvrir la fiche':editing.challenge?'Confirmer l’occupant distinct':'Enregistrer';
  for(const input of editor.querySelectorAll('input,select'))input.disabled=busy;
 }

 function startInstalledEditor(state,move){
  const row=state.reservations.find(item=>item.id===selectedId);
  if(!canAct('editInstalled')||row?.status!=='seated'||!canPreviewInstalled(state)||!belongsToService(state,row))return;
  editing={id:row.id,revision:state.revision,version:row.editVersion,scope:state.scope,challenge:null};
  const name=row.walkIn&&['Client de passage','Client extérieur',row.hotelRoom,`Chambre ${row.hotelRoom}`].includes(row.client)?'':row.client;
  $('[data-edit-name]').value=name??'';
  $('[data-edit-type]').value=row.type==='hotel'||row.hotelRoom?'hotel':'exterieur';
  $('[data-edit-room]').value=row.hotelRoom??'';
  $('[data-edit-guests]').value=row.guests;
  $('[data-edit-destination]').value='';
  drawMoveDestinations(state,row,row.guests);
  editing.initial=sheetValues('[data-installed-editor]');
  update();
  $(move?'[data-edit-destination-tiles] input:checked':'[data-edit-name]')?.focus();
 }
 function drawMoveDestinations(state,row,guests){
  const destinations=adapter().moveInstalled(state,row,guests);
  const select=$('[data-edit-destination]');
  const tiles=$('[data-edit-destination-tiles]');
  const previous=select.value;
  const option=(label,value)=>{const node=element('option',label);node.value=value;return node;};
  select.replaceChildren(option('Conserver '+tableLabel(row.tables),''),
   ...destinations.map(table=>option(tableLabel(numbersOf(table)),groupKey(table))));
  if([...select.options].some(option=>option.value===previous))select.value=previous;
  function tile(value,label,detail){
   const wrapper=element('label','','rmExpressDestinationTile');
   const radio=element('input');radio.type='radio';radio.name='rmExpressDestination';radio.value=value;
   radio.checked=value===select.value;
   const words=element('span');words.append(element('strong',label),element('small',detail));
   wrapper.append(radio,words);return wrapper;
  }
  tiles.replaceChildren(tile('',tableLabel(row.tables),'Conserver la table actuelle'));
  let lastRoom, group;
  for(const table of destinations){
   if(!group||lastRoom!==table.roomId){
    group=element('div','','rmExpressDestinationGroup');lastRoom=table.roomId;
    group.append(element('p',roomName(state,table.roomId),'rmExpressMuted'));
    tiles.append(group);
   }
   group.append(tile(groupKey(table),tableLabel(numbersOf(table)),covers(table.capacity)));
  }
  showMoveRoom(state,row,select.value);
 }

 function showMoveRoom(state,row,destination){
  const note=$('[data-edit-room-change]'), from=assignedRoom(state,row);
  const to=destination&&state.tables.find(table=>table.number===parseTables(destination)[0])?.roomId;
  note.hidden=!from||!to||from===to;
  note.textContent=note.hidden?'':`Changement de salle · ${roomName(state,from)} → ${roomName(state,to)}`;
 }

 async function submitInstalledEditor(){
  const draft=editing,state=snapshot();
  if(movePrompt||!draft||state.revision!==draft.revision||!canAct('editInstalled'))return;
  const guests=$('[data-edit-guests]'),room=$('[data-edit-room]'),destination=$('[data-edit-destination]').value;
  if(!guests.reportValidity()||!Number.isInteger(guests.valueAsNumber))return;
  if(destination&&!draft.challenge){
   if(!window.RestoDialog?.confirm){message('Confirmation indisponible. Rechargez avant de déplacer le client.');return;}
   const current=state.reservations.find(row=>row.id===draft.id);
   if(!current)return;
   const from=tableLabel(current.tables),to=tableLabel(parseTables(destination));
   const values=sheetValues('[data-installed-editor]'),session=floorSession,expectedScope=scope;
   const prompt={};movePrompt=prompt;
   let accepted=false;
   try{
    accepted=await window.RestoDialog.confirm(`Confirmez le déplacement du client de ${from} vers ${to}.`,
     {title:'Changer de table ?',acceptLabel:`Confirmer ${from} → ${to}`,variant:'express'});
   }catch{if(open&&editing===draft)message('Confirmation indisponible. Réessayez.');}
   finally{if(movePrompt===prompt)movePrompt=null;}
   if(!accepted||!open||editing!==draft||scope!==expectedScope||scope!==currentScope()||
     floorSession!==session||selectedId!==draft.id||!canAct('editInstalled')||
     sheetValues('[data-installed-editor]')!==values)return;
   const latest=snapshot(),row=latest.reservations.find(item=>item.id===draft.id);
   if(latest.revision!==draft.revision||row?.status!=='seated'||row.editVersion!==draft.version||
     !canPreviewInstalled(latest)||!belongsToService(latest,row)){
    message('Le service a changé. Vérifiez le dossier avant de déplacer le client.');return;
   }
  }
  const form={...draft,name:$('[data-edit-name]').value,type:$('[data-edit-type]').value,room:room.value,
   guests:guests.valueAsNumber,destination:destination?parseTables(destination):null,confirmation:draft.challenge};
  draft.challenge=null;
  void run('editInstalled',async(active,sameContext)=>{
   const result=await active.editInstalled(form);
   if(!open||!sameContext()||editing!==draft)return;
   if(result.roomConflict&&snapshot().revision===draft.revision){
    draft.challenge=result.token;update();$('[data-action=save-installed]').focus();return;
   }
   if(result.roomConflict)throw Error('Le dossier a changé. Rouvrez la fiche.');
   editing=null;
   message(result.verified?'Installation modifiée.':'Modification reçue. Synchronisation en attente.');
  });
 }

 function drawPassage(snapshot,room){
  const guests=$('[data-guests]').valueAsNumber;
  const availability=canPreview(snapshot)?adapter().walkAvailability(snapshot,guests):{status:'unavailable'};
  const {primary,entries}=['now','later','none'].includes(availability.status)?
   adapter().walkOptions(snapshot,guests,roomId):{primary:[],entries:[]};
  const choices=entries.filter(entry=>entry.plan.ok);
  const plan=passageTable&&choices.some(entry=>groupKey(entry.table)===passageTable)?
   adapter().previewWalk(snapshot,guests,parseTables(passageTable)):null;
  if(!plan?.ok||!passagePlan||plan.fingerprint!==passagePlan.fingerprint||
     JSON.stringify(plan.changes)!==JSON.stringify(passagePlan.changes)){
   if(passageTable)message('Le placement a changé. Vérifiez les tables et choisissez de nouveau.');
   passageTable=passagePlan=null;
  }
  const stamp=passageStamp(snapshot);
  if(lastPassageStamp!==stamp||!canPreviewPassage(snapshot)||!writesAvailable('walkIn')||
    live?.capabilities()?.version!==2)invalidateOccupant();
  lastPassageStamp=stamp;
  const options=$('[data-passage-tables]');
  const tileFor=({table,plan})=>{
   const detail=optionDetail(plan,table);
   const tile=tableButton(snapshot,table,detail,plan.ok?'walk-table':'blocked-walk-table');
   if(!plan.ok)unavailableTile(tile,detail);
   else tile.disabled=busy;
   tile.setAttribute('aria-pressed',String(passageTable===groupKey(table)));return tile;
  };
  options.replaceChildren(...(advancedPlacement()?primary:choices).map(tileFor));
  $('[data-passage-all]').replaceChildren(...entries.map(tileFor));
  $('[data-passage-details]').hidden=!entries.length;
  const status=$('[data-passage-availability]');
  const day=availability.date&&availability.date!==snapshot.now.date?' demain':'';
  const filtered=room?`Aucune table compatible avec ce passage dans ${room.name}.`:'';
  const labels={
   later:`Premier créneau compatible : ${availability.time}${day}. Horaire indicatif.`,
   none:'Aucune disponibilité compatible pour ce service.',
   unavailable:'Synchronisation indisponible. Réessayez après actualisation.',
   uncertain:'Disponibilités à vérifier. Des réservations sont en attente d’attribution.',
   closed:'Service fermé.',
   invalid:'Indiquez le nombre de couverts.'
  };
  const feedback=choices.length?'':[filtered&&['now','none','later'].includes(availability.status)?filtered:'',
   labels[availability.status]].filter(Boolean).join(' ');
  if(status.textContent!==feedback)status.textContent=feedback;
  status.hidden=!feedback;
  $('[data-passage-instruction]').hidden=!choices.length;
  appendOtherRooms(options,snapshot,room);
  $('[data-room-field]').hidden=$('[data-guest-type]').value!=='hotel';
  $('[data-guest-name-field]').hidden=!writesAvailable('editInstalled');
  const confirm=$('[data-action=install-passage]');
  $('[data-passage-readonly]').hidden=writesAvailable('walkIn');
  for(const key of ['guests','guest-type','guest-room','guest-name'])$('[data-'+key+']').disabled=busy;
  $('[data-occupant]').hidden=!occupant;
  $('[data-action=confirm-occupant]').disabled=!canAct('walkIn');
  confirm.hidden=!writesAvailable('walkIn')||!choices.length||Boolean(occupant);
  confirm.disabled=passageTable===null||!canAct('walkIn');
  confirm.textContent=passageTable===null?'Installer le passage':
   `Installer ${covers(guests)} en ${tableLabel(parseTables(passageTable))}`;
 }

 function passageStamp(state){
  const chosen=state.tables.filter(t=>passageTable&&parseTables(passageTable).includes(t.number));
  return JSON.stringify([state.scope,state.revision,state.now.date,state.service,roomId,passageTable,
   chosen.map(t=>[t.id,t.roomId,t.capacity]),$('[data-guests]').value,$('[data-guest-type]').value,$('[data-guest-room]').value,$('[data-guest-name]').value]);
 }

 function submitPassage(challenge){
  const state=snapshot();
  if(!passageTable||!canPreviewPassage(state)||challenge&&challenge.stamp!==passageStamp(state))return;
  const tables=parseTables(passageTable),stamp=passageStamp(state);
  const guests=$('[data-guests]').valueAsNumber;
  const plan=adapter().previewWalk(state,guests,tables);
  if(!plan.ok||plan.changes.length||plan.fingerprint!==passagePlan?.fingerprint){
   passageTable=passagePlan=null;invalidateOccupant();
   message('Le placement a changé. Vérifiez les tables et choisissez de nouveau.');update();return;
  }
  const generation=passageGeneration;
  const draft={contract:!demo&&live.capabilities().version===2?2:undefined,revision:state.revision,scope:state.scope,plan,
   guests,table:tables[0],tables,type:$('[data-guest-type]').value,room:$('[data-guest-room]').value,
   name:writesAvailable('editInstalled')?$('[data-guest-name]').value:'',confirmation:challenge?.token};
  occupant=null;
  void run('walkIn',async(adapter,sameContext)=>{
   const result=await adapter.walkIn(draft);if(!sameContext()||!open||!passage)return;
   if(result?.roomConflict){
    const current=snapshot();
    if(generation!==passageGeneration||stamp!==passageStamp(current)||!canPreviewPassage(current))return;
    occupant={token:result.token,reservationId:result.reservationId,stamp};
    update();$('#rmExpressOccupantTitle').focus();
    return;
   }
   passage=false;passageTable=passagePlan=null;$('[data-guest-room]').value='';$('[data-guest-name]').value='';
   const status=result?.verified===false?' Synchronisation en attente.':'';
   message(`${demo?'Simulation · ':''}passage installé en ${tableLabel(tables)}.${status}`);
  });
 }

 async function run(kind,action){
  if(!canAct(kind))return;
  const active=adapter(),requestedScope=scope;
  const sameContext=()=>active===adapter()&&scope===requestedScope&&scope===currentScope();
  busy=true;message('');update();
  try{await action(active,sameContext);}catch(error){if(sameContext())message(error.message);}
  finally{if(sameContext()){busy=false;update();}}
 }

 async function switchSource(){
  if(!simulationToggle||busy||floorSession)return;
  window.RestoCF27Departs?.close();lastSharedRelease=null;
  if(demo){demo.close();demo=demoRelease=null;}
  else{
   const requestedScope=scope;
   simulationToggle.disabled=true;
   try{
    simulation??=await import('../service-v3-express-simulation.mjs?v=2027.4-ops051-passage1-rm05c1-rm384r2-lf405-claim1');
    if(requestedScope!==currentScope()||!open||floorSession)return;
    demo=simulation.createSimulation(window,window.RestoNotificationContext.restaurantId);demoRelease=releaseHook(demo);demo.subscribe(update);
   }catch{if(requestedScope===currentScope())message('Impossible de charger la simulation Express. Réessayez.');return;}
   finally{simulationToggle.disabled=false;}
  }
  resetView();update();search.focus({preventScroll:true});
 }

 // LF-CDF-01 B3b — Poste de commande Responsable, LOCAL ET OFF : meta rm-manager-cdf="b3" ET window.RestoCdfB1===1
 // (aucune des deux n'est posée par la page ; OFF = Express historique, aucun import CDF). fb_admin réel seulement
 // (les autres rôles gardent Express). Intention capturée AU GESTE, revérifiée après chaque attente ; contexte
 // changé ⇒ abandon. Module indisponible ⇒ rien n'est ouvert (aucun repli). Départ : quick_release_v1 seul
 // (CAS versionné, requireAtomic), jamais le canonique statut seul. Preuve de resynchronisation appliquée : geste.
 // B3bR1 : navigation (restomanager:screen) ou événement de contexte PENDANT l'import annule le geste ; session
 // d'authentification lue au geste et gardée (même utilisateur, nouveau session_id ⇒ fermeture) ; resync
 // offerte seulement si l'hôte publie le marqueur d'application (sinon refusée) ; Échap ferme le Poste.
 const cdfManagerWanted=()=>!employee&&document.querySelector('meta[name="rm-manager-cdf"]')?.content==='b3'&&window.RestoCdfB1===1&&canOpen();
 let cdfPost=null,cdfGesture=0,cdfQueue=Promise.resolve(),cdfStyle=null,cdfScreenEpoch=0,cdfContextEpoch=0,cdfSessionModule=null;
 // Garde de session préchargée dès que le Poste est activable (drapeaux locaux ET fb_admin), pour lire la session
 // au plus près du geste. OFF ou autre rôle : aucune requête.
 const cdfPreloadSession=()=>{if(cdfManagerWanted())cdfSessionModule??=import('../ui/coupdefeu/cdf-manager-session.mjs?v=lfcdf-r1').catch(()=>{cdfSessionModule=null;return null;});return cdfSessionModule;};
 window.addEventListener('restomanager:screen',()=>{cdfScreenEpoch++;cdfClose();document.getElementById('rmCdfNotice')?.remove();});
 window.addEventListener('restomanager:notification-context',()=>{cdfContextEpoch++;if(cdfPost&&window.RestoNotificationContext!==cdfPost.ctx)cdfClose();cdfPreloadSession();});
 cdfPreloadSession();
 const cdfIntent=()=>Object.freeze({ctx:window.RestoNotificationContext,scope:currentScope(),gesture:++cdfGesture,screen:cdfScreenEpoch,context:cdfContextEpoch});
 const cdfStillValid=c=>c.gesture===cdfGesture&&c.screen===cdfScreenEpoch&&c.context===cdfContextEpoch&&
  window.RestoNotificationContext===c.ctx&&currentScope()===c.scope&&cdfManagerWanted()&&!open&&!cdfPost;
 // B3bR2 : refus d'ouverture (session non vérifiable, module indisponible) signalé, jamais silencieux.
 // B3bR3 : région DÉDIÉE dans le flux, juste après le bouton « Mode Coup de feu » (aucune superposition) ;
 // `reason` distingue session invalide et fonction indisponible.
 function cdfNotice(reason,post=null){
  document.getElementById('rmCdfNotice')?.remove();
  const box=document.createElement('p');box.id='rmCdfNotice';box.className='rmCdfNotice';box.setAttribute('role','alert');box.dataset.reason=reason;
  box.style.cssText='margin:8px 0;padding:10px 14px;border-radius:10px;border:1px solid #c2410c;background:#fff7ed;color:#7c2d12;font:600 15px/1.4 system-ui,sans-serif;max-width:560px';
  box.textContent=reason==='session'?CDF_SESSION_REFUSED:reason==='changed'?CDF_CHANGED:CDF_UNAVAILABLE;
  // Refus d'une commande du Poste resté ouvert : dans le Poste (le Manager dessous est inerte).
  if(post){post.host.querySelector('[data-cdf="cmd"]')?.before(box);box.tabIndex=-1;box.focus();return;}
  // Bouton visible (barre latérale) : juste après lui ; sinon (menu mobile refermé) : en tête du contenu visible.
  const beside=launch.isConnected&&launch.offsetParent!==null;
  (beside?launch:main).insertAdjacentElement(beside?'afterend':'afterbegin',box);
  box.tabIndex=-1;if(!beside)box.focus({preventScroll:false});
 }
 const CDF_SESSION_REFUSED='Poste de commande indisponible : la session de connexion ne peut pas être vérifiée. Reconnectez-vous ou utilisez le mode complet.';
 const CDF_UNAVAILABLE='Poste de commande indisponible : la fonction n’a pas pu être chargée. Rien n’a été ouvert ; le mode complet reste disponible.';
 const CDF_CHANGED='Action indisponible : la situation a changé. Rien n’a été ouvert ni enregistré ; vérifiez l’écran avant de recommencer.';
 // Mini-delta : Installer, Passage et Fiche table du Poste. Le Poste est un FRÈRE de `root` : ses clics n'atteignent
 // pas le gestionnaire d'Express. Ils sont donc remis ICI, explicitement, à ce même gestionnaire (expressAction),
 // qui ouvre la fiche habituelle ; aucune écriture, aucun moteur ici. Tout est relu au clic, sans attente entre le
 // contrôle et l'ouverture ; au moindre écart rien ne s'ouvre.
 const CDF_ACTIONS=Object.freeze({select:'install',passage:'walkIn','inspect-table':'inspect'});
 // Passage : proposé seulement quand Express l'accepterait (service de passage ouvert).
 const cdfCapabilities=can=>Object.create(can,{walkIn:{get:()=>can.walkIn===true&&Boolean(window.ReservationEngine&&passageService(window.ReservationEngine,Date.now()))}});
 function cdfDelegate(post,{action,value}){
  const capability=Object.hasOwn(CDF_ACTIONS,action)?CDF_ACTIONS[action]:null;
  if(!capability||cdfPost!==post)return;
  if(!cdfManagerWanted()||window.RestoNotificationContext!==post.ctx||currentScope()!==post.scope||!post.guard.valid()){
   cdfGesture++;cdfClose();cdfNotice('session');return;
  }
  const state=readLive(),row=action==='select'?state.reservations.find(item=>item.id===value):null;
  const supported=action==='select'?Boolean(row&&isWaiting(row)&&post.mounted.adapter.claimOf(row)!=='other'):
   action==='passage'?Boolean(state.passageService):
   state.tables.some(table=>table.active!==false&&String(table.number)===value);
  if(!styled||open||busy||navigator.onLine===false||!state.fresh||post.can[capability]!==true||!supported){
   post.mounted.view.update();cdfNotice('changed',post);return;
  }
  cdfClose();
  // Toujours le service réel, jamais une simulation restée chargée (même règle que « Passage sans réservation »).
  demo?.close();demo=demoRelease=null;
  resetView();
  cdfTail=true;
  setOpen(true,post.returnFocus);
  if(open)void expressAction({action,value});
 }
 // Second clic d'un double clic parti du Poste : il tomberait sur la fiche qui vient de s'ouvrir dessous.
 let cdfTail=false;
 for(const name of ['mousedown','click'])window.addEventListener(name,event=>{
  if(!cdfTail)return;
  if(event.detail>1){event.preventDefault();event.stopImmediatePropagation();}else cdfTail=false;
 },true);
 function cdfLoadStyle(){
  cdfStyle??=new Promise((resolve,reject)=>{
   const link=document.createElement('link');link.rel='stylesheet';link.href=new URL('../ui/coupdefeu/cdf.css?v=lfcdf-r1',import.meta.url).href;
   link.onload=()=>resolve();link.onerror=()=>{link.remove();cdfStyle=null;reject(Error('cdf.css'));};document.head.append(link);
   // Pendant le Poste : l'astuce flottante du Manager ne recouvre pas la vue (présentation seule).
   const quiet=document.createElement('style');quiet.textContent='html.rmCdfManagerActive .rm-palette-hint{display:none!important}';document.head.append(quiet);
  });
  return cdfStyle;
 }
 function cdfClose(){
  const post=cdfPost;if(!post)return;cdfPost=null;
  for(const node of post.inerted)node.inert=false;
  post.guard.destroy();post.resync.destroy();post.mounted.destroy();post.host.remove();
  for(const [name,fn] of post.listeners)window.removeEventListener(name,fn);
  document.documentElement.classList.remove('rmCdfManagerActive');
  launch.setAttribute('aria-expanded','false');mobileLaunch.setAttribute('aria-expanded','false');
  post.returnFocus?.focus?.({preventScroll:true});
 }
 async function cdfOpenOnce(c,returnFocus){
  if(!cdfStillValid(c))return;
  let modules,auth,sid0=null,sessionModule;
  try{
   // Session du GESTE : lue avant les imports du Poste (un changement pendant l'import est ainsi détecté).
   sessionModule=await cdfPreloadSession();
   if(!sessionModule){if(cdfStillValid(c))cdfNotice('unavailable');return;}
   auth=await sessionModule.hostAuth();
   sid0=await sessionModule.readSessionId(auth);
   if(!cdfStillValid(c))return;
   if(!sid0){cdfNotice('session');return;}
   modules=await Promise.all([import('../ui/coupdefeu/cdf-host-adapter.mjs?v=lfcdf-r1'),import('../ui/coupdefeu/cdf-view.mjs?v=lfcdf-r1'),
    import('../ui/coupdefeu/cdf-manager-resync.mjs?v=lfcdf-r1'),cdfLoadStyle()]);
  }catch(error){window.RestoErrors?.diagnostic?.('cdf-manager',error);if(cdfStillValid(c))cdfNotice('unavailable');return;}
  if(!cdfStillValid(c))return;
  const [{mountManagerPosteCommande,frameKey},{mountCommandView},{createManagerResync}]=modules,{createSessionGuard}=sessionModule;
  const guard=await createSessionGuard({auth,userId:c.ctx.userId,onLost:()=>{cdfGesture++;cdfClose();}});
  // Session illisible, autre utilisateur, ou session changée depuis le geste : rien n'est monté (fail closed).
  if(!guard||guard.key()!==sid0||!cdfStillValid(c)){guard?.destroy();if(cdfStillValid(c))cdfNotice('session');return;}
  const host=element('section','','rmCdfManager');host.id='rmCdfManager';host.setAttribute('aria-label','Poste de commande');
  host.style.cssText='position:fixed;inset:0;z-index:1000;overflow:auto;background:var(--cmd-bg,#f3f6f1)';
  document.body.append(host);
  let mounted=null,can=null;
  const resync=createManagerResync({win:window,frameOf:()=>mounted?frameKey(mounted.adapter.read()):null,session:()=>guard.key()});
  mounted=mountManagerPosteCommande(host,{win:window,readPlan,enabled:true,mountView:(node,options)=>mountCommandView(node,{...options,can:can=cdfCapabilities(options.can)}),requireAtomic:true,
   resyncProof:resync.proof,...(resync.available()?{onResync:()=>resync.request()}:{}),onReload:()=>location.reload(),
   // B3bR2 : chaque envoi lié à la session de connexion prouvée par la garde (sinon refus, rien n'est envoyé).
   bindSession:()=>guard.valid()?{session:guard.key(),user:c.ctx.userId}:null,
   nav:[{label:'Mode complet',href:'#rm-mode-complet',icon:'map'},{label:'Coup de feu',href:'#rush',icon:'zap',current:true}]});
  // Contrôleur chargé sans garantie « chemin versionné seul » (module ancien en cache, etc.) : rien n'est monté.
  if(mounted&&(mounted.adapter.controller.atomicOnly!==true||mounted.adapter.controller.sessionBound!==true)){mounted.destroy();mounted=null;}
  if(!mounted){guard.destroy();resync.destroy();host.remove();cdfNotice('unavailable');return;}
  const listeners=[
   // Échap : ferme le Poste, sauf si une fenêtre du Poste (confirmation, tiroir) est ouverte — elle se ferme d'abord.
   ['keydown',event=>{if(event.key!=='Escape'||event.defaultPrevented||!cdfPost||cdfPost.host.querySelector('dialog[open]'))return;event.preventDefault();cdfClose();}]
  ];
  for(const [name,fn] of listeners)window.addEventListener(name,fn);
  host.addEventListener('click',event=>{if(!event.target.closest?.('a[href="#rm-mode-complet"]'))return;event.preventDefault();cdfClose();});
  // Après la garde de la vue (capture) : une seule délégation, à l'Express de cette page.
  host.addEventListener('click',event=>{const target=event.target.closest?.('button[data-action]');if(target&&!target.disabled&&cdfPost)cdfDelegate(cdfPost,target.dataset);});
  // Le Manager reste en place dessous mais hors d'atteinte (clavier, lecteur d'écran) tant que le Poste est ouvert.
  const inerted=[...document.body.children].filter(node=>node!==host&&!node.inert&&node.tagName!=='SCRIPT');
  for(const node of inerted)node.inert=true;
  cdfPost={host,mounted,resync,guard,listeners,returnFocus,inerted,can,ctx:c.ctx,scope:c.scope};
  // Focus initial sur la région stable « Coup de feu » (tabindex -1 ; le titre h1 est re-rendu).
  host.querySelector('[data-cdf="cmd"]')?.focus?.({preventScroll:true});
  document.documentElement.classList.add('rmCdfManagerActive');
  launch.setAttribute('aria-expanded','true');mobileLaunch.setAttribute('aria-expanded','true');
 }
 function openFromLaunch(returnFocus){
  if(!cdfManagerWanted()){setOpen(true,returnFocus);return;}
  if(cdfPost)return;
  document.getElementById('rmCdfNotice')?.remove();
  const intent=cdfIntent();
  cdfQueue=cdfQueue.then(()=>cdfOpenOnce(intent,returnFocus)).catch(()=>{});
 }
 // Élément d'origine réel (comportement #467 : setOpen capturait document.activeElement), par exemple le bouton
 // « Coup de feu » du bureau Tables qui clique le lanceur caché ; repli sûr sur le lanceur si rien de valide.
 const launchOpener=()=>{const a=document.activeElement;return a&&a!==document.body&&a.isConnected&&typeof a.focus==='function'?a:launch;};
 launch.addEventListener('click',()=>openFromLaunch(launchOpener()));
 // The supplied panel takes the first simulation key. Keep a different venue's
 // fictional departure details out of the active simulation.
 window.addEventListener('click',event=>{
  if(!open||!demo||!event.target.closest?.('#rmExpress .rmExpressTile[data-cf-arm]')||matchingSimulationStorage())return;
  event.preventDefault();event.stopPropagation();
  message('La fiche de cette table est indisponible pour la simulation active.');
 },true);
 mobileLaunch.addEventListener('click',()=>{
  if(!canOpen()||!styled)return;
  accountToggle?.click();
  openFromLaunch(accountToggle);
 });
 search.addEventListener('input',()=>{if(!search.value.trim())otherDates=false;update();});
 $('[data-guests]').addEventListener('input',()=>{passageTable=null;invalidateOccupant();update();});
 $('[data-guest-type]').addEventListener('change',()=>{invalidateOccupant();update();});
 $('[data-guest-name]').addEventListener('input',()=>{invalidateOccupant();update();});
 $('[data-installed-editor]').addEventListener('input',()=>{if(editing){editing.challenge=null;drawInstalledEditor(snapshot());}});
 $('[data-edit-destination-tiles]').addEventListener('change',event=>{
  if(!editing||!event.target.matches('input[type=radio]'))return;
  const state=snapshot(),row=state.reservations.find(item=>item.id===editing.id);
  if(!row)return;
  $('[data-edit-destination]').value=event.target.value;
  editing.challenge=null;
  showMoveRoom(state,row,event.target.value);
  drawInstalledEditor(state);
 });
 $('[data-edit-guests]').addEventListener('input',()=>{
  const state=snapshot(),row=state.reservations.find(item=>item.id===editing?.id);
  if(row)drawMoveDestinations(state,row,$('[data-edit-guests]').valueAsNumber);
 });
 $('[data-guest-room]').addEventListener('input',()=>{invalidateOccupant();update();});
 window.addEventListener('offline',invalidateOccupant);
 function sheetValues(panel){
  return JSON.stringify([...$(panel).querySelectorAll('input,select')].map(field=>field.value));
 }

 async function dismissSheet(){
  if(busy||dismissPending)return;
  const draft=editing,opening=passage,requestedScope=scope,record=selectedId,table=inspectedTable;
  const panel=draft?'[data-installed-editor]':opening?'[data-passage]':null;
  const initial=draft?.initial??passageInitial;
  const values=panel?sheetValues(panel):null;
  if(panel&&(values!==initial||opening&&passageTable!==null)){
   dismissPending=true;
   const warning='Vos modifications non enregistrées seront perdues si vous fermez la fiche.';
   let accepted;
   try{
    accepted=window.RestoDialog?await window.RestoDialog.confirm(warning,{
     title:'Modifications non enregistrées',acceptLabel:'Fermer sans enregistrer',danger:true
    }):window.confirm(warning);
   }finally{dismissPending=false;}
   if(!accepted||!open||busy||scope!==requestedScope||editing!==draft||passage!==opening||
      selectedId!==record||inspectedTable!==table||sheetValues(panel)!==values)return;
  }
  selectedId=inspectedTable=selectedTable=selectedPlan=passageTable=editing=passageInitial=null;
  passage=otherDates=false;
  placementMode='seat';passagePlan=null;$('[data-passage-details]').open=false;
  invalidateOccupant();
  $('[data-guests]').value='2';$('[data-guest-type]').value='external';
  $('[data-guest-room]').value='';$('[data-guest-name]').value='';
  $('[data-other-tables]').open=false;
  delete root.dataset.cfMin;
  $('[data-reservation]').scrollTop=0;$('[data-passage]').scrollTop=0;
  search.value='';message('');
  update();
  $('[data-list-title]').focus();
 }

 function selectRecord(id,table){
  placementMode='seat';
  editing=null;selectedId=id??null;inspectedTable=selectedId?null:table;
  selectedTable=selectedPlan=null;invalidateOccupant();passage=false;
  $('[data-other-tables]').open=false;message('');update();
  $('[data-booking] h2')?.focus();
 }
 // The previous day's occupied tables stay releasable from Live Floor only.
 const carriedFloorSeat=(state,row)=>row?.status==='seated'&&row.tables.length>0&&row.date<state.now.date;
 const floorReady=()=>Boolean(styled&&!open&&!busy&&canOpen()&&window.RestoPlacement);
 function openFromFloor(request,{enter,leave}){
  if(!simulationAllowed||!floorReady()||window.RestoScreens?.current()!=='live-floor')return false;
  const state=readLive();
  if(!state.fresh||state.scope!==request.scope||state.revision!==request.revision||
     window.RestoLiveFloorSnapshotScope!==request.scope)return false;
  const tables=request.tables.map(({id,number})=>state.tables.find(table=>table.id===id&&table.number===number));
  if(tables.some(table=>!table||table.active===false))return false;
  const row=state.reservations.find(item=>item.id===request.reservationId);
  if(request.reservationId&&(!row||row.status!==request.status||!(belongsToService(state,row)||carriedFloorSeat(state,row))))return false;
  if(!row&&(!state.passageService||tables.length>1))return false;
  demo?.close();demo=demoRelease=null;
  resetView();
  floorSession={leave};
  root.setAttribute('data-live-floor','');
  enter();
  setOpen(true);
  if(row){
   selectRecord(row.id,null);
   if(isWaiting(row)&&tables.length){
    const key=tables.map(table=>table.number).join(',');
    const plan=placementPreview(state,row.id,key);
    if(plan.ok){selectedTable=key;selectedPlan=plan;}
    else message(plan.message);
   }
  }else{
   passage=true;roomId=tables[0]?.roomId??null;
   passageInitial=sheetValues('[data-passage]');
   if(tables.length){
    const plan=adapter().previewWalk(state,$('[data-guests]').valueAsNumber,[tables[0].number]);
    if(plan.ok){passageTable=String(tables[0].number);passagePlan=plan;}
    else message(plan.message);
   }
  }
  update();
  if(passage)$('[data-passage] h2').focus();
  return true;
 }
 if(!employee)window.RestoExpressFloor=Object.freeze({ready:floorReady,open:openFromFloor});
 root.addEventListener('restomanager:express-table',event=>{
  const row=snapshot().reservations.find(item=>item.status==='seated'&&item.tables.includes(Number(event.detail)));
  if(row)selectRecord(row.id,null);
 });
 root.addEventListener('click',event=>{
  const target=event.target.closest('button[data-action]');if(!target||target.disabled)return;
  void expressAction(target.dataset);
 });
 async function expressAction({action,value}){
  if(action==='close'){setOpen(false);return;}
  if(employee&&action==='employee-record'){
   const state=snapshot();const row=state.reservations.find(item=>item.id===value);
   const escort=state.escortHold===undefined?'legacy':employee.escortDecision?.(row)??'unknown';
   if(row&&state.fresh&&(state.employeeRights?.workPolicy===undefined||(row.status==='seated'?state.employeeRights.canRelease===true:state.employeeRights.canAccompany===true))&&(row.status==='seated'||['legacy','resume','acquire'].includes(escort))){setOpen(false);employee.openReservation(row.id);}
   return;
  }
  if(action==='simulation'){void switchSource();return;}
  if(action==='dismiss-sheet'){void dismissSheet();return;}
  if(action==='room'||action==='all-rooms'){
   invalidateOccupant();
   roomId=value||null;
   const tables=snapshot().tables;
   if(roomId&&tables.find(table=>table.number===Number(selectedTable?.split(',')[0]))?.roomId!==roomId)selectedTable=selectedPlan=null;
   if(roomId&&tables.find(table=>table.number===Number(passageTable?.split(',')[0]))?.roomId!==roomId)passageTable=null;
   $('[data-floor]').open=true;
   update();
   if(action==='all-rooms')$('[data-action=room]').focus();
   return;
  }
  if(action==='toggle-arrivals'){
   if(collapsedArrivals.has(value))collapsedArrivals.delete(value);else collapsedArrivals.add(value);
   update();return;
  }
  if(action==='other-dates')otherDates=!otherDates;
  if(action==='select'||action==='inspect-table'){
   const table=action==='inspect-table'?Number(value):null;
   const id=table===null?value:snapshot().reservations.find(row=>row.status==='seated'&&row.tables.includes(table))?.id;
   selectRecord(id,table);
   return;
  }
  if(action==='edit-installed'||action==='move-installed'){startInstalledEditor(snapshot(),action==='move-installed');return;}
  if(action==='save-installed'){submitInstalledEditor();return;}
  if(action==='cancel-installed'){editing=null;update();$('[data-action=edit-installed]')?.focus();return;}
  if(action==='quick-release'||action==='undo-release'){
   const state=snapshot(),hook=window.RestoExpressRelease;
   if(busy||!hook||!canPreview(state))return;
   const row=state.reservations.find(item=>item.id===selectedId);
   const undo=action==='undo-release';
   const details=undo?quickUndo:row?.status==='seated'&&(belongsToService(state,row)||(floorSession&&carriedFloorSeat(state,row)))&&{
    reservationId:row.id,tables:[...row.tables],version:row.editVersion,revision:state.revision
   };
   if(!details||undo&&Date.now()>=details.expiresAt)return;
   const expectedScope=scope;
   if(!undo){
    const table=tableLabel(details.tables),session=floorSession;
    if(releasePrompt)return;
    if(!window.RestoDialog?.confirm){message('Confirmation indisponible. Rechargez avant de libérer la table.');return;}
    const prompt={};releasePrompt=prompt;
    let accepted=false;
    try{
     accepted=await window.RestoDialog.confirm(`Confirmez que ${table} est vide. Elle reviendra dans les propositions.`,
      {title:`Libérer ${table} ?`,acceptLabel:`Libérer ${table}`,danger:true,variant:'express'});
    }catch{if(open&&floorSession===session&&scope===expectedScope)message('Confirmation indisponible. Réessayez.');}
    finally{if(releasePrompt===prompt)releasePrompt=null;}
    if(!accepted||!open||busy||floorSession!==session||scope!==expectedScope||scope!==currentScope()||
       selectedId!==details.reservationId||hook!==window.RestoExpressRelease)return;
    const latest=snapshot(),current=latest.reservations.find(item=>item.id===details.reservationId);
    if(!canPreview(latest)||latest.revision!==details.revision||current?.status!=='seated'||
       current.editVersion!==details.version||current.tables.join(',')!==details.tables.join(',')){
     message('Le service a changé. Vérifiez la table avant de la libérer.');return;
    }
   }
   const pending=hook[undo?'undo':'release'](details);
   editing=null;busy=true;message('');update();
   void (async()=>{
    try{
     const result=await pending;
     if(!open||scope!==expectedScope||scope!==currentScope()||hook!==window.RestoExpressRelease)return;
     quickUndo=result.ok&&!undo?{...details,expiresAt:Date.now()+8000}:null;
     if(quickUndo){
      const receipt=quickUndo;
      window.setTimeout(()=>{if(quickUndo===receipt){quickUndo=null;update();}},8000);
     }
     message(result.ok?(undo?'Libération annulée.':`${tableLabel(details.tables)} libérée.`):result.message);
    }catch(error){if(open&&scope===expectedScope)message(error.message);}
    finally{
     if(scope===expectedScope){busy=false;update();}
    }
   })();
   return;
  }
  if(action==='handoff'&&canAct()){
   if(handoffs.has(selectedId))handoffs.delete(selectedId);else handoffs.add(selectedId);
   message('Dossiers « À reprendre » mis à jour sur cet appareil.');
  }
  if(action==='choose'){
   const state=snapshot();if(!canPreview(state)||busy)return;
   const chosenId=selectedId,chosenScope=scope;
   const plan=placementPreview(state,selectedId,value);
   if(plan.ok){selectedTable=value;selectedPlan=plan;message('');}
   else message(plan.message);
   update();
   if(!employee&&plan.ok&&open&&scope===chosenScope&&selectedId===chosenId&&selectedTable===value&&selectedPlan){
    const confirm=$('[data-action=install]');
    if(confirm&&!confirm.disabled&&!confirm.closest('[hidden]')&&confirm.getClientRects().length){
     confirm.focus({preventScroll:true});confirm.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
    }
   }
   return;
  }
  if(action==='placement-mode'&&advancedPlacement()&&!busy){
   placementMode=placementMode==='reassign'?'seat':'reassign';
   selectedTable=selectedPlan=null;
   $('[data-other-tables]').open=placementMode==='reassign';
   message('');update();return;
  }
  if(action==='install'&&selectedPlan){
   const plan=selectedPlan;
   void run('seat',async(adapter,sameContext)=>{
    const result=await adapter.seat(plan);if(!sameContext())return;
    handoffs.delete(result.reservationId);selectedTable=selectedPlan=null;
    const status=result.verified===false?' Synchronisation en attente.':'';
    const operation=plan.mode==='reassign'?'réaffectation enregistrée':'installation enregistrée';
    message(`${demo?'Simulation · ':''}${operation} en ${tableLabel(result.targetTables)}.${status}`);
   });return;
  }
  if(action==='passage'&&canPreviewPassage(snapshot())&&!busy){
   passage=true;editing=null;passageTable=passagePlan=null;$('[data-passage-details]').open=false;
   passageInitial=sheetValues('[data-passage]');invalidateOccupant();message('');update();$('[data-passage] h2').focus();return;
  }
  if(action==='walk-table'&&canPreviewPassage(snapshot())&&!busy){
   const plan=adapter().previewWalk(snapshot(),$('[data-guests]').valueAsNumber,parseTables(value));
   if(plan.ok){passageTable=value;passagePlan=plan;message('');invalidateOccupant();}
  }
  if(action==='install-passage'){submitPassage(null);return;}
  if(action==='confirm-occupant'&&occupant){submitPassage(occupant);return;}
  if(action==='cancel-occupant'){occupant=null;update();$('[data-action=install-passage]').focus();return;}
  if(action==='view-occupant'&&occupant){
   selectedId=occupant.reservationId;selectedTable=selectedPlan=occupant=null;passage=false;
   update();$('[data-booking] h2')?.focus();return;
  }
  update();
 }

 for(const event of ['restomanager:notification-context','restomanager:placement-ready'])window.addEventListener(event,update);
 for(const event of ['restomanager:supabase-snapshot','restomanager:connection-state','restomanager:employee-snapshot','restomanager:escort-claims','online','offline'])window.addEventListener(event,()=>{if(!live)update();});
 window.addEventListener('restomanager:screen',()=>{if(open)setOpen(false);});
 window.setInterval(()=>{if(open&&!demo)update();},30000);
 update();
 if(employee)return {open:()=>setOpen(true),close:()=>{setOpen(false);resetView();draw(employee.empty());}};
}
