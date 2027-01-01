// #173 lot 2 — Carte du jour, Gestion : règles pures. Ni DOM, ni réseau, ni horloge de l'appareil.
export const ALLERGENS=[['gluten','Gluten'],['crustaceans','Crustacés'],['eggs','Œufs'],['fish','Poissons'],['peanuts','Arachides'],['soy','Soja'],['milk','Lait'],['nuts','Fruits à coque'],['celery','Céleri'],['mustard','Moutarde'],['sesame','Sésame'],['sulphites','Sulfites'],['lupin','Lupin'],['molluscs','Mollusques']];
export const KINDS={starter:'Entrée',main:'Plat',dessert:'Dessert',formula:'Formule'};
export const SERVICES={lunch:{name:'Midi',now:'Ce midi',low:'ce midi',icon:'sun'},dinner:{name:'Soir',now:'Ce soir',low:'ce soir',icon:'moon'}};
export const MAX_DISHES=40,MAX_DAYS=92,MAX_AHEAD=400;
const NAMES=new Map(ALLERGENS);

// ---------- Dates locales de l'établissement : texte AAAA-MM-JJ, heure de Paris donnée par le serveur ----------
const utc=day=>new Date(day+'T00:00Z');
export const addDays=(day,n)=>new Date(+utc(day)+n*864e5).toISOString().slice(0,10);
export const daysBetween=(a,b)=>Math.round((utc(b)-utc(a))/864e5);
export const weekday=day=>(utc(day).getUTCDay()+6)%7;
export const weekStart=day=>addDays(day,-weekday(day));
const format=(day,options)=>utc(day).toLocaleDateString('fr-FR',{timeZone:'UTC',...options});
export const longDay=day=>format(day,{weekday:'long',day:'numeric',month:'long'});
export const shortDay=day=>format(day,{weekday:'long',day:'numeric'});
export const dayName=day=>format(day,{weekday:'long'});
export const dayMonth=day=>format(day,{day:'numeric',month:'long'});
export const dayCell=day=>format(day,{weekday:'short'}).replace('.','')+' '+Number(day.slice(8));
export const range=(a,b)=>a===b?longDay(a):`du ${a.slice(0,7)===b.slice(0,7)?shortDay(a):longDay(a)} au ${longDay(b)} inclus`;
export const hour=iso=>new Date(iso).toLocaleTimeString('fr-FR',{timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit'});
export const parisDay=date=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris'}).format(date);
export const cap=text=>text.charAt(0).toUpperCase()+text.slice(1);
export const plural=(n,one,many=one+'s')=>`${n} ${n>1?many:one}`;
// Toujours avec la date : deux « lundi soir » peuvent être dans la même période.
export const serviceName=x=>`${longDay(x.date)} ${SERVICES[x.service].name.toLowerCase()}`;
export const fullDay=day=>/^\d{4}-\d{2}-\d{2}$/.test(day)?cap(format(day,{weekday:'long',day:'numeric',month:'long',year:'numeric'})):'';
export function byDay(list){const days=new Map();for(const x of list)days.set(x.date,[...days.get(x.date)??[],SERVICES[x.service].name.toLowerCase()]);return [...days].map(([day,l])=>`${cap(longDay(day))} : ${l.join(' et ')}`)}
export function periodError(from,to,today){
 if(!from||!to)return 'Choisissez les deux dates.';
 if(to<from)return 'La date de fin est avant la date de début.';
 if(daysBetween(from,to)>MAX_DAYS)return 'Choisissez une période de trois mois au plus.';
 return to>addDays(today,MAX_AHEAD)?'Choisissez une date de fin dans les 13 prochains mois.':'';
}

// ---------- Plats ----------
export function parsePrice(text){
 const v=String(text??'').replace('€','').trim();if(!v)return null;
 const m=/^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(v);return m?Number(m[1])*100+Number((m[2]??'').padEnd(2,'0')):undefined;
}
export const formatPrice=cents=>cents===null||cents===undefined?'':(cents/100).toLocaleString('fr-FR',{minimumFractionDigits:cents%100?2:0,maximumFractionDigits:2})+' €';
export function splitLines(text){
 return String(text).split(/\r?\n/).map(s=>s.trim()).filter(Boolean).map(line=>{const m=/^(.*\S)\s+(\d{1,3}(?:[.,]\d{1,2})?)\s*€?$/.exec(line);return {name:(m?m[1]:line).slice(0,90),price:m?m[2].replace('.',','):''}});
}
// Mêmes règles que le serveur : espaces et casse ignorés, marques invisibles retirées.
const clean=text=>String(text??'').normalize('NFC').replace(/\s+/g,' ').replace(/[\u0001-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'').trim();
const identity=x=>[x.kind,clean(x.name).toLowerCase(),clean(x.desc).toLowerCase()].join('\u001f');
let serial=0;
export const newDish=(kind,name,price)=>({key:'d'+(++serial),kind,name,price,desc:'',serverId:null,serverIdentity:null,confirmed:null,confirmedFor:null});
export function fromServer(item){
 const x=newDish(item.kind,item.name,formatPrice(item.priceCents).replace(' €',''));x.desc=item.desc;x.serverId=item.id;x.serverIdentity=identity(x);
 return confirmAllergens(x,item.allergens);
}
export function confirmAllergens(x,codes){x.confirmed=codes&&[...codes];x.confirmedFor=codes?identity(x):null;return x}
// Une déclaration ne vaut que pour le plat exact pour lequel elle a été faite.
export const allergens=x=>x.confirmed&&x.confirmedFor===identity(x)?x.confirmed:null;
export const mustReconfirm=x=>!!x.confirmed&&x.confirmedFor!==identity(x);
export const allergenNames=codes=>codes.map(c=>NAMES.get(c)??c).join(', ').toLowerCase();
export const toPayload=list=>list.map(x=>({id:x.serverId&&x.serverIdentity===identity(x)?x.serverId:null,kind:x.kind,name:clean(x.name),desc:clean(x.desc),priceCents:parsePrice(x.price)??null,allergens:x.kind==='formula'?null:allergens(x)}));
export function checkDishes(list,{required=true}={}){
 const errors={};
 for(const x of list){if(!clean(x.name))errors[x.key]={name:'Donnez un nom à ce plat ou supprimez-le.'};else if(parsePrice(x.price)===undefined)errors[x.key]={price:'Écrivez un prix comme 12 ou 12,50, ou laissez vide.'}}
 if(required&&!list.length)errors.none='Ajoutez au moins un plat avant de publier.';
 if(list.length>MAX_DISHES)errors.none=`Gardez ${MAX_DISHES} plats au plus.`;
 return errors;
}

// ---------- Services ----------
export const isEnded=(x,today,now)=>x.until?x.until<=now:x.date<today;
// Même priorité que la page client : une veille vraiment encore ouverte passe seule, même sans menu.
export function liveServices(services,today,now){
 const live=services.filter(x=>x.open&&x.until>now&&(x.date===today||x.date===addDays(today,-1))),late=live.filter(x=>x.date<today);
 return late.length?late:live;
}
export const isVisible=x=>!!x.items?.some(i=>i.state==='available');
export function cell(x,today,now){
 const v=(kind,icon,text)=>({kind,icon,text});
 if(isEnded(x,today,now))return v('past','clock-3','Terminé');
 if(!x.open)return v('closed','lock-keyhole','Fermé');
 if(x.source==='hidden')return v('hide','eye-off','Masqué');
 if(!x.source||!x.items?.length)return v('none','plus','Rien');
 const out=x.items.filter(i=>i.state!=='available').length;
 if(out)return v('out','ban',isVisible(x)?plural(out,'épuisé'):'Tout épuisé');
 return x.source==='menu'?v('alt','pencil','Autre menu'):v('plan','circle-check','Suggestion');
}
// Aperçu du serveur, trié par ce que le Responsable doit comprendre. Un service terminé n'apparaît pas.
export function readPreview(services){
 const r={shown:[],exceptions:[],kept:[],closed:[],removed:[],removedButException:[]};
 for(const x of services){if(x.ended)continue;
  if(x.change==='kept')r.kept.push(x);
  else if(x.change==='lost')(x.override?r.removedButException:r.removed).push(x);
  else if(!x.open)r.closed.push(x);else (x.override?r.exceptions:r.shown).push(x)}
 return r;
}
const STATUS={live:['ok','circle-check','En ligne'],planned:['ok','calendar-days','Programmée'],changed:['warn','pencil','Modifications non publiées'],draft:['','pencil','Brouillon'],gone:['','eye-off','Retirée'],ended:['','clock-3','Terminée']};
export function planStatus(p,today,over=null,detail=null){
 let key=p.status==='draft'?'draft':p.status==='withdrawn'?'gone':(over??p.publishedTo<today)?'ended':p.publishedFrom<=today?'live':'planned';
 if((key==='live'||key==='planned')&&(p.startsOn!==p.publishedFrom||p.endsOn!==p.publishedTo||(detail&&JSON.stringify(detail.draft)!==JSON.stringify(detail.published))))key='changed';
 return {key,tone:STATUS[key][0],icon:STATUS[key][1],label:STATUS[key][2]};
}

// ---------- Refus du serveur ----------
// « sure » : le serveur a répondu, rien n'est écrit. Sinon l'issue est inconnue et l'envoi reste à vérifier.
const TEXT={
 FORBIDDEN:'La carte du jour est réservée au Responsable de cet établissement.',
 CONTEXT:'Votre compte ou son établissement a changé depuis l’ouverture de cette page. Par sécurité, l’écran est vidé et rien n’est lu ni écrit ailleurs. Rechargez la page pour continuer.',
 SESSION:'Votre session a expiré. Reconnectez-vous, puis recommencez : rien n’a été enregistré.',
 INVALID:'Un élément n’est pas accepté. Vérifiez les noms, les prix et les dates.',
 NOT_FOUND:'Cet élément n’existe plus. L’écran a été mis à jour.',
 STALE:'La situation a changé entre-temps. Rien n’a été écrit.',
 IDEMPOTENCY:'Cet envoi a déjà servi à une autre action. Recommencez depuis l’écran à jour.',
 PREVIEW:'Cet aperçu n’est plus valable. Rien n’a été publié ni retiré.',
 BUSY:'Un autre poste modifie la carte en ce moment. Réessayez dans quelques secondes.',
 ENDED:'Tous ces services sont déjà terminés. Choisissez d’autres dates.',
 EMPTY:'Aucun plat dans cette suggestion. Ajoutez-en au moins un pour la publier.',
 CLOSED:'L’établissement est fermé sur toute cette période. Rien n’est publié, votre brouillon est conservé : publiez-le à la réouverture ou changez les dates.',
 KEPT:'Tous ces services ont déjà une suggestion. Choisissez « Remplacer » ou d’autres dates.',
 DISH_CHANGED:'Un plat a changé de nom ou de précision. Rouvrez-le, puis confirmez ses allergènes.',
 OFFLINE:'Hors connexion. Rien n’a été envoyé.',
 NETWORK:'Pas de réponse du serveur.',
};
export function explain(error){
 let code=error?.message;
 if(!['42501','22023','PT404','PT409'].includes(error?.code)||!Object.hasOwn(TEXT,code))code=error?.code==='42501'?'FORBIDDEN':/^PGRST30[1-3]$/.test(error?.code??'')?'SESSION':error?.code==='OFFLINE'?'OFFLINE':'NETWORK';
 let detail={};try{detail=JSON.parse(error?.details||'{}')}catch{/* détail absent */}
 return {code,text:TEXT[code],sure:code!=='NETWORK',detail};
}

// ---------- Envois sans réponse ----------
// L'onglet (sessionStorage) garde seulement de quoi demander « cet envoi est-il arrivé ? » : opération, action, heure serveur, personne et
// établissement. Jamais un plat, un libellé ni un jeton d'aperçu ; donc jamais de quoi renvoyer l'écriture.
export const ACTIONS={save_draft:'Enregistrement du brouillon',publish:'Publication',withdraw:'Retrait',set_override:'Changement d’un service',clear_override:'Retour au menu général',set_dish:'Changement d’un plat'};
// Le serveur oublie une opération après 30 jours : au-delà il ne peut plus répondre. Marge d'un jour. Un horodatage futur ou illisible ne vaut rien.
const WINDOW=29*864e5,UUID=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/,FIELDS='action,actor,at,restaurant,v';
export function replayable(entry,now){const age=typeof entry?.at==='string'?Date.parse(now)-Date.parse(entry.at):NaN;return Number.isFinite(age)&&age>=0&&age<WINDOW}
const TRACE='rm-daily-menu:';
// À la déconnexion (actor nul) tout part ; sinon seules les traces d'une autre personne.
export function purgePending(storage,actor){try{for(const k of Array.from({length:storage.length},(_,i)=>storage.key(i)))if(k?.startsWith(TRACE)&&!(actor&&k.startsWith(`${TRACE}v2:${actor}:`)))storage.removeItem(k)}catch{/* stockage refusé */}}
// Enveloppe du serveur : rien n'est lu dans une réponse qui n'est pas exactement pour cette personne et cet établissement.
export const inScope=(reply,actor,restaurant)=>reply?.scope?.actorId===actor&&reply.scope.restaurantId===restaurant&&reply.data!=null&&typeof reply.data==='object';
export function pendingStore(storage,actor,restaurant){
 const prefix=`${TRACE}v2:${actor}:${restaurant}:`;
 const keys=()=>{try{return Array.from({length:storage.length},(_,i)=>storage.key(i)).filter(k=>k?.startsWith(prefix))}catch{return []}};
 const read=(key,operation,now)=>{try{const e=JSON.parse(storage.getItem(key));
  return UUID.test(operation)&&Object.keys(e).sort().join()===FIELDS&&e.v===2&&e.actor===actor&&e.restaurant===restaurant&&Object.hasOwn(ACTIONS,e.action)&&new Date(e.at).toISOString()===e.at&&replayable(e,now)?{operation,action:e.action,at:e.at}:null}catch{return null}};
 return {
  add({operation,action,at}){try{storage.setItem(prefix+operation,JSON.stringify({v:2,actor,restaurant,action,at}));return true}catch{return false}},
  remove(operation){try{storage.removeItem(prefix+operation)}catch{/* stockage refusé */}},
  // « stale » : illisible, falsifié, futur ou trop ancien. Jamais envoyé ; effacé seulement quand la personne l'a vu.
  list(now){const ready=[],stale=[];for(const key of keys()){const operation=key.slice(prefix.length),e=read(key,operation,now);if(e)ready.push(e);else stale.push(operation)}return {ready:ready.sort((a,b)=>a.at<b.at?-1:1),stale}},
 };
}
