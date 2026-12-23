'use strict';
// Dedicated, synthetic-only PostgreSQL race test. No network, secrets or hosted DB.
const {spawn}=require('node:child_process'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=process.argv[2];if(!root)throw Error('candidate directory required');
const dir=path.join(root,'supabase/proposals/rm-service-rooms');
const contract=fs.readFileSync(path.join(dir,'room-state-contract.PROPOSAL.sql'),'utf8');
const routes=fs.readFileSync(path.join(dir,'room-state-routing.PROPOSAL.sql'),'utf8');
const route=n=>{const prefix='CREATE OR REPLACE FUNCTION private.'+n+'(';const a=routes.indexOf(prefix),b=routes.indexOf('$function$;',a);if(a<0||b<a)throw Error('missing exact route '+n);return routes.slice(a,b+'$function$;'.length)};
const A='38400000-0000-4000-8000-000000000001',R='38400000-0000-4000-8000-000000000011',T='38400000-0000-4000-8000-000000000021',U='38400000-0000-4000-8000-000000000031';
const fixture=`create role anon;create role authenticated;create role service_role;create schema auth;create schema private;
create function auth.uid() returns uuid language sql stable as $$select '${U}'::uuid$$;
create function private.staff_restaurant() returns uuid language sql stable as $$select '${A}'::uuid$$;
create function private.current_staff_role() returns text language sql stable as $$select 'fb_admin'::text$$;
create function private.rm012_now() returns timestamptz language sql volatile as $$select clock_timestamp()$$;
create function private.lock_restaurant_mutation_v1() returns uuid language plpgsql as $$begin perform pg_advisory_xact_lock(hashtextextended('restaurant-mutation-v1:'||private.staff_restaurant()::text,0));return private.staff_restaurant();end$$;
create function private.validate_booking_identity_v1(text,text) returns void language plpgsql as $$begin return;end$$;
create table public.restaurant_service_changes(restaurant_id uuid primary key,revision bigint not null default 1);
create function private.rm012_sync_api() returns jsonb language sql as $$select jsonb_build_object('revision',coalesce((select revision::text from public.restaurant_service_changes where restaurant_id=private.staff_restaurant()),'0'))$$;
create function private.signal_restaurant_change() returns trigger language plpgsql as $$begin insert into public.restaurant_service_changes values(coalesce(new.restaurant_id,old.restaurant_id),1) on conflict(restaurant_id) do update set revision=public.restaurant_service_changes.revision+1;return null;end$$;
create table public.restaurant_hours(restaurant_id uuid primary key,weekly_schedule jsonb,duration integer,lunch_enabled bool,lunch_start time,lunch_end time,dinner_enabled bool,dinner_start time,dinner_end time,saturday_lunch_closed bool,sunday_lunch_closed bool);
create table public.service_closures(restaurant_id uuid,service_date date);
create table public.restaurant_rooms(id uuid primary key,restaurant_id uuid,active bool,unique(restaurant_id,id));
create table public.restaurant_tables(id uuid primary key,restaurant_id uuid,room_id uuid,active bool,seats integer);
create table public.reservations(id uuid primary key default gen_random_uuid(),restaurant_id uuid default '${A}',guest_name text,hotel_room text,party_size integer,starts_at timestamptz,ends_at timestamptz,notes text,created_by uuid,status text default 'confirmed');
create table public.reservation_tables(restaurant_id uuid default '${A}',reservation_id uuid,table_id uuid);
create table public.table_holds(id uuid primary key default gen_random_uuid(),restaurant_id uuid default '${A}',table_id uuid,held_by uuid,starts_at timestamptz,ends_at timestamptz,expires_at timestamptz,created_at timestamptz default clock_timestamp());
create table private.rm_release05_capacity_commitments(reservation_id uuid,kind text);
create function private.ranked_booking_sets(uuid,uuid[],integer,timestamptz,timestamptz) returns table(ids uuid[]) language sql as $$select array['${T}'::uuid]$$;
insert into public.restaurant_hours values('${A}',null,90,true,'12:00','14:30',true,'19:00','21:30',false,false);
insert into public.restaurant_rooms values('${R}','${A}',true);
insert into public.restaurant_tables values('${T}','${A}','${R}',true,4);`;
const day="((now() at time zone 'Europe/Paris')::date + 1)",start="(("+day+"+time '19:00') at time zone 'Europe/Paris')",end="("+start+"+interval '90 minutes')";
const close=`select private.rm384_set_room_state_v1(${day},'dinner','${R}','closed','0');`;
const hold=`select private.acquire_table_hold('${T}',${start},${end});`;
const confirm=`select private.confirm_reservation('QA fictif',null,2,${start},${end},array['${T}'::uuid],null);`;
const clear='truncate private.rm384_room_states,public.reservation_tables,public.reservations,public.table_holds,public.restaurant_service_changes;';
if(process.env.RM395_FIXTURE_EXPORT==='1'){console.log(JSON.stringify({fixture,contract,holdRoute:route('acquire_table_hold'),confirmRoute:route('confirm_reservation'),close,hold,confirm,clear}));process.exit(0)}
const image='postgres:17-bookworm@sha256:665dc7b37ac52a17e298511414c21d23ffa4e6a6ef6225b3e5d59c7afb35e994',name='rm395-native-'+process.pid;
const env={...process.env};for(const k of ['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH'])delete env[k];
const dockerArgs=a=>['--host=unix:///var/run/docker.sock',...a];
function run(a,sql=''){return new Promise((resolve,reject)=>{let out='',err='';const p=spawn('docker',dockerArgs(a),{env});const timer=setTimeout(()=>{p.kill();reject(Error('bounded Docker timeout'))},45000);p.stdout.on('data',x=>out+=x);p.stderr.on('data',x=>err+=x);p.on('error',reject);p.on('close',code=>{clearTimeout(timer);resolve({code,out,err})});p.stdin.end(sql)})}
const args=['exec','-i',name,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-U','postgres','-d','rm395'];
const sql=s=>run(args,s),ok=async s=>{const r=await sql(s);assert.equal(r.code,0,r.err);return r.out.trim()};
const waiter=ms=>new Promise(r=>setTimeout(r,ms));
async function first(s){const p=spawn('docker',dockerArgs(args),{env});let out='',err='';p.stdout.on('data',x=>out+=x);p.stderr.on('data',x=>err+=x);
const exit=new Promise((resolve,reject)=>{p.on('error',reject);p.on('close',code=>resolve({code,out,err}))});
p.stdin.write("begin;set local statement_timeout='30s';"+s+"\n\\echo RM395_FIRST_READY\n");
for(let i=0;i<100&&!out.includes('RM395_FIRST_READY');i++)await waiter(100);
if(!out.includes('RM395_FIRST_READY')){p.kill();throw Error('first transaction did not acquire lock: '+err)}
return async()=>{p.stdin.end('commit;\n');const r=await exit;assert.equal(r.code,0,r.err)};
}
async function race(firstSQL,secondSQL,detail){
const release=await first(firstSQL);
const second=sql("set application_name='rm395-second';set statement_timeout='30s';"+secondSQL);
try{let blocked=false;for(let i=0;i<100&&!blocked;i++){blocked=(await ok("select count(*) from pg_stat_activity where application_name='rm395-second' and wait_event_type='Lock' and wait_event='advisory'"))==='1';if(!blocked)await waiter(100)}
assert.equal(blocked,true,'second transaction must actually wait on the common advisory lock');
}finally{await release()}
const r=await second;assert.notEqual(r.code,0,'second transaction must be denied');assert.match(r.err,new RegExp(detail));}
(async()=>{try{let r=await run(['run','-d','--name',name,'--network','none','--tmpfs','/var/lib/postgresql/data:rw','-e','POSTGRES_HOST_AUTH_METHOD=trust','-e','POSTGRES_DB=rm395',image]);assert.equal(r.code,0,r.err);
let ready=false;for(let i=0;i<100&&!ready;i++){const logs=await run(['logs',name]);if((logs.out+logs.err).includes('PostgreSQL init process complete; ready for start up.')){r=await sql('select 1');ready=r.code===0&&r.out.trim()==='1'}if(!ready)await waiter(100)}assert.equal(ready,true);
await ok(fixture+contract+route('acquire_table_hold')+route('confirm_reservation'));
await race(hold+confirm,close,'ROOM_COMMITMENTS');
assert.equal(await ok("select count(*) from public.reservations where status='confirmed'"),'1');assert.equal(await ok('select count(*) from private.rm384_room_states'),'0');console.log('PASS reservation wins, concurrent closure rejected');
await ok(clear);
await race(close,hold,'ROOM_UNAVAILABLE');
assert.equal(await ok("select count(*) from private.rm384_room_states where state='closed'"),'1');assert.equal(await ok('select count(*) from public.table_holds'),'0');console.log('PASS closure wins, concurrent hold rejected');
}finally{await run(['rm','-f',name])}})().catch(e=>{console.error(e.message);process.exitCode=1});
