// Offline transform only. No DB access, no migration execution. Before the
// full-release bundle may include this route, obtain the exact live DEV
// pg_get_functiondef + owner/ACL/OID metadata through the approved preflight.
import {createHash} from 'node:crypto';
const anchor="'ok',true,'at',p_at,'service',jsonb_build_object(";
const call="'ok',true,'at',p_at,'room_states',private.rm384_employee_room_projection_v1(p_post,p_token,p_at),'service',jsonb_build_object(";
export const definitionDigest=value=>createHash('sha256').update(value,'utf8').digest('hex');
export function prepareEmployeeSnapshotRaccord({definition,verifiedDigest}){
 if(typeof definition!=='string'||!/^create\s+or\s+replace\s+function\s+employee_isolation_private\.snapshot_at\s*\(\s*p_post bytea,\s*p_token bytea,\s*p_at timestamp(?:tz| with time zone)\s*\)/i.test(definition))throw Error('SNAPSHOT_SIGNATURE_CHANGED');
 if(typeof verifiedDigest!=='string'||definitionDigest(definition)!==verifiedDigest)throw Error('SNAPSHOT_DEFINITION_CHANGED');
 if(definition.includes('rm384_employee_room_projection_v1')||definition.includes("'room_states'"))throw Error('ALREADY_ROUTED');
 if(definition.split(anchor).length!==2||!definition.includes('employee_isolation_private.work_scope(p_post,p_token,p_at)')||!definition.includes('employee_isolation_private.scoped_tables(s.restaurant_id,s.section)'))throw Error('SNAPSHOT_ANCHOR_CHANGED');
 const after=definition.replace(anchor,call);
 return Object.freeze({before:definition,after,beforeDigest:verifiedDigest,afterDigest:definitionDigest(after)});
}
