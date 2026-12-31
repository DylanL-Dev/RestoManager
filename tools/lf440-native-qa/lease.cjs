'use strict';
const AUTH_FROM=Date.parse('2026-12-31T08:44:54.994Z');
const AUTH_UNTIL=Date.parse('2026-12-31T23:00:00Z');
function assertLease(env=process.env,now=Date.now()){
 const from=Number(env.LF440_QA_LEASE_FROM_MS),until=Number(env.LF440_QA_LEASE_UNTIL_MS);
 if(!/^\d{1,20}$/.test(env.GITHUB_RUN_ID||'')||env.GITHUB_RUN_ATTEMPT!=='1'||env.LF440_QA_LEASE_RUN!==env.GITHUB_RUN_ID+'-1'||
 !/^\d{13}$/.test(env.LF440_QA_LEASE_FROM_MS||'')||!/^\d{13}$/.test(env.LF440_QA_LEASE_UNTIL_MS||'')||
 !Number.isSafeInteger(from)||!Number.isSafeInteger(until)||from<AUTH_FROM||until>AUTH_UNTIL||
 until-from>1200000||until<=from||now<from||now>=until)
 throw Error('LF440 protected run lease missing, mismatched or expired');
 return true;
}
module.exports={assertLease,AUTH_FROM,AUTH_UNTIL};
