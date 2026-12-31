'use strict';
// Exact public DEV contract, no wider data scope. A closed/past/out-of-service
// slot returns unavailable, with both counts null; it must never become availability.
function validateCapacityProjection(data, starts) {
 const count=x=>Number.isSafeInteger(x)&&x>=0;
 if(!Array.isArray(starts)||starts.length<1||starts.length>8||!Array.isArray(data)||data.length!==starts.length)return false;
 return data.every((r,i)=>{
  if(!r||typeof r!=='object'||Array.isArray(r)||Object.keys(r).sort().join(',')!=='freeSeats,observedAt,openSeats,start,status')return false;
  const start=Date.parse(starts[i]),seen=Date.parse(r.observedAt);
  if(!Number.isFinite(start)||Date.parse(r.start)!==start||!Number.isFinite(seen))return false;
  if(r.status==='known')return count(r.openSeats)&&count(r.freeSeats)&&r.freeSeats<=r.openSeats;
  if(r.status==='unknown')return (r.openSeats===null||count(r.openSeats))&&r.freeSeats===null;
  if(r.status==='unavailable')return r.openSeats===null&&r.freeSeats===null;
  return false;
 });
}
module.exports={validateCapacityProjection};
