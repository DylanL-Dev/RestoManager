'use strict';
const AUTH_FROM=1798725869513;
const AUTH_UNTIL=1798727069512;
function assertLease(env=process.env,now=Date.now()){
 const from=Number(env.LF445_OFF_QA_LEASE_FROM_MS),until=Number(env.LF445_OFF_QA_LEASE_UNTIL_MS);
 if(!Number.isFinite(AUTH_FROM)||!Number.isFinite(AUTH_UNTIL)||AUTH_UNTIL<=AUTH_FROM||!/^\d{1,20}$/.test(env.GITHUB_RUN_ID||'')||env.GITHUB_RUN_ATTEMPT!=='1'||env.LF445_OFF_QA_LEASE_RUN!==env.GITHUB_RUN_ID+'-1'||
 !/^\d{13}$/.test(env.LF445_OFF_QA_LEASE_FROM_MS||'')||!/^\d{13}$/.test(env.LF445_OFF_QA_LEASE_UNTIL_MS||'')||
 !Number.isSafeInteger(from)||!Number.isSafeInteger(until)||from<AUTH_FROM||until>AUTH_UNTIL||
 until-from>1200000||until<=from||now<from||now>=until)
 throw Error('LF445_OFF protected run lease missing, mismatched or expired');
 return true;
}
module.exports={assertLease,AUTH_FROM,AUTH_UNTIL};
