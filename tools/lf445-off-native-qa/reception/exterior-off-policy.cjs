'use strict';
const {BACKEND}=require('./guard.cjs');
const probePath='/rest/v1/rpc/reception_reservations_v3';
const blocked=new Set(['reception_reservations_v2','reception_availability_v2','reception_confirm_booking_v2','reception_exterior_command_v1','reception_manage_exterior_v1'].map(x=>'/rest/v1/rpc/'+x));
function isExteriorBlocked(u){return u.origin===BACKEND&&blocked.has(u.pathname)}
function probeContext(u,{role,legacy,verified}){return u.origin===BACKEND&&u.pathname===probePath&&!u.search&&role==='reception'&&legacy===false&&verified===true}
function exactProbe(b){return b!==null&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).sort().join(',')==='p_days,p_from'&&b.p_days===62&&b.p_from===null}
function probeAttempt(u,context,method,b,attempts){return method==='POST'&&probeContext(u,context)&&exactProbe(b)&&attempts===0}
function absentProbe(status,ok,data){return status===404&&ok===false&&data!==null&&typeof data==='object'&&!Array.isArray(data)&&Object.keys(data).sort().join(',')==='code,details,hint,message'&&['PGRST202','42883'].includes(data.code)&&typeof data.message==='string'&&data.message.includes('reception_reservations_v3')&&[data.details,data.hint].every(v=>v===null||typeof v==='string')}
module.exports={probePath,isExteriorBlocked,probeContext,exactProbe,probeAttempt,absentProbe};
