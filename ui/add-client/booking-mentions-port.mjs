// Initial mentions only: after receipt of the actual booking UUID, and no fabricated persistence.
// Uses the same private, versioned RPC contract as Reception; never overwrites an existing edit.
import {toStorage} from '../live-floor/lf-guest-mentions.mjs?v=rm05b-lf382-mentions2';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=()=>new Error('Les mentions de cette réservation restent à vérifier.');
const equal=(a,b)=>a===b||!!a&&!!b&&typeof a==='object'&&typeof b==='object'&&!Array.isArray(a)&&!Array.isArray(b)&&Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>Object.hasOwn(b,k)&&a[k]===b[k]);
export function createBookingMentionsPort({rpc,ownerValid}){
 if(typeof rpc!=='function'||typeof ownerValid!=='function')throw new TypeError('Guarded mentions port required');
 let available=false, probing=null;
 async function call(name,args){
  if(!ownerValid())throw fail();
  const response=await rpc(name,args);
  if(!ownerValid()||!response||response.error)throw fail();
  return response.data;
 }
 async function load(id){
  const rows=await call('guest_mentions_read_v1',{p_ids:[id]});
  const row=Array.isArray(rows)&&rows.length===1?rows[0]:null;
  if(row?.id!==id||!Number.isSafeInteger(row.revision)||row.revision<0||!Object.hasOwn(row,'mentions'))throw fail();
  return row;
 }
 const proved=(row,id,intent)=>row?.id===id&&row.revision===1&&equal(row.mentions,intent);
 return Object.freeze({
  get available(){return available&&ownerValid();},
  probe(){return probing??=call('guest_mentions_read_v1',{p_ids:[]}).then(data=>{available=Array.isArray(data)&&data.length===0&&ownerValid();return available;},()=>false);},
  async write(id,mentions){
   const intent=toStorage(mentions);
   if(!available||!ownerValid()||typeof id!=='string'||!UUID.test(id)||!intent)throw fail();
   const row=await load(id);
   if(proved(row,id,intent))return;
   if(row.revision!==0||row.mentions!==null)throw fail();
   try{
    const receipt=await call('guest_mentions_write_v1',{p_id:id,p_revision:0,p_mentions:intent});
    if(proved(receipt,id,intent))return;
   }catch{/* Unknown response: read once, never retry a write. */}
   if(proved(await load(id),id,intent))return;
   throw fail();
  }
 });
}
