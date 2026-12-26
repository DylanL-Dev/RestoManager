// SQL assembly only. Never executes SQL or connects to an environment.
// This tranche is part of the complete #384 bundle: do not activate it alone.
import {createHash} from 'node:crypto';
import {routes,prepareRoomRouting} from './server-raccord.mjs';
const md5 = value => createHash('md5').update(value).digest('hex');
const literal = value => `'${String(value).replaceAll("'", "''")}'`;

export function routingRecords(definitions) {
 if (!Array.isArray(definitions) || definitions.length !== Object.keys(routes).length) throw Error('RM384 incomplete routes');
 return Object.keys(routes).map(name=>{
  const list=definitions.filter(d=>`${d.schema}.${d.name}`===name);
  if(list.length!==1)throw Error('RM384 missing or duplicate route '+name);
  const d=list[0], candidate=prepareRoomRouting(name,d.definition,d.owner);
  const types=d.args.split(', ').map(arg=>arg.slice(arg.indexOf(' ')+1));
  if(!types.every(type=>/^(uuid(?:\[\])?|integer|text|jsonb|boolean|tstzrange|timestamp with time zone|time without time zone|date)$/.test(type)))throw Error('RM384 signature drift '+name);
  return {name,signature:`${name}(${types.join(',')})`,schema:d.schema,owner:d.owner,original:d.definition,candidate,originalHash:md5(d.definition),candidateHash:md5(candidate)};
 });
}

// CREATE OR REPLACE of an existing function retains its OID, owner and ACL.
// Require the migration executor to possess existing rights; no new roles,
// SET ROLE, temporary grants or permanent grants are introduced by this tranche.
// If the real executor is NOINHERIT, preflight fails without mutating objects.
export function buildRoomRoutingTransaction(definitions,{rollback=false}={}) {
 const records=routingRecords(definitions);
 const entries=records.map(r=>`(${[r.signature,r.schema,r.owner,rollback?r.candidateHash:r.originalHash,rollback?r.originalHash:r.candidateHash].map(literal).join(',')})`).join(',\n ');
 return `-- RM384 ${rollback?'rollback':'forward'} exact routing candidate; only within authorized full bundle.\nbegin;\nset local lock_timeout='3s';\nlock table private.rm384_room_states in share row exclusive mode;\n-- Installing or removing the routing guard cannot silently reinterpret any closed/reserve service.\ndo $rm384_state$ begin\n if exists(select 1 from private.rm384_room_states where state <> 'open') then\n  raise exception 'RM384 ${rollback?'rollback':'activation'} refused: restrictive service state exists' using errcode='55000';\n end if;\nend $rm384_state$;\ncreate temp table rm384_route_preflight on commit drop as\n select v.sig,v.schema_name,v.owner_name,v.before_hash,v.after_hash,p.oid,p.proowner,p.proacl,p.prosecdef,p.proconfig, n.nspacl\n from (values\n ${entries}\n ) as v(sig,schema_name,owner_name,before_hash,after_hash)\n left join pg_catalog.pg_proc p on p.oid=pg_catalog.to_regprocedure(v.sig)\n left join pg_catalog.pg_namespace n on n.oid=p.pronamespace;\ndo $rm384_preflight$ begin\n if exists(select 1 from pg_temp.rm384_route_preflight q where q.oid is null or pg_catalog.pg_get_userbyid(q.proowner) is distinct from q.owner_name or pg_catalog.md5(pg_catalog.pg_get_functiondef(q.oid)) is distinct from q.before_hash) then\n  raise exception 'RM384 route owner, signature or definition drift' using errcode='55000';\n end if;\n if exists(select 1 from pg_temp.rm384_route_preflight q where not pg_catalog.has_schema_privilege(current_user,q.schema_name,'CREATE') or not pg_catalog.pg_has_role(current_user,q.proowner,'USAGE')) then\n  raise exception 'RM384 migration executor lacks existing rights' using errcode='42501';\n end if;\nend $rm384_preflight$;\n\n${records.map(r=>(rollback?r.original:r.candidate).trimEnd()+';').join('\n\n')}\n\ndo $rm384_postflight$ begin\n if exists(select 1 from pg_temp.rm384_route_preflight q left join pg_catalog.pg_proc p on p.oid=pg_catalog.to_regprocedure(q.sig) left join pg_catalog.pg_namespace n on n.oid=p.pronamespace\n  where p.oid is distinct from q.oid or p.proowner is distinct from q.proowner or p.proacl is distinct from q.proacl or p.prosecdef is distinct from q.prosecdef or p.proconfig is distinct from q.proconfig or n.nspacl is distinct from q.nspacl or pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) is distinct from q.after_hash) then\n  raise exception 'RM384 postflight failed: definition or historic rights differ' using errcode='55000';\n end if;\nend $rm384_postflight$;\ncommit;\n`;
}
