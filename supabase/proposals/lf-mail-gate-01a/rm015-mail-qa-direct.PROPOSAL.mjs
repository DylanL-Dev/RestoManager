// GATE-01A direct restricted worker transport PROPOSAL ONLY. No driver, DSN, mail, secrets or network.
// The trusted connection factory must create a NEW actual direct login per invocation.
// The driver must expose the PostgreSQL command completion tag as result.command.
// Scope-v7 currently denies this role; an independently reviewed SQL gate is a prerequisite.
const QA_RPC='rm015_mail_qa_v1';
const isUuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const keys=(o,expected)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===expected.slice().sort().join(',');
const canonicalStamp=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(Date.parse(v)).toISOString()===v;
const validEmail=v=>typeof v==='string'&&v.length<=254&&/^[^\s\x00-\x1f\x7f@]+@[^\s\x00-\x1f\x7f@]+$/.test(v);

function checkedAction(name,args){
  if(name!==QA_RPC||!keys(args,['p_action','p_payload']))throw Error('QA RPC not allowed');
  const a=args.p_action,p=args.p_payload;
  const tuple=['scope','id','lease'];
  let allowed=false;
  if(a==='protocol')allowed=keys(p,[]);
  else if(a==='claim')allowed=keys(p,['scope','id','tenantId','requestId','reservationId','version','event','startsAt','expiresAt','email'])&&['scope','id','tenantId','requestId','reservationId'].every(k=>isUuid(p[k]))&&Number.isSafeInteger(p.version)&&p.version>=0&&['confirmed','reminder'].includes(p.event)&&canonicalStamp(p.startsAt)&&canonicalStamp(p.expiresAt)&&validEmail(p.email);
  else if(a==='verify'||a==='ack'||a==='terminal'){
   const extra=a==='ack'?['providerId']:a==='terminal'?['state']:[];
   allowed=keys(p,[...tuple,...extra])&&tuple.every(k=>isUuid(p[k]))&&(a!=='ack'||typeof p.providerId==='string'&&/^o2s-[0-9a-f]{64}$/.test(p.providerId))&&(a!=='terminal'||['failed','uncertain'].includes(p.state));
  }
  if(!allowed)throw Error('QA RPC payload not allowed');

  return [a,JSON.stringify(p)];
}
export const SQL=Object.freeze({
 begin:'BEGIN ISOLATION LEVEL READ COMMITTED',
 identity:`select (
 current_user = session_user and session_user = 'lfqa_worker'
 and current_setting('role',true) = 'none'
 and current_setting('transaction_isolation') = 'read committed'
 and nullif(current_setting('request.jwt.claim.sub',true),'') is null
 and nullif(current_setting('request.jwt.claims',true),'') is null
 and exists(select from pg_catalog.pg_roles r where r.rolname=session_user
   and r.rolcanlogin and not(r.rolsuper or r.rolbypassrls or r.rolinherit or r.rolcreaterole or r.rolcreatedb or r.rolreplication)
   and not exists(select from pg_catalog.pg_auth_members m where m.member=r.oid))
 ) as ok`,
 rpc:'select public.rm015_mail_qa_v1($1::text,$2::jsonb) as result',
 commit:'COMMIT',rollback:'ROLLBACK'
});
const unavailable=()=>({data:null,error:'QA_RPC_UNAVAILABLE'});
const denied=()=>({data:null,error:'QA_RPC_DENIED'});
export function createDirectWorkerRpc({connect}={}){
 if(typeof connect!=='function')throw Error('QA restricted direct connection factory required');
 return async(name,args)=>{
  const values=checkedAction(name,args); // exact former payload guard; deny BEFORE connection
  let client,started=false,committing=false,out=unavailable();
  try{
   client=await connect();
   if(!client||typeof client.query!=='function'||typeof client.end!=='function')throw Error('invalid direct client');
   await client.query(SQL.begin,[]);started=true;
   const identity=await client.query(SQL.identity,[]);
   if(!Array.isArray(identity?.rows)||identity.rows.length!==1||!keys(identity.rows[0],['ok'])||identity.rows[0].ok!==true){
    out=denied();
   }else{
    const result=await client.query(SQL.rpc,values);
    if(!Array.isArray(result?.rows)||result.rows.length!==1||!keys(result.rows[0],['result']))throw Error('invalid QA result envelope');
    committing=true;
    const completion=await client.query(SQL.commit,[]);
    if(completion?.command!=='COMMIT')throw Error('QA commit not confirmed');
    started=false;
    out={data:result.rows[0].result,error:null};
   }
  }catch(e){out=!committing&&e?.code==='42501'?denied():unavailable();}
  finally{
   if(started&&client){try{await client.query(SQL.rollback,[])}catch{out=unavailable()}}
   if(client&&typeof client.end==='function'){try{await client.end()}catch{out=unavailable()}}
  }
  return out; // no retry, fallback, SET ROLE, service key, or generic RPC dispatch
 };
}
