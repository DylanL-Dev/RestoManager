// #173 lot 3 — carte du jour publique : contrat, textes et horloge. Aucun accès à la page, rien d'enregistré, NON raccordé.
export const LIMIT=59000,TICK=1000,TIMEOUT=4000,RETRY=500,BASE=50000,JITTER=5000,EMPTY=300000,BACKOFF=[15000,30000,60000,120000,300000];
const ALLERGENS={gluten:'gluten',crustaceans:'crustacés',eggs:'œufs',fish:'poissons',peanuts:'arachides',soy:'soja',milk:'lait',nuts:'fruits à coque',celery:'céleri',mustard:'moutarde',sesame:'sésame',sulphites:'sulfites',lupin:'lupin',molluscs:'mollusques'};
export const KINDS=[['formula','Formule','formule'],['starter','Entrées','entrée'],['main','Plats','plat'],['dessert','Desserts','dessert']];

// ---------- Contrat : clés exactes, tout le reste est refusé ----------
const need=ok=>{if(!ok)throw Error('Réponse du menu refusée.')};
const keys=(v,list)=>need(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join()===[...list].sort().join());
// Mêmes bornes que la fonction SQL : caractères comptés comme en base, ni contrôle ni marque qui renverse le sens de lecture.
const HIDDEN=/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
const text=(v,max,empty)=>need(typeof v==='string'&&[...v].length<=max&&!HIDDEN.test(v)&&(empty||v.trim()));
const instant=v=>{need(typeof v==='string');const t=new Date(v);need(Number.isFinite(+t)&&t.toISOString()===v);return +t};
// Contrat SQL : la borne ne dépasse aucune fin de service ; un seul jour, aujourd'hui à Paris ou la veille si son service dure encore.
const PARIS=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris'});
const coherent=(services,start,end)=>{
 const today=PARIS.format(start),eve=new Date(Date.parse(today)-86400000).toISOString().slice(0,10);
 need(services.every(s=>instant(s.until)>=end&&(s.date===today||s.date===eve)&&s.date===services[0].date));
};
function item(v){
 keys(v,['kind','name','desc','priceCents','allergens','soldOut']);need(KINDS.some(k=>k[0]===v.kind)&&typeof v.soldOut==='boolean');text(v.name,90);text(v.desc,140,true);
 need(v.priceCents===null||Number.isInteger(v.priceCents)&&v.priceCents>=0&&v.priceCents<=99999);
 need(v.allergens===null||Array.isArray(v.allergens)&&new Set(v.allergens).size===v.allergens.length&&v.allergens.every(a=>typeof a==='string'&&Object.hasOwn(ALLERGENS,a)));
}
/** « current » : services déjà affichés, revérifiés quand la réponse dit « inchangé ». */
export function parseMenu(v,current=[]){
 const unchanged=v?.unchanged===true;keys(v,['schema','serverTime','validUntil','ttl','revision',unchanged?'unchanged':'services']);
 need(v.schema===1&&Number.isInteger(v.ttl)&&v.ttl>=1&&v.ttl<=60&&typeof v.revision==='string'&&/^[0-9a-f]{64}$/.test(v.revision));
 const start=instant(v.serverTime),end=instant(v.validUntil),lifetime=end-start;need(lifetime>0&&lifetime<=129600000);
 if(!unchanged){
  need(Array.isArray(v.services)&&v.services.length<=2);const seen=new Set();
  for(const s of v.services){keys(s,['date','service','until','items']);need(['lunch','dinner'].includes(s.service)&&!seen.has(s.service)&&Array.isArray(s.items)&&s.items.length>0&&s.items.length<=60);seen.add(s.service);s.items.forEach(item);need(s.items.some(x=>!x.soldOut))}
 }
 coherent(unchanged?current:v.services,start,end);
 return {revision:v.revision,serverTime:v.serverTime,lifetime,limit:Math.min(LIMIT,v.ttl*1000-1000,lifetime),...(unchanged?{unchanged}:{services:v.services})};
}

// ---------- Textes ----------
const day=(d,o)=>new Date(d+'T00:00:00Z').toLocaleDateString('fr-FR',{timeZone:'UTC',...o});
const now={lunch:'ce midi',dinner:'ce soir'},cap=s=>s[0].toUpperCase()+s.slice(1);
export const price=c=>c===null?'':(c/100).toLocaleString('fr-FR',{minimumFractionDigits:c%100?2:0,maximumFractionDigits:2})+' €';
export const allergenText=a=>a===null?'Allergènes non renseignés : demandez à l’équipe':a.length?'Contient : '+a.map(x=>ALLERGENS[x]).join(', '):'Aucun allergène déclaré';
/** Deux services au même menu ne font qu'un groupe. */
export function groups(services){
 const list=[];for(const s of services){const sign=JSON.stringify([s.date,s.items]),same=list.find(g=>g.sign===sign);if(same)same.services.push(s.service);else list.push({sign,date:s.date,services:[s.service],items:s.items})}
 return list.map(({sign,...g})=>{const label=cap(g.services.map(s=>now[s]).join(' et '));return {...g,key:g.services[0],label,when:`${label}, ${day(g.date,{weekday:'long',day:'numeric',month:'long'})}`,out:g.services.length>1?'aujourd’hui':now[g.services[0]]}});
}
export function heading(list,serverTime){
 const today=PARIS.format(new Date(serverTime));
 const count=KINDS.map(([k,,one])=>{const n=list[0].items.filter(x=>x.kind===k&&!x.soldOut).length;return n?`${n} ${one}${n>1?'s':''}`:''}).filter(Boolean).join(', ');
 return {title:list[0].date<today?'Au menu ce soir':'Au menu aujourd’hui',tease:list.length>1?list.map((g,i)=>i?g.label.toLowerCase():g.label).join(' et '):list[0].label+(count?' : '+count:'')};
}

