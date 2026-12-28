// #384: isolated Restaurant-manager UI controller; never calculates booking capacity.
// Mount only through the existing authenticated fb_admin shell after full DEV activation.
const ROOM_STATES = Object.freeze(['open','reserve','closed']);
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const REVISION = /^(0|[1-9]\d*)$/;
const keys = new Set(['lunch','dinner']);
const validDay = day => typeof day==='string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day+'T12:00Z')) && new Date(day+'T12:00Z').toISOString().slice(0,10)===day;
function strictProjection(raw){
 if(!raw||typeof raw.revision!=='string'||!REVISION.test(raw.revision)||!Array.isArray(raw.rooms))throw Error('INVALID_PROJECTION');
 const physical=raw.capacity?.physical_seats,open=raw.capacity?.open_seats;
 if(!Number.isSafeInteger(physical)||!Number.isSafeInteger(open)||physical<0||open<0||open>physical)throw Error('INVALID_PROJECTION');
 const seen=new Set();
 const rooms=raw.rooms.map(row=>{
  if(typeof row?.room_id!=='string'||!UUID.test(row.room_id)||seen.has(row.room_id)||!ROOM_STATES.includes(row.state)||typeof row.active!=='boolean'||(!row.active&&row.state!=='closed'))throw Error('INVALID_PROJECTION');
  seen.add(row.room_id);return Object.freeze({id:row.room_id,state:row.state,active:row.active});
 });
 return Object.freeze({revision:raw.revision,capacity:Object.freeze({physicalSeats:physical,openSeats:open}),rooms:Object.freeze(rooms)});
}
// Shared strict parser for consumers of the same #395 RPC (rooms board, arrival basis).
export const parseRoomStates = strictProjection;
const statusFor = error => {
 const code=error?.code,detail=error?.details??error?.detail;
 if(code==='PGRST202'||code==='42883')return ['unavailable','La gestion des salles du service n’est pas encore activée.'];
 if(code==='42501'||code==='401'||code==='403')return ['forbidden','Accès réservé au responsable Restaurant.'];
 if(code==='22023'&&detail==='OUTSIDE_SERVICE')return ['closed','Ce service est fermé ou non configuré.'];
 if(code==='23P01'&&detail==='ROOM_COMMITMENTS')return ['conflict','Des engagements protègent cette salle. Aucun changement appliqué.'];
 if(code==='40001'||code==='PT409'||code==='RM001')return ['stale','Le service a changé. Vérifiez les informations actualisées avant de choisir à nouveau.'];
 return ['error','Le serveur n’a pas confirmé le résultat. Vérifiez la connexion et actualisez.'];
};
export function createRoomManager({rpc,authorized,online=()=>true,onChange=()=>{}}){
 if(typeof rpc!=='function'||typeof authorized!=='function')throw new TypeError('An authenticated API and role check are required');
 let view=Object.freeze({status:'idle',day:null,key:null,data:null,notice:''}),epoch=0,saving=false,disposed=false;
 const emit=patch=>{view=Object.freeze({...view,...patch});if(!disposed)onChange(view);};
 const permitted=()=>!disposed&&authorized()===true&&online()===true;
 function invalidate(){
  if(!permitted()){++epoch;emit({status:authorized()===true?'offline':'forbidden',data:null,notice:authorized()===true?'Hors connexion : aucun changement possible.':'Accès réservé au responsable Restaurant.'});return false;}return true;
 }
 const run=async(name,args)=>{const response=await rpc(name,args);if(response?.error)throw response.error;if(!response||!Object.hasOwn(response,'data'))throw Error('INVALID_RESPONSE');return response.data;};
 async function read({notice=''}={}){
  if(!invalidate())return false;
  if(!view.day||!view.key){emit({status:'idle',data:null,notice:''});return false;}
  const version=++epoch,day=view.day,key=view.key;
  emit({status:'loading',data:null,notice});
  try{
   const raw=await run('rm384_room_states_v1',{p_day:day,p_key:key});
   if(version!==epoch||!invalidate())return false;
   emit({status:'ready',data:strictProjection(raw),notice});return true;
  }catch(error){if(version!==epoch||!invalidate())return false;const [status,msg]=statusFor(error);emit({status,data:null,notice:notice||msg});return false;}
 }
 async function select(day,key){
  if(saving||!validDay(day)||!keys.has(key))return false;
  emit({day,key,data:null,notice:''});return read();
 }
 async function change(id,state){
  if(!invalidate()||saving||view.status!=='ready'||!ROOM_STATES.includes(state)||!view.data)return false;
  const room=view.data.rooms.find(item=>item.id===id);
  if(!room?.active||room.state===state)return false;
  const {day,key,data}=view,version=++epoch;
  saving=true;emit({status:'saving',notice:'Enregistrement en cours…'});
  try{
   const answer=await run('rm384_set_room_state_v1',{p_day:day,p_key:key,p_room:id,p_state:state,p_expected_revision:data.revision});
   if(version!==epoch||!invalidate())return false;
   if(answer?.state!==state||typeof answer.revision!=='string'||!REVISION.test(answer.revision)||typeof answer.changed!=='boolean')throw Error('UNCONFIRMED_WRITE');
   const readBack=await read({notice:'Le serveur a confirmé la modification. Vérifiez le nouvel état.'});
   if(readBack&&view.data.rooms.find(room=>room.id===id)?.state===state){emit({notice:'État de la salle actualisé depuis le serveur.'});return true;}
   emit({notice:'La modification a été confirmée, mais la lecture actuelle diffère ou reste indisponible. Actualisez.'});return false;
  }catch(error){
   if(version!==epoch||!invalidate())return false;
   const [status,notice]=statusFor(error);
   if(status==='forbidden'||status==='unavailable'){emit({status,data:null,notice});return false;}
   // A concurrent mutation or unknown transport outcome is never auto-retried.
   // Obtain authoritative state again without changing the user’s selected service.
   await read({notice});return false;
  }finally{saving=false;}
 }
 return Object.freeze({snapshot:()=>view,select,change,refresh:()=>saving?false:read(),invalidate,destroy:()=>{disposed=true;++epoch;saving=false;view=Object.freeze({status:'idle',day:null,key:null,data:null,notice:''});}});
}

