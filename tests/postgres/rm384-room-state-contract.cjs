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
 await db.exec(`create role anon; create role authenticated; create role service_role; create role resto_service_writer; create role rm015_public_writer; create role rm_employee_gateway_login; create role rm_employee_isolation_service; create schema private; create schema auth;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('rm384.qa_user',true),'')::uuid$$;
 create function private.staff_restaurant() returns uuid language sql stable as $$select nullif(current_setting('rm384.qa_tenant',true),'')::uuid$$;
 create function private.current_staff_role() returns text language sql stable as $$select nullif(current_setting('rm384.qa_role',true),'')$$;
 create function private.rm012_now() returns timestamptz language sql volatile as $$select '2026-12-25T18:00:00Z'::timestamptz$$;
 create table public.restaurant_service_changes(restaurant_id uuid primary key,revision bigint not null default 1);
 create function private.lock_restaurant_mutation_v1() returns uuid language plpgsql as $$declare rid uuid:=private.staff_restaurant();begin if auth.uid() is null or rid is null or private.current_staff_role() not in ('fb_admin','reception') then raise exception 'forbidden' using errcode='42501';end if;perform pg_advisory_xact_lock(hashtextextended('restaurant-mutation-v1:'||rid::text,0)); return rid;end$$;
 create function private.rm012_sync_api() returns jsonb language sql as $$select jsonb_build_object('revision',coalesce((select revision::text from public.restaurant_service_changes where restaurant_id=private.staff_restaurant()),'0'))$$;
 create function private.signal_restaurant_change() returns trigger language plpgsql security definer as $$begin insert into public.restaurant_service_changes(restaurant_id) values(coalesce(new.restaurant_id,old.restaurant_id)) on conflict(restaurant_id) do update set revision=public.restaurant_service_changes.revision+1;return null;end$$;
 create table public.restaurant_hours(restaurant_id uuid primary key, weekly_schedule jsonb, duration int not null, lunch_enabled bool, lunch_start time,lunch_end time,dinner_enabled bool,dinner_start time,dinner_end time,saturday_lunch_closed bool,sunday_lunch_closed bool,arrival_limit_percent integer default 50);
 create table public.service_closures(restaurant_id uuid,service_date date,primary key(restaurant_id,service_date));
 create table public.restaurant_rooms(id uuid primary key, restaurant_id uuid not null, active bool not null,unique(restaurant_id,id));
 create table public.restaurant_tables(id uuid primary key default gen_random_uuid(),restaurant_id uuid not null,room_id uuid not null,active bool not null,seats int not null,label text default 'T1',foreign key(restaurant_id,room_id) references public.restaurant_rooms(restaurant_id,id));
 create table public.reservations(id uuid primary key,restaurant_id uuid,starts_at timestamptz,ends_at timestamptz,status text,party_size integer default 2,walkin_type text);
 create table public.reservation_tables(restaurant_id uuid,reservation_id uuid,table_id uuid);
 create table public.table_holds(restaurant_id uuid,table_id uuid,starts_at timestamptz,ends_at timestamptz,expires_at timestamptz,web_request_id uuid,owner_token uuid,held_by uuid);
 create table private.rm015_settings(restaurant_id uuid primary key,enabled bool,max_party int,horizon_days int,lead_minutes int);
 create table private.rm015_requests(id uuid primary key,restaurant_id uuid,reservation_id uuid,state text,starts_at timestamptz,expires_at timestamptz,draft jsonb);
 create table private.booking_drafts_v3(restaurant_id uuid,booking uuid,expires timestamptz,starts timestamptz,guests int,lock_token uuid,staff uuid);
 create function private.rm015_now() returns timestamptz language sql volatile as $$select private.rm012_now()$$;
 create table public.table_fusion_links(table_a uuid,table_b uuid);
 create table private.rm_release05_capacity_commitments(reservation_id uuid primary key,kind text);`);
 await db.query(`insert into public.restaurant_hours values ($1,$2,90,true,'12:00','14:30',true,'19:00','21:30',false,false,50),($3,null,90,true,'12:00','14:30',true,'19:00','21:30',true,false,50)`,[A,JSON.stringify(weekly),B]);
 await db.query(`insert into public.restaurant_rooms values ($1,$2,true),($3,$2,true),($4,$2,false),($5,$6,true)`,[R,A,P,X,QB,B]);
 await db.query(`insert into public.restaurant_tables (restaurant_id,room_id,active,seats) values ($1,$2,true,8),($1,$3,true,10),($1,$3,false,100),($1,$4,true,20),($5,$6,true,4)`,[A,R,P,X,B,QB]);
 // Reuse the published ranking source plus its existing RM015 hold rule, not a mock.
 const rankingSource=fs.readFileSync(path.resolve(__dirname,'../../supabase/scripts/reception_right_size_recommendations.sql'),'utf8');
 const ranking=rankingSource.match(/CREATE OR REPLACE FUNCTION private\.ranked_booking_sets[\s\S]*?\$function\$;/)[0].replace('where h.table_id=t.id and h.expires_at','where (h.web_request_id is null or h.web_request_id is distinct from p_reservation) and h.table_id=t.id and h.expires_at');
 await db.exec(ranking);
 // The first execution omits the proposal to establish a genuine failing baseline.
 if (!process.env.RM384_RED) await db.exec(fs.readFileSync(proposal,'utf8'));
 async function window(tenant,stamp){return query(`select service_day::text as day, service_key as key from private.rm384_arrival_window_v1($1,$2)`,[tenant,stamp]);}
 async function capacity(tenant,day,key){return query(`select physical_seats,open_seats from private.rm384_open_capacity_v1($1,$2,$3)`,[tenant,day,key]);}
 const day='2026-12-25';
 const action=(room,newState,rev,when='2026-12-26',key='lunch')=>scalar(`select private.rm384_set_room_state_v1($1,$2,$3,$4,$5)`,[when,key,room,newState,rev]);
 const actor=async(role,tenant=A)=>{await db.query(`select set_config('rm384.qa_user',$1,false),set_config('rm384.qa_role',$2,false),set_config('rm384.qa_tenant',$3,false)`,[Q,role,tenant]);};
 await assert.rejects(action(P,'reserve','0'),e=>e.code==='42501');console.log('PASS',++count,'manager write denies missing authentication');
 await actor('reception');await assert.rejects(action(P,'reserve','0'),e=>e.code==='42501');console.log('PASS',++count,'Reception may not change room state');
 await actor('server');await assert.rejects(action(P,'reserve','0'),e=>e.code==='42501');console.log('PASS',++count,'employee may not change room state');
 await actor('fb_admin',B);await assert.rejects(action(P,'reserve','0'),e=>e.code==='42501');console.log('PASS',++count,'manager cannot change foreign room');
 await actor('fb_admin');
 await assert.rejects(action(P,'reserve','9'),e=>e.code==='40001');console.log('PASS',++count,'stale revision rejects write');
 check(await action(P,'open','0'),{state:'open',revision:'0',changed:false},'implicit open no-op');
 check(await action(P,'reserve','0'),{state:'reserve',revision:'1',changed:true},'manager reserves room and advances shared revision');
 check(await capacity(A,'2026-12-26','lunch'),[{physical_seats:18,open_seats:8}],'manager mutation reflected in capacity');
 check(await action(P,'reserve','1'),{state:'reserve',revision:'1',changed:false},'same state idempotent at current revision');
 await assert.rejects(action(P,'open','0'),e=>e.code==='40001');console.log('PASS',++count,'stale second device cannot overwrite state');
 check(await action(P,'open','1'),{state:'open',revision:'2',changed:true},'manager explicitly reopens with new revision');
 check(await action(P,'open','2'),{state:'open',revision:'2',changed:false},'reopened no-op preserves revision');
 await assert.rejects(action(P,'unknown','2'),e=>e.code==='22023');console.log('PASS',++count,'invalid state rejected');
 await assert.rejects(action(P,'reserve','2','2026-12-24','dinner'),e=>e.code==='22023');console.log('PASS',++count,'outside configured service rejected');
 await assert.rejects(action(X,'open','2'),e=>e.code==='42501');console.log('PASS',++count,'catalogue inactive room cannot open');
 await db.query(`delete from private.rm384_room_states where service_day='2026-12-26'`);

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
 const tableList=async(tenant,d,key)=>query(`select t.room_id::text as room,t.seats from private.rm384_open_tables_v1($1,$2,$3) t order by t.room_id`,[tenant,d,key]);
 check(await tableList(A,day,'dinner'),[{room:R,seats:8}],'selection receives no reserve or inactive table');
 check(await tableList(A,day,'lunch'),[{room:R,seats:8},{room:P,seats:10}],'new service sees all active tables');
 check(await tableList(B,day,'dinner'),[{room:QB,seats:4}],'eligibility list remains tenant-specific');
 check(await tableList(A,'2026-12-24','dinner'),[],'no configured arrival service means no eligible table');
 const rank=async(party,tenant=A,stamp='2026-12-25T18:00:00Z',end='2026-12-25T19:30:00Z')=>query(`select ids from private.rm384_ranked_new_booking_sets_v1($1,null,null,$2,$3,$4)`,[tenant,party,stamp,end]);
 const rTable=await scalar(`select id from public.restaurant_tables where room_id=$1 and active`,[R]);
 const pTable=await scalar(`select id from public.restaurant_tables where room_id=$1 and active`,[P]);
 // Actual public slot SQL, isolated with a fixture and the same ranking source.
 const portalSql=fs.readFileSync(path.resolve(__dirname,'../../supabase/migrations/20261118190351_rm015_secure_public_booking.sql'),'utf8').match(/create or replace function private\.rm015_slot\([\s\S]*?end \$\$;/)[0];
 const {buildPortalRoomRaccord}=await import('../../service-rooms/portal-raccord.mjs');
 await db.query(`insert into private.rm015_settings values ($1,true,10,30,0)`,[A]);
 await db.query(`insert into private.rm384_room_states values ($1,'2026-12-26','dinner',$2,'reserve')`,[A,P]);
 const slot=(party)=>scalar(`select private.rm015_slot($1,'2026-12-26','dinner','19:30',$2,null)`,[A,party]);
 // Baseline deliberately demonstrates the user-visible defect in the old writer.
 await db.exec(portalSql);
 check((await slot(5)).available,true,'legacy portal still offers 5 despite Prestige on reserve');
 await db.exec(buildPortalRoomRaccord(portalSql));
 check(await slot(5),{available:false,reason:'arrivals'},'portal uses reduced arrival threshold with reserve');
 const small=await slot(4);check(small.ids,[rTable],'portal still offers compatible room open for four');
 await db.query(`update private.rm384_room_states set state='open' where restaurant_id=$1 and service_day='2026-12-26' and room_id=$2`,[A,P]);
 check((await slot(5)).available,true,'same portal permits five after explicit opening');
 await db.query(`delete from private.rm384_room_states where service_day='2026-12-26'`);
 // Revert the isolated writer before testing rollback of the base contract.
 await db.exec(portalSql);
 const guardNew=(tables,tenant=A,stamp='2026-12-25T18:00:00Z',end='2026-12-25T19:30:00Z')=>scalar(`select private.rm384_assert_new_booking_tables_v1($1,$2,$3,$4)`,[tenant,stamp,end,tables]);
 await guardNew([rTable]); console.log('PASS',++count,'new hold and confirmation accept open table');
 await assert.rejects(guardNew([pTable]),e=>e.code==='23P01');console.log('PASS',++count,'new hold and confirmation reject reserved room');
 await assert.rejects(guardNew([rTable,pTable]),e=>e.code==='23P01');console.log('PASS',++count,'a mixed fusion is rejected as a whole');
 await assert.rejects(guardNew([rTable],B),e=>e.code==='23P01');console.log('PASS',++count,'foreign table not eligible for booking');
 await assert.rejects(guardNew([rTable,rTable]),e=>e.code==='22023');console.log('PASS',++count,'duplicate table rejected');
 await assert.rejects(guardNew([rTable],A,'2026-12-24T18:00Z','2026-12-24T19:00Z'),e=>e.code==='23P01');console.log('PASS',++count,'unknown service denied for new booking');
 const prior='38400000-0000-4000-8000-000000000033';
 await db.query(`insert into public.reservations(id,restaurant_id,starts_at,ends_at,status,party_size) values ($1,$2,'2026-12-25T23:00Z','2026-12-26T00:30Z','confirmed',2)`,[prior,A]);
 await db.query(`insert into public.reservation_tables values ($1,$2,$3)`,[A,prior,pTable]);
 const guardExisting=tables=>scalar(`select private.rm384_assert_existing_tables_v1($1,$2,$3)`,[A,prior,tables]);
 const guardEdit=(tables,party=2,start='2026-12-25T23:00Z',end='2026-12-26T00:30Z')=>scalar(`select private.rm384_assert_edit_tables_v1($1,$2,$3,$4,$5,$6)`,[A,prior,party,start,end,tables]);
 await guardExisting([pTable]);console.log('PASS',++count,'existing assigned booking preserved even in reserve');
 await guardExisting([rTable]);console.log('PASS',++count,'move from booked dinner to open table after midnight uses original service');
 await guardEdit([pTable]);console.log('PASS',++count,'metadata-only edit keeps previously assigned table');
 await assert.rejects(guardEdit([pTable],3),e=>e.code==='23P01');console.log('PASS',++count,'extra covers in reserved room not treated as metadata-only');
 await assert.rejects(guardEdit([pTable],2,'2026-12-25T23:15Z','2026-12-26T00:45Z'),e=>e.code==='23P01');console.log('PASS',++count,'time edit must use open room');
 await db.query(`insert into private.rm_release05_capacity_commitments values ($1,'revisable')`,[prior]);
 await assert.rejects(guardExisting([pTable]),e=>e.code==='23P01');console.log('PASS',++count,'indicative assignment cannot seat customer in reserve');
 await db.query(`update public.reservations set status='seated' where id=$1`,[prior]);
 await guardExisting([pTable]);console.log('PASS',++count,'already seated customer may remain at table');
 await db.query(`delete from private.rm_release05_capacity_commitments where reservation_id=$1`,[prior]);await db.query(`delete from public.reservation_tables where reservation_id=$1`,[prior]);await db.query(`delete from public.reservations where id=$1`,[prior]);
 check(await rank(8),[{ids:[rTable]}],'existing engine ranking filtered to open table only');
 check(await rank(9),[],'no booking proposed in reserved room');
 check(await rank(2,B),[{ids:[await scalar(`select id from public.restaurant_tables where room_id=$1`,[QB])]}],'ranked offer cannot cross tenant');
 check(await rank(2,A,'2026-12-25T08:00:00Z','2026-12-25T09:30:00Z'),[],'new booking outside arrival service refused');
 check(await rank(8,A,'2026-12-25T18:00:00Z','2026-12-25T17:00:00Z'),[],'invalid booking interval refused');
 await db.query(`insert into public.table_holds(restaurant_id,table_id,starts_at,ends_at,expires_at) values ($1,$2,'2026-12-25T18:00Z','2026-12-25T19:30Z',clock_timestamp()+interval '1 hour')`,[A,rTable]);
 check(await rank(8),[],'existing ranking still respects active holds');
 await db.query(`delete from public.table_holds where table_id=$1`,[rTable]);
 check(await capacity(A,day,'lunch'),[{physical_seats:18,open_seats:18}],'reserve does not propagate between services');
 check(await capacity(A,'2026-12-26','dinner'),[{physical_seats:18,open_seats:18}],'reserve does not propagate between dates');
 check(await capacity(B,day,'dinner'),[{physical_seats:4,open_seats:4}],'independent tenant');
 await assert.rejects(db.query(`insert into private.rm384_room_states values ($1,$2,'dinner',$3,'closed')`,[B,day,P]),e=>e.code==='23503'); console.log('PASS',++count,'foreign room cannot be linked to another tenant');
 await db.query(`update private.rm384_room_states set state='open' where restaurant_id=$1 and service_day=$2 and room_id=$3`,[A,day,P]);
 check(await capacity(A,day,'dinner'),[{physical_seats:18,open_seats:18}],'explicit opening restores capacity');
 check(await rank(9),[{ids:[pTable]}],'real opening enables ranking for larger party');
 await db.query(`insert into private.rm384_room_states values ($1,$2,'dinner',$3,'closed')`,[A,day,R]);
 check(await capacity(A,day,'dinner'),[{physical_seats:18,open_seats:10}],'closed room capacity excluded');
 await db.query(`update private.rm384_room_states set state='reserve' where restaurant_id=$1 and service_day=$2`,[A,day]);
 check(await capacity(A,day,'dinner'),[{physical_seats:18,open_seats:0}],'all rooms in reserve returns zero');
 check(await tableList(A,day,'dinner'),[],'full reserve yields no eligible tables');
 const table=await scalar(`select id from public.restaurant_tables where room_id=$1 and active`,[P]);
 const now='2026-12-25T18:00:00Z';
 const blocked=()=>query(`select commitments,held from private.rm384_closure_conflicts_v1($1,$2,'dinner',$3,$4)`,[A,day,P,now]);
 check(await blocked(),[{commitments:false,held:false}],'empty room can be considered for closure');
 await db.query(`insert into public.reservations(id,restaurant_id,starts_at,ends_at,status) values ($1,$2,'2026-12-25T20:00:00Z','2026-12-25T21:30:00Z','confirmed')`,[Q,A]);
 check(await blocked(),[{commitments:true,held:false}],'unassigned committed group prevents closure');
 await db.query(`insert into public.reservation_tables values ($1,$2,$3)`,[A,Q,table]);
 check(await blocked(),[{commitments:true,held:false}],'assigned booking protects its room');
 // The fixture room is already explicitly reserve. Test an open -> closed transition in a fresh service.
 await db.query(`update private.rm384_room_states set state='open' where restaurant_id=$1 and service_day=$2 and room_id=$3`,[A,day,P]);
 const latest=await scalar(`select revision::text from public.restaurant_service_changes where restaurant_id=$1`,[A]);
 await assert.rejects(action(P,'closed',latest,day,'dinner'),e=>e.code==='23P01');console.log('PASS',++count,'manager closure refuses assigned booking');
 check(await scalar(`select revision::text from public.restaurant_service_changes where restaurant_id=$1`,[A]),latest,'rejected close does not advance revision');
 await db.query(`insert into private.rm_release05_capacity_commitments values ($1,'revisable')`,[Q]);
 check(await blocked(),[{commitments:true,held:false}],'revisable assignment does not invent spare capacity');
 await db.query(`delete from private.rm_release05_capacity_commitments where reservation_id=$1`,[Q]);
 await db.query(`update public.reservations set starts_at='2026-12-24T20:00:00Z',ends_at='2026-12-24T21:30:00Z',status='seated' where id=$1`,[Q]);
 check(await blocked(),[{commitments:true,held:false}],'physical occupation protected beyond theoretical end');
 await db.query(`update public.reservations set status='released' where id=$1`,[Q]);
 check(await blocked(),[{commitments:false,held:false}],'released booking no longer blocks');
 await db.query(`insert into public.table_holds(restaurant_id,table_id,starts_at,ends_at,expires_at) values ($1,$2,'2026-12-25T21:00:00Z','2026-12-25T22:30:00Z','2026-12-25T18:10:00Z')`,[A,table]);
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
  check(await scalar(`select has_function_privilege($1,'private.rm384_set_room_state_v1(date,text,uuid,text,text)','EXECUTE')`,[role]),false,role+' no direct mutation');
  check(await scalar(`select has_function_privilege($1,'private.rm384_open_tables_v1(uuid,date,text)','EXECUTE')`,[role]),false,role+' no direct table projection');
  check(await scalar(`select has_function_privilege($1,'private.rm384_ranked_new_booking_sets_v1(uuid,uuid,uuid[],integer,timestamptz,timestamptz)','EXECUTE')`,[role]),false,role+' no direct ranking');
  for(const signature of ['private.rm384_assert_new_booking_tables_v1(uuid,timestamptz,timestamptz,uuid[])','private.rm384_assert_existing_tables_v1(uuid,uuid,uuid[])','private.rm384_assert_edit_tables_v1(uuid,uuid,integer,timestamptz,timestamptz,uuid[])'])check(await scalar(`select has_function_privilege($1,$2,'EXECUTE')`,[role,signature]),false,role+' no direct guard');
 }
 // Roles reflect the DEV catalogue: employee actions are owned by postgres;
 // employee gateway/login roles receive no direct table grants. Only writer
 // roles need access to the private room-state contract.
 await db.exec(`grant usage on schema private,auth to resto_service_writer,rm015_public_writer;
 grant select on public.restaurant_hours,public.restaurant_rooms,public.restaurant_tables,public.reservations,public.reservation_tables,public.table_holds,public.service_closures,public.restaurant_service_changes,public.table_fusion_links,private.rm_release05_capacity_commitments to resto_service_writer,rm015_public_writer;
 grant update on public.restaurant_hours,public.restaurant_rooms to resto_service_writer;
 grant execute on function private.ranked_booking_sets(uuid,uuid[],integer,timestamptz,timestamptz) to resto_service_writer,rm015_public_writer;`);
 const aclPath=path.join(path.dirname(proposal),'room-state-access.PROPOSAL.sql');
 const managerRevision=await scalar(`select revision::text from public.restaurant_service_changes where restaurant_id=$1`,[A]);
 await db.exec(fs.readFileSync(aclPath,'utf8'));
 await actor('fb_admin',A);await db.exec('set role authenticated');
 const manager=await scalar(`select public.rm384_room_states_v1('2026-12-26','dinner')`);
 check(manager.rooms.map(r=>r.room_id).sort(),[R,P,X].sort(),'manager sees only own catalogue');
 check(manager.revision,managerRevision,'manager read uses shared revision');
 check(manager.capacity,{physical_seats:18,open_seats:18},'manager read uses actual private capacity');
 check(await scalar(`select public.rm384_set_room_state_v1('2026-12-26','dinner',$1,'reserve',$2)`,[P,managerRevision]),{state:'reserve',revision:String(Number(managerRevision)+1),changed:true},'manager exposed wrapper performs guarded write');
 await assert.rejects(db.query(`select * from private.rm384_room_states`),e=>e.code==='42501');console.log('PASS',++count,'authenticated cannot read private rows directly');
 await db.exec('reset role');await actor('reception',A);await db.exec('set role authenticated');
 await assert.rejects(db.query(`select public.rm384_room_states_v1('2026-12-26','dinner')`),e=>e.code==='42501');console.log('PASS',++count,'Reception cannot read raw room catalogue');
 await assert.rejects(db.query(`select public.rm384_set_room_state_v1('2026-12-26','dinner',$1,'open','0')`,[P]),e=>e.code==='42501');console.log('PASS',++count,'Reception cannot mutate rooms');
 await db.exec('reset role');await actor('fb_admin',B);await db.exec('set role resto_service_writer');
 check(await scalar(`select count(*)::integer from private.rm384_room_states`),0,'writer RLS isolates establishments');
 await assert.rejects(db.query(`insert into private.rm384_room_states values ($1,'2026-12-26','dinner',$2,'closed')`,[A,R]),e=>e.code==='42501');console.log('PASS',++count,'writer RLS rejects cross-tenant state');
 await db.exec('reset role');await actor('reception',A);await db.exec('set role rm015_public_writer');
 check(await scalar(`select count(*)::integer from private.rm384_room_states where service_day='2026-12-26'`),1,'portal writer sees scoped state');
 await assert.rejects(db.query(`update private.rm384_room_states set state='open'`),e=>e.code==='42501');console.log('PASS',++count,'portal writer cannot mutate state');
 await db.exec('reset role');
 const capacityPath=path.join(path.dirname(proposal),'reception-slot-capacity.PROPOSAL.sql');
 await db.exec(fs.readFileSync(capacityPath,'utf8'));
 const slotCapacity=async(stamps=['2026-12-26T18:30Z'])=>scalar(`select public.rm384_reception_slot_capacity_v1($1)`,[stamps]);
 await actor('reception',A);await db.exec('set role authenticated');
 const receptionCap=await slotCapacity();
 check(receptionCap.map(({status,openSeats,freeSeats})=>({status,openSeats,freeSeats})),[{status:'known',openSeats:8,freeSeats:8}],'Reception reads only true open singleton capacity');
 check(Object.keys(receptionCap[0]).sort(),['start','status','openSeats','freeSeats','observedAt'].sort(),'aggregate contains no room/table or client identities');
 check((await slotCapacity(['2026-12-26T08:30Z']))[0].status,'unavailable','unknown shift never invents capacity');
 await assert.rejects(slotCapacity(Array(9).fill('2026-12-26T18:30Z')),e=>e.code==='22023');console.log('PASS',++count,'aggregate request bounded to 8 slots');
 await db.exec('reset role');await actor('fb_admin',A);await db.exec('set role authenticated');
 check(await slotCapacity(),receptionCap,'manager and Reception see identical aggregate at the same service');
 await db.exec('reset role');await actor('reception',B);await db.exec('set role authenticated');
 check((await slotCapacity())[0].freeSeats,4,'aggregate respects other establishment scope');
 await db.exec('reset role');await actor('reception',A);
 await db.query(`insert into public.table_holds(restaurant_id,table_id,starts_at,ends_at,expires_at) values ($1,$2,'2026-12-26T18:00Z','2026-12-26T20:30Z',clock_timestamp()+interval '1 hour')`,[A,rTable]);
 await db.exec('set role authenticated');check((await slotCapacity())[0].freeSeats,0,'true active holds reduce available physical seats');
 await db.exec('reset role');await db.query(`delete from public.table_holds where table_id=$1`,[rTable]);
 const capacityBooking='38400000-0000-4000-8000-000000000057';
 await db.query(`insert into public.reservations(id,restaurant_id,starts_at,ends_at,status,party_size) values ($1,$2,'2026-12-26T18:00Z','2026-12-26T20:30Z','confirmed',2)`,[capacityBooking,A]);
 await db.exec('set role authenticated');const missing=(await slotCapacity())[0];check([missing.status,missing.freeSeats],['unknown',null],'unassigned overlapping booking cannot manufacture a numeric gauge');
 await db.exec('reset role');await db.query(`update public.reservations set status='seated',starts_at='2026-12-26T10:00Z',ends_at='2026-12-26T11:00Z' where id=$1`,[capacityBooking]);
 await db.query(`insert into public.reservation_tables values ($1,$2,$3)`,[A,capacityBooking,rTable]);
 await db.exec('set role authenticated');check((await slotCapacity())[0].freeSeats,0,'still seated after scheduled end cannot be shown free');
 await db.exec('reset role');await db.query(`delete from public.reservation_tables where reservation_id=$1`,[capacityBooking]);await db.query(`delete from public.reservations where id=$1`,[capacityBooking]);
 await actor('server',A);await db.exec('set role authenticated');await assert.rejects(slotCapacity(),e=>e.code==='42501');console.log('PASS',++count,'server cannot use Reception capacity RPC');
 await db.exec('reset role');for(const denied of ['anon','service_role','rm_employee_gateway_login','rm_employee_isolation_service'])check(await scalar(`select has_function_privilege($1,'public.rm384_reception_slot_capacity_v1(timestamptz[])','EXECUTE')`,[denied]),false,denied+' cannot call aggregate');
 await db.exec(fs.readFileSync(capacityPath.replace('.PROPOSAL.sql','.ROLLBACK.sql'),'utf8'));
 check(await scalar(`select to_regprocedure('public.rm384_reception_slot_capacity_v1(timestamptz[])')::text`),null,'aggregate rollback removes only additive RPC');
 await db.exec('reset role');
 for(const role of ['anon','service_role','rm_employee_gateway_login','rm_employee_isolation_service']){
  check(await scalar(`select has_function_privilege($1,'public.rm384_set_room_state_v1(date,text,uuid,text,text)','EXECUTE')`,[role]),false,role+' cannot call manager mutation');
 }
 if(process.env.RM384_LIVE_DEFS){
  const {routes,prepareRoomRouting}=await import('../../service-rooms/server-raccord.mjs');
  const defs=JSON.parse(fs.readFileSync(process.env.RM384_LIVE_DEFS,'utf8'));
  const {routingRecords,buildRoomRoutingTransaction}=await import('../../service-rooms/routing-transaction.mjs');
  const records=routingRecords(defs);
  // Disposable fixture only: create historic owner roles/ACLs, then drop the grants
  // used solely to assign fixture ownership. Routing itself never grants/revokes.
  await db.exec('grant create,usage on schema private,public to resto_service_writer,rm015_public_writer');
  for(const d of records){
   await db.exec(d.original);
   await db.exec(`alter function ${d.signature} owner to ${d.owner}`);
   await db.exec(`revoke all on function ${d.signature} from public,anon; grant execute on function ${d.signature} to authenticated`);
   check(await scalar(`select pg_get_functiondef(to_regprocedure($1))`,[d.signature]),d.original,d.name+' fixture original definition');
  }
  await db.exec('revoke create on schema private,public from resto_service_writer,rm015_public_writer');
  const metadata=()=>query(`select p.oid::text,p.oid::regprocedure::text as name,p.proowner::regrole::text as owner,p.proacl::text acl,p.prosecdef,p.proconfig from pg_proc p where p.oid=any($1::regprocedure[]::oid[]) order by p.oid`,[records.map(r=>r.signature)]);
  const originalMetadata=await metadata();
  const schemaMetadata=()=>query(`select nspname,nspacl::text from pg_namespace where nspname in ('private','public') order by nspname`);
  const originalSchema=await schemaMetadata();
  const states=await query(`select restaurant_id,service_day::text as service_day,service_key,room_id,state from private.rm384_room_states order by restaurant_id,service_day,service_key,room_id`);
  const restoreStates=async()=>{for(const r of states)await db.query(`update private.rm384_room_states set state=$5 where restaurant_id=$1 and service_day=$2 and service_key=$3 and room_id=$4`,[r.restaurant_id,r.service_day,r.service_key,r.room_id,r.state]);};
  const apply=buildRoomRoutingTransaction(defs),rollbackRouting=buildRoomRoutingTransaction(defs,{rollback:true});
  await db.exec(`update private.rm384_room_states set state='open'`);
  // Demonstrate a drift before activation. Nothing should be partly applied.
  const last=records.at(-1),first=records[0];
  await db.exec(last.original.replace('AS $function$','AS $function$\n-- isolated drift'));
  await assert.rejects(db.exec(apply),err=>err.message.includes('drift'));await db.exec('rollback');
  check(await scalar(`select md5(pg_get_functiondef(to_regprocedure($1)))`,[first.signature]),first.originalHash,'preflight drift stops all 12 routes atomically');
  await db.exec(last.original);
  await db.exec(apply);
  for(const d of records)check(await scalar(`select pg_get_functiondef(to_regprocedure($1))`,[d.signature]),d.candidate,d.name+' exact transactional route compiled');
  check(await metadata(),originalMetadata,'forward retains OID owner ACL security and search paths');
  check(await schemaMetadata(),originalSchema,'forward retains historical schema grants');
  await db.query(`update private.rm384_room_states set state='reserve' where room_id=$1`,[P]);
  await assert.rejects(db.exec(rollbackRouting),err=>err.message.includes('restrictive service state'));await db.exec('rollback');
  check(await scalar(`select md5(pg_get_functiondef(to_regprocedure($1)))`,[first.signature]),first.candidateHash,'rollback refuses restrictive state; all route changes retained');
  await db.exec(`update private.rm384_room_states set state='open'`);
  await db.exec(rollbackRouting);
  for(const d of records)check(await scalar(`select pg_get_functiondef(to_regprocedure($1))`,[d.signature]),d.original,d.name+' exact transactional rollback');
  check(await metadata(),originalMetadata,'rollback retains OID owner ACL and security');
  check(await schemaMetadata(),originalSchema,'rollback retains historical schema grants');
  await restoreStates();
  for(const d of records)if(d.name!=='private.rm015_slot')await db.exec(`drop function ${d.signature}`);
  // No hosted data or rights altered. This fixture is in-memory and discarded.

 }
 await db.exec(fs.readFileSync(aclPath.replace('.PROPOSAL.sql','.ROLLBACK.sql'),'utf8'));
 await db.query(`delete from private.rm384_room_states where service_day='2026-12-26'`);
 const rollback=fs.readFileSync(proposal.replace('.PROPOSAL.sql','.ROLLBACK.sql'),'utf8');
 await assert.rejects(db.exec(rollback),e=>e.message.includes('rollback refused')); await db.exec('rollback');
 check(await scalar(`select count(*)::integer from private.rm384_room_states`),2,'rollback preserves configured states');
 // Only the synthetic in-memory rows are removed here.
 await db.exec('delete from private.rm384_room_states'); await db.exec(rollback);
 check(await scalar(`select to_regclass('private.rm384_room_states')`),null,'empty contract rolls back without cascade');
 check(await scalar(`select count(*)::integer from public.restaurant_rooms`),4,'catalogue preserved by rollback');
 if(process.env.RM384_LIVE_DEFS){
  // Final full-bundle proof: one transaction composed from all exact tranches.
  // Employee auth is a FICTITIOUS isolated boundary here. These stubs exercise
  // the helper's projection after the existing validated scoped_tables/work_scope API;
  // real employee authentication and gateway recipes remain separate.
  await db.exec(`create schema employee_isolation_private;
   alter table public.restaurant_rooms add column name text default 'Salle fictive';
   create function employee_isolation_private.work_scope(p_post bytea,p_token bytea,p_at timestamptz)
    returns table(restaurant_id uuid,service_day date,service_key text,section jsonb) language sql stable as $w$
    select v.tenant,'2026-12-26'::date,'dinner'::text,jsonb_build_object('tables',coalesce((select jsonb_agg(t.id) from public.restaurant_tables t
     where t.restaurant_id=v.tenant and t.active and (p_token<>decode('aa','hex') or t.room_id='${R}'::uuid)),'[]'::jsonb))
    from (select case when p_token=decode('bb','hex') then '${B}'::uuid else '${A}'::uuid end tenant)v
    where p_at is not null and p_post=decode('01','hex') and p_token in (decode('aa','hex'),decode('ab','hex'),decode('bb','hex')) $w$;`);
  const scopedSource=fs.readFileSync(path.resolve(__dirname,'../../supabase/proposals/rm-release-05-employee-isolation/employee-service-v1.PROPOSAL.sql'),'utf8').match(/create function employee_isolation_private\.scoped_tables\([\s\S]*?\$\$;/)[0];
  await db.exec(scopedSource);
  const {routingRecords}=await import('../../service-rooms/routing-transaction.mjs');
  const {assembleRoomRelease}=await import('../../service-rooms/release-bundle.mjs');
  const defs=JSON.parse(fs.readFileSync(process.env.RM384_LIVE_DEFS,'utf8')),records=routingRecords(defs);
  const forward=assembleRoomRelease(),back=assembleRoomRelease({rollback:true});
  assert.equal(forward,fs.readFileSync(path.join(path.dirname(proposal),'full-release.PROPOSAL.sql'),'utf8'));
  assert.equal(back,fs.readFileSync(path.join(path.dirname(proposal),'full-release.ROLLBACK.sql'),'utf8'));
  await db.exec('grant create,usage on schema private,public to resto_service_writer,rm015_public_writer');
  for(const d of records){await db.exec(d.original);await db.exec(`alter function ${d.signature} owner to ${d.owner}`);await db.exec(`revoke all on function ${d.signature} from public,anon; grant execute on function ${d.signature} to authenticated`);}
  await db.exec('revoke create on schema private,public from resto_service_writer,rm015_public_writer');
  const signatures=records.map(r=>r.signature),metadata=()=>query(`select p.oid::text,p.oid::regprocedure::text as name,p.proowner::regrole::text as owner,p.proacl::text acl,p.prosecdef,p.proconfig from pg_proc p where p.oid=any($1::regprocedure[]::oid[]) order by p.oid`,[signatures]);
  const original=await metadata(),first=records[0],last=records.at(-1);
  // A drift detected after creation of contract/access must roll everything back.
  await db.exec(last.original.replace('AS $function$','AS $function$\n-- bundle drift'));
  await assert.rejects(db.exec(forward),err=>err.message.includes('drift'));await db.exec('rollback');
  check(await scalar(`select to_regclass('private.rm384_room_states')`),null,'full forward rollback on drift removes even new contract');
  check(await scalar(`select to_regprocedure('public.rm384_room_states_v1(date,text)')::text`),null,'full forward rollback on drift removes access wrapper');
  check(await scalar(`select md5(pg_get_functiondef(to_regprocedure($1)))`,[first.signature]),first.originalHash,'full drift rollback preserves legacy route');
  await db.exec(last.original);await db.exec(forward);
  check(await metadata(),original,'full forward preserves historical route OIDs owners ACL and security');
  for(const record of records)check(await scalar(`select md5(pg_get_functiondef(to_regprocedure($1)))`,[record.signature]),record.candidateHash,record.name+' complete-bundle route exact');
  await actor('reception',A);await db.exec('set role authenticated');
  check((await scalar(`select public.rm384_reception_slot_capacity_v1(array['2026-12-26T18:30Z'::timestamptz])`))[0].freeSeats,18,'full activation exposes scoped real aggregate (fixture)');
  await db.exec('reset role');await db.query(`insert into private.rm384_room_states values($1,'2026-12-26','dinner',$2,'reserve')`,[A,P]);
  const employeeProjection=async(token,post='01')=>scalar(`select private.rm384_employee_room_projection_v1(decode($1,'hex'),decode($2,'hex'),'2026-12-26T18:30Z')`,[post,token]);
  check((await employeeProjection('aa')).rooms,[{room_id:R,state:'open',active:true}],'employee rank projection sees only authorized room');
  check((await employeeProjection('ab')).rooms.sort((a,b)=>a.room_id.localeCompare(b.room_id)),[{room_id:R,state:'open',active:true},{room_id:P,state:'reserve',active:true}].sort((a,b)=>a.room_id.localeCompare(b.room_id)),'host receives allowed room states without other tenant');
  check((await employeeProjection('bb')).rooms,[{room_id:QB,state:'open',active:true}],'other establishment only sees its own allowed room');
  check(await employeeProjection('cc'),null,'denied fictitious session has no projection');
  check(await employeeProjection('aa','02'),null,'wrong device has no projection');
  for(const role of ['anon','authenticated','service_role','rm_employee_gateway_login','rm_employee_isolation_service'])check(await scalar(`select has_function_privilege($1,'private.rm384_employee_room_projection_v1(bytea,bytea,timestamptz)','EXECUTE')`,[role]),false,role+' cannot call room projection directly');
  await assert.rejects(db.exec(back),err=>err.message.includes('restrictive service state'));await db.exec('rollback');
  check(await scalar(`select to_regprocedure('public.rm384_reception_slot_capacity_v1(timestamptz[])') is not null`),true,'full rollback refuses reserve and restores previously dropped aggregate');
  await db.query(`update private.rm384_room_states set state='open' where restaurant_id=$1`,[A]);
  await assert.rejects(db.exec(back),err=>err.message.includes('rollback refused'));await db.exec('rollback');
  check(await scalar(`select md5(pg_get_functiondef(to_regprocedure($1)))`,[first.signature]),first.candidateHash,'full rollback cannot silently discard even explicit open state');
  await db.exec('delete from private.rm384_room_states');await db.exec(back);
  check(await scalar(`select to_regclass('private.rm384_room_states')`),null,'complete rollback only on empty state');
  check(await scalar(`select to_regprocedure('public.rm384_reception_slot_capacity_v1(timestamptz[])')::text`),null,'complete rollback removes aggregate');
  check(await scalar(`select to_regprocedure('private.rm384_employee_room_projection_v1(bytea,bytea,timestamptz)')::text`),null,'complete rollback removes only additive private employee projection');
  check(await metadata(),original,'complete rollback retains historical owner/grants/OIDs');
  for(const record of records)check(await scalar(`select md5(pg_get_functiondef(to_regprocedure($1)))`,[record.signature]),record.originalHash,record.name+' complete rollback exact');
 }
 console.log('OK',count,'isolated PostgreSQL checks');
 } finally {await db.close()}
})().catch(err=>{console.error(err.message,err.code||'');process.exitCode=1;});