// ---------- Horloge ----------
// T0 est pris AVANT l'envoi : le contenu reçu est forcément plus récent que T0, donc retiré 60 s au plus après tout changement en base.
export function createReader({url,restaurant,show,hide,fetcher,mono,wall,setTimer,clearTimer,random=Math.random}){
 let active=false,seq=0,timer,stop,abort,reading=false,shown=null,due=null,wait=null,failures=0,second=false;
 const clock=()=>({m:mono(),w:wall()});
 // La première horloge peut s'arrêter pendant la veille, l'autre être changée à la main : la plus avancée l'emporte.
 const since=t=>Math.max(mono()-t.m,wall()-t.w);
 const plan=delay=>{due={at:clock(),delay}};
 const drop=why=>{if(shown){shown=null;hide(why)}};
 function pump(){
  clearTimer(timer);if(!active)return;
  if(shown&&since(shown.at)>=shown.limit)drop('expired');
  if(!reading&&since(due.at)>=due.delay&&!(wait&&since(wait.at)<wait.delay))return void read();
  const left=[];if(shown)left.push(shown.limit-since(shown.at),TICK);
  if(!reading)left.push(Math.max(due.delay-since(due.at),wait?wait.delay-since(wait.at):0));
  if(left.length)timer=setTimer(pump,Math.max(1,Math.min(...left)));
 }
 async function read(){
  const mine=++seq,at=clock(),known=shown?.revision,current=shown?.services,target=new URL(url);reading=true;abort=new AbortController();const {signal}=abort;stop=setTimer(()=>mine===seq&&abort.abort(),TIMEOUT);
  target.searchParams.set('restaurant',restaurant);if(known)target.searchParams.set('known',known);
  let menu=null,status=0,after=0;pump();
  try{
   // Le délai tranche seul, même si l'appel ignore son annulation.
   const late=new Promise((_,no)=>signal.addEventListener('abort',()=>no(Error('délai')),{once:true})),within=p=>Promise.race([p,late]);
   const r=await within(fetcher(target.href,{cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal}));status=r.status;
   if(status===429)after=Math.min(900,Math.max(0,Number(r.headers.get('retry-after'))||0))*1000;
   if(r.ok){const body=await within(r.text());need(body.length<=200000);menu=parseMenu(JSON.parse(body),current);need(!menu.unchanged||known&&menu.revision===known)}
  }catch{menu=null}
  if(mine!==seq||!active)return;clearTimer(stop);                    // une ancienne réponse n'écrase jamais une récente
  reading=false;if(shown&&since(shown.at)>=shown.limit)drop('expired');
  if(menu?.unchanged&&!shown||menu&&since(at)>=menu.limit)menu=null;  // trop tard pour être montré
  if(!menu)drop('error');                                            // dès la première réponse fausse : rien d'ancien pendant l'attente
  if(menu){
   failures=0;second=false;wait=null;const edge=menu.lifetime+1000+random()*4000;
   if(!menu.unchanged&&!menu.services.length){drop('empty');plan(Math.min(EMPTY-random()*30000,edge))}
   else{
    const fresh=!menu.unchanged&&menu.revision!==shown?.revision;shown={at,limit:menu.limit,revision:menu.revision,services:menu.services||shown.services};
    if(fresh)show(menu.services,menu.serverTime);
    const next=BASE-random()*JITTER;due={at,delay:menu.lifetime>next?next:edge};
   }
  }else if(!second&&!failures&&(status===0||status===200||status>=500)){second=true;plan(RETRY)}
  else{second=false;const pause=BACKOFF[Math.min(failures++,BACKOFF.length-1)];plan(Math.max(after,pause*(1-random()*.2)));if(after)wait={at:clock(),delay:after}}
  pump();
 }
 return {
  get active(){return active},
  open(){if(active)return;active=true;second=false;plan(0);pump()},
  /** Retire l'encart, annule l'appel et arrête toute minuterie. Une attente demandée par le serveur reste due. */
  close(why){if(!active)return;active=false;seq++;reading=false;abort?.abort();clearTimer(stop);clearTimer(timer);drop(why)},
  retry(){if(active&&!reading&&!shown){plan(0);pump()}},
 };
}
