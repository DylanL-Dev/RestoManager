'use strict';

const {armInstall,BACKEND,LAB}=require('./rm-release-05-fixture-gate.cjs');
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const endpoint=BACKEND+'/rest/v1/rpc/rm_release05_install_v1';

// Adapters must use independently authenticated clients on the verified DEV
// project. subscribeExact resolves after SUBSCRIBED and returns a disposer.
async function exerciseSeating({runId,fixture,restaurant,reception,proof,picked,
  subscribeExact,requestInstall,timeoutMs=12000}={}){
 if(reception?.role!=='reception'||reception.active!==true||reception.restaurant_id!==LAB||
   !uuid.test(String(reception.user_id))||reception.user_id===restaurant?.user_id)
  throw Error('Profil Réception QA non vérifié');
 if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000)throw Error('Délai QA invalide');
 const admit=armInstall({runId,actor:restaurant,fixture,proof,picked});
 const body={p_reservation_id:fixture.id,p_revision:proof.revision,p_tables:[...picked],p_version:fixture.edit_version};
 let deliver,stop,timer;
 const event=new Promise(resolve=>{deliver=resolve;});
 try{
  stop=await subscribeExact({id:fixture.id,restaurant_id:LAB},row=>{
   if(row?.id===fixture.id&&row.restaurant_id===LAB&&row.guest_name===fixture.guest_name&&
      row.status==='seated'&&row.party_size===fixture.party_size&&Number.isFinite(Date.parse(row.seated_at)))
    deliver(Date.parse(row.seated_at));
  });
  if(typeof stop!=='function')throw Error('Réception non abonnée');
  if(!admit({url:endpoint,method:'POST',body}))throw Error('Installation fictive bloquée');
  const response=await requestInstall(body);
  const at=Date.parse(response?.seated_at);
  if(!Number.isFinite(at))throw Error('Réponse de l’installation non vérifiable');
  const received=await Promise.race([event,new Promise(resolve=>{timer=setTimeout(()=>resolve(null),timeoutMs);})]);
  if(received!==at)throw Error('Événement temps réel Réception non confirmé');
  return {installed:true,receptionRealtime:true};
 }finally{
  clearTimeout(timer);
  if(typeof stop==='function')await stop();
 }
}
module.exports={exerciseSeating};
