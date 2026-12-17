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
 return require('./browser-tests.cjs')({...context,webSync:async({open})=>{
 const peers=await Promise.all([restaurant,reception,otherVenue].map(async account=>({account,view:await open(account,false,1024)})));
 const eventFor=(peer,id)=>peer.view.realtimeEvents.some(event=>event.type==='INSERT'&&event.id===id);
 const displayed=(peer,id)=>peer.view.page.evaluate(value=>Array.isArray(window.RestoSharedReservations)&&window.RestoSharedReservations.some(row=>row.id===value),id);
 await waitFor(()=>peers.every(peer=>peer.view.realtimeSubscriptions.length>0),'RM-RELEASE-05 three Chromium authenticated fixture subscriptions');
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
  await waitFor(()=>peers.slice(0,2).every(peer=>eventFor(peer,id))&&eventFor(peers[2],foreign),'RM-RELEASE-05 authenticated Chromium realtime insert events');
  await waitFor(async()=>{
   const p=await Promise.all(peers.map((peer,i)=>displayed(peer,i===2?foreign:id)));
   return p.every(Boolean);
  },'RM-RELEASE-05 both Restaurant and Reception screens updated without reload');
  assert.equal(eventFor(peers[2],id),false);
  assert.equal(await displayed(peers[2],id),false);
  for(const peer of peers.slice(0,2)){assert.equal(eventFor(peer,foreign),false);assert.equal(await displayed(peer,foreign),false);}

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
  console.log('PASS_RM05_CHROMIUM_REALTIME: Restaurant and Reception synchronized without reload and foreign establishment isolated');
  return true;
 }});
};
