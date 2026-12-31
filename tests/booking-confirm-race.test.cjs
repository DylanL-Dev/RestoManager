'use strict';
// Une synchronisation pendant la confirmation ne doit ni annuler la réservation, ni la présenter comme « déjà enregistrée ».
// Réponses du serveur simulées, dans un ordre imposé : aucun minuteur, aucune donnée réelle.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const errors=require('../resto-errors.js');
const source=fs.readFileSync(require.resolve('../booking-draft.js'),'utf8').replace(/^import[^\n]+\n/,'').replace('export function','(function')+')';
const BOOKING='aa000000-0000-4000-8000-000000000001';
const STORE='restomanager_pending_booking_v1';
const settle=async()=>{for(let i=0;i<20;i++)await new Promise(resolve=>setImmediate(resolve))};
/** Serveur : une clé par opération, l'état fait foi. Chaque réponse attend answer(action). */
function server(){
 const operations=new Map(),bookings=[],waiting=[],calls=[];
 const apply={
  hold:key=>{operations.set(key,'pending');return {data:{tables:['table-a'],holds:['hold-'+key],seconds:180}}},
  confirm:key=>{
   if(operations.get(key)==='pending'){operations.set(key,'committed');bookings.push(key)}
   return operations.get(key)==='committed'?{data:{state:'committed',reservation_id:BOOKING}}:{error:{code:'RM001',message:'expired'}}},
  release:key=>{if(operations.get(key)==='committed')return {data:{state:'committed'}};operations.set(key,'expired');return {data:{state:'released'}}},
  status:key=>({data:{state:operations.get(key)||'missing',...(operations.get(key)==='committed'?{reservation_id:BOOKING}:{})}})
 };
 return {operations,bookings,calls,count:action=>calls.filter(c=>c===action).length,waiting,
  rpc(name,args){
   const action=name==='booking_draft_status_v1'?'status':args.p_action;calls.push(action);
   if(action==='hold')return Promise.resolve(apply.hold(args.p_key));
   return new Promise((resolve,reject)=>waiting.push({action,key:args.p_key,run:()=>apply[action](args.p_key),resolve,reject}));
  },
  /** Le serveur traite la demande maintenant ; la réponse part tout de suite, plus tard (hold), ou se perd. */
  process(action){const w=waiting.find(x=>x.action===action&&!x.result);assert.ok(w,action+' en attente');w.result=w.run();return w},
  deliver(w){waiting.splice(waiting.indexOf(w),1);w.resolve(w.result)},
  lose(w){waiting.splice(waiting.indexOf(w),1);w.reject(new TypeError('Failed to fetch'))},
  answer(action){const w=this.process(action);this.deliver(w)}
 };
}
function open(backend,storage=new Map()){
 const elements=new Map(),events={},documentEvents={};
 const element=id=>{if(!elements.has(id))elements.set(id,{id,value:'',dataset:{},listeners:{},hidden:false,disabled:false,textContent:'',addEventListener(k,f){this.listeners[k]=f},querySelector(){return element('submit')},reset(){}});return elements.get(id)};
 for(const [id,value] of Object.entries({bookingDate:'2032-11-06',bookingTime:'19:30',bookingGuests:'2',bookingTable:'2'}))element(id).value=value;
 const navigator={onLine:true},document={getElementById:element,visibilityState:'visible',addEventListener(k,f){documentEvents[k]=f}};let uuid=storage.size;
 const window={RestoSupabaseReady:true,RestoErrors:errors,RestoScreens:{current:()=>'reservationForm'},RestoDraftHolds:[],sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},addEventListener(k,f){events[k]=f},dispatchEvent(){}};
 const api=vm.runInNewContext(source,{window,navigator,document,Date,Event,crypto:{randomUUID:()=>'operation-'+ ++uuid},encodeBookingDetails:()=>'',TableStore:{get:()=>({tables:[{id:'table-a',number:2}]})},ReservationEngine:{getDefaultDuration:()=>45},setTimeout:()=>1,clearTimeout(){},setInterval(){}})(backend,(d,t)=>d+'T'+t+':00.000Z');
 const candidate={client:'Invité fictif',type:'exterieur',date:'2032-11-06',time:'19:30',guests:2,notes:'',allergies:''};
 const confirm=()=>{const state={};state.done=api.confirm(candidate).then(receipt=>{state.receipt=receipt;state.verdict='ok'},error=>{state.verdict=error});return state};
 return {api,storage,events,documentEvents,element,navigator,window,candidate,confirm,snapshot:()=>events['restomanager:supabase-snapshot'](),message:()=>element('bookingDraft').hidden?'':element('draftMessage').textContent};
}
function closed(t,backend){
 assert.equal(backend.bookings.length,1,'Un seul enregistrement');assert.equal(backend.count('confirm'),1,'Une seule demande');
 assert.equal(t.api.recoveryState(),null,'Rien à reprendre');assert.equal(t.storage.size,0,'Aucune opération gardée');
 assert.equal(t.message(),'','Aucun message de reprise');assert.equal(t.element('submit').disabled,false,'Saisie suivante possible');
 assert.deepEqual(Array.from(t.candidate.tables),[2]);
}
for(const [trigger,fire] of [['synchronisation',t=>t.snapshot()],['retour au premier plan',t=>t.documentEvents.visibilitychange()]]){
 test(trigger+' avant la réponse, état lu après : réservation confirmée normalement',async()=>{
  const b=server(),t=open(b),c=t.confirm();await settle();
  const answer=b.process('confirm');fire(t);await settle();
  b.deliver(answer);await c.done;assert.equal(c.verdict,'ok');
  b.answer('status');await settle();closed(t,b);assert.equal(b.count('release'),0);
 });
 test(trigger+' avant la réponse, état lu avant : la preuve du serveur suffit, la réponse tardive ne change rien',async()=>{
  const b=server(),t=open(b),c=t.confirm();await settle();
  const answer=b.process('confirm');fire(t);await settle();b.answer('status');await c.done;
  assert.equal(c.verdict,'ok');closed(t,b);b.deliver(answer);await settle();closed(t,b);
 });
 test(trigger+' avant le traitement : l’opération en attente n’est jamais libérée',async()=>{
  const b=server(),t=open(b),c=t.confirm();await settle();
  fire(t);await settle();b.answer('status');await settle();
  assert.equal(b.count('release'),0,'La table reste maintenue');assert.equal(c.verdict,undefined,'Aucun verdict sans preuve');assert.equal(t.message().includes('reste à vérifier'),false);
  b.answer('confirm');await c.done;assert.equal(c.verdict,'ok');closed(t,b);
 });
}
test('plusieurs synchronisations pendant la confirmation : une seule lecture à la fois, une seule réservation',async()=>{
 const b=server(),t=open(b),c=t.confirm();await settle();
 for(let i=0;i<4;i++){t.snapshot();await settle()}
 assert.equal(b.count('status'),1);await assert.rejects(t.api.confirm(t.candidate),/déjà en cours/);
 b.answer('confirm');await c.done;b.answer('status');await settle();assert.equal(c.verdict,'ok');closed(t,b);
});
test('lecture d’état en échec pendant la confirmation : aucun faux message, la réponse décide',async()=>{
 const b=server(),t=open(b),c=t.confirm();await settle();
 t.snapshot();await settle();b.lose(b.process('status'));await settle();
 assert.equal(t.message().includes('reste à vérifier'),false);assert.equal(c.verdict,undefined);
 b.answer('confirm');await c.done;assert.equal(c.verdict,'ok');closed(t,b);
});
test('réponse réellement perdue après enregistrement : retrouvée par sa clé, une seule réservation',async()=>{
 for(const during of [false,true]){
  const b=server(),t=open(b),c=t.confirm();await settle();
  const answer=b.process('confirm');if(during){t.snapshot();await settle()}
  b.lose(answer);await settle();b.answer('status');await c.done;assert.equal(c.verdict,'ok');closed(t,b);
 }
});
test('réponse perdue avant enregistrement, état demandé avant la perte : maintien libéré, saisie à confirmer de nouveau',async()=>{
 const b=server(),t=open(b),c=t.confirm();await settle();
 t.snapshot();await settle();const w=b.waiting.find(x=>x.action==='confirm');b.lose(w);await settle();
 b.answer('status');await settle();b.answer('release');await c.done;
 assert.ok(c.verdict instanceof Error);assert.equal(b.bookings.length,0);assert.equal(t.api.recoveryState(),null);
 assert.match(t.message(),/Aucune réservation confirmée/);
 const retry=t.confirm();await settle();b.answer('confirm');await retry.done;assert.equal(retry.verdict,'ok');
 assert.deepEqual(b.bookings,['operation-2'],'Nouvelle clé seulement après libération prouvée');
});
test('refus du serveur pendant une synchronisation : l’erreur reste une erreur',async()=>{
 const b=server(),t=open(b),c=t.confirm();await settle();b.operations.set('operation-1','expired');
 t.snapshot();await settle();const w=b.process('confirm');w.result={error:{code:'23P01',details:'TABLE_CONFLICT'}};b.deliver(w);await settle();
 b.answer('status');await c.done;assert.equal(c.verdict.code,'23P01');assert.equal(b.bookings.length,0);assert.equal(t.api.recoveryState(),null);
});
test('coupure pendant la confirmation, puis reconnexion : à vérifier, puis retrouvée sans doublon',async()=>{
 const b=server(),t=open(b),c=t.confirm();await settle();
 const answer=b.process('confirm');t.navigator.onLine=false;t.window.RestoSupabaseReady=false;t.events.offline();b.lose(answer);await c.done;
 assert.equal(c.verdict.code,'RESULT_UNKNOWN');assert.equal(t.api.recoveryState(),'confirming');assert.equal(t.element('submit').disabled,true);
 t.navigator.onLine=true;t.window.RestoSupabaseReady=true;t.events.online();t.snapshot();await settle();b.answer('status');await settle();
 assert.equal(t.api.recoveryState(),'committed');assert.match(t.message(),/déjà été enregistrée/);assert.equal(b.bookings.length,1);
 await assert.rejects(t.api.confirm(t.candidate),{code:'RESULT_UNKNOWN'});assert.equal(b.count('confirm'),1);
});
test('page rechargée avant la réponse : reprise conservée, aucune seconde demande',async()=>{
 const b=server(),t=open(b);t.confirm();await settle();b.process('confirm');
 assert.equal(JSON.parse(t.storage.get(STORE)).phase,'confirming');
 const again=open(b,t.storage);await settle();b.answer('status');await settle();
 assert.equal(again.api.recoveryState(),'committed');assert.match(again.message(),/déjà été enregistrée/);assert.equal(b.count('confirm'),1);assert.equal(b.bookings.length,1);
});