const LABELS=Object.freeze({open:'Ouverte',reserve:'En réserve',closed:'Fermée'});
// Host supplies its existing manager-only catalog and current service identity.
// This module has no global auth, direct table access, or standalone simulation.
export function mountRoomManager(root,{rpc,authorized,online,roomName,initial,subscribeRefresh}){
 if(!root?.ownerDocument||typeof roomName!=='function')throw new TypeError('Manager host catalog is required');
 const d=root.ownerDocument;
 const el=(tag,attrs={},children=[])=>{const n=d.createElement(tag);for(const [k,v] of Object.entries(attrs)){if(k==='text')n.textContent=v;else if(k==='className')n.className=v;else n.setAttribute(k,String(v));}n.append(...children);return n;};
 const day=el('input',{type:'date','aria-label':'Jour du service'}),service=el('select',{'aria-label':'Service'},[el('option',{value:'lunch',text:'Déjeuner'}),el('option',{value:'dinner',text:'Dîner'})]);
 const refresh=el('button',{type:'button',text:'Actualiser'});
 const summary=el('div',{className:'rmRoomCapacity','aria-label':'Capacité physique du service'});
 const message=el('p',{className:'rmRoomMessage',role:'status','aria-live':'polite'});
 const list=el('div',{className:'rmRoomList'});
 const rootView=el('section',{className:'rmRoomManager','aria-labelledby':'rmRoomManagerTitle'},[
  el('h2',{id:'rmRoomManagerTitle',text:'Salles du service'}),el('p',{className:'rmRoomIntro',text:'Ouvrez, fermez ou gardez des salles en réserve pour le service sélectionné. Les engagements existants sont protégés.'}),
  el('div',{className:'rmRoomFilters'},[el('label',{},[el('span',{text:'Jour'}),day]),el('label',{},[el('span',{text:'Service'}),service]),refresh]),summary,message,list]);
 root.replaceChildren(rootView);
 let retainedFocus=null;
 const nameFor=id=>{const name=roomName(id);return typeof name==='string'&&name.trim()?name.trim():null;};
 function render(state){
  // Avoid focus loss on refresh; transfer focus to matching row control when possible.
  const focused=d.activeElement;
  const focusId=list.contains(focused)?focused.closest('[data-room]')?.dataset.room:null;
  if(focusId)retainedFocus={id:focusId,kind:focused.tagName};
  rootView.setAttribute('aria-busy',String(['loading','saving'].includes(state.status)));
  day.value=state.day??'';service.value=state.key??'dinner';
  const blocked=['saving','forbidden','offline'].includes(state.status);
  day.disabled=blocked;service.disabled=blocked;refresh.disabled=blocked||state.status==='loading'||!state.day;
  message.hidden=!state.notice;message.textContent=state.notice;
  summary.replaceChildren();list.replaceChildren();
  if(!state.data){if(!state.notice)message.textContent=state.status==='loading'?'Actualisation des salles…':'Sélectionnez un service.',message.hidden=false;return;}
  summary.append(el('div',{},[el('span',{text:'Places physiques'}),el('strong',{text:String(state.data.capacity.physicalSeats)})]),el('div',{},[el('span',{text:'Places dans les salles ouvertes'}),el('strong',{text:String(state.data.capacity.openSeats)})]));
  if(state.data.rooms.length===0){list.append(el('p',{text:'Aucune salle configurée.'}));return;}
  for(const entry of state.data.rooms){
   const name=nameFor(entry.id);const row=el('article',{className:'rmRoomRow','data-room':entry.id});
   const heading=el('div',{className:'rmRoomRowTitle'},[el('h3',{text:name??'Salle non identifiée'}),el('span',{className:'rmRoomState','data-state':entry.state,text:LABELS[entry.state]+(!entry.active?' · inactive':'')})]);
   const choices=el('select',{'aria-label':`État de ${name??'la salle'}`},ROOM_STATES.map(value=>el('option',{value,text:LABELS[value]})));
   choices.value=entry.state;choices.disabled=state.status!=='ready'||!entry.active||!name;
   const apply=el('button',{type:'button',text:'Appliquer','aria-label':`Appliquer l’état de ${name??'la salle'}`});apply.disabled=true;
   choices.addEventListener('change',()=>{apply.disabled=choices.disabled||choices.value===entry.state;});
   apply.addEventListener('click',()=>{if(!apply.disabled){apply.disabled=true;void manager.change(entry.id,choices.value);}});
   row.append(heading,el('div',{className:'rmRoomActions'},[choices,apply]));list.append(row);
  }
  if(retainedFocus&&state.status==='ready'){const row=[...list.children].find(r=>r.dataset.room===retainedFocus.id);const node=row?.querySelector('select:not([disabled])');if(!d.activeElement||d.activeElement===d.body)node?.focus();retainedFocus=null;}
 }
 const manager=createRoomManager({rpc,authorized,online,onChange:render});
 const choose=()=>{if(day.value&&keys.has(service.value))void manager.select(day.value,service.value);};
 day.addEventListener('change',choose);service.addEventListener('change',choose);refresh.addEventListener('click',()=>void manager.refresh());
 let off=typeof subscribeRefresh==='function'?subscribeRefresh(()=>void manager.refresh()):null;
 if(initial)void manager.select(initial.day,initial.key);else render(manager.snapshot());
 return Object.freeze({refresh:manager.refresh,select:manager.select,invalidate:manager.invalidate,destroy:()=>{if(typeof off==='function')off();off=null;manager.destroy();root.replaceChildren();}});
}
