// #173 lot 3 — encart « Au menu aujourd’hui » près de la réservation. NON raccordé : aucune page ne charge ce fichier.
// Il observe le portail sans le modifier, n'écrit que dans son propre encart et ne lit jamais la valeur du lien personnel.
import {createReader,groups,heading,price,allergenText,KINDS} from './menu-model.mjs';
import {restaurantSlug} from './tenant-links.mjs?v=20261122-rm01513';
const PATHS={
 utensils:'M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2M7 2v20M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7',
 down:'m6 9 6 6 6-6',up:'m18 15-6-6-6 6',info:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 16v-4M12 8h.01',
};
export function startDailyMenu({enabled=false,endpoint,allowedOrigin,win=window}={}){
 const doc=win.document,$=id=>doc.getElementById(id),card=$('booking'),layout=$('portalLayout'),restaurant=restaurantSlug(win.location.href);
 if(enabled!==true||!card||!layout||!restaurant)return {stop(){}};
 const url=new URL(endpoint,win.location.href);
 if(url.origin!==allowedOrigin||url.search||url.hash||url.username||url.protocol!=='https:'&&!['127.0.0.1','localhost'].includes(url.hostname))throw Error('Adresse du menu non autorisée.');
 let box=null,open=false,tab='',list=[],head=null,touched=false,touching=false,back=false;

 const el=(tag,cls,...kids)=>{const n=doc.createElement(tag);if(cls)n.className=cls;n.append(...kids.filter(k=>k!==null&&k!==''));return n};
 const icon=name=>{const NS='http://www.w3.org/2000/svg',s=doc.createElementNS(NS,'svg'),p=doc.createElementNS(NS,'path');for(const [k,v] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':'2','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'}))s.setAttribute(k,v);p.setAttribute('d',PATHS[name]);s.append(p);return s};
 const button=(key,cls,act,...kids)=>{const b=el('button',cls,...kids);b.type='button';b.dataset.menu=key;b.addEventListener('click',act);return b};

 function dish(x,out){
  const li=el('li',x.soldOut?'rmMenuOut':'',el('span','rmMenuName',x.name),x.soldOut?el('span','rmMenuSold','Épuisé '+out):price(x.priceCents)?el('span','rmMenuPrice',price(x.priceCents)):null);
  if(!x.soldOut)li.append(...[x.desc.trim()?el('span','rmMenuText',x.desc):null,el('span','rmMenuText'+(x.allergens===null?' rmMenuUnknown':''),allergenText(x.allergens))].filter(Boolean));
  return li;
 }
 function build(){
  const g=list.find(x=>x.key===tab)||list[0],title=el('h2','',head.title);title.id='rmMenuTitle';
  const toggle=button('toggle','rmMenuToggle',()=>flip(!open),icon(open?'up':'down'),el('span','',open?'Fermer le menu':'Voir le menu du jour'));toggle.setAttribute('aria-expanded',String(open));toggle.setAttribute('aria-controls','rmMenuPanel');
  const panel=el('div','rmMenuPanel');panel.id='rmMenuPanel';panel.hidden=!open;
  if(open){
   const bar=el('div','rmMenuBar',el('p','',g.when));
   if(list.length>1){const pick=el('div','rmMenuPick',...list.map(x=>{const b=button('tab-'+x.key,'',()=>{tab=x.key;paint()},x.label);b.setAttribute('aria-pressed',String(x===g));return b}));pick.setAttribute('role','group');pick.setAttribute('aria-label','Service affiché');bar.append(pick)}
   panel.append(bar,...KINDS.map(([k,name])=>{const items=g.items.filter(x=>x.kind===k);return items.length?el('section','rmMenuCourse',el('h3','',name),el('ul','',...items.map(x=>dish(x,g.out)))):null}).filter(Boolean),
    el('p','rmMenuFoot',icon('info'),el('span','','Allergie ou intolérance ? Parlez-en à l’équipe avant de commander : seuls les allergènes déclarés par le restaurant sont affichés.')),button('end','rmMenuEnd',()=>flip(false,true),icon('up'),el('span','','Fermer le menu')));
  }
  return [el('div','rmMenuHead',el('span','rmMenuTile',icon('utensils')),el('div','',title,el('p','',head.tease))),toggle,panel];
 }
 const inside=()=>box?.contains(doc.activeElement),focus=n=>n?.focus({preventScroll:true});
 /** Remplace l'intérieur de l'encart ; le bouton qui avait le focus le garde. */
 function paint(){const key=inside()?doc.activeElement.dataset.menu:'';box.classList.toggle('rmMenuOpen',open);box.replaceChildren(...build());if(key)focus(box.querySelector(`[data-menu="${key}"]`)||box.querySelector('[data-menu=toggle]'))}
 function flip(value,end){open=value;paint();if(end){focus(box.querySelector('[data-menu=toggle]'));if(box.getBoundingClientRect().top<0)box.scrollIntoView({block:'start',behavior:'instant'})}}
 /** Ce que la personne lit ne bouge pas. Page à peine ouverte : l'encart prend sa place normalement. */
 function steady(change){
  const keep=(touched||win.scrollY>0||card.contains(doc.activeElement))&&!touching&&!(box&&inside()&&open),before=card.getBoundingClientRect().top;change();
  if(keep){const move=card.getBoundingClientRect().top-before;if(Math.abs(move)>=1)win.scrollBy({top:move,behavior:'instant'})}
 }
 const show=(services,serverTime)=>{
  list=groups(services);head=heading(list,serverTime);if(!list.some(g=>g.key===tab))tab='';
  steady(()=>{if(!box){box=el('section','rmMenu');box.setAttribute('aria-labelledby','rmMenuTitle');layout.before(box)}paint()});
  if(back&&doc.activeElement===card.querySelector('h2'))focus(box.querySelector('[data-menu=toggle]'));back=false;
 };
 const hide=why=>{
  const had=inside();if(why!=='hidden'&&why!=='error')open=false;steady(()=>{box.remove();box=null});list=[];
  if(had){focus(card.querySelector('h2'));back=why==='hidden';if(why!=='hidden')$('live').textContent='La suggestion n’est plus affichée.'}
 };
 const reader=createReader({url:url.href,restaurant,show,hide,fetcher:(...a)=>win.fetch(...a),mono:()=>win.performance.now(),wall:()=>win.Date.now(),setTimer:(f,ms)=>win.setTimeout(f,ms),clearTimer:id=>win.clearTimeout(id)});

 // Uniquement le premier écran d'une nouvelle réservation. Une modification repasse par l'étape 1 : son bouton « Conserver… » la trahit.
 const home=()=>card.dataset.step==='1'&&!layout.classList.contains('compact-story')&&!new URLSearchParams(win.location.hash.slice(1)).has('manage')&&!card.querySelector('[data-action=abandonEdit]');
 let gone=false;
 const sync=()=>{const seen=doc.visibilityState==='visible'&&!gone;if(seen&&home())reader.open();else reader.close(seen?'left':'hidden')};
 const watch=new win.MutationObserver(sync);watch.observe(card,{attributes:true,attributeFilter:['data-step'],childList:true,subtree:true});watch.observe(layout,{attributes:true,attributeFilter:['class']});
 const off=new AbortController(),on=(target,names,f)=>{for(const n of names.split(' '))target.addEventListener(n,f,{signal:off.signal,passive:true,capture:true})};
 on(doc,'visibilitychange',sync);on(win,'hashchange',sync);on(win,'online',()=>reader.retry());
 on(win,'pagehide',()=>{gone=true;sync()});on(win,'pageshow',()=>{gone=false;sync()});
 on(win,'pointerdown keydown',()=>{touched=true});on(win,'touchstart',()=>{touching=true});on(win,'touchend touchcancel',e=>{touching=e.touches.length>0});
 sync();
 return {stop(){off.abort();watch.disconnect();reader.close('left')}};
}
