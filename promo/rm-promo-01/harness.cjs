'use strict';
// RM-PROMO-01 — harnais de capture isolé : serveur statique local, Supabase simulé en mémoire,
// données entièrement fictives (dérivées de tests/fixtures/rm-ops-05.cjs). Aucun accès réseau externe.
const fs=require('node:fs'),http=require('node:http'),path=require('node:path');
const {chromium}=require('playwright');
const ops05=require('../../tests/fixtures/rm-ops-05.cjs');
const root=path.resolve(__dirname,'../..');
const tenant='promo-fictif-a';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');

// Noms fictifs lisibles à l'écran (aucune personne réelle visée).
const NAMES={
 'T2 premier fictif':'Famille Arnaud','T2 second fictif':'M. Delorme','Prioritaire fictif':'Mme Valette',
 'Permutation fictive':'M. et Mme Roux','Retard fictif':'Groupe Perrin','Arrivé fictif':'Mme Garnier',
 'Installé en retard fictif':'M. Fabre','Passage installé fictif':'Passage · comptoir','Réservation future T6':'Mme Leclerc',
 'Limite exacte T7':'M. Barbier','Départ déclaré T8':'Famille Lemoine','Fusion prévue fictive':'Anniversaire Morel',
 'Arrivée simultanée A':'M. Caron','Arrivée simultanée B':'Mme Renaud','Destination après départ fictif':'M. Fleury'
};
const FIRST=['Mme Aubert','M. Benoît','Mme Colin','M. Dumont','Mme Étienne','M. Faure','Mme Gautier','M. Hubert','Mme Jacob',
 'M. Lacroix','Mme Marchand','M. Noël','Mme Olivier','M. Picard','Mme Rey','M. Schmitt','Mme Tessier','M. Vidal','Mme Weber',
 'M. Adam','Mme Blanc','M. Chevalier','Mme Denis','M. Giraud','Mme Huet'];
function service(){
 const s=ops05.service();let k=0;
 for(const row of s.reservations){
  if(NAMES[row.client])row.client=NAMES[row.client];
  else if(row.client.startsWith('Vague fictive'))row.client=FIRST[k++%FIRST.length];
 }
 return s;
}

const state={ops:null,calls:[],floorHead:null,ranks:new Map(),templates:[],writes:[]};
function reset(){state.ops=service();state.calls=[];state.floorHead=null;state.ranks=new Map();state.templates=[];}

const bridge=`
const T=()=>window.__promoTenant;
export async function requireStaff(){return {user:{id:T()+'-user'},profile:{role:window.__promoRole,active:true,display_name:'Équipe démo',restaurant_id:T()}}}
export async function loadSharedService(){return window.__promoSnapshot(T())}
export async function subscribeSharedService(onSnapshot,onError,onConnection){const apply=async()=>onSnapshot(await loadSharedService());window.addEventListener('fixture:push',apply);onConnection(true);await apply();return ()=>{}}
function query(table){const keys={};const q={then:(yes,no)=>window.__promoQuery(table,keys).then(yes,no)};
 for(const name of ['select','order','limit','range','in','is','gte','lte'])q[name]=()=>q;
 q.eq=(k,v)=>{keys[k]=v;return q};q.single=q.maybeSingle=()=>({then:(yes,no)=>window.__promoQuery(table,keys,true).then(yes,no)});return q}
export const supabase={from:query,rpc:async(name,args)=>window.__promoRpc(name,args),
 auth:{getUser:async()=>({data:{user:{id:T()+'-user'}}}),signOut:async()=>({error:null})},removeChannel:async()=>{},channel:()=>({on(){return this},subscribe(){return this}})};`;

let seq=0;
function snapshot(t){const snap=ops05.connectedSnapshot(state.ops,t,++seq);
 snap.capabilities.express_operations=1;snap.capabilities.quick_release=1;return snap;}
