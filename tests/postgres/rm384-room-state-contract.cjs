// Isolated PostgreSQL contract: never touches a network database.
// Install PGlite 0.3.14 in a temporary directory, then set RM384_PGLITE_MODULE
// to the absolute path of that temporary package and run this file with Node.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(process.env.RM384_PGLITE_MODULE || '@electric-sql/pglite');
const proposal = path.resolve(__dirname, '../../supabase/proposals/rm-service-rooms/room-state-contract.PROPOSAL.sql');
const A='38400000-0000-4000-8000-000000000001', B='38400000-0000-4000-8000-000000000002';
const R='38400000-0000-4000-8000-000000000011', P='38400000-0000-4000-8000-000000000012', X='38400000-0000-4000-8000-000000000013';
const Q='38400000-0000-4000-8000-000000000022';
const QB='38400000-0000-4000-8000-000000000014';
const weekly = {friday:{lunch:{enabled:true,start:'12:00',end:'14:30'},dinner:{enabled:true,start:'19:00',end:'01:30'}},saturday:{lunch:{enabled:true,start:'12:00',end:'14:30'},dinner:{enabled:true,start:'19:00',end:'21:30'}},sunday:{dinner:{enabled:true,start:'01:00',end:'02:30'}}};
(async()=>{
 const db=new PGlite(); let count=0;
 const check=(actual,expected,name)=>{assert.deepEqual(actual,expected,name); console.log('PASS',++count,name)};
 const scalar=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0]||{})[0];
 const query=async(sql,args=[]) => (await db.query(sql,args)).rows;
 try {
 await db.exec(`create role anon; create role authenticated; create role service_role; create schema private;
 create table public.restaurant_hours(restaurant_id uuid primary key, weekly_schedule jsonb, duration int not null, lunch_enabled bool, lunch_start time,lunch_end time,dinner_enabled bool,dinner_start time,dinner_end time,saturday_lunch_closed bool,sunday_lunch_closed bool);
 create table public.service_closures(restaurant_id uuid,service_date date,primary key(restaurant_id,service_date));
 create table public.restaurant_rooms(id uuid primary key, restaurant_id uuid not null, active bool not null,unique(restaurant_id,id));
 create table public.restaurant_tables(id uuid primary key default gen_random_uuid(),restaurant_id uuid not null,room_id uuid not null,active bool not null,seats int not null,foreign key(restaurant_id,room_id) references public.restaurant_rooms(restaurant_id,id));
 create table public.reservations(id uuid primary key,restaurant_id uuid,starts_at timestamptz,ends_at timestamptz,status text);
 create table public.reservation_tables(restaurant_id uuid,reservation_id uuid,table_id uuid);
 create table public.table_holds(restaurant_id uuid,table_id uuid,starts_at timestamptz,ends_at timestamptz,expires_at timestamptz);
 create table private.rm_release05_capacity_commitments(reservation_id uuid primary key,kind text);`);
 await db.query(`insert into public.restaurant_hours values ($1,$2,90,true,'12:00','14:30',true,'19:00','21:30',false,false),($3,null,90,true,'12:00','14:30',true,'19:00','21:30',true,false)`,[A,JSON.stringify(weekly),B]);
 await db.query(`insert into public.restaurant_rooms values ($1,$2,true),($3,$2,true),($4,$2,false),($5,$6,true)`,[R,A,P,X,QB,B]);
 await db.query(`insert into public.restaurant_tables (restaurant_id,room_id,active,seats) values ($1,$2,true,8),($1,$3,true,10),($1,$3,false,100),($1,$4,true,20),($5,$6,true,4)`,[A,R,P,X,B,QB]);
 // The first execution omits the proposal to establish a genuine failing baseline.
 if (!process.env.RM384_RED) await db.exec(fs.readFileSync(proposal,'utf8'));
 async function window(tenant,stamp){return query(`select service_day::text as day, service_key as key from private.rm384_arrival_window_v1($1,$2)`,[tenant,stamp]);}
 async function capacity(tenant,day,key){return query(`select physical_seats,open_seats from private.rm384_open_capacity_v1($1,$2,$3)`,[tenant,day,key]);}
 const day='2026-12-25';
 check(await window(A,'2026-12-26T00:15:00Z'),[{day,key:'dinner'}],'Friday dinner extends after midnight');
 check(await window(A,'2026-12-26T00:30:59Z'),[{day,key:'dinner'}],'last arrival minute inclusive');
 check(await window(A,'2026-12-26T00:31:00Z'),[],'outside the arrival window');
 check(await window(A,'2026-12-26T11:00:00Z'),[{day:'2026-12-26',key:'lunch'}],'Saturday lunch distinct');
 check(await window(B,'2026-12-26T11:00:00Z'),[],'legacy weekend closure respected');
 check(await window(A,'2026-10-25T01:15:00Z'),[{day:'2026-10-25',key:'dinner'}],'fall-back repeated hour uses later local endpoint');
 check(await window(A,'2026-03-29T00:45:00Z'),[],'nonexistent spring-forward endpoint invalidates window');
 check(await capacity(A,day,'dinner'),[{physical_seats:18,open_seats:18}],'active catalogue only; unconfigured active room defaults open');
 await db.query(`insert into private.rm384_room_states values ($1,$2,'dinner',$3,'reserve')`,[A,day,P]);
 check(await capacity(A,day,'dinner'),[{physical_seats:18,open_seats:8}],'reserve removes only open capacity');
 check(await capacity(A,day,'lunch'),[{physical_seats:18,open_seats:18}],'reserve does not propagate between services');
 check(await capacity(A,'2026-12-26','dinner'),[{physical_seats:18,open_seats:18}],'reserve does not propagate between dates');
 check(await capacity(B,day,'dinner'),[{physical_seats:4,open_seats:4}],'independent tenant');
 await assert.rejects(db.query(`insert into private.rm384_room_states values ($1,$2,'dinner',$3,'closed')`,[B,day,P]),e=>e.code==='23503'); console.log('PASS',++count,'foreign room cannot be linked to another tenant');
 await db.query(`update private.rm384_room_states set state='open' where restaurant_id=$1 and service_day=$2 and room_id=$3`,[A,day,P]);
 check(await capacity(A,day,'dinner'),[{physical_seats:18,open_seats:18}],'explicit opening restores capacity');
 await db.query(`insert into private.rm384_room_states values ($1,$2,'dinner',$3,'closed')`,[A,day,R]);
 check(await capacity(A,day,'dinner'),[{physical_seats:18,open_seats:10}],'closed room capacity excluded');
 await db.query(`update private.rm384_room_states set state='reserve' where restaurant_id=$1 and service_day=$2`,[A,day]);
 check(await capacity(A,day,'dinner'),[{physical_seats:18,open_seats:0}],'all rooms in reserve returns zero');
 const table=await scalar(`select id from public.restaurant_tables where room_id=$1 and active`,[P]);
 const now='2026-12-25T18:00:00Z';
 const blocked=()=>query(`select commitments,held from private.rm384_closure_conflicts_v1($1,$2,'dinner',$3,$4)`,[A,day,P,now]);
 check(await blocked(),[{commitments:false,held:false}],'empty room can be considered for closure');
 await db.query(`insert into public.reservations values ($1,$2,'2026-12-25T20:00:00Z','2026-12-25T21:30:00Z','confirmed')`,[Q,A]);
 check(await blocked(),[{commitments:true,held:false}],'unassigned committed group prevents closure');
 await db.query(`insert into public.reservation_tables values ($1,$2,$3)`,[A,Q,table]);
 check(await blocked(),[{commitments:true,held:false}],'assigned booking protects its room');
 await db.query(`insert into private.rm_release05_capacity_commitments values ($1,'revisable')`,[Q]);
 check(await blocked(),[{commitments:true,held:false}],'revisable assignment does not invent spare capacity');
 await db.query(`delete from private.rm_release05_capacity_commitments where reservation_id=$1`,[Q]);
 await db.query(`update public.reservations set starts_at='2026-12-24T20:00:00Z',ends_at='2026-12-24T21:30:00Z',status='seated' where id=$1`,[Q]);
 check(await blocked(),[{commitments:true,held:false}],'physical occupation protected beyond theoretical end');
 await db.query(`update public.reservations set status='released' where id=$1`,[Q]);
 check(await blocked(),[{commitments:false,held:false}],'released booking no longer blocks');
 await db.query(`insert into public.table_holds values ($1,$2,'2026-12-25T21:00:00Z','2026-12-25T22:30:00Z','2026-12-25T18:10:00Z')`,[A,table]);
 check(await blocked(),[{commitments:false,held:true}],'active hold prevents closure');
 await db.query(`update public.table_holds set expires_at=$1`,[now]);
 check(await blocked(),[{commitments:false,held:false}],'expired hold no longer blocks');
 await db.query(`insert into public.service_closures values ($1,$2)`,[A,day]);
 check(await window(A,'2026-12-26T00:15:00Z'),[],'closed previous service not reopened after midnight');
 check(await capacity(A,day,'dinner'),[],'closed service has no window not fabricated capacity');
 check(await scalar(`select relrowsecurity from pg_class where oid='private.rm384_room_states'::regclass`),true,'RLS enabled on private state');
 for (const role of ['anon','authenticated','service_role']){
  check(await scalar(`select has_table_privilege($1,'private.rm384_room_states','SELECT,INSERT,UPDATE,DELETE')`,[role]),false,role+' no direct access');
  check(await scalar(`select has_function_privilege($1,'private.rm384_open_capacity_v1(uuid,date,text)','EXECUTE')`,[role]),false,role+' no execution');
  check(await scalar(`select has_function_privilege($1,'private.rm384_closure_conflicts_v1(uuid,date,text,uuid,timestamptz)','EXECUTE')`,[role]),false,role+' no closure inspection');
 }
 const rollback=fs.readFileSync(proposal.replace('.PROPOSAL.sql','.ROLLBACK.sql'),'utf8');
 await assert.rejects(db.exec(rollback),e=>e.message.includes('rollback refused')); await db.exec('rollback');
 check(await scalar(`select count(*)::integer from private.rm384_room_states`),2,'rollback preserves configured states');
 // Only the synthetic in-memory rows are removed here.
 await db.exec('delete from private.rm384_room_states'); await db.exec(rollback);
 check(await scalar(`select to_regclass('private.rm384_room_states')`),null,'empty contract rolls back without cascade');
 check(await scalar(`select count(*)::integer from public.restaurant_rooms`),4,'catalogue preserved by rollback');
 console.log('OK',count,'isolated PostgreSQL checks');
 } finally {await db.close()}
})().catch(err=>{console.error(err.message,err.code||'');process.exitCode=1;});
