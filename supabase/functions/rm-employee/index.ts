import postgres from 'npm:postgres@3.4.7';
import {employeeConfig,employeeHandler} from '../_shared/rm-employee-gateway.mjs';

const env = (name:string) => Deno.env.get(name);
const config = employeeConfig(env,'lykoybacslvmhtzftqsf');
const dsn = env('RM_EMPLOYEE_DATABASE_URL');
const authKey = env('SUPABASE_ANON_KEY');

function connection(value:string|undefined) {
  try {
    const url = new URL(value ?? '');
    if (url.protocol==='postgresql:' && url.username==='rm_employee_gateway_login' &&
        url.hostname==='db.lykoybacslvmhtzftqsf.supabase.co' && url.pathname==='/postgres' &&
        url.password && !url.search && !url.hash && (!url.port || url.port==='5432')) return url.href;
  } catch { /* Treat invalid configuration as disabled. */ }
  return null;
}

const connectionUrl = connection(dsn);
const sql = config && connectionUrl && authKey
  ? postgres(connectionUrl,{ssl:'verify-full',max:1,prepare:false,connect_timeout:5,idle_timeout:1,debug:false,onnotice:()=>{}})
  : null;

// BEGIN LF366 bounded admission
// 53300 is a connection-admission refusal. Never retry after entering the
// transaction callback, where the outcome of an operation may be uncertain.
async function withAdmission<T,U>(begin:(body:(tx:T)=>Promise<U>)=>PromiseLike<U>,
    body:(tx:T)=>Promise<U>, pause:(ms:number)=>PromiseLike<unknown>=ms=>new Promise(resolve=>setTimeout(resolve,ms))):Promise<U> {
  const waits=[250,650,1100];
  for(let attempt=0;;attempt++) {
    let entered=false;
    try {
      return await begin(async tx=>{entered=true;return await body(tx);});
    } catch (error) {
      if(entered || attempt>=waits.length || !error || typeof error!=='object' ||
          !('code' in error) || error.code!=='53300') throw error;
      await pause(waits[attempt]+Math.floor(Math.random()*100));
    }
  }
}
// END LF366 bounded admission

const query = async (call: (tx:postgres.TransactionSql) => PromiseLike<postgres.RowList<postgres.Row[]>>) => {
  if (!sql) throw Error('Disabled');
  return await withAdmission<postgres.TransactionSql,unknown>(body=>sql.begin(body),async tx => {
    await tx`set local role rm_employee_isolation_service`;
    await tx`set local statement_timeout = '4s'`;
    const [row] = await call(tx);
    return row?.result;
  });
};

Deno.serve(employeeHandler({
  config:sql ? config : null,
  managerId:async (authorization:string) => {
    const result = await fetch(config!.project+'/auth/v1/user',{
      headers:{apikey:authKey!,Authorization:authorization},redirect:'error',signal:AbortSignal.timeout(4000)
    });
    if (!result.ok) return null;
    const user = await result.json();
    return user.is_anonymous === true ? null : user.id;
  },
  database:{
    pair(proof:string) {
      return query(tx=>tx`select employee_isolation_private.redeem_post(decode(${proof},'hex')) as result`);
    },
    profiles(post:string) {
      return query(tx=>tx`select employee_isolation_private.list_profiles(decode(${post},'hex')) as result`);
    },
    open(post:string,id:string,proof:string) {
      return query(tx=>tx`select employee_isolation_private.open_session(
        decode(${post},'hex'),${id}::uuid,decode(${proof},'hex')) as result`);
    },
    close(post:string,token:string) {
      return query(tx=>tx`select employee_isolation_private.close_session(decode(${post},'hex'),decode(${token},'hex')) as result`);
    },
    snapshot(post:string,token:string) {
      return query(tx=>tx`select employee_isolation_private.snapshot(decode(${post},'hex'),decode(${token},'hex')) as result`);
    },
    action(post:string,token:string,action:string,id:string|null,version:string|null) {
      return query(tx=>tx`select employee_isolation_private.act(
        decode(${post},'hex'),decode(${token},'hex'),${action},${id}::uuid,${version}::uuid) as result`);
    },
    reassignment(post:string,token:string,id:string,version:string,destination:string|null) {
      return query(tx=>tx`select employee_isolation_private.reassignment(
        decode(${post},'hex'),decode(${token},'hex'),${id}::uuid,${version}::uuid,${destination}::uuid) as result`);
    },
    workPolicy(actor:string,authSession:string,action:string,id:string|null,settings:Record<string,unknown>) {
      return query(tx=>tx`select employee_isolation_private.lf366_manage_work_v1(
        ${actor}::uuid,${authSession}::uuid,${action},${id}::uuid,${JSON.stringify(settings)}::text::jsonb) as result`);
    },
    managerWalkinRead(actor:string,authSession:string) {
      return query(tx=>tx`select employee_isolation_private.lf366_walkin_manager_read_v1(
        ${actor}::uuid,${authSession}::uuid) as result`);
    },
    managerWalkinResolve(actor:string,authSession:string,post:string,command:string,phase:string) {
      return query(tx=>tx`select employee_isolation_private.lf366_walkin_manager_finish_v1(
        ${actor}::uuid,${authSession}::uuid,${post}::uuid,${command}::uuid,${phase}::text) as result`);
    },
    manage(actor:string,operation:string,id:string|null,name:string|null,rank:string|null,address:string|null,proof:string|null,
      role:string|null) {
      // Requires employee-sessions-v2 (role-aware overload of the v1 contract).
      return query(tx=>tx`select employee_isolation_private.manage(
        ${actor}::uuid,${operation},${id}::uuid,${name},${rank},${address},decode(${proof},'hex'),${role}::text) as result`);
    }
  }
}));
