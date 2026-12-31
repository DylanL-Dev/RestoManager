'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {BACKEND}=require('./guard.cjs'),{probePath,isExteriorBlocked,probeContext,exactProbe,probeAttempt,absentProbe}=require('./exterior-off-policy.cjs');
const url=new URL(BACKEND+probePath),context={role:'reception',legacy:false,verified:true},body={p_from:null,p_days:62};
test('exterior operations blocked across methods before OPTIONS',()=>{
 for(const method of ['GET','POST','OPTIONS','PUT','PATCH','DELETE'])for(const name of ['reception_reservations_v2','reception_availability_v2','reception_confirm_booking_v2','reception_exterior_command_v1','reception_manage_exterior_v1'])for(const suffix of ['','?x=1'])assert.equal(isExteriorBlocked(new URL(BACKEND+'/rest/v1/rpc/'+name+suffix),{method}),true);
 assert.equal(isExteriorBlocked(url),false);
});
test('single exact new-Reception v3 read, no legacy/manager/unknown/duplicate',()=>{
 assert.equal(probeContext(url,context),true);assert.equal(exactProbe(body),true);assert.equal(probeAttempt(url,context,'POST',body,0),true);
 for(const ctx of [{...context,role:'fb_admin'},{...context,legacy:true},{...context,verified:false},{...context,role:'employee'},{role:'reception',verified:true}])assert.equal(probeAttempt(url,ctx,'POST',body,0),false);
 for(const u of [new URL(BACKEND+probePath+'?x=1'),new URL('https://example.invalid'+probePath),new URL(BACKEND+'/rest/v1/rpc/reception_reservations_v2')])assert.equal(probeAttempt(u,context,'POST',body,0),false);
 for(const b of [null,[],{}, {p_days:61,p_from:null},{p_days:62,p_from:'2026-12-31'},{p_days:62,p_from:null,x:true},{p_days:'62',p_from:null}])assert.equal(probeAttempt(url,context,'POST',b,0),false);
 for(const method of ['GET','OPTIONS','PATCH'])assert.equal(probeAttempt(url,context,method,body,0),false);
 for(const attempt of [1,2,-1,null,undefined])assert.equal(probeAttempt(url,context,'POST',body,attempt),false);
});
test('only strict 404 missing exact v3, never success/denial/server error',()=>{
 for(const code of ['PGRST202','42883']){const d={code,details:null,hint:null,message:'Could not find function public.reception_reservations_v3'};assert.equal(absentProbe(404,false,d),true);for(const status of [200,400,401,403,500,502,503])assert.equal(absentProbe(status,status===200,d),false);assert.equal(absentProbe(404,true,d),false);}
 const d={code:'PGRST202',details:null,hint:null,message:'Could not find function public.reception_reservations_v3'};
 for(const v of [null,[],{}, {...d,code:'42501'},{...d,message:'undefined internal function'},{...d,details:{}},{...d,unexpected:true},{code:'PGRST202'}])assert.equal(absentProbe(404,false,v),false);
});
