'use strict';
/* LF-OPS-P0 (#404) — « Je l’accompagne » dans le Coup de feu du Restaurant partagé.
   Données fictives uniquement. Le bouton n’existe que si le serveur annonce le contrat
   express_claim_v1 ; aucun Set local ne sert de verrou. */
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const engine=require('../smart-placement-engine.js');
const {createPlacementGateway}=require('../placement-gateway.js');

const root=path.join(__dirname,'..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
const store=new Map();
globalThis.sessionStorage={getItem:key=>store.get(key)??null,setItem:(key,value)=>store.set(key,String(value))};

const NOW=Date.parse('2026-11-26T19:04:00Z');
const row=(extra={})=>({id:'res-fictive-1',client:'Client fictif',date:'2026-11-26',time:'20:00',duration:90,guests:2,
 status:'confirmed',tables:[21],editVersion:'v1',...extra});
const plan=[21].map(number=>({number,capacity:2,capacityMin:1,roomId:'main'}));

function setup({features={expressService:true,expressServiceV2:true,escortHold:true},online=true,rows=[row()],rpcImpl,role='fb_admin'}={}){
 const state={reservations:rows,tablePlan:plan,holds:[],scope:'["venue-fictif","user-fictif"]',revision:'7'};
 const calls=[];let clock=NOW;
 const gateway=createPlacementGateway({engine,expressOnly:true,now:()=>clock,isOnline:()=>online,getRole:async()=>role,
  tableId:n=>'t'+n,getState:()=>state,serverFeatures:()=>features,refresh:async()=>{},
  rpc:async(name,args)=>{calls.push([name,args]);await new Promise(done=>setTimeout(done,2));return rpcImpl?rpcImpl(name,args,state):null}});
 return {gateway,state,calls,tick:ms=>{clock+=ms;}};
}

test('sans contrat serveur : capacité absente, aucune écriture de prise en charge',async()=>{
 const {gateway,calls}=setup({features:{expressService:true,expressServiceV2:true}});
 assert.equal(gateway.capabilities().escortHold,false);
 assert.equal(gateway.claims(),null);
 await assert.rejects(gateway.claim({reservationId:'res-fictive-1',version:'v1',action:'accompany'}),{code:'CAPABILITY_REQUIRED'});
 assert.equal(await gateway.loadClaims(),null);
 assert.equal(calls.length,0);
});

test('acquisition : un seul appel serveur versionné par dossier, double appui fusionné',async()=>{
 const {gateway,calls}=setup({rpcImpl:(name,args)=>name==='express_claim_v1'?{reservation_id:args.p_reservation_id,status:'claimed'}:{revision:'7',claims:[]}});
 assert.equal(gateway.capabilities().escortHold,true);
 const first=gateway.claim({reservationId:'res-fictive-1',version:'v1',action:'accompany'});
 const second=gateway.claim({reservationId:'res-fictive-1',version:'v1',action:'accompany'});
 assert.equal(first,second);
 assert.deepEqual(await first,{ok:true,reservationId:'res-fictive-1',own:true});
 const writes=calls.filter(([name])=>name==='express_claim_v1');
 assert.equal(writes.length,1);
 assert.equal(writes[0][1].p_version,'v1');
 assert.equal(writes[0][1].p_revision,'7');
 assert.equal(writes[0][1].p_action,'accompany');
 assert.match(writes[0][1].p_device,/^[0-9a-f-]{36}$/);
});

test('refus avant écriture : hors ligne, version périmée, statut installé, rôle non autorisé',async()=>{
 const offline=setup({online:false});
 await assert.rejects(offline.gateway.claim({reservationId:'res-fictive-1',version:'v1',action:'accompany'}),{code:'OFFLINE'});
 const stale=setup();
 await assert.rejects(stale.gateway.claim({reservationId:'res-fictive-1',version:'v0',action:'accompany'}),{code:'STALE'});
 const seated=setup({rows:[row({status:'seated'})]});
 await assert.rejects(seated.gateway.claim({reservationId:'res-fictive-1',version:'v1',action:'accompany'}),{code:'STALE'});
 const reception=setup({role:'reception'});
 await assert.rejects(reception.gateway.claim({reservationId:'res-fictive-1',version:'v1',action:'accompany'}),{code:'FORBIDDEN'});
 for(const item of [offline,stale,seated,reception])assert.equal(item.calls.filter(([name])=>name==='express_claim_v1').length,0);
});

test('concurrence : le refus serveur d’un autre poste remonte sans état local',async()=>{
 const {gateway}=setup({rpcImpl:name=>{
  if(name==='express_claim_v1')throw {code:'40001',details:'CLAIMED_ELSEWHERE',message:'Un autre poste accompagne ce client.'};
  return {revision:'7',claims:[{reservation_id:'res-fictive-1',own:false,holder:'post'}]};
 }});
 await assert.rejects(gateway.claim({reservationId:'res-fictive-1',version:'v1',action:'accompany'}),{code:'CLAIMED_ELSEWHERE'});
 assert.deepEqual({...gateway.claims().get('res-fictive-1')},{own:false,holder:'post'});
});

test('synchronisation : la liste est liée à la révision et relue après expiration',async()=>{
 let served=0;
 const {gateway,state,tick}=setup({rpcImpl:(name,args)=>{served++;return {revision:args.p_revision,claims:[{reservation_id:'res-fictive-1',own:true,holder:'staff'}]}}});
 await gateway.loadClaims();
 assert.equal(gateway.claims().get('res-fictive-1').own,true);
 state.revision='8';
 assert.equal(gateway.claims(),null,'une autre révision rend la prise en charge inconnue');
 await gateway.loadClaims();
 assert.equal(served,2);
 tick(21000);
 assert.equal(gateway.claims(),null,'une prise en charge employé peut expirer sans changement de révision');
 const late=setup({rpcImpl:()=>({revision:'6',claims:[{reservation_id:'res-fictive-1',own:true}]})});
 assert.equal(await late.gateway.loadClaims(),null,'une réponse d’une autre révision est ignorée');
});

test('Coup de feu partagé : bouton serveur seulement, jamais le Set local de la simulation',()=>{
 const source=read('service-v3-express.mjs');
 const live=source.slice(source.indexOf('  if(!demo){\n   if(row.capacityRevisable)'),source.indexOf("   const handoff=button("));
 assert.match(live,/writesAvailable\('escortHold'\)/);
 assert.match(live,/live\.claimOf\(row\.id\)/);
 assert.doesNotMatch(live,/handoffs/);
 assert.doesNotMatch(live,/'handoff'/);
 assert.match(live,/claim===undefined\|\|!canAct\('escortHold'\)/,'prise en charge inconnue, hors ligne ou périmée : bouton inactif');
 assert.match(live,/selectedTable=selectedPlan=null;\n     return;/,'dossier pris par un autre poste : aucune suggestion d’installation');
 const handler=source.slice(source.indexOf("if(action==='live-claim'"),source.indexOf("if(action==='handoff'"));
 assert.match(handler,/!demo&&canAct\('escortHold'\)/);
 assert.match(handler,/active\.claim\(\{reservationId:row\.id,version:row\.editVersion/);
 assert.doesNotMatch(handler,/handoffs/);
});

test('garde Coup de feu désactivé : prise en charge bloquée comme les autres écritures',async()=>{
 const adapter=fs.readFileSync(path.join(root,'placement-express-adapter.mjs'),'utf8');
 assert.match(adapter,/escortHold:false\},\n  claim:draft=>enabled\(\)\?placement\.claim\(draft\):blocked\(\)/);
 assert.match(read('v3-supabase-booking.js'),/escortHold:expressService\(\)&&window\.RestoServiceCapabilities\?\.express_escort_hold===1/);
});

test('proposition SQL : non appliquée, contrat unique et gardes de concurrence',()=>{
 const dir='supabase/proposals/rm-lf-ops-p0-accompagne/';
 const sql=read(dir+'shared-claims-v1.PROPOSAL.sql');
 assert.ok(fs.existsSync(path.join(root,dir,'shared-claims-v1.ROLLBACK.sql')));
 assert.equal(fs.readdirSync(path.join(root,'supabase/migrations')).some(name=>/accompagne|claim/i.test(name)),false,'aucune migration activable');
 assert.match(sql,/employee_isolation_private\.employee_claims/,'réutilise la table de prises en charge existante');
 assert.doesNotMatch(sql,/create table/i,'aucun second verrou métier');
 assert.match(sql,/private\.lock_express_service_v1\(p_revision\)/,'même verrou restaurant et révision que les installations');
 assert.match(sql,/CLAIMED_ELSEWHERE/);
 assert.match(sql,/before update of status on public\.reservations/i,'garde unique pour toutes les installations');
 assert.doesNotMatch(sql,/set status\s*=\s*'arrived'/i,'pas d’étape Arrivé imposée');
 assert.doesNotMatch(sql,/grant[^;]*\bto\s+anon\b/i);
});