function query(table,keys,single){
 if(table==='restaurants')return {data:single?{name:'Le Jardin · démo'}:[{name:'Le Jardin · démo'}],error:null};
 if(table==='live_floor_layouts')return {data:single?state.floorHead:(state.floorHead?[state.floorHead]:[]),error:null};
 if(table==='live_floor_service_ranks'){const r=state.ranks.get(keys.service_day+':'+keys.service_key)??null;return {data:single?r:(r?[r]:[]),error:null};}
 if(table==='live_floor_rank_templates')return {data:state.templates,error:null};
 return {data:single?null:[],error:null};
}
function rpc(name,args){
 state.calls.push(name);
 if(name==='booking_draft_v3')return {data:{tables:[],holds:[],seconds:180},error:null};
 if(name==='save_live_floor_draft_v1'){state.floorHead??={restaurant_id:tenant,draft_version:0,published_version:0,published:null};
  state.floorHead.draft=args.p_payload;return {data:++state.floorHead.draft_version,error:null};}
 if(name==='publish_live_floor_v1'){state.floorHead.published=state.floorHead.draft;return {data:++state.floorHead.published_version,error:null};}
 if(name==='save_live_floor_ranks_v1'){const key=args.p_day+':'+args.p_service,rev=state.ranks.get(key)?.revision??0;
  state.ranks.set(key,{revision:rev+1,sections:args.p_sections});return {data:rev+1,error:null};}
 if(name==='create_live_floor_rank_template_v1'){state.templates.push({name:args.p_name,sections:args.p_sections});return {data:null,error:null};}
 if(name==='express_placement_v3'||name==='express_named_walkin_v1'){
  const a=name==='express_placement_v3'?args:{p_revision:args.p_revision,p_tables:args.p_tables,p_mode:'walk-in',p_changes:[],p_walkin:{guests:args.p_guests,name:args.p_name||'Passage'}};
  const number=u=>Number(u.slice(-12))-100;
  for(const move of a.p_changes||[]){const row=state.ops.reservations.find(i=>i.id===move.id);row.tables=[number(move.to_table)];}
  if(a.p_mode==='reassign')return {data:{seated:false},error:null};
  if(a.p_mode==='walk-in'){const rid=id(3090+state.calls.length),seatedAt=new Date(ops05.clock).toISOString();
   state.ops.reservations.push({id:rid,date:ops05.date,time:'20:00',duration:90,status:'seated',seatedAt,walkIn:true,
    client:a.p_walkin.name,hotelRoom:'',guests:a.p_walkin.guests,tables:a.p_tables.map(number)});
   return {data:{status:'seated',reservation_id:rid},error:null};}
  const row=state.ops.reservations.find(i=>i.id===a.p_target);row.status='seated';row.tables=a.p_tables.map(number);
  row.seatedAt=new Date(ops05.clock).toISOString();return {data:{seated_at:row.seatedAt},error:null};
 }
 if(name==='quick_release_v1'){const row=state.ops.reservations.find(i=>i.id===args.p_reservation_id);
  row.status=args.p_undo?'seated':'released';return {data:id(9000+state.calls.length),error:null};}
 state.writes.push(name);return {data:null,error:{message:'Action non simulée dans la démo : '+name}};
}

const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.json':'application/json','.webmanifest':'application/manifest+json','.woff2':'font/woff2'};
let origin,server,browser;
const errors=[],external=[];
async function start(){
 server=http.createServer((req,res)=>{
  let file=decodeURIComponent(new URL(req.url,'http://localhost').pathname).slice(1);
  if(file===''||file.endsWith('/'))file+='index.html';
  if(req.method!=='GET'||file.split('/').some(p=>p.startsWith('.')))return res.writeHead(404).end();
  if(file==='supabase-service-bridge.js')return res.writeHead(200,{'Content-Type':'text/javascript'}).end(bridge);
  fs.readFile(path.join(root,file),(e,v)=>e?res.writeHead(404).end():res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'}).end(v));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch();
 return {origin,browser};
}
async function stop(){await browser?.close();server?.close();}
async function newContext({width,height,touch=width<1100,mobile=width<700,scale=1,fullscreen=true}){
 const ctx=await browser.newContext({viewport:{width,height},deviceScaleFactor:scale,serviceWorkers:'block',hasTouch:touch,isMobile:mobile,
  timezoneId:'Europe/Paris',locale:'fr-FR'});
 await ctx.route('**/*',route=>{const u=new URL(route.request().url());
  if(u.origin!==origin||route.request().method()!=='GET'){external.push(u.href);return route.abort();}return route.continue();});
 await ctx.routeWebSocket('**/*',ws=>ws.close());
 if(!fullscreen)await ctx.addInitScript(()=>Object.defineProperty(document,'fullscreenEnabled',{value:false}));
 return ctx;
}
async function appPage(ctx,{role='fb_admin',hash='#live-floor'}={}){
 const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(({role,tenant})=>{window.__promoRole=role;window.__promoTenant=tenant;
  try{localStorage.setItem('restomanager-tour-seen','1')}catch{}},{role,tenant});
 await page.exposeFunction('__promoSnapshot',snapshot);
 await page.exposeFunction('__promoQuery',(t,k,s)=>query(t,k,s));
 await page.exposeFunction('__promoRpc',rpc);
 await page.clock.setFixedTime(new Date(ops05.clock));
 await page.goto(origin+'/v3-connected.html'+hash);
 await page.waitForFunction(()=>window.RestoSharedDataLoaded===true&&!!window.RestoPlacement);
 const welcome=page.locator('#restoTourWelcome');
 if(await welcome.isVisible().catch(()=>false)&&await welcome.getAttribute('inert')===null)
  await page.getByRole('button',{name:'Plus tard',exact:true}).click();
 return page;
}
module.exports={start,stop,newContext,appPage,reset,state,errors,external,root,ops05,id,get origin(){return origin}};
