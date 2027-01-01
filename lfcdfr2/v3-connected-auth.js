import {managerLoginPath} from '../ui/employee/rm-employee-navigation.mjs?v=rm366-nav1';
import {RM384_ROOM_STATE_RACCORD} from '../service-rooms/placement-scope.mjs?v=rm384-placement2';
import {supabase,requireStaff,subscribeSharedService,loadSharedService} from '../supabase-service-bridge.js?v=20261117-rm012-rm05c1-mentions2-lf405-claim1';
import {installFeedback} from '../service-v3-feedback.js?v=20261116-rm013a3';
import {installTutorial} from '../service-v3-tutorial.js?v=20261228-lf411-lfdeskguide1-lfrecdoc1';
import {prepareServiceSnapshot} from '../service-snapshot.js?v=2027.4-minuit3-rm05c1-lf382-mentions2';
import {canWrite,readServiceState,readEscortClaimsProjection} from '../service-sync.js?v=20261108-tables-display-rm05c1-mentions2-lf405-claim1';
import {decodeBookingDetails} from '../reservation-details.js?v=20261108-tables-display';
// #173 lot 5 — carte du jour dans Gestion, ÉTEINTE. L'allumer demande l'accord du propriétaire, une nouvelle version et les fichiers dans sw.js.
// Éteinte, ou ailleurs que sur ces deux origines DEV exactes : rien n'est chargé, affiché ni demandé.
const RM173_DAILY_MENU_RACCORD=false;
const RM173_DAILY_MENU_ORIGINS=Object.freeze(['https://dev.livefloor.fr','https://restomanager-v3-supabase-integration.onrender.com']);
const RM173_DAILY_MENU_RECHECK_GAP=60000;
const RM173_DAILY_MENU_WATCH=20000;
const RM173_DAILY_MENU_READ_LIMIT=8000;
let dailyMenuHost=null,dailyMenuContext=null,dailyMenuSession=null,dailyMenuStop=null,dailyMenuFresh=null,dailyMenuTurn=0,dailyMenuPending=null,dailyMenuLast=-Infinity,dailyMenuReading=null,dailyMenuTimer=null;
function dailyMenuAllowed(){
 return RM173_DAILY_MENU_RACCORD&&RM173_DAILY_MENU_ORIGINS.includes(location.origin)&&document.querySelector('meta[name="restomanager-channel"]')?.content==='dev'
  &&window.RestoReception===false&&window.RestoNotificationContext?.role==='fb_admin';
}
// Branché, et toujours pour la personne, l'établissement et le rôle du branchement : ce contexte figé n'est jamais recréé.
function dailyMenuReady(){return dailyMenuHost!==null&&dailyMenuAllowed()&&window.RestoNotificationContext===dailyMenuContext}
function connectDailyMenu(host,context,session){dailyMenuHost=host;dailyMenuContext=context;dailyMenuSession=session;dailyMenuStop=new AbortController()}
function revokeDailyMenu(){dailyMenuTurn++;dailyMenuStop?.abort();clearTimeout(dailyMenuPending);clearTimeout(dailyMenuTimer);dailyMenuPending=dailyMenuTimer=null}
// La session n'est plus celle du branchement : rubrique, saisie et traces du menu effacées. Les autres espaces gardent leur propre règle.
function closeDailyMenu(){const host=dailyMenuHost;revokeDailyMenu();dailyMenuHost=dailyMenuContext=dailyMenuSession=null;host?.revoke()}
// Identifiant de la session Auth, stable d'un renouvellement à l'autre et nouveau à chaque connexion. Lu dans le jeton même qui sera envoyé :
// le serveur en contrôle la signature. Absent, illisible ou pour une autre personne : null, donc refus.
function dailyMenuClaims(session){
 try{
  const claims=JSON.parse(atob(session.access_token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));
  return typeof claims.sub==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(claims.session_id)?claims:null;
 }catch{return null}
}
function dailyMenuSessionId(session,userId){const claims=dailyMenuClaims(session);return claims&&claims.sub===userId&&session.user?.id===userId?claims.session_id:null}
// Utilisable pendant un rappel Auth : compare la session reçue, ne demande rien.
function verifyDailyMenuSession(session){
 if(dailyMenuHost===null)return false;
 if(dailyMenuSessionId(session,dailyMenuContext.userId)===dailyMenuSession)return true;
 closeDailyMenu();return false;
}
// Témoin : la session rangée par le client Auth, lue sur place. Ni réseau, ni verrou, ni renouvellement : valable hors ligne et même jeton expiré.
// « same » : celle du branchement, encore valable. « other » : absente, d'une autre personne ou d'une autre connexion. « unknown » : rien ne peut
// être prouvé, ou la session est expirée.
// Échéance du jeton et échéance rangée : deux nombres, égaux à 5 s près, et pas encore passés à l'horloge du poste.
function dailyMenuCurrent(exp,stored){return Number.isFinite(exp)&&Number.isFinite(stored)&&Math.abs(exp-stored)<=5&&Math.min(exp,stored)*1000>Date.now()}
function dailyMenuWitness(userId,expected){
 try{
  const {storage,storageKey}=supabase.auth,raw=storage.getItem(storageKey);
  if(raw===null)return 'other';
  const session=JSON.parse(raw),claims=dailyMenuClaims(session);
  if(!claims)return 'unknown';
  if(dailyMenuSessionId(session,userId)!==expected)return 'other';
  return dailyMenuCurrent(claims.exp,session.expires_at)?'same':'unknown';
 }catch{return 'unknown'}
}
// Décide dans la même tâche. Autre session : menu effacé. Rien de prouvable : voilé et muet, sans rien détruire, jusqu'à la même session.
function proveDailyMenu(){
 if(!dailyMenuReady())return 'other';
 const seen=dailyMenuWitness(dailyMenuContext.userId,dailyMenuSession);
 if(seen==='other')closeDailyMenu();else dailyMenuHost.veil(seen==='unknown'?'unproven':document.hidden?'hidden':'');
 return seen;
}
// Page visible : relue toutes les 20 s, sans dépendre d'un geste, d'un appel ou d'un évènement Auth. Cachée : voilée, aucune relecture avant le retour.
function watchDailyMenu(){
 clearTimeout(dailyMenuTimer);dailyMenuTimer=null;
 if(!dailyMenuReady())return;
 if(document.hidden)return dailyMenuHost.veil('hidden');
 if(proveDailyMenu()!=='other')dailyMenuTimer=setTimeout(watchDailyMenu,RM173_DAILY_MENU_WATCH);
}
function pauseDailyMenu(){clearTimeout(dailyMenuTimer);dailyMenuTimer=null;if(dailyMenuReady())dailyMenuHost.veil('hidden')}
function listenDailyMenu(){
 const {signal}=dailyMenuStop;
 document.addEventListener('visibilitychange',watchDailyMenu,{signal,capture:true});
 for(const name of ['focus','pageshow'])window.addEventListener(name,watchDailyMenu,{signal});
 window.addEventListener('pagehide',pauseDailyMenu,{signal});
 // Un autre onglet a changé la session : vu tout de suite, même caché.
 window.addEventListener('storage',event=>{if(event.key===null||event.key===supabase.auth.storageKey)proveDailyMenu()},{signal});
}
const dailyMenuError=code=>Object.assign(Error(code),{code});
// Lecture par le client Auth, qui peut attendre le réseau ou un verrou : une seule à la fois, et jamais plus de 8 s d'attente.
function readDailyMenuSession(){
 dailyMenuReading??=supabase.auth.getSession().catch(error=>({error})).finally(()=>{dailyMenuReading=null});
 let clock;const limit=new Promise(done=>{clock=setTimeout(()=>done({error:dailyMenuError('OFFLINE')}),RM173_DAILY_MENU_READ_LIMIT)});
 return Promise.race([dailyMenuReading,limit]).finally(()=>clearTimeout(clock));
}
// « OFFLINE » : rien n'est parti et la saisie reste. « GONE » : le menu est effacé.
function requireDailyMenu(unknown){const seen=proveDailyMenu();if(seen!=='same')throw dailyMenuError(seen==='other'?'GONE':unknown)}
// Relit la session et rend son jeton si c'est toujours celle du branchement ; sinon null, menu effacé.
async function dailyMenuToken(){
 if(!dailyMenuReady())return null;
 requireDailyMenu('OFFLINE');
 const turn=dailyMenuTurn,read=await readDailyMenuSession();
 if(turn!==dailyMenuTurn||!dailyMenuReady())return null;
 if(read.error)throw dailyMenuError('OFFLINE');
 return verifyDailyMenuSession(read.data.session)?read.data.session.access_token:null;
}
// Seul passage des appels du menu. Le jeton vérifié est lié à l'appel : si la session change ensuite, le client ne peut pas en envoyer un autre.
// Une fermeture entre la vérification et l'envoi annule l'appel. Au retour, la session est revérifiée avant que l'écran ne lise la réponse :
// sinon rien n'en sort. Cela n'annule pas ce que le serveur a déjà fait ; une écriture dont la réponse est écartée reste « à vérifier ».
async function dailyMenuRpc(name,args){
 const turn=dailyMenuTurn,stop=dailyMenuStop,token=dailyMenuFresh??await dailyMenuToken();
 if(token===null||turn!==dailyMenuTurn)throw dailyMenuError('GONE');
 requireDailyMenu('OFFLINE');
 try{return await supabase.rpc(name,args).setHeader('Authorization','Bearer '+token).abortSignal(stop.signal)}
 finally{if(turn!==dailyMenuTurn)throw dailyMenuError('GONE');requireDailyMenu('NETWORK')}
}
async function openDailyMenu(connect,context){
 const turn=dailyMenuTurn,current=()=>turn===dailyMenuTurn&&dailyMenuAllowed()&&window.RestoNotificationContext===context;
 if(!current())return;
 const {data,error}=await readDailyMenuSession(),session=error?null:dailyMenuSessionId(data.session,context.userId);
 if(session===null||!current()||dailyMenuWitness(context.userId,session)!=='same')return;
 connectDailyMenu(connect({source:window,root:document.querySelector('[data-screen="administration"]'),rpc:dailyMenuRpc,identity:{restaurantId:context.restaurantId,userId:context.userId},enabled:true,verify:watchDailyMenu}),context,session);
 if(dailyMenuHost!==null){listenDailyMenu();watchDailyMenu()}
}
// Appelée pendant un rappel Auth : elle ne fait que noter. La vérification part ensuite, une seule à la fois, si rien n'a changé
// et si la session relue est bien celle du branchement. Une par minute au plus : avec une horloge de poste en avance,
// chaque lecture de session renouvelle le jeton et relancerait une vérification.
function scheduleDailyMenuRecheck(){
 if(dailyMenuTimer!==null){clearTimeout(dailyMenuTimer);dailyMenuTimer=setTimeout(watchDailyMenu)} // jeton renouvelé : relecture avancée, hors du rappel
 if(dailyMenuPending!==null||!dailyMenuReady())return;
 const turn=dailyMenuTurn;
 const job=dailyMenuPending=setTimeout(async()=>{
  let again=false;
  try{
   if(turn===dailyMenuTurn&&dailyMenuReady()){
    dailyMenuLast=performance.now();const token=await dailyMenuToken();
    // L'appel part dans la même tâche : il reprend le jeton vérifié à l'instant, sans une seconde lecture de la session.
    if(token!==null){dailyMenuFresh=token;try{dailyMenuHost.recheck()}finally{dailyMenuFresh=null}}
   }
  }catch{again=true} // reportée, jamais oubliée tant que rien n'a changé
  finally{if(dailyMenuPending===job)dailyMenuPending=null}
  if(again&&turn===dailyMenuTurn)scheduleDailyMenuRecheck();
 },Math.max(0,dailyMenuLast+RM173_DAILY_MENU_RECHECK_GAP-performance.now()));
}
function setNotificationContext(context){
 revokeDailyMenu(); // #173 : aucune vérification du menu ne survit à un changement de contexte
 const mount=document.getElementById('liveFloorMount');
 if(mount)mount.dataset.authResolved='true';
 window.RestoNotificationContext=context;
 window.RestoEscortClaims=null;
 if(!context)window.RestoLiveFloorSnapshotScope=null;
 window.dispatchEvent(new Event('restomanager:notification-context'));
}
// LF-CDF-01 (raccord) : époque de contexte monotone, incrémentée à CHAQUE annonce du contexte (A→B→A détectable
// même si un objet est réutilisé). setNotificationContext et le rappel Auth (#467) restent inchangés ; le contexte
// reste figé pour la même personne (une nouvelle session du même compte est traitée par la garde du Poste Manager et
// par le commit lié, qui lit le session_id du jeton envoyé).
let restoContextEpoch=0;
// Révocation du contexte (déconnexion, autre personne, autre restaurant, autre rôle, reconnexion) : le marqueur
// d'application de l'ancien contexte est effacé AVANT la nouvelle époque ; seul un instantané publié ensuite le repose.
window.addEventListener('restomanager:notification-context',()=>{window.RestoSharedApplied=null;window.RestoNotificationContextEpoch=++restoContextEpoch});
const style=document.getElementById('integrationGate');
const banner=document.createElement('section');banner.id='integrationBanner';
const label=document.createElement('span');label.textContent='Connexion en cours…';
const logout=document.createElement('button');logout.type='button';logout.textContent='Déconnexion';
logout.addEventListener('click',async()=>{
 logout.disabled=true;
 try{
  await window.RestoBookingDraft?.close();
  const {error}=await supabase.auth.signOut({scope:'local'});
  if(error)throw error;
  setNotificationContext(null);
  location.replace('login.html');
 }catch(error){
  logout.disabled=false;
  label.textContent='Déconnexion impossible. Vérifiez le réseau et réessayez.';
 }
});
banner.append(label,logout);
try{
 const {user:authUser,profile}=await requireStaff();
 window.RestoReception=profile.role==='reception';
 setNotificationContext(Object.freeze({userId:authUser.id,restaurantId:profile.restaurant_id,role:profile.role}));
 supabase.auth.onAuthStateChange?.((event,session)=>{
  if(event==='SIGNED_OUT'||session?.user&&session.user.id!==authUser.id)setNotificationContext(null);
  // Le contexte de page reste figé, mais le compte a pu changer d'établissement : le serveur tranche.
  else if(session&&verifyDailyMenuSession(session)&&event==='TOKEN_REFRESHED')scheduleDailyMenuRecheck();
 });
 // Keep the desktop rail aligned with the real responsive header height.
 // No polling or scroll handlers: ResizeObserver reacts only to actual header resizes.
 const appHeader=document.querySelector('body > header.top');
 if(appHeader&&typeof ResizeObserver!=='undefined'){
  const syncHeaderHeight=()=>document.documentElement.style.setProperty(
   '--resto-shell-top',Math.ceil(appHeader.getBoundingClientRect().height)+'px');
  syncHeaderHeight();
  new ResizeObserver(syncHeaderHeight).observe(appHeader);
 }
 const roleLabel=document.querySelector('#teamSpace span');
 if(roleLabel)roleLabel.textContent=window.RestoReception?'Espace Réception':'Espace Restaurant';
 const sidebarRole=document.getElementById('sidebarRole');
 if(sidebarRole)sidebarRole.textContent=window.RestoReception?'Espace Réception':'Espace Restaurant';
 const roleIcon=document.querySelector('#teamSpace i[data-lucide]');
 if(roleIcon)roleIcon.dataset.lucide=window.RestoReception?'clock-3':'utensils-crossed';
 const introDate=document.getElementById('introDateText');
 const dateInParis=new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',weekday:'long',day:'numeric',month:'long',year:'numeric'});
 function updateIntroDate(){
  if(introDate){
   const label=dateInParis.format(new Date());
   introDate.textContent=label.charAt(0).toUpperCase()+label.slice(1);
  }
 }
 updateIntroDate();
 setInterval(updateIntroDate,60000);
 const hourInParis=new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',hour:'2-digit',hourCycle:'h23'});
 function greet(){
  const hour=Number(hourInParis.formatToParts(new Date()).find(part=>part.type==='hour').value);
  const greeting=hour>=18||hour<5?'Bonsoir':'Bonjour';
  document.getElementById('teamGreeting').textContent=greeting+' l’équipe '+(window.RestoReception?'de réception':'du restaurant')+' !';
 }
 greet();
 setInterval(greet,60000);
 if(window.RestoReception){
  document.documentElement.classList.add('reception');
  // Reception handles hotel guests first; keep Restaurant's default unchanged.
  const bookingChoices=document.querySelector('#bookingForm .bookingTypeChoices');
  const hotelChoice=bookingChoices?.querySelector('input[value="hotel"][name="bookingTypeVisual"]');
  const bookingSelect=document.getElementById('bookingType');
  if(bookingChoices&&hotelChoice&&bookingSelect){
   bookingChoices.prepend(hotelChoice.closest('label'));
   hotelChoice.checked=true;
   bookingSelect.value='hotel';
   bookingSelect.dispatchEvent(new Event('change',{bubbles:true}));
  }
  // Reception can view automatically assigned tables but must never choose or change one.
  // Update the custom picker as soon as the authenticated role is known.
  window.RestoTableChoices?.refreshAll?.();
  // Remove the non-editable table input and its entire caption from Reception forms.
  for(const id of ['bookingTable','editTable']){
   const select=document.getElementById(id);
   const field=select?.closest('label');
   if(field){field.hidden=true;field.style.setProperty('display','none','important');}
   const picker=select?.parentElement?.querySelector('.tableChoice');
   if(picker){picker.hidden=true;picker.style.setProperty('display','none','important');}
  }
  document.querySelector('.managementIntro h1').textContent='Gestion · Réception';
  document.querySelector('.managementIntro p').textContent='Consultez les horaires partagés et retrouvez vos réglages et l’aide.';
  const receptionSettings=document.querySelector('#manageSettingsToggle .managementGroupWords');
  if(receptionSettings){receptionSettings.querySelector('strong').textContent='Paramètres de l’application';receptionSettings.querySelector('small').textContent='Apparence sur cet appareil';}
  // Réception can consult the shared weekly schedule, never edit it.
  const receptionManagement=document.querySelector('[data-screen="administration"]');
  const receptionCategories=receptionManagement?.querySelector('.rmManagementCategoryContent');
  if(receptionCategories&&!document.getElementById('receptionWeeklyReadOnly')){
   const card=document.createElement('section');
   card.id='receptionWeeklyReadOnly';
   card.className='rmReceptionWeeklyReadonly';
   card.setAttribute('aria-label','Horaires du restaurant en lecture seule');
   const heading=document.createElement('div');heading.className='rmReceptionWeeklyHeading';
   const h=document.createElement('h2');h.textContent='Horaires du restaurant';
   const badge=document.createElement('span');badge.className='rmReceptionReadonlyBadge';badge.textContent='Lecture seule';
   heading.append(h,badge);
   const hint=document.createElement('p');hint.className='rmReceptionWeeklyHint';hint.textContent='Planning partagé avec le Restaurant. Les horaires sont modifiables uniquement par le responsable du Restaurant.';
   const grid=document.createElement('div');grid.className='rmReceptionWeeklyGrid';
   grid.setAttribute('role','list');
   card.append(heading,hint,grid);
   receptionCategories.prepend(card);
   const days=[['monday','Lundi'],['tuesday','Mardi'],['wednesday','Mercredi'],['thursday','Jeudi'],['friday','Vendredi'],['saturday','Samedi'],['sunday','Dimanche']];
   const update=()=>{
    const schedule=window.RestoSharedHours?.weeklySchedule;
    grid.replaceChildren();
    if(!schedule){
     const status=document.createElement('p');status.className='muted';status.textContent='Chargement des horaires partagés…';
     grid.append(status);return;
    }
    for(const [key,label] of days){
     const row=document.createElement('div');row.className='rmReceptionWeeklyDay';row.setAttribute('role','listitem');
     const dayName=document.createElement('strong');dayName.textContent=label;
     row.append(dayName);
     for(const [service,title] of [['lunch','Midi'],['dinner','Soir']]){
      const part=schedule[key]?.[service];
      const item=document.createElement('div');item.className='rmReceptionWeeklyService';
      const caption=document.createElement('small');caption.textContent=title;
      const val=document.createElement('span');
      const open=part?.enabled===true;
      val.textContent=open?String(part.start)+' – '+String(part.end):'Fermé';
      val.className=open?'rmReceptionWeeklyOpen':'rmReceptionWeeklyClosed';
      item.append(caption,val);row.append(item);
     }
     grid.append(row);
    }
   };
   window.addEventListener('restomanager:hours',update);
   window.addEventListener('restomanager:supabase-snapshot',update);
   update();
  }

  // The five menu destinations keep the same hierarchy on both staff roles.
  // Reception sees the read-only service overview, never restaurant passage actions.
  const reservationHeading=document.querySelector('#reservationForm .actionPanelBody h2');
  if(reservationHeading)reservationHeading.textContent='Nouvelle réservation';
  const serviceLink=document.querySelector('.sidebar a[href="#passages"]');
  const serviceSidebar=serviceLink?.querySelector('span');
  if(serviceSidebar)serviceSidebar.textContent='Suivi du service';
  const serviceMobile=document.querySelector('.mobileNavItem[data-nav="passages"]');
  const serviceMobileLabel=serviceMobile?.querySelector('span:last-child');
  if(serviceMobileLabel)serviceMobileLabel.textContent='Suivi';
  if(serviceMobile)serviceMobile.setAttribute('aria-label','Suivi du service');
  for(const link of [serviceLink,serviceMobile]){
   const existingIcon=link?.querySelector('svg, i[data-lucide]');
   if(!existingIcon)continue;
   const icon=document.createElement('i');
   icon.dataset.lucide='clock-3';
   icon.className='navSvgIcon';
   icon.setAttribute('aria-hidden','true');
   existingIcon.replaceWith(icon);
  }
  const serviceShortcut=document.querySelector('.quickAction[href="#passages"] span');
  if(serviceShortcut)serviceShortcut.textContent='Suivi du service';
 }
 window.RestoSharedReservations=[];
 window.RestoSupabaseReady=false;
 window.RestoSharedDataLoaded=false;
 const management=document.querySelector('[data-screen="administration"]')||document.getElementById('administration');
 if(!management)throw new Error('Espace Gestion introuvable');
 // Establishment identity is read from the RLS-protected restaurants table.
 // Never accept a restaurant identifier chosen by the browser's user.
 const establishment=document.createElement('details');
 establishment.className='managementGroup';
 establishment.id='manageEstablishment';
 establishment.open=true;
 const establishmentHead=document.createElement('summary');
 establishmentHead.className='managementGroupHead';
 establishmentHead.innerHTML='<span class="managementGroupIcon" aria-hidden="true"><i data-lucide="building-2"></i></span><span class="managementGroupWords"><strong>Mon établissement</strong><small>Restaurant ou hôtel associé à ce compte</small></span><span class="managementChevron" aria-hidden="true"><i data-lucide="chevron-down"></i></span>';
 const establishmentBody=document.createElement('div');
 establishmentBody.className='managementGroupBody';
 const establishmentName=document.createElement('p');
 establishmentName.id='currentEstablishmentName';
 establishmentName.setAttribute('role','status');
 establishmentName.setAttribute('aria-live','polite');
 establishmentName.textContent='Identification de l’établissement…';
 const establishmentHint=document.createElement('p');
 establishmentHint.className='muted';
 establishmentHint.textContent='Ce nom permettra d’identifier votre établissement dans les futurs signalements de problèmes. Seul un administrateur autorisé pourra le modifier.';
 establishmentBody.append(establishmentName,establishmentHint);
 establishment.append(establishmentHead,establishmentBody);
 management.prepend(establishment);
 if(profile.restaurant_id){
  try{
   const {data:restaurant,error:restaurantError}=await supabase.from('restaurants')
    .select('name').eq('id',profile.restaurant_id).single();
   if(restaurantError)throw restaurantError;
   const name=String(restaurant?.name||'').trim();
   if(!name)throw new Error('Nom non renseigné');
   establishmentName.textContent=name;
   window.RestoEstablishment={id:profile.restaurant_id,name};
   const venue=document.getElementById('teamVenue');
   if(venue){
    venue.textContent=name;
    venue.title=name;
    venue.setAttribute('aria-label',name);
   }
   const sidebarVenue=document.getElementById('sidebarVenue');
   if(sidebarVenue){sidebarVenue.textContent=name;sidebarVenue.title=name;}
  }catch(_error){
   establishmentName.textContent='Nom de l’établissement indisponible';
   const venue=document.getElementById('teamVenue');
   if(venue)venue.textContent='Établissement indisponible';
   const sidebarVenue=document.getElementById('sidebarVenue');
   if(sidebarVenue)sidebarVenue.textContent='Établissement indisponible';
  }
 }else{
  establishmentName.textContent='Établissement non identifié';
  const venue=document.getElementById('teamVenue');
  if(venue)venue.textContent='Établissement non identifié';
  const sidebarVenue=document.getElementById('sidebarVenue');
  if(sidebarVenue)sidebarVenue.textContent='Établissement non identifié';
 }
 const network=document.createElement('details');network.className='managementGroup';network.id='manageNetwork';
 const summary=document.createElement('summary');summary.className='managementGroupHead';summary.innerHTML='<span class="managementGroupIcon" aria-hidden="true"><i data-lucide="wifi"></i></span><span class="managementGroupWords"><strong>Réseau et synchronisation</strong><small>Connexion, compte et données partagées</small></span><span class="managementChevron" aria-hidden="true"><i data-lucide="chevron-down"></i></span>';
 const content=document.createElement('div');content.className='managementGroupBody';
 const description=document.createElement('p');description.setAttribute('role','status');description.textContent='Connexion au service en cours…';
 const lastSync=document.createElement('p');lastSync.className='muted';lastSync.textContent='Dernière synchronisation : en attente';content.append(description,banner,lastSync);network.append(summary,content);management.append(network);
 installFeedback({supabase,profile,management});
 installTutorial({user:authUser,profile,management});
 const employeeChannel=document.querySelector('meta[name="restomanager-channel"]')?.content;
 if(profile.role==='fb_admin'&&employeeChannel==='dev'&&
    (['restomanager-v3-supabase-integration.onrender.com','localhost','127.0.0.1'].includes(location.hostname)||location.origin==='https://dev.livefloor.fr')){
  void import('../ui/employee/rm-employee-manager.mjs?v=emp3-sess2-rm366-return1-lf405-claim1-lf366-policy1').then(({mountEmployeeManagement})=>
   mountEmployeeManagement(establishmentBody,supabase,authUser.id)).catch(()=>{});
  if(document.querySelector('meta[name="restomanager-hotel-reception"]')?.content==='on'){
   const listed=document.querySelector('meta[name="restomanager-hotel-post"]')?.content==='on';
   void import('../ui/reception-hotel/hotel-reception-manager.mjs?v=lf366resp1').then(({mountHotelReceptionManagement})=>
    mountHotelReceptionManagement(establishmentBody,supabase,authUser.id,{listed})).catch(()=>{});
  }
 }


 // Compact staff profile menu for touch devices. Uses the very same auth and realtime state.
 const accountToggle=document.getElementById('mobileAccountToggle');
 const accountMenu=document.getElementById('mobileAccountMenu');
 const accountLogout=document.getElementById('mobileAccountLogout');
 const accountRole=document.getElementById('mobileAccountRole');
 const accountName=document.getElementById('mobileAccountName');
 const accountRoleIcon=document.getElementById('mobileAccountRoleIcon');
 const accountSync=document.getElementById('mobileAccountSync');
 const accountSyncLabel=document.getElementById('mobileAccountSyncLabel');
 const accountSyncDetail=document.getElementById('mobileAccountSyncDetail');
 if(accountRole)accountRole.textContent=window.RestoReception?'Espace Réception':'Espace Restaurant';
 if(accountName)accountName.textContent=profile.display_name||('Compte '+(window.RestoReception?'Réception':'Restaurant'));
 if(accountRoleIcon)accountRoleIcon.dataset.lucide=window.RestoReception?'clipboard-list':'utensils-crossed';
 const closeAccountMenu=()=>{
  accountMenu.hidden=true;
  accountToggle.setAttribute('aria-expanded','false');
  accountToggle.setAttribute('aria-label','Ouvrir le menu du compte');
 };
 accountToggle?.addEventListener('click',()=>{
  const opening=accountMenu.hidden;
  accountMenu.hidden=!opening;
  accountToggle.setAttribute('aria-expanded',String(opening));
  accountToggle.setAttribute('aria-label',opening?'Fermer le menu du compte':'Ouvrir le menu du compte');
 });
 document.addEventListener('pointerdown',event=>{
  if(!accountMenu.hidden&&!accountMenu.contains(event.target)&&!accountToggle.contains(event.target))closeAccountMenu();
 });
 document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&!accountMenu.hidden){closeAccountMenu();accountToggle.focus();}
 });
 document.querySelectorAll('.mobileBottomNav a').forEach(link=>link.addEventListener('click',closeAccountMenu));
 document.getElementById('mobileAccountRefresh')?.addEventListener('click',()=>{closeAccountMenu();document.getElementById('refreshAppBtn')?.click();});
 // Accessible, branded confirmation instead of browser-native window.confirm.
 let logoutDialog=document.getElementById('restoLogoutDialog');
 if(!logoutDialog){
  logoutDialog=document.createElement('dialog');
  logoutDialog.id='restoLogoutDialog';
  logoutDialog.className='restoLogoutDialog';
  logoutDialog.setAttribute('aria-labelledby','restoLogoutTitle');
  logoutDialog.setAttribute('aria-describedby','restoLogoutDescription');
  logoutDialog.innerHTML='<div class="restoLogoutIcon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9"/></svg></div><h2 id="restoLogoutTitle">Se déconnecter ?</h2><p id="restoLogoutDescription">Vous allez quitter votre espace LiveFloor. Vous pourrez vous reconnecter à tout moment.</p><div class="restoLogoutActions"><button type="button" class="restoLogoutCancel">Rester connecté</button><button type="button" class="restoLogoutConfirm">Se déconnecter</button></div>';
  document.body.append(logoutDialog);
  logoutDialog.querySelector('.restoLogoutCancel').addEventListener('click',()=>logoutDialog.close());
  logoutDialog.querySelector('.restoLogoutConfirm').addEventListener('click',()=>{
   logoutDialog.close();
   logout.click();
  });
  logoutDialog.addEventListener('click',event=>{if(event.target===logoutDialog)logoutDialog.close();});
 }
 const requestLogout=()=>{
  if(logout.disabled||logoutDialog.open)return;
  closeAccountMenu();
  logoutDialog.showModal();
  logoutDialog.querySelector('.restoLogoutCancel').focus();
 };
 accountLogout?.addEventListener('click',requestLogout);
 if(accountLogout)new MutationObserver(()=>{accountLogout.disabled=logout.disabled;}).observe(logout,{attributes:true,attributeFilter:['disabled']});

 const badge=document.getElementById('syncBadge');
 // The sidebar reports the existing synchronization state; it does not guess from Wi-Fi alone.
 const sidebarConnection=document.getElementById('sidebarConnection');
 const sidebarConnectionLabel=document.getElementById('sidebarConnectionLabel');
 const sidebarLogout=document.getElementById('sidebarLogout');
 if(sidebarLogout){
  sidebarLogout.addEventListener('click',requestLogout);
  new MutationObserver(()=>{sidebarLogout.disabled=logout.disabled;}).observe(logout,{attributes:true,attributeFilter:['disabled']});
 }
 const refreshSidebarConnection=()=>{
  if(!sidebarConnection||!badge)return;
  const state=badge.dataset.state||'pending';
  sidebarConnection.dataset.state=state;
  const descriptions={ok:'Synchronisation active',pending:'Connexion en cours',error:'Connexion interrompue',readonly:'Consultation seule'};
  sidebarConnectionLabel.textContent=descriptions[state]||badge.textContent.trim()||'État inconnu';
  sidebarConnection.title=badge.textContent.trim();
 };
 refreshSidebarConnection();
 const refreshMobileConnection=()=>{
  if(!badge||!accountSync||!accountToggle)return;
  const state=badge.dataset.state||'pending';
  accountSync.dataset.state=state;
  accountToggle.dataset.state=state;
  const labels={ok:'Synchronisation active',pending:'Connexion en cours',error:'Synchronisation interrompue',readonly:'Consultation seule'};
  const details={ok:'Données à jour',pending:'Vérification des données partagées…',error:'Connexion au service interrompue',readonly:'Données consultables uniquement'};
  accountSyncLabel.textContent=labels[state]||badge.textContent.trim()||'État inconnu';
  accountSyncDetail.textContent=details[state]||'';
 };
 refreshMobileConnection();
 if(badge)new MutationObserver(refreshMobileConnection).observe(badge,{attributes:true,attributeFilter:['data-state'],childList:true,characterData:true,subtree:true});
 if(badge)new MutationObserver(refreshSidebarConnection).observe(badge,{attributes:true,attributeFilter:['data-state'],childList:true,characterData:true,subtree:true});
 badge.addEventListener('click',()=>{
  window.RestoScreens.show('administration');
  network.open=true;
  summary.focus();
  network.scrollIntoView({block:'center'});
 });
 if(window.lucide?.createIcons)window.lucide.createIcons();
 // #384: separate Gestion category, only the authenticated Restaurant manager.
 // The module remains dark until the complete capacity release is approved.
 if(RM384_ROOM_STATE_RACCORD&&profile.role==='fb_admin'&&document.querySelector('meta[name="restomanager-channel"]')?.content==='dev'){
  const {connectRoomManagerHost,connectRoomsBoardHost,connectManagerRoomProjection}=await import('../ui/service-rooms/room-manager-host.mjs?v=rm-design-01-raccord2-lf405-claim1');
  const {roomsBoardEnabled}=await import('../ui/service-rooms/rooms-board-flag.mjs?v=rm-design-01-raccord2');
  const roomHost={source:window,tableStore:TableStore,root:document.querySelector('[data-screen="administration"]'),rpc:(name,args)=>supabase.rpc(name,args),identity:{restaurantId:profile.restaurant_id,userId:authUser.id},enabled:RM384_ROOM_STATE_RACCORD};
  // RM-DESIGN-01-ROOMS-RACCORD: Gestion → Salles cards; historical category kept as fallback flag.
  if(roomsBoardEnabled(window))window.RestoRoomsBoardHost=await connectRoomsBoardHost(roomHost);
  else connectRoomManagerHost(roomHost);
  connectManagerRoomProjection({source:window,tableStore:TableStore,rpc:(name,args)=>supabase.rpc(name,args),identity:{restaurantId:profile.restaurant_id,userId:authUser.id},enabled:RM384_ROOM_STATE_RACCORD});
  // Responsible quick access from Live Floor / Coup de feu: same fb_admin gate and #395 controller.
  const {connectRoomsQuickAccess}=await import('../ui/service-rooms/rooms-quick-access.mjs?v=rm-design-01-raccord2-lf405-claim1');
  connectRoomsQuickAccess({source:window,tableStore:TableStore,rpc:(name,args)=>supabase.rpc(name,args),identity:{restaurantId:profile.restaurant_id,userId:authUser.id},enabled:RM384_ROOM_STATE_RACCORD});
 }
 // #173 : rubrique distincte « Carte du jour ». Un échec de chargement ne doit jamais gêner Gestion.
 if(dailyMenuAllowed()){
  const context=window.RestoNotificationContext;
  void import('../ui/daily-menu/daily-menu-host.mjs?v=rm173-lot2c4').then(({connectDailyMenuHost})=>openDailyMenu(connectDailyMenuHost,context)).catch(()=>{});
 }
 // RM-DESIGN-01-ROOMS-RACCORD: arrival threshold on the server's open seats for the date/service
 // (fb_admin: #395 contract; Reception: aggregated slot capacity only).
 if(RM384_ROOM_STATE_RACCORD&&['fb_admin','reception'].includes(profile.role)&&document.querySelector('meta[name="restomanager-channel"]')?.content==='dev'){
  const {connectArrivalBasis}=await import('../ui/service-rooms/arrival-basis-host.mjs?v=rm-design-01-raccord2-rec1');
  connectArrivalBasis({source:window,rpc:(name,args)=>supabase.rpc(name,args),identity:{restaurantId:profile.restaurant_id,userId:authUser.id,role:profile.role},enabled:RM384_ROOM_STATE_RACCORD});
  window.dispatchEvent(new Event('restomanager:arrival-basis'));
 }
 if(window.RestoReception){
  const {connectReception}=await import('../ui/reception/connected.mjs?v=recux2-recsuite1-rm384r4-rm406rec1-lfrecfix1-lf391desk3-lfrecmentions1');
  window.RestoReceptionSpace=await connectReception({supabase,profile,readServiceState,canWrite,onRefresh:error=>{
   if(error)showState('error','Synchronisation interrompue','Les données Réception sont en cours de vérification.');
   else {
    const writable=canWrite(window.RestoServiceCapabilities);
    showState(writable?'ok':'readonly',writable?'Synchronisation active':'Consultation seule','Réservations de l’hôtel et notifications actualisées.');
    lastSync.textContent='Dernière synchronisation : '+new Date().toLocaleString('fr-FR',{timeZone:'Europe/Paris'});
    window.RestoLastSyncAt=Date.now();
   }
  }});
  if(window.RestoReceptionSpace)window.RestoScreens.activateReception();
 }
 style.textContent=style.textContent.replace('body{visibility:hidden}','');
 const liveFloorMount=document.getElementById('liveFloorMount');
 if(liveFloorMount){
  liveFloorMount.dataset.shellReady='true';
  window.dispatchEvent(new Event('restomanager:livefloor-shell-ready'));
 }
 document.getElementById('integrationLoading')?.remove();
 label.textContent='Compte connecté · '+(profile.display_name||profile.role)+' · Lecture seule des données partagées';
 // Preserve all original navigation and view rendering. Prevent mutations on the
 // legacy localStorage-backed UI until they are replaced by server-side RPC calls.
 const allowedForms=window.RestoReception?['bookingForm','editForm','reportIssueForm']:['bookingForm','editForm','tableAdminForm','roomManagerForm','walkinForm','restaurantShiftForm','fusionForm','reportIssueForm'];
 const forbidden=e=>{
  const target=e.target;
  const form=target.closest?.('form');
  if(window.RestoReceptionSpace && target.closest?.('#rmConnectedReception'))return;
  // Room rename editors are created dynamically, without unique form IDs.
  // Only the Restaurant role may submit them, after shared data is writable.
  const permittedRoomRename=!window.RestoReception&&form?.classList.contains('roomManagerRenameForm');
  const permittedCloseout=!window.RestoReception&&window.RestoServiceCapabilities?.service_regularization===1&&form?.id==='rm012ConfirmationForm';
  const permittedWeb=!window.RestoReception&&window.RestoServiceCapabilities?.public_booking===1&&form?.id==='rm015WebSettings';
  const permittedEmployees=!window.RestoReception&&form?.dataset?.employeeOperation&&form.closest('#manageEmployees');
  const permittedHotel=!window.RestoReception&&form?.dataset?.form&&form.closest('#manageHotelReception');
  // Saisie rapide d'un plat : ajoute une ligne à l'écran, n'écrit rien. Chaque écriture passe ensuite par le contrôle du serveur.
  const permittedMenu=form?.classList?.contains('rmdm-quick')&&form.closest('#manageDailyMenu')&&dailyMenuReady();
  const permittedForm=form&&(allowedForms.includes(form.id)||permittedRoomRename||permittedCloseout||permittedWeb||permittedMenu||permittedEmployees||permittedHotel);
  if(e.type==='submit' && form && (!permittedForm||(!window.RestoSupabaseReady&&form.id!=='reportIssueForm'&&!permittedEmployees&&!permittedHotel&&!permittedMenu))){e.preventDefault();e.stopImmediatePropagation();const message=form.id==='bookingForm'?'Connexion en cours. Patientez avant d’enregistrer.':'Cette fonction de gestion est temporairement indisponible.';const feedback=document.getElementById(form.id==='bookingForm'?'bookingFeedback':form.id==='tableAdminForm'?'tableAdminFeedback':form.id==='fusionForm'?'fusionMessage':form.id==='restaurantShiftForm'?'shiftFeedback':'reservationMessage');if(feedback)feedback.textContent=message;label.textContent=message;return;}
  if(e.type==='click'){
   const btn=target.closest?.('button');
   if(!btn||btn===logout||btn.id==='reportIssueSubmit')return;
   // Accordion headers only navigate; names such as manageClosureToggle are not mutations.
   if(btn.classList?.contains('rmManagementCategoryButton'))return;
   const id=btn.id||'';
   if(['tableAdminSubmit','fusionSubmit','closureManual'].includes(id)&&!window.RestoReception&&window.RestoSupabaseReady)return;
   // Let view navigation, date selection, search and tabs work; block mutation buttons.
   if(/(?:save|submit|delete|remove|release|cancelReservation|confirmReservation|install|arrive|seated|noShow|complete|closure)/i.test(id)){
    e.preventDefault();e.stopImmediatePropagation();label.textContent='Modification indisponible.';const feedback=document.getElementById('bookingFeedback');if(feedback)feedback.textContent='Cette action est temporairement indisponible.';
   }
  }
 };
 // Native HTML validation can prevent submit events entirely (e.g. an empty table select).
 // Explain the blocked action directly beside the reservation form.
 const bookingForm=document.getElementById('bookingForm');
 const bookingButton=bookingForm?.querySelector('button[type="submit"]');
 bookingButton?.addEventListener('click',()=>{
  const feedback=document.getElementById('bookingFeedback');
  if(!feedback)return;
  if(!window.RestoSupabaseReady){feedback.textContent=navigator.onLine===false?'Connexion interrompue · Réservation impossible hors ligne.':'Reconnexion en cours · Patientez jusqu’à la synchronisation des réservations.';return;}
  const invalid=[...bookingForm.elements].find(field=>field.willValidate&&!field.checkValidity());
  if(invalid){feedback.textContent=invalid.id==='bookingTable'?'Aucune table disponible sélectionnée : impossible de créer la réservation.':'Champ obligatoire ou invalide : '+(invalid.closest('label')?.textContent?.trim()||invalid.name||invalid.id);return;}
  feedback.textContent='Vérification et enregistrement de la réservation…';
 });
 document.addEventListener('submit',forbidden,true);
 document.addEventListener('click',forbidden,true);
 // The native reservation list now consumes the shared snapshot directly.
 // No duplicate prototype panel or independent local reservation list.
 window.RestoSaveSharedArrivalLimit=async(percent)=>{
  const value=Number(percent);
  if(!Number.isInteger(value)||value<40||value>90||value%5!==0)throw Error('Seuil conseillé invalide.');
  if(!window.RestoSupabaseReady||!canWrite(window.RestoServiceCapabilities))
   throw Object.assign(Error('Synchronisation indisponible.'),{code:'CAPABILITY_REQUIRED'});
  if(profile.role!=='fb_admin')throw Error('Le réglage des arrivées est réservé au Restaurant.');
  const {data,error}=await supabase.from('restaurant_hours')
   .update({arrival_limit_percent:value}).eq('restaurant_id',profile.restaurant_id)
   .select('id,arrival_limit_percent').single();
  if(error||Number(data?.arrival_limit_percent)!==value)throw Error('Enregistrement du seuil non confirmé dans Supabase.');
  const snapshot=await window.RestoRefreshSharedService();
  if(Number(snapshot?.hours?.arrival_limit_percent)!==value)
   throw Error('Valeur modifiée, mais lecture du seuil partagé non confirmée.');
  return value;
 };
 window.RestoSaveSharedHours=async(shifts,duration,weekend,weeklySchedule)=>{
  if(!window.RestoSupabaseReady||!canWrite(window.RestoServiceCapabilities))throw Object.assign(Error('Mise à jour ou synchronisation requise.'),{code:'CAPABILITY_REQUIRED'});
  if(profile.role!=='fb_admin')throw Error('La modification des horaires est réservée au responsable.');
  const values={duration};
  for(const key of ['lunch','dinner']){
   for(const field of ['enabled','start','end'])values[key+'_'+field]=shifts[key][field];
  }
  if(weeklySchedule){
   if(!window.RestoSharedHours?.weeklySchedule)throw Object.assign(Error('Horaires par jour indisponibles. Actualisez la gestion puis réessayez.'),{code:'SYNC_CONTRACT',business:true});
   values.weekly_schedule=weeklySchedule;
  }
  // Backward compatible with schemas where weekly closure columns are not deployed.
  if(weekend&&window.RestoSharedHours?.weekend?.supported){
   values.saturday_lunch_closed=weekend.saturdayLunchClosed===true;
   values.sunday_lunch_closed=weekend.sundayLunchClosed===true;
  }
  const {error}=await supabase.from('restaurant_hours').update(values).eq('restaurant_id',profile.restaurant_id).eq('id',1).select('id').single();
  if(error)throw Error('Impossible d’enregistrer les horaires. Vérifiez votre connexion et réessayez.');
  const snapshot=await window.RestoRefreshSharedService();
  const actual=snapshot?.hours;
  // Postgres time may include zero seconds; JSON object key order is irrelevant.
  const comparableTime=value=>typeof value==='string'&&/^([01]\d|2[0-3]):[0-5]\d(?::00(?:\.0+)?)?$/.test(value)?value.slice(0,5):null;
  const same=(expected,received,key)=>{
   if(expected&&typeof expected==='object'){
    return Boolean(received&&typeof received==='object'&&!Array.isArray(received)&&
     Object.keys(expected).length===Object.keys(received).length&&
     Object.entries(expected).every(([name,value])=>Object.hasOwn(received,name)&&same(value,received[name],name)));
   }
   if(/(?:^|_)(start|end)$/.test(key)){
    const time=comparableTime(expected);
    return time!==null&&time===comparableTime(received);
   }
   return expected===received;
  };
  if(!actual||!Object.entries(values).every(([key,value])=>Object.hasOwn(actual,key)&&same(value,actual[key],key)))
   throw Object.assign(Error('Enregistrement reçu, mais horaires partagés non confirmés. Actualisez les horaires avant de réessayer.'),{code:'RESULT_UNKNOWN',business:true});
  return actual;
 };
 const idsFor=numbers=>numbers.map(n=>{
  const t=TableStore.get().tables.find(t=>t.number===n);
  if(!t)throw Error('Table introuvable.');
  return t.id;
 });
 window.RestoCreateFusionChain=async numbers=>{
  if(window.RestoReception)throw Error('Action réservée à l’équipe Restaurant.');
  if(!window.RestoSupabaseReady||!canWrite(window.RestoServiceCapabilities))
   throw Object.assign(Error('Synchronisation requise avant de créer une fusion.'),{code:'CAPABILITY_REQUIRED'});
  if(!Array.isArray(numbers)||numbers.length<2||numbers.length>4||new Set(numbers).size!==numbers.length)
   throw Error('Sélectionnez entre 2 et 4 tables différentes.');
  const {data,error}=await supabase.rpc('create_fusion_chain_v1',{p_tables:idsFor(numbers)});
  if(error)throw window.RestoErrors?.business(window.RestoErrors.message(error))||error;
  await window.RestoRefreshSharedService();
  return data;
 };
 window.RestoChangeFusion=async(oldPair,newPair)=>{
  if(!window.RestoSupabaseReady||!canWrite(window.RestoServiceCapabilities))throw Object.assign(Error('Mise à jour ou synchronisation requise.'),{code:'CAPABILITY_REQUIRED'});
  const {error}=await supabase.rpc('change_fusion_link_v3',{p_old:oldPair?idsFor(oldPair):null,p_new:newPair?idsFor(newPair):null});
  if(error)throw window.RestoErrors?.business(error.code==='23505'?'Cette association existe déjà.':window.RestoErrors.message(error))||error;
  await window.RestoRefreshSharedService();
 };
 window.RestoInstallWalkin=async(r,options={})=>{
  if(!window.RestoSupabaseReady||!canWrite(window.RestoServiceCapabilities))throw Object.assign(Error('Mise à jour ou synchronisation requise.'),{code:'CAPABILITY_REQUIRED'});
  const params={p_tables:idsFor(r.tables),p_guests:r.guests,p_name:r.client,p_type:r.type};
  const confirmedSecondOccupant=options.allowSameRoom===true;
  if(confirmedSecondOccupant&&r.type!=='hotel')throw Error('Second occupant réservé aux clients de l’hôtel.');
  const {error}=confirmedSecondOccupant
   ?await supabase.rpc('install_walkin_group_v4',{...params,p_allow_second_occupant:true})
   :await supabase.rpc('install_walkin_group_v3',params);
  if(error)throw error;
  await window.RestoRefreshSharedService();
 };
 let channelReady=false,lastAppliedSequence=0,everConnected=false;
 // LF-CDF-01 (raccord) : marqueur d'application exact. Posé UNIQUEMENT quand un instantané est réellement
 // publié ci-dessous ; `snapshot` est l'objet appliqué (corrélation par identité avec la lecture demandée).
 let sharedApplications=0;
 window.RestoSharedApplicationContract=1;
 function showState(state,title,detail){
  const previous=badge.dataset.state;
  badge.dataset.state=state;
  badge.textContent=title;
  description.textContent=detail;
  window.RestoSupabaseReady=state==='ok'&&canWrite(window.RestoServiceCapabilities);
  window.RestoSyncState=state;
  window.dispatchEvent(new Event('restomanager:connection-state'));
  const feedback=document.getElementById('bookingFeedback');
  if(!feedback)return;
  const text=feedback.textContent.trim();
  const stale=/^(Connexion en cours|Synchronisation en cours|Connexion interrompue|Reconnexion en cours|Connexion rétablie|Synchronisation interrompue)/i.test(text);
  if(state==='ok'&&previous!=='ok'){
   if(stale||!text)feedback.textContent='Connexion rétablie · Réservations synchronisées. Vous pouvez poursuivre votre saisie.';
  }else if(state==='error'&&stale){
   feedback.textContent='Connexion interrompue · Réservation impossible. Les données affichées peuvent être anciennes.';
  }else if(state==='pending'&&stale){
   feedback.textContent='Reconnexion en cours · Synchronisation des réservations…';
  }
 }
 function showError(error){
  const code=navigator.onLine===false?'HORS_LIGNE':String(error?.code||'LECTURE_DONNEES');
  const messages={
   HORS_LIGNE:'Cet appareil a perdu sa connexion Internet.',
   CHANNEL_ERROR:'La connexion en direct au service a échoué.',
   TIMED_OUT:'Le service a mis trop de temps à répondre.',
   CLOSED:'La connexion en direct a été fermée.',
   '42501':'Le compte connecté ne dispose pas des droits nécessaires pour lire ces données.',
   PGRST301:'La session a expiré ou a été refusée. Reconnectez-vous.',
   PLAN_TABLES:'Le plan de salle reçu ne peut pas être affiché.'
  };
  if(code==='42501'||code==='PGRST301')setNotificationContext(null);
  const detail=messages[code]||'La lecture des données partagées a échoué.';
  window.RestoErrors?.diagnostic('service-sync',error);
  showState('error','Synchronisation interrompue',detail+' Vérifiez la connexion puis actualisez si nécessaire.');
 }
 window.addEventListener('offline',()=>showError({code:'HORS_LIGNE'}));
 window.addEventListener('online',()=>showState('pending','Reconnexion en cours','Mise à jour des réservations partagées…'));
 const applySharedSnapshot=snapshot=>{
  // Ignore responses started before a newer service snapshot request.
  if(Number(snapshot.syncSequence||0)<lastAppliedSequence)return;
  if(!navigator.onLine){showError({code:'HORS_LIGNE'});return}
  const prepared=prepareServiceSnapshot(snapshot,decodeBookingDetails);
  if(!TableStore.valid(prepared.plan))throw Object.assign(Error('Plan de salle invalide.'),{code:'PLAN_TABLES'});
  // All decoding and validation precede publication. No listener sees a half snapshot.
  TableStore.setShared(prepared.plan);
  Object.assign(window,prepared.values);
  window.RestoLiveFloorSnapshotScope=JSON.stringify([profile.restaurant_id,authUser.id]);
  const claimScope=window.RestoNotificationContext;
  window.RestoEscortClaims=snapshot.capabilities?.escort_hold===1&&snapshot.escortClaims&&
    prepared.values.RestoExpressSnapshotRestaurantId===profile.restaurant_id&&claimScope?.role==='fb_admin'&&
    claimScope.restaurantId===profile.restaurant_id&&claimScope.userId===authUser.id
    ? Object.freeze({...snapshot.escortClaims,scope:window.RestoLiveFloorSnapshotScope}):null;
  window.RestoSharedDataLoaded=true;
  lastAppliedSequence=Number(snapshot.syncSequence||0);
  window.RestoSharedApplied=Object.freeze({seq:++sharedApplications,snapshot,syncSequence:lastAppliedSequence,
   revision:String(snapshot.revision??''),context:window.RestoNotificationContext,contextEpoch:window.RestoNotificationContextEpoch,
   appliedMono:performance.now()});
  if(navigator.onLine===false)showError({code:'HORS_LIGNE'});
  else if(channelReady&&canWrite(snapshot.capabilities))showState('ok','Synchronisation active','Les données de cet appareil sont synchronisées en direct.');
  else if(channelReady)showState('readonly','Consultation seule','Les données sont consultables. Le responsable doit finaliser la mise à jour du service avant de permettre les modifications.');
  lastSync.textContent='Dernière synchronisation : '+new Date().toLocaleString('fr-FR',{timeZone:'Europe/Paris'});
  window.RestoLastSyncAt=Date.now();
  label.textContent='Compte connecté · '+(profile.display_name||profile.role)+' · '+snapshot.reservations.length+' réservations · '+snapshot.tables.length+' tables';
  window.dispatchEvent(new Event('restomanager:supabase-snapshot'));
 };
 window.RestoRefreshSharedService=window.RestoReceptionSpace?.refresh ?? (async()=>{
  try{const snapshot=await loadSharedService();applySharedSnapshot(snapshot);return snapshot;}
  catch(error){showError(error);throw error;}
 });
 // Refresh only the small read-only claims projection while the gated manager
 // service is visible. No polling in Reception or on the unchanged OFF contract.
 let escortReading=false;
 const notifyEscort=()=>window.dispatchEvent(new Event('restomanager:escort-claims'));
 async function refreshEscortClaims(){
  if(window.RestoServiceCapabilities?.escort_hold!==1)return;
  const context=window.RestoNotificationContext;
  if(context?.role!=='fb_admin'||document.visibilityState!=='visible'||navigator.onLine===false||
    !window.RestoSharedDataLoaded||context.restaurantId!==window.RestoExpressSnapshotRestaurantId||
    !['ok','readonly'].includes(window.RestoSyncState)){
   if(window.RestoEscortClaims!==null){window.RestoEscortClaims=null;notifyEscort();}return;
  }
  if(escortReading)return;
  const seq=lastAppliedSequence,revision=window.RestoServiceRevision,scope=JSON.stringify([context.restaurantId,context.userId]);
  escortReading=true;
  try{
   const claims=await readEscortClaimsProjection(supabase,{revision,capabilities:window.RestoServiceCapabilities},window.RestoSharedReservations);
   if(context!==window.RestoNotificationContext||seq!==lastAppliedSequence||revision!==window.RestoServiceRevision||window.RestoServiceCapabilities?.escort_hold!==1||
     document.visibilityState!=='visible'||navigator.onLine===false)return;
   window.RestoEscortClaims=claims?Object.freeze({...claims,scope}):null;
   notifyEscort();
  }finally{escortReading=false;}
 }
 if(!window.RestoReception){
  setInterval(()=>void refreshEscortClaims(),3000);
  document.addEventListener('visibilitychange',()=>void refreshEscortClaims());
  window.addEventListener('offline',()=>{window.RestoEscortClaims=null;notifyEscort();});
 }
 if(!window.RestoReceptionSpace)try{
  await subscribeSharedService(applySharedSnapshot,showError,connected=>{
   channelReady=connected;
   if(connected){
    everConnected=true;
    showState('pending','Synchronisation en cours','Connexion établie. Lecture des données en cours…');
   }else if(everConnected){
    showState('error','Synchronisation interrompue','Les réservations affichées peuvent être anciennes. Les modifications sont bloquées jusqu’à reconnexion.');
   }else{
    showState('pending','Connexion en cours','Connexion au service en cours…');
   }
  });
 }catch(error){showError(error);}

}catch(error){
 location.replace(managerLoginPath(location));
}