test('direct server confirmation carries only the authoritative booking id',async()=>{
 const b=server(),t=open(b),c=t.confirm();await settle();b.answer('confirm');await c.done;
 assert.equal(c.receipt?.id,BOOKING);closed(t,b);
});
test('confirmation proved by same-operation status yields the authoritative id',async()=>{
 const b=server(),t=open(b),c=t.confirm();await settle();const answer=b.process('confirm');t.snapshot();await settle();b.answer('status');await c.done;
 assert.equal(c.receipt?.id,BOOKING);b.deliver(answer);await settle();closed(t,b);
});
test('lost answer recovered by same-operation status yields the authoritative id',async()=>{
 const b=server(),t=open(b),c=t.confirm();await settle();b.lose(b.process('confirm'));await settle();b.answer('status');await c.done;
 assert.equal(c.receipt?.id,BOOKING);closed(t,b);
});
test('malformed or conflicting response ids never authorize follow-up writes',async()=>{
 for(const data of [{booking:'not-uuid'},{booking:BOOKING,reservation_id:'aa000000-0000-4000-8000-000000000002'}]){
  const b=server(),t=open(b),c=t.confirm();await settle();const answer=b.process('confirm');answer.result={data};b.deliver(answer);await c.done;
  assert.equal(c.verdict,'ok');assert.equal(c.receipt?.id,undefined);closed(t,b);
 }
});
