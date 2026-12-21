'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {armInstall,BACKEND,LAB}=require('./browser/rm-release-05-fixture-gate.cjs');
function sample(){
 const runId=randomUUID(), user_id=randomUUID(), id=randomUUID(), edit_version=randomUUID(), picked=[randomUUID(),randomUUID()];
 const actor={role:'fb_admin',active:true,restaurant_id:LAB,user_id};
 const fixture={id,guest_name:'RM05-QA-'+runId,restaurant_id:LAB,edit_version,status:'confirmed',party_size:4,seated_at:null,walkin_type:null};
 const proof={restaurant_id:LAB,user_id,capability:true,reservation_id:id,revision:'fixture-only',proposals:[picked]};
 const request={url:BACKEND+'/rest/v1/rpc/rm_release05_install_v1',method:'POST',
  body:{p_reservation_id:id,p_version:edit_version,p_revision:proof.revision,p_tables:[...picked].reverse()}};
 return {settings:{runId,actor,fixture,proof,picked},request};
}
test('allows only one action for the verified restaurant fixture and chosen tables',()=>{
 const {settings,request}=sample(), permit=armInstall(settings);
 for(const invalid of [{...request,url:request.url+'?x=1'},{...request,url:request.url.replace(BACKEND,'https://unrelated.invalid')},
  {...request,method:'PATCH'},{...request,body:{...request.body,p_reservation_id:randomUUID()}},
  {...request,body:{...request.body,p_version:randomUUID()}},{...request,body:{...request.body,p_revision:'other'}},
  {...request,body:{...request.body,p_tables:[randomUUID()]}},{...request,body:{...request.body,additional:'unexpected'}}]){
  assert.equal(permit(invalid),false);
 }
 assert.equal(permit(request),true);
 assert.equal(permit(request),false);
});
test('refuses to arm for any mismatch of role, lab, marker, fixture, revision proof or table choice',()=>{
 const {settings:s}=sample();
 for(const mutation of [
  {...s,actor:{...s.actor,role:'reception'}},{...s,actor:{...s.actor,restaurant_id:randomUUID()}},
  {...s,fixture:{...s.fixture,guest_name:'not-this-run'}},{...s,fixture:{...s.fixture,restaurant_id:randomUUID()}},
  {...s,fixture:{...s.fixture,status:'seated'}},{...s,fixture:{...s.fixture,seated_at:'fictional'}},
  {...s,proof:{...s.proof,capability:false}},{...s,proof:{...s.proof,user_id:randomUUID()}},
  {...s,proof:{...s.proof,reservation_id:randomUUID()}},{...s,proof:{...s.proof,revision:''}},
  {...s,picked:[randomUUID()]},{...s,picked:[s.picked[0],s.picked[0]]}
 ])assert.throws(()=>armInstall(mutation),/non vérifiée/);
});
