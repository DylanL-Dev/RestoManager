'use strict';
const {LAB}=require('./rm-release-05-fixture-gate.cjs');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const matches=(row,key)=>row!==null&&typeof row==='object'&&Object.entries(key).every(([k,v])=>row[k]===v);

// The adapter must look up by exact ID and return null only on a successful
// empty response. removeExact must compare all three fields atomically server-side.
async function withOwnedFixture({runId,rowId,create,read,removeExact,exercise}={}){
 if(typeof runId!=='string'||typeof rowId!=='string'||!uuid.test(runId)||!uuid.test(rowId)||runId===rowId)
  throw Error('Identifiants QA invalides');
 const key=Object.freeze({id:rowId,restaurant_id:LAB,guest_name:'RM05-QA-'+runId});
 if(await read(rowId)!==null)throw Error('Dossier QA déjà présent ou lecture non concluante');
 try{
  await create(key);
  const created=await read(rowId);
  if(!matches(created,key))throw Error('Création QA non confirmée');
  return await exercise(created);
 }finally{
  try{
   const candidate=await read(rowId);
   if(candidate!==null){
    if(!matches(candidate,key))throw Error();
    // A server-side commit can precede a transport error: re-read regardless.
    try{await removeExact(key);}catch{}
    if(await read(rowId)!==null)throw Error();
   }
  }catch{throw Error('Nettoyage QA non confirmé ; aucune suppression élargie');}
 }
}
module.exports={withOwnedFixture};
