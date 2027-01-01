// #173 lot 2 — Carte du jour dans Gestion (maquette V3 validée). Toute écriture passe par rm_menu_staff_v1 ;
// l'heure, les services ouverts, les droits et les conflits viennent du serveur, jamais de l'appareil.
import * as M from './daily-menu-model.mjs?v=rm173-lot2c3';
import {icon} from './daily-menu-icons.mjs?v=rm173-lot2c3';
const {SERVICES,KINDS,cap,plural,addDays,weekStart,range,longDay,serviceName,byDay}=M;
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const keyOf=x=>x.date+'|'+x.service,TIMEOUT=15000,SHOWN=5,HOUR=36e5;
const names=l=>l.map(serviceName).join(', ');

export function mountDailyMenu(root,{rpc,identity,authorized=()=>true,publicPage=false,source=window,storage}){
 const d=root.ownerDocument;let store0=storage;if(!store0)try{store0=source.sessionStorage}catch{store0=null}
 const store=M.pendingStore(store0,identity.userId,identity.restaurantId);
 const st={page:'home',ready:false,services:new Map(),plans:new Map(),details:new Map(),order:[],next:null,week:null,edit:null,kind:'main',errors:{},problem:null,pending:[],stale:[],unsure:false,denied:'',portalOpen:true};
 let alive=true,busy=false,quiet=false,turn=0,reading=false,rangeSeq=0,seq=0,timer=0,toastTimer=0,whenTimer=0,readAt=0,opener='',lost=null;
 root.classList.add('rmdm');root.innerHTML='<div class="rmdm-body"></div><dialog class="rmdm-dlg" aria-labelledby="rmdm-dt"></dialog><p class="rmdm-sr" role="status"></p>';
 const body=root.querySelector('.rmdm-body'),dlg=root.querySelector('dialog'),live=root.querySelector('[role=status]');
 const $=(s,r=root)=>r.querySelector(s),$$=(s,r=root)=>[...r.querySelectorAll(s)];
 const online=()=>source.navigator?.onLine!==false;
 const vis=(yes,no)=>publicPage&&st.portalOpen?yes:no;

 // ---------- Appels ----------
 const fail=code=>Object.assign(Error(code),{code});
 // Chaque appel dit pour qui et pour quel établissement cet écran a été ouvert. Le serveur compare à l'identité authentifiée.
 async function call(action,payload){
  if(!alive||st.denied||!authorized())throw fail('GONE');
  if(!online())throw fail('OFFLINE');
  let clock;const limit=new Promise((_,no)=>{clock=setTimeout(()=>no(fail('TIMEOUT')),TIMEOUT)});let r;
  try{r=await Promise.race([rpc('rm_menu_staff_v1',{p_action:action,p_payload:payload,p_expected_actor:identity.userId,p_expected_restaurant:identity.restaurantId}),limit])}finally{clearTimeout(clock)}
  if(!alive||st.denied||!authorized())throw fail('GONE');               // réponse arrivée après un changement de droit : ignorée
  if(r?.error){const {code}=M.explain(r.error);if(code==='FORBIDDEN'||code==='CONTEXT')deny(code);throw r.error}
  if(!r?.data)throw fail('EMPTY_REPLY');
  // Réponse qui n'est pas pour cet écran : rien n'en est lu. L'issue d'une écriture reste inconnue, sa trace est donc gardée.
  if(!M.inScope(r.data,identity.userId,identity.restaurantId)){deny('CONTEXT');throw fail('GONE')}
  return r.data.data;
 }
 // Une écriture : sa trace opaque est gardée avant l'envoi, oubliée dès que le serveur a répondu, sinon « à vérifier ».
 // Le contenu ne reste qu'en mémoire de cette page, pour reprendre la saisie en cours ; il n'est jamais renvoyé.
 async function write(action,payload,label){
  if(st.pending.length){toast('Vérifiez d’abord l’envoi non confirmé.');throw fail('GONE')}
  // Même geste refait par la personne après « pas arrivé » : même numéro, donc jamais deux effets si le premier envoi arrive en retard.
  const same=lost?.action===action&&lost.content===JSON.stringify(payload),operation=same?lost.operation:source.crypto.randomUUID(),entry={operation,action,payload,label,at:st.now};
  if(st.edit&&action==='save_draft')st.edit.operation=operation;
  if(!online())throw fail('OFFLINE');
  if(!store.add(entry))entry.unsaved=true;                              // stockage refusé : gardé en mémoire seulement
  try{const r=await call(action,{operation,...payload});store.remove(operation);return r}
  catch(error){
   if(error?.code==='GONE')throw error;                                 // issue inconnue : la trace reste
   if(M.explain(error).sure){store.remove(operation);throw error}
   st.pending.push(entry);closeDialog();render('.rmdm-notice');throw fail('GONE');
  }
 }
 // Une seule action à la fois. Une relecture de fond (soft) cède toujours la place à la personne.
 async function run(job,soft=false){
  if(busy&&!quiet||!alive)return;if(busy)seq++;const me=++turn;busy=true;quiet=soft;mark();
  try{await job()}catch(error){if(alive&&me===turn&&error?.code!=='GONE'){const x=M.explain(error);if(['STALE','NOT_FOUND','ENDED'].includes(x.code)&&st.page==='home'){closeDialog();await load().catch(()=>{});if(alive)render()}problem(x.text)}}
  finally{if(me===turn){busy=quiet=false;if(alive)mark()}}
 }
 const mark=()=>busy&&!quiet||reading?root.setAttribute('aria-busy','true'):root.removeAttribute('aria-busy');
 // Droit ou contexte perdu : plus rien à l'écran ni en mémoire. Les traces opaques restent : elles prouvent un envoi incertain.
 function deny(code){st.denied=code;seq++;rangeSeq++;clearTimeout(whenTimer);reading=false;lost=null;st.unsure=false;st.pending=[];st.stale=[];st.services.clear();st.plans.clear();st.details.clear();st.order=[];st.edit=null;st.page='denied';clearTimeout(timer);closeDialog();$('.rmdm-toast')?.remove();live.textContent='';opener='';render()}
 // Un refus se lit là où l'on travaille : dans la saisie, sinon en message court.
 function problem(text,actions=''){if(!alive||st.page==='denied')return;if(st.page==='edit'){st.problem={text,actions};render('.rmdm-problem')}else if(!st.ready){st.problem={text,actions:button('reload','Réessayer','sec')};render()}else toast(text)}

 // ---------- Lecture ----------
 function absorb(s){st.now=s.serverTime;st.today=s.today;st.portalOpen=s.portalOpen;for(const x of s.services)st.services.set(keyOf(x),x);for(const p of s.plans){const {services:_,...plan}=p;st.plans.set(p.id,plan)}return s}
 const known=day=>st.services.has(day+'|lunch');
 const state=async(from,to)=>absorb(await call('state',{from,to}));
 async function load(){
  const my=++seq,guess=st.today??M.parisDay(new Date());
  let [s,p]=await Promise.all([call('state',{from:addDays(guess,-1),to:addDays(guess,13)}),call('plans',{after:null})]);
  if(s.today!==guess)s=await call('state',{from:addDays(s.today,-1),to:addDays(s.today,13)});
  // Tout est lu à part puis posé d'un bloc : une relecture abandonnée ne laisse jamais un écran à moitié à jour.
  const got=[s],add=async(from,to)=>{got.push(await call('state',{from,to}))},has=day=>got.some(r=>r.services.some(x=>x.date===day));
  const last=addDays(s.today,91),far=p.plans.filter(x=>x.status==='published').map(x=>x.publishedTo).sort().at(-1),week=st.week??weekStart(s.today);
  if(far&&far>s.today&&!has(far<last?far:last))await add(addDays(s.today,-1),far<last?far:last);
  if(!has(week)||!has(addDays(week,6)))await add(week,addDays(week,6));
  if(my!==seq)throw fail('GONE');
  st.week??=week;st.services.clear();st.plans.clear();for(const x of p.plans)st.plans.set(x.id,x);st.order=p.plans.map(x=>x.id);st.next=p.next;got.forEach(absorb);
  await Promise.all(homePlans().filter(x=>x.status==='published'&&!over(x)).map(async x=>{const v=await call('plan',{id:x.id});if(my===seq)st.details.set(x.id,v)}));
  if(my!==seq)throw fail('GONE');
  const waiting=store.list(st.now);st.stale=waiting.stale;for(const e of waiting.ready)if(!st.pending.some(x=>x.operation===e.operation))st.pending.push({...e,label:M.ACTIONS[e.action]});
  st.pending=st.pending.filter(e=>e.unsaved||waiting.ready.some(x=>x.operation===e.operation));   // réglé ou effacé entre-temps
  st.ready=true;st.problem=null;readAt=Date.now();schedule();
 }
 const readWeek=async()=>{if(!known(st.week)||!known(addDays(st.week,6)))await state(st.week,addDays(st.week,6))};
 // Page laissée ouverte : relue à la fin du service en cours, sinon une fois par heure.
 function schedule(){clearTimeout(timer);const end=M.liveServices([...st.services.values()],st.today,st.now)[0]?.until;timer=setTimeout(()=>refresh(),Math.min(HOUR,end?Math.max(1000,Date.parse(end)-Date.parse(st.now)+1000):HOUR))}
 // Reportée d'une minute si une saisie, une fenêtre ou une panne l'empêche ; load() reprogramme la suivante.
 function refresh(){
  clearTimeout(timer);if(!alive||st.page==='denied')return;timer=setTimeout(refresh,60000);
  if(st.page==='home'&&!busy&&!dlg.open&&online())run(async()=>{await load();render()},true);
 }
 // Relecture minimale : ne change rien à l'écran, sauf si le droit ou l'établissement a changé (alors deny).
 const recheck=()=>{if(alive&&st.ready&&!st.denied&&online())call('state',{from:st.today,to:st.today}).catch(()=>{})};
 const visible=()=>{if(d.visibilityState==='visible'&&Date.now()-readAt>60000){if(st.page==='home'&&!dlg.open)refresh();else recheck()}},back=()=>{if(st.problem&&!st.ready||st.page==='home')refresh()};
 d.addEventListener('visibilitychange',visible);source.addEventListener('online',back);

 // ---------- Morceaux d'écran ----------
 const attrs=o=>Object.entries(o).map(([k,v])=>` data-${k}="${esc(v)}"`).join('');
 const button=(act,text,look='sec',ico='',data={},label='')=>`<button type="button" class="rmdm-btn ${look}" data-act="${act}"${attrs(data)}${label?` aria-label="${esc(label)}"`:''}>${ico&&icon(ico)}${esc(text)}</button>`;
 const box=(tone,text,actions='',cls='')=>`<div class="rmdm-state ${tone} ${cls}" ${cls.includes('rmdm-problem')?'role="alert"':''} tabindex="-1">${icon(tone==='bad'||tone==='warn'?'triangle-alert':'info')}<p>${esc(text)}</p>${actions?`<div class="rmdm-acts">${actions}</div>`:''}</div>`;
 const problemHTML=()=>st.problem?box('bad',st.problem.text,st.problem.actions,'rmdm-problem'):'';
 const noticeHTML=()=>(st.pending[0]?box('warn',`« ${st.pending[0].label} » n’a pas été confirmé : la connexion s’est coupée avant la réponse. Vérifier demande au serveur s’il est arrivé. Rien n’est renvoyé.`,button('verify','Vérifier maintenant','main'),'rmdm-notice'):'')
  // Reste affiché jusqu'à ce que la personne ait relu ses suggestions.
  +(st.unsure?box('warn','Au moment de la vérification, cet envoi n’était pas arrivé. L’envoi peut encore arriver. Actualisez et vérifiez vos suggestions avant de recréer.',st.page==='edit'?'':button('recheck','Actualiser','main'),'rmdm-notice'):'')
  +(st.stale.length?box('warn','Un envoi non confirmé ne peut plus être vérifié : il est trop ancien ou illisible. Il ne sera pas renvoyé. Ce qui est affiché vient du serveur.',button('seen','Compris'),'rmdm-notice'):'');
 const privateHTML=()=>publicPage&&st.portalOpen?'':`<p class="rmdm-tiny rmdm-private">${icon('info')}<span>${publicPage?'Votre page de réservation est fermée : elle n’affiche aucun menu.':'La page client n’affiche pas encore le menu. Ce que vous préparez ici reste dans Gestion.'}</span></p>`;
 const crumb=here=>`<nav class="rmdm-crumb" aria-label="Emplacement"><span>Gestion</span>${icon('chevron-right')}${here?'<b>Carte du jour</b>':'<button type="button" data-act="cancel">Carte du jour</button>'}</nav>`;
 const head=(title,text='')=>`<div class="rmdm-head"><h2 class="rmdm-title" tabindex="-1">${esc(title)}</h2>${text?`<p>${esc(text)}</p>`:''}</div>`;

 // ---------- Accueil ----------
 function row(x,i){
  const gone=i.state==='gone',out=i.state!=='available',b=(to,text)=>`<button type="button" class="rmdm-btn sec sm" data-act="dish" data-cell-key="${keyOf(x)}" data-dish-id="${i.id}" data-to="${to}" aria-label="${text} : ${esc(i.name)}, ${esc(serviceName(x))}">${text}</button>`;
  return `<li class="rmdm-row${out?' out':''}" data-dish="${i.id}"><span class="rmdm-dn">${esc(i.name)}<small>${gone?'Retiré de ce service':out?vis('Vos clients lisent « épuisé »','Marqué épuisé'):M.formatPrice(i.priceCents)||KINDS[i.kind]}</small></span><span class="rmdm-rb">${out?(gone?'':b('gone','Le retirer'))+b('available','Remettre'):b('out','Marquer épuisé')}</span></li>`;
 }
 const rows=x=>`<ul class="rmdm-rows">${x.items.map(i=>row(x,i)).join('')}</ul>`;
 function nowHTML(){
  const l=M.liveServices([...st.services.values()],st.today,st.now),x=l[0];
  if(!x){const open=[...st.services.values()].filter(s=>s.open&&!M.isEnded(s,st.today,st.now)).sort((a,b)=>a.until<b.until?-1:1)[0],shut=!['lunch','dinner'].some(s=>st.services.get(st.today+'|'+s)?.open);
   return `<section class="rmdm-sect rmdm-now"><h3>${icon('clock-3')}${shut?'Fermé aujourd’hui':'Services du jour terminés'}</h3><p class="rmdm-none">Aucun menu affiché.${open?` Prochain service : ${esc(serviceName(open))}.`:''}</p></section>`}
  const s=SERVICES[x.service],key={'cell-key':keyOf(x)},title=`<h3>${icon(s.icon)}${s.now}, ${esc(longDay(x.date))}</h3><p class="rmdm-lead">Jusqu’à ${M.hour(x.until)}, fin estimée du service. `,back=button('back','Revenir au menu général','sec','rotate-ccw',key);
  if(x.source==='hidden')return `<section class="rmdm-sect rmdm-now">${title}Suggestion masquée pour ce service seulement.</p><div class="rmdm-acts">${back}</div></section>`;
  if(!x.items?.length)return `<section class="rmdm-sect rmdm-now">${title}Rien à proposer, rien à faire : la page de réservation reste normale.</p></section>`;
  const alt=x.source==='menu',seen=M.isVisible(x);
  return `<section class="rmdm-sect rmdm-now">${title}${seen?(alt?'Menu différent. ':'')+vis('Visible par vos clients.','Prêt pour ce service.'):vis('Tout est épuisé : vos clients ne voient plus de menu.','Tout est épuisé.')}</p>${rows(x)}<p class="rmdm-tiny">« Épuisé » vaut pour ce service seulement. Le plat revient au suivant.</p>
  <div class="rmdm-acts">${button('alt',alt?'Modifier ce menu':'Autre menu '+s.low,'sec','pencil',key)}${alt?back:button('hide','Masquer '+s.low,'sec','eye-off',key)}</div></section>`;
 }
 const mine=p=>[...st.services.values()].filter(x=>x.planId===p.id&&x.open&&!M.isEnded(x,st.today,st.now));
 function over(p){return p.status==='published'&&p.publishedTo<=st.today&&known(p.publishedTo)?!mine(p).length:null}
 const status=p=>{const s=M.planStatus(p,st.today,over(p),st.details.get(p.id));return publicPage||s.key!=='live'?s:{...s,label:'Publiée'}};
 const ORDER={live:0,changed:0,planned:1,draft:2,gone:3,ended:4};
 const homePlans=()=>[...st.plans.values()].sort((a,b)=>ORDER[status(a).key]-ORDER[status(b).key]||(a.createdAt<b.createdAt?1:-1)).slice(0,SHOWN);
 function planHTML(p){
  const s=status(p),on=p.status==='published',a=on?p.publishedFrom:p.startsOn,z=on?p.publishedTo:p.endsOn,l=mine(p),ex=l.filter(x=>x.source!=='plan').length,b=(act,text,ico='')=>button(act,text,'sec',ico,{plan:p.id},`${text} : ${p.firstDishes[0]??'suggestion sans plat'}, ${range(a,z)}`);
  const line=s.key==='ended'?'Période terminée.':!on?'Non visible par vos clients.':known(z)?`Encore ${plural(l.length-ex,'service')}${ex?`, ${plural(ex,'exception')}`:''}. Fin automatique après le dernier service.`:'Fin automatique après le dernier service.';
  return `<li class="rmdm-plan" data-plan-card="${p.id}"><span class="rmdm-tag ${s.tone}">${icon(s.icon)}${s.label}</span><h4>${esc(cap(range(a,z)))}</h4><p>${esc(p.firstDishes.join(', ')||'Aucun plat')}${p.dishes>p.firstDishes.length?` et ${plural(p.dishes-p.firstDishes.length,'autre')}`:''}</p><p class="rmdm-tiny">${line}</p>
  <div class="rmdm-acts">${s.key==='ended'?b('reuse','Réutiliser','copy'):b('edit',s.key==='gone'?'Reprendre':'Modifier','pencil')}${s.key==='changed'&&st.details.has(p.id)?b('drop','Abandonner les modifications'):''}${on&&s.key!=='ended'?b('retire','Retirer','eye-off'):''}${s.key==='gone'?b('reuse','Réutiliser','copy'):''}</div></li>`;
 }
 function cellHTML(x){
  const c=M.cell(x,st.today,st.now),n=SERVICES[x.service].name,inside=`${icon(c.icon)}<span><small>${n}</small>${c.text}</span>`;
  return ['past','closed'].includes(c.kind)?`<span class="rmdm-cell ${c.kind}">${inside}</span>`:`<button type="button" class="rmdm-cell ${c.kind}" data-act="slot" data-cell="${keyOf(x)}" aria-label="${esc(cap(longDay(x.date)))}, ${n.toLowerCase()} : ${c.text}">${inside}</button>`;
 }
 function weekHTML(){
  const days=Array.from({length:7},(_,i)=>addDays(st.week,i));
  return `<section class="rmdm-sect rmdm-cal" aria-labelledby="rmdm-calt"><div class="rmdm-calh"><h3 id="rmdm-calt">${icon('calendar-days')}Semaine du ${esc(M.dayMonth(st.week))}</h3><span><button type="button" class="rmdm-ico flip" data-act="week" data-n="-7" aria-label="Semaine précédente">${icon('chevron-right')}</button><button type="button" class="rmdm-ico" data-act="week" data-n="7" aria-label="Semaine suivante">${icon('chevron-right')}</button></span></div><p class="rmdm-tiny">Touchez un service pour changer seulement celui-là.</p>
  <ol class="rmdm-week">${days.map(day=>`<li class="rmdm-day${day===st.today?' tod':''}"><span class="rmdm-wd"><b>${esc(M.dayCell(day))}</b>${day===st.today?'<small>Aujourd’hui</small>':''}</span><div class="rmdm-cells">${['lunch','dinner'].map(s=>st.services.get(day+'|'+s)).filter(Boolean).map(cellHTML).join('')}</div></li>`).join('')}</ol></section>`;
 }
 function homeHTML(){
  const l=homePlans();
  return crumb(true)+head('Carte du jour','Saisissez une suggestion une seule fois. Elle s’affiche seule à chaque service ouvert, jusqu’à la date choisie.')+noticeHTML()+privateHTML()+`<div class="rmdm-grid"><div>${nowHTML()}</div><section class="rmdm-sect rmdm-plans-box" aria-labelledby="rmdm-pt"><h3 id="rmdm-pt">${icon('utensils')}Mes suggestions</h3>${l.length?`<ul class="rmdm-plans">${l.map(planHTML).join('')}</ul>`:'<p class="rmdm-none">Aucune suggestion. Ce n’est pas obligatoire : sans suggestion, la page de réservation reste normale.</p>'}${st.plans.size>l.length||st.next?button('history','Toutes les suggestions','sec full'):''}${button('new','Nouvelle suggestion','main full','plus')}</section>${weekHTML()}</div><p class="rmdm-tiny rmdm-foot">Horaires de l’établissement, heure de Paris.</p>`;
 }
 const historyHTML=()=>crumb(false)+head('Toutes les suggestions','De la plus récente à la plus ancienne.')+noticeHTML()+`<section class="rmdm-sect"><ul class="rmdm-plans">${st.order.map(id=>planHTML(st.plans.get(id))).join('')}</ul>${st.next?button('more','Afficher la suite','sec full'):'<p class="rmdm-none">Fin de la liste.</p>'}</section>`;

 // ---------- Saisie ----------
 function algHTML(x){const a=M.allergens(x);return `<button type="button" class="rmdm-alg${a?'':' no'}" data-act="alg">${icon(a?'wheat':'triangle-alert')}<span>${a?(a.length?'Contient : '+esc(M.allergenNames(a)):'Aucun allergène déclaré'):M.mustReconfirm(x)?'Allergènes à reconfirmer':'Renseigner les allergènes'}</span></button>`}
 function dishHTML(x){
  const e=st.errors[x.key],n=esc(x.name||'ce plat'),bad=k=>e?.[k]?` aria-invalid="true" aria-describedby="rmdm-e-${x.key}"`:'';
  return `<div class="rmdm-dish" data-key="${x.key}" role="group" aria-label="${n}"><label class="rmdm-fld name"><span>${KINDS[x.kind]}</span><input data-f="name" maxlength="90" autocomplete="off" value="${esc(x.name)}"${bad('name')}></label><label class="rmdm-fld price"><span>Prix, facultatif</span><span class="rmdm-euro"><input data-f="price" inputmode="decimal" maxlength="7" autocomplete="off" value="${esc(x.price)}"${bad('price')}><i aria-hidden="true">€</i></span></label>
  ${e?`<p class="rmdm-err" id="rmdm-e-${x.key}">${e.name||e.price}</p>`:''}<div class="rmdm-tools">${x.kind==='formula'?'<span class="rmdm-alg"></span>':algHTML(x)+`<button type="button" class="rmdm-ico" data-act="desc" aria-expanded="${!!(x.desc||x.more)}" aria-label="Précision pour ${n}">${icon('notebook-pen')}</button>`}<button type="button" class="rmdm-ico" data-act="remove" aria-label="Supprimer ${n}">${icon('trash-2')}</button></div>
  ${x.desc||x.more?`<label class="rmdm-fld wide"><span>Précision facultative</span><input data-f="desc" maxlength="140" autocomplete="off" value="${esc(x.desc)}"></label>`:''}</div>`;
 }
 const period=e=>e.one?[st.today,st.today]:[e.from,e.to];
 // Aide pendant la saisie, d'après la dernière lecture. L'aperçu du serveur fait foi avant toute publication.
 function impact(){
  const e=st.edit,[a,b]=period(e),err=M.periodError(a,b,st.today);if(err)return {err};
  const all=(e.range??[]).filter(x=>!M.isEnded(x,st.today,st.now)),inside=all.filter(x=>x.date>=a&&x.date<=b),keys=inside.filter(x=>x.open),own=x=>x.planId===e.id&&e.id,ex=x=>x.source==='menu'||x.source==='hidden';
  const busy=keys.filter(x=>!ex(x)&&x.planId&&!own(x)),out=all.filter(x=>own(x)&&(x.date<a||x.date>b));
  return {a,b,keys,shut:inside.filter(x=>!x.open),exc:keys.filter(ex),busy,free:keys.filter(x=>!ex(x)&&!busy.includes(x)),lost:out.filter(x=>!ex(x)),lostExc:out.filter(ex),loaded:!!e.range&&e.rangeFor===a+b};
 }
 function miniHTML(i,on){
  const cells=[];let k=weekStart(i.a);const last=addDays(weekStart(i.b),6);while(k<=last&&cells.length<42){cells.push(k);k=addDays(k,1)}
  const mark=x=>!x.open?'x':on.includes(x)?'c':i.keys.includes(x)?'e':'p';
  return `<div class="rmdm-mini" role="img" aria-label="Aperçu : ${esc(range(i.a,i.b))}. Le détail est écrit juste après.">${['L','M','M','J','V','S','D'].map(x=>`<i>${x}</i>`).join('')}${cells.map(day=>{const inn=day>=i.a&&day<=i.b,l=st.edit.range.filter(x=>x.date===day);return `<span class="${inn?'in':''}"><b>${Number(day.slice(8))}</b><em>${inn?l.map(x=>`<u class="${mark(x)}"></u>`).join(''):''}</em></span>`}).join('')}</div><p class="rmdm-mleg"><span><u class="c"></u>Affichée</span><span><u class="e"></u>Exception ou déjà prévu</span><span><u class="x"></u>Fermé</span></p>`;
 }
 function whenHTML(){
  const i=impact(),e=st.edit;if(i.err)return `<p class="rmdm-err">${i.err}</p>`;if(!i.loaded)return '<p class="rmdm-none">Lecture des services…</p>';
  if(!i.keys.length)return box('warn',`Aucun service ouvert : ${range(i.a,i.b)}, tout est fermé ou terminé. Vous pouvez garder un brouillon ou choisir d’autres dates.`);
  const on=e.over?[...i.free,...i.busy]:i.free,li=(ico,text,w='')=>`<li class="${w}">${icon(ico)}<span>${text}</span></li>`;
  return miniHTML(i,on)+`<ul class="rmdm-sum">${li('circle-check',`<b>${esc(cap(range(i.a,i.b)))}.</b> ${on.length?`S’affiche seule à ${plural(on.length,'service ouvert','services ouverts')}, puis disparaît.`:'Aucun service libre : tout est déjà prévu.'}`)}${i.shut.length?li('lock-keyhole',`Fermé, ignoré : ${esc(byDay(i.shut).join(' ; '))}.`):''}${i.exc.length?li('pencil',`Exception conservée : ${esc(names(i.exc))}.`):''}${i.lost.length?li('triangle-alert',`Ne s’affichera plus : ${esc(byDay(i.lost).join(' ; '))}.`,'w'):''}${i.lostExc.length?li('pencil',`Suggestion retirée, exception conservée : ${esc(names(i.lostExc))}.`):''}</ul>
  ${i.busy.length?`<fieldset class="rmdm-over"><legend>${plural(i.busy.length,'service a','services ont')} déjà une suggestion</legend><p class="rmdm-tiny">${esc(byDay(i.busy).join(' ; '))}</p><label><input type="radio" name="rmdm-over" value="keep"${e.over?'':' checked'}><span><b>Garder ce qui est prévu</b>La nouvelle remplit seulement les autres services.</span></label><label><input type="radio" name="rmdm-over" value="replace"${e.over?' checked':''}><span><b>Remplacer sur ${i.busy.length>1?`ces ${i.busy.length} services`:'ce service'}</b>L’autre suggestion reste sur ses autres dates.</span></label></fieldset>`:''}`;
 }
 const missHTML=()=>{const l=st.edit.items.filter(x=>x.kind!=='formula'&&x.name.trim()&&!M.allergens(x)),n=l.length;return n?`<p class="rmdm-missing">${icon('triangle-alert')}<span>${n>1?n+' plats sans':'Un plat sans'} allergènes renseignés. ${vis('Vos clients liront','Le client lira')} « non renseignés : demandez à l’équipe ».</span></p>`:''};
 const dayOpen=date=>['lunch','dinner'].map(s=>st.services.get(date+'|'+s)).filter(x=>x?.open&&!M.isEnded(x,st.today,st.now));
 const scopeHTML=(x,all)=>dayOpen(x.date).length>1?`<div class="rmdm-seg" role="group" aria-label="Appliquer à"><button type="button" data-scope="one" aria-pressed="${!all}">${esc(cap(serviceName(x)))} seulement</button><button type="button" data-scope="all" aria-pressed="${!!all}">Tout ${esc(longDay(x.date))}</button></div>`:'';
 const EX={starter:'Ex. Velouté de potimarron 8,50',main:'Ex. Lieu noir au beurre blanc 18,50',dessert:'Ex. Tarte aux pommes 8',formula:'Ex. Entrée et plat 23'};
 function editHTML(){
  const e=st.edit,alt=e.mode==='alt',items=['formula','starter','main','dessert'].flatMap(k=>e.items.filter(x=>x.kind===k)),scope=alt&&(e.all?longDay(e.x.date):serviceName(e.x));
  return crumb(false)+head(alt?'Menu différent, '+scope:e.id?'Modifier la suggestion':'Nouvelle suggestion',alt?'Les autres jours et services gardent le menu général.':'')+noticeHTML()+problemHTML()+`<div class="rmdm-egrid"><section class="rmdm-sect" aria-labelledby="rmdm-t1"><h3 id="rmdm-t1">${icon('utensils')}Que proposez-vous ?</h3>
  <form class="rmdm-quick"><div class="rmdm-seg four" role="group" aria-label="Type">${Object.entries(KINDS).map(([k,t])=>`<button type="button" data-kind="${k}" aria-pressed="${st.kind===k}">${t}</button>`).join('')}</div><label><span>Nom et prix, sur une ligne</span><input name="q" maxlength="110" autocomplete="off" enterkeyhint="done" placeholder="${EX[st.kind]}"></label><button class="rmdm-btn sec">${icon('plus')}Ajouter</button></form>${items.map(dishHTML).join('')||'<p class="rmdm-none">Un seul plat suffit.</p>'}${st.errors.none?`<p class="rmdm-err" role="alert">${st.errors.none}</p>`:''}</section>
  <section class="rmdm-sect" aria-labelledby="rmdm-t2"><h3 id="rmdm-t2">${icon('calendar-days')}Quand ?</h3>${alt?`${scopeHTML(e.x,e.all)}<p class="rmdm-none">S’affiche ${e.all?'à tous les services de '+esc(scope):esc(scope)+' uniquement'}, à la place de la suggestion.</p>`:`<div class="rmdm-seg" role="group" aria-label="Durée"><button type="button" data-one="yes" aria-pressed="${e.one}"${e.started?' disabled':''}>Aujourd’hui</button><button type="button" data-one="no" aria-pressed="${!e.one}">Du… au…</button></div>
  <div${e.one?' hidden':''}><div class="rmdm-dates"><div><label class="rmdm-fld"><span>Du${e.started?' (déjà commencée)':''}</span><input type="date" id="rmdm-from" aria-describedby="rmdm-from-fr" value="${e.from}"${e.started?' disabled':` min="${st.today}"`}></label><p class="rmdm-tiny rmdm-fr" id="rmdm-from-fr">${M.fullDay(e.from)}</p></div><div><label class="rmdm-fld"><span>Au, inclus</span><input type="date" id="rmdm-to" aria-describedby="rmdm-to-fr" min="${st.today}" value="${e.to}"></label><p class="rmdm-tiny rmdm-fr" id="rmdm-to-fr">${M.fullDay(e.to)}</p></div></div><div class="rmdm-short">${[['sun','Jusqu’à dimanche'],['6','7 jours'],['13','14 jours']].map(([v,t])=>`<button type="button" class="rmdm-btn sec sm" data-len="${v}">${t}</button>`).join('')}</div></div><p class="rmdm-tiny">Tous les services ouverts sont inclus d’office.</p><div class="rmdm-when" aria-live="polite">${whenHTML()}</div>`}<div class="rmdm-miss">${missHTML()}</div></section></div>
  <div class="rmdm-bar"><div>${button('cancel','Annuler')}<button type="button" class="rmdm-btn sec prev" data-act="look" aria-label="Aperçu client">${icon('eye')}<span>Aperçu</span></button>${alt?'':button('save','Brouillon','sec','',{},'Enregistrer en brouillon')}${button('publish','Publier','main','send')}</div></div>`;
 }
 function soft(){const w=$('.rmdm-when'),m=$('.rmdm-miss');if(w)w.innerHTML=whenHTML();if(m)m.innerHTML=missHTML()}
 function readRange(){
  clearTimeout(whenTimer);const my=++rangeSeq;reading=false;mark();const e=st.edit;if(!e||e.mode==='alt')return;
  // Le champ natif suit la langue du navigateur : la date reste écrite en français dessous.
  for(const k of ['from','to']){const t=$(`#rmdm-${k}-fr`);if(t)t.textContent=M.fullDay(e[k])}const [a,b]=period(e);soft();if(M.periodError(a,b,st.today))return;
  reading=true;mark();
  whenTimer=setTimeout(async()=>{
   try{let from=a,to=b;if(e.pub){const lo=e.pub[0]<st.today?st.today:e.pub[0],hi=e.pub[1];const f=lo<a?lo:a,t=hi>b?hi:b;if(hi>=st.today&&M.daysBetween(f,t)<=M.MAX_DAYS){from=f;to=t}}
    const s=await state(from,to);if(st.edit===e&&period(e).join('')===a+b){e.range=s.services;e.rangeFor=a+b;soft()}}
   catch(error){if(alive&&error?.code!=='GONE'&&st.edit===e){const w=$('.rmdm-when');if(w)w.innerHTML=`<p class="rmdm-err">${esc(M.explain(error).text)} Les services de ces dates n’ont pas pu être lus.</p>`}}
   finally{if(alive&&my===rangeSeq){reading=false;mark()}}
  },200);
 }

 // ---------- Rendu ----------
 function selector(el){
  if(!el||!root.contains(el))return '';const s=el.dataset,wrap=el.closest('.rmdm-dish');
  const own=el.id?'#'+el.id:Object.keys(s).length?Object.keys(s).map(k=>`[data-${k.replace(/[A-Z]/g,c=>'-'+c.toLowerCase())}="${s[k].replace(/["\\]/g,'\\$&')}"]`).join(''):el.name?`[name="${el.name}"]`:'';
  return own&&(wrap?`.rmdm-dish[data-key="${wrap.dataset.key}"] ${own}`:own);
 }
 function render(focus,top=false){
  if(!alive)return;const kept=focus??selector(d.activeElement),typed=$('.rmdm-quick input')?.value;
  body.innerHTML=st.page==='denied'?crumb(true)+head('Carte du jour')+box('bad',M.explain({code:'42501',message:st.denied}).text,'','rmdm-problem'):!st.ready?crumb(true)+head('Carte du jour')+(problemHTML()||'<p class="rmdm-none">Lecture de la carte…</p>'):st.page==='edit'?editHTML():st.page==='history'?historyHTML():homeHTML();
  if(typed&&st.edit&&$('.rmdm-quick input'))$('.rmdm-quick input').value=typed;
  if(dlg.open)return;
  if(kept){const t=$(kept,body)??(focus?$('.rmdm-title',body):null);t?.focus({preventScroll:!focus});if(focus&&/notice|problem/.test(focus))t?.scrollIntoView({block:'center',behavior:'instant'})}
  if(top)root.scrollIntoView({block:'start',behavior:'instant'});
 }
 function say(text){live.textContent='';setTimeout(()=>{if(alive)live.textContent=text},30)}
 function toast(text,undo){
  clearTimeout(toastTimer);$('.rmdm-toast')?.remove();const e=d.createElement('div');e.className='rmdm-toast';e.innerHTML=`<span>${esc(text)}</span>${undo?'<button type="button">Annuler</button>':''}`;(dlg.open?dlg:root).append(e);
  if(undo)$('button',e).onclick=()=>{e.remove();undo()};say(text);toastTimer=setTimeout(()=>e.remove(),undo?9000:6000);
 }
 function dialog(html,wire,focus='#rmdm-dt'){
  if(!dlg.open)opener=selector(d.activeElement);dlg.innerHTML=html;if(!dlg.open)dlg.showModal();$('#rmdm-dt',dlg).tabIndex=-1;$(focus,dlg)?.focus();dlg.scrollTop=focus==='#rmdm-dt'?0:dlg.scrollTop;wire?.();
 }
 function closeDialog(){if(dlg.open)dlg.close()}
 dlg.addEventListener('cancel',e=>{if(busy&&!quiet)e.preventDefault()});
 dlg.addEventListener('close',()=>{dlg.innerHTML='';if(!alive)return;const a=d.activeElement;if(!a||a===d.body||dlg.contains(a))((opener&&$(opener,body))||$('.rmdm-title',body))?.focus({preventScroll:true})});
 const foot=(yes,act,tone='main',no='Revenir',name='')=>`<div class="rmdm-acts end"><button type="button" class="rmdm-btn sec" data-x>${no}</button>${yes?`<button type="button" class="rmdm-btn ${tone}" data-do="${act}"${name?` aria-label="${esc(name)}"`:''}>${yes}</button>`:''}</div>`;
 const VALID='Aperçu valable jusqu’à 10 minutes ; peut expirer avant si un service se termine.';
 const list=l=>`<ul class="rmdm-aff">${byDay(l).map(x=>`<li>${esc(x)}</li>`).join('')}</ul>`;
 const on=(name,job)=>$$(`[data-do="${name}"]`,dlg).forEach(b=>b.onclick=()=>job(b));

 // ---------- Exceptions et plats ----------
 const targets=(x,all)=>(all?dayOpen(x.date):[x]).map(s=>({service:s.service,contentRev:st.services.get(keyOf(s))?.contentRev??0}));
 const label=(x,all)=>all?'tout '+longDay(x.date):serviceName(x);
 const lostOut=x=>x.items?.some(i=>i.state!=='available')?' Les plats épuisés de ce service sont remis à zéro.':'';
 // L'écriture est faite. Si la relecture échoue, le dire tel quel : jamais « rien n'a été écrit », jamais l'ancien écran.
 async function reread(){try{await load();return true}catch(error){if(error?.code==='GONE')throw error;closeDialog();leave();st.ready=false;st.problem={text:'C’est enregistré, mais l’écran n’a pas pu être relu.',actions:button('reload','Réessayer','main')};render('.rmdm-problem');return false}}
 async function done(text,focus,undo){if(!await reread())return;render(focus);toast(text,undo)}
 function confirmBox(title,text,yes,what,job){dialog(`<h2 id="rmdm-dt">${esc(title)}</h2><p>${esc(text)}</p>${foot(yes,'yes','main','Revenir',`${yes} : ${what}`)}`,()=>on('yes',()=>run(async()=>{await job();closeDialog()})))}
 function hide(x,all){
  const l=all?dayOpen(x.date):[x],job=async()=>{await write('set_override',{date:x.date,targets:targets(x,all),mode:'hidden',items:null},'Masquer '+label(x,all));closeDialog();await done(`Masqué : ${label(x,all)}. Les autres services ne changent pas.`,`[data-cell="${keyOf(x)}"]`)};
  l.some(s=>s.source==='menu')?confirmBox(`Masquer ${label(x,all)} ?`,'Le menu différent déjà saisi sera effacé. Vous pourrez ensuite revenir au menu général. Aucune autre date ne change.','Masquer',label(x,all),job):run(job);
 }
 function back_(x){
  const g=x.planId,job=async()=>{await write('clear_override',{date:x.date,targets:targets(x)},'Retour au menu général, '+serviceName(x));closeDialog();await done(`${cap(serviceName(x))} : ${g?'retour au menu général':'plus rien de prévu'}.`,`[data-cell="${keyOf(x)}"]`)};
  x.source==='menu'?confirmBox(g?'Revenir au menu général ?':'Ne plus rien proposer ?',`${cap(serviceName(x))} : le menu différent de ce service sera effacé. Aucune autre date ne change.`,g?'Revenir au menu général':'Ne rien proposer',serviceName(x),job):run(job);
 }
 function startAlt(x,all){return run(async()=>{
  let items=x.source==='menu'?x.items:null;if(!items&&x.planId)items=(await call('plan',{id:x.planId})).published;
  st.edit={mode:'alt',x,all:!!all,items:(items??[]).map(M.fromServer),revs:Object.fromEntries(dayOpen(x.date).map(s=>[s.service,s.contentRev]))};st.errors={};st.problem=null;st.page='edit';closeDialog();render('.rmdm-title',true)})}
 function slotDialog(x,all,focus){
  const alt=x.source==='menu',plan=x.planId,act=(name,ico,t,p)=>`<button type="button" class="rmdm-act" data-do="${name}" aria-label="${esc(`${t}, ${name==='back'?serviceName(x):label(x,all)}. ${p}`)}">${icon(ico)}<span><b>${t}</b>${p}</span>${icon('chevron-right')}</button>`;
  dialog(`<h2 id="rmdm-dt">${esc(cap(longDay(x.date)))}, ${SERVICES[x.service].name.toLowerCase()}</h2><p>Jusqu’à ${M.hour(x.until)}, fin estimée. ${x.source==='hidden'?'Suggestion masquée.':alt?(plan?'Menu différent, prioritaire sur la suggestion.':'Menu prévu pour ce service seulement.'):x.source?'Suggestion de la période.':'Rien de prévu.'}</p>
  ${x.items?.length?rows(x):''}${x.source==='menu'||x.source==='hidden'?`<div class="rmdm-actl">${act('back','rotate-ccw',plan?'Revenir au menu général':'Ne rien proposer',plan?'Affichera la suggestion de la période.':'La page client reste normale.')}</div>`:''}${x.source?scopeHTML(x,all):''}
  <div class="rmdm-actl">${act('alt','pencil',alt?'Modifier ce menu':x.source?'Proposer un autre menu':'Proposer un menu',all?'Pour toute la journée.':'Pour ce service seulement.')}${x.items?.length?act('hide','eye-off','Masquer',all?'Aucun menu de la journée.':'Aucun menu à ce service.'):''}</div><p class="rmdm-tiny">Les autres jours et services ne changent pas.${lostOut(x)}</p>${foot('','','', 'Fermer')}`,()=>{
   $$('[data-scope]',dlg).forEach(b=>b.onclick=()=>slotDialog(x,b.dataset.scope==='all',`[data-scope="${b.dataset.scope}"]`));on('alt',()=>startAlt(x,all));on('hide',()=>hide(x,all));on('back',()=>back_(x));
  },focus);
 }
 function setDish(x,id,to){
  const item=x.items.find(i=>i.id===id),inDialog=dlg.open,sending=(target,rev,dishRev)=>write('set_dish',{date:x.date,service:x.service,dishId:id,state:target,expected:{contentRev:rev,dishRev}},`${item.name}, ${serviceName(x)}`);
  return run(async()=>{
   const r=await sending(to,x.contentRev,item.dishRev);if(!await reread())return;render();if(inDialog&&dlg.open)slotDialog(st.services.get(keyOf(x)),false,`[data-dish="${id}"] button`);else $(`.rmdm-now [data-dish="${id}"] button`)?.focus({preventScroll:true});
   toast(`${item.name} : ${to==='out'?'épuisé':to==='gone'?'retiré':'de nouveau proposé'}, ${serviceName(x)}.`,()=>run(async()=>{await sending(item.state,r.contentRev,r.dishRev);if(!await reread())return;render();if(dlg.open)slotDialog(st.services.get(keyOf(x)));say('Action annulée')}));
  });
 }

 // ---------- Suggestion : ouvrir, enregistrer ----------
 const leave=()=>{st.page='home';st.edit=null;st.errors={};st.problem=null};
 const draftOf=e=>{const [startsOn,endsOn]=period(e);return {startsOn,endsOn,items:M.toPayload(e.items)}};
 function openEdit(id,reuse){return run(async()=>{
  const p=id?await call('plan',{id}):null,on=p?.status==='published'&&over(p)!==true;
  const e={mode:'plan',id:reuse?null:p?.id??null,draftRev:reuse?0:p?.draftRev??0,items:(p?(reuse&&p.published)||p.draft:[]).map(M.fromServer),over:false,saved:null,range:null,rangeFor:''};
  e.pub=!reuse&&on?[p.publishedFrom,p.publishedTo]:null;e.started=!!e.pub&&e.pub[0]<st.today&&p.startsOn<st.today;
  const keep=p&&!reuse;e.from=keep&&(e.started||p.startsOn>=st.today)?p.startsOn:st.today;e.to=keep&&p.endsOn>=st.today?p.endsOn:addDays(weekStart(st.today),6);if(e.to<e.from)e.to=e.from;
  e.one=keep?p.startsOn===p.endsOn&&p.startsOn===st.today:!reuse;
  if(keep&&p.startsOn===period(e)[0]&&p.endsOn===period(e)[1])e.saved=JSON.stringify(draftOf(e));
  st.edit=e;st.errors={};st.problem=null;st.kind='main';st.page='edit';render('.rmdm-title',true);readRange()})}
 function takeQuick(){const q=$('.rmdm-quick input');if(q?.value.trim()){const v=q.value;q.value='';addLines(v,true)}}
 function addLines(text,quiet){const l=M.splitLines(text);for(const x of l)st.edit.items.push(M.newDish(st.kind,x.name,x.price));if(l.length){delete st.errors.none;if(!quiet){render('.rmdm-quick input');say(l.length>1?l.length+' plats ajoutés':l[0].name+' ajouté')}}}
 function valid(required){
  takeQuick();st.problem=null;st.errors=M.checkDishes(st.edit.items,{required});const bad=Object.keys(st.errors).length,[a,b]=period(st.edit),date=st.edit.mode==='alt'?'':M.periodError(a??'',b??'',st.today);
  if(bad||date){render(st.errors.none?'.rmdm-quick input':bad?'[aria-invalid=true]':'#rmdm-to');say('Rien n’est envoyé. Un élément est à corriger.');return false}return true;
 }
 // Le serveur rend les identifiants des plats : la saisie les reprend pour ne jamais créer un plat deux fois.
 function adopt(e,r){e.id=r.id;e.draftRev=r.draftRev;r.items.forEach((item,i)=>{const old=e.items[i],x=M.fromServer(item);if(old){old.serverId=x.serverId;old.serverIdentity=x.serverIdentity}});e.saved=JSON.stringify(draftOf(e))}
 async function save(e){
  const content=draftOf(e);if(e.id&&e.saved===JSON.stringify(content))return;
  try{adopt(e,await write('save_draft',{id:e.id,expectedDraftRev:e.id?e.draftRev:0,...content},e.id?'Modification du brouillon':'Nouveau brouillon'))}
  catch(error){if(M.explain(error).code==='STALE'){problem('Cette suggestion a été modifiée ailleurs pendant votre saisie. Rien n’a été écrasé.',button('fork','Enregistrer comme nouvelle suggestion','main')+button('edit','Ouvrir la version enregistrée','sec','',{plan:e.id}));throw fail('GONE')}throw error}
 }
 const saveDraft=()=>run(async()=>{const e=st.edit;if(!valid(false))return;const on=!!e.pub;await save(e);leave();await done(on?vis('Brouillon enregistré. Vos clients voient encore l’ancienne version.','Brouillon enregistré. La version publiée ne change pas.'):'Brouillon enregistré, non visible par vos clients.','.rmdm-title')});

 // ---------- Aperçu puis confirmation ----------
 const redo=(text,job)=>dialog(`<h2 id="rmdm-dt">Aperçu à refaire</h2><p role="alert">${esc(text)}</p>${foot('Refaire l’aperçu','redo')}`,()=>on('redo',()=>run(job)));
 const confirmed=async(job,again)=>{try{return await job()}catch(error){const x=M.explain(error);if(['STALE','PREVIEW','NOT_FOUND'].includes(x.code)&&error?.code!=='GONE'){redo(x.code==='STALE'?'La situation a changé depuis l’aperçu : un service s’est terminé, ou la carte a été modifiée. Rien n’a été écrit.':x.text,again);throw fail('GONE')}throw error}};
 const dishNote=services=>{const l=services.filter(x=>!x.ended&&x.dishStatesLost.length),k=services.filter(x=>!x.ended&&x.dishStatesKept.length);return (k.length?`<p class="rmdm-tiny">Un plat déjà marqué reste épuisé : ${esc(names(k))}.</p>`:'')+(l.length?`<p class="rmdm-tiny">Plat épuisé remplacé, remis à zéro : ${esc(names(l))}.</p>`:'')};
 async function previewPublish(){
  const e=st.edit;let pre;
  try{pre=await call('preview',{action:'publish',id:e.id,draftRev:e.draftRev,conflicts:e.over?'replace':'keep'})}
  catch(error){const x=M.explain(error);if(error?.code==='GONE'||!x.sure)throw error;closeDialog();problem(x.code==='STALE'?'Cette suggestion a été modifiée ailleurs. Rien n’a été écrasé.':x.text,x.code==='STALE'?button('edit','Ouvrir la version enregistrée','sec','',{plan:e.id}):'');readRange();return}
  const days=pre.services.map(x=>x.date),from=days[0],to=days.at(-1),r=M.readPreview(pre.services),now=new Map();
  for(let a=from;a<=to;a=addDays(a,M.MAX_DAYS+1)){const z=addDays(a,M.MAX_DAYS);for(const x of (await state(a,z<to?z:to)).services)now.set(keyOf(x),x)}
  const swapped=r.shown.filter(x=>{const p=now.get(keyOf(x))?.planId;return p&&p!==e.id});
  const kept=r.removedButException,menu=kept.filter(x=>x.override==='menu'),hidden=kept.filter(x=>x.override==='hidden');
  dialog(`<h2 id="rmdm-dt">Publier ${esc(range(...period(e)))} ?</h2><p><b>S’affichera à ${plural(r.shown.length,'service')}</b>, puis disparaîtra après le dernier.</p>
  ${swapped.length?`<p>Remplace la suggestion déjà prévue :</p>${list(swapped)}`:''}${r.kept.length?`<p>Déjà prévu, gardé :</p>${list(r.kept)}`:''}${r.exceptions.length?`<p>Exception conservée : ${esc(names(r.exceptions))}.</p>`:''}${r.closed.length?`<p>Fermé, ignoré : ${esc(byDay(r.closed).join(' ; '))}.</p>`:''}
  ${r.removed.length?`<p>La suggestion ne s’affichera plus :</p>${list(r.removed)}`:''}${menu.length?`<div class="rmdm-kept"><p><b>Suggestion retirée, exception conservée</b> Le menu différent reste affiché tant que vous ne le changez pas. Le masquer l’efface.</p>${menu.map(x=>`<div><span>${esc(cap(serviceName(x)))}</span><button type="button" class="rmdm-btn sec sm" data-do="edit" data-at="${keyOf(x)}" aria-label="Modifier : ${esc(serviceName(x))}">Modifier</button><button type="button" class="rmdm-btn sec sm" data-do="mask" data-at="${keyOf(x)}" aria-label="Masquer : ${esc(serviceName(x))}">Masquer</button></div>`).join('')}</div>`:''}${hidden.length?`<p>Suggestion retirée, masquage conservé : ${esc(names(hidden))}.</p>`:''}
  ${dishNote(pre.services)}<p class="rmdm-tiny">${VALID} Réservations et créneaux ne changent pas.</p>${foot('Publier','go')}`,()=>{
   on('go',()=>run(async()=>{
    await confirmed(()=>write('publish',{token:pre.token},'Publication'),previewPublish);closeDialog();const text=`Publiée, ${range(...period(e))}.${kept.length?` Exception conservée : ${names(kept)}.`:''}`;st.week=weekStart(period(e)[0]<st.today?st.today:period(e)[0]);leave();await done(text,'.rmdm-title')}));
   on('edit',async b=>{const x=now.get(b.dataset.at);await startAlt(x);toast('Brouillon enregistré, rien n’est publié.')});
   on('mask',b=>run(async()=>{const x=now.get(b.dataset.at);await write('set_override',{date:x.date,targets:[{service:x.service,contentRev:x.contentRev}],mode:'hidden',items:null},'Masquer '+serviceName(x));redo(`${cap(serviceName(x))} est masqué. L’aperçu précédent n’est donc plus valable, rien d’autre n’est publié.`,previewPublish)}));
  });
 }
 const publish=()=>run(async()=>{
  const e=st.edit;if(!valid(true))return;
  if(e.mode==='alt'){
   const l=e.all?dayOpen(e.x.date).map(s=>s.service):[e.x.service];
   try{await write('set_override',{date:e.x.date,targets:l.map(service=>({service,contentRev:e.revs[service]??0})),mode:'menu',items:M.toPayload(e.items)},'Menu différent, '+label(e.x,e.all))}
   catch(error){if(M.explain(error).code!=='STALE')throw error;const s=await state(e.x.date,e.x.date);e.revs=Object.fromEntries(s.services.map(x=>[x.service,x.contentRev]));problem('Le menu de ce service a changé depuis l’ouverture de cette page. Rien n’a été écrit. Vérifiez votre saisie, puis publiez à nouveau pour le remplacer.');return}
   leave();return done(`Menu différent publié : ${label(e.x,e.all)} seulement.`,`[data-cell="${keyOf(e.x)}"]`);
  }
  await save(e);render();await previewPublish();
 });
 async function previewWithdraw(p,keep,focus){
  const pre=await call('preview',{action:'withdraw',id:p.id,publishedRev:p.publishedRev,keepOverrides:keep}),r=M.readPreview(pre.services),kept=r.removedButException,gone=[...r.removed,...(keep?[]:kept)].filter(x=>x.open).sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:a.service==='lunch'?-1:1);
  dialog(`<h2 id="rmdm-dt">Retirer cette suggestion ?</h2><p>${gone.length?`Le menu disparaît tout de suite sur ${gone.length>1?`ces ${gone.length} services`:'ce service'} :`:'Aucun service à venir n’est concerné.'}</p>${gone.length?list(gone):''}${kept.length?`<label class="rmdm-keepx"><input type="checkbox" id="rmdm-keep"${keep?' checked':''}><span><b>Garder le menu différent</b>${keep?`Suggestion retirée, exception conservée : ${esc(names(kept))}.`:`${esc(cap(names(kept)))} : ${kept.length>1?'retirés':'retiré'} aussi si vous ne cochez pas.`}</span></label>`:''}<p>Les autres suggestions, exceptions et réservations ne changent pas.</p><p class="rmdm-tiny">${VALID}</p>${foot('Retirer','go','bad','Garder')}`,()=>{
   const c=$('#rmdm-keep',dlg);if(c)c.onchange=()=>{const v=c.checked;run(()=>previewWithdraw(p,v,'#rmdm-keep'))};
   on('go',()=>run(async()=>{await confirmed(()=>write('withdraw',{token:pre.token},'Retrait'),async()=>{await load();render();const q=st.plans.get(p.id);if(q?.status==='published')await previewWithdraw(q,keep);else{closeDialog();toast('Cette suggestion est déjà retirée.')}});closeDialog();await done(`Suggestion retirée.${keep&&kept.length?` Exception conservée : ${names(kept)}.`:''}`,'.rmdm-title')}));
  },focus);
 }
 function algDialog(x){
  const a=M.allergens(x),was=M.mustReconfirm(x)?x.confirmed:null;
  dialog(`<h2 id="rmdm-dt">Allergènes</h2><p>${esc(x.name||'Ce plat')}. Cochez ce que la recette contient. Sans choix, le client lira « non renseignés : demandez à l’équipe ».</p>${was?`<p class="rmdm-missing">${icon('triangle-alert')}<span>Le plat a changé : vérifiez la recette. Avant la modification : ${was.length?esc(M.allergenNames(was)):'aucun allergène déclaré'}.</span></p>`:''}<div class="rmdm-checks">${M.ALLERGENS.map(([c,n])=>`<label><input type="checkbox" value="${c}"${a?.includes(c)?' checked':''}>${n}</label>`).join('')}<label class="nil"><input type="checkbox" id="rmdm-nil"${a&&!a.length?' checked':''}>J’ai vérifié : aucun de ces 14 allergènes</label></div>${foot('Enregistrer','ok','main','Annuler')}`,()=>{
   const nil=$('#rmdm-nil',dlg),all=$$('input:not(#rmdm-nil)',dlg);nil.onchange=()=>{if(nil.checked)all.forEach(i=>{i.checked=false})};all.forEach(i=>{i.onchange=()=>{if(i.checked)nil.checked=false}});
   on('ok',()=>{const v=all.filter(i=>i.checked).map(i=>i.value);M.confirmAllergens(x,v.length?v:nil.checked?[]:null);closeDialog();render(`.rmdm-dish[data-key="${x.key}"] [data-act="alg"]`)})});
 }
 function look(){
  takeQuick();render();const e=st.edit,l=e.items.filter(x=>x.name.trim()),price=x=>{const p=M.parsePrice(x.price);return p===undefined||p===null?'':M.formatPrice(p)};
  const course=(k,t)=>{const c=l.filter(x=>x.kind===k);return c.length?`<section><h3>${t}</h3><ul>${c.map(x=>{const a=M.allergens(x);return `<li><span class="n">${esc(x.name)}</span><span class="p">${price(x)}</span>${x.desc.trim()?`<span class="d">${esc(x.desc)}</span>`:''}<span class="d${a?'':' un'}">${a?(a.length?'Contient : '+esc(M.allergenNames(a)):'Aucun allergène déclaré'):'Allergènes non renseignés : demandez à l’équipe'}</span></li>`}).join('')}</ul></section>`:''};
  dialog(`<h2 id="rmdm-dt">Aperçu client</h2><p>Non publié. Le client trouve l’encart replié.</p>${l.length?`<div class="rmdm-slate">${l.filter(x=>x.kind==='formula').map(x=>`<p class="f"><span>${esc(x.name)}</span><span>${price(x)}</span></p>`).join('')}${course('starter','Entrées')}${course('main','Plats')}${course('dessert','Desserts')}<p class="i">${icon('info')}<span>Allergie ou intolérance ? Parlez-en à l’équipe avant de commander.</span></p></div>`:'<p class="rmdm-none">Aucun plat : la page client reste normale.</p>'}${foot('','','','Fermer')}`);
 }
 // Envoi sans réponse : heure serveur relue d'abord, puis une seule question. « done » : c'est fait, voici le résultat.
 // « none » : pas arrivé à cet instant. Rien n'est renvoyé ; seule la personne peut recommencer.
 const verify=()=>run(async()=>{
  const e=st.pending[0];await state(st.today,st.today);
  if(!M.replayable(e,st.now)){st.pending.shift();st.stale.push(e.operation);return render('.rmdm-notice')}
  const r=await call('lookup',{operation:e.operation});store.remove(e.operation);st.pending.shift();
  if(r.status==='done')await after(r.result,`Envoi confirmé : ${e.label}.`,e);else{lost=e.payload?{action:e.action,content:JSON.stringify(e.payload),operation:e.operation}:null;
   // Contenu perdu au rechargement, ou brouillon qu'on peut modifier : recréer donnerait un autre numéro, donc un double possible.
   st.unsure=!e.payload||e.action==='save_draft';await after(null,'Au moment de la vérification, cet envoi n’était pas arrivé et rien n’a été écrit.'+(st.unsure?'':' Recommencez si besoin.'))}
 });
 async function after(r,text,e){
  if(st.page==='edit'&&st.edit){if(r&&e?.action==='save_draft'&&e.payload&&st.edit.operation===e.operation){adoptLate(st.edit,r,e);render('.rmdm-title');return toast(text)}if(!r){render('.rmdm-title');return toast(text)}leave()}
  await done(text,'.rmdm-title');
 }
 // La saisie a pu continuer après la coupure : seul ce qui est réellement enregistré compte comme tel.
 function adoptLate(x,r,e){x.id=r.id;x.draftRev=r.draftRev;x.saved=JSON.stringify({startsOn:e.payload.startsOn,endsOn:e.payload.endsOn,items:r.items.map(({id,kind,name,desc,priceCents,allergens})=>({id,kind,name,desc,priceCents,allergens}))})}

 const at=b=>st.services.get(b.dataset.cell??b.dataset.cellKey),dishOf=b=>st.edit.items.find(x=>x.key===b.closest('.rmdm-dish').dataset.key);
 const ACT={
  reload:()=>run(async()=>{st.problem=null;await load();render('.rmdm-title')}),recheck:()=>run(async()=>{await load();st.unsure=false;render('.rmdm-title')}),new:()=>openEdit(null),edit:b=>openEdit(b.dataset.plan),reuse:b=>openEdit(b.dataset.plan,true),
  drop:b=>run(async()=>{const p=await call('plan',{id:b.dataset.plan});await write('save_draft',{id:p.id,expectedDraftRev:p.draftRev,startsOn:p.publishedFrom,endsOn:p.publishedTo,items:p.published},'Abandon des modifications');await done('Modifications abandonnées. La version publiée ne change pas.','.rmdm-title')}),
  retire:b=>run(async()=>{const p=await call('plan',{id:b.dataset.plan});await previewWithdraw(p,false)}),
  slot:b=>slotDialog(at(b)),alt:b=>startAlt(at(b)),hide:b=>hide(at(b)),back:b=>back_(at(b)),dish:b=>setDish(at(b),b.dataset.dishId,b.dataset.to),
  week:b=>run(async()=>{const w=addDays(st.week,Number(b.dataset.n)),old=st.week;st.week=w;try{await readWeek()}catch(error){st.week=old;throw error}render();say('Semaine du '+M.dayMonth(w))}),
  history:()=>{st.page='history';render('.rmdm-title',true)},more:()=>run(async()=>{const n=st.order.length,r=await call('plans',{after:st.next});for(const p of r.plans){st.plans.set(p.id,p);if(!st.order.includes(p.id))st.order.push(p.id)}st.next=r.next;render(`[data-plan-card="${st.order[n]}"] button`);say(`${st.order.length} suggestions affichées`)}),
  cancel:()=>{leave();run(async()=>{await load();render('.rmdm-title',true)});render('.rmdm-title',true)},save:saveDraft,publish,look,alg:b=>algDialog(dishOf(b)),
  desc:b=>{const x=dishOf(b);x.more=!(x.more||x.desc);if(!x.more&&x.desc)return;render(`.rmdm-dish[data-key="${x.key}"] [data-${x.more?'f="desc"':'act="desc"'}]`)},
  remove:b=>{const l=st.edit.items,x=dishOf(b),i=l.indexOf(x);l.splice(i,1);render('.rmdm-quick input');toast(`${x.name||'Plat'} supprimé`,()=>{if(st.edit?.items===l){l.splice(i,0,x);render(`.rmdm-dish[data-key="${x.key}"] input`)}})},
  fork:()=>{const e=st.edit;e.id=null;e.draftRev=0;e.pub=null;e.started=false;if(e.from<st.today)e.from=st.today;saveDraft()},
  verify,seen:()=>{st.stale.forEach(store.remove);st.stale=[];render('.rmdm-title')},
 };
 // Un ancien message disparaît avant l'action suivante, jamais après : il ne doit pas effacer le nouveau.
 root.addEventListener('click',event=>{if(event.target.closest('button')&&!event.target.closest('.rmdm-toast'))$('.rmdm-toast')?.remove()},true);
 root.addEventListener('click',event=>{
  const b=event.target.closest('button');if(event.target===dlg&&(!busy||quiet))return closeDialog();if(!b||!alive)return;const v=b.dataset,inside=event.composedPath().includes(dlg);   // le bouton peut déjà avoir été redessiné
  if('x' in v){if(!busy||quiet)closeDialog();return}if(inside&&v.act!=='dish')return;
  if(v.kind){st.kind=v.kind;return render('.rmdm-quick input')}
  if(v.one){takeQuick();st.edit.one=v.one==='yes';render(`[data-one="${v.one}"]`);return readRange()}
  if(v.scope){takeQuick();st.edit.all=v.scope==='all';return render(`[data-scope="${v.scope}"]`)}
  if(v.len){const e=st.edit,a=e.from<st.today?st.today:e.from;e.to=v.len==='sun'?addDays(weekStart(a),6):addDays(a,Number(v.len));$('#rmdm-to').value=e.to;readRange();return say(cap(range(e.from,e.to)))}
  if(busy&&!quiet&&!['remove','desc','alg'].includes(v.act))return;
  if(v.act)ACT[v.act]?.(b);
 });
 root.addEventListener('input',event=>{
  const t=event.target,e=st.edit;if(!e||dlg.contains(t))return;
  if(t.dataset.f){const x=dishOf(t);x[t.dataset.f]=t.value;const w=t.closest('.rmdm-dish'),alg=$('[data-act=alg]',w);if(alg&&t.dataset.f!=='price')alg.outerHTML=algHTML(x);$('.rmdm-miss').innerHTML=missHTML()}
  else if(t.id==='rmdm-from'||t.id==='rmdm-to'){e[t.id.slice(5)]=t.value;readRange()}
  else if(t.name==='rmdm-over'){e.over=t.value==='replace';soft();$(`[name=rmdm-over][value=${t.value}]`)?.focus({preventScroll:true})}
 });
 // Un champ atteint au clavier ne reste jamais sous la barre Publier.
 root.addEventListener('focusin',event=>{const bar=$('.rmdm-bar'),t=event.target;if(bar&&!bar.contains(t)&&!dlg.contains(t)&&t.getBoundingClientRect().bottom>bar.getBoundingClientRect().top-8)t.scrollIntoView({block:'center',behavior:'instant'})});
 root.addEventListener('submit',event=>{event.preventDefault();const q=$('.rmdm-quick input');if(q?.value.trim()){const v=q.value;q.value='';addLines(v)}});
 root.addEventListener('paste',event=>{const text=event.clipboardData?.getData('text')??'';if(event.target.name==='q'&&/\n/.test(text.trim())){event.preventDefault();addLines(text)}});

 render();run(async()=>{await load();render()});
 return {refresh,recheck,destroy(){alive=false;st.services.clear();st.plans.clear();st.details.clear();st.pending=[];st.edit=null;lost=null;seq++;clearTimeout(timer);clearTimeout(toastTimer);clearTimeout(whenTimer);d.removeEventListener('visibilitychange',visible);source.removeEventListener('online',back);if(dlg.open)dlg.close();root.replaceChildren()}};
}
