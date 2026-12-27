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
  ? postgres(connectionUrl,{ssl:'verify-full',max:2,prepare:false,connect_timeout:5,idle_timeout:15,debug:false,onnotice:()=>{}})
  : null;

const query = async (call: (tx:postgres.TransactionSql) => PromiseLike<postgres.RowList<postgres.Row[]>>) => {
  if (!sql) throw Error('Disabled');
  return await sql.begin(async tx => {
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
    action(post:string,token:string,action:string,id:string,version:string) {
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
    manage(actor:string,operation:string,id:string|null,name:string|null,rank:string|null,address:string|null,proof:string|null,
      role:string|null) {
      // Requires employee-sessions-v2 (role-aware overload of the v1 contract).
      return query(tx=>tx`select employee_isolation_private.manage(
        ${actor}::uuid,${operation},${id}::uuid,${name},${rank},${address},decode(${proof},'hex'),${role}::text) as result`);
    }
  }
}));
