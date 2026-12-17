'use strict';

const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');

module.exports=async function verifyCapacityRealtime(context,waitFor){
 const {root,sql,accounts,day}=context;
 const [restaurant,,reception,otherVenue]=accounts;
 const directory=path.join(root,'supabase/proposals');
 for(const file of [
  'rm-release-05-capacity/capacity-v1.PROPOSAL.sql',
  'rm-release-05-capacity/channels-v1.PROPOSAL.sql',
  'rm-ops-engine/20261126_rm_ops_engine_v4.PROPOSAL.sql',
  'rm-release-05-capacity/first-installation-v1.PROPOSAL.sql'
 ])await sql(fs.readFileSync(path.join(directory,file),'utf8'));

 const module=fs.readFileSync(path.join(root,'service-sync.js'),'utf8');
 const {readRevisionSnapshot}=await import('data:text/javascript;base64,'+Buffer.from(module).toString('base64'));
 const peers=[restaurant,reception,otherVenue].map(account=>({account,observed:[],status:null}));
 for(const peer of peers){
  const {client}=peer.account;
  peer.channel=client.channel('rm05-fixture-'+randomUUID()).on('postgres_changes',
   {event:'*',schema:'public',table:'reservations'},change=>peer.observed.push(change.new)
  ).subscribe(status=>{peer.status=status;console.log('fixture peer '+(peers.indexOf(peer)+1)+' status: '+(['SUBSCRIBED','TIMED_OUT','CLOSED','CHANNEL_ERROR'].includes(status)?status:'unknown'));});
 }
 try{
  await waitFor(()=>peers.every(peer=>peer.status==='SUBSCRIBED'),'RM-RELEASE-05 three authenticated fixture subscriptions');
  await waitFor(async()=>Number(await sql(
   "select count(*) from realtime.subscription where entity='public.reservations'::regclass"
  ))>=peers.length,'RM-RELEASE-05 database subscription registrations');
  const before=await Promise.all(peers.map(({account})=>readRevisionSnapshot(account.client)));
  assert.ok(before.every(state=>!state.capacityFirstInstall),'empty control catalog is disabled');

  // Only the disposable lab tenant is provisioned. The app roles stay read-only.
  await sql(`insert into private.rm_release05_qa_control(restaurant_id,enabled) values('${restaurant.restaurantId}',true)`);
  const enabled=await Promise.all(peers.map(({account})=>readRevisionSnapshot(account.client)));
  assert.deepEqual(enabled.map(state=>state.capacityFirstInstall),[true,true,false]);

  const book=async(account,name)=>{
   const key=randomUUID();
   const hold=await account.client.rpc('booking_draft_v3',{p_key:key,p_action:'hold',p_guests:4,
    p_start:`${day}T19:30:00+01:00`,p_end:`${day}T20:30:00+01:00`});
   assert.ifError(hold.error);
   const request={p_key:key,p_action:'confirm',p_name:name,p_notes:'[RESTOMANAGER:EXTERIEUR]'};
   const confirmation=await account.client.rpc('booking_draft_v3',request);
   assert.ifError(confirmation.error);
   const retry=await account.client.rpc('booking_draft_v3',request);
   assert.ifError(retry.error);
   assert.equal(retry.data.booking,confirmation.data.booking);
   return confirmation.data.booking;
  };

  const id=await book(restaurant,'Client fictif capacité');
  const foreign=await book(otherVenue,'Client fictif témoin');
  try{
   await waitFor(()=>peers.slice(0,2).every(peer=>peer.observed.some(row=>row?.id===id))
    &&peers[2].observed.some(row=>row?.id===foreign),'RM-RELEASE-05 Realtime changes at both roles and foreign control');
  }catch(error){
   throw Error(error.message+' (deliveries per account: '+peers.map(peer=>peer.observed.length).join(', ')+')');
  }
  assert.ok(peers[2].observed.every(row=>row?.id!==id),'foreign subscription never receives the lab booking');
  assert.ok(peers.slice(0,2).every(peer=>peer.observed.every(row=>row?.id!==foreign)),'lab subscriptions never receive foreign bookings');

  const after=await Promise.all(peers.map(({account})=>readRevisionSnapshot(account.client)));
  assert.equal(after[0].revision,after[1].revision);
  for(const [i,state] of after.entries()){
   assert.notEqual(state.revision,before[i].revision);
   const own=state.reservations.filter(row=>row.id===(i<2?id:foreign));
   assert.equal(own.length,1);
   assert.equal(own[0].party_size,4);
   assert.equal(own[0].status,i<2?'confirmed':'reserved');
   assert.deepEqual(state.revisableReservations,i<2?[id]:[]);
  }
  console.log('PASS Auth réel et Realtime local : Restaurant et Réception reçoivent le dossier, même révision et quatre couverts, établissement témoin isolé');
 }catch(error){
  console.log('fixture callback states: '+peers.map(p=>p.status??'none').join(','));
  throw error;
 }finally{
  await Promise.all(peers.map(({account,channel})=>account.client.removeChannel(channel)));
 }
};
