// #173 lot 2 — point de branchement dans Gestion. Éteint par défaut : rien ne s'affiche ni ne s'appelle sans enabled:true.
import {mountDailyMenu} from './daily-menu.mjs?v=rm173-lot2c3';
import {purgePending} from './daily-menu-model.mjs?v=rm173-lot2c3';
export function dailyMenuAuthorized(source,identity){
 const c=source.RestoNotificationContext;
 return !!identity?.restaurantId&&!!identity?.userId&&c?.role==='fb_admin'&&c.restaurantId===identity.restaurantId&&c.userId===identity.userId&&source.RestoReception!==true;
}
// Même catégorie native que les autres modules de Gestion. Aucune lecture avant la première ouverture ;
// tout est retiré de la page dès que la personne, l'établissement ou le rôle change.
const WAITING='Le contenu est masqué en attendant. Rien n’est perdu.';
export function connectDailyMenuHost({source=window,root,rpc,identity,enabled,publicPage=false,verify=()=>{}}){
 if(enabled!==true||!root||typeof rpc!=='function')return null;
 const d=root.ownerDocument,events=['restomanager:notification-context','restomanager:supabase-snapshot'];let details=null,view=null,sheet=null,level='',wait=null,kept=null,held=null,away=false,asked=false,offered=false;
 const authorized=()=>dailyMenuAuthorized(source,identity);
 const clear=()=>{view?.destroy();view=null;details?.remove();details=null;sheet?.remove();sheet=null;wait=kept=held=null;away=asked=offered=false};
 // Hauteur de la barre de navigation fixe : la barre Publier se pose juste au-dessus.
 const dock=()=>{const nav=d.querySelector('.mobileBottomNav'),s=nav&&source.getComputedStyle(nav);details?.style.setProperty('--rmdm-dock',(s&&s.display!=='none'&&s.position==='fixed'?Math.ceil(nav.getBoundingClientRect().height):0)+'px')};
 // Voile, sans toucher au contenu. « hidden » : page cachée, transparent, le focus ne bouge pas. « unproven » : session impossible à prouver,
 // rien de visible, de lisible ni d'atteignable. Une attente lisible prend la place, dans une fenêtre si le menu en avait une d'ouverte.
 // Le champ actif est rendu ensuite, sans faire défiler la page (le navigateur y retrouve le curseur).
 const conceal=(name,value)=>{const mount=details.querySelector('.rmdm');for(const x of [mount,mount.querySelector('dialog')])if(x)value?x.style.setProperty(name,value,'important'):x.style.removeProperty(name)};
 const quietly=(name,job)=>{const still=e=>e.stopImmediatePropagation();source.addEventListener(name,still,true);try{job()}finally{source.removeEventListener(name,still,true)}};
 // Le texte change après coup, sinon un lecteur d'écran ne l'annonce pas.
 const tell=(text,action)=>{const box=wait,p=box.querySelector('[role=status]');p.textContent='';source.setTimeout(()=>{if(wait===box)p.textContent=text},30);box.querySelector('button').textContent=action};
 function showWait(modal){
  wait?.remove();const box=wait=d.createElement(modal?'dialog':'div');box.className='rmdm-wait';
  box.innerHTML=`<h2 id="rmdm-wt">Vérification de la session…</h2><p id="rmdm-wx" role="status">${WAITING}</p><div><button type="button" class="main">Vérifier</button>${modal?'<button type="button">Fermer</button>':''}</div>`;
  const [check,close]=box.querySelectorAll('button');details.querySelector('.rmdm').after(box);
  // Relit la session sur place, comme la relecture périodique : ni réseau, ni renouvellement demandé.
  check.onclick=()=>{asked=true;try{verify()}finally{asked=false}if(wait===box&&level==='unproven')tell('La session n’est toujours pas vérifiée. Réessayez dans un instant.','Vérifier')};
  if(!modal)return;
  box.setAttribute('aria-labelledby','rmdm-wt');box.setAttribute('aria-describedby','rmdm-wx');
  // « Fermer » ou Échap : le reste de Gestion est libre, l'attente reste dans la rubrique. Tout est fait pendant le geste :
  // l'évènement « close » arrive plus tard, et une preuve revenue entre les deux rouvrirait la fenêtre.
  const leave=()=>{if(wait!==box)return;away=true;box.close();showWait(false);wait.querySelector('button').focus({preventScroll:true})};
  close.onclick=leave;for(const e of ['cancel','close'])box.addEventListener(e,leave);
  box.showModal();check.focus();
 }
 // La fenêtre du menu reste ouverte pour lui, mais ne bloque plus la page : fermée sans qu'il le sache, puis rouverte telle quelle.
 function hold(){
  const x=details.querySelector('.rmdm-dlg');if(!x?.open)return;
  held={x,top:x.scrollTop};details.addEventListener('close',e=>{if(e.target===x)e.stopImmediatePropagation()},{capture:true,once:true});
  x.close();x.style.position='fixed';x.setAttribute('open','');
 }
 function release(){
  const {x,top}=held;held=null;x.style.removeProperty('position');
  if(x.open){x.removeAttribute('open');x.showModal();x.scrollTop=top}
 }
 function veil(next){
  const mount=details?.querySelector('.rmdm');
  if(!mount){level=next;return}
  if(level==='unproven'){
   if(next==='hidden')return;                       // déjà plus masqué que cela
   // Attente refermée : la personne est ailleurs, aucune fenêtre ne se rouvre sans elle.
   const ready=next===''&&away&&!asked;
   if(ready!==offered){offered=ready;ready?tell('Session vérifiée.','Reprendre la saisie'):next&&tell(WAITING,'Vérifier')}
   if(ready)return;
  }
  if(next===level)return;
  const was=level;level=next;conceal('opacity',next==='hidden'?'0':'');
  if(next==='unproven'){
   const x=d.activeElement;kept=mount.contains(x)?x:null;kept?.blur();
   conceal('visibility','hidden');hold();showWait(held!==null);
  }else if(was==='unproven'){
   const back=kept,inside=!d.activeElement||d.activeElement===d.body||wait.contains(d.activeElement);kept=null;away=offered=false;wait.remove();wait=null;
   conceal('visibility','');
   quietly('focusin',()=>{if(held)release();if(back?.isConnected&&inside)back.focus({preventScroll:true})});
  }
 }
 function update(){
  try{purgePending(source.sessionStorage,source.RestoNotificationContext?.userId)}catch{/* stockage refusé */}
  if(!authorized())return clear();
  if(details)return;
  sheet=d.createElement('link');sheet.rel='stylesheet';sheet.href=new URL('./daily-menu.css?v=rm173-lot2c4',import.meta.url);d.head.append(sheet);
  details=d.createElement('details');details.id='manageDailyMenu';details.className='managementGroup';
  details.innerHTML='<summary class="managementGroupHead"><span class="managementGroupIcon" aria-hidden="true"><i data-lucide="utensils"></i></span><span class="managementGroupWords"><strong>Carte du jour</strong><small>Suggestion, dates et plats épuisés</small></span><span class="managementChevron" aria-hidden="true"><i data-lucide="chevron-down"></i></span></summary><div class="managementGroupBody"><div class="rmdm"></div></div>';
  const mount=details.querySelector('.rmdm');
  details.addEventListener('toggle',()=>{if(!details?.open)return;dock();if(view)view.refresh();else view=mountDailyMenu(mount,{rpc,identity,authorized,publicPage,source})});
  const now=level;level='';veil(now);
  root.append(details);source.lucide?.createIcons?.();
 }
 for(const e of events)source.addEventListener(e,update);source.addEventListener('resize',dock);update();
 // recheck : à appeler quand le jeton est renouvelé. La page hôte garde alors son contexte, mais le compte a pu être réaffecté.
 // revoke : la session n'est plus celle de l'ouverture. Comme destroy, et les traces d'envoi de l'onglet partent aussi.
 const destroy=()=>{for(const e of events)source.removeEventListener(e,update);source.removeEventListener('resize',dock);clear()};
 return {recheck(){view?.recheck()},veil,destroy,revoke(){destroy();try{purgePending(source.sessionStorage,null)}catch{/* stockage refusé */}}};
}
