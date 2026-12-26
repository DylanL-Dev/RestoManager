'use strict';
(function(){
 const management=document.querySelector('[data-screen="administration"]');if(!management)return;const preview=document.querySelector('meta[name=restomanager-channel]')?.content!=='main';
 const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n},icon=name=>{const i=el('i');i.dataset.lucide=name;i.setAttribute('aria-hidden','true');return i};
 const button=(text,run,cls='rmWebSecondary')=>{const b=el('button',cls,text);b.type='button';b.addEventListener('click',()=>void run());return b};
 const group=el('details','managementGroup');group.id='manageWeb';const head=el('summary','managementGroupHead');head.innerHTML='<span class="managementGroupIcon" aria-hidden="true"><i data-lucide="calendar-days"></i></span><span class="managementGroupWords"><strong>Réservations en ligne</strong><small>Demandes clients et réglages du portail</small></span><span class="managementChevron" aria-hidden="true"><i data-lucide="chevron-down"></i></span>';
 const body=el('div','managementGroupBody'),root=el('section','rmWeb');root.id='rm015Workspace';root.setAttribute('aria-label','Réservations en ligne');body.append(root);group.append(head,body);management.append(group);
 const status=el('p','rmWebStatus');status.setAttribute('role','status');const retry=button('Vérifier l’action',()=>send(),'rmWebPrimary');retry.hidden=true;const settings=el('div','rmWebSettings'),requests=el('div','rmWebRequests'),publication=el('section','rmWebPublication');publication.setAttribute('aria-label','Publication du portail');root.append(status,retry,requests,publication,settings);
 let scope='',data=null,sequence=0,loading=false,busy=false,pending=null,dirty=false,dialog=null,registered=false,stale=true,reviewing=false,photo=null,photoWorking=false,profileView=null;
 const context=()=>window.RestoNotificationContext,identity=()=>window.RestoNotificationModel?.scope(context())||'',capable=()=>window.RestoServiceCapabilities?.public_booking===1;
 const role=()=>context()?.role,authorized=()=>['fb_admin','reception'].includes(role())&&!!context()?.restaurantId;
 const readable=()=>authorized()&&capable()&&window.RestoSupabaseReady===true&&navigator.onLine!==false&&!busy&&!pending&&!reviewing;
 const writable=()=>readable()&&role()==='fb_admin'&&!stale;
 const model=window.RestoPublicationModel,publicationView=window.RestoPublicationUI?.mount({container:publication,identity,canAct:writable,onConfigure:focusSetting});
 if(!model){group.hidden=!authorized();status.textContent='Les réglages ne sont pas disponibles. Vérifiez la connexion, puis actualisez RestoManager.';return;}
 const format=value=>new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',dateStyle:'short',timeStyle:'short'}).format(new Date(value));
 async function db(){const module=await import('./supabase-service-bridge.js?v=20261117-rm012-rm05c1-mentions2-lf405-claim1');const {user,profile}=await module.requireStaff();if(user.id!==context()?.userId||profile.restaurant_id!==context()?.restaurantId||profile.role!==role())throw Object.assign(Error('Compte modifié.'),{code:'42501'});return module.supabase;}
 const call=async(action,payload)=>{const client=await db();let timer;try{return await Promise.race([client.rpc('rm015_staff_v1',{p_action:action,p_payload:payload||{}}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(Error('Réponse non confirmée.'),{code:'NETWORK'})),15000)})]);}finally{clearTimeout(timer)}};
 function sync(){
  register();const own=identity();if(own!==scope){photo?.destroy();profileView?.destroy();profileView=null;photo=null;photoWorking=false;scope=own;sequence++;data=null;loading=false;busy=false;pending=null;dirty=false;stale=true;reviewing=false;dialog?.close();settings.replaceChildren();requests.replaceChildren();publicationView?.reset();}
  group.hidden=!authorized();if(!capable()){photo?.destroy();profileView?.destroy();profileView=null;photo=null;photoWorking=false;settings.replaceChildren();requests.replaceChildren();publicationView?.reset();status.textContent='Cette fonction n’est pas encore activée pour votre établissement.';}
 }
 function register(){
  if(registered||!window.RestoNotifications)return;registered=true;
  window.RestoNotifications.registerSource('rm015',{roles:['fb_admin'],collect(){
   if(!capable()||!data||data.restaurantId!==context()?.restaurantId)return [];if(stale)throw Error('Source Web en attente de vérification');
   const ids=new Set(data.requests.map(r=>r.id)),list=data.requests.filter(r=>Date.parse(r.deadline)>Date.now()).map(r=>({id:'request:'+r.id,restaurantId:data.restaurantId,type:'web-request',group:'service',title:r.state==='pending_change'?'Modification Web à confirmer':'Demande Web à confirmer',body:(r.contact.firstName||'Client')+' '+(r.contact.lastName||'')+' · '+r.draft.party+' personnes · '+r.draft.date.split('-').reverse().join('/')+' '+r.draft.time,createdAt:Date.parse(r.createdAt),revision:r.version,priority:'high',pending:true,dismissible:false,expiresAt:Date.parse(r.deadline),icon:'calendar-days',actionLabel:'Vérifier cette demande',requestId:r.id}));
   for(const e of data.events||[])if(!ids.has(e.reservation_id))list.push({id:'event:'+e.id,restaurantId:data.restaurantId,type:'web-event',group:'service',title:e.action==='cancel'?'Réservation Web annulée':e.action==='modify'?'Réservation Web modifiée':'Nouvelle réservation Web',body:(e.first_name||'Client')+' '+(e.last_name||'')+' · '+e.draft.party+' personnes · '+e.draft.date.split('-').reverse().join('/')+' '+e.draft.time,createdAt:Date.parse(e.occurred_at),revision:e.id,priority:e.action==='cancel'?'high':'normal',icon:'calendar-days',actionLabel:'Voir la réservation',reservationId:e.reservation_id});
   if(data.mailIssues)list.push({id:'email-issues',restaurantId:data.restaurantId,type:'web-email',group:'important',title:'Envoi d’email à vérifier',body:'Une confirmation nécessite une vérification de l’Assistance. Les réservations enregistrées restent valides.',priority:'normal',createdAt:0,revision:data.mailIssues,icon:'circle-help',actionLabel:'Voir les réservations en ligne'});
   return list;
  },open:async item=>{
   if(item.reservationId){if(await window.RestoScreens?.request('reservations'))window.dispatchEvent(new CustomEvent('restomanager:open-reservation',{detail:{reservationId:item.reservationId,view:'active'}}));}
   else if(await window.RestoScreens?.request('administration')){window.RestoManagementCategories?.open('manageWeb');document.querySelector('[data-web-request="'+item.requestId+'"]')?.scrollIntoView({block:'center'});}
  }});
 }
 function field(name,label,value,type='text',help=''){
  const row=el('label','rmWebField'),text=el('span','',label),input=el(name==='privacyContact'?'textarea':'input');input.name=name;input.id='rmWeb-'+name;if(name==='privacyContact')input.rows=4;else input.type=type;input.value=value??'';text.id=input.id+'-label';input.setAttribute('aria-labelledby',text.id);
  if(type==='number'){const range=model.limits[name];input.min=String(range[0]);input.max=String(range[1]);input.step='1';}
  if(name==='slug'){input.maxLength=160;input.autocomplete='off';input.spellcheck=false;input.placeholder='Ex. Nom de votre restaurant';}
  if(name==='privacyContact')input.maxLength=500;row.append(text,input);if(help)row.append(el('small','',help));return row;
 }
 function accordionHead(title,help,symbol){const summary=el('summary'),badge=el('span','rmWebAccordionIcon'),words=el('span','rmWebAccordionWords');badge.append(icon(symbol));words.append(el('strong','',title),el('small','',help));summary.append(badge,words,icon('chevron-down'));return summary;}
 function renderLinkPreview(form){const box=el('div','rmWebLinkDraft'),title=el('strong','','Votre lien de réservation'),value=el('output');value.id='rmWebLinkPreview';value.htmlFor='rmWeb-slug';value.setAttribute('aria-live','polite');value.setAttribute('aria-label','Aperçu du lien de réservation');const note=el('small','rmWebHelp');box.append(title,value,note);if(establishmentName()){const use=button('Utiliser le nom de mon restaurant',()=>{if(!writable())return;form.elements.slug.value=establishmentName();changed({target:form.elements.slug});form.elements.slug.focus();});box.append(use);}form.append(box);updateLinkPreview(form);}
 function updateLinkPreview(form){const value=formValue(form).slug,output=form.querySelector('#rmWebLinkPreview'),help=form.querySelector('.rmWebLinkDraft small');if(!output)return;if(value&&model.validSlug(value)){output.textContent=model.publicURL(location.href,value);help.textContent=value===data.settings.slug?'Ce lien correspond à l’adresse enregistrée.':'Aperçu — enregistrez les réglages pour utiliser ce lien. Le lien déjà partagé reste inchangé jusque-là.';}else{output.textContent='Le lien complet apparaîtra ici';help.textContent=value?'Indiquez uniquement le nom du restaurant, sans adresse https://.':'Commencez par écrire le nom de votre restaurant.';}}
 function applyTypeSetup(form,type){
  if(!writable())return;
  const hotel=form.elements.hotelGuestsEnabled;
  if(type==='hotel'&&!hotel){status.textContent='Le parcours hôtel doit d’abord être autorisé pour cet établissement.';return;}
  try{
   if(hotel&&hotel.checked!==(type==='hotel')){hotel.checked=type==='hotel';hotel.dispatchEvent(new Event('change',{bubbles:true}));}
   const next=model.setupDraft({type,hotelGuestsCapability:data.hotelGuestsCapability===true,restaurantName:establishmentName(),
    privacyNotice:form.elements.privacyNotice.value,cancellationNotice:form.elements.cancellationNotice.value,
    cancellationMinutes:Number(form.elements.cancellationMinutes.value)});
   for(const key of ['privacyNotice','cancellationNotice'])if(form.elements[key].value!==next[key]){form.elements[key].value=next[key];dirty=true;}
   syncRetention(form);updateConstraints(form);
   const note=form.querySelector('.rmWebSetupStatus');if(note)note.textContent='Modèle '+(type==='hotel'?'restaurant d’hôtel':'restaurant indépendant')+' préparé en brouillon. Complétez votre contact et la durée de conservation, puis enregistrez volontairement.';
   status.textContent='Configuration proposée uniquement dans ce formulaire. Rien n’a été enregistré.';
  }catch(e){status.textContent=e.message||'Ce modèle ne peut pas être préparé.';}
 }
 function renderSetupGuide(form,c){
  const box=el('section','rmWebDefaults rmWebSetupGuide');box.setAttribute('aria-label','Configuration du type d’établissement');
  box.append(el('strong','','Votre type d’établissement'));
  if(c.slug){
   box.append(el('p','rmWebHelp','Profil actuel : '+(c.hotelGuestsEnabled===true?'restaurant d’hôtel':'restaurant indépendant')+'. Les textes et réservations enregistrés sont conservés. Modifiez le parcours hôtel ci-dessous si nécessaire.'));
  }else{
   box.append(el('p','rmWebHelp','Première configuration : choisissez votre activité. Les propositions restent un brouillon jusqu’à « Enregistrer les réglages ».'));
   const choices=el('div','rmWebShareActions');
   choices.append(button('Restaurant indépendant',()=>applyTypeSetup(form,'independent')));
   const hotel=button('Restaurant d’hôtel',()=>applyTypeSetup(form,'hotel'));hotel.prepend(icon('hotel'));
   hotel.disabled=data.hotelGuestsCapability!==true;
   if(hotel.disabled)hotel.title='Option disponible uniquement si le parcours hôtel est autorisé pour cet établissement';
   choices.append(hotel);box.append(choices);
   if(hotel.disabled)box.append(el('p','rmWebHelp','Le parcours hôtel n’est pas activé pour cet établissement. Contactez l’administrateur pour obtenir cette option.'));
   const note=el('p','rmWebSetupStatus rmWebHelp');note.setAttribute('role','status');box.append(note);
  }
  form.append(box);
 }
 function renderSettings(){
  const current=settings.querySelector('form');profileView?.updateHours(data.openingHours);if(current&&dirty){const reload=settings.querySelector('.rmWebReload');if(reload)reload.hidden=Number(current.dataset.version)===data.settings.version;return;}
  if(current&&settings.dataset.version===String(data.settings.version)&&settings.dataset.media===String(data.mediaEnabled===true)&&settings.dataset.profile===String(data.profileEnabled===true)&&settings.dataset.hotel===String(data.hotelGuestsCapability===true))return;
  settings.dataset.version=String(data.settings.version);settings.dataset.media=String(data.mediaEnabled===true);settings.dataset.profile=String(data.profileEnabled===true);settings.dataset.hotel=String(data.hotelGuestsCapability===true);
  photo?.destroy();profileView?.destroy();profileView=null;photo=null;photoWorking=false;settings.replaceChildren();if(role()!=='fb_admin'){settings.append(el('p','rmWebHelp','Les réglages et la confirmation des demandes sont réservés à l’équipe Restaurant.'));return;}
  const c=data.settings,disclosure=el('details','rmWebConfiguration rmWebAccordion'),summary=accordionHead('Réglages du portail','Lien, accueil des clients et présentation','sliders-horizontal');summary.tabIndex=0;disclosure.append(summary);const form=el('form','rmWebForm');form.id='rm015WebSettings';form.dataset.version=String(c.version);disclosure.open=!c.slug;const errors=el('div','rmWebValidation');errors.id='rmWebValidation';errors.setAttribute('role','alert');errors.hidden=true;form.append(errors);
  const enabled=el('label','rmWebCheck'),check=el('input');check.type='checkbox';check.name='enabled';check.checked=c.enabled===true;enabled.append(check,document.createTextNode('Accepter les réservations en ligne'));form.append(enabled);renderSetupGuide(form,c);
  form.append(field('slug','Nom à utiliser dans le lien',c.slug,'text','Écrivez le nom du restaurant, avec ses accents si vous voulez. RestoManager construit le lien complet ci-dessous : inutile de saisir https://.'));renderLinkPreview(form);form.append(field('maxParty','Nombre maximal de personnes',c.maxParty,'number','À partir de 4 personnes, une confirmation du Restaurant est nécessaire.'));
  const delay=el('label','rmWebField'),delayLabel=el('span','','Délai de confirmation');delayLabel.id='rmWeb-pendingMinutes-label';delay.append(delayLabel);const select=el('select');select.name='pendingMinutes';select.dataset.portalChoice='true';select.id='rmWeb-pendingMinutes';select.setAttribute('aria-labelledby',delayLabel.id);for(const value of [15,30,60,90,120,180]){const o=el('option','',value+' minutes');o.value=value;select.append(o)}if(c.pendingMinutes&&!Array.from(select.options).some(o=>Number(o.value)===c.pendingMinutes)){const custom=el('option','',c.pendingMinutes+' minutes');custom.value=c.pendingMinutes;select.append(custom);}select.value=String(c.pendingMinutes??60);delay.append(select,el('small','','Pour les demandes de 4 personnes ou plus. Sans votre accord avant l’échéance, la demande expire.'));form.append(delay);
  form.append(el('p','rmWebHelp','Les horaires et le pourcentage de répartition des arrivées suivent les paramètres du service. Le portail respecte ce plafond et les tables réellement disponibles.'));
  if(data.hotelGuestsCapability===true){const choice=el('label','rmWebCheck'),input=el('input');input.type='checkbox';input.name='hotelGuestsEnabled';input.id='rmWeb-hotelGuestsEnabled';input.checked=c.hotelGuestsEnabled===true;choice.append(input,document.createTextNode('Proposer le parcours Client de l’hôtel'));form.append(choice,el('p','rmWebHelp','Active les choix Hôtel / Extérieur et un lien Hôtel dédié. Le numéro de chambre reste une déclaration à vérifier si nécessaire. Les tables, les arrivées et la validation des groupes gardent leurs règles.'));}
  const advanced=el('details','rmWebLegal rmWebAccordion'),aHead=accordionHead('Conditions et confidentialité','Délais, annulation et données personnelles','shield-check');advanced.append(aHead,field('horizonDays','Réserver jusqu’à combien de jours ?',c.horizonDays??60,'number','De 1 à 180 jours après aujourd’hui.'),field('leadMinutes','Délai minimum avant la venue (minutes)',c.leadMinutes??30,'number','De 0 à 1 440 minutes. Exemple : 30 impose au moins une demi-heure avant la venue.'),field('cancellationMinutes','Délai limite d’annulation avant la venue (minutes)',c.cancellationMinutes??0,'number','0 permet l’annulation jusqu’à la venue ; 60 l’arrête une heure avant.'),field('privacyContact','Contact pour les données personnelles',c.privacyContact,'text','Indiquez le vrai contact de l’établissement pour l’exercice des droits : email, téléphone et, si utile, adresse postale.'));
  const proposal=el('div','rmWebDefaults');proposal.append(el('strong','','Des textes sont proposés pour vous aider'),el('p','rmWebTemplateMode rmWebHelp','Modèle recommandé : '+proposalMode(form)+'.'),el('p','rmWebHelp','Le modèle de confidentialité suit le parcours Client de l’hôtel de cet établissement. Les textes personnalisés ne sont jamais remplacés automatiquement. Vérifiez le contact RGPD et la durée réelle de conservation avant de publier. Les modèles sont enregistrés uniquement avec vos réglages.'));proposal.append(button('Utiliser les textes proposés',()=>applyLegalDefaults(form)));advanced.insertBefore(proposal,aHead.nextSibling);
  const retention=field('_templateRetention','Durée de conservation','', 'text','Indiquez la durée réellement appliquée. Modifier ce texte ne programme aucun effacement automatique. La conservation et l’effacement restent à organiser par votre établissement.');retention.classList.add('rmWebRetention');retention.querySelector('input').maxLength=160;retention.querySelector('input').placeholder='Durée appliquée après la réservation';advanced.append(retention);
  if(data.profileEnabled===true)profileView=window.RestoPortalProfile?.mount({form,settings:c,openingHours:data.openingHours,restaurantName:establishmentName(),identity});
  const photoSection=el('details','rmWebPhoto rmWebAccordion'),photoHead=accordionHead('Photo de la page client','Personnalisez l’accueil de votre restaurant','image');photoSection.append(photoHead);const photoBody=el('div','rmWebPhotoBody');photoSection.append(photoBody);form.append(photoSection);
  for(const [key,label,max]of [['privacyNotice','Informations de confidentialité',3000],['cancellationNotice','Conditions d’annulation',1500]]){const l=el('label','rmWebField'),t=el('textarea');const caption=el('span','',label);caption.id='rmWeb-'+key+'-label';l.append(caption);t.name=key;t.id='rmWeb-'+key;t.setAttribute('aria-labelledby',caption.id);t.maxLength=max;t.rows=4;t.value=c[key]||(key==='privacyNotice'?model.privacyDefault(establishmentName(),{hotelGuestsEnabled:c.hotelGuestsEnabled===true}):model.cancellationDefault(c.cancellationMinutes??0));l.append(t,el('small','',key==='privacyNotice'?'Précisez l’usage des coordonnées, le responsable, la durée de conservation et les droits des clients.':'Indiquez les règles d’annulation et comment joindre votre restaurant.'));advanced.append(l);}form.append(advanced);
  const save=el('button','rmWebPrimary','Enregistrer les réglages');save.type='submit';form.append(save);disclosure.append(form);settings.append(disclosure);photo=window.RestoPortalPhoto?.mount({form,container:photoBody,restaurantId:context().restaurantId,settings:c,enabled:data.mediaEnabled===true,identity,canEdit:writable,storage:async()=>(await db()).storage.from('rm015-covers'),onDirty:()=>changed({target:form.elements.coverPath}),onBusy:value=>{photoWorking=value;render();}});form._suggestedCancellation=form.elements.cancellationNotice.value===model.cancellationDefault(c.cancellationMinutes??0)?form.elements.cancellationNotice.value:null;syncRetention(form);updateConstraints(form);
  const reload=button('Recharger les réglages actuels',async()=>{if(!dirty)return;const owner=identity();if(!await window.RestoDialog?.confirm?.('Vos modifications non enregistrées seront remplacées par les réglages actuels.',{title:'Recharger les réglages ?',acceptLabel:'Recharger'}))return;if(owner!==identity())return;dirty=false;settings.dataset.version='';render();settings.querySelector('details').open=true;settings.querySelector('input')?.focus();},'rmWebSecondary rmWebReload');reload.hidden=true;settings.append(reload);

 }
 function render(){
  sync();if(!capable()||!authorized()||!data)return;renderSettings();publication.hidden=role()!=='fb_admin';if(role()==='fb_admin')publicationView?.render(data.settings,{dirty,stale,busy:busy||Boolean(pending)||reviewing});requests.replaceChildren();
  const heading=el('div','rmWebHead');const refresh=button('Actualiser',()=>load());refresh.dataset.webReadAction='true';heading.append(el('h3','','Demandes à confirmer'),refresh);requests.append(heading);
  if(!data.requests.length)requests.append(el('p','rmWebEmpty','Aucune demande en attente. Les réservations Web confirmées figurent dans Réservations.'));
  for(const r of data.requests){
   const article=el('article','rmWebRequest');article.dataset.webRequest=r.id;if(r.contact.guestType==='hotel'){const stay=el('p','rmWebHelp','Client de l’hôtel · '+(r.contact.hotelRoom?'Chambre '+r.contact.hotelRoom:'Chambre à compléter')+' · Séjour déclaré');stay.prepend(icon('hotel'));article.append(stay);}article.append(el('span','rmWebBadge',r.state==='pending_change'?'Modification demandée':'À confirmer'),el('h4','',(r.contact.firstName||'Client')+' '+(r.contact.lastName||'')),el('p','',r.draft.date.split('-').reverse().join('/')+' à '+r.draft.time+' · '+r.draft.party+' personnes'),el('p','rmWebDeadline','À confirmer avant le '+format(r.deadline)));
   if(r.state==='pending_change')article.append(el('p','rmWebHelp','La réservation initiale reste conservée si cette proposition est refusée ou expire.'));
   if(role()==='fb_admin'){
    const contactLabel=[r.contact.email,r.contact.phone].filter(Boolean).join(' · ');if(contactLabel)article.append(el('p','rmWebHelp',contactLabel));if(r.contact.notes)article.append(el('p','rmWebNote',r.contact.notes));const actions=el('div','rmWebActions');actions.append(button('Confirmer la demande',()=>ask(r,'approve'),'rmWebPrimary'),button('Refuser',()=>ask(r,'reject')));article.append(actions);
   }requests.append(article);
  }
  for(const b of root.querySelectorAll('button'))b.disabled=b.dataset.webReadAction?!readable():!writable()||photoWorking;for(const i of settings.querySelectorAll('input,select,textarea'))i.disabled=!writable()||photoWorking;
  retry.hidden=!pending;retry.disabled=busy||navigator.onLine===false||!window.RestoSupabaseReady;
  window.lucide?.createIcons();window.RestoNotifications?.refresh();
 }
 async function load(){
  sync();if(!capable()||!authorized()||loading||busy||navigator.onLine===false)return;
  const owner=scope,ticket=++sequence;loading=true;
  try{const value=await call('state');if(value.error)throw value.error;if(ticket!==sequence||owner!==identity())return;if(value.data?.schema!==1||value.data.restaurantId!==context().restaurantId||value.data.role!==role())throw Error('Contrat de réponse invalide');data=value.data;stale=false;status.textContent=pending?'La dernière réponse doit être vérifiée.':data.settings.enabled?'Réservations en ligne ouvertes.':'Réservations en ligne fermées. Les réservations existantes sont conservées.';}
  catch(e){if(owner===identity()){stale=true;status.textContent='Le suivi n’a pas pu être actualisé. Vérifiez la connexion avant toute action.';}}
  finally{if(owner===identity()){loading=false;render();}}
 }
 async function ask(r,action){
  if(!writable())return;const previous=document.activeElement,owner=scope,d=el('dialog','rmWebDialog');dialog=d;d.setAttribute('aria-labelledby','rmWebConfirmTitle');const title=el('h2','',action==='approve'?'Confirmer cette demande ?':'Refuser cette demande ?');title.id='rmWebConfirmTitle';
  d.append(title,el('p','',r.contact.firstName+' '+r.contact.lastName+' · '+r.draft.party+' personnes · '+r.draft.date.split('-').reverse().join('/')+' '+r.draft.time));
  if(r.state==='pending_change')d.append(el('p','','La réservation initiale sera remplacée seulement si la nouvelle proposition est confirmée.'));
  const actions=el('div','rmWebActions'),cancel=button('Revenir',()=>d.close()),accept=button(action==='approve'?'Oui, confirmer':'Oui, refuser',()=>{d.close();if(owner===identity()){pending={action,payload:{id:r.id,version:r.version},owner};void send();}},'rmWebPrimary');actions.append(cancel,accept);d.append(actions);document.body.append(d);
  d.addEventListener('close',()=>{dialog=null;d.remove();if(previous?.isConnected)previous.focus();});d.addEventListener('keydown',e=>{if(e.key==='Tab'){if(e.shiftKey&&document.activeElement===cancel){e.preventDefault();accept.focus();}else if(!e.shiftKey&&document.activeElement===accept){e.preventDefault();cancel.focus();}}});d.showModal();cancel.focus();
 }
 async function send(){
  if(!pending||busy||pending.owner!==identity()||navigator.onLine===false||!window.RestoSupabaseReady)return;
  const intent=pending;busy=true;render();status.textContent='Vérification et enregistrement…';
  try{const result=await call(intent.action,intent.payload);if(result.error)throw result.error;if(intent.owner!==identity())return;pending=null;if(intent.action==='configure'){photo?.committed?.(result.data?.settings?.coverPath);dirty=false;data=result.data;}status.textContent=result.data?.state?'Cette demande a déjà été traitée. Le suivi est actualisé.':'Action confirmée par le serveur.';await window.RestoRefreshSharedService?.();}
  catch(e){if(intent.owner===identity()){if(['RM015','23514','22023','42501','P0002'].includes(e.code))pending=null;status.textContent=pending?'La réponse n’est pas confirmée. Vérifiez l’action avant de recommencer.':e.code==='RM015'?e.message:'L’action n’a pas été enregistrée. Vérifiez les réglages et actualisez.';}}
  finally{if(intent.owner===identity()){busy=false;const text=status.textContent;await load();status.textContent=text;render();}}
 }
 function establishmentName(){const venue=window.RestoEstablishment;return venue?.id===context()?.restaurantId?venue.name:'';}
 function proposalMode(form){return form.elements.hotelGuestsEnabled?.checked===true?'restaurant d’hôtel':'restaurant indépendant';}
 function proposalFor(form){return model.privacyDefault(establishmentName(),{hotelGuestsEnabled:form.elements.hotelGuestsEnabled?.checked===true});}
 function syncRetention(form){const row=form.querySelector('.rmWebRetention');row.hidden=!model.hasRetentionLine(form.elements.privacyNotice.value);form.elements._templateRetention.value=model.retentionFrom(form.elements.privacyNotice.value);}
 function focusSetting(name){
  const form=settings.querySelector('form');if(!form)return;for(const details of settings.querySelectorAll('details'))if(details===form.closest('details')||name&&details.contains(form.elements[name]))details.open=true;
  if(name==='privacyNotice'&&model.hasDraftMarker(form.elements.privacyNotice.value)&&!form.querySelector('.rmWebRetention').hidden)name='_templateRetention';
  const target=form.elements[name]||form.querySelector('input');target?.scrollIntoView({block:'center'});target?.focus();
 }
 function updateConstraints(form){
  const opening=form.elements.enabled.checked;
  for(const name of ['slug','maxParty','privacyContact','privacyNotice','cancellationNotice'])form.elements[name].required=opening;
  form.elements._templateRetention.required=opening&&!form.querySelector('.rmWebRetention').hidden;
  form.elements.privacyContact.minLength=opening?5:0;form.elements.privacyNotice.minLength=opening?30:0;form.elements.cancellationNotice.minLength=opening?20:0;
 }
 function formValue(form){return model.fromForm(Object.assign(Object.fromEntries(new FormData(form)),form.elements.hotelGuestsEnabled?{hotelGuestsEnabled:form.elements.hotelGuestsEnabled.checked}:{}),form.elements.enabled.checked,Number(form.dataset.version));}
 function showErrors(form,errors){
  for(const old of form.querySelectorAll('.rmWebFieldError'))old.remove();for(const field of form.querySelectorAll('[aria-invalid]')){field.removeAttribute('aria-invalid');field.removeAttribute('aria-describedby');}
  const box=form.querySelector('.rmWebValidation'),names=Object.keys(errors);box.replaceChildren();box.hidden=!names.length;if(!names.length)return;
  box.append(el('p','','Vérifiez les informations indiquées ci-dessous.'));for(const [name,message]of Object.entries(errors)){const field=form.elements[name];if(!field)continue;const error=el('small','rmWebFieldError',message);error.id=field.id+'-error';field.setAttribute('aria-invalid','true');field.setAttribute('aria-describedby',error.id);field.parentElement.append(error);}
  if(errors.privacyNotice&&model.hasDraftMarker(form.elements.privacyNotice.value)&&!form.querySelector('.rmWebRetention').hidden){form.elements._templateRetention.setAttribute('aria-invalid','true');form.elements._templateRetention.setAttribute('aria-describedby','rmWeb-privacyNotice-error');}
  focusSetting(names[0]);
 }
 function changed(e){
  const form=e.target.closest('#rm015WebSettings');if(!form||e.target.name==='_coverFile')return;dirty=true;
  if(e.target.name==='slug')updateLinkPreview(form);
  if(e.target.name==='_templateRetention'){const notice=form.elements.privacyNotice;notice.value=model.withRetention(notice.value,e.target.value);const error=form.querySelector('#'+notice.id+'-error');if(error)error.remove();notice.removeAttribute('aria-invalid');notice.removeAttribute('aria-describedby');}
  if(e.target.name==='privacyNotice')syncRetention(form);
   if(e.target.name==='hotelGuestsEnabled'&&e.type==='change'){
    const mode=form.querySelector('.rmWebTemplateMode');if(mode)mode.textContent='Modèle recommandé : '+proposalMode(form)+'.';
    const oldProposal=model.privacyDefault(establishmentName(),{hotelGuestsEnabled:e.target.checked!==true});
    const current=form.elements.privacyNotice.value,retention=model.retentionFrom(current);
    if(current===oldProposal||current===model.withRetention(oldProposal,retention)){
     form.elements.privacyNotice.value=model.withRetention(proposalFor(form),retention);
     syncRetention(form);
    }else status.textContent='Le parcours client a changé. Vérifiez les informations de confidentialité avant d’enregistrer : votre texte personnalisé est conservé.';
   }
  if(e.target.name==='cancellationMinutes'&&form.elements.cancellationNotice.value===form._suggestedCancellation){form.elements.cancellationNotice.value=model.cancellationDefault(formValue(form).cancellationMinutes);form._suggestedCancellation=form.elements.cancellationNotice.value;}
  updateConstraints(form);
  const error=form.querySelector('#'+e.target.id+'-error');if(error)error.remove();e.target.removeAttribute('aria-invalid');e.target.removeAttribute('aria-describedby');
  publicationView?.render(data.settings,{dirty,stale,busy:busy||Boolean(pending)||reviewing});window.lucide?.createIcons();
 }
 root.addEventListener('input',changed);root.addEventListener('change',changed);
 let invalidQueued=false;root.addEventListener('invalid',e=>{const form=e.target.closest('#rm015WebSettings');if(!form)return;e.preventDefault();if(invalidQueued)return;invalidQueued=true;queueMicrotask(()=>{invalidQueued=false;if(form.isConnected)showErrors(form,model.validate(formValue(form)));});},true);
 root.addEventListener('submit',e=>{
  if(e.target.id!=='rm015WebSettings')return;e.preventDefault();void saveSettings(e.target);
 });
 async function applyLegalDefaults(form){
  if(!writable())return;const owner=scope,previous=document.activeElement,notice=model.withRetention(proposalFor(form),model.retentionFrom(form.elements.privacyNotice.value)),cancel=model.cancellationDefault(formValue(form).cancellationMinutes);
  const replacing=form.elements.privacyNotice.value.trim()&&form.elements.privacyNotice.value!==notice||form.elements.cancellationNotice.value.trim()&&form.elements.cancellationNotice.value!==cancel;
  if(replacing){reviewing=true;render();let accepted=false;try{accepted=await window.RestoDialog?.confirm?.('Les textes affichés seront remplacés par les modèles proposés. Votre contact et votre durée seront conservés. Rien ne sera enregistré avant Enregistrer les réglages.',{title:'Remplacer les textes affichés ?',acceptLabel:'Utiliser les modèles'});}catch{}finally{reviewing=false;}if(!accepted||owner!==identity()||!form.isConnected){render();if(owner===identity()&&previous?.isConnected)previous.focus();return;}}
  if(!writable()||owner!==identity()||!form.isConnected)return;form.elements.privacyNotice.value=notice;form.elements.cancellationNotice.value=cancel;form._suggestedCancellation=cancel;syncRetention(form);changed({target:form.elements.privacyNotice});form.querySelector('.rmWebLegal').open=true;focusSetting(model.hasDraftMarker(notice)?'privacyNotice':'privacyContact');render();
 }
 async function saveSettings(form){
  if(!writable()||photoWorking)return;const payload=formValue(form),errors=model.validate(payload);showErrors(form,errors);if(Object.keys(errors).length)return;
  const previous=document.activeElement,owner=scope,opening=!data.settings.enabled&&payload.enabled,closing=data.settings.enabled&&!payload.enabled,addressChanged=Boolean(data.settings.slug)&&payload.slug!==data.settings.slug;
  if(opening&&document.querySelector('meta[name=restomanager-public-portal]')?.content==='closed'){status.textContent='Le portail officiel n’est pas encore ouvert. Préparez vos réglages en laissant les réservations en ligne désactivées.';return;}
  if(opening||closing||addressChanged){
   let message=opening?'Les clients pourront envoyer leurs demandes avec cette adresse : '+payload.slug+'. Maximum : '+payload.maxParty+' personnes. À partir de 4 personnes, votre accord sera nécessaire sous '+payload.pendingMinutes+' minutes. Les emails restent désactivés.':closing?'Les nouvelles demandes seront fermées. Les réservations existantes et leurs liens de gestion seront conservés.':'Les anciens liens et QR codes devront être remplacés. Le serveur refusera ce changement si des liens de réservation utilisent encore cette adresse.';
   if(addressChanged&&(opening||closing))message+=' L’adresse change aussi : les anciens liens et QR codes devront être remplacés.';
   reviewing=true;render();let accepted=false;try{accepted=await window.RestoDialog?.confirm?.(message,{title:opening?(preview?'Ouvrir le portail DEV ?':'Ouvrir les réservations en ligne ?'):closing?'Fermer les nouvelles demandes ?':'Changer l’adresse publique ?',acceptLabel:opening?(preview?'Oui, ouvrir sur DEV':'Oui, ouvrir'):closing?'Oui, fermer':'Oui, changer l’adresse'});}catch{status.textContent='La confirmation n’a pas pu être affichée. Aucun réglage n’a été envoyé.';}finally{reviewing=false;}
   if(!accepted||owner!==identity()||!form.isConnected){render();if(owner===identity()&&previous?.isConnected)previous.focus();return;}
  }
  if(!writable()||owner!==identity())return;try{if(data.mediaEnabled===true&&photo?.prepare)payload.coverPath=await photo.prepare();}catch(e){if(owner===identity())status.textContent=e.message||'La photo n’a pas été enregistrée.';return;}if(!writable()||owner!==identity()||!form.isConnected)return;pending={action:'configure',payload:{...payload,operation:crypto.randomUUID()},owner};void send();
 }
 for(const event of ['restomanager:supabase-snapshot','restomanager:notification-context','online'])window.addEventListener(event,()=>{sync();if(capable())void load();});
 window.addEventListener('offline',()=>{stale=true;render();});window.addEventListener('restomanager:connection-state',()=>{if(!window.RestoSupabaseReady){stale=true;render();}else void load();});
 window.addEventListener('beforeunload',e=>{if(dirty||pending||busy||photoWorking){e.preventDefault();e.returnValue='';}});
 setInterval(()=>{if(!document.hidden&&capable())void load();},30000);
 window.RestoPublicBookings={isDirty:()=>dirty,isBusy:()=>busy||Boolean(pending)||Boolean(dialog)||reviewing||photoWorking,refresh:load};sync();if(capable())void load();
})();
