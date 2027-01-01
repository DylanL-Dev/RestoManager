// #173 lot 2 — point de branchement dans Gestion. Éteint par défaut : rien ne s'affiche ni ne s'appelle sans enabled:true.
import {mountDailyMenu} from './daily-menu.mjs?v=rm173-lot2c3';
import {purgePending} from './daily-menu-model.mjs?v=rm173-lot2c3';
export function dailyMenuAuthorized(source,identity){
 const c=source.RestoNotificationContext;
 return !!identity?.restaurantId&&!!identity?.userId&&c?.role==='fb_admin'&&c.restaurantId===identity.restaurantId&&c.userId===identity.userId&&source.RestoReception!==true;
}
// Même catégorie native que les autres modules de Gestion. Aucune lecture avant la première ouverture ;
// tout est retiré de la page dès que la personne, l'établissement ou le rôle change.
export function connectDailyMenuHost({source=window,root,rpc,identity,enabled,publicPage=false}){
 if(enabled!==true||!root||typeof rpc!=='function')return null;
 const d=root.ownerDocument,events=['restomanager:notification-context','restomanager:supabase-snapshot'];let details=null,view=null,sheet=null,level='',note=null,kept=null;
 const authorized=()=>dailyMenuAuthorized(source,identity);
 const clear=()=>{view?.destroy();view=null;details?.remove();details=null;sheet?.remove();sheet=null;note=kept=null};
 // Hauteur de la barre de navigation fixe : la barre Publier se pose juste au-dessus.
 const dock=()=>{const nav=d.querySelector('.mobileBottomNav'),s=nav&&source.getComputedStyle(nav);details?.style.setProperty('--rmdm-dock',(s&&s.display!=='none'&&s.position==='fixed'?Math.ceil(nav.getBoundingClientRect().height):0)+'px')};
 // Voile, sans toucher au contenu. « hidden » : page cachée, transparent, le focus ne bouge pas. « unproven » : session impossible à prouver,
 // rien de visible, de lisible ni d'atteignable ; le champ actif est rendu ensuite, sans faire défiler la page (le navigateur y retrouve le curseur).
 function veil(next){
  if(next===level)return;
  const mount=details?.querySelector('.rmdm'),was=level;level=next;if(!mount)return;
  const set=(name,value)=>{for(const x of [mount,mount.querySelector('dialog')])if(x)value?x.style.setProperty(name,value,'important'):x.style.removeProperty(name)};
  set('opacity',next==='hidden'?'0':'');
  if(next==='unproven'){
   const x=d.activeElement;kept=mount.contains(x)?x:null;kept?.blur();
   set('visibility','hidden');note=d.createElement('p');note.className='rmdm-wait';note.setAttribute('role','status');note.textContent='Vérification de la session…';mount.after(note);
  }else if(was==='unproven'){
   set('visibility','');note?.remove();note=null;const back=kept;kept=null;
   if(back?.isConnected&&(!d.activeElement||d.activeElement===d.body)){
    const still=e=>e.stopImmediatePropagation();source.addEventListener('focusin',still,true);
    try{back.focus({preventScroll:true})}finally{source.removeEventListener('focusin',still,true)}
   }
  }
 }
 function update(){
  try{purgePending(source.sessionStorage,source.RestoNotificationContext?.userId)}catch{/* stockage refusé */}
  if(!authorized())return clear();
  if(details)return;
  sheet=d.createElement('link');sheet.rel='stylesheet';sheet.href=new URL('./daily-menu.css?v=rm173-lot2c3',import.meta.url);d.head.append(sheet);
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
