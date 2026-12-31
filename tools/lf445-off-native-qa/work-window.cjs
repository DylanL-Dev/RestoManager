'use strict';
// Monotonic browser-step budget + wall-clock lease, never extend either.
// Positive work budget excludes a full minute for cleanup.
const STEP_WORK_MS=14*60*1000,CLEANUP_RESERVE_MS=60*1000;
function remainingWork({elapsedMs,nowMs,leaseUntilMs}){
 if(!Number.isFinite(elapsedMs)||elapsedMs<0||!Number.isSafeInteger(nowMs)||!Number.isSafeInteger(leaseUntilMs))throw Error('invalid work clock or lease');
 const remaining=Math.floor(Math.min(STEP_WORK_MS-elapsedMs,leaseUntilMs-nowMs-CLEANUP_RESERVE_MS));
 if(remaining<=0)throw Error('protected work deadline/cleanup reserve reached');
 return remaining;
}
module.exports={remainingWork,STEP_WORK_MS,CLEANUP_RESERVE_MS};
