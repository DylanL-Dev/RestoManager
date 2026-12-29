import {requiresEmail,contactForSubmission,effectivePrivacyNotice} from './contact.mjs';
import {guestLabel,guestErrors} from './guests.mjs';
import {createBookingClient,BookingError} from './client.mjs?v=20261121-rm01510';
import {publicRuntime} from './environment.mjs?v=20261229-lfdevorigin1';
import {restaurantSlug,demoURL} from './tenant-links.mjs?v=20261122-rm01513';
import {createVerification} from './turnstile.mjs';
import {presentCover} from './media.mjs';
import {presentProfile,phoneURL} from '../public-restaurant-profile.mjs?v=20261120-rm0156';
import {paris,addDays,relativeDateLabel,deadline} from './dates.mjs?v=20261120-rm0159';
import {initialVisit,currentSlots,serverDay,slotText,availabilityNote} from './initial-visit.mjs';
import {quickDays,serviceClosed,alternatives,calendarFile} from './experience.mjs?v=20261130-rm015-2027';
const $=id=>document.getElementById(id),card=$('booking'),slug=restaurantSlug(location.href);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon=name=>`<i data-lucide="${name}" aria-hidden="true"></i>`;
const emptyContact=()=>({firstName:'',lastName:'',email:'',phone:'',notes:'',accepted:false,guestType:'external',hotelRoom:'',roomPending:false});
let api,profile,step=1,slots=[],loading=false,busy=false,editing=false,dirty=false,record=null,token='',contact=emptyContact(),notice='',errors={},seq=0;
let showAll=false,initialNotice='',official=false,verificationEnabled=false,shownStep='',popId='',freshSlots=false,shownNotice='';
let draft={party:2,date:paris().date,service:'dinner',time:''};
const tell=text=>{$('live').textContent=text};
const symbols=()=>window.lucide.createIcons();
function goFocus(id){if(id)$(id)?.focus({preventScroll:true});else{card.querySelector('h2')?.focus({preventScroll:true});card.scrollIntoView({block:'start'});}}
function header(title,text){return `<div class="booking-head"><div><h2 tabindex="-1">${esc(title)}</h2><p>${esc(text)}</p></div><span class="booking-symbol">${icon('calendar-days')}</span></div>`;}
function steps(){return '<ol class="steps" aria-label="Étapes" data-step="'+step+'">'+['Votre venue','Coordonnées','Récapitulatif'].map((s,i)=>`<li${step===i+1?' aria-current="step"':''}${step>i+1?' class="done"':''}>${s}</li>`).join('')+'</ol>';}
function radio(name,value,label,checked,disabled=false){const id=name+'-'+value;return `<div class="choice"><input type="radio" name="${name}" id="${esc(id)}" value="${esc(value)}"${checked?' checked':''}${disabled?' disabled':''}><label for="${esc(id)}">${label}</label></div>`;}
function button(action,label,kind='primary',disabled=false){return `<button type="button" class="${kind}" data-action="${action}"${busy||disabled?' disabled':''}>${label}</button>`;}
function summary(value=draft,withContact=false,title='Votre venue'){
 return `<dl class="summary"><div><dt>${esc(title)}</dt><dd>${esc(relativeDateLabel(value.date,profile.today))}<br>${esc(value.time)} · ${Number(value.party)} personne${value.party>1?'s':''}</dd></div>${withContact?`<div><dt>Coordonnées</dt><dd>${esc(contact.firstName)} ${esc(contact.lastName)}${requiresEmail(profile)&&contact.email?'<br><span class="summary-email">'+esc(contact.email)+'</span>':''}</dd></div>${contact.notes?`<div><dt>Votre demande particulière</dt><dd>${esc(contact.notes)}</dd></div>`:''}`:''}${profile.hotelGuestsEnabled||value.guestType==='hotel'||contact.guestType==='hotel'?'<div><dt>Votre accueil</dt><dd>'+esc(guestLabel(value.guestType?value:contact))+'</dd></div>':''}</dl>`;
}
function hotelChoice(){return profile.hotelGuestsEnabled===true||editing&&record?.contact?.guestType==='hotel';}
function chooseGuest(){return hotelChoice()?'<fieldset class="guest-choice"><legend>Séjournez-vous à l’hôtel ?</legend><div class="choice-row">'+radio('guestType','hotel',icon('hotel')+' Client de l’hôtel',contact.guestType==='hotel')+radio('guestType','external',icon('users')+' Client extérieur',contact.guestType==='external')+'</div><p class="hint">La réservation concerne une table au restaurant.</p></fieldset>':'';}
function roomFields(){return contact.guestType==='hotel'?'<div class="hotel-stay"><h3>Votre séjour à l’hôtel</h3>'+field('hotelRoom','Numéro de chambre *','text',20,'off')+'<p class="hint">Votre nom et votre numéro de chambre sont obligatoires pour réserver comme client de l’hôtel.</p></div>':'';}
function selectedVenue(){
 if(loading||!slots.some(s=>s.available&&s.time===draft.time))return '';
 return '<div class="rmPortalSelection"><span class="rmPortalSelectionIcon">'+icon('calendar-clock')+'</span><div><strong>Votre venue sélectionnée</strong><p>'+esc(relativeDateLabel(draft.date,profile.today))+' · '+esc(draft.time)+' · '+Number(draft.party)+' personne'+(draft.party>1?'s':'')+'</p><small>Disponibilité à revérifier avant validation.</small></div></div>';
}
// RM-015 2027 : raccourcis de jours tirés des horaires publiés ; le champ date reste disponible.
function dayStrip(){
 const days=quickDays(profile);if(days.length<2)return '';
 return '<fieldset class="rmDays"><legend class="sr-only">Jours proches</legend><div class="rmDayStrip">'+days.map(d=>radio('visitDay',d.date,'<span class="sr-only">'+esc(d.label)+(d.closed?', fermé':'')+'</span><span class="rmDayTop" aria-hidden="true">'+esc(d.top)+'</span><strong aria-hidden="true">'+esc(d.day)+'</strong><span class="rmDayMonth" aria-hidden="true">'+(d.closed?'Fermé':esc(d.month))+'</span>',draft.date===d.date,d.closed)).join('')+'</div></fieldset>';
}
function serviceLabel(service){const closed=serviceClosed(profile,draft.date,service);return icon(service==='lunch'?'sun':'moon')+' '+(service==='lunch'?'Midi':'Soir')+(closed?'<small>Fermé ce jour</small>':'');}
function alternativesView(){
 if(loading||slots.some(s=>s.available))return '';
 const options=alternatives(profile,draft);if(!options.length)return '';
 return '<div class="rmAlternatives" role="group" aria-label="Autres possibilités">'+options.map(o=>'<button type="button" class="rmChipButton" data-action="'+o.action+'" data-service="'+esc(o.service)+'"'+(o.date?' data-date="'+esc(o.date)+'"':'')+(busy?' disabled':'')+'>'+icon(o.icon)+esc(o.label)+'</button>').join('')+'</div>';
}
function venue(){
 const visible=showAll?slots:(slots.some(s=>s.available)?slots.filter(s=>s.available).slice(0,5):slots.slice(0,5));
 const max=Math.min(profile.maxParty,8),a=loading?'<div class="rmPortalLoading" role="status"><p>Vérification des horaires disponibles…</p><div class="rmPortalSkeleton" aria-hidden="true"><span></span><span></span><span></span></div></div>':slots.length?`<div class="choice-row slots${freshSlots?' rmFresh':''}">${visible.map(s=>radio('time',s.time,esc(s.time)+'<small>'+esc(slotText(s,draft.date,profile.serverTime,profile.leadMinutes))+'</small>',draft.time===s.time,!s.available)).join('')}</div>`:'';
 return `${header(editing?'Modifier votre réservation':'Réservez votre table','Choisissez votre venue parmi les horaires disponibles.')}${steps()}${initialNotice?'<p class="form-note">'+esc(initialNotice)+'</p>':''}${chooseGuest()}<fieldset><legend>Combien de personnes ?</legend><div class="choice-row rmPartyRow">${Array.from({length:max},(_,i)=>radio('party',i+1,String(i+1),draft.party===i+1)).join('')}</div>${profile.maxParty>8?'<label class="field-label rmLiveMore" for="moreParty">Autre nombre de personnes</label><select id="moreParty"><option value="0">Choisir</option>'+Array.from({length:profile.maxParty-8},(_,i)=>`<option value="${i+9}"${draft.party===i+9?' selected':''}>${i+9} personnes</option>`).join('')+'</select>':''}</fieldset><div class="field rmDateField"><label class="field-label" for="visitDate">Quel jour ?</label><input class="date-field" type="date" id="visitDate" value="${esc(draft.date)}" min="${profile.today}" max="${addDays(profile.today,profile.horizonDays)}" aria-describedby="dateHint"><p class="hint" id="dateHint">${esc(relativeDateLabel(draft.date,profile.today))}</p>${dayStrip()}</div><fieldset><legend>Quel service ?</legend><div class="choice-row service-row">${radio('service','lunch',serviceLabel('lunch'),draft.service==='lunch')}${radio('service','dinner',serviceLabel('dinner'),draft.service==='dinner')}</div></fieldset><fieldset><legend>À quelle heure ?</legend>${a}${!loading&&availabilityNote(profile,draft,slots)?'<p class="hint rmEmptyNote" id="slotsNote">'+icon('calendar-x')+esc(availabilityNote(profile,draft,slots))+'</p>':''}${alternativesView()}${!loading&&Number(profile.leadMinutes)>0?'<p class="hint" id="leadNote">Réservation en ligne au moins '+Number(profile.leadMinutes)+' minutes avant l’arrivée.</p>':''}${slots.length>5?button('moreSlots',showAll?'Voir moins d’horaires':'Voir tous les horaires','text-button'):''}</fieldset>${draft.party>=4?'<p class="form-note">'+icon('clock-3')+'À partir de 4 personnes, le Restaurant doit confirmer la demande. Réponse sous '+profile.pendingMinutes+' minutes maximum, avant votre venue.</p>':''}<div class="rmDock">${selectedVenue()}${button('coordinates',busy?'Vérification…':'Continuer '+icon('chevron-right'),'primary',loading||!['hotel','external'].includes(contact.guestType)||!slots.some(s=>s.time===draft.time&&s.available))}<p class="booking-foot">${icon('shield-check')}Sans compte · Disponibilité revérifiée à l’envoi</p></div>${editing?button('abandonEdit','Conserver ma réservation actuelle','text-button'):''}`;
}
function field(name,label,type='text',max=80,autocomplete='off'){
 return `<div class="field"><label class="field-label" for="${name}">${label}</label><input id="${name}" name="${name}" type="${type}" value="${esc(contact[name])}" maxlength="${max}" autocomplete="${autocomplete}"${['firstName','lastName','email','hotelRoom'].includes(name)?' required aria-required="true"':''}${name==='email'&&editing&&record?.contact?.email?' readonly':''}${errors[name]?' aria-invalid="true" aria-describedby="err-'+name+'"':''}${busy?' disabled':''}>${errors[name]?`<p class="error" id="err-${name}">${esc(errors[name])}</p>`:''}</div>`;
}
function coordinates(){return `${button('back',icon('arrow-left')+' Votre venue','text-button back')}${header('Vos coordonnées','Les champs marqués * sont nécessaires.')}${steps()}${record?.deadline&&!editing?'<p class="form-note">Votre horaire est maintenu jusqu’au '+esc(deadline(record.deadline))+'. Votre saisie reste disponible si un nouvel horaire doit être vérifié.</p>':''}<form id="realContact" novalidate><div class="field-grid">${field('firstName','Prénom *','text',80,'given-name')}${field('lastName','Nom *','text',80,'family-name')}</div>${requiresEmail(profile)?field('email','Email *','email',254,'email'):''}${editing&&requiresEmail(profile)&&record?.contact?.email?'<p class="hint">Pour changer votre adresse email, contactez le restaurant.</p>':''}${field('phone','Téléphone (facultatif)','tel',30,'tel')}${roomFields()}<div class="field"><label class="field-label" for="notes">Une demande particulière ? <span class="optional">Facultatif</span></label><textarea id="notes" maxlength="500" placeholder="Ex. : un espace pour une poussette">${esc(contact.notes)}</textarea><p class="hint">Une demande particulière n’est pas une garantie. Pour une allergie ou un besoin médical, contactez directement le restaurant. 500 caractères maximum.</p></div><label class="check"><input id="accepted" type="checkbox"${contact.accepted?' checked':''}${errors.accepted?' aria-invalid="true" aria-describedby="err-accepted"':''}><span>J’accepte les conditions de réservation et j’ai lu les informations de confidentialité.</span></label>${errors.accepted?'<p class="error" id="err-accepted">'+errors.accepted+'</p>':''}<div class="label-line">${button('conditions','Conditions','text-button')}${button('privacy','Confidentialité','text-button')}</div><button type="submit" class="primary"${busy?' disabled':''}>Vérifier ma demande ${icon('arrow-up-right')}</button></form>`;}
function review(){return `${button('back',icon('arrow-left')+' Coordonnées','text-button back')}${header('Tout est prêt ?','Vérifiez le récapitulatif avant de l’envoyer.')}${steps()}${summary(draft,true)}<p class="form-note">${draft.party>=4?(editing?'La nouvelle proposition attendra la confirmation du Restaurant. Votre réservation initiale restera conservée.':'Votre demande attendra la confirmation du Restaurant. Elle ne sera pas confirmée immédiatement.'):'La réservation sera confirmée uniquement après la vérification finale de disponibilité.'}</p>${button('confirm',busy?'Envoi en cours…':draft.party>=4?'Envoyer ma demande':editing?'Confirmer la modification':'Confirmer ma réservation')}`;}
function statusView(){
 const r=record,pending=['pending','pending_change'].includes(r.state),final=['cancelled','expired','rejected'].includes(r.state),proposal=r.state==='pending_change';
 const title=r.state==='pending'?'Votre demande est envoyée':proposal?'Votre modification attend une confirmation':r.state==='confirmed'?'Votre réservation est confirmée':r.state==='cancelled'?'Votre réservation est annulée':r.state==='expired'?'Votre demande a expiré':'Votre demande n’a pas été confirmée';
 const message=pending?'Le Restaurant doit confirmer votre demande. Vérifiez son état avec votre lien personnel.':r.state==='confirmed'?'Retrouvez ici les informations à jour de votre réservation.':'Contactez le restaurant si vous avez besoin d’aide.';
 return `<div class="success-icon">${icon(pending?'clock-3':final?'calendar-x':'check-circle-2')}</div><span class="status-badge${final?' cancelled':''}">${pending?'En attente du Restaurant':r.state==='confirmed'?'Confirmée':final?'Demande traitée':''}</span>${header(title,message)}<p class="reference">${esc(r.reference)}</p>${proposal?summary(r.booking,false,'Réservation initiale conservée')+summary(r.draft,false,'Nouvelle proposition à confirmer'):summary(r.booking||r.draft,true)}${pending?'<p class="form-note">Réponse attendue avant le '+esc(deadline(r.deadline))+'. '+(proposal?'Votre réservation initiale reste confirmée si cette proposition est refusée ou expire.':'Sans confirmation avant ce délai, la demande expirera et le maintien sera libéré.')+'</p>':''}${r.lastResult&&r.state==='confirmed'?'<p class="form-note">'+({expired:'La proposition de modification a expiré. Votre réservation initiale est conservée.',rejected:'La proposition de modification n’a pas été acceptée. Votre réservation initiale est conservée.',superseded:'Le Restaurant a mis à jour la réservation. Retrouvez le récapitulatif ci-dessus.'}[r.lastResult]||'Votre réservation a été mise à jour.')+'</p>':''}<p class="hint">Gardez votre lien personnel pour retrouver la réservation depuis un autre appareil. ${official?'Aucun email n’est envoyé pour le moment.':'Dans cette recette DEV, aucun email n’est envoyé.'}</p><div class="button-stack">${r.state==='confirmed'&&(r.booking||r.draft)?.time?button('calendar',icon('calendar-plus')+' Ajouter à mon agenda','secondary'):''}${r.canModify?button('edit','Modifier ma réservation'):''}${r.canCancel?button('askCancel','Annuler ma réservation','danger'):''}${button('refresh','Actualiser le suivi','secondary')}${token?button('copy',icon('copy')+' Copier mon lien personnel','secondary'):''}</div>${r.state==='expired'&&!r.contact?button('recheck','Revérifier cet horaire','primary')+button('anotherTime','Choisir un autre horaire','secondary'):''}${final?button('restart','Choisir une nouvelle réservation','text-button'):''}`;
}
const stepOrder=value=>({1:1,2:2,3:3})[value]||4;
function render(focus=true,focusId){
 $('portalLayout').classList.toggle('compact-story',step!==1);card.setAttribute('aria-busy',String(busy));card.dataset.step=String(step);
 const key=String(step),enter=key===shownStep?'':shownStep&&stepOrder(step)<stepOrder(shownStep)?'back':'forward';shownStep=key;
 card.innerHTML='<div class="rmStage"'+(enter?' data-enter="'+enter+'"':'')+'>'+(step===1?venue():step===2?coordinates():step===3?review():step==='uncertain'?header('Vérifions le résultat','Une réponse manque. Votre demande peut avoir été enregistrée.')+button('recover','Vérifier ma demande')+ '<p class="hint">Évitez de recommencer une nouvelle réservation avant cette vérification.</p>':record?statusView():header('Ce lien n’est plus disponible','Vérifiez votre lien ou contactez le restaurant.'))+(notice?'<p class="error-box'+(notice!==shownNotice?' rmNew':'')+'" role="alert">'+icon('triangle-alert')+'<span>'+esc(notice)+'</span></p>':'')+'</div>';
 if(busy)for(const n of card.querySelectorAll('input,select,textarea,button'))n.disabled=true;symbols();
 // Zone défilante toujours atteignable au clavier, même quand ses jours sont momentanément désactivés (chargement).
 for(const strip of card.querySelectorAll('.rmDayStrip')){if(strip.querySelector('input:not(:disabled)'))strip.removeAttribute('tabindex');else{strip.tabIndex=0;strip.setAttribute('role','group');strip.setAttribute('aria-label','Jours proches, en cours de vérification');}}
 const day=card.querySelector('.rmDayStrip input:checked');if(day){const strip=day.closest('.rmDayStrip'),cell=day.parentElement;strip.scrollLeft=Math.max(0,cell.offsetLeft-strip.offsetLeft-(strip.clientWidth-cell.offsetWidth)/2);}
 shownNotice=notice;freshSlots=false;
 if(popId){$(popId)?.nextElementSibling?.classList.add('rm-pop');card.querySelector('[data-action=coordinates]:not(:disabled)')?.classList.add('rmReady');popId='';}
 if(focus)goFocus(focusId);
}
function readContact(){for(const name of ['firstName','lastName','email','phone','notes'])if($(name))contact[name]=$(name).value.trim();if($('accepted'))contact.accepted=$('accepted').checked;if(contact.guestType==='hotel'){contact.roomPending=false;contact.hotelRoom=$('hotelRoom')?$('hotelRoom').value.trim():contact.hotelRoom;}else{contact.hotelRoom='';contact.roomPending=false;}}
function validateContact(){const e=guestErrors(contact);if(!contact.firstName)e.firstName='Indiquez votre prénom.';if(!contact.lastName)e.lastName='Indiquez votre nom.';if(requiresEmail(profile)&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email||''))e.email='Vérifiez votre adresse email.';if(!contact.accepted)e.accepted='Lisez et acceptez les conditions pour continuer.';return e;}
async function times(focusId){
 const request=++seq;loading=true;slots=[];notice='';render(false);if(focusId)goFocus(focusId);
 try{const result=await api.availability(draft,editing?token:undefined);if(request!==seq||step!==1)return;profile.serverTime=result.serverTime;profile.today=serverDay(result.serverTime).date;slots=currentSlots(draft.date,result.serverTime,result.slots);if(!slots.some(s=>s.time===draft.time&&s.available))draft.time='';}
 catch(e){if(request===seq)notice=e.message;}
 finally{
  if(request===seq){
   const active=document.activeElement;
   const currentFocusId=card.contains(active)?active.id:'';
   loading=false;freshSlots=slots.length>0;render(false);
   if(currentFocusId)goFocus(currentFocusId);
  }
 }
}
async function chooseInitialVisit(){
 const previousBusy=busy;busy=true;loading=true;render(false);
 try{const chosen=await initialVisit(profile,draft.party,d=>api.availability(d));draft={party:draft.party,date:chosen.date,service:chosen.service,time:''};slots=chosen.slots;profile.today=chosen.today;profile.serverTime=chosen.serverTime;initialNotice=chosen.tomorrow?'Il n’y a plus de créneau réservable aujourd’hui. Les horaires affichés sont ceux de demain.':'';}
 finally{loading=false;busy=previousBusy;freshSlots=slots.length>0;render(false);}
}
function adopt(value){
 record=api.record(value);editing=false;dirty=false;notice='';
 if(record.state==='draft'){token='';draft={...record.draft};step=2;}else{token=record.managementToken||token;if(record.contact)contact={...emptyContact(),...record.contact,roomPending:false};draft={...(record.booking||record.draft)};step='status';if(token){const url=new URL(location.href);url.hash='manage='+token;history.replaceState(null,'',url);}}
 render();tell(record.state==='pending'?'Demande envoyée, en attente de confirmation du Restaurant.':record.state==='confirmed'?'Réservation confirmée.':'Suivi de la demande actualisé.');
}
function error(e){notice=e.message;if(e.code==='EXPIRED'&&record?.state==='draft'){record={...record,state:'expired',contact:null,canModify:false,canCancel:false};step='status';}else if(e.uncertain)step='uncertain';busy=false;render();tell(notice);}
async function perform(fn){if(busy)return;busy=true;notice='';render(false);try{await fn();}catch(e){error(e);}finally{busy=false;render(true);}}
function info(kind){
 $('infoTitle').textContent=kind==='cancel'?'Annuler cette réservation ?':kind==='privacy'?'Vos données personnelles':'Conditions de réservation';
 const body=$('infoBody');body.replaceChildren();body.classList.toggle('legal-content',kind!=='cancel');
 let text=kind==='cancel'?'La réservation et toute proposition de modification seront annulées. Cette action doit être confirmée.':kind==='privacy'?effectivePrivacyNotice(profile.privacyNotice,profile):profile.cancellationNotice;
 if(kind==='privacy'&&(profile.hotelGuestsEnabled||contact.guestType==='hotel'))text+='\n\nVotre séjour déclaré\nLe choix Hôtel/Extérieur sert à préparer votre accueil au restaurant. Le nom et le numéro de chambre sont obligatoires pour réserver comme client de l’hôtel. Ces informations sont vérifiées par l’équipe si nécessaire et ne donnent aucune priorité sur les disponibilités.';
 if(kind==='privacy'&&verificationEnabled)text+='\n\nProtection contre les demandes automatisées\nLorsqu’une vérification est nécessaire, Cloudflare Turnstile peut traiter des informations techniques de connexion, notamment l’adresse IP et des informations sur le navigateur, pour protéger le service contre les abus.';
 for(const paragraph of String(text||'').split(/\n\s*\n/)){const lines=paragraph.split('\n');if(kind!=='cancel'&&lines.length>1&&lines[0].length<=80){const heading=document.createElement('h3');heading.textContent=lines.shift();body.append(heading);}const p=document.createElement('p');p.textContent=lines.join('\n');body.append(p);}
 if(kind==='privacy'&&verificationEnabled){const p=document.createElement('p'),link=document.createElement('a');link.href='https://www.cloudflare.com/privacypolicy/';link.target='_blank';link.rel='noopener noreferrer';link.textContent='Informations de confidentialité de Cloudflare';p.append(link);body.append(p);}
 if(kind==='privacy'){const contact=document.createElement('section');contact.className='legal-contact';const heading=document.createElement('h3');heading.textContent='Contact pour vos données personnelles';contact.append(heading);
  for(const line of String(profile.privacyContact||'').split(/\n/)){const p=document.createElement('p'),value=line.replace(/^(?:Email|Téléphone)\s*:\s*/i,'').trim(),email=/^[A-Z0-9.!#$%&'*+\/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9.-]*[A-Z0-9])?\.[A-Z]{2,}$/i.test(value),phone=phoneURL(value);if(email||phone){const link=document.createElement('a');link.href=email?'mailto:'+value:phone;link.textContent=line;p.append(link);}else p.textContent=line;contact.append(p);}body.append(contact);
 }
 $('acceptInfo').textContent=kind==='cancel'?'Oui, annuler ma réservation':'J’ai compris';$('acceptInfo').dataset.cancel=kind==='cancel'?'yes':'';$('infoDialog').showModal();
}
card.addEventListener('change',e=>{
 const n=e.target;if(busy)return;if(['party','service'].includes(n.name)||n.id==='visitDate'||n.id==='moreParty')initialNotice='';if(n.name==='guestType'){contact.guestType=n.value;contact.hotelRoom='';contact.roomPending=false;dirty=true;render(true,n.id);return;}if(n.name==='visitDay'){initialNotice='';draft.date=n.value;draft.time='';dirty=true;void times(n.id);return;}if(['party','service','time'].includes(n.name)){draft[n.name]=n.name==='party'?Number(n.value):n.value;dirty=true;if(n.name!=='time'){draft.time='';void times(n.id);}else{popId=n.id;render(true,n.id);}}
 else if(n.id==='visitDate'&&n.value){draft.date=n.value;draft.time='';dirty=true;void times(n.id);}else if(n.id==='moreParty'&&Number(n.value)>0){draft.party=Number(n.value);draft.time='';dirty=true;void times(n.id);}
});
card.addEventListener('input',e=>{if(e.target.closest('#realContact'))dirty=true;if(e.target.id==='hotelRoom'&&!guestErrors({...contact,hotelRoom:e.target.value.trim()}).hotelRoom){delete errors.hotelRoom;e.target.removeAttribute('aria-invalid');e.target.removeAttribute('aria-describedby');$('err-hotelRoom')?.remove();}});
card.addEventListener('submit',e=>{e.preventDefault();if(busy)return;readContact();errors=validateContact();if(Object.keys(errors).length){render(false);card.querySelector('[aria-invalid=true]')?.focus();tell('Vérifiez les champs indiqués.');return;}step=3;render();});
card.addEventListener('click',e=>{
 const action=e.target.closest('[data-action]')?.dataset.action;if(!action||busy)return;
 if(['privacy','conditions'].includes(action))return info(action);
 if(action==='back'){readContact();if(step===3){step=2;render();}else if(editing){step=1;void times();}else void perform(async()=>{const r=await api.release();if(r&&r.state!=='expired'){adopt(r);return;}record=null;token='';step=1;await times();});}
 if(action==='altService'||action==='altDay'){const b=e.target.closest('[data-action]');initialNotice='';if(b.dataset.date)draft.date=b.dataset.date;draft.service=b.dataset.service||draft.service;draft.time='';dirty=true;void times(action==='altDay'?($('visitDay-'+draft.date)?'visitDay-'+draft.date:'visitDate'):'service-'+draft.service);return;}
 if(action==='calendar'){const v=record.booking||record.draft;try{const blob=new Blob([calendarFile({reference:record.reference,name:profile.name,date:v.date,time:v.time,party:v.party,address:profile.address})],{type:'text/calendar;charset=utf-8'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='reservation-'+String(record.reference||'restaurant').replace(/[^A-Za-z0-9-]/g,'')+'.ics';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),1000);tell('Fichier agenda téléchargé.');}catch{notice='Le fichier agenda n’a pas pu être préparé.';render(false);}return;}
 if(action==='moreSlots'){showAll=!showAll;render(false);card.querySelector('[data-action=moreSlots]')?.focus();}
 if(action==='recheck')void perform(async()=>{api.clearRecovery();token='';const r=await api.hold(draft);if(r.state!=='draft'){adopt(r);return;}record=r;step=2;});
 if(action==='anotherTime'){token='';record=null;step=1;void times();}
 if(action==='coordinates')void perform(async()=>{if(!editing){const r=await api.hold(draft);if(r.state!=='draft'){adopt(r);return;}record=r;}step=2;render();});
 if(action==='confirm')void perform(async()=>{const r=editing?await api.modify(token,draft,contactForSubmission(contact,profile),record.version):await api.submit(draft,contactForSubmission(contact,profile),record.version);adopt(r);});
 if(action==='edit'){showAll=true;editing=true;draft={...(record.state==='pending_change'?record.draft:record.booking||record.draft)};contact={...emptyContact(),...record.contact,roomPending:false};step=1;void times();}
 if(action==='abandonEdit')void perform(async()=>adopt(await api.read(token)));
 if(action==='refresh'||action==='recover')void perform(async()=>{const r=token?await api.read(token):await api.recover();if(!r)throw new BookingError('Aucune saisie à reprendre.');adopt(r);});
 if(action==='askCancel')info('cancel');
 if(action==='copy')void (async()=>{try{await navigator.clipboard.writeText(location.href);tell('Lien personnel copié.');e.target.closest('button').textContent='Lien copié';}catch{info('conditions');$('infoTitle').textContent='Votre lien personnel';$('infoBody').textContent=location.href;}})();
 if(action==='restart')void perform(async()=>{api.clearRecovery();token='';record=null;editing=false;dirty=false;contact=emptyContact();profile=await api.profile();contact.guestType=profile.hotelGuestsEnabled?(new URLSearchParams(location.search).get('guest')==='hotel'?'hotel':''):'external';draft={party:Math.min(2,profile.maxParty),date:profile.today,service:'dinner',time:''};history.replaceState(null,'',location.pathname+location.search);step=1;await chooseInitialVisit();});
});
$('privacy').addEventListener('click',()=>{if(profile)info('privacy')});$('conditions').addEventListener('click',()=>{if(profile)info('conditions')});$('closeInfo').addEventListener('click',()=>$('infoDialog').close());
$('acceptInfo').addEventListener('click',()=>{const cancel=$('acceptInfo').dataset.cancel==='yes';$('infoDialog').close();if(cancel)void perform(async()=>adopt(await api.cancel(token,record.version)));});
$('infoDialog').addEventListener('keydown',e=>{if(e.key!=='Tab')return;const nodes=[...$('infoDialog').querySelectorAll('button')];if(e.shiftKey&&document.activeElement===nodes[0]){e.preventDefault();nodes.at(-1).focus();}else if(!e.shiftKey&&document.activeElement===nodes.at(-1)){e.preventDefault();nodes[0].focus();}});
window.addEventListener('beforeunload',e=>{if(dirty&&(step===2||step===3||editing)){e.preventDefault();e.returnValue='';}});
window.addEventListener('hashchange',()=>{const next=new URLSearchParams(location.hash.slice(1)).get('manage');if(next&&next!==token&&!busy){token=next;void perform(async()=>adopt(await api.read(token)));}});
setInterval(()=>{if(!busy&&!editing&&!document.hidden&&!$('infoDialog').open&&record&&['pending','pending_change'].includes(record.state)){const own=token;void api.read(own).then(r=>{if(own===token&&!editing&&!busy&&(r.version!==record.version||r.state!==record.state))adopt(r);}).catch(()=>{});}},30000);
function demoAction(label){return '<a class="primary" href="'+esc(demoURL(location.href))+'">'+esc(label)+'</a>';}
async function start(){
 $('demoLink').href=demoURL(location.href);
 if(!slug){$('portalLayout').classList.add('compact-story');card.innerHTML=header('Lien du restaurant incomplet','Vérifiez le lien ou le QR code transmis par votre établissement.')+demoAction('Découvrir la démonstration fictive');symbols();return;}
 try{
  const response=await fetch('runtime.json',{cache:'no-store',credentials:'omit'});if(!response.ok)throw new BookingError('La configuration du restaurant est indisponible.');const runtime=publicRuntime(await response.json(),location.href);
  official=runtime.channel==='production';verificationEnabled=Boolean(runtime.turnstileSiteKey);
  if(runtime.activated!==true){
   $('portalLayout').classList.add('compact-story');card.innerHTML=header('Les réservations en ligne ne sont pas encore ouvertes','Contactez directement le restaurant pour préparer votre venue.')+'<p class="form-note">Aucune demande ne peut être envoyée depuis cette page.</p>'+demoAction('Voir le parcours de démonstration');symbols();return;
  }
  let storage;try{storage=sessionStorage}catch{}
  api=createBookingClient({endpoint:runtime.api,allowedOrigin:runtime.allowedApiOrigin,base:location.href,restaurant:slug,storage,challenge:runtime.turnstileSiteKey?createVerification({dialog:$('verificationDialog'),siteKey:runtime.turnstileSiteKey}):undefined});
  token=new URLSearchParams(location.hash.slice(1)).get('manage')||'';
  profile=await api.profile(token||undefined);if(!profile.name||!Number.isInteger(profile.maxParty)||!profile.today)throw new BookingError('Les informations du restaurant sont indisponibles.');
  // Use the same hotel pictogram on public hotel pages; restaurants keep their usual identity.
  if(profile.hotelGuestsEnabled===true){
    $('homeLink').querySelector('.brand-mark [data-lucide]')?.setAttribute('data-lucide','hotel');
    $('story').querySelector('.cover-label [data-lucide]')?.setAttribute('data-lucide','hotel');
  }
  presentCover(profile,runtime.allowedApiOrigin);$('restaurantName').textContent=profile.name;$('restaurantSubtitle').textContent='Réservez directement auprès de votre restaurant';$('locality').textContent='Votre restaurant';$('introduction').textContent='Un moment à partager, une table à retrouver.';$('description').textContent='Choisissez votre venue et retrouvez votre réservation avec votre lien personnel.';
  presentProfile(profile);$('liveBanner').textContent=runtime.channel==='dev'?'DEV · Données de l’établissement · Emails désactivés':'Réservation en ligne · Lien personnel sécurisé';if(runtime.channel==='production')$('liveFooter').textContent='Conservez votre lien personnel pour retrouver votre réservation.';$('privacy').disabled=false;$('conditions').disabled=false;
  const hotelEntry=new URLSearchParams(location.search).get('guest')==='hotel';
  if(hotelEntry&&!profile.hotelGuestsEnabled&&!token){const url=new URL(location.href);url.searchParams.delete('guest');card.innerHTML=header('Le parcours Hôtel n’est pas ouvert','Contactez la Réception ou le Restaurant pour réserver en tant que client de l’hôtel.')+'<a class="secondary" href="'+esc(url.href)+'">Réserver comme client extérieur</a>';symbols();return;}
  contact.guestType=profile.hotelGuestsEnabled?(hotelEntry?'hotel':''):'external';
  draft.party=Math.min(2,profile.maxParty);draft.date=profile.today;
  token=new URLSearchParams(location.hash.slice(1)).get('manage')||'';
  if(token){adopt(await api.read(token));return;}
  if(api.hasPending()){try{const r=await api.recover();if(r&&!['expired','cancelled','rejected'].includes(r.state)){adopt(r);return;}api.clearRecovery();}catch(e){if(e.code==='TOKEN')api.clearRecovery();else throw e;}}
  await chooseInitialVisit();symbols();
 }catch(e){$('portalLayout').classList.add('compact-story');card.innerHTML=header('Le service est momentanément indisponible',e.message||'Vérifiez votre lien et réessayez.')+'<p class="form-note">Aucune réservation n’est confirmée sur cet écran.</p>'+demoAction('Essayer la démonstration');symbols();}
}
void start();
