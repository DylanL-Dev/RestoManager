// #173 lot 3 — lecteur public dédié à la carte du jour. PROPOSITION : ni point d'entrée, ni adaptateur, ni déploiement.
// Aucun secret, aucune identité de base choisie ici : l'appelant fournit « rpc », limité par ce fichier à deux fonctions du menu.
// Fermé tant que restent ouvertes les décisions G-ID (identité), G-IP (en-tête d'adresse) et G-CHARGE (limite).
export const CLOSED=Object.freeze({enabled:false,origins:Object.freeze([]),addressHeader:null,limit:null});
const SLUG=/^(?=.{3,80}$)[a-z0-9]+(?:-[a-z0-9]+)*$/,REVISION=/^[0-9a-f]{64}$/,TTL=60,DELAY=2500;
const FIELDS={menu:['schema','serverTime','validUntil','revision','services'],service:['date','service','until','items'],item:['kind','name','desc','priceCents','allergens','soldOut']};
const exact=(v,keys)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
// ---------- Réponse de la base : chaque valeur est contrôlée, puis recopiée champ par champ ----------
const KINDS=['formula','starter','main','dessert'],SERVICES=['lunch','dinner'],ALLERGENS=['celery','crustaceans','eggs','fish','gluten','lupin','milk','molluscs','mustard','nuts','peanuts','sesame','soy','sulphites'];
const HIDDEN=/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/,LONGEST=129600000;
const need=ok=>{if(!ok)throw Error('Réponse de base refusée.')};
const text=(v,max,empty)=>{need(typeof v==='string'&&[...v].length<=max&&!HIDDEN.test(v)&&(empty||v.trim()));return v};
const instant=v=>{need(typeof v==='string');const t=new Date(v);need(Number.isFinite(+t)&&t.toISOString()===v);return +t};
// Contrat SQL : la borne ne dépasse aucune fin de service ; un seul jour, aujourd'hui à Paris ou la veille si son service dure encore.
const PARIS=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris'});
const coherent=(services,start,end)=>{
 const today=PARIS.format(start),eve=new Date(Date.parse(today)-86400000).toISOString().slice(0,10);
 need(services.every(s=>instant(s.until)>=end&&(s.date===today||s.date===eve)&&s.date===services[0].date));
};
const list=(v,min,max)=>{need(Array.isArray(v)&&v.length>=min&&v.length<=max);return v};
const oneOf=(v,all)=>{need(all.includes(v));return v};
function item(v){
 need(exact(v,FIELDS.item));const {kind,name,desc,priceCents,allergens,soldOut}=v;
 need(typeof soldOut==='boolean'&&(priceCents===null||Number.isInteger(priceCents)&&priceCents>=0&&priceCents<=99999));
 const codes=allergens===null?null:list(allergens,0,ALLERGENS.length).map(a=>oneOf(a,ALLERGENS));need(!codes||new Set(codes).size===codes.length);
 return {kind:oneOf(kind,KINDS),name:text(name,90),desc:text(desc,140,true),priceCents,allergens:codes,soldOut};
}
function clean(v){
 need(exact(v,FIELDS.menu)&&v.schema===1&&typeof v.revision==='string'&&REVISION.test(v.revision));
 const {serverTime,validUntil,revision}=v,start=instant(serverTime),end=instant(validUntil),lifetime=end-start;need(lifetime>0&&lifetime<=LONGEST);
 const services=list(v.services,0,2).map(s=>{
  need(exact(s,FIELDS.service));const items=list(s.items,1,60).map(item);need(items.some(x=>!x.soldOut));
  return {date:s.date,service:oneOf(s.service,SERVICES),until:s.until,items};
 });
 need(new Set(services.map(s=>s.service)).size===services.length);coherent(services,start,end);
 return {schema:1,serverTime,validUntil,revision,services};
}
// ---------- Configuration : recopiée au départ ; incomplète ou trop large, le lecteur reste fermé ----------
const deployed=o=>{try{const u=new URL(o);return typeof o==='string'&&u.protocol==='https:'&&u.origin===o&&/^[a-z0-9.-]+$/.test(u.hostname)}catch{return false}};
function settle(c,rpc){
 if(c?.enabled!==true||typeof rpc!=='function'||!Array.isArray(c.origins))return null;
 const origins=[...c.origins],{addressHeader,limit}=c;
 return origins.length&&origins.every(deployed)&&typeof addressHeader==='string'&&/^[a-z0-9-]+$/i.test(addressHeader)&&Number.isInteger(limit)&&limit>=1&&limit<=100000?{origins,addressHeader,limit}:null;
}

export function createMenuReader({config=CLOSED,rpc}={}){
 const ready=settle(config,rpc);
 const ask=(name,args)=>{let timer;return Promise.race([Promise.resolve().then(()=>rpc(name,args)),new Promise((_,no)=>{timer=setTimeout(()=>no(Error('délai')),DELAY)})]).finally(()=>clearTimeout(timer))};
 return async function handle(request){
  const origin=request.headers.get('origin'),known=!!ready&&ready.origins.includes(origin);
  const reply=(status,body,extra={})=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Vary':'Origin','X-Content-Type-Options':'nosniff',
   ...(known?{'Access-Control-Allow-Origin':origin,'Access-Control-Expose-Headers':'Retry-After'}:{}),...extra}});
  const closed=()=>reply(503,{error:'UNAVAILABLE'});
  if(!ready)return closed();
  if(!known)return reply(403,{error:'FORBIDDEN'});
  if(request.method!=='GET')return reply(405,{error:'METHOD'},{Allow:'GET'});
  const query=[...new URL(request.url).searchParams],value=name=>query.find(([k])=>k===name)?.[1],revision=value('known');
  if(new Set(query.map(([k])=>k)).size!==query.length||query.some(([k])=>!['restaurant','known'].includes(k))||!SLUG.test(value('restaurant')??'')||revision!==undefined&&!REVISION.test(revision))return reply(400,{error:'INVALID'});
  const address=request.headers.get(ready.addressHeader);
  if(!address||address.includes(','))return closed();
  try{
   const rate=await ask('rm_menu_rate_v1',{p_address:address,p_limit:ready.limit});
   if(!exact(rate,['allowed','retryAfter']))return closed();
   const {allowed,retryAfter}=rate;
   if(allowed===false&&Number.isInteger(retryAfter)&&retryAfter>=1&&retryAfter<=60)return reply(429,{error:'BUSY'},{'Retry-After':String(retryAfter)});
   if(allowed!==true||retryAfter!==0)return closed();
   const menu=clean(await ask('rm_menu_public_v1',{p_slug:value('restaurant')}));
   const {services,...common}=menu,head={...common,ttl:TTL};
   return reply(200,services.length&&menu.revision===revision?{...head,unchanged:true}:{...head,services});
  }catch{return closed()}                               // aucun détail interne, aucun journal
 };
}
